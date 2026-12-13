/* Planilla de horario · capa de animaciones al estilo de Wordtex.

   Solo añade movimiento y navegación visual: no toca datos ni estado de la
   planilla. Los enlaces del menú, del carrusel y del pie (data-accion) pulsan
   las pestañas y botones reales, así que la lógica sigue en un solo sitio.

     · Menú a pantalla completa con enlaces escalonados.
     · Portada compacta con el resumen de lo que llevas (créditos, avance,
       plan y lecturas del SIA), siempre al día.
     · Revelado al hacer scroll ([data-reveal], línea de tiempo, pie).
     · Entrada escalonada de los horarios generados y de las recomendadas.
     · Halo que sigue al cursor sobre las tarjetas.
   La navbar que se difumina al bajar ya la hace 09-tema.js. Todo se apaga
   con prefers-reduced-motion. Va después de 09-tema.js. */
(function () {
  "use strict";

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const sinMovimiento = window.matchMedia("(prefers-reduced-motion: reduce)");
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const IO = window.IntersectionObserver;
  const MO = window.MutationObserver;

  document.documentElement.classList.add("js-anim");

  /* ---------- Menú a pantalla completa ---------- */
  const header = $("#site-header");
  const menu = $("#menu-overlay");
  const btnMenu = $("#btn-menu");
  let focoPrevio = null;

  const menuAbierto = () => !!menu && menu.classList.contains("abierto");
  function abrirMenu(abrir) {
    if (!menu || !btnMenu) return;
    menu.classList.toggle("abierto", abrir);
    if (header) header.classList.toggle("menu-abierto", abrir);
    menu.setAttribute("aria-hidden", abrir ? "false" : "true");
    menu.inert = !abrir;
    btnMenu.setAttribute("aria-expanded", abrir ? "true" : "false");
    btnMenu.setAttribute("aria-label", abrir ? "Cerrar menú" : "Abrir menú");
    document.body.style.overflow = abrir ? "hidden" : "";
    if (abrir) {
      focoPrevio = document.activeElement;
      setTimeout(() => {
        const primero = $(".menu-links a", menu);
        if (primero) primero.focus({ preventScroll: true });
      }, 200);
    } else if (focoPrevio && document.contains(focoPrevio)) {
      focoPrevio.focus({ preventScroll: true });
    }
  }
  if (menu) menu.inert = true;
  if (btnMenu) btnMenu.addEventListener("click", () => abrirMenu(!menuAbierto()));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menuAbierto()) { e.preventDefault(); abrirMenu(false); }
  });
  $$("[data-cerrar-menu]").forEach((n) => n.addEventListener("click", () => abrirMenu(false)));

  /* ---------- Acciones de navegación (data-accion) ---------- */
  // Las secciones se recorren con irA() de 08-interfaz.js, que baja hasta la
  // sección y la marca en la barra superior.
  function desplazarA(sel) {
    const destino = sel ? $(sel) : null;
    const comportamiento = sinMovimiento.matches ? "auto" : "smooth";
    if (destino) destino.scrollIntoView({ behavior: comportamiento, block: "start" });
    else window.scrollTo({ top: 0, behavior: comportamiento });
  }
  const pulsar = (sel) => { const b = $(sel); if (b) b.click(); };
  const seccion = (v) => () => { if (typeof window.irA === "function") window.irA(v); };

  const ACCIONES = {
    inicio: () => desplazarA(null),
    horario: seccion("horario"),
    avance: seccion("avance"),
    plan: seccion("plan"),
    generador: seccion("generador"),
    cupos: seccion("cupos"),
    herramientas: seccion("herramientas"),
    "como-funciona": () => desplazarA("#como-funciona"),
    tema: () => pulsar("#theme-toggle")
  };

  document.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-accion]");
    if (!a) return;
    const accion = ACCIONES[a.dataset.accion];
    if (!accion) return;
    e.preventDefault();
    const estabaAbierto = menuAbierto();
    if (estabaAbierto) abrirMenu(false);
    if (a.dataset.accion === "tema") { accion(); return; }
    // Deja que el menú se desvanezca antes de desplazar la página
    if (estabaAbierto) await esperar(sinMovimiento.matches ? 0 : 320);
    accion();
  });

  /* ---------- Revelado al hacer scroll ---------- */
  const revelar = IO
    ? new IO((entradas, obs) => {
        for (const en of entradas) {
          if (!en.isIntersecting) continue;
          en.target.classList.add("visible");
          obs.unobserve(en.target);
        }
      }, { threshold: 0.15, rootMargin: "0px 0px -5% 0px" })
    : null;
  $$("[data-reveal], .timeline, .pie-tarjeta").forEach((n) => {
    if (revelar) revelar.observe(n); else n.classList.add("visible");
  });

  /* ---------- Año del pie ---------- */
  const anio = $("#pie-anio");
  if (anio) anio.textContent = String(new Date().getFullYear());

  /* ---------- Resumen de la portada ---------- */
  // Lee lo que la planilla ya muestra (créditos, avance, plan, lecturas) y lo
  // copia en las cifras de la portada. No duplica cálculos: si la planilla
  // cambia esos textos, la portada se entera por MutationObserver.
  const num = (t, re) => { const m = (t || "").match(re); return m ? m.slice(1).map(Number) : null; };
  const poner = (id, txt) => { const n = document.getElementById(id); if (n && n.textContent !== txt) n.textContent = txt; };
  function actualizarResumen() {
    const cred = num($("#totalCreditos") && $("#totalCreditos").textContent, /(\d+)/);
    const materias = document.querySelectorAll("#chips .chip").length;
    poner("resCred", String(cred ? cred[0] : 0));
    poner("resCredPie", materias === 1 ? "créditos · 1 materia" : `créditos · ${materias} materias`);

    const av = num($("#resumenAvance") && $("#resumenAvance").textContent, /(\d+)\s*de\s*(\d+)/);
    if (av && av[1]) {
      poner("resAvance", Math.round((av[0] / av[1]) * 100) + "%");
      poner("resAvancePie", `${av[0]} de ${av[1]} créditos aprobados`);
    }

    const pl = num($("#planResumen") && $("#planResumen").textContent, /(\d+)\s*semestre/);
    const plCred = num($("#planResumen") && $("#planResumen").textContent, /(\d+)\s*créditos/);
    poner("resPlan", String(pl ? pl[0] : 0));
    poner("resPlanPie", plCred ? `semestres · ${plCred[0]} créditos` : "semestres planeados");

    const sn = num($("#infoSnapshots") && $("#infoSnapshots").textContent, /(\d+)/);
    if (sn) poner("resSnap", String(sn[0]));
    const est = ($("#estado") && $("#estado").textContent || "").replace(/^\s*Actualizado:\s*/i, "").replace(/reintentar|recargar/gi, "").trim();
    if (est) poner("resSnapPie", sn ? `lecturas · ${est}` : est);
  }
  let resumenPendiente = false;
  const programarResumen = () => {
    if (resumenPendiente) return;
    resumenPendiente = true;
    requestAnimationFrame(() => { resumenPendiente = false; actualizarResumen(); });
  };
  if (MO) {
    const obsResumen = new MO(programarResumen);
    ["#totalCreditos", "#chips", "#resumenAvance", "#planResumen", "#infoSnapshots", "#estado"].forEach((sel) => {
      const n = $(sel);
      if (n) obsResumen.observe(n, { childList: true, characterData: true, subtree: true });
    });
  }
  actualizarResumen();


  /* ---------- Entrada escalonada de tarjetas nuevas ---------- */
  // Solo se anima lo que aparece por primera vez: al reordenar o repintar,
  // las tarjetas ya vistas no vuelven a «saltar».
  const CONTENEDORES = ["#genResultados", "#planRecomendadas"];
  const vistos = new Map();
  function animarNuevos(cont) {
    if (!vistos.has(cont)) vistos.set(cont, new Set());
    const set = vistos.get(cont);
    let i = 0;
    for (const n of cont.children) {
      if (!n.classList || !n.textContent) continue;
      const k = n.className + "|" + n.textContent.trim().slice(0, 160);
      if (set.has(k)) continue;
      set.add(k);
      if (sinMovimiento.matches) continue;
      n.style.setProperty("--i", String(Math.min(i++, 14)));
      n.classList.add("entra-card");
      n.addEventListener("animationend", () => n.classList.remove("entra-card"), { once: true });
    }
  }
  if (MO) {
    const obs = new MO((muts) => new Set(muts.map((m) => m.target)).forEach(animarNuevos));
    CONTENEDORES.forEach((sel) => {
      const c = $(sel);
      if (!c) return;
      animarNuevos(c);
      obs.observe(c, { childList: true });
    });
  }

  /* ---------- Gráficas al cambiar de tema ---------- */
  // Las gráficas de Chart.js se pintan en un lienzo con colores fijos: al
  // pasar de oscuro a claro (o al revés) se vuelven a pintar con el tema nuevo.
  document.addEventListener("temacambiado", () => {
    if (typeof window.temaGraficas === "function") window.temaGraficas();
    const tend = $("#panelTendencias");
    if (tend && !tend.hidden && typeof window.pintarGrafico === "function") window.pintarGrafico();
  });

  /* ---------- Halo que sigue al cursor sobre las tarjetas ---------- */
  // Un único halo fijo que se mueve con transform (lo compone la GPU, sin
  // repintar tarjetas). Solo con ratón y sin reducción de movimiento.
  const SELECTOR_LUZ = ".timeline-panel, .cifra, .gen-card, .plan-col, .pie-tarjeta";
  const luz = document.createElement("div");
  luz.className = "luz-cursor";
  luz.setAttribute("aria-hidden", "true");
  document.body.appendChild(luz);
  let px = 0, py = 0, sobre = false, pendiente = false;
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || sinMovimiento.matches) return;
    px = e.clientX; py = e.clientY;
    sobre = !!(e.target && e.target.closest && e.target.closest(SELECTOR_LUZ));
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(() => {
      pendiente = false;
      luz.style.transform = `translate3d(${px}px, ${py}px, 0)`;
      luz.classList.toggle("activa", sobre);
    });
  }, { passive: true });
  document.addEventListener("pointerleave", () => luz.classList.remove("activa"));
})();
