// Guarda la web en el móvil: a partir de la segunda vez abre al momento, y
// también sin conexión. Si cambias la carpeta vendor, sube el número de versión.
const CACHE = 'cuentamonedas-1';
const PESADOS = ['vendor/opencv.js', 'fuentes/onest.woff2'];
const LIGEROS = ['./', 'monedas.html', 'horarios.html', 'horarios.css', 'js/horario/app.js', 'js/horario/lector.js',
  'js/horario/entender.js', 'js/horario/calendario.js', 'js/horario/tabla-worker.js', 'estilos.css', 'manifest.webmanifest', 'js/app.js', 'js/config.js', 'js/detector.js',
  'js/worker-opencv.js', 'js/detector-opencv.js', 'js/camara.js', 'js/caja.js', 'js/envio.js', 'js/consenso.js',
  'img/ejemplo.jpg', 'img/icono-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...LIGEROS, ...PESADOS])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('cuentamonedas-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const guardado = () => caches.match(e.request, { ignoreSearch: true });
  // "no-cache" = preguntar siempre si hay versión nueva antes de usar la copia.
  const red = () => fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
    return r;
  });
  // Lo pesado, de la copia. Lo demás, de la red para recibir los cambios; si la
  // red falla o tarda más de 2 segundos, de la copia.
  // El lector de horarios no se baja hasta la primera vez que se usa.
  if (url.pathname.includes('/vendor/') || PESADOS.some((p) => url.pathname.endsWith(p))) {
    e.respondWith(guardado().then((r) => r || red()));
  } else {
    const deRed = red();
    const lenta = new Promise((ok) => setTimeout(() => guardado().then((r) => r && ok(r)), 2000));
    e.respondWith(Promise.race([deRed, lenta]).catch(() => guardado().then((r) => r || Response.error())));
  }
});
