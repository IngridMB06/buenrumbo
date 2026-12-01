const CACHE_VERSION = "v25";
const APP_SHELL_CACHE = `app-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `runtime-${CACHE_VERSION}`;
const TIMEOUT_RED = 3000;

// Sin estos la app no arranca: si falla uno, la instalación se cancela y se conserva la versión anterior
const ESENCIALES = [
  "./", "./index.html", "./styles.css", "./app.js", "./mapa-offline.js", "./jsQR.js",
  "./almacen.js", "./ajustes.js", "./manifest.webmanifest","./qr.js", "./compartir.js"
];
// Si alguno falta, no pasa nada
const OPCIONALES = ["./img/icono.png", "./img/icono-192.png", "./img/icono-maskable.png", "./img/iconos.svg"];

const sinCache = (u) => new Request(u, { cache: "reload" });
const claveDe = (request) => { const u = new URL(request.url); u.search = ""; u.hash = ""; return u.href; };

// INSTALL
self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP_SHELL_CACHE);
    await c.addAll(ESENCIALES.map(sinCache));
    await Promise.allSettled(OPCIONALES.map((u) => c.add(sinCache(u))));
    await self.skipWaiting();
  })());
});

// ACTIVATE: limpia cachés viejas, conserva mosaicos y zonas descargadas
self.addEventListener("activate", (e) => {
  const vigente = (k) => [APP_SHELL_CACHE, RUNTIME_CACHE, "cairn-vistos"].includes(k) || k.startsWith("cairn-zona-");
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !vigente(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!url.protocol.startsWith("http")) return;
  if (url.origin !== self.location.origin) return; // mapa, direcciones y rutas van directo

  const navegacion = request.mode === "navigate";
  const codigo = request.destination === "script" || request.destination === "style" || /\.(html|js|css|webmanifest)$/.test(url.pathname);

  if (navegacion || codigo) return e.respondWith(networkFirst(e, navegacion));
  e.respondWith(cacheFirst(e));
});

// Red primero; si tarda más de 3 s o falla, usa la copia guardada
async function networkFirst(e, navegacion) {
  const { request } = e;
  const clave = navegacion ? "./index.html" : claveDe(request);
  const respaldo = () => caches.match(clave);

  const red = fetch(request).then((res) => {
    if (res.ok) { const copia = res.clone(); caches.open(APP_SHELL_CACHE).then((c) => c.put(clave, copia)).catch(() => {}); }
    return res;
  });
  e.waitUntil(red.catch(() => {})); // deja terminar la actualización aunque ya se respondió con la copia

  let t;
  const limite = new Promise((_, no) => { t = setTimeout(no, TIMEOUT_RED); });
  try {
    const res = await Promise.race([red, limite]);
    clearTimeout(t);
    return res.ok ? res : (await respaldo()) || res;
  } catch {
    clearTimeout(t);
    return (await respaldo()) || red.catch(() => Response.error());
  }
}

// Cache First: imágenes y demás. Si está guardada, se usa; si no, se pide a la red y se guarda
async function cacheFirst(e) {
  const { request } = e;
  const guardada = await caches.match(request);
  if (guardada) return guardada;
  try {
    const res = await fetch(request);
    if (res && res.status === 200) {
      const copia = res.clone();
      e.waitUntil(caches.open(RUNTIME_CACHE).then((c) => c.put(request, copia)).catch(() => {}));
    }
    return res;
  } catch {
    return Response.error();
  }
}

// Sincronización en segundo plano
self.addEventListener("sync", (e) => {
  if (e.tag === "sync-bitacora") {
    e.waitUntil(self.clients.matchAll({ includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage({ tipo: "SYNC_BITACORA" }))));
  }
});