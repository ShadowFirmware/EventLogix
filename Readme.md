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

### Integrante 4 — Lógica de negocio, motor anti-duplicidad y tablero de aforo

**Alcance implementado en este repositorio:**

- `reglas-negocio.js`: reglas RN-01 a RN-07 sin interfaz (doble check-in, aforo, alta en sitio, zona de descarga, evidencia obligatoria, encuesta e inmutabilidad) y carga de los catálogos a IndexedDB.
- `credencial.js`: credencial digital con retrato, folio y código visual Code 39 dibujado en SVG.
- `flujos.js`: pantallas de **Acceso**, **Proveedores** y **Encuesta** (kiosco) que usan las reglas, la cámara y el GPS.
- `tablero.js`: tablero de aforo real por sala, satisfacción, reporte global y bitácora de registros con edición de pendientes.
- `api/*.json`: API REST simulada con los datos de prueba del evento.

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
├── reglas-negocio.js
├── credencial.js
├── flujos.js
├── tablero.js
├── sw.js
├── manifest.json
├── api/
│   ├── eventos.json
│   ├── asistentes.json
│   ├── proveedores.json
│   └── metricas.json
└── icons/
    ├── icon-192.png
    └── icon-512.png
```

### Estrategias de caché

| Recurso | Estrategia | Vigencia / límite | Uso |
|---|---|---|---|
| App Shell (HTML, CSS, JS, manifiesto e iconos) | Precaché y cache-first (también la navegación) | Se actualiza al cambiar la versión del caché | Mostrar la interfaz sin conexión |
| Agenda y salas (`api/eventos.json`) y proveedores (`api/proveedores.json`) | Cache-first con TTL; si venció, red y se vuelve a guardar | TTL de 24 horas | Validación instantánea en puerta y muelle |
| Padrón de asistentes (`api/asistentes.json`) | Cache-first con TTL; si venció, red y se vuelve a guardar | TTL de 12 horas | Validación instantánea en puerta |
| Reportes y tablero de aforo (`api/metricas.json`) | Network-first; fallback a la última respuesta almacenada | Máximo 30 solicitudes, FIFO | Mantener disponibles las consultas recientes |

Cada respuesta de datos se guarda con el header `x-sw-timestamp` (momento en que se guardó). Mientras la copia esté dentro de su TTL se responde sin tocar la red; si venció y no hay conexión, el Service Worker responde `503` con un mensaje en JSON.

Las rutas de datos que entiende el Service Worker son `GET` bajo `/api/eventos`, `/api/asistentes`, `/api/proveedores`, `/api/metricas` y `/api/reportes`, con o sin extensión `.json`. GitHub Pages solo sirve archivos estáticos, así que la API REST simulada son los archivos de `api/`. Las respuestas se guardan en Cache API y, además, `reglas-negocio.js` copia los catálogos a IndexedDB.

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
EventLogixDB.encolarAcceso({ folioBoleto: "EVT-0001", idSala: "SALA-AUD", metodoValidacion: "padron_local" })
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

Todos los archivos forman parte del App Shell precacheado (caché `eventlogix-v7-shell`). `sync-helper.js` usa `self` como `db-helper.js`, así que el Service Worker carga ambos con `importScripts("./db-helper.js", "./sync-helper.js")`.

### Sincronización (`sync-helper.js` → `EventLogixSync`)

```text
encolar registro / "Sincronizar ahora" ──► solicitarSincronizacion()
   ├─ con red ─────────────────────────► envía desde la página en ese momento
   │                                      └─ si falla y hay SyncManager ─► registration.sync.register(...) (reintento en segundo plano)
   ├─ sin red, con SyncManager (Chrome/Android) ─► registration.sync.register("eventlogix-sync-outbox")
   │                                                └─► al volver la red: sw.js "sync" ─► sincronizarOutbox() ─► postMessage a las pestañas
   └─ sin red, sin SyncManager (Safari/iOS) ─────► espera window "online" y envía desde la página
