# EventLogix

**Plataforma PWA de acreditación, control de acceso y logística para eventos masivos**

| Información | Detalle |
|---|---|
| Asignatura | Desarrollo de Aplicaciones Web Progresivas (PWA) |
| Equipo | 4 integrantes |
| Enfoque | Aplicación instalable y offline-first |
| Despliegue | GitHub Pages mediante HTTPS |

## 1. Objetivo del proyecto

EventLogix busca mantener operativos los procesos de un evento cuando la red móvil o el Wi-Fi del recinto están saturados o no disponibles. El sistema contempla:

- Acreditación y control de acceso de asistentes.
- Registro de entregas e incidencias de proveedores.
- Emisión de credenciales digitales en sitio.
- Encuestas de salida y consulta de métricas.

## 2. Restricciones técnicas del equipo

- **JavaScript Vanilla:** no se permiten frameworks ni librerías externas para la PWA o la persistencia.
- **Asincronía con Promises explícitas:** usar `Promise`, `.then()`, `.catch()` y `.finally()`; no usar `async`/`await`.
- **PWA instalable:** utilizar Service Worker, Cache API y un manifiesto web.
- **Rutas relativas:** la aplicación debe funcionar desde una ruta de proyecto de GitHub Pages.
- **Compatibilidad móvil:** probar tanto Android/Chrome como iOS/Safari.
- **Operación offline:** cada módulo debe definir cómo conserva y presenta los datos cuando no hay conexión.

## 3. Reparto del trabajo

### Integrante 1 — Arquitectura base, Cache API e instalación

**Alcance implementado en este repositorio:**

- App Shell y registro del Service Worker.
- Manifiesto e iconos PNG de 192 × 192 y 512 × 512.
- Botón de instalación en navegadores compatibles y guía manual para iOS.
- Precaché de la interfaz y caché dinámica de datos con TTL.
- Caché de reportes con fallback offline y límite FIFO de 30 solicitudes.

**Fuera del alcance de este módulo:** IndexedDB, patrón Outbox, sincronización en segundo plano, cámara, GPS, reglas de negocio y tablero. Esos componentes corresponden a los integrantes 2, 3 y 4.

### Integrante 2 — Persistencia local (IndexedDB + patrón Outbox)

**Alcance implementado en este repositorio:**

- Wrapper promisificado de IndexedDB en `db-helper.js`, sin librerías externas y sin `async`/`await`.
- Object Stores para las cinco entidades del sistema: `eventos_salas`, `padron_asistentes`, `proveedores_logistica`, `outbox_accesos` y `outbox_logistica_encuestas`.
- Estados transaccionales `pendiente`, `sincronizado` y `duplicado_bloqueado`.
- Bloqueo de edición y borrado de registros ya sincronizados (parte de persistencia de RN-07).

**Fuera del alcance de este módulo:** enviar los registros al servidor, Background Sync, cámara, GPS y la decisión de bloquear un doble check-in o un cupo lleno. El módulo ofrece las consultas que esos componentes necesitan.

### Integrante 3 — Sincronización en segundo plano y hardware

**Alcance implementado en este repositorio:**

- Background Sync (`sync` en `sw.js`) que envía los dos Outbox con `Promise.all`, aunque la app esté cerrada.
- Aviso a las pestañas abiertas con `postMessage` y respaldo con el evento `online` para Safari/iOS (sin `SyncManager`).
- Tarjeta de Pre-Permiso reutilizable antes de pedir cámara o ubicación.
- `camera-helper.js`: cámara frontal (retrato) y trasera (evidencia), liberación con `track.stop()` y compresión JPEG en `<canvas>` (RN-06).
- `geo-helper.js`: ubicación promisificada con timeout, distancia al muelle y Plan B manual (RN-04).

**Fuera del alcance de este módulo:** decidir cuándo se exige una foto o se bloquea un acceso, armar la credencial y los formularios de acreditación, recepción y encuesta. Esos flujos corresponden al integrante 4 y usan las funciones de este módulo.

### Integrante 4 — Reglas de negocio y métricas

- Evitar doble check-in y controlar cupos por sala.
- Validar recepciones de proveedores.
- Presentar aforo y satisfacción del evento.

## 4. Módulo del integrante 1

### Estructura

