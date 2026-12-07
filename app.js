"use strict";

const shellStatus = document.querySelector("#shell-status");
const installButton = document.querySelector("#install-button");
const iosInstructions = document.querySelector("#ios-instructions");
const installHelp = document.querySelector("#install-help");
const appMessage = document.querySelector("#app-message");
const SHELL_CACHE_NAME = "eventlogix-v6-shell";
const dbStatus = document.querySelector("#db-status");
const REQUIRED_SHELL_FILES = [
  "./index.html",
  "./styles.css",
  "./db-helper.js",
  "./sync-helper.js",
  "./permisos-helper.js",
  "./camera-helper.js",
  "./geo-helper.js",
  "./app.js",
  "./panel-hardware.js",
  "./reglas-negocio.js",
  "./credencial.js",
  "./flujos.js",
  "./tablero.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];
let installPrompt = null;

function showPlatformInstallHelp() {
  // Desde iPadOS 13 el iPad se anuncia como "Macintosh"; se distingue por la pantalla táctil.
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent)
    || (/macintosh/i.test(window.navigator.userAgent) && window.navigator.maxTouchPoints > 1);
  const isStandalone = window.navigator.standalone === true
    || window.matchMedia("(display-mode: standalone)").matches;

  if (isIos && !isStandalone) {
    iosInstructions.hidden = false;
    installHelp.textContent = "Sigue estos pasos en Safari para agregar la aplicación a tu pantalla de inicio.";
  }
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  installButton.hidden = true;
  installHelp.textContent = "EventLogix quedó instalada en este dispositivo.";
});

installButton.addEventListener("click", () => {
  if (!installPrompt) {
    appMessage.textContent = "El navegador no ofrece la instalación automática. Usa las instrucciones de instalación manual.";
    return;
  }

  installPrompt.prompt();
  installPrompt.userChoice.then((choice) => {
    if (choice.outcome === "accepted") {
      installHelp.textContent = "La instalación fue aceptada.";
    }
    installPrompt = null;
    installButton.hidden = true;
  }).catch((error) => {
    appMessage.textContent = `No se pudo completar la instalación: ${error.message}`;
  });
});

showPlatformInstallHelp();

function showDatabaseStatus() {
  if (!window.EventLogixDB) {
    dbStatus.textContent = "No disponible";
    return;
  }

  window.EventLogixDB.openDB()
    .then(() => window.EventLogixDB.resumenOutbox())
    .then((resumen) => {
      const pendientes = resumen.reduce((total, store) => total + store.pendiente, 0);
      dbStatus.textContent = pendientes === 1 ? "1 registro pendiente" : `${pendientes} registros pendientes`;
    })
    .catch((error) => {
      dbStatus.textContent = "No disponible";
      appMessage.textContent = `No se pudo abrir la base de datos local: ${error.message}`;
    });
}

showDatabaseStatus();

if (window.EventLogixSync) {
  window.EventLogixSync.alSincronizar(showDatabaseStatus);
}

// Los flujos de operación avisan cada vez que encolan o editan un registro.
document.addEventListener("eventlogix:datos", showDatabaseStatus);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(() => caches.open(SHELL_CACHE_NAME))
      .then((cache) => Promise.all(REQUIRED_SHELL_FILES.map((file) => (
        cache.match(new URL(file, document.baseURI))
      ))))
      .then((cachedFiles) => {
        const missingFiles = REQUIRED_SHELL_FILES.filter((file, index) => !cachedFiles[index]);
        if (missingFiles.length > 0) {
          throw new Error(`Faltan archivos en caché: ${missingFiles.join(", ")}`);
        }

        shellStatus.textContent = "Archivos guardados";
      })
      .catch((error) => {
        shellStatus.textContent = "No se pudo guardar";
        appMessage.textContent = `No se guardaron los archivos para uso sin conexión. Abre la app desde HTTPS o localhost y vuelve a cargarla. Detalle: ${error.message}`;
      });
  });
} else {
  shellStatus.textContent = "No compatible";
  appMessage.textContent = "Este navegador no es compatible con Service Workers. Se requiere HTTPS o localhost para guardar los archivos.";
}
