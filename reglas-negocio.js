"use strict";

/*
 * EventLogix · Integrante 4 — Lógica de negocio y motor anti-duplicidad.
 *
 * No toca la interfaz: recibe datos, aplica las reglas RN-01 a RN-07 y usa
 * EventLogixDB (integrante 2) para leer y encolar, y EventLogixSync (integrante 3)
 * para pedir el envío. Cada regla que bloquea rechaza con un error que lleva `codigo`.
 */
(function (scope) {
  const DB = scope.EventLogixDB;
  const STORES = DB.STORES;
  const ESTATUS = DB.ESTATUS;

  // Catálogos del evento. El Service Worker los sirve con Cache First + TTL.
  const API_DATOS = Object.freeze({
    eventos: "./api/eventos.json",
    asistentes: "./api/asistentes.json",
    proveedores: "./api/proveedores.json"
  });

  const TIPOS_PASE = ["general", "vip", "ponente"];
  const CONDICIONES = ["completa", "incompleta", "danada"];
  const CONDICIONES_INCIDENCIA = ["incompleta", "danada"];

  function crearError(codigo, mensaje, datos) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    error.datos = datos || null;
    return error;
  }

  function obtenerJSON(url) {
    return fetch(url).then((response) => {
      if (!response.ok) {
        throw new Error(`${url} respondió ${response.status}.`);
      }
      return response.json();
    });
  }

  function solicitarEnvio() {
    if (scope.EventLogixSync) {
      scope.EventLogixSync.solicitarSincronizacion().catch(() => null);
    }
  }

  function normalizarFolio(folio) {
    return String(folio || "").trim().toUpperCase();
  }

  // El turno es el día de operación: un ingreso de ayer no bloquea el de hoy.
  function mismoTurno(iso) {
    return new Date(iso).toDateString() === new Date().toDateString();
  }

  // Los intentos bloqueados se guardan como 'duplicado_bloqueado' y no cuentan como ingreso.
  function esIngresoValido(registro) {
    return registro.estatusSync !== ESTATUS.DUPLICADO_BLOQUEADO && mismoTurno(registro.timestampIngreso);
  }

  function ingresosDelTurno() {
    return DB.getAll(STORES.OUTBOX_ACCESOS).then((registros) => registros.filter(esIngresoValido));
  }

  // ---------------------------------------------------------------------------
  // Catálogos: red / Cache API → IndexedDB
  // ---------------------------------------------------------------------------

  /*
   * El padrón se fusiona en lugar de reemplazarse: se conservan las altas en sitio,
   * las fotos tomadas en puerta y el yaIngreso de los check-in de este turno.
   */
  function fusionarPadron(asistentesServidor) {
    return Promise.all([DB.getAll(STORES.PADRON_ASISTENTES), ingresosDelTurno()])
      .then(([locales, ingresos]) => {
        const porFolio = new Map(locales.map((asistente) => [asistente.folioBoleto, asistente]));
        const conIngreso = new Set(ingresos.map((registro) => registro.folioBoleto));

        const fusionados = asistentesServidor.map((servidor) => {
          const local = porFolio.get(servidor.folioBoleto) || {};
          return Object.assign({}, servidor, {
            fotoCredencialBase64: servidor.fotoCredencialBase64 || local.fotoCredencialBase64 || null,
            yaIngreso: servidor.yaIngreso === true || conIngreso.has(servidor.folioBoleto)
          });
        });
        return DB.putMany(STORES.PADRON_ASISTENTES, fusionados);
      });
  }

  /*
   * Descarga los tres catálogos en paralelo. Si uno falla (sin red y sin copia vigente),
   * se sigue trabajando con lo que ya está en IndexedDB.
   */
  function cargarCatalogos() {
    const descargas = Object.keys(API_DATOS).map((clave) => obtenerJSON(API_DATOS[clave])
      .then((datos) => ({ clave, datos }))
      .catch(() => ({ clave, datos: null })));

    return Promise.all(descargas).then((resultados) => {
      const datos = {};
      resultados.forEach((resultado) => {
        datos[resultado.clave] = resultado.datos;
      });

      return Promise.all([
        datos.eventos ? DB.replaceCatalog(STORES.EVENTOS_SALAS, datos.eventos) : null,
        datos.proveedores ? DB.replaceCatalog(STORES.PROVEEDORES_LOGISTICA, datos.proveedores) : null,
        datos.asistentes ? fusionarPadron(datos.asistentes) : null
      ]).then(() => ({
        actualizados: resultados.filter((resultado) => resultado.datos).map((resultado) => resultado.clave),
        sinActualizar: resultados.filter((resultado) => !resultado.datos).map((resultado) => resultado.clave)
      }));
    });
  }

  function obtenerEvento() {
    return DB.getAll(STORES.EVENTOS_SALAS).then((eventos) => eventos[0] || null);
  }

  function obtenerPadron() {
    return DB.getAll(STORES.PADRON_ASISTENTES);
  }

  function obtenerProveedores() {
    return DB.getAll(STORES.PROVEEDORES_LOGISTICA);
  }

  // ---------------------------------------------------------------------------
  // RN-02: aforo por sala
  // ---------------------------------------------------------------------------

  /*
   * aforoActual = aforo que trae el catálogo + ingresos registrados en este dispositivo
   * durante el turno (pendientes o sincronizados).
   */
  function estadoSalas() {
    return Promise.all([obtenerEvento(), ingresosDelTurno()]).then(([evento, ingresos]) => {
      if (!evento) {
        return [];
      }
      return evento.salas.map((sala) => {
        const locales = ingresos.filter((registro) => registro.idSala === sala.idSala).length;
        const aforoActual = sala.aforoActual + locales;
        return Object.assign({}, sala, {
          aforoActual,
          lugaresLibres: Math.max(0, sala.cupoMaximo - aforoActual),
          porcentaje: sala.cupoMaximo > 0 ? Math.min(100, Math.round(aforoActual / sala.cupoMaximo * 100)) : 100,
          llena: aforoActual >= sala.cupoMaximo
        });
      });
    });
  }

  // Lanza RN02_SALA_LLENA con las salas alternas que aún tienen lugar.
  function validarCupo(idSala, salas) {
    const sala = salas.find((item) => item.idSala === idSala);
    if (!sala) {
      throw crearError("SALA_INEXISTENTE", "Selecciona una sala o taller válido.");
    }
    if (!(sala.aforoActual < sala.cupoMaximo)) {
      throw crearError(
        "RN02_SALA_LLENA",
        `${sala.nombreSala} alcanzó el 100 % de su capacidad (${sala.aforoActual}/${sala.cupoMaximo}).`,
        { sala, alternas: salas.filter((item) => item.idSala !== idSala && !item.llena) }
      );
    }
    return sala;
  }

  // ---------------------------------------------------------------------------
  // RN-01: doble check-in (padrón + outbox_accesos)
  // ---------------------------------------------------------------------------

  /*
   * Valida un boleto del padrón para una sala. Resuelve { asistente, sala, requiereRetrato }
   * o rechaza con FOLIO_NO_ENCONTRADO, RN01_DOBLE_CHECKIN o RN02_SALA_LLENA.
   * El intento duplicado queda registrado en outbox_accesos como 'duplicado_bloqueado'.
   */
  function validarCheckIn(folioBoleto, idSala) {
    const folio = normalizarFolio(folioBoleto);
    if (!folio) {
      return Promise.reject(crearError("FOLIO_VACIO", "Escribe el folio del boleto."));
    }
    if (!idSala) {
      return Promise.reject(crearError("SALA_INEXISTENTE", "Selecciona una sala o taller válido."));
    }

    return Promise.all([
      DB.get(STORES.PADRON_ASISTENTES, folio),
      DB.obtenerAccesosPorFolio(folio),
      estadoSalas()
    ]).then(([asistente, accesos, salas]) => {
      if (!asistente) {
        throw crearError("FOLIO_NO_ENCONTRADO", `El folio ${folio} no está en el padrón. Si es un asistente nuevo, usa Alta en sitio.`);
      }

      const previos = accesos.filter(esIngresoValido)
        .sort((a, b) => a.timestampIngreso.localeCompare(b.timestampIngreso));

      if (previos.length > 0 || asistente.yaIngreso === true) {
        const previo = previos[0] || null;
        const sala = previo ? salas.find((item) => item.idSala === previo.idSala) : null;
        return DB.encolarAcceso({
          folioBoleto: folio,
          idSala,
          metodoValidacion: "padron_local",
          estatusSync: ESTATUS.DUPLICADO_BLOQUEADO
        }).then(() => {
          throw crearError(
            "RN01_DOBLE_CHECKIN",
            `${asistente.nombreCompleto} ya tiene un ingreso registrado en este turno.`,
            {
              asistente,
              timestampPrevio: previo ? previo.timestampIngreso : null,
              salaPrevia: sala ? sala.nombreSala : null
            }
          );
        });
      }

      const sala = validarCupo(idSala, salas);
      return { asistente, sala, requiereRetrato: !asistente.fotoCredencialBase64 };
    });
  }

  /*
   * Encola el ingreso como 'pendiente' y marca yaIngreso en el padrón.
   * Primero el Outbox: si fallara la segunda escritura, RN-01 sigue bloqueando por el Outbox.
   */
  function registrarCheckIn(validacion, fotoBase64, metodoValidacion) {
    const asistente = validacion.asistente;
    return DB.encolarAcceso({
      folioBoleto: asistente.folioBoleto,
      idSala: validacion.sala.idSala,
      fotoGafeteBase64: fotoBase64 || null,
      metodoValidacion: metodoValidacion || "padron_local"
    }).then((registro) => {
      const actualizado = Object.assign({}, asistente, {
        yaIngreso: true,
        fotoCredencialBase64: asistente.fotoCredencialBase64 || fotoBase64 || null
      });
      return DB.put(STORES.PADRON_ASISTENTES, actualizado).then(() => {
        solicitarEnvio();
        return { registro, asistente: actualizado, sala: validacion.sala };
      });
    });
  }

  // ---------------------------------------------------------------------------
  // RN-03: alta en sitio (la foto con cámara frontal la exige la interfaz antes de registrar)
  // ---------------------------------------------------------------------------

  function validarAltaSitio(datos, idSala) {
    const nombreCompleto = String(datos.nombreCompleto || "").trim();
    const correo = String(datos.correo || "").trim().toLowerCase();

    if (nombreCompleto.length < 3) {
      return Promise.reject(crearError("DATOS_INVALIDOS", "Escribe el nombre completo del asistente."));
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      return Promise.reject(crearError("DATOS_INVALIDOS", "Escribe un correo válido."));
    }
    if (!TIPOS_PASE.includes(datos.tipoPase)) {
      return Promise.reject(crearError("DATOS_INVALIDOS", "Selecciona el tipo de pase."));
    }

    return Promise.all([DB.getAllByIndex(STORES.PADRON_ASISTENTES, "correo", correo), estadoSalas()])
      .then(([existentes, salas]) => {
        if (existentes.length > 0) {
          throw crearError(
            "ASISTENTE_EXISTENTE",
            `Ese correo ya está en el padrón con el folio ${existentes[0].folioBoleto}. Valida su boleto en lugar de darlo de alta.`
          );
        }
        const sala = validarCupo(idSala, salas);
        return { datos: { nombreCompleto, correo, tipoPase: datos.tipoPase }, sala };
      });
  }

  function crearFolioBoleto() {
    const aleatorio = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `SIT-${Date.now().toString(36).toUpperCase()}${aleatorio}`;
  }

  function registrarAltaSitio(validacion, fotoBase64) {
    if (!fotoBase64) {
      return Promise.reject(crearError("RN03_SIN_RETRATO", "La credencial en sitio requiere el retrato del asistente."));
    }

    const asistente = Object.assign({ folioBoleto: crearFolioBoleto() }, validacion.datos, {
      fotoCredencialBase64: fotoBase64,
      yaIngreso: false
    });
    return DB.put(STORES.PADRON_ASISTENTES, asistente)
      .then(() => registrarCheckIn({ asistente, sala: validacion.sala }, fotoBase64, "alta_sitio"));
  }

  // ---------------------------------------------------------------------------
  // RN-04 / RN-05: recepción de proveedores
  // ---------------------------------------------------------------------------

  function requiereEvidencia(proveedor, cantidadRecibida, condicionEntrega) {
    return CONDICIONES_INCIDENCIA.includes(condicionEntrega)
      || Number(cantidadRecibida) < Number(proveedor.cantidadPactada);
  }

  function validarCantidad(cantidadRecibida) {
    const cantidad = Number(cantidadRecibida);
    if (cantidadRecibida === "" || !Number.isInteger(cantidad) || cantidad < 0) {
      throw crearError("DATOS_INVALIDOS", "Escribe la cantidad recibida (número entero, 0 o mayor).");
    }
    return cantidad;
  }

  /*
   * datos: { proveedor, cantidadRecibida, condicionEntrega, zona, andenManual, evidenciaFotoBase64 }.
   * zona es lo que devuelve EventLogixGeo.validarZonaDescarga() (RN-04).
   */
  function registrarRecepcion(datos) {
    return new Promise((resolve) => {
      if (!datos.proveedor) {
        throw crearError("DATOS_INVALIDOS", "Selecciona el proveedor.");
      }
      const cantidad = validarCantidad(datos.cantidadRecibida);
      if (!CONDICIONES.includes(datos.condicionEntrega)) {
        throw crearError("DATOS_INVALIDOS", "Indica la condición de la entrega.");
      }
      if (!datos.zona) {
        throw crearError("RN04_SIN_ZONA", "Falta validar la zona de descarga.");
      }
      const andenManual = String(datos.andenManual || "").trim();
      if (datos.zona.estado === "plan_b_manual" && !andenManual) {
        throw crearError("RN04_PLAN_B", "Plan B: captura el número de andén o puerta física.");
      }
      if (requiereEvidencia(datos.proveedor, cantidad, datos.condicionEntrega) && !datos.evidenciaFotoBase64) {
        throw crearError("RN05_EVIDENCIA", "La entrega tiene incidencias: se requiere al menos 1 fotografía de evidencia.");
      }

      const coordenadas = datos.zona.coordenadasPuerta;
      resolve({
        tipoRegistro: "recepcion_proveedor",
        idProveedor: datos.proveedor.idProveedor,
        cantidadRecibida: cantidad,
        condicionEntrega: datos.condicionEntrega,
        coordenadasPuerta: coordenadas
          ? { lat: coordenadas.lat, lng: coordenadas.lng, precisionMetros: coordenadas.precisionMetros }
          : null,
        andenManual: andenManual || null,
        fueraZonaDescarga: datos.zona.fueraZonaDescarga === true,
        evidenciaFotoBase64: datos.evidenciaFotoBase64 || null
      });
    })
      .then((registro) => DB.encolarRegistroLogistica(registro))
      .then((registro) => {
        solicitarEnvio();
        return registro;
      });
  }

  // ---------------------------------------------------------------------------
  // RN-07: encuesta de salida y edición de registros pendientes
  // ---------------------------------------------------------------------------

  function registrarEncuesta(calificacionEstrellas) {
    return DB.encolarRegistroLogistica({
      tipoRegistro: "encuesta_salida",
      calificacionEstrellas: Number(calificacionEstrellas)
    }).then((registro) => {
      solicitarEnvio();
      return registro;
    });
  }

  function puedeEditarse(registro) {
    return registro.estatusSync === ESTATUS.PENDIENTE;
  }

  /*
   * Edición individual de un registro del Outbox. Solo 'pendiente' (RN-07):
   * un registro sincronizado o un intento bloqueado no se modifica.
   * Vuelve a aplicar RN-02 al cambiar de sala y RN-05 al cambiar una recepción.
   */
  function editarRegistro(storeName, folio, cambios) {
    return DB.get(storeName, folio).then((registro) => {
      if (!registro) {
        throw crearError("NO_EXISTE", `No existe el registro ${folio}.`);
      }
      if (!puedeEditarse(registro)) {
        throw crearError("RN07_BLOQUEADO", `El registro está '${registro.estatusSync}' y quedó bloqueado contra edición.`);
      }

      if (storeName === STORES.OUTBOX_ACCESOS) {
        if (cambios.idSala === registro.idSala) {
          return registro;
        }
        return estadoSalas().then((salas) => {
          validarCupo(cambios.idSala, salas);
          return DB.actualizarRegistroOutbox(storeName, folio, { idSala: cambios.idSala });
        });
      }

      if (registro.tipoRegistro === "encuesta_salida") {
        const estrellas = Number(cambios.calificacionEstrellas);
        if (!Number.isInteger(estrellas) || estrellas < 1 || estrellas > 5) {
          throw crearError("DATOS_INVALIDOS", "La calificación debe ser de 1 a 5 estrellas.");
        }
        return DB.actualizarRegistroOutbox(storeName, folio, { calificacionEstrellas: estrellas });
      }

      return DB.get(STORES.PROVEEDORES_LOGISTICA, registro.idProveedor).then((proveedor) => {
        const cantidad = validarCantidad(cambios.cantidadRecibida);
        if (!CONDICIONES.includes(cambios.condicionEntrega)) {
          throw crearError("DATOS_INVALIDOS", "Indica la condición de la entrega.");
        }
        const evidencia = cambios.evidenciaFotoBase64 || registro.evidenciaFotoBase64;
        if (proveedor && requiereEvidencia(proveedor, cantidad, cambios.condicionEntrega) && !evidencia) {
          throw crearError("RN05_EVIDENCIA", "Con este cambio la entrega tiene incidencias: se requiere una fotografía de evidencia.");
        }
        return DB.actualizarRegistroOutbox(storeName, folio, {
          cantidadRecibida: cantidad,
          condicionEntrega: cambios.condicionEntrega,
          evidenciaFotoBase64: evidencia || null
        });
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Tablero de aforo y satisfacción
  // ---------------------------------------------------------------------------

  function resumenTablero() {
    return Promise.all([
      estadoSalas(),
      DB.getAll(STORES.OUTBOX_ACCESOS),
      DB.getAll(STORES.OUTBOX_LOGISTICA_ENCUESTAS),
      obtenerProveedores()
    ]).then(([salas, accesos, logistica, proveedores]) => {
      const proveedorPorId = new Map(proveedores.map((proveedor) => [proveedor.idProveedor, proveedor]));
      const ingresos = accesos.filter(esIngresoValido);
      const recepciones = logistica.filter((registro) => registro.tipoRegistro === "recepcion_proveedor");
      const encuestas = logistica.filter((registro) => registro.tipoRegistro === "encuesta_salida");
      const distribucion = [1, 2, 3, 4, 5].map((estrellas) => (
        encuestas.filter((registro) => registro.calificacionEstrellas === estrellas).length
      ));
      const suma = encuestas.reduce((total, registro) => total + registro.calificacionEstrellas, 0);
      const todos = accesos.concat(logistica);

      return {
        salas,
        aforoTotal: salas.reduce((total, sala) => total + sala.aforoActual, 0),
        cupoTotal: salas.reduce((total, sala) => total + sala.cupoMaximo, 0),
        ingresos: ingresos.length,
        altasSitio: ingresos.filter((registro) => registro.metodoValidacion === "alta_sitio").length,
        bloqueados: accesos.filter((registro) => registro.estatusSync === ESTATUS.DUPLICADO_BLOQUEADO
          && mismoTurno(registro.timestampIngreso)).length,
        recepciones: recepciones.length,
        incidencias: recepciones.filter((registro) => {
          const proveedor = proveedorPorId.get(registro.idProveedor);
          return proveedor
            ? requiereEvidencia(proveedor, registro.cantidadRecibida, registro.condicionEntrega)
            : CONDICIONES_INCIDENCIA.includes(registro.condicionEntrega);
        }).length,
        fueraZona: recepciones.filter((registro) => registro.fueraZonaDescarga).length,
        encuestas: encuestas.length,
        promedio: encuestas.length > 0 ? suma / encuestas.length : null,
        distribucion,
        pendientes: todos.filter((registro) => registro.estatusSync === ESTATUS.PENDIENTE).length,
        sincronizados: todos.filter((registro) => registro.estatusSync === ESTATUS.SINCRONIZADO).length,
        accesos,
        logistica,
        proveedorPorId
      };
    });
  }

  scope.EventLogixNegocio = Object.freeze({
    API_DATOS,
    TIPOS_PASE,
    CONDICIONES,
    cargarCatalogos,
    obtenerEvento,
    obtenerPadron,
    obtenerProveedores,
    estadoSalas,
    validarCheckIn,
    registrarCheckIn,
    validarAltaSitio,
    registrarAltaSitio,
    requiereEvidencia,
    registrarRecepcion,
    registrarEncuesta,
    puedeEditarse,
    editarRegistro,
    resumenTablero
  });
}(window));
