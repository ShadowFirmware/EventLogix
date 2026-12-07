"use strict";

/*
 * EventLogix · Integrante 3 — Sincronización del Outbox.
 *
 * Se carga en la página y en el Service Worker (importScripts), igual que db-helper.js.
 * - Chrome/Android: Background Sync (evento `sync` en sw.js) aunque la app esté cerrada.
 * - Safari/iOS (sin SyncManager): respaldo con `window.addEventListener("online")`.
 */
(function (scope) {
  const SYNC_TAG = "eventlogix-sync-outbox";
  const MENSAJE_TIPO = "EVENTLOGIX_SYNC";
  const CANAL_PESTANAS = "eventlogix-sync";
  const LOCK_NAME = "eventlogix-sync";

  /*
   * "simulada": GitHub Pages no acepta POST. Se comprueba que haya red real con una
   * petición sin caché y, si responde, el registro se da por recibido.
   * "rest": cada registro se envía con POST al endpoint de su Outbox.
   * Respuesta 2xx → sincronizado; 409 → duplicado_bloqueado; otra → sigue pendiente.
   */
  const API = Object.freeze({
    modo: "simulada",
    ping: "./manifest.json",
    endpoints: Object.freeze({
      outbox_accesos: "./api/accesos",
      outbox_logistica_encuestas: "./api/logistica-encuestas"
    })
  });

  const LLAVES = Object.freeze({
    outbox_accesos: "folioCheckIn",
    outbox_logistica_encuestas: "folioRegistro"
  });

  // ---------------------------------------------------------------------------
  // Núcleo (página y Service Worker)
  // ---------------------------------------------------------------------------

  function mensajeDeError(error) {
    return error instanceof TypeError ? "Sin conexión con el servidor." : error.message;
  }

  function verificarConexion() {
    return fetch(`${API.ping}?sync=${Date.now()}`, { cache: "no-store" }).then((response) => {
      if (!response.ok) {
        throw new Error(`El servidor respondió ${response.status}.`);
      }
    });
  }

  function enviarRegistro(storeName, registro) {
    if (API.modo === "simulada") {
      return Promise.resolve(200);
    }

    return fetch(API.endpoints[storeName], {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(registro)
    }).then((response) => response.status);
  }

  // Cada registro resuelve siempre: un fallo individual no cancela el resto del lote.
  function sincronizarRegistro(storeName, registro) {
    const DB = scope.EventLogixDB;
    const folio = registro[LLAVES[storeName]];

    return enviarRegistro(storeName, registro)
      .then((status) => {
        if (status >= 200 && status < 300) {
          return DB.marcarSincronizado(storeName, folio).then(() => "sincronizado");
        }
        if (status === 409) {
          return DB.marcarDuplicadoBloqueado(storeName, folio).then(() => "duplicado");
        }
        throw new Error(`El servidor respondió ${status}.`);
      })
      .then((estado) => ({ folio, estado, error: null }))
      .catch((error) => ({ folio, estado: "fallido", error: mensajeDeError(error) }));
  }

  function sincronizarLote(storeName, registros) {
    return Promise.all(registros.map((registro) => sincronizarRegistro(storeName, registro)))
      .then((resultados) => ({ store: storeName, resultados }));
  }

  function crearResultado(origen, pendientes, lotes, error) {
    const resultados = lotes.reduce((todos, lote) => todos.concat(lote.resultados), []);
    const contar = (estado) => resultados.filter((resultado) => resultado.estado === estado).length;
    const fallidos = error ? pendientes : contar("fallido");

    return {
      tipo: MENSAJE_TIPO,
      origen,
      timestamp: new Date().toISOString(),
      pendientes,
      sincronizados: contar("sincronizado"),
      duplicados: contar("duplicado"),
      fallidos,
      exito: !error && fallidos === 0,
      error: error ? mensajeDeError(error) : null,
      detalle: lotes
    };
  }

  /*
   * Web Locks (disponible en la página y en el Service Worker): evita que la página y el
   * evento `sync` envíen los mismos registros a la vez.
   * esperar = true: espera a que se libere. false: resuelve null si ya hay un envío en curso.
   */
  function conCandado(trabajo, esperar) {
    const locks = scope.navigator && scope.navigator.locks;
    if (!locks || typeof locks.request !== "function") {
      return trabajo();
    }
    if (esperar) {
      return locks.request(LOCK_NAME, () => trabajo());
    }
    return locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => (lock ? trabajo() : null));
  }

  /*
   * Envía los pendientes de los dos Outbox en paralelo con Promise.all.
   * Siempre resuelve con un resumen; `exito: false` indica que hay que reintentar.
   * Lo usa el evento `sync` de sw.js: si la página está enviando, espera y luego revisa lo que quede.
   */
  function sincronizarOutbox(origen) {
    return conCandado(() => enviarPendientes(origen), true);
  }

  function enviarPendientes(origen) {
    const DB = scope.EventLogixDB;
    if (!DB) {
      return Promise.resolve(crearResultado(origen, 0, [], new Error("db-helper.js no está cargado.")));
    }

    let pendientes = 0;

    return DB.obtenerTodosPendientes()
      .then(({ accesos, logistica }) => {
        pendientes = accesos.length + logistica.length;
        if (pendientes === 0) {
          return [];
        }

        const preparacion = API.modo === "simulada" ? verificarConexion() : Promise.resolve();
        return preparacion.then(() => Promise.all([
          sincronizarLote(DB.STORES.OUTBOX_ACCESOS, accesos),
          sincronizarLote(DB.STORES.OUTBOX_LOGISTICA_ENCUESTAS, logistica)
        ]));
      })
      .then((lotes) => crearResultado(origen, pendientes, lotes, null))
      .catch((error) => crearResultado(origen, pendientes, [], error));
  }

  // ---------------------------------------------------------------------------
  // Página: registro del sync, respaldo para Safari/iOS y aviso entre pestañas
  // ---------------------------------------------------------------------------

  const enPagina = typeof scope.document !== "undefined";
  const oyentes = [];
  let canal = null;
  let enCurso = null;
  let repetir = false;
  let iniciado = false;

  function soportaBackgroundSync() {
    return enPagina && "serviceWorker" in navigator && "SyncManager" in scope;
  }

  function notificar(resultado) {
    oyentes.forEach((oyente) => {
      try {
        oyente(resultado);
      } catch (error) {
        console.error("[sync-helper]", error);
      }
    });
  }

  function alSincronizar(oyente) {
    oyentes.push(oyente);
  }

  /*
   * Resuelve con null si otra pestaña o el Service Worker ya están enviando
   * (su resultado llega por BroadcastChannel o postMessage).
   * Si se pide otra vez durante un envío, al terminar se repite para incluir lo recién encolado.
   */
  function sincronizarDesdePagina(origen) {
    if (enCurso) {
      repetir = true;
      return enCurso;
    }

    enCurso = conCandado(() => enviarPendientes(origen), false)
      .then((resultado) => {
        if (resultado) {
          notificar(resultado);
          if (canal) {
            canal.postMessage(resultado);
          }
        }
        return resultado;
      })
      .finally(() => {
        enCurso = null;
        if (repetir) {
          repetir = false;
          sincronizarDesdePagina(origen);
        }
      });

    return enCurso;
  }

  function registrarBackgroundSync() {
    return navigator.serviceWorker.ready.then((registration) => registration.sync.register(SYNC_TAG));
  }

  /*
   * Llamar después de encolar un registro (o con el botón "Sincronizar ahora").
   * - Con red: se envía en ese momento desde la página. Si falla y hay SyncManager,
   *   se deja registrado el `sync` para que el navegador reintente en segundo plano.
   * - Sin red y con SyncManager: se registra el `sync` (se enviará aunque se cierre la app).
   * - Sin red y sin SyncManager (Safari/iOS): espera el evento `online`.
   * Resuelve con { modo: "pagina" | "background-sync" | "esperando-conexion", resultado?, reintento? }.
   */
  function solicitarSincronizacion() {
    if (!navigator.onLine) {
      if (!soportaBackgroundSync()) {
        return Promise.resolve({ modo: "esperando-conexion" });
      }
      return registrarBackgroundSync()
        .then(() => ({ modo: "background-sync" }))
        .catch(() => ({ modo: "esperando-conexion" }));
    }

    return sincronizarDesdePagina("manual").then((resultado) => {
      if (!resultado || resultado.exito || !soportaBackgroundSync()) {
        return { modo: "pagina", resultado };
      }
      return registrarBackgroundSync()
        .then(() => ({ modo: "pagina", resultado, reintento: "background-sync" }))
        .catch(() => ({ modo: "pagina", resultado }));
    });
  }

  function iniciar() {
    if (!enPagina || iniciado) {
      return;
    }
    iniciado = true;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data && event.data.tipo === MENSAJE_TIPO) {
          notificar(event.data);
        }
      });
    }

    if ("BroadcastChannel" in scope) {
      canal = new BroadcastChannel(CANAL_PESTANAS);
      canal.onmessage = (event) => notificar(event.data);
    }

    if (!soportaBackgroundSync()) {
      scope.addEventListener("online", () => {
        sincronizarDesdePagina("respaldo-online");
      });
    }
  }

  scope.EventLogixSync = Object.freeze({
    SYNC_TAG,
    MENSAJE_TIPO,
    API,
    sincronizarOutbox,
    soportaBackgroundSync,
    solicitarSincronizacion,
    alSincronizar,
    iniciar
  });
}(self));
