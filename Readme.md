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

### Integrante 2 — Persistencia local

- Diseñar el wrapper promisificado de IndexedDB.
- Definir los Object Stores para accesos, proveedores, encuestas y cola de salida.
- Gestionar estados transaccionales y el patrón Outbox.

### Integrante 3 — Sincronización y hardware

- Implementar Background Sync, comunicación entre pestañas y fallback para Safari/iOS.
- Incorporar flujos de cámara y geolocalización con preaviso de permisos.
- Liberar siempre la cámara al cambiar de modo o terminar la captura.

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
├── sw.js
├── manifest.webmanifest
└── icons/
    ├── icon-192.png
    └── icon-512.png
```

### Estrategias de caché

| Recurso | Estrategia | Vigencia / límite | Uso |
|---|---|---|---|
| App Shell (HTML, CSS, JS, manifiesto e iconos) | Precaché y cache-first | Se actualiza al cambiar la versión del caché | Mostrar la interfaz sin conexión |
| Agenda, asistentes y proveedores | Network-first; fallback a caché vigente | TTL de 24 horas | Consultas operativas offline |
| Salas | Network-first; fallback a caché vigente | TTL de 12 horas | Consulta de salas offline |
| Reportes y métricas | Network-first; fallback a la última respuesta almacenada | Máximo 30 solicitudes, FIFO | Mantener disponibles las consultas recientes |

Las rutas de datos que entiende el Service Worker son `GET` bajo `/api/agenda`, `/api/attendees`, `/api/providers`, `/api/rooms`, `/api/reports` y `/api/metrics`. La API todavía debe ser conectada por el equipo. Las respuestas de datos se guardan en Cache API; la persistencia transaccional en IndexedDB queda a cargo del integrante 2.

La primera visita debe hacerse con conexión y desde HTTPS o `localhost` para que el navegador instale el Service Worker y guarde los archivos locales. Después, HTML, CSS, JavaScript, manifiesto e iconos se sirven desde caché cuando no hay internet. La interfaz no muestra un aviso de desconexión.

### Instalación

- Android/Chrome: se muestra el botón **Instalar aplicación** cuando el navegador ofrece `beforeinstallprompt`.
- iOS/Safari: se indican los pasos manuales **Compartir → Agregar a pantalla de inicio**.
- La aplicación no solicita permisos de cámara o ubicación al iniciar.

## 5. Requisitos funcionales del producto

Estas reglas describen el sistema completo. No se implementan en el módulo del integrante 1.

1. **Doble check-in:** bloquear un segundo ingreso durante el mismo turno e indicar la hora del ingreso previo.
2. **Aforo:** no permitir el acceso a una sala o taller que alcanzó su capacidad.
3. **Credencial en sitio:** permitir registrar asistentes nuevos y generar su credencial con fotografía, previo consentimiento.
4. **Zona de descarga:** validar la ubicación del proveedor; solicitar andén o puerta física como alternativa cuando el GPS no sea confiable.
5. **Incidencias de entrega:** exigir evidencia fotográfica antes de completar una recepción incompleta o dañada.
6. **Fotografías offline:** reducir retratos a un ancho máximo de 600 px y fotografías logísticas a 800 px, en JPEG.
7. **Encuesta e inmutabilidad:** reiniciar el formulario de encuesta después del envío y bloquear registros una vez sincronizados.

## 6. Requisitos de entrega y evaluación

- Repositorio público con código modular y participación visible de los cuatro integrantes.
- Despliegue funcional en GitHub Pages y uso correcto de rutas relativas.
- Demostración instalada en un teléfono, operación en modo avión y sincronización al recuperar la conexión.
- Defensa individual del módulo asignado y de sus decisiones técnicas.

## 7. Validación del módulo 1

1. No abrir `index.html` directamente como archivo (`file://`): los Service Workers no funcionan así.
2. Desde esta carpeta, iniciar un servidor local con `python -m http.server 8000` y abrir `http://localhost:8000`, o desplegar el sitio mediante HTTPS.
3. Esperar el estado **Archivos guardados**. La aplicación comprueba que HTML, CSS, JavaScript, manifiesto e iconos estén en Cache Storage.
4. En DevTools → Application → Cache Storage, confirmar el caché `eventlogix-v2-shell`.
5. Desconectar la red y recargar. La interfaz debe seguir apareciendo sin el aviso de conexión.
6. Probar la instalación en Android/Chrome y la guía manual en iOS/Safari.
7. Cuando exista una API, comprobar TTL de los endpoints de datos y el límite FIFO de reportes.
