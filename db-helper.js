"use strict";

/*
 * EventLogix · Integrante 2 — Motor de persistencia (IndexedDB + patrón Outbox).
 *
 * Mini-wrapper promisificado sin librerías externas y sin async/await.
 * Funciona tanto en la página (window) como en el Service Worker (self),
 * para que el módulo de sincronización pueda leer y actualizar el Outbox.
 */
(function (scope) {
  const DB_NAME = "eventlogix-db";
  const DB_VERSION = 1;

  const STORES = Object.freeze({
    EVENTOS_SALAS: "eventos_salas",
    PADRON_ASISTENTES: "padron_asistentes",
    PROVEEDORES_LOGISTICA: "proveedores_logistica",
    OUTBOX_ACCESOS: "outbox_accesos",
    OUTBOX_LOGISTICA_ENCUESTAS: "outbox_logistica_encuestas"
  });

  const ESTATUS = Object.freeze({
    PENDIENTE: "pendiente",
    SINCRONIZADO: "sincronizado",
    DUPLICADO_BLOQUEADO: "duplicado_bloqueado"
  });

  const OUTBOX_STORES = [STORES.OUTBOX_ACCESOS, STORES.OUTBOX_LOGISTICA_ENCUESTAS];

  // Esquema de la sección 2 del proyecto: llave primaria e índices por Object Store.
  const SCHEMA = [
    {
      name: STORES.EVENTOS_SALAS,
      keyPath: "idEvento",
      indexes: [{ name: "fecha", keyPath: "fecha" }]
    },
    {
      name: STORES.PADRON_ASISTENTES,
      keyPath: "folioBoleto",
      indexes: [
        { name: "tipoPase", keyPath: "tipoPase" },
        { name: "correo", keyPath: "correo" }
      ]
    },
    {
      name: STORES.PROVEEDORES_LOGISTICA,
      keyPath: "idProveedor",
      indexes: [{ name: "recursoEntregado", keyPath: "recursoEntregado" }]
    },
    {
      name: STORES.OUTBOX_ACCESOS,
      keyPath: "folioCheckIn",
      indexes: [
        { name: "folioBoleto", keyPath: "folioBoleto" },
        { name: "idSala", keyPath: "idSala" },
        { name: "estatusSync", keyPath: "estatusSync" },
        { name: "timestampIngreso", keyPath: "timestampIngreso" }
      ]
    },
    {
      name: STORES.OUTBOX_LOGISTICA_ENCUESTAS,
      keyPath: "folioRegistro",
      indexes: [
        { name: "tipoRegistro", keyPath: "tipoRegistro" },
        { name: "idProveedor", keyPath: "idProveedor" },
        { name: "estatusSync", keyPath: "estatusSync" }
      ]
    }
  ];

  let dbPromise = null;

  // ---------------------------------------------------------------------------
  // Apertura y migración del esquema
  // ---------------------------------------------------------------------------

  function openDB() {
    if (dbPromise) {
      return dbPromise;
    }

    dbPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in scope)) {
        reject(new Error("Este navegador no es compatible con IndexedDB."));
        return;
      }

      const request = scope.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = request.result;
        const upgradeTx = request.transaction;

        SCHEMA.forEach((definition) => {
          const store = db.objectStoreNames.contains(definition.name)
            ? upgradeTx.objectStore(definition.name)
            : db.createObjectStore(definition.name, { keyPath: definition.keyPath });

          definition.indexes.forEach((index) => {
            if (!store.indexNames.contains(index.name)) {
              store.createIndex(index.name, index.keyPath, { unique: false });
            }
          });
        });

        console.info(`[db-helper] Esquema actualizado de v${event.oldVersion} a v${event.newVersion}.`);
      };

      request.onsuccess = () => {
        const db = request.result;
        // Si otra pestaña sube la versión, se cierra esta conexión para no bloquearla.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("La base de datos está abierta en otra pestaña con una versión anterior."));
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });

    return dbPromise;
  }

  // ---------------------------------------------------------------------------
  // Transacciones genéricas
  // ---------------------------------------------------------------------------

  /*
   * Ejecuta `work(stores, tx)` dentro de una transacción y resuelve cuando la
   * transacción termina (tx.oncomplete), no cuando termina cada request.
   * `work` puede devolver un valor o un IDBRequest; su resultado se entrega al resolver.
   */
  function runTransaction(storeNames, mode, work) {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];

    return openDB().then((db) => new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(names, mode);
      } catch (error) {
        reject(error);
        return;
      }

      const stores = {};
      names.forEach((name) => {
        stores[name] = tx.objectStore(name);
      });

      let outcome;
      let workError = null;

      tx.oncomplete = () => {
        resolve(outcome instanceof IDBRequest ? outcome.result : outcome);
      };
      tx.onerror = () => reject(workError || tx.error);
      tx.onabort = () => reject(workError || tx.error || new Error("La transacción fue cancelada."));

      try {
        outcome = work(stores, tx);
      } catch (error) {
        workError = error;
        tx.abort();
      }
    }));
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function put(storeName, record) {
    return runTransaction(storeName, "readwrite", (stores) => stores[storeName].put(record));
  }

  function putMany(storeName, records) {
    return runTransaction(storeName, "readwrite", (stores) => {
      records.forEach((record) => stores[storeName].put(record));
      return records.length;
    });
  }

  function get(storeName, key) {
    return runTransaction(storeName, "readonly", (stores) => stores[storeName].get(key));
  }

  function getAll(storeName) {
    return runTransaction(storeName, "readonly", (stores) => stores[storeName].getAll());
  }

  function getAllByIndex(storeName, indexName, value) {
    return runTransaction(storeName, "readonly", (stores) => (
      stores[storeName].index(indexName).getAll(value)
    ));
  }

  function count(storeName, indexName, value) {
    return runTransaction(storeName, "readonly", (stores) => (
      indexName ? stores[storeName].index(indexName).count(value) : stores[storeName].count()
    ));
  }

  function remove(storeName, key) {
    return runTransaction(storeName, "readwrite", (stores) => stores[storeName].delete(key));
  }

  /*
   * Reemplaza el contenido de un catálogo (padrón, proveedores o eventos)
   * en una sola transacción: si falla un registro, no se pierde la copia anterior.
   */
  function replaceCatalog(storeName, records) {
    if (OUTBOX_STORES.includes(storeName)) {
      return Promise.reject(new Error("Los Outbox no se reemplazan como catálogos."));
    }

    return runTransaction(storeName, "readwrite", (stores) => {
      stores[storeName].clear();
      records.forEach((record) => stores[storeName].put(record));
      return records.length;
    });
  }

  // ---------------------------------------------------------------------------
  // Patrón Outbox
  // ---------------------------------------------------------------------------

  function createFolio(prefix) {
    const random = scope.crypto && typeof scope.crypto.randomUUID === "function"
      ? scope.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(16).slice(2, 10);
    return `${prefix}-${Date.now().toString(36).toUpperCase()}-${random.toUpperCase()}`;
  }

  function requireFields(record, fields) {
    const missing = fields.filter((field) => record[field] === undefined || record[field] === null || record[field] === "");
    if (missing.length > 0) {
      throw new Error(`Faltan campos obligatorios: ${missing.join(", ")}`);
    }
  }

  // Entidad RegistroAcceso → outbox_accesos
  function encolarAcceso(datos) {
    return new Promise((resolve) => {
      requireFields(datos, ["folioBoleto", "idSala"]);
      resolve({
        folioCheckIn: datos.folioCheckIn || createFolio("CHK"),
        folioBoleto: datos.folioBoleto,
        idSala: datos.idSala,
        timestampIngreso: datos.timestampIngreso || new Date().toISOString(),
        fotoGafeteBase64: datos.fotoGafeteBase64 || null,
        metodoValidacion: datos.metodoValidacion === "alta_sitio" ? "alta_sitio" : "padron_local",
        estatusSync: datos.estatusSync === ESTATUS.DUPLICADO_BLOQUEADO
          ? ESTATUS.DUPLICADO_BLOQUEADO
          : ESTATUS.PENDIENTE
      });
    }).then((registro) => (
      runTransaction(STORES.OUTBOX_ACCESOS, "readwrite", (stores) => {
        stores[STORES.OUTBOX_ACCESOS].add(registro);
      }).then(() => registro)
    ));
  }

  // Entidad EntregaLogisticaYEvaluacion → outbox_logistica_encuestas
  function encolarRegistroLogistica(datos) {
    return new Promise((resolve) => {
      requireFields(datos, ["tipoRegistro"]);
      if (!["recepcion_proveedor", "encuesta_salida"].includes(datos.tipoRegistro)) {
        throw new Error("tipoRegistro debe ser 'recepcion_proveedor' o 'encuesta_salida'.");
      }

      const base = {
        folioRegistro: datos.folioRegistro || createFolio(datos.tipoRegistro === "encuesta_salida" ? "ENC" : "REC"),
        tipoRegistro: datos.tipoRegistro,
        timestampRegistro: datos.timestampRegistro || new Date().toISOString(),
        estatusSync: ESTATUS.PENDIENTE
      };

      if (datos.tipoRegistro === "recepcion_proveedor") {
        requireFields(datos, ["idProveedor", "condicionEntrega"]);
        if (!["completa", "incompleta", "danada"].includes(datos.condicionEntrega)) {
          throw new Error("condicionEntrega debe ser 'completa', 'incompleta' o 'danada'.");
        }
        resolve(Object.assign(base, {
          idProveedor: datos.idProveedor,
          cantidadRecibida: Number(datos.cantidadRecibida) || 0,
          condicionEntrega: datos.condicionEntrega,
          coordenadasPuerta: datos.coordenadasPuerta || null,
          andenManual: datos.andenManual || null,
          fueraZonaDescarga: datos.fueraZonaDescarga === true,
          evidenciaFotoBase64: datos.evidenciaFotoBase64 || null,
          calificacionEstrellas: null
        }));
        return;
      }

      const estrellas = Number(datos.calificacionEstrellas);
      if (!Number.isInteger(estrellas) || estrellas < 1 || estrellas > 5) {
        throw new Error("calificacionEstrellas debe ser un entero entre 1 y 5.");
      }
      resolve(Object.assign(base, {
        idProveedor: null,
        cantidadRecibida: null,
        condicionEntrega: null,
        coordenadasPuerta: null,
        evidenciaFotoBase64: null,
        calificacionEstrellas: estrellas
      }));
    }).then((registro) => (
      runTransaction(STORES.OUTBOX_LOGISTICA_ENCUESTAS, "readwrite", (stores) => {
        stores[STORES.OUTBOX_LOGISTICA_ENCUESTAS].add(registro);
      }).then(() => registro)
    ));
  }

  function obtenerPendientes(storeName) {
    if (!OUTBOX_STORES.includes(storeName)) {
      return Promise.reject(new Error(`${storeName} no es un Outbox.`));
    }
    return getAllByIndex(storeName, "estatusSync", ESTATUS.PENDIENTE);
  }

  function obtenerTodosPendientes() {
    return Promise.all(OUTBOX_STORES.map((storeName) => obtenerPendientes(storeName)))
      .then(([accesos, logistica]) => ({ accesos, logistica }));
  }

  function obtenerAccesosPorFolio(folioBoleto) {
    return getAllByIndex(STORES.OUTBOX_ACCESOS, "folioBoleto", folioBoleto);
  }

  /*
   * Cambio de estado transaccional: lee y escribe en la misma transacción
   * para que nadie modifique el registro entre la lectura y la escritura.
   * Transiciones permitidas: pendiente → sincronizado | duplicado_bloqueado.
   */
  function cambiarEstatus(storeName, key, nuevoEstatus) {
    if (!OUTBOX_STORES.includes(storeName)) {
      return Promise.reject(new Error(`${storeName} no es un Outbox.`));
    }
    if (![ESTATUS.SINCRONIZADO, ESTATUS.DUPLICADO_BLOQUEADO].includes(nuevoEstatus)) {
      return Promise.reject(new Error(`Estatus no permitido: ${nuevoEstatus}`));
    }

    return runTransaction(storeName, "readwrite", (stores) => {
      const store = stores[storeName];
      const result = { registro: null, error: null };
      const lectura = store.get(key);

      lectura.onsuccess = () => {
        const registro = lectura.result;
        if (!registro) {
          result.error = new Error(`No existe el registro ${key}.`);
          return;
        }
        if (registro.estatusSync !== ESTATUS.PENDIENTE) {
          result.error = new Error(`El registro ${key} ya está en estado '${registro.estatusSync}'.`);
          return;
        }

        registro.estatusSync = nuevoEstatus;
        if (nuevoEstatus === ESTATUS.SINCRONIZADO) {
          registro.timestampSync = new Date().toISOString();
        }
        store.put(registro);
        result.registro = registro;
      };

      return result;
    }).then((result) => {
      if (result.error) {
        throw result.error;
      }
      return result.registro;
    });
  }

  function marcarSincronizado(storeName, key) {
    return cambiarEstatus(storeName, key, ESTATUS.SINCRONIZADO);
  }

  function marcarDuplicadoBloqueado(storeName, key) {
    return cambiarEstatus(storeName, key, ESTATUS.DUPLICADO_BLOQUEADO);
  }

  /*
   * Edición individual de un registro del Outbox.
   * RN-07: un registro 'sincronizado' queda bloqueado contra edición.
   * No se permite cambiar la llave ni el estatus por esta vía.
   */
  function actualizarRegistroOutbox(storeName, key, cambios) {
    if (!OUTBOX_STORES.includes(storeName)) {
      return Promise.reject(new Error(`${storeName} no es un Outbox.`));
    }

    return get(storeName, key).then((registro) => {
      if (!registro) {
        throw new Error(`No existe el registro ${key}.`);
      }
      if (registro.estatusSync === ESTATUS.SINCRONIZADO) {
        throw new Error("El registro ya fue sincronizado y no se puede editar.");
      }

      const actualizado = Object.assign({}, registro, cambios, {
        [SCHEMA.find((definition) => definition.name === storeName).keyPath]: key,
        estatusSync: registro.estatusSync
      });
      return put(storeName, actualizado).then(() => actualizado);
    });
  }

  function eliminarRegistroOutbox(storeName, key) {
    return get(storeName, key).then((registro) => {
      if (registro && registro.estatusSync === ESTATUS.SINCRONIZADO) {
        throw new Error("El registro ya fue sincronizado y no se puede eliminar.");
      }
      return remove(storeName, key);
    });
  }

  function resumenOutbox() {
    return Promise.all(OUTBOX_STORES.map((storeName) => Promise.all([
      count(storeName, "estatusSync", ESTATUS.PENDIENTE),
      count(storeName, "estatusSync", ESTATUS.SINCRONIZADO),
      count(storeName, "estatusSync", ESTATUS.DUPLICADO_BLOQUEADO)
    ]).then(([pendiente, sincronizado, duplicadoBloqueado]) => ({
      store: storeName,
      pendiente,
      sincronizado,
      duplicado_bloqueado: duplicadoBloqueado
    }))));
  }

  scope.EventLogixDB = Object.freeze({
    DB_NAME,
    DB_VERSION,
    STORES,
    ESTATUS,
    openDB,
    put,
    putMany,
    get,
    getAll,
    getAllByIndex,
    count,
    remove,
    replaceCatalog,
    encolarAcceso,
    encolarRegistroLogistica,
    obtenerPendientes,
    obtenerTodosPendientes,
    obtenerAccesosPorFolio,
    marcarSincronizado,
    marcarDuplicadoBloqueado,
    actualizarRegistroOutbox,
    eliminarRegistroOutbox,
    resumenOutbox
  });
}(self));