```text
.
├── index.html
├── styles.css
├── app.js
├── db-helper.js
├── sync-helper.js
├── permisos-helper.js
├── camera-helper.js
├── geo-helper.js
├── panel-hardware.js
├── sw.js
├── manifest.json
└── icons/
    ├── icon-192.png
    └── icon-512.png
```

### Estrategias de caché

| Recurso | Estrategia | Vigencia / límite | Uso |
|---|---|---|---|
| App Shell (HTML, CSS, JS, manifiesto e iconos) | Precaché y cache-first | Se actualiza al cambiar la versión del caché | Mostrar la interfaz sin conexión |
| Agenda, salas y proveedores | Cache-first con TTL; si venció, red y se vuelve a guardar | TTL de 24 horas | Validación instantánea en puerta y muelle |
| Padrón de asistentes | Cache-first con TTL; si venció, red y se vuelve a guardar | TTL de 12 horas | Validación instantánea en puerta |
| Reportes y métricas | Network-first; fallback a la última respuesta almacenada | Máximo 30 solicitudes, FIFO | Mantener disponibles las consultas recientes |

Cada respuesta de datos se guarda con el header `x-sw-timestamp` (momento en que se guardó). Mientras la copia esté dentro de su TTL se responde sin tocar la red; si venció y no hay conexión, el Service Worker responde `503` con un mensaje en JSON.

Las rutas de datos que entiende el Service Worker son `GET` bajo `/api/agenda`, `/api/attendees`, `/api/providers`, `/api/rooms`, `/api/reports` y `/api/metrics`, con o sin extensión `.json` (por ejemplo `./api/attendees.json`, para servir datos estáticos desde GitHub Pages). Las respuestas de datos se guardan en Cache API; la persistencia transaccional en IndexedDB queda a cargo del integrante 2.

La primera visita debe hacerse con conexión y desde HTTPS o `localhost` para que el navegador instale el Service Worker y guarde los archivos locales. Después, HTML, CSS, JavaScript, manifiesto e iconos se sirven desde caché cuando no hay internet. La interfaz no muestra un aviso de desconexión.

### Instalación

- Android/Chrome: se muestra el botón **Instalar aplicación** cuando el navegador ofrece `beforeinstallprompt`.
- iOS/Safari: se indican los pasos manuales **Compartir → Agregar a pantalla de inicio**; `index.html` incluye `<link rel="apple-touch-icon">` para el ícono de inicio.
- `manifest.json`: `display: "standalone"`, `start_url: "./index.html"`, `scope: "./"` e íconos PNG de 192 × 192 y 512 × 512.
- La aplicación no solicita permisos de cámara o ubicación al iniciar.

## 5. Módulo del integrante 2

`db-helper.js` se carga antes de `app.js`, forma parte del App Shell precacheado y expone el objeto global `EventLogixDB`. Usa `self`, por lo que también puede cargarse en el Service Worker con `importScripts("./db-helper.js")` para el módulo de sincronización.

### Base de datos

- Nombre: `eventlogix-db`, versión `1`.
- `onupgradeneeded` crea los Object Stores y los índices que falten; no borra datos existentes.
- Cada operación se envuelve en `new Promise` y se resuelve en `tx.oncomplete`; `tx.onerror` y `tx.onabort` rechazan la promesa.
- Si otra pestaña abre una versión más nueva, la conexión se cierra en `onversionchange`.

### Esquema de Object Stores

| Object Store | Entidad | Llave (`keyPath`) | Índices |
|---|---|---|---|
| `eventos_salas` | `EventosYSalas` | `idEvento` | `fecha` |
| `padron_asistentes` | `Asistentes` | `folioBoleto` | `tipoPase`, `correo` |
| `proveedores_logistica` | `ProveedoresLogistica` | `idProveedor` | `recursoEntregado` |
| `outbox_accesos` | `RegistroAcceso` | `folioCheckIn` | `folioBoleto`, `idSala`, `estatusSync`, `timestampIngreso` |
| `outbox_logistica_encuestas` | `EntregaLogisticaYEvaluacion` | `folioRegistro` | `tipoRegistro`, `idProveedor`, `estatusSync` |

Los tres primeros son catálogos: se reemplazan completos con `replaceCatalog()` en una sola transacción, de modo que una carga fallida no borra la copia anterior. Los dos `outbox_*` guardan lo que se registra en el evento hasta que se sincroniza.

