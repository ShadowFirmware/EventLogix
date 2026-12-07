"use strict";

/*
 * EventLogix · Integrante 3 — Tarjeta de Pre-Permiso.
 *
 * Explica para qué se usará la cámara o la ubicación ANTES de que el navegador
 * muestre su diálogo. Si el staff dice "Ahora no", nunca se llama a la API del hardware.
 */
(function (scope) {
  const consentidos = new Set();
  let contador = 0;

  function consultarPermiso(nombre) {
    if (!navigator.permissions || typeof navigator.permissions.query !== "function") {
      return Promise.resolve("desconocido");
    }
    return navigator.permissions.query({ name: nombre })
      .then((estado) => estado.state)
      .catch(() => "desconocido");
  }

  function crearElemento(etiqueta, clase, texto) {
    const elemento = document.createElement(etiqueta);
    if (clase) {
      elemento.className = clase;
    }
    if (texto) {
      elemento.textContent = texto;
    }
    return elemento;
  }

  // textos: { icono, titulo, mensaje, detalle, aceptar, cancelar }. Resuelve true / false.
  function mostrarTarjeta(textos) {
    return new Promise((resolve) => {
      const tituloId = `permiso-titulo-${++contador}`;
      const overlay = crearElemento("div", "permiso-overlay");
      const tarjeta = crearElemento("div", "permiso-card");
      tarjeta.setAttribute("role", "dialog");
      tarjeta.setAttribute("aria-modal", "true");
      tarjeta.setAttribute("aria-labelledby", tituloId);

      const titulo = crearElemento("h2", null, textos.titulo);
      titulo.id = tituloId;

      const acciones = crearElemento("div", "permiso-actions");
      const cancelar = crearElemento("button", "button button-ghost", textos.cancelar || "Ahora no");
      const aceptar = crearElemento("button", "button button-dark", textos.aceptar || "Continuar");
      cancelar.type = "button";
      aceptar.type = "button";
      acciones.append(cancelar, aceptar);

      tarjeta.append(crearElemento("span", "permiso-icon", textos.icono || "!"), titulo, crearElemento("p", null, textos.mensaje));
      if (textos.detalle) {
        tarjeta.append(crearElemento("p", "permiso-detalle", textos.detalle));
      }
      tarjeta.append(acciones);
      overlay.append(tarjeta);

      function cerrar(valor) {
        document.removeEventListener("keydown", alPresionarTecla);
        overlay.remove();
        resolve(valor);
      }

      function alPresionarTecla(event) {
        if (event.key === "Escape") {
          cerrar(false);
        }
      }

      aceptar.addEventListener("click", () => cerrar(true));
      cancelar.addEventListener("click", () => cerrar(false));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) {
          cerrar(false);
        }
      });
      document.addEventListener("keydown", alPresionarTecla);

      document.body.append(overlay);
      aceptar.focus();
    });
  }

  /*
   * permiso: nombre para la Permissions API ("camera", "geolocation").
   * opciones.recordar: no volver a preguntar en esta sesión (false para retratos:
   * cada asistente debe dar su propio consentimiento).
   * Rechaza con codigo "PERMISO_DENEGADO" si el navegador ya lo tiene bloqueado.
   */
  function solicitarConsentimiento(permiso, textos, opciones) {
    const recordar = !opciones || opciones.recordar !== false;
    if (recordar && consentidos.has(permiso)) {
      return Promise.resolve(true);
    }

    return consultarPermiso(permiso).then((estado) => {
      if (estado === "denied") {
        const error = new Error(textos.bloqueado || "El permiso está bloqueado. Habilítalo en los ajustes del navegador.");
        error.codigo = "PERMISO_DENEGADO";
        throw error;
      }

      return mostrarTarjeta(textos).then((acepta) => {
        if (acepta && recordar) {
          consentidos.add(permiso);
        }
        return acepta;
      });
    });
  }

  scope.EventLogixPermisos = Object.freeze({
    consultarPermiso,
    mostrarTarjeta,
    solicitarConsentimiento
  });
}(window));
