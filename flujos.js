"use strict";

/*
 * EventLogix · Integrante 4 — Flujos de operación del staff.
 *
 * Acceso (RN-01, RN-02, RN-03), recepción de proveedores (RN-04, RN-05) y
 * encuesta kiosco (RN-07). Las decisiones las toma EventLogixNegocio; aquí solo
 * se piden los datos, se usa la cámara/GPS del integrante 3 y se muestra el resultado.
 */
(function () {
  const Negocio = window.EventLogixNegocio;
  const Credencial = window.EventLogixCredencial;
  const Camara = window.EventLogixCamara;
  const Geo = window.EventLogixGeo;
  const EVENTO_DATOS = "eventlogix:datos";

  const $ = (selector) => document.querySelector(selector);

  const estado = {
    evento: null,
    salas: [],
    proveedores: [],
    zona: null
  };

  // ---------------------------------------------------------------------------
  // Utilidades de interfaz
  // ---------------------------------------------------------------------------

  function crear(etiqueta, clase, texto) {
    const elemento = document.createElement(etiqueta);
    if (clase) {
      elemento.className = clase;
    }
    if (texto !== undefined && texto !== null) {
      elemento.textContent = texto;
    }
    return elemento;
  }

  function hora(iso) {
    return new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  // tipo: "error" (rojo), "aviso" (ámbar) u "ok" (verde).
  function mostrarAlerta(contenedor, tipo, titulo, texto, extra) {
    const alerta = crear("div", `alerta alerta-${tipo}`);
    alerta.setAttribute("role", tipo === "ok" ? "status" : "alert");
    alerta.append(crear("strong", null, titulo));
    if (texto) {
      alerta.append(crear("p", null, texto));
    }
    if (extra) {
      alerta.append(extra);
    }
    contenedor.replaceChildren(alerta);
    return alerta;
  }

  function bloquearFormulario(formulario, bloquear) {
    formulario.querySelectorAll("button, input, select").forEach((control) => {
      control.disabled = bloquear;
    });
  }

  function notificarCambio() {
    document.dispatchEvent(new CustomEvent(EVENTO_DATOS));
  }

  // ---------------------------------------------------------------------------
  // Cámara en modal (usa camera-helper.js: Pre-Permiso, track.stop() y compresión)
  // ---------------------------------------------------------------------------

  const camaraModal = $("#camara-modal");
  const camaraTitulo = $("#camara-titulo");
  const camaraEstado = $("#camara-estado");
  const camaraVideo = $("#camera-video");
  const camaraCapturar = $("#camara-capturar");
  const camaraCancelar = $("#camara-cancelar");

  /*
   * proposito: "retrato" (frontal, 600 px) o "evidencia" (trasera, 800 px).
   * Resuelve con la foto comprimida { base64, ancho, alto, bytes } o rechaza si se cancela.
   */
  function tomarFoto(proposito, titulo) {
    return new Promise((resolve, reject) => {
      let terminado = false;

      function cerrar() {
        camaraModal.hidden = true;
        camaraCapturar.onclick = null;
        camaraCancelar.onclick = null;
      }

      function fallar(error) {
        if (terminado) {
          return;
        }
        terminado = true;
        Camara.detener();
        cerrar();
        reject(error);
      }

      camaraTitulo.textContent = titulo;
      camaraEstado.textContent = "Esperando consentimiento…";
      camaraEstado.classList.remove("tool-state-error");
      camaraCapturar.disabled = true;
      camaraVideo.classList.toggle("is-mirrored", proposito === "retrato");
      camaraModal.hidden = false;

      camaraCancelar.onclick = () => {
        const error = new Error("Se canceló la captura de la fotografía.");
        error.codigo = "SIN_FOTO";
        fallar(error);
      };

      camaraCapturar.onclick = () => {
        camaraCapturar.disabled = true;
        Camara.capturar()
          .then((foto) => {
            terminado = true;
            cerrar();
            resolve(foto);
          })
          .catch((error) => {
            camaraEstado.textContent = error.message;
            camaraEstado.classList.add("tool-state-error");
            camaraCapturar.disabled = false;
          });
      };

      Camara.solicitarCamara(camaraVideo, proposito)
        .then(() => {
          camaraEstado.textContent = proposito === "retrato"
            ? "Cámara frontal activa: encuadra el rostro del asistente."
            : "Cámara trasera activa: encuadra el material entregado.";
          camaraCapturar.disabled = false;
        })
        .catch(fallar);
    });
  }

  // ---------------------------------------------------------------------------
  // Catálogos y selects
  // ---------------------------------------------------------------------------

  function etiquetaSala(sala) {
    return `${sala.nombreSala} · ${sala.aforoActual}/${sala.cupoMaximo}${sala.llena ? " · LLENA" : ""}`;
  }

  function llenarSelectSalas() {
    document.querySelectorAll(".select-sala").forEach((select) => {
      const seleccion = select.value;
      select.replaceChildren(...estado.salas.map((sala) => {
        const opcion = crear("option", null, etiquetaSala(sala));
        opcion.value = sala.idSala;
        return opcion;
      }));
      if (estado.salas.some((sala) => sala.idSala === seleccion)) {
        select.value = seleccion;
      }
    });
  }

  function refrescarSalas() {
    return Negocio.estadoSalas().then((salas) => {
      estado.salas = salas;
      llenarSelectSalas();
    });
  }

  function llenarCatalogos() {
    return Promise.all([
      Negocio.obtenerEvento(),
      Negocio.obtenerPadron(),
      Negocio.obtenerProveedores(),
      Negocio.estadoSalas()
    ]).then(([evento, padron, proveedores, salas]) => {
      estado.evento = evento;
      estado.proveedores = proveedores;
      estado.salas = salas;

      $("#evento-info").textContent = evento
        ? `${evento.nombreEvento} · ${evento.sede} · ${evento.fecha}`
        : "Sin datos del evento: abre la app una vez con conexión para descargarlos.";
      $("#datos-status").textContent = evento
        ? `${padron.length} asistentes · ${proveedores.length} proveedores`
        : "Sin datos";

      $("#lista-folios").replaceChildren(...padron.map((asistente) => {
        const opcion = crear("option");
        opcion.value = asistente.folioBoleto;
        opcion.label = asistente.nombreCompleto;
        return opcion;
      }));

      llenarSelectSalas();

      const selectProveedor = $("#recepcion-proveedor");
      const proveedorElegido = selectProveedor.value;
      selectProveedor.replaceChildren(...proveedores.map((proveedor) => {
        const opcion = crear("option", null, `${proveedor.empresa} · ${proveedor.recursoEntregado}`);
        opcion.value = proveedor.idProveedor;
        return opcion;
      }));
      if (proveedores.some((proveedor) => proveedor.idProveedor === proveedorElegido)) {
        selectProveedor.value = proveedorElegido;
      }

      const selectPuerta = $("#recepcion-puerta");
      const puertaElegida = selectPuerta.value;
      const puertas = evento ? evento.puertasAcceso : [];
      selectPuerta.replaceChildren(...puertas.map((puerta) => {
        const opcion = crear("option", null, `${puerta.nombrePuerta}${puerta.esInteriorSinGPS ? " (interior, sin GPS)" : ""}`);
        opcion.value = puerta.idPuerta;
        return opcion;
      }));
      if (puertas.some((puerta) => puerta.idPuerta === puertaElegida)) {
        selectPuerta.value = puertaElegida;
      }

      actualizarRecepcion();
    });
  }

  function cargarDatos() {
    return Negocio.cargarCatalogos()
      .catch(() => null)
      .then(() => llenarCatalogos())
      .catch((error) => {
        $("#app-message").textContent = `No se pudieron leer los datos del evento: ${error.message}`;
      });
  }

  // ---------------------------------------------------------------------------
  // Pestañas
  // ---------------------------------------------------------------------------

  const pestanas = Array.from(document.querySelectorAll(".tab"));

  function mostrarVista(nombre) {
    pestanas.forEach((pestana) => {
      const activa = pestana.dataset.vista === nombre;
      pestana.setAttribute("aria-selected", String(activa));
      pestana.tabIndex = activa ? 0 : -1;
      $(`#vista-${pestana.dataset.vista}`).hidden = !activa;
    });
    document.dispatchEvent(new CustomEvent("eventlogix:vista", { detail: nombre }));
  }

  pestanas.forEach((pestana, indice) => {
    pestana.addEventListener("click", () => mostrarVista(pestana.dataset.vista));
    pestana.addEventListener("keydown", (event) => {
      const paso = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (paso) {
        const siguiente = pestanas[(indice + paso + pestanas.length) % pestanas.length];
        siguiente.focus();
        mostrarVista(siguiente.dataset.vista);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Acceso: check-in con padrón (RN-01, RN-02, RN-03)
  // ---------------------------------------------------------------------------

  const formCheckin = $("#form-checkin");
  const formAlta = $("#form-alta");
  const resultadoCheckin = $("#checkin-resultado");

  // RN-02: lista de salas alternas; al elegir una se reintenta con esa sala.
  function sugerirAlternas(alternas, select, formulario) {
    if (alternas.length === 0) {
      return crear("p", null, "No hay salas alternas con lugar disponible.");
    }
    const lista = crear("div", "alternas");
    lista.append(crear("span", null, "Redirigir a una sala con lugar:"));
    alternas.forEach((sala) => {
      const boton = crear("button", "button button-ghost", `${sala.nombreSala} (${sala.lugaresLibres} lugares)`);
      boton.type = "button";
      boton.addEventListener("click", () => {
        select.value = sala.idSala;
        if (typeof formulario.requestSubmit === "function") {
          formulario.requestSubmit();
        } else {
          formulario.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });
      lista.append(boton);
    });
    return lista;
  }

  function mostrarCredencial(resultado) {
    const credencial = Credencial.crearCredencial({
      asistente: resultado.asistente,
      sala: resultado.sala,
      registro: resultado.registro,
      evento: estado.evento
    });
    mostrarAlerta(
      resultadoCheckin,
      "ok",
      "Acceso permitido",
      `Ingreso registrado a las ${hora(resultado.registro.timestampIngreso)}. Se enviará al servidor en cuanto haya conexión.`,
      credencial
    );
  }

  function mostrarErrorAcceso(error, select, formulario) {
    if (error.codigo === "RN01_DOBLE_CHECKIN") {
      const previo = error.datos.timestampPrevio;
      const texto = previo
        ? `Ingresó previamente a las ${hora(previo)}${error.datos.salaPrevia ? ` en ${error.datos.salaPrevia}` : ""}.`
        : "El padrón ya lo registra como ingresado en este turno.";
      mostrarAlerta(resultadoCheckin, "error", `Acceso bloqueado: ${error.datos.asistente.nombreCompleto} ya ingresó`, texto);
      return;
    }
    if (error.codigo === "RN02_SALA_LLENA") {
      mostrarAlerta(resultadoCheckin, "aviso", "Sala llena", error.message, sugerirAlternas(error.datos.alternas, select, formulario));
      return;
    }
    mostrarAlerta(resultadoCheckin, "error", "No se registró el ingreso", error.message);
  }

  formCheckin.addEventListener("submit", (event) => {
    event.preventDefault();
    const select = $("#checkin-sala");
    bloquearFormulario(formCheckin, true);

    Negocio.validarCheckIn($("#checkin-folio").value, select.value)
      .then((validacion) => {
        if (!validacion.requiereRetrato) {
          return Negocio.registrarCheckIn(validacion, null, "padron_local");
        }
        // RN-03: asistente sin fotografía en el padrón.
        mostrarAlerta(resultadoCheckin, "aviso", "Falta la fotografía", `${validacion.asistente.nombreCompleto} no tiene foto en el padrón: toma su retrato para emitir la credencial.`);
        return tomarFoto("retrato", `Retrato de ${validacion.asistente.nombreCompleto}`)
          .then((foto) => Negocio.registrarCheckIn(validacion, foto.base64, "padron_local"));
      })
      .then((resultado) => {
        // La sala se conserva: el staff suele operar una sola puerta/sala.
        $("#checkin-folio").value = "";
        mostrarCredencial(resultado);
      })
      .catch((error) => mostrarErrorAcceso(error, select, formCheckin))
      .finally(() => {
        bloquearFormulario(formCheckin, false);
        refrescarSalas();
        notificarCambio();
      });
  });

  // ---------------------------------------------------------------------------
  // Acceso: alta en sitio (RN-03, metodoValidacion 'alta_sitio')
  // ---------------------------------------------------------------------------

  function alternarAlta(mostrar) {
    formAlta.hidden = !mostrar;
    formCheckin.hidden = mostrar;
    if (mostrar) {
      $("#alta-sala").value = $("#checkin-sala").value;
      $("#alta-nombre").focus();
    }
  }

  $("#abrir-alta").addEventListener("click", () => alternarAlta(true));
  $("#cancelar-alta").addEventListener("click", () => {
    formAlta.reset();
    alternarAlta(false);
  });

  formAlta.addEventListener("submit", (event) => {
    event.preventDefault();
    const select = $("#alta-sala");
    bloquearFormulario(formAlta, true);

    Negocio.validarAltaSitio({
      nombreCompleto: $("#alta-nombre").value,
      correo: $("#alta-correo").value,
      tipoPase: $("#alta-tipo").value
    }, select.value)
      .then((validacion) => tomarFoto("retrato", `Retrato de ${validacion.datos.nombreCompleto}`)
        .then((foto) => Negocio.registrarAltaSitio(validacion, foto.base64)))
      .then((resultado) => {
        formAlta.reset();
        alternarAlta(false);
        mostrarCredencial(resultado);
        return llenarCatalogos();
      })
      .catch((error) => mostrarErrorAcceso(error, select, formAlta))
      .finally(() => {
        bloquearFormulario(formAlta, false);
        refrescarSalas();
        notificarCambio();
      });
  });

  // ---------------------------------------------------------------------------
  // Proveedores: zona de descarga (RN-04) y evidencia obligatoria (RN-05)
  // ---------------------------------------------------------------------------

  const formRecepcion = $("#form-recepcion");
  const resultadoRecepcion = $("#recepcion-resultado");
  const campoAnden = $("#recepcion-anden-campo");
  const textoZona = $("#recepcion-zona");

  function proveedorSeleccionado() {
    return estado.proveedores.find((proveedor) => proveedor.idProveedor === $("#recepcion-proveedor").value) || null;
  }

  function puertaSeleccionada() {
    const puertas = estado.evento ? estado.evento.puertasAcceso : [];
    return puertas.find((puerta) => puerta.idPuerta === $("#recepcion-puerta").value) || null;
  }

  function condicionSeleccionada() {
    const marcada = formRecepcion.querySelector("input[name='condicionEntrega']:checked");
    return marcada ? marcada.value : "";
  }

  // Muestra lo pactado y avisa de antemano si la entrega exigirá evidencia.
  function actualizarRecepcion() {
    const proveedor = proveedorSeleccionado();
    $("#recepcion-pacto").textContent = proveedor
      ? `Pactado: ${proveedor.cantidadPactada} · ${proveedor.recursoEntregado} · ${proveedor.horaPactada} h · ${proveedor.contacto}`
      : "";
    const cantidad = $("#recepcion-cantidad").value;
    const condicion = condicionSeleccionada();
    const incidencia = Boolean(proveedor) && (["incompleta", "danada"].includes(condicion)
      || (cantidad !== "" && Negocio.requiereEvidencia(proveedor, cantidad, condicion)));
    $("#recepcion-aviso").hidden = !incidencia;
  }

  function reiniciarZona() {
    estado.zona = null;
    campoAnden.hidden = true;
    $("#recepcion-anden").value = "";
    textoZona.textContent = "";
    textoZona.classList.remove("field-help-warn");
  }

  $("#recepcion-proveedor").addEventListener("change", actualizarRecepcion);
  $("#recepcion-cantidad").addEventListener("input", actualizarRecepcion);
  formRecepcion.querySelectorAll("input[name='condicionEntrega']").forEach((opcion) => {
    opcion.addEventListener("change", actualizarRecepcion);
  });
  $("#recepcion-puerta").addEventListener("change", reiniciarZona);

  function mostrarZona(zona) {
    textoZona.textContent = zona.mensaje;
    textoZona.classList.toggle("field-help-warn", zona.estado !== "dentro_zona");
    campoAnden.hidden = zona.estado !== "plan_b_manual";
  }

  // RN-04: se valida una vez por puerta; el resultado se reutiliza al reintentar.
  function obtenerZona() {
    if (estado.zona) {
      return Promise.resolve(estado.zona);
    }
    textoZona.textContent = "Validando la zona de descarga…";
    textoZona.classList.remove("field-help-warn");
    return Geo.validarZonaDescarga(puertaSeleccionada()).then((zona) => {
      estado.zona = zona;
      mostrarZona(zona);
      return zona;
    });
  }

  formRecepcion.addEventListener("submit", (event) => {
    event.preventDefault();
    const proveedor = proveedorSeleccionado();
    const datos = {
      proveedor,
      cantidadRecibida: $("#recepcion-cantidad").value,
      condicionEntrega: condicionSeleccionada(),
      andenManual: $("#recepcion-anden").value,
      evidenciaFotoBase64: null
    };

    // Los datos básicos se revisan antes de pedir ubicación o cámara.
    if (!proveedor || !puertaSeleccionada() || datos.cantidadRecibida === "") {
      mostrarAlerta(resultadoRecepcion, "error", "Faltan datos", "Selecciona proveedor y puerta, y escribe la cantidad recibida.");
      return;
    }

    bloquearFormulario(formRecepcion, true);

    obtenerZona()
      .then((zona) => {
        datos.zona = zona;
        if (zona.estado === "plan_b_manual" && !datos.andenManual.trim()) {
          const error = new Error("Plan B: captura el número de andén o puerta física y vuelve a firmar.");
          error.codigo = "RN04_PLAN_B";
          throw error;
        }
        // RN-05: incidencia → cámara trasera antes de permitir firmar.
        if (proveedor && datos.cantidadRecibida !== ""
          && Negocio.requiereEvidencia(proveedor, datos.cantidadRecibida, datos.condicionEntrega)) {
          return tomarFoto("evidencia", `Evidencia · ${proveedor.empresa}`).then((foto) => {
            datos.evidenciaFotoBase64 = foto.base64;
          });
        }
        return null;
      })
      .then(() => Negocio.registrarRecepcion(datos))
      .then((registro) => {
        const partes = [
          `Folio ${registro.folioRegistro} · ${registro.cantidadRecibida} de ${proveedor.cantidadPactada} · ${registro.condicionEntrega}.`,
          registro.fueraZonaDescarga ? "Marcada como fuera_zona_descarga." : null,
          registro.andenManual ? `Andén manual: ${registro.andenManual}.` : null,
          registro.evidenciaFotoBase64 ? "Con evidencia fotográfica." : null
        ].filter(Boolean);

        let miniatura = null;
        if (registro.evidenciaFotoBase64) {
          miniatura = crear("img", "evidencia-miniatura");
          miniatura.alt = "Evidencia de la entrega";
          miniatura.src = registro.evidenciaFotoBase64;
        }
        mostrarAlerta(resultadoRecepcion, registro.fueraZonaDescarga ? "aviso" : "ok", "Recepción firmada", partes.join(" "), miniatura);
        formRecepcion.reset();
        reiniciarZona();
        actualizarRecepcion();
      })
      .catch((error) => {
        if (error.codigo === "RN04_PLAN_B") {
          $("#recepcion-anden").focus();
        }
        mostrarAlerta(resultadoRecepcion, "error", "No se firmó la recepción", error.message);
      })
      .finally(() => {
        bloquearFormulario(formRecepcion, false);
        notificarCambio();
      });
  });

  // ---------------------------------------------------------------------------
  // Encuesta de salida en modo kiosco (RN-07)
  // ---------------------------------------------------------------------------

  const formEncuesta = $("#form-encuesta");
  const mensajeEncuesta = $("#encuesta-mensaje");
  const etiquetasEstrellas = Array.from(formEncuesta.querySelectorAll(".estrellas label"));
  let temporizadorEncuesta = null;

  function pintarEstrellas() {
    const marcada = formEncuesta.querySelector("input[name='calificacionEstrellas']:checked");
    const valor = marcada ? Number(marcada.value) : 0;
    etiquetasEstrellas.forEach((etiqueta, indice) => {
      etiqueta.classList.toggle("is-on", indice < valor);
    });
  }

  formEncuesta.addEventListener("change", pintarEstrellas);

  formEncuesta.addEventListener("submit", (event) => {
    event.preventDefault();
    const marcada = formEncuesta.querySelector("input[name='calificacionEstrellas']:checked");
    if (!marcada) {
      mensajeEncuesta.textContent = "Elige de 1 a 5 estrellas.";
      return;
    }

    bloquearFormulario(formEncuesta, true);
    Negocio.registrarEncuesta(marcada.value)
      .then(() => {
        // Reinicio automático para el siguiente asistente.
        formEncuesta.reset();
        pintarEstrellas();
        mensajeEncuesta.textContent = "¡Gracias por tu opinión!";
        clearTimeout(temporizadorEncuesta);
        temporizadorEncuesta = setTimeout(() => {
          mensajeEncuesta.textContent = "";
        }, 2500);
      })
      .catch((error) => {
        mensajeEncuesta.textContent = `No se guardó la respuesta: ${error.message}`;
      })
      .finally(() => {
        bloquearFormulario(formEncuesta, false);
        notificarCambio();
      });
  });

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------

  document.addEventListener(EVENTO_DATOS, () => {
    refrescarSalas();
  });

  if (window.EventLogixSync) {
    window.EventLogixSync.alSincronizar(notificarCambio);
  }

  // Cuando el Service Worker toma el control, se vuelven a pedir los catálogos
  // para que queden también en Cache API (la primera visita no pasa por el SW).
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", cargarDatos);
  }

  cargarDatos();

  window.EventLogixFlujos = Object.freeze({
    EVENTO_DATOS,
    tomarFoto,
    notificarCambio,
    salas: () => estado.salas
  });
}());
