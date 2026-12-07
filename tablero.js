"use strict";

/*
 * EventLogix · Integrante 4 — Tablero de aforo real y satisfacción.
 *
 * - Aforo, ingresos, recepciones y encuestas se calculan desde IndexedDB (funciona offline).
 * - El reporte global se pide a ./api/metricas.json: el Service Worker lo sirve con
 *   Network First y fallback a caché (máximo 30 respuestas, FIFO).
 * - Bitácora de registros: solo los 'pendiente' se pueden editar (RN-07).
 */
(function () {
  const Negocio = window.EventLogixNegocio;
  const Flujos = window.EventLogixFlujos;
  const DB = window.EventLogixDB;
  const URL_METRICAS = "./api/metricas.json";
  const LIMITE_BITACORA = 25;

  const $ = (selector) => document.querySelector(selector);
  const vista = $("#vista-tablero");

  const ETIQUETAS_ESTATUS = Object.freeze({
    pendiente: "Pendiente",
    sincronizado: "Sincronizado",
    duplicado_bloqueado: "Bloqueado RN-01"
  });

  const ETIQUETAS_CONDICION = Object.freeze({
    completa: "Completa",
    incompleta: "Incompleta",
    danada: "Dañada"
  });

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
    return new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  }

  // ---------------------------------------------------------------------------
  // Indicadores
  // ---------------------------------------------------------------------------

  function kpi(valor, etiqueta, detalle) {
    const tarjeta = crear("div", "kpi");
    tarjeta.append(crear("strong", null, String(valor)), crear("span", null, etiqueta));
    if (detalle) {
      tarjeta.append(crear("small", null, detalle));
    }
    return tarjeta;
  }

  function pintarKpis(resumen) {
    $("#tablero-kpis").replaceChildren(
      kpi(`${resumen.aforoTotal}/${resumen.cupoTotal}`, "Aforo total", "Personas en salas / cupo"),
      kpi(resumen.ingresos, "Ingresos del turno", `${resumen.altasSitio} altas en sitio`),
      kpi(resumen.bloqueados, "Dobles check-in bloqueados", "RN-01"),
      kpi(resumen.recepciones, "Recepciones", `${resumen.incidencias} con incidencia · ${resumen.fueraZona} fuera de zona`),
      kpi(resumen.pendientes, "Pendientes de envío", `${resumen.sincronizados} sincronizados`)
    );
  }

  function pintarSalas(salas) {
    const contenedor = $("#tablero-salas");
    if (salas.length === 0) {
      contenedor.replaceChildren(crear("p", "tool-copy", "Sin datos de salas."));
      return;
    }

    contenedor.replaceChildren(...salas.map((sala) => {
      const fila = crear("div", `aforo-fila${sala.llena ? " is-llena" : sala.porcentaje >= 80 ? " is-alta" : ""}`);
      const encabezado = crear("div", "aforo-encabezado");
      encabezado.append(
        crear("span", null, sala.nombreSala),
        crear("span", null, `${sala.aforoActual}/${sala.cupoMaximo} · ${sala.porcentaje} %${sala.llena ? " · LLENA" : ""}`)
      );
      const barra = crear("div", "aforo-barra");
      barra.setAttribute("role", "progressbar");
      barra.setAttribute("aria-label", `Aforo de ${sala.nombreSala}`);
      barra.setAttribute("aria-valuemin", "0");
      barra.setAttribute("aria-valuemax", String(sala.cupoMaximo));
      barra.setAttribute("aria-valuenow", String(sala.aforoActual));
      const relleno = crear("span");
      relleno.style.width = `${sala.porcentaje}%`;
      barra.append(relleno);
      fila.append(encabezado, barra);
      return fila;
    }));
  }

  function pintarSatisfaccion(resumen) {
    const contenedor = $("#tablero-satisfaccion");
    if (resumen.encuestas === 0) {
      contenedor.replaceChildren(crear("p", "tool-copy", "Aún no hay encuestas de salida."));
      return;
    }

    const promedio = crear("div", "satisfaccion-promedio");
    promedio.append(
      crear("strong", null, resumen.promedio.toFixed(1)),
      crear("span", null, `de 5 · ${resumen.encuestas} ${resumen.encuestas === 1 ? "respuesta" : "respuestas"}`)
    );

    const maximo = Math.max(...resumen.distribucion, 1);
    const distribucion = crear("div", "satisfaccion-distribucion");
    for (let estrellas = 5; estrellas >= 1; estrellas -= 1) {
      const cantidad = resumen.distribucion[estrellas - 1];
      const fila = crear("div", "satisfaccion-fila");
      const barra = crear("div", "aforo-barra");
      const relleno = crear("span");
      relleno.style.width = `${Math.round(cantidad / maximo * 100)}%`;
      barra.append(relleno);
      fila.append(crear("span", null, `${estrellas} ★`), barra, crear("span", null, String(cantidad)));
      distribucion.append(fila);
    }

    contenedor.replaceChildren(promedio, distribucion);
  }

  // ---------------------------------------------------------------------------
  // Reporte global (Network First con fallback a caché en sw.js)
  // ---------------------------------------------------------------------------

  function cargarReporteGlobal() {
    const contenedor = $("#tablero-global");
    contenedor.replaceChildren(crear("p", "tool-copy", "Consultando…"));

    fetch(URL_METRICAS)
      .then((response) => {
        if (!response.ok) {
          return response.json().then((cuerpo) => {
            throw new Error(cuerpo.error || `El servidor respondió ${response.status}.`);
          });
        }
        const guardadoEn = Number(response.headers.get("x-sw-timestamp"));
        return response.json().then((metricas) => ({ metricas, guardadoEn }));
      })
      .then(({ metricas, guardadoEn }) => {
        const lista = crear("dl", "global-lista");
        [
          ["Asistentes registrados", metricas.asistentesRegistrados],
          ["Cupo total de salas", metricas.cupoTotalSalas],
          ["Proveedores pactados", metricas.proveedoresPactados],
          ["Corte del servidor", new Date(metricas.fechaCorte).toLocaleString("es-MX")]
        ].forEach(([termino, valor]) => {
          lista.append(crear("dt", null, termino), crear("dd", null, String(valor)));
        });
        const origen = guardadoEn > 0
          ? `Sin conexión: copia guardada a las ${hora(guardadoEn)}.`
          : "Datos recién obtenidos de la red.";
        contenedor.replaceChildren(lista, crear("p", "tool-copy", origen));
      })
      .catch((error) => {
        contenedor.replaceChildren(crear("p", "tool-state tool-state-error", error.message || "No hay conexión ni un reporte guardado."));
      });
  }

  // ---------------------------------------------------------------------------
  // Bitácora y edición (RN-07)
  // ---------------------------------------------------------------------------

  function describir(registro, resumen) {
    if (registro.folioCheckIn) {
      const sala = resumen.salas.find((item) => item.idSala === registro.idSala);
      return {
        tipo: "Acceso",
        folio: registro.folioBoleto,
        detalle: `${sala ? sala.nombreSala : registro.idSala}${registro.metodoValidacion === "alta_sitio" ? " · alta en sitio" : ""}`,
        timestamp: registro.timestampIngreso,
        store: DB.STORES.OUTBOX_ACCESOS,
        llave: registro.folioCheckIn
      };
    }
    if (registro.tipoRegistro === "encuesta_salida") {
      return {
        tipo: "Encuesta",
        folio: registro.folioRegistro,
        detalle: `${registro.calificacionEstrellas} ★`,
        timestamp: registro.timestampRegistro,
        store: DB.STORES.OUTBOX_LOGISTICA_ENCUESTAS,
        llave: registro.folioRegistro
      };
    }
    const proveedor = resumen.proveedorPorId.get(registro.idProveedor);
    return {
      tipo: "Recepción",
      folio: registro.folioRegistro,
      detalle: `${proveedor ? proveedor.empresa : registro.idProveedor} · ${registro.cantidadRecibida} · ${ETIQUETAS_CONDICION[registro.condicionEntrega]}${registro.fueraZonaDescarga ? " · fuera de zona" : ""}`,
      timestamp: registro.timestampRegistro,
      store: DB.STORES.OUTBOX_LOGISTICA_ENCUESTAS,
      llave: registro.folioRegistro
    };
  }

  function pintarBitacora(resumen) {
    const contenedor = $("#tablero-bitacora");
    const filas = resumen.accesos.concat(resumen.logistica)
      .map((registro) => ({ registro, info: describir(registro, resumen) }))
      .sort((a, b) => b.info.timestamp.localeCompare(a.info.timestamp))
      .slice(0, LIMITE_BITACORA);

    if (filas.length === 0) {
      contenedor.replaceChildren(crear("p", "tool-copy", "Todavía no hay registros en este dispositivo."));
      return;
    }

    const lista = crear("ul", "bitacora");
    filas.forEach(({ registro, info }) => {
      const item = crear("li", "bitacora-item");
      const texto = crear("div", "bitacora-texto");
      texto.append(
        crear("strong", null, `${info.tipo} · ${info.folio}`),
        crear("span", null, `${hora(info.timestamp)} · ${info.detalle}`)
      );

      const acciones = crear("div", "bitacora-acciones");
      acciones.append(crear("span", `estatus estatus-${registro.estatusSync}`, ETIQUETAS_ESTATUS[registro.estatusSync]));
      if (Negocio.puedeEditarse(registro)) {
        const editar = crear("button", "button button-ghost button-small", "Editar");
        editar.type = "button";
        editar.addEventListener("click", () => abrirEdicion(registro, info));
        acciones.append(editar);
      } else if (registro.estatusSync === DB.ESTATUS.SINCRONIZADO) {
        acciones.append(crear("span", "bloqueado", "Bloqueado"));
      }

      item.append(texto, acciones);
      lista.append(item);
    });
    contenedor.replaceChildren(lista);
  }

  const modal = $("#edicion-modal");
  const formEdicion = $("#edicion-form");
  const campos = $("#edicion-campos");
  const errorEdicion = $("#edicion-error");
  let edicionActual = null;

  function campoSelect(etiqueta, nombre, opciones, valor) {
    const label = crear("label", "field");
    const select = crear("select");
    select.name = nombre;
    opciones.forEach(([valorOpcion, texto]) => {
      const opcion = crear("option", null, texto);
      opcion.value = String(valorOpcion);
      select.append(opcion);
    });
    select.value = String(valor);
    label.append(crear("span", null, etiqueta), select);
    return label;
  }

  function abrirEdicion(registro, info) {
    edicionActual = { registro, info };
    errorEdicion.textContent = "";
    $("#edicion-folio").textContent = `${info.tipo} · ${info.folio}`;

    if (info.store === DB.STORES.OUTBOX_ACCESOS) {
      const salas = Flujos.salas().map((sala) => [sala.idSala, `${sala.nombreSala} · ${sala.aforoActual}/${sala.cupoMaximo}`]);
      campos.replaceChildren(campoSelect("Sala o taller", "idSala", salas, registro.idSala));
    } else if (registro.tipoRegistro === "encuesta_salida") {
      campos.replaceChildren(campoSelect("Calificación", "calificacionEstrellas",
        [1, 2, 3, 4, 5].map((n) => [n, `${n} ★`]), registro.calificacionEstrellas));
    } else {
      const cantidad = crear("label", "field");
      const input = crear("input");
      input.name = "cantidadRecibida";
      input.type = "number";
      input.min = "0";
      input.step = "1";
      input.inputMode = "numeric";
      input.value = String(registro.cantidadRecibida);
      cantidad.append(crear("span", null, "Cantidad recibida"), input);
      campos.replaceChildren(
        cantidad,
        campoSelect("Condición", "condicionEntrega", Object.entries(ETIQUETAS_CONDICION), registro.condicionEntrega)
      );
    }

    modal.hidden = false;
    const primero = campos.querySelector("input, select");
    if (primero) {
      primero.focus();
    }
  }

  function cerrarEdicion() {
    modal.hidden = true;
    edicionActual = null;
  }

  function guardarEdicion(cambios) {
    return Negocio.editarRegistro(edicionActual.info.store, edicionActual.info.llave, cambios)
      .catch((error) => {
        // RN-05 también al editar: si el cambio crea una incidencia sin foto, se pide la evidencia.
        if (error.codigo !== "RN05_EVIDENCIA") {
          throw error;
        }
        return Flujos.tomarFoto("evidencia", "Evidencia de la entrega")
          .then((foto) => Negocio.editarRegistro(edicionActual.info.store, edicionActual.info.llave,
            Object.assign({}, cambios, { evidenciaFotoBase64: foto.base64 })));
      });
  }

  formEdicion.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!edicionActual) {
      return;
    }
    const cambios = {};
    new FormData(formEdicion).forEach((valor, clave) => {
      cambios[clave] = valor;
    });

    const botones = formEdicion.querySelectorAll("button");
    botones.forEach((boton) => {
      boton.disabled = true;
    });
    guardarEdicion(cambios)
      .then(() => {
        cerrarEdicion();
        Flujos.notificarCambio();
      })
      .catch((error) => {
        errorEdicion.textContent = error.message;
      })
      .finally(() => {
        botones.forEach((boton) => {
          boton.disabled = false;
        });
      });
  });

  $("#edicion-cancelar").addEventListener("click", cerrarEdicion);

  // ---------------------------------------------------------------------------
  // Actualización
  // ---------------------------------------------------------------------------

  function actualizar() {
    return Negocio.resumenTablero()
      .then((resumen) => {
        pintarKpis(resumen);
        pintarSalas(resumen.salas);
        pintarSatisfaccion(resumen);
        pintarBitacora(resumen);
      })
      .catch((error) => {
        $("#tablero-kpis").replaceChildren(crear("p", "tool-state tool-state-error", `No se pudo leer el tablero: ${error.message}`));
      });
  }

  document.addEventListener(Flujos.EVENTO_DATOS, () => {
    if (!vista.hidden) {
      actualizar();
    }
  });

  document.addEventListener("eventlogix:vista", (event) => {
    if (event.detail === "tablero") {
      actualizar();
      cargarReporteGlobal();
    }
  });
}());
