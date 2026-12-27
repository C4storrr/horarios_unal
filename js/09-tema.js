/* Tema claro/oscuro y estado visual de la cabecera. */
(function () {
  "use strict";

  const HTML = document.documentElement;
  const HEADER = document.querySelector("body > header");
  const TOGGLE = document.getElementById("theme-toggle");
  const META_COLOR = document.getElementById("theme-color");
  const STORAGE_KEY = "tema-preferido";
  const TEMAS = new Set(["claro", "oscuro"]);
  const THEME_COLORS = {
    oscuro: "#000000",
    claro: "#f2f2f0"
  };
  // Como en Wordtex, el tema por defecto es el oscuro (no sigue al sistema):
  // el botón de la cabecera ofrece la variante clara y la recuerda.
  const TEMA_POR_DEFECTO = "oscuro";

  function getTemaGuardado() {
    try {
      const tema = localStorage.getItem(STORAGE_KEY);
      return TEMAS.has(tema) ? tema : null;
    } catch {
      return null;
    }
  }

  function guardarTema(tema) {
    if (!TEMAS.has(tema)) return;
    try {
      localStorage.setItem(STORAGE_KEY, tema);
    } catch {
      // La app sigue funcionando si el almacenamiento no está disponible.
    }
  }

  function actualizarControlTema(tema) {
    if (!TOGGLE) return;
    const destino = tema === "oscuro" ? "claro" : "oscuro";
    const etiqueta = `Cambiar a tema ${destino}`;
    TOGGLE.setAttribute("aria-label", etiqueta);
    TOGGLE.setAttribute("title", etiqueta);
  }

  function aplicarTema(tema) {
    const temaValido = TEMAS.has(tema) ? tema : TEMA_POR_DEFECTO;
    HTML.setAttribute("data-tema", temaValido);
    if (META_COLOR) META_COLOR.setAttribute("content", THEME_COLORS[temaValido]);
    actualizarControlTema(temaValido);
    // Aviso para lo que se dibuja con colores fijos (gráficas de Chart.js)
    document.dispatchEvent(new window.CustomEvent("temacambiado", { detail: { tema: temaValido } }));
  }

  function toggleTema() {
    const actual = TEMAS.has(HTML.getAttribute("data-tema"))
      ? HTML.getAttribute("data-tema")
      : "oscuro";
    const nuevo = actual === "oscuro" ? "claro" : "oscuro";
    aplicarTema(nuevo);
    guardarTema(nuevo);
  }

  aplicarTema(getTemaGuardado() || TEMA_POR_DEFECTO);
  HTML.classList.add("js-ready");

  if (TOGGLE) TOGGLE.addEventListener("click", toggleTema);

  let ticking = false;

  function actualizarNavbar() {
    if (HEADER) {
      const arriba = window.scrollY <= 50;
      HEADER.classList.toggle("scrolled", !arriba);
      HEADER.classList.toggle("arriba", arriba);
    }
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (ticking) return;
    window.requestAnimationFrame(actualizarNavbar);
    ticking = true;
  }, { passive: true });

  actualizarNavbar();
})();
