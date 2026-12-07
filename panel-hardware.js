"use strict";

/*
 * EventLogix · Integrante 3 — Panel de sincronización y hardware.
 * Conecta EventLogixSync, EventLogixCamara y EventLogixGeo con la interfaz.
 */
(function () {
  const Sync = window.EventLogixSync;
  const Camara = window.EventLogixCamara;
  const Geo = window.EventLogixGeo;

  const syncMode = document.querySelector("#sync-mode");
  const syncStatus = document.querySelector("#sync-status");
  const syncButton = document.querySelector("#sync-button");

  const cameraFrame = document.querySelector("#camera-frame");
  const cameraVideo = document.querySelector("#camera-video");
  const cameraResult = document.querySelector("#camera-result");
  const cameraStatus = document.querySelector("#camera-status");
  const cameraFront = document.querySelector("#camera-front");
  const cameraBack = document.querySelector("#camera-back");
  const cameraCapture = document.querySelector("#camera-capture");
  const cameraStop = document.querySelector("#camera-stop");

  const geoStatus = document.querySelector("#geo-status");
  const geoButton = document.querySelector("#geo-button");

  function hora(iso) {
    return new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  }

  function mostrarEstado(elemento, texto, esError) {
    elemento.textContent = texto;
    elemento.classList.toggle("tool-state-error", Boolean(esError));
  }

  // ---------------------------------------------------------------------------
  // Sincronización
  // ---------------------------------------------------------------------------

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
        if (respuesta.modo === "background-sync" && !navigator.onLine) {
          mostrarEstado(syncStatus, "Sin conexión: se enviará al volver la red, aunque cierres la app.");
        } else if (respuesta.modo === "esperando-conexion") {
          mostrarEstado(syncStatus, "Sin conexión: se enviará al volver la red con la app abierta.");
        } else if (respuesta.modo === "pagina" && !respuesta.resultado) {
          mostrarEstado(syncStatus, "Otra pestaña está sincronizando.");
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

  // ---------------------------------------------------------------------------
  // Cámara
  // ---------------------------------------------------------------------------

  function ocultarVistaCamara() {
    cameraFrame.hidden = true;
    cameraCapture.hidden = true;
    cameraStop.hidden = true;
  }

  function bloquearBotonesCamara(bloquear) {
    [cameraFront, cameraBack, cameraCapture].forEach((boton) => {
      boton.disabled = bloquear;
    });
  }

  function encenderCamara(proposito) {
    bloquearBotonesCamara(true);
    mostrarEstado(cameraStatus, "Esperando consentimiento…");

    Camara.solicitarCamara(cameraVideo, proposito)
      .then(() => {
        cameraResult.hidden = true;
        cameraFrame.hidden = false;
        cameraCapture.hidden = false;
        cameraStop.hidden = false;
        cameraVideo.classList.toggle("is-mirrored", proposito === "retrato");
        mostrarEstado(cameraStatus, proposito === "retrato"
          ? `Cámara frontal activa · retrato de hasta ${Camara.ANCHO_RETRATO} px`
          : `Cámara trasera activa · evidencia de hasta ${Camara.ANCHO_EVIDENCIA} px`);
      })
      .catch((error) => {
        if (!Camara.estaActiva()) {
          ocultarVistaCamara();
        }
        mostrarEstado(cameraStatus, error.message, true);
      })
      .finally(() => bloquearBotonesCamara(false));
  }

  cameraFront.addEventListener("click", () => encenderCamara("retrato"));
  cameraBack.addEventListener("click", () => encenderCamara("evidencia"));

  cameraCapture.addEventListener("click", () => {
    Camara.capturar()
      .then((foto) => {
        ocultarVistaCamara();
        cameraResult.src = foto.base64;
        cameraResult.hidden = false;
        mostrarEstado(cameraStatus, `Foto de ${foto.ancho}×${foto.alto} px · ${Math.round(foto.bytes / 1024)} KB en JPEG. Cámara apagada.`);
      })
      .catch((error) => mostrarEstado(cameraStatus, error.message, true));
  });

  cameraStop.addEventListener("click", () => {
    Camara.detener();
    ocultarVistaCamara();
    mostrarEstado(cameraStatus, "Cámara apagada.");
  });

  // ---------------------------------------------------------------------------
  // Ubicación
  // ---------------------------------------------------------------------------

  geoButton.addEventListener("click", () => {
    geoButton.disabled = true;
    mostrarEstado(geoStatus, "Esperando consentimiento…");

    Geo.solicitarUbicacion()
      .then((posicion) => mostrarEstado(
        geoStatus,
        `Lat ${posicion.lat.toFixed(6)}, Lng ${posicion.lng.toFixed(6)} · precisión ±${posicion.precisionMetros} m`
      ))
      .catch((error) => mostrarEstado(
        geoStatus,
        `${error.message} En una recepción se activaría el Plan B: capturar el andén o puerta manualmente.`,
        true
      ))
      .finally(() => {
        geoButton.disabled = false;
      });
  });
}());