```

- `sincronizarOutbox()` lee los pendientes de `outbox_accesos` y `outbox_logistica_encuestas` y los envía en paralelo con `Promise.all`. Cada registro resuelve por separado: uno que falla no cancela a los demás.
- Respuesta 2xx → `marcarSincronizado`; 409 → `marcarDuplicadoBloqueado`; cualquier otra → sigue `pendiente`.
- Si queda algún pendiente, la promesa de `event.waitUntil` se rechaza y el navegador reintenta el `sync` más tarde. Al abrir la app también se solicita una sincronización.
- Con red, **Sincronizar ahora** envía al momento y no depende de los reintentos del navegador. Esos reintentos pueden tardar varios minutos si un `sync` anterior falló con la red encendida (por ejemplo, Wi-Fi del recinto saturado).
- `navigator.locks` (candado `eventlogix-sync`) funciona en la página y en el Service Worker: nunca se envían los mismos registros dos veces a la vez. La página no espera (si ya hay un envío, el resultado le llega por `postMessage` o `BroadcastChannel`); el evento `sync` sí espera y después revisa lo que quede pendiente.
- Si se encola un registro durante un envío, al terminar se repite el envío para incluirlo.
- **API:** `EventLogixSync.API.modo` es `"simulada"`, porque GitHub Pages no acepta `POST`: se comprueba la conexión real con una petición sin caché y el registro se da por recibido. Con un backend, cambiar a `"rest"` y ajustar `API.endpoints`.

| Función | Uso |
|---|---|
| `solicitarSincronizacion()` | Llamar después de encolar. Resuelve `{ modo: "pagina" \| "background-sync" \| "esperando-conexion", resultado?, reintento? }`. |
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

1. Abrir la app desde `localhost` o HTTPS. La sección **Sincronización** indica si se usa Background Sync o el respaldo para Safari/iOS.
2. En DevTools → Network, activar **Offline** y en la consola encolar un registro: `EventLogixDB.encolarAcceso({ folioBoleto: "EVT-0001", idSala: "SALA-AUD" }).then(() => EventLogixSync.solicitarSincronizacion())`.
3. En DevTools → Application → Background services → Background sync, ver el evento `eventlogix-sync-outbox` registrado.
4. Cerrar la app, desactivar **Offline** y volver a abrirla: el registro aparece como `sincronizado` en IndexedDB y la tarjeta **Persistencia local** muestra 0 pendientes.
5. **Retrato** (Acceso → boleto sin foto o Alta en sitio): aparece la tarjeta de Pre-Permiso, se enciende la cámara frontal (vista en espejo) y **Capturar** entrega una foto de máximo 600 px. **Evidencia** (Proveedores → entrega con incidencia): cámara trasera, máximo 800 px. Al capturar o cancelar, el indicador de cámara del sistema se apaga.
6. **Ubicación** (Proveedores → Firmar recepción en un muelle exterior): tarjeta de Pre-Permiso y luego distancia al muelle. En muelles interiores o con el GPS apagado se pide el andén (Plan B).
7. En iPhone (Safari o app instalada): la vista previa no se abre en pantalla completa y, en modo avión, los registros se envían al recuperar la conexión con la app abierta.

## 7. Módulo del integrante 4

`reglas-negocio.js` (`EventLogixNegocio`) concentra las decisiones y no toca la interfaz. `flujos.js` y `tablero.js` solo piden datos, llaman a las reglas y muestran el resultado. Toda la asincronía usa `new Promise`, `.then()`, `.catch()` y `Promise.all()`.

### Datos del evento (API REST simulada)

| Archivo | Entidad | Contenido de prueba |
|---|---|---|
| `api/eventos.json` | `EventosYSalas` | 1 evento, 4 salas (una casi llena: *Taller de UX*, cupo 3; una llena: *Taller de IoT*) y 3 puertas (una interior sin GPS: *Muelle 2 · sótano*) |
| `api/asistentes.json` | `Asistentes` | 8 asistentes `EVT-0001` a `EVT-0008`; 4 con foto y 4 sin foto en el padrón |
| `api/proveedores.json` | `ProveedoresLogistica` | 3 proveedores: audiovisual (12), mobiliario (150) y catering (300) |
| `api/metricas.json` | Reporte global | Métricas del servidor para el tablero (Network First) |

Al abrir la app, `cargarCatalogos()` descarga los tres catálogos con `Promise.all()` (el Service Worker los sirve con Cache First + TTL) y los guarda en IndexedDB. Eventos y proveedores se reemplazan con `replaceCatalog()`. El padrón se **fusiona**: conserva las altas en sitio, las fotos tomadas en puerta y el `yaIngreso` del turno. Sin red se trabaja con lo que ya está en IndexedDB.

> Las coordenadas de las puertas son de ejemplo. Para demostrar una recepción **dentro** de la zona, cambiar `latitudRef`/`longitudRef` de *Muelle 1* por las del salón de la defensa.

### Reglas de negocio

| Regla | Dónde | Cómo se cumple |
|---|---|---|
| **RN-01** Doble check-in | `validarCheckIn()` | Consulta en paralelo el padrón (`yaIngreso`) y `outbox_accesos` (índice `folioBoleto`). Si hay un ingreso válido en el turno (mismo día, sin contar intentos bloqueados), rechaza con alerta roja y la hora exacta del ingreso previo. El intento queda en el Outbox como `duplicado_bloqueado`. Al registrar un ingreso se marca `yaIngreso: true`. |
| **RN-02** Aforo | `estadoSalas()` / `validarCupo()` | `aforoActual` = aforo del catálogo + ingresos del turno en el dispositivo. Si no se cumple `aforoActual < cupoMaximo`, bloquea y ofrece botones con las salas alternas que aún tienen lugar. |
| **RN-03** Credencial en sitio | `validarAltaSitio()`, `registrarAltaSitio()`, `credencial.js` | Alta en sitio o asistente sin foto: se exige el retrato con la cámara frontal (Pre-Permiso de consentimiento cada vez) antes de registrar. Se genera un folio `SIT-…` y la credencial con foto, folio y Code 39. El alta rechaza correos que ya están en el padrón. |
| **RN-04** Zona de descarga | `flujos.js` + `EventLogixGeo.validarZonaDescarga()` | Muelle exterior: más de 100 m → la recepción se marca `fueraZonaDescarga: true`. Muelle interior, `TIMEOUT` o sin permiso → Plan B: no se firma sin `andenManual`. |
| **RN-05** Evidencia en incidencias | `requiereEvidencia()` | Si la condición es `incompleta`/`danada` o `cantidadRecibida < cantidadPactada`, al firmar se abre la cámara trasera y no se encola sin la foto. También se vuelve a exigir al editar una recepción pendiente. |
| **RN-06** Compresión | `camera-helper.js` | Retrato a 600 px y evidencia a 800 px, en JPEG con calidad 0.7, antes de encolar. |
| **RN-07** Kiosco e inmutabilidad | `registrarEncuesta()`, `editarRegistro()` | La encuesta se reinicia sola tras cada envío. En el tablero, solo los registros `pendiente` muestran **Editar**; los `sincronizado` aparecen como **Bloqueado** y `editarRegistro()` los rechaza (además del bloqueo de `db-helper.js`). |

### Tablero

- **Indicadores:** aforo total, ingresos del turno y altas en sitio, dobles check-in bloqueados, recepciones con incidencia o fuera de zona, y pendientes contra sincronizados.
- **Aforo real por sala**, con barras que cambian a ámbar (≥ 80 %) y rojo (llena).
- **Satisfacción:** promedio y distribución de 1 a 5 estrellas.
- **Reporte global:** `api/metricas.json` con Network First; sin red se muestra la última copia y su hora.
- **Registros de este dispositivo:** los últimos 25 de ambos Outbox con su estatus.

### Guion de la demostración (modo avión)

1. Abrir la URL de GitHub Pages con conexión, esperar **Archivos guardados** y los datos del evento, e instalar la PWA.
2. **Con conexión**, abrir la PWA instalada y entrar una vez a la pestaña **Tablero**. Así se guarda el *Reporte global* (`api/metricas.json`, Network First), que sin este paso aparece en modo avión como "No hay conexión ni un reporte guardado".
3. Activar el modo avión y volver a abrir la PWA.
4. **Acceso:** validar `EVT-0001` (credencial con foto del padrón). Validarlo otra vez → alerta roja RN-01 con la hora.
5. **Alta en sitio** → Pre-Permiso → cámara frontal → credencial con folio `SIT-…` (RN-03 y RN-06).
6. Validar `EVT-0004` y `EVT-0005` en *Taller de UX* (sin foto → retrato). El siguiente boleto en esa sala se bloquea por aforo y se ofrece una sala alterna (RN-02).
7. **Proveedores:** *Mobiliario Demo*, *Muelle 2 · sótano*, cantidad 120 → Plan B (andén) → cámara trasera obligatoria → **Firmar recepción** (RN-04 y RN-05).
8. **Encuesta:** calificar y enviar; el formulario se reinicia.
9. **Tablero:** aforo, satisfacción y registros en **Pendiente**.
10. Cerrar la PWA, quitar el modo avión y esperar: Background Sync envía ambos Outbox. Al abrir, los registros aparecen **Sincronizado · Bloqueado**. En iPhone se sincroniza al recuperar la red con la app abierta.

## 8. Requisitos de entrega y evaluación

- Repositorio público con código modular y participación visible de los cuatro integrantes.
- Despliegue funcional en GitHub Pages y uso correcto de rutas relativas.
- Demostración instalada en un teléfono, operación en modo avión y sincronización al recuperar la conexión.
- Defensa individual del módulo asignado y de sus decisiones técnicas.

## 9. Validación del módulo 1

1. No abrir `index.html` directamente como archivo (`file://`): los Service Workers no funcionan así.
2. Desde esta carpeta, iniciar un servidor local con `python -m http.server 8000` y abrir `http://localhost:8000`, o desplegar el sitio mediante HTTPS.
3. Esperar el estado **Archivos guardados**. La aplicación comprueba que HTML, CSS, JavaScript, manifiesto e iconos estén en Cache Storage.
4. En DevTools → Application → Cache Storage, confirmar el caché `eventlogix-v7-shell`.
5. Desconectar la red y recargar. La interfaz debe seguir apareciendo sin el aviso de conexión.
6. Probar la instalación en Android/Chrome y la guía manual en iOS/Safari.
7. En DevTools → Application → Cache Storage, comprobar `eventlogix-v7-data` (catálogos con header `x-sw-timestamp`) y `eventlogix-v7-reports` (máximo 30 respuestas, FIFO).
