"use strict";

importScripts("./db-helper.js", "./sync-helper.js");

const CACHE_VERSION = "eventlogix-v7";
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const DATA_CACHE = `${CACHE_VERSION}-data`;
const REPORTS_CACHE = `${CACHE_VERSION}-reports`;
const REPORT_CACHE_LIMIT = 30;
const CACHE_TIMESTAMP_HEADER = "x-sw-timestamp";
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
  "./reglas-negocio.js",
  "./credencial.js",
  "./flujos.js",
  "./tablero.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

// API simulada con archivos estáticos (GitHub Pages): ./api/*.json.
// EventosYSalas (agenda y salas) y ProveedoresLogistica: TTL de 24 h. Asistentes (padrón): TTL de 12 h.
const TTL_ROUTES = [
  { pattern: /\/api\/(eventos|proveedores)(\.json)?(\/|$)/, ttl: 24 * 60 * 60 * 1000 },
  { pattern: /\/api\/asistentes(\.json)?(\/|$)/, ttl: 12 * 60 * 60 * 1000 }
];
// Reportes y tablero de aforo: Network First con fallback a caché (FIFO, 30 registros).
const REPORT_PATTERN = /\/api\/(metricas|reportes)(\.json)?(\/|$)/;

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
    event.respondWith(cacheFirstWithTtl(request, ttlRoute.ttl));
    return;
  }

  if (REPORT_PATTERN.test(url.pathname)) {
    event.respondWith(fetchWithReportFallback(request));
    return;
  }

  // App Shell con Cache First: la navegación se responde con el index.html precacheado.
  if (request.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html", { cacheName: SHELL_CACHE })
        .then((cachedResponse) => cachedResponse || fetch(request))
    );
    return;
  }

  event.respondWith(
    caches.match(request, { cacheName: SHELL_CACHE })
      .then((cachedResponse) => cachedResponse || fetch(request))
  );
});

/*
 * Cache First con TTL: si la copia guardada sigue vigente se responde al instante
 * sin tocar la red (validación inmediata en puerta). Si no existe o ya venció,
 * se pide a la red y se guarda con su estampa de tiempo (x-sw-timestamp).
 */
function cacheFirstWithTtl(request, ttl) {
  return caches.open(DATA_CACHE)
    .then((cache) => cache.match(request))
    .then((cachedResponse) => {
      if (cachedResponse && isFresh(cachedResponse, ttl)) {
        return cachedResponse;
      }

      return fetchAndStore(request).catch(() => unavailableResponse(cachedResponse
        ? "La copia guardada venció y no hay conexión para actualizarla."
        : "No hay conexión ni datos guardados para esta consulta."));
    });
}

function isFresh(response, ttl) {
  const cachedAt = Number(response.headers.get(CACHE_TIMESTAMP_HEADER));
  return cachedAt > 0 && Date.now() - cachedAt <= ttl;
}

function fetchAndStore(request) {
  return fetch(request).then((response) => {
    if (!response.ok) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.set(CACHE_TIMESTAMP_HEADER, String(Date.now()));
    const storedResponse = new Response(response.clone().body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });

    return caches.open(DATA_CACHE)
      .then((cache) => cache.put(request, storedResponse))
      .then(() => response);
  });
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
