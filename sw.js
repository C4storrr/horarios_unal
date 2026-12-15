/* Service Worker de la planilla de horarios.

   Objetivo: que la página cargue al instante en visitas repetidas y siga
   siendo utilizable si la red falla (típico en época de inscripción con el
   wifi de la universidad saturado), SIN mostrar cupos viejos cuando sí hay red.

   Dos estrategias según el tipo de recurso:
     · App shell (HTML, JS, fuentes de Google): stale-while-revalidate.
       Se sirve al instante desde caché y se refresca en segundo plano.
     · Datos (CSV y JSON del repo): network-first con reserva a caché.
       Siempre se intenta la red primero para traer cupos frescos; solo si la
       red falla se entrega la última copia guardada.

   Sube el número de versión al cambiar la lógica del SW para forzar limpieza. */
const VERSION = "v15";
const SHELL_CACHE = `shell-${VERSION}`;
const DATOS_CACHE = `datos-${VERSION}`;

// Recursos del "esqueleto" de la app que conviene precachear al instalar.
const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/portfolio-theme.css",
  "./js/puros.js",
  "./js/01-nucleo.js",
  "./js/02-catalogo.js",
  "./js/03-malla.js",
  "./js/04-tendencias.js",
  "./js/05-generador.js",
  "./js/06-planeador.js",
  "./js/07-herramientas.js",
  "./js/11-inferencias.js",
  "./js/08-interfaz.js",
  "./js/09-tema.js",
  "./js/10-animaciones.js"
];

// ¿La petición es de datos (catálogo, cupos, historial)?
function esDatos(url) {
  return /\.(csv|json)(\?|$)/i.test(url.pathname);
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      // addAll falla si un recurso no responde 200; lo hacemos tolerante para
      // no bloquear la instalación si un archivo puntual no está.
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(
        claves
          .filter((k) => k !== SHELL_CACHE && k !== DATOS_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch { return; }

  // Datos: network-first (cupos frescos), con la última copia como reserva.
  if (esDatos(url)) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copia = res.clone();
            caches.open(DATOS_CACHE).then((c) => c.put(req, copia));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // App shell y fuentes: stale-while-revalidate.
  // Solo cacheamos GET http/https; evita esquemas como chrome-extension://.
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  e.respondWith(
    caches.match(req).then((cacheado) => {
      const red = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type !== "opaque") {
            const copia = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copia));
          }
          return res;
        })
        .catch(() => cacheado);
      return cacheado || red;
    })
  );
});
