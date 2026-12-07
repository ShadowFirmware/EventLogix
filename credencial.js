"use strict";

/*
 * EventLogix · Integrante 4 — Credencial digital (RN-03).
 *
 * Arma en pantalla el gafete con retrato, nombre, tipo de pase, sala y folio,
 * más un código visual Code 39 del folio dibujado en SVG (sin librerías).
 */
(function (scope) {
  const SVG_NS = "http://www.w3.org/2000/svg";

  // Code 39: 9 elementos por carácter (barra, espacio, barra…), n = angosto, w = ancho.
  const CODE39 = Object.freeze({
    0: "nnnwwnwnn", 1: "wnnwnnnnw", 2: "nnwwnnnnw", 3: "wnwwnnnnn", 4: "nnnwwnnnw",
    5: "wnnwwnnnn", 6: "nnwwwnnnn", 7: "nnnwnnwnw", 8: "wnnwnnwnn", 9: "nnwwnnwnn",
    A: "wnnnnwnnw", B: "nnwnnwnnw", C: "wnwnnwnnn", D: "nnnnwwnnw", E: "wnnnwwnnn",
    F: "nnwnwwnnn", G: "nnnnnwwnw", H: "wnnnnwwnn", I: "nnwnnwwnn", J: "nnnnwwwnn",
    K: "wnnnnnnww", L: "nnwnnnnww", M: "wnwnnnnwn", N: "nnnnwnnww", O: "wnnnwnnwn",
    P: "nnwnwnnwn", Q: "nnnnnnwww", R: "wnnnnnwwn", S: "nnwnnnwwn", T: "nnnnwnwwn",
    U: "wwnnnnnnw", V: "nwwnnnnnw", W: "wwwnnnnnn", X: "nwnnwnnnw", Y: "wwnnwnnnn",
    Z: "nwwnwnnnn", "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "*": "nwnnwnwnn"
  });
  const ANGOSTO = 1;
  const ANCHO = 3;
  const ALTO = 40;

  const TIPOS_PASE = Object.freeze({ general: "General", vip: "VIP", ponente: "Ponente" });

  function crearCodigo39(texto) {
    const contenido = String(texto).toUpperCase();
    const invalido = Array.from(contenido).find((caracter) => !CODE39[caracter] || caracter === "*");
    if (invalido !== undefined) {
      throw new Error(`Code 39 no admite el carácter "${invalido}".`);
    }

    const svg = document.createElementNS(SVG_NS, "svg");
    let x = 0;

    Array.from(`*${contenido}*`).forEach((caracter, indice, todos) => {
      Array.from(CODE39[caracter]).forEach((elemento, posicion) => {
        const ancho = elemento === "w" ? ANCHO : ANGOSTO;
        if (posicion % 2 === 0) {
          const barra = document.createElementNS(SVG_NS, "rect");
          barra.setAttribute("x", String(x));
          barra.setAttribute("y", "0");
          barra.setAttribute("width", String(ancho));
          barra.setAttribute("height", String(ALTO));
          svg.append(barra);
        }
        x += ancho;
      });
      if (indice < todos.length - 1) {
        x += ANGOSTO;
      }
    });

    svg.setAttribute("viewBox", `0 0 ${x} ${ALTO}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Código del folio ${contenido}`);
    svg.classList.add("codigo39");
    return svg;
  }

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

  /*
   * datos: { asistente, sala, registro, evento }.
   * Devuelve el elemento de la credencial; todo el texto se inserta con textContent.
   */
  function crearCredencial(datos) {
    const asistente = datos.asistente;
    const registro = datos.registro;
    const tarjeta = crear("article", `credencial credencial-${asistente.tipoPase}`);
    tarjeta.setAttribute("aria-label", `Credencial de ${asistente.nombreCompleto}`);

    const encabezado = crear("header", "credencial-header");
    encabezado.append(
      crear("span", "credencial-evento", datos.evento ? datos.evento.nombreEvento : "EventLogix"),
      crear("span", "credencial-pase", TIPOS_PASE[asistente.tipoPase] || asistente.tipoPase)
    );

    const cuerpo = crear("div", "credencial-cuerpo");
    const foto = crear("img", "credencial-foto");
    foto.alt = `Retrato de ${asistente.nombreCompleto}`;
    foto.src = asistente.fotoCredencialBase64;

    const info = crear("div", "credencial-info");
    info.append(
      crear("strong", "credencial-nombre", asistente.nombreCompleto),
      crear("span", null, datos.sala.nombreSala),
      crear("span", "credencial-folio", asistente.folioBoleto)
    );
    if (registro) {
      const hora = new Date(registro.timestampIngreso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
      info.append(crear("span", "credencial-meta", `Check-in ${hora} · ${registro.metodoValidacion === "alta_sitio" ? "alta en sitio" : "padrón"}`));
    }
    cuerpo.append(foto, info);

    const codigo = crear("div", "credencial-codigo");
    codigo.append(crearCodigo39(asistente.folioBoleto), crear("span", null, asistente.folioBoleto));

    tarjeta.append(encabezado, cuerpo, codigo);
    return tarjeta;
  }

  scope.EventLogixCredencial = Object.freeze({
    crearCodigo39,
    crearCredencial
  });
}(window));
