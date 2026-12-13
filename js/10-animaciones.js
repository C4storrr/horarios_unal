/* Planilla de horario · capa de animaciones al estilo de Wordtex.

   Solo añade movimiento y navegación visual: no toca datos ni estado de la
   planilla. Los enlaces del menú, del carrusel y del pie (data-accion) pulsan
   las pestañas y botones reales, así que la lógica sigue en un solo sitio.

     · Menú a pantalla completa con enlaces escalonados.
     · Hero con texto que sube línea a línea, hojas de oxalis y un carrusel
       infinito con las secciones de la planilla.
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
  function desplazarA(sel) {
    const destino = sel ? $(sel) : null;
    const comportamiento = sinMovimiento.matches ? "auto" : "smooth";
    if (destino) destino.scrollIntoView({ behavior: comportamiento, block: "start" });
    else window.scrollTo({ top: 0, behavior: comportamiento });
  }
  const pulsar = (sel) => { const b = $(sel); if (b) b.click(); };
  // Abre la pestaña (con su propio botón, para que corra irA) y baja al panel.
  const abrirVista = (tab, panel) => () => { pulsar(tab); requestAnimationFrame(() => desplazarA(panel)); };

  const ACCIONES = {
    inicio: () => desplazarA(null),
    horario: abrirVista("#tab-horario", "#panelHorario"),
    avance: abrirVista("#tab-horario", "#panelAvance"),
    planear: abrirVista("#tab-horario", "#panelPlaneador"),
    generador: abrirVista("#tab-generador", "#panelGenerador"),
    cupos: abrirVista("#tab-cupos", "#panelTendencias"),
    herramientas: abrirVista("#tab-herramientas", "#panelHerramientas"),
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

  /* ---------- Hero: entrada del texto y año del pie ---------- */
  const hero = $("#hero");
  requestAnimationFrame(() => requestAnimationFrame(() => { if (hero) hero.classList.add("listo"); }));
  const anio = $("#pie-anio");
  if (anio) anio.textContent = String(new Date().getFullYear());

  /* ---------- Carrusel infinito con las secciones ---------- */
  const SECCIONES = [
    { accion: "horario", nombre: "Mi horario", etq: "#horario", glifo: "Δ",
      desc: "Arma tu semana grupo a grupo y mira los cruces al instante." },
    { accion: "generador", nombre: "Generador", etq: "#automático", glifo: "∇",
      desc: "Elige materias y franjas ocupadas: el generador busca las combinaciones sin choques." },
    { accion: "avance", nombre: "Mi avance", etq: "#malla", glifo: "Σ",
      desc: "Marca lo aprobado en la malla y descubre qué se desbloquea." },
    { accion: "planear", nombre: "Planear lo que falta", etq: "#semestres", glifo: "λ",
      desc: "Reparte las materias pendientes en los próximos semestres." },
    { accion: "cupos", nombre: "Tendencias", etq: "#cupos", glifo: "μ",
      desc: "Sigue cómo se agotan los cupos de cada grupo, snapshot a snapshot." },
    { accion: "herramientas", nombre: "Herramientas", etq: "#campus", glifo: "π",
      desc: "Delta perdido, estática, fluidos y mapas del campus." }
  ];

  function ficha(dato, idx, copia) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "hero-item";
    b.dataset.accion = dato.accion;
    if (copia) { b.tabIndex = -1; b.setAttribute("aria-hidden", "true"); }
    else b.setAttribute("aria-label", "Ir a " + dato.nombre);

    const fondo = document.createElement("span");
    fondo.className = "hero-item-fondo";
    fondo.setAttribute("aria-hidden", "true");
    const glifo = document.createElement("span");
    glifo.className = "hero-item-glifo";
    glifo.textContent = dato.glifo;
    fondo.appendChild(glifo);

    const num = document.createElement("span");
    num.className = "hero-item-num";
    num.textContent = "[ " + String(idx + 1).padStart(2, "0") + " ]";

    const desc = document.createElement("span");
    desc.className = "hero-item-desc";
    desc.textContent = dato.desc;

    const pie = document.createElement("span");
    pie.className = "hero-item-pie";
    const nombre = document.createElement("span");
    nombre.className = "hero-item-chip";
    nombre.textContent = dato.nombre;
    const etq = document.createElement("span");
    etq.className = "hero-item-chip";
    etq.textContent = dato.etq;
    pie.append(nombre, etq);

    b.append(fondo, num, desc, pie);
    return b;
  }

  const pista = $("#hero-pista");
  if (pista) {
    // Dos vueltas idénticas: la pista se desplaza el 50 % y empalma sin costura.
    const frag = document.createDocumentFragment();
    SECCIONES.forEach((d, i) => frag.appendChild(ficha(d, i, false)));
    SECCIONES.forEach((d, i) => frag.appendChild(ficha(d, i, true)));
    pista.replaceChildren(frag);
    pista.style.setProperty("--duracion", SECCIONES.length * 8 + "s");
  }

  /* ---------- Hojas de oxalis sueltas en el banner ---------- */
  // Posiciones pseudoaleatorias pero fijas (misma semilla → mismo dibujo).
  function sembrar(capa, n, semilla) {
    if (!capa || capa.childElementCount) return;
    let s = semilla;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const tipos = ["foliolo", "foliolo", "hoja"];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < n; i++) {
      const tipo = tipos[Math.floor(rnd() * tipos.length)];
      const base = tipo === "hoja" ? 46 : 26;
      const el = document.createElement("span");
      el.className = "petalo p-" + tipo;
      const v = {
        "--x": (rnd() * 100).toFixed(1) + "%",
        "--y": (rnd() * 100).toFixed(1) + "%",
        "--t": Math.round(base * (0.6 + rnd() * 0.9)) + "px",
        "--r": Math.round(rnd() * 360) + "deg",
        "--o": (0.22 + rnd() * 0.38).toFixed(2),
        "--dx": Math.round(rnd() * 60 - 30) + "px",
        "--dy": Math.round(rnd() * 50 + 10) + "px",
        "--dr": Math.round(rnd() * 120 - 60) + "deg",
        "--d": Math.round(14 + rnd() * 16) + "s",
        "--retraso": -Math.round(rnd() * 30) + "s"
      };
      for (const k in v) el.style.setProperty(k, v[k]);
      frag.appendChild(el);
    }
    capa.appendChild(frag);
  }
  const pocos = window.matchMedia("(max-width: 700px)").matches;
  sembrar($(".petalos-hero"), pocos ? 2 : 4, 7919);

  // El carrusel y las hojas solo se mueven mientras el hero está en pantalla
  if (hero && IO) {
    new IO(([en]) => hero.classList.toggle("pausado", !en.isIntersecting)).observe(hero);
  }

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

  /* ---------- Halo que sigue al cursor sobre las tarjetas ---------- */
  // Un único halo fijo que se mueve con transform (lo compone la GPU, sin
  // repintar tarjetas). Solo con ratón y sin reducción de movimiento.
  const SELECTOR_LUZ = ".timeline-panel, .hero-item, .gen-card, .plan-col, .pie-tarjeta";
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
