/* ============================================================================
   Tema claro/oscuro y efectos de UI del diseño portfolio
   ---------------------------------------------------------------------------
   Maneja el toggle de tema, el efecto de scroll en la navbar, y guarda la
   preferencia del usuario en localStorage.
   ========================================================================== */

(function () {
  "use strict";

  const HTML = document.documentElement;
  const HEADER = document.querySelector("body > header");
  const TOGGLE = document.getElementById("theme-toggle");
  const META_COLOR = document.getElementById("theme-color");
  const STORAGE_KEY = "tema-preferido";

  // Colores del theme-color según el tema
  const THEME_COLORS = {
    oscuro: "#000000",
    claro: "#f2f2f0"
  };

  /* ───────── Tema ───────── */
  function getTemaGuardado() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return null;
    }
  }

  function guardarTema(tema) {
    try {
      localStorage.setItem(STORAGE_KEY, tema);
    } catch (e) {
      // localStorage no disponible
    }
  }

  function aplicarTema(tema) {
    HTML.setAttribute("data-tema", tema);
    if (META_COLOR) {
      META_COLOR.setAttribute("content", THEME_COLORS[tema] || THEME_COLORS.oscuro);
    }
  }

  function toggleTema() {
    const actual = HTML.getAttribute("data-tema") || "oscuro";
    const nuevo = actual === "oscuro" ? "claro" : "oscuro";
    aplicarTema(nuevo);
    guardarTema(nuevo);
  }

  // Inicializar tema
  const temaGuardado = getTemaGuardado();
  if (temaGuardado) {
    aplicarTema(temaGuardado);
  } else {
    // Detectar preferencia del sistema
    const prefiereModoOscuro = window.matchMedia("(prefers-color-scheme: dark)").matches;
    aplicarTema(prefiereModoOscuro ? "oscuro" : "claro");
  }

  // Listener del toggle
  if (TOGGLE) {
    TOGGLE.addEventListener("click", toggleTema);
  }

  /* ───────── Navbar con scroll ───────── */
  let ultimoScroll = 0;
  let ticking = false;

  function actualizarNavbar() {
    const scrollY = window.scrollY;
    
    if (HEADER) {
      if (scrollY > 50) {
        HEADER.classList.add("scrolled");
      } else {
        HEADER.classList.remove("scrolled");
      }
    }
    
    ultimoScroll = scrollY;
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (!ticking) {
      requestAnimationFrame(actualizarNavbar);
      ticking = true;
    }
  }, { passive: true });

  // Comprobar estado inicial
  actualizarNavbar();

  /* ───────── Escuchar cambios de preferencia del sistema ───────── */
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function (e) {
    // Solo aplicar si el usuario no ha elegido manualmente
    if (!getTemaGuardado()) {
      aplicarTema(e.matches ? "oscuro" : "claro");
    }
  });

})();
