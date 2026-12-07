"use strict";

/*
 * EventLogix · Integrante 3 — Módulo reutilizable de cámara.
 *
 * - "retrato": cámara frontal (user) para la credencial digital (RN-03), máx. 600 px.
 * - "evidencia": cámara trasera (environment) para recepciones de proveedores (RN-05), máx. 800 px.
 * - Compresión JPEG 0.7 en un <canvas> oculto antes de encolar en IndexedDB (RN-06).
 * - Siempre libera el sensor con track.stop() antes de cambiar de cámara o al terminar.
 */
(function (scope) {
  const ANCHO_RETRATO = 600;
  const ANCHO_EVIDENCIA = 800;
  const CALIDAD_JPEG = 0.7;

  const PROPOSITOS = Object.freeze({
    retrato: {
      facingMode: "user",
      anchoMaximo: ANCHO_RETRATO,
      recordarConsentimiento: false,
      textos: {
        icono: "CAM",
        titulo: "Foto para la credencial digital",
        mensaje: "Usaremos la cámara frontal para tomar el retrato del asistente que aparecerá en su gafete digital.",
        detalle: "Pide el consentimiento del asistente antes de continuar. La foto se guarda en este dispositivo hasta sincronizarse y solo se usa para su credencial.",
        aceptar: "El asistente acepta",
        bloqueado: "La cámara está bloqueada. Habilítala en los ajustes del navegador para tomar el retrato."
      }
    },
    evidencia: {
      facingMode: "environment",
      anchoMaximo: ANCHO_EVIDENCIA,
      recordarConsentimiento: true,
      textos: {
        icono: "CAM",
        titulo: "Evidencia de la entrega",
        mensaje: "Usaremos la cámara trasera para fotografiar el mobiliario o equipo que entrega el proveedor.",
        detalle: "La foto respalda la recepción en caso de faltantes o daños. La cámara se apaga en cuanto termina la captura.",
        aceptar: "Usar cámara",
        bloqueado: "La cámara está bloqueada. Habilítala en los ajustes del navegador para capturar la evidencia."
      }
    }
  });

  const ERRORES = Object.freeze({
    NotAllowedError: ["PERMISO_DENEGADO", "El permiso de cámara fue denegado. Habilítalo en los ajustes del navegador."],
    SecurityError: ["CONTEXTO_INSEGURO", "La cámara solo funciona desde HTTPS o localhost."],
    NotFoundError: ["SIN_CAMARA", "No se encontró una cámara en este dispositivo."],
    OverconstrainedError: ["SIN_CAMARA", "No se encontró una cámara compatible en este dispositivo."],
    NotReadableError: ["CAMARA_OCUPADA", "La cámara está siendo usada por otra aplicación."]
  });

  let streamActivo = null;
  let videoActivo = null;
  let propositoActivo = null;
  let solicitudActual = 0;

  function crearError(codigo, mensaje) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  function traducirError(error) {
    if (error.codigo) {
      return error;
    }
    const conocido = ERRORES[error.name];
    return conocido ? crearError(conocido[0], conocido[1]) : crearError("ERROR_CAMARA", `No se pudo usar la cámara: ${error.message}`);
  }

  function detenerTracks(stream) {
    stream.getTracks().forEach((track) => track.stop());
  }

  function detener() {
    solicitudActual += 1;
    if (streamActivo) {
      detenerTracks(streamActivo);
    }
    if (videoActivo) {
      videoActivo.pause();
      videoActivo.srcObject = null;
    }
    streamActivo = null;
    videoActivo = null;
    propositoActivo = null;
  }

  // WebKit abre el video en pantalla completa si falta playsinline, y no hace autoplay sin muted.
  function prepararVideo(video) {
    video.setAttribute("autoplay", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    video.muted = true;
    video.playsInline = true;
  }

  function abrir(video, proposito) {
    const config = PROPOSITOS[proposito];
    if (!config) {
      return Promise.reject(crearError("PROPOSITO_INVALIDO", `Propósito de cámara desconocido: ${proposito}`));
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      return Promise.reject(crearError("NO_COMPATIBLE", "Este navegador no permite usar la cámara. Abre la app desde HTTPS o localhost."));
    }

    // Los teléfonos no abren dos cámaras a la vez: se libera la anterior antes de pedir la nueva.
    detener();
    const solicitud = solicitudActual;

    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: config.facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    })
      .then((stream) => {
        // Si se cerró o se cambió de cámara mientras el navegador respondía, este stream sobra.
        if (solicitud !== solicitudActual) {
          detenerTracks(stream);
          throw crearError("CANCELADA", "La cámara se cerró antes de encenderse.");
        }

        streamActivo = stream;
        videoActivo = video;
        propositoActivo = proposito;
        prepararVideo(video);
        video.srcObject = stream;
        return Promise.resolve(video.play());
      })
      .then(() => ({ proposito, facingMode: config.facingMode }))
      .catch((error) => {
        if (solicitud === solicitudActual) {
          detener();
        }
        throw traducirError(error);
      });
  }

  // Muestra la tarjeta de Pre-Permiso y, solo si se acepta, enciende la cámara.
  function solicitarCamara(video, proposito) {
    const config = PROPOSITOS[proposito];
    if (!config) {
      return Promise.reject(crearError("PROPOSITO_INVALIDO", `Propósito de cámara desconocido: ${proposito}`));
    }

    return scope.EventLogixPermisos.solicitarConsentimiento("camera", config.textos, {
      recordar: config.recordarConsentimiento
    }).then((acepta) => {
      if (!acepta) {
        throw crearError("SIN_CONSENTIMIENTO", "No se encendió la cámara porque no se dio el consentimiento.");
      }
      return abrir(video, proposito);
    });
  }

  // Redimensiona en un <canvas> fuera del DOM y exporta JPEG. Sirve para <video>, <img> o <canvas>.
  function comprimir(fuente, anchoOriginal, altoOriginal, anchoMaximo, calidad) {
    const escala = Math.min(1, anchoMaximo / anchoOriginal);
    const ancho = Math.round(anchoOriginal * escala);
    const alto = Math.round(altoOriginal * escala);

    const canvas = document.createElement("canvas");
    canvas.width = ancho;
    canvas.height = alto;
    canvas.getContext("2d").drawImage(fuente, 0, 0, ancho, alto);
    const base64 = canvas.toDataURL("image/jpeg", calidad);

    // Safari limita la memoria total de canvas; se libera de inmediato.
    canvas.width = 0;
    canvas.height = 0;

    return {
      base64,
      ancho,
      alto,
      bytes: Math.round((base64.length - base64.indexOf(",") - 1) * 3 / 4),
      formato: "image/jpeg"
    };
  }

  /*
   * Toma la foto del video activo. Por defecto apaga la cámara al terminar;
   * opciones.mantenerEncendida permite varias evidencias seguidas.
   */
  function capturar(opciones) {
    const ajustes = opciones || {};
    if (!streamActivo || !videoActivo || !videoActivo.videoWidth) {
      return Promise.reject(crearError("CAMARA_APAGADA", "Enciende la cámara antes de capturar."));
    }

    return new Promise((resolve) => {
      const config = PROPOSITOS[propositoActivo];
      const foto = comprimir(
        videoActivo,
        videoActivo.videoWidth,
        videoActivo.videoHeight,
        ajustes.anchoMaximo || config.anchoMaximo,
        CALIDAD_JPEG
      );
      foto.proposito = propositoActivo;

      if (!ajustes.mantenerEncendida) {
        detener();
      }
      resolve(foto);
    });
  }

  // Al salir de la app o cambiar de pestaña no debe quedar la cámara encendida.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      detener();
    }
  });
  window.addEventListener("pagehide", detener);

  scope.EventLogixCamara = Object.freeze({
    ANCHO_RETRATO,
    ANCHO_EVIDENCIA,
    CALIDAD_JPEG,
    solicitarCamara,
    abrir,
    capturar,
    detener,
    estaActiva: () => streamActivo !== null,
    propositoActivo: () => propositoActivo
  });
}(window));