### Atributos de los registros del Outbox

**`outbox_accesos`:** `folioCheckIn` (se genera como `CHK-…` si no se indica), `folioBoleto`, `idSala`, `timestampIngreso` (ISO 8601), `fotoGafeteBase64`, `metodoValidacion` (`padron_local` | `alta_sitio`) y `estatusSync`.

**`outbox_logistica_encuestas`:** `folioRegistro` (`REC-…` o `ENC-…`), `tipoRegistro` (`recepcion_proveedor` | `encuesta_salida`), `timestampRegistro`, `idProveedor`, `cantidadRecibida`, `condicionEntrega` (`completa` | `incompleta` | `danada`), `coordenadasPuerta` (`lat`, `lng`, `precisionMetros`), `andenManual` (Plan B), `fueraZonaDescarga`, `evidenciaFotoBase64`, `calificacionEstrellas` (entero de 1 a 5) y `estatusSync`.

Al encolar se validan los campos obligatorios y los valores permitidos; un registro inválido no se guarda.

### Estados y transiciones

```text
pendiente ──► sincronizado          (marcarSincronizado)
pendiente ──► duplicado_bloqueado   (marcarDuplicadoBloqueado)
```

- Todo registro nuevo entra como `pendiente` (un acceso rechazado puede guardarse directamente como `duplicado_bloqueado` para dejar constancia).
- El cambio de estado lee y escribe el registro en la **misma transacción**; solo se acepta si el registro sigue en `pendiente`.
- Un registro `sincronizado` no se puede editar con `actualizarRegistroOutbox()` ni eliminar con `eliminarRegistroOutbox()`.

### API de `EventLogixDB`

| Función | Uso |
|---|---|
| `openDB()` | Abre (una sola vez) la base y aplica el esquema. |
| `put`, `putMany`, `get`, `getAll`, `getAllByIndex`, `count`, `remove` | Operaciones genéricas sobre cualquier Object Store. |
| `replaceCatalog(store, registros)` | Carga el padrón, proveedores o eventos para trabajar offline. |
| `encolarAcceso(datos)` | Guarda un `RegistroAcceso` en `outbox_accesos`. |
| `encolarRegistroLogistica(datos)` | Guarda una recepción de proveedor o una encuesta. |
| `obtenerPendientes(store)` / `obtenerTodosPendientes()` | Registros que el módulo de sincronización debe enviar. |
| `obtenerAccesosPorFolio(folioBoleto)` | Ingresos previos de un boleto; base para que el integrante 4 aplique RN-01. |
| `marcarSincronizado(store, folio)` / `marcarDuplicadoBloqueado(store, folio)` | Cambian el estado de un registro pendiente. |
| `actualizarRegistroOutbox(store, folio, cambios)` / `eliminarRegistroOutbox(store, folio)` | Edición individual; rechazada si el registro ya está sincronizado. |
| `resumenOutbox()` | Conteo por estado de cada Outbox. |

Ejemplo:

```js
EventLogixDB.encolarAcceso({ folioBoleto: "EVT-0001", idSala: "SALA-A", metodoValidacion: "padron_local" })
  .then((registro) => EventLogixDB.marcarSincronizado(EventLogixDB.STORES.OUTBOX_ACCESOS, registro.folioCheckIn))
  .catch((error) => console.error(error.message));
```

### Validación del módulo 2

1. Abrir la app desde `localhost` o HTTPS y esperar el estado de la tarjeta **Persistencia local** (muestra los registros pendientes).
2. En DevTools → Application → IndexedDB, confirmar la base `eventlogix-db` con sus cinco Object Stores e índices.
3. En la consola, ejecutar el ejemplo anterior y revisar que el registro cambie de `pendiente` a `sincronizado`.
4. Intentar `EventLogixDB.actualizarRegistroOutbox(...)` sobre ese registro: debe rechazarse.
5. Desconectar la red y repetir el encolado: los registros deben guardarse igual.

## 6. Módulo del integrante 3

Todos los archivos forman parte del App Shell precacheado (caché `eventlogix-v5-shell`). `sync-helper.js` usa `self` como `db-helper.js`, así que el Service Worker carga ambos con `importScripts("./db-helper.js", "./sync-helper.js")`.

