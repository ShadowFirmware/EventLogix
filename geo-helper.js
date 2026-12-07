"use strict";

/*
 * EventLogix · Integrante 3 — Módulo reutilizable de geolocalización (RN-04).
 *
 * Valida que la recepción de un proveedor ocurra a ≤ 100 m de la puerta/muelle.
 * Si el muelle es interior, el GPS no responde o no hay permiso, devuelve el
 * Plan B manual para que el staff capture el número de andén o puerta física.
 */
(function (scope) {
  const RADIO_ZONA_METROS = 100;
  const TIMEOUT_MS = 10000;
  const RADIO_TIERRA_METROS = 6371000;

  const TEXTOS = Object.freeze({
    icono: "GPS",
    titulo: "Ubicación del muelle de carga",
    mensaje: "Usaremos tu ubicación para confirmar que la recepción del proveedor ocurre en la zona de descarga asignada.",
    detalle: "La ubicación se toma una sola vez, solo para este registro. Si no la compartes, podrás capturar el número de andén manualmente.",
    aceptar: "Compartir ubicación",
    bloqueado: "La ubicación está bloqueada. Habilítala en los ajustes del navegador o captura el andén manualmente."
  });

  const ERRORES = Object.freeze({
    1: ["PERMISO_DENEGADO", "El permiso de ubicación fue denegado."],
    2: ["NO_DISPONIBLE", "No se pudo determinar la ubicación (señal GPS insuficiente)."],
    3: ["TIMEOUT", "El GPS tardó demasiado en responder."]
  });

  function crearError(codigo, mensaje) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  // Promisifica getCurrentPosition. Resuelve { lat, lng, precisionMetros, timestamp }.
  function obtenerPosicion(opciones) {
    return new Promise((resolve, reject) => {
      if (!("geolocation" in navigator)) {
        reject(crearError("NO_COMPATIBLE", "Este navegador no permite obtener la ubicación."));
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (posicion) => resolve({
          lat: posicion.coords.latitude,
          lng: posicion.coords.longitude,
          precisionMetros: Math.round(posicion.coords.accuracy),
          timestamp: new Date(posicion.timestamp).toISOString()
        }),
        (error) => {
          const conocido = ERRORES[error.code] || ["ERROR_GPS", error.message];
          reject(crearError(conocido[0], conocido[1]));
        },
        Object.assign({ enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 0 }, opciones)
      );
    });
  }

  // Muestra la tarjeta de Pre-Permiso y, solo si se acepta, lee el GPS.
  function solicitarUbicacion(opciones) {
    return scope.EventLogixPermisos.solicitarConsentimiento("geolocation", TEXTOS).then((acepta) => {
      if (!acepta) {
        throw crearError("SIN_CONSENTIMIENTO", "No se compartió la ubicación.");
      }
      return obtenerPosicion(opciones);
    });
  }

  // Fórmula de Haversine: distancia en metros entre dos puntos { lat, lng }.
  function distanciaMetros(origen, destino) {
    const rad = (grados) => grados * Math.PI / 180;
    const dLat = rad(destino.lat - origen.lat);
    const dLng = rad(destino.lng - origen.lng);
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(rad(origen.lat)) * Math.cos(rad(destino.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * RADIO_TIERRA_METROS * Math.asin(Math.sqrt(a));
  }

  function planB(puerta, motivo, mensaje) {
    return {
      estado: "plan_b_manual",
      idPuerta: puerta.idPuerta || null,
      fueraZonaDescarga: false,
      coordenadasPuerta: null,
      distanciaMetros: null,
      motivo,
      mensaje
    };
  }

  /*
   * puerta: { idPuerta, nombrePuerta, latitudRef, longitudRef, esInteriorSinGPS } (EventosYSalas).
   * Resuelve con estado "dentro_zona" | "fuera_zona_descarga" | "plan_b_manual".
   * coordenadasPuerta y fueraZonaDescarga se guardan tal cual en outbox_logistica_encuestas.
   */
  function validarZonaDescarga(puerta, opciones) {
    if (!puerta) {
      return Promise.reject(crearError("SIN_PUERTA", "Indica la puerta o muelle de descarga."));
    }
    if (puerta.esInteriorSinGPS === true) {
      return Promise.resolve(planB(puerta, "INTERIOR", "Muelle techado o subterráneo: captura el número de andén."));
    }

    return solicitarUbicacion(opciones)
      .then((coordenadas) => {
        const distancia = Math.round(distanciaMetros(coordenadas, {
          lat: Number(puerta.latitudRef),
          lng: Number(puerta.longitudRef)
        }));
        const fuera = distancia > RADIO_ZONA_METROS;

        return {
          estado: fuera ? "fuera_zona_descarga" : "dentro_zona",
          idPuerta: puerta.idPuerta || null,
          fueraZonaDescarga: fuera,
          coordenadasPuerta: coordenadas,
          distanciaMetros: distancia,
          motivo: null,
          mensaje: fuera
            ? `Recepción a ${distancia} m del muelle: fuera de la zona de descarga.`
            : `Recepción dentro de la zona de descarga (${distancia} m).`
        };
      })
      .catch((error) => {
        if (!error.codigo) {
          throw error;
        }
        return planB(puerta, error.codigo, `${error.message} Captura el número de andén o puerta física.`);
      });
  }

  scope.EventLogixGeo = Object.freeze({
    RADIO_ZONA_METROS,
    TIMEOUT_MS,
    obtenerPosicion,
    solicitarUbicacion,
    distanciaMetros,
    validarZonaDescarga
  });
}(window));
