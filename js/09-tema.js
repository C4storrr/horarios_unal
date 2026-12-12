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
    oscuro: "#090909",
    claro: "#f3f1ed"
  };
  const MEDIA_TEMA = window.matchMedia("(prefers-color-scheme: dark)");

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
    const temaValido = TEMAS.has(tema) ? tema : (MEDIA_TEMA.matches ? "oscuro" : "claro");
    HTML.setAttribute("data-tema", temaValido);
    if (META_COLOR) META_COLOR.setAttribute("content", THEME_COLORS[temaValido]);
    actualizarControlTema(temaValido);
  }

  function toggleTema() {
    const actual = TEMAS.has(HTML.getAttribute("data-tema"))
      ? HTML.getAttribute("data-tema")
      : "oscuro";
    const nuevo = actual === "oscuro" ? "claro" : "oscuro";
    aplicarTema(nuevo);
    guardarTema(nuevo);
  }

  aplicarTema(getTemaGuardado() || (MEDIA_TEMA.matches ? "oscuro" : "claro"));
  HTML.classList.add("js-ready");

  if (TOGGLE) TOGGLE.addEventListener("click", toggleTema);

  let ticking = false;

  function actualizarNavbar() {
    if (HEADER) HEADER.classList.toggle("scrolled", window.scrollY > 40);
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (ticking) return;
    window.requestAnimationFrame(actualizarNavbar);
    ticking = true;
  }, { passive: true });

  actualizarNavbar();

  function alCambiarTemaSistema(evento) {
    if (!getTemaGuardado()) aplicarTema(evento.matches ? "oscuro" : "claro");
  }

  if (typeof MEDIA_TEMA.addEventListener === "function") {
    MEDIA_TEMA.addEventListener("change", alCambiarTemaSistema);
  } else if (typeof MEDIA_TEMA.addListener === "function") {
    MEDIA_TEMA.addListener(alCambiarTemaSistema);
  }
})();