### Sincronización (`sync-helper.js` → `EventLogixSync`)

```text
encolar registro ──► solicitarSincronizacion()
                       ├─ con SyncManager (Chrome/Android) ─► registration.sync.register("eventlogix-sync-outbox")
                       │                                        └─► sw.js "sync" ─► sincronizarOutbox() ─► postMessage a las pestañas
                       └─ sin SyncManager (Safari/iOS) ─────► en línea: sincroniza desde la página
                                                               sin red: espera window "online"
```

- `sincronizarOutbox()` lee los pendientes de `outbox_accesos` y `outbox_logistica_encuestas` y los envía en paralelo con `Promise.all`. Cada registro resuelve por separado: uno que falla no cancela a los demás.
- Respuesta 2xx → `marcarSincronizado`; 409 → `marcarDuplicadoBloqueado`; cualquier otra → sigue `pendiente`.
- Si queda algún pendiente, la promesa de `event.waitUntil` se rechaza y el navegador reintenta el `sync` más tarde. Al abrir la app también se solicita una sincronización.
- En el respaldo para Safari/iOS, `navigator.locks` evita que dos pestañas envíen lo mismo y `BroadcastChannel` avisa el resultado a las demás.
- **API:** `EventLogixSync.API.modo` es `"simulada"`, porque GitHub Pages no acepta `POST`: se comprueba la conexión real con una petición sin caché y el registro se da por recibido. Con un backend, cambiar a `"rest"` y ajustar `API.endpoints`.

| Función | Uso |
|---|---|
| `solicitarSincronizacion()` | Llamar después de encolar. Resuelve `{ modo: "background-sync" \| "pagina" \| "esperando-conexion" }`. |
| `alSincronizar(callback)` | Recibe el resumen `{ pendientes, sincronizados, duplicados, fallidos, exito, error }`. |
| `sincronizarOutbox(origen)` | Envío directo (lo usan `sw.js` y el respaldo). |
| `soportaBackgroundSync()` / `iniciar()` | Detección de `SyncManager` y registro de los oyentes de la página. |

### Pre-Permiso (`permisos-helper.js` → `EventLogixPermisos`)

La app no pide permisos al iniciar. Antes de `getUserMedia()` o `getCurrentPosition()` se muestra una tarjeta que explica el propósito; si el staff elige **Ahora no**, no se llama a la API del hardware. Para retratos la tarjeta aparece cada vez (cada asistente da su consentimiento); para evidencia y ubicación, una vez por sesión. Si el permiso ya está bloqueado, se indica cómo habilitarlo.

### Cámara (`camera-helper.js` → `EventLogixCamara`)

| Propósito | Cámara | Ancho máximo | Regla |
|---|---|---|---|
| `"retrato"` | Frontal (`facingMode: "user"`) | 600 px | RN-03 credencial digital |
| `"evidencia"` | Trasera (`facingMode: "environment"`) | 800 px | RN-05 incidencias de proveedores |

- `abrir()` llama a `detener()` antes de `getUserMedia()`: los teléfonos no abren dos cámaras a la vez, así que el sensor anterior se libera con `track.stop()`.
- `capturar()` dibuja el cuadro en un `<canvas>` fuera del DOM, lo exporta como JPEG con calidad 0.7 y apaga la cámara (con `{ mantenerEncendida: true }` permite varias fotos). Devuelve `{ base64, ancho, alto, bytes }`; `base64` es un data URL listo para `fotoGafeteBase64` o `evidenciaFotoBase64`.
- El `<video>` lleva `autoplay playsinline muted` para que iOS no lo abra en pantalla completa.
- La cámara también se apaga al ocultar la pestaña o salir de la app (`visibilitychange`, `pagehide`).

```js
EventLogixCamara.solicitarCamara(video, "evidencia")
  .then(() => EventLogixCamara.capturar())
  .then((foto) => console.log(foto.ancho, foto.bytes))
  .catch((error) => console.error(error.codigo, error.message));
```

### Ubicación (`geo-helper.js` → `EventLogixGeo`)

`validarZonaDescarga(puerta)` recibe una puerta de `EventosYSalas` y resuelve:

