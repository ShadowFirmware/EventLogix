"use strict";

/*
 * EventLogix · Integrante 3 — Panel de sincronización.
 * Conecta EventLogixSync con la interfaz. La cámara y el GPS se usan dentro de los
 * flujos de acceso y proveedores (flujos.js), siempre detrás de su Pre-Permiso.
 */
(function () {
  const Sync = window.EventLogixSync;

  const syncMode = document.querySelector("#sync-mode");
  const syncStatus = document.querySelector("#sync-status");
  const syncButton = document.querySelector("#sync-button");

  function hora(iso) {
    return new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  }

  function mostrarEstado(elemento, texto, esError) {
    elemento.textContent = texto;
    elemento.classList.toggle("tool-state-error", Boolean(esError));
  }

  function mostrarResultadoSync(resultado) {
    const cuando = hora(resultado.timestamp);

    if (resultado.error) {
      mostrarEstado(syncStatus, `${cuando} · ${resultado.error} Los registros siguen pendientes.`, true);
      return;
    }
    if (resultado.pendientes === 0) {
      mostrarEstado(syncStatus, `${cuando} · Todo sincronizado, no hay pendientes.`);
      return;
    }

    const partes = [`${resultado.sincronizados} enviados`];
    if (resultado.duplicados > 0) {
      partes.push(`${resultado.duplicados} duplicados bloqueados`);
    }
    if (resultado.fallidos > 0) {
      partes.push(`${resultado.fallidos} por reintentar`);
    }
    mostrarEstado(syncStatus, `${cuando} · ${partes.join(" · ")}`, resultado.fallidos > 0);
  }

  function solicitarSync() {
    syncButton.disabled = true;
    mostrarEstado(syncStatus, "Sincronizando…");

    return Sync.solicitarSincronizacion()
      .then((respuesta) => {
        if (respuesta.modo === "background-sync") {
          mostrarEstado(syncStatus, "Sin conexión: se enviará al volver la red, aunque cierres la app.");
        } else if (respuesta.modo === "esperando-conexion") {
          mostrarEstado(syncStatus, "Sin conexión: se enviará al volver la red con la app abierta.");
        } else if (!respuesta.resultado) {
          mostrarEstado(syncStatus, "Ya hay un envío en curso; el resultado aparecerá aquí.");
        } else if (respuesta.reintento) {
          syncStatus.textContent += " Se reintentará en segundo plano.";
        }
      })
      .catch((error) => mostrarEstado(syncStatus, `No se pudo sincronizar: ${error.message}`, true))
      .finally(() => {
        syncButton.disabled = false;
      });
  }

  syncMode.textContent = Sync.soportaBackgroundSync()
    ? "Background Sync: los pendientes se envían en segundo plano, incluso con la app cerrada."
    : "Respaldo para Safari/iOS: los pendientes se envían al recuperar la conexión con la app abierta.";

  Sync.iniciar();
  Sync.alSincronizar(mostrarResultadoSync);
  syncButton.addEventListener("click", solicitarSync);
  solicitarSync();
}());
