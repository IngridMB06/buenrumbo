/*  Almacén: los datos viven en IndexedDB (mucho más espacio que los ~5 MB de localStorage)  */
const Almacen = (() => {
  const VIEJA = "cairn-datos";
  let base = null;
  const abrir = () => base ||= new Promise((ok, mal) => {
    const q = indexedDB.open("cairn", 1);
    q.onupgradeneeded = () => q.result.createObjectStore("kv");
    q.onsuccess = () => ok(q.result); q.onerror = () => { base = null; mal(q.error); };
  });
  async function hacer(modo, accion) {
    const db = await abrir();
    return new Promise((ok, mal) => {
      const tx = db.transaction("kv", modo), q = accion(tx.objectStore("kv"));
      tx.oncomplete = () => ok(q.result); tx.onerror = tx.onabort = () => mal(tx.error);
    });
  }
  const leer = (k) => hacer("readonly", (s) => s.get(k));
  const escribir = (k, v) => hacer("readwrite", (s) => s.put(v, k));

  // Acepta solo registros y rutas bien formados (para copias que vienen de un archivo)
  const num = Number.isFinite;
  const registroOk = (r) => r && num(r.id) && typeof r.nombre === "string" && typeof r.fecha === "string" && (r.kind === "punto" ? num(r.lat) && num(r.lng) : r.kind === "ruta" && Array.isArray(r.track));
  const rutaOk = (r) => r && typeof r.id === "string" && /^\w+$/.test(r.id) && typeof r.nombre === "string" && Array.isArray(r.coords) && r.coords.length > 1;
  // Agrega a «destino» lo que le falte de «origen»; devuelve cuántos se agregaron
  function unir(destino, origen) {
    let n = 0;
    [["registros", registroOk], ["rutas", rutaOk], ["zonas", (z) => z && num(z.id)]].forEach(([k, valido]) => {
      const hay = new Set(destino[k].map((x) => x.id));
      (Array.isArray(origen?.[k]) ? origen[k] : []).forEach((x) => { if (valido(x) && !hay.has(x.id)) { destino[k].push(x); hay.add(x.id); n++; } });
    });
    return n;
  }

  let soloLocal = false;
  async function cargar(D) {
    let vieja = null;
    try { vieja = JSON.parse(localStorage.getItem(VIEJA)); } catch {}
    try {
      Object.assign(D, await leer("datos") || {});
      if (vieja) { unir(D, vieja); await escribir("datos", D); localStorage.removeItem(VIEJA); } // mudanza: se borra solo si ya quedó guardado
      return true;
    } catch (e) { console.error(e); soloLocal = true; if (vieja) Object.assign(D, vieja); return false; }
  }
  async function guardar(D) {
    if (soloLocal) return localStorage.setItem(VIEJA, JSON.stringify(D));
    await escribir("datos", D);
  }

  return { cargar, guardar, leer, escribir, unir };
})();