| Situación | `estado` |
|---|---|
| `esInteriorSinGPS: true` (no se pide el GPS) | `plan_b_manual` |
| Distancia ≤ 100 m (Haversine) | `dentro_zona` |
| Distancia > 100 m | `fuera_zona_descarga` (`fueraZonaDescarga: true`) |
| `TIMEOUT` (10 s), sin señal, permiso negado o sin consentimiento | `plan_b_manual` con `motivo` |

El resultado incluye `coordenadasPuerta` (`lat`, `lng`, `precisionMetros`), listo para `encolarRegistroLogistica()`. En Plan B, el integrante 4 pide el número de andén y lo guarda en `andenManual`.

### Validación del módulo 3

1. Abrir la app desde `localhost` o HTTPS. El panel **Herramientas del staff** indica si se usa Background Sync o el respaldo para Safari/iOS.
2. En DevTools → Network, activar **Offline** y en la consola encolar un registro: `EventLogixDB.encolarAcceso({ folioBoleto: "EVT-0001", idSala: "SALA-A" }).then(() => EventLogixSync.solicitarSincronizacion())`.
3. En DevTools → Application → Background services → Background sync, ver el evento `eventlogix-sync-outbox` registrado.
4. Cerrar la app, desactivar **Offline** y volver a abrirla: el registro aparece como `sincronizado` en IndexedDB y la tarjeta **Persistencia local** muestra 0 pendientes.
5. **Foto de gafete:** aparece la tarjeta de Pre-Permiso, se enciende la cámara frontal (vista en espejo) y **Capturar** entrega una foto de máximo 600 px. **Evidencia:** cámara trasera, máximo 800 px. Al cambiar de cámara o capturar, el indicador de cámara del sistema se apaga.
6. **Comprobar ubicación:** tarjeta de Pre-Permiso y luego coordenadas con precisión. En interiores o con el GPS apagado se informa el Plan B.
7. En iPhone (Safari o app instalada): la vista previa no se abre en pantalla completa y, en modo avión, los registros se envían al recuperar la conexión con la app abierta.

## 7. Requisitos funcionales del producto

Estas reglas describen el sistema completo. No se implementan en los módulos de los integrantes 1 y 2, salvo el bloqueo de edición de registros sincronizados de la regla 7. El integrante 3 aporta las herramientas de cámara, compresión y ubicación de las reglas 3 a 6.

1. **Doble check-in:** bloquear un segundo ingreso durante el mismo turno e indicar la hora del ingreso previo.
2. **Aforo:** no permitir el acceso a una sala o taller que alcanzó su capacidad.
3. **Credencial en sitio:** permitir registrar asistentes nuevos y generar su credencial con fotografía, previo consentimiento.
4. **Zona de descarga:** validar la ubicación del proveedor; solicitar andén o puerta física como alternativa cuando el GPS no sea confiable.
5. **Incidencias de entrega:** exigir evidencia fotográfica antes de completar una recepción incompleta o dañada.
6. **Fotografías offline:** reducir retratos a un ancho máximo de 600 px y fotografías logísticas a 800 px, en JPEG.
7. **Encuesta e inmutabilidad:** reiniciar el formulario de encuesta después del envío y bloquear registros una vez sincronizados.

## 8. Requisitos de entrega y evaluación

- Repositorio público con código modular y participación visible de los cuatro integrantes.
- Despliegue funcional en GitHub Pages y uso correcto de rutas relativas.
- Demostración instalada en un teléfono, operación en modo avión y sincronización al recuperar la conexión.
- Defensa individual del módulo asignado y de sus decisiones técnicas.

## 9. Validación del módulo 1

1. No abrir `index.html` directamente como archivo (`file://`): los Service Workers no funcionan así.
2. Desde esta carpeta, iniciar un servidor local con `python -m http.server 8000` y abrir `http://localhost:8000`, o desplegar el sitio mediante HTTPS.
3. Esperar el estado **Archivos guardados**. La aplicación comprueba que HTML, CSS, JavaScript, manifiesto e iconos estén en Cache Storage.
4. En DevTools → Application → Cache Storage, confirmar el caché `eventlogix-v5-shell`.
5. Desconectar la red y recargar. La interfaz debe seguir apareciendo sin el aviso de conexión.
6. Probar la instalación en Android/Chrome y la guía manual en iOS/Safari.
7. Cuando exista una API, comprobar TTL de los endpoints de datos y el límite FIFO de reportes.
