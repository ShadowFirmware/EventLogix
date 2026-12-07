"use strict";

importScripts("./db-helper.js", "./sync-helper.js");

const CACHE_VERSION = "eventlogix-v4";
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const DATA_CACHE = `${CACHE_VERSION}-data`;
const REPORTS_CACHE = `${CACHE_VERSION}-reports`;
const REPORT_CACHE_LIMIT = 30;
const CACHE_TIMESTAMP_HEADER = "X-EventLogix-Cached-At";
const APP_SHELL = [
  "./index.html",
  "./styles.css",
  "./db-helper.js",
  "./sync-helper.js",
  "./permisos-helper.js",
  "./camera-helper.js",
  "./geo-helper.js",
  "./app.js",
  "./panel-hardware.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

const TTL_ROUTES = [
  { pattern: /\/api\/(agenda|attendees|providers)(\/|$)/, ttl: 24 * 60 * 60 * 1000 },
  { pattern: /\/api\/rooms(\/|$)/, ttl: 12 * 60 * 60 * 1000 }
];
const REPORT_PATTERN = /\/api\/(reports|metrics)(\/|$)/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(cacheNames
        .filter((name) => name.startsWith("eventlogix-") && ![
          SHELL_CACHE,
          DATA_CACHE,
          REPORTS_CACHE
        ].includes(name))
        .map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

// Background Sync: el navegador lo dispara al recuperar la red, aunque la app esté cerrada.
// Si la promesa de waitUntil se rechaza, el navegador reintenta más tarde.
self.addEventListener("sync", (event) => {
  if (event.tag !== self.EventLogixSync.SYNC_TAG) {
    return;
  }

  event.waitUntil(
    self.EventLogixSync.sincronizarOutbox("background-sync")
      .then((resultado) => notificarClientes(resultado).then(() => {
        if (!resultado.exito) {
          throw new Error(resultado.error || `${resultado.fallidos} registros quedaron pendientes.`);
        }
      }))
  );
});

function notificarClientes(mensaje) {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((clientes) => clientes.forEach((cliente) => cliente.postMessage(mensaje)));
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  const ttlRoute = TTL_ROUTES.find((route) => route.pattern.test(url.pathname));
  if (ttlRoute) {
    event.respondWith(fetchWithTtlFallback(request, ttlRoute.ttl));
    return;
  }

  if (REPORT_PATTERN.test(url.pathname)) {
    event.respondWith(fetchWithReportFallback(request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("./index.html"))
        .then((response) => response || Response.error())
    );
    return;
  }

  event.respondWith(
    caches.match(request)
      .then((cachedResponse) => cachedResponse || fetch(request))
  );
});

function fetchWithTtlFallback(request, ttl) {
  return fetch(request)
    .then((response) => {
      if (!response.ok) {
        return response;
      }

      return caches.open(DATA_CACHE)
        .then((cache) => {
          const headers = new Headers(response.headers);
          headers.set(CACHE_TIMESTAMP_HEADER, String(Date.now()));
          const storedResponse = new Response(response.clone().body, {
            status: response.status,
            statusText: response.statusText,
            headers
          });
          return cache.put(request, storedResponse);
        })
        .then(() => response);
    })
    .catch(() => caches.open(DATA_CACHE)
      .then((cache) => cache.match(request))
      .then((cachedResponse) => {
        if (!cachedResponse) {
          return unavailableResponse("No hay conexión ni datos guardados para esta consulta.");
        }

        const cachedAt = Number(cachedResponse.headers.get(CACHE_TIMESTAMP_HEADER));
        const age = Number.isFinite(cachedAt) ? Date.now() - cachedAt : Number.POSITIVE_INFINITY;
        if (age > ttl) {
          return unavailableResponse("La copia guardada venció y no hay conexión para actualizarla.");
        }

        return cachedResponse;
      }));
}

function fetchWithReportFallback(request) {
  return fetch(request)
    .then((response) => {
      if (!response.ok) {
        return response;
      }

      return cacheReport(request, response.clone()).then(() => response);
    })
    .catch(() => caches.open(REPORTS_CACHE)
      .then((cache) => cache.match(request))
      .then((cachedResponse) => cachedResponse || unavailableResponse(
        "No hay conexión ni un reporte guardado para esta consulta."
      )));
}

function cacheReport(request, response) {
  const headers = new Headers(response.headers);
  headers.set(CACHE_TIMESTAMP_HEADER, String(Date.now()));
  const storedResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });

  return caches.open(REPORTS_CACHE)
    .then((cache) => cache.put(request, storedResponse))
    .then(() => enforceReportLimit());
}

function enforceReportLimit() {
  return caches.open(REPORTS_CACHE)
    .then((cache) => cache.keys())
    .then((requests) => Promise.all(requests.map((request) => caches.open(REPORTS_CACHE)
      .then((cache) => cache.match(request))
      .then((response) => ({
        request,
        cachedAt: Number(response.headers.get(CACHE_TIMESTAMP_HEADER)) || 0
      })))))
    .then((entries) => {
      if (entries.length <= REPORT_CACHE_LIMIT) {
        return Promise.resolve();
      }

      entries.sort((first, second) => first.cachedAt - second.cachedAt);
      const oldestEntries = entries.slice(0, entries.length - REPORT_CACHE_LIMIT);
      return caches.open(REPORTS_CACHE)
        .then((cache) => Promise.all(oldestEntries.map((entry) => cache.delete(entry.request))));
    });
}

function unavailableResponse(message) {
  return new Response(JSON.stringify({ error: message }), {
    status: 503,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}
