/* ---------- Mapa vectorial ligero (OpenFreeMap): en línea, guardado y sin conexión ----------
   Términos para descargas: máx. 3000 mosaicos, 50 MB y 4 peticiones a la vez (https://openfreemap.org/tos/) */
const MapaOffline = (() => {
  const INDICE = "https://tiles.openfreemap.org/planet"; // dice cuál es la dirección vigente de los mosaicos
  const MAXZ = 14, RADIO = 0.08, VISTOS = "cairn-vistos", texto = new TextDecoder();
  const listos = new Map(), fuentes = new Map();
  let plantilla = null, cola = Promise.resolve();

  const MAX_VISTOS = 600; let nuevos = 0;
  async function recortarVistos() { // conserva solo los más recientes
    const c = await caches.open(VISTOS), ks = await c.keys();
    await Promise.all(ks.slice(0, Math.max(0, ks.length - MAX_VISTOS)).map((k) => c.delete(k)));
  }

  const llave = (z, x, y) => new URL(`./__mosaico/${z}/${x}/${y}`, location.href).href;
  async function direccion(nueva) {
    if (nueva || !plantilla) plantilla = fetch(INDICE, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((j) => j.tiles[0]);
    try { return await plantilla; } catch (e) { plantilla = null; throw e; }
  }
  async function pedir(z, x, y) {
    const url = (t) => t.replace("{z}", z).replace("{x}", x).replace("{y}", y);
    let r = await fetch(url(await direccion()), { signal: AbortSignal.timeout(15000) });
    if (r.status === 404) r = await fetch(url(await direccion(true)), { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(r.status);
    return r;
  }
  // Primero lo guardado en el teléfono; si no está, internet
  async function bytes(z, x, y) {
    const k = llave(z, x, y);
    let r = await caches.match(k);
    if (!r) { r = await pedir(z, x, y); const copia = r.clone(); caches.open(VISTOS).then((c) => c.put(k, copia)).then(() => { if (++nuevos % 50 === 0) recortarVistos(); }).catch(() => {}); }
    return new Uint8Array(await r.arrayBuffer());
  }

  /* --- Decodificar un mosaico vectorial (MVT) --- */
  function lector(buf) {
    let p = 0;
    const num = () => { let r = 0, m = 1, b; do { b = buf[p++]; r += (b & 127) * m; m *= 128; } while (b > 127); return r; };
    const bloque = () => { const l = num(), s = buf.subarray(p, p + l); p += l; return s; };
    const saltar = (t) => { if (t === 0) num(); else if (t === 1) p += 8; else if (t === 2) bloque(); else if (t === 5) p += 4; else throw new Error("Mosaico dañado"); };
    return { num, bloque, saltar, quedan: () => p < buf.length };
  }
  const USADAS = ["water", "waterway", "landcover", "park", "building", "transportation", "transportation_name", "place", "water_name", "mountain_peak"];
  function capas(buf) {
    const salida = {}, r = lector(buf);
    while (r.quedan()) {
      const k = r.num(); if (k !== 26) { r.saltar(k & 7); continue; }
      const c = lector(r.bloque()), llaves = [], valores = [], crudas = []; let nombre = "", extent = 4096;
      while (c.quedan()) {
        const t = c.num();
        if (t === 10) nombre = texto.decode(c.bloque());
        else if (t === 18) crudas.push(c.bloque());
        else if (t === 26) llaves.push(texto.decode(c.bloque()));
        else if (t === 34) { const v = lector(c.bloque()); let val = null; while (v.quedan()) { const q = v.num(); if (q === 10) val = texto.decode(v.bloque()); else v.saltar(q & 7); } valores.push(val); }
        else if (t === 40) extent = c.num();
        else c.saltar(t & 7);
      }
      if (!USADAS.includes(nombre)) continue; // ignorar lo que no se dibuja ahorra tiempo
      salida[nombre] = { extent, elementos: crudas.map((f) => {
        const l = lector(f), e = { tipo: 0, p: {}, geo: [] };
        while (l.quedan()) {
          const t = l.num();
          if (t === 18) { const q = lector(l.bloque()); while (q.quedan()) { const a = q.num(), b = q.num(); e.p[llaves[a]] = valores[b]; } }
          else if (t === 24) e.tipo = l.num();
          else if (t === 34) e.geo = trazos(l.bloque());
          else l.saltar(t & 7);
        }
        return e;
      }) };
    }
    return salida;
  }
  function trazos(buf) {
    const r = lector(buf), partes = [], zz = (n) => n % 2 ? -(n + 1) / 2 : n / 2; let x = 0, y = 0, actual;
    while (r.quedan()) {
      const c = r.num(), orden = c % 8, veces = Math.floor(c / 8);
      if (orden === 7) { actual?.push(actual[0]); continue; }
      for (let i = 0; i < veces; i++) { x += zz(r.num()); y += zz(r.num()); if (orden === 1) partes.push(actual = [[x, y]]); else actual.push([x, y]); }
    }
    return partes;
  }

  /* --- Dibujo en colores claros, como un mapa normal --- */
  const VIAS = { motorway: ["#f6b565", 4], trunk: ["#f6b565", 3.5], primary: ["#fcd77f", 3.2], secondary: ["#fdeaa6", 2.8], tertiary: ["#ffffff", 2.6], minor: ["#ffffff", 2], service: ["#ffffff", 1.2], track: ["#a27b4f", 1.4, [7, 3]], path: ["#b0643c", 1.4, [5, 3]] };
  function dibujarTile(datos, dz, ox, oy) {
    const escala = Math.min(2, devicePixelRatio || 1), img = document.createElement("canvas"); img.width = img.height = 256 * escala;
    const g = img.getContext("2d", { alpha: false }), rotulos = [];
    g.scale(escala, escala); g.lineJoin = g.lineCap = "round"; g.fillStyle = "#e9ede8"; g.fillRect(0, 0, 256, 256);
    const recorrer = (nombre, fn) => {
      const capa = datos[nombre]; if (!capa) return;
      const k = 256 * 2 ** dz / capa.extent, px = (p) => p[0] * k - ox * 256, py = (p) => p[1] * k - oy * 256;
      capa.elementos.forEach((e) => fn(e, px, py));
    };
    const formas = (nombre, estilo) => recorrer(nombre, (e, px, py) => {
      const s = estilo(e); if (!s) return;
      g.beginPath(); e.geo.forEach((t) => t.forEach((p, i) => i ? g.lineTo(px(p), py(p)) : g.moveTo(px(p), py(p))));
      if (e.tipo === 3) { g.fillStyle = s[0]; g.fill("evenodd"); }
      else { g.strokeStyle = s[0]; g.lineWidth = s[1]; g.setLineDash(s[2] || []); g.stroke(); }
    });
    formas("landcover", (e) => e.tipo === 3 && ["wood", "grass"].includes(e.p.class) && [e.p.class === "wood" ? "#a9cf9b" : "#c2deb4"]);
    formas("park", (e) => e.tipo === 3 && ["#c2deb4"]);
    formas("water", (e) => e.tipo === 3 && ["#9cc9e0"]);
    formas("waterway", (e) => e.tipo === 2 && ["#5ea6cc", 1.8]);
    formas("building", (e) => e.tipo === 3 && ["#d3d3cb"]);
    formas("transportation", (e) => { const v = VIAS[e.p.class]; return e.tipo === 2 && v && !v[2] && ["#a3aca8", v[1] + 1.8]; }); // borde de las calles
    formas("transportation", (e) => e.tipo === 2 && VIAS[e.p.class]);
    const dentro = (x, y) => x >= 0 && x < 256 && y >= 0 && y < 256;
    const puntos = (nombre, icono) => recorrer(nombre, (e, px, py) => {
      const n = e.p["name:es"] || e.p.name, p = e.geo[0]?.[0]; if (e.tipo !== 1 || !n || !p) return;
      if (dentro(px(p), py(p))) rotulos.push({ x: px(p), y: py(p), texto: icono + n, ang: 0 });
    });
    puntos("mountain_peak", "▲ "); puntos("place", ""); puntos("water_name", "");
    recorrer("transportation_name", (e, px, py) => { // nombre de calle o sendero, inclinado sobre la línea
      const n = e.p["name:es"] || e.p.name; if (e.tipo !== 2 || !n) return;
      let mejor = null, largo = n.length * 6;
      e.geo.forEach((t) => { for (let i = 1; i < t.length; i++) { const ax = px(t[i - 1]), ay = py(t[i - 1]), bx = px(t[i]), by = py(t[i]), l = Math.hypot(bx - ax, by - ay), x = (ax + bx) / 2, y = (ay + by) / 2; if (l > largo && dentro(x, y)) { largo = l; let ang = Math.atan2(by - ay, bx - ax); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI; mejor = { x, y, texto: n, ang }; } } });
      if (mejor) rotulos.push(mejor);
    });
    return { img, rotulos };
  }

  /* --- Mosaicos en pantalla --- */
  function fuente(z, x, y) { // mosaico ya decodificado (se reutiliza al acercar)
    const k = z + "/" + x + "/" + y; let f = fuentes.get(k);
    if (!f) {
      f = bytes(z, x, y).then(capas); fuentes.set(k, f); f.catch(() => fuentes.delete(k));
      if (fuentes.size > 24) fuentes.delete(fuentes.keys().next().value);
    }
    return f;
  }
  function pedirTile(z, x, y, avisar) {
    const k = z + "/" + x + "/" + y; let t = listos.get(k);
    if (t && !(t.fallo && Date.now() - t.fallo > 8000)) return t;
    t = {}; listos.set(k, t);
    if (listos.size > 60) listos.delete(listos.keys().next().value);
    const sz = Math.max(0, Math.min(MAXZ, z - 1)), dz = z - sz, sx = x >> dz, sy = y >> dz;
    fuente(sz, sx, sy).then((datos) => {
      // se dibuja de uno en uno para no trabar el teléfono
      cola = cola.then(() => new Promise((ok) => setTimeout(() => { try { if (listos.get(k) === t) { Object.assign(t, dibujarTile(datos, dz, x - sx * 2 ** dz, y - sy * 2 ** dz)); avisar(); } } catch (e) { console.error(e); } ok(); })));
    }).catch(() => { t.fallo = Date.now(); });
    return t;
  }
  function pintar(ctx, z, x0, y0, W, H, avisar) {
    const rotulos = [], n = 2 ** z;
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + W) / 256); tx++) for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + H) / 256); ty++) {
      if (ty < 0 || ty >= n) continue;
      const x = ((tx % n) + n) % n, dx = Math.round(tx * 256 - x0), dy = Math.round(ty * 256 - y0), t = pedirTile(z, x, ty, avisar);
      if (t.img) { ctx.drawImage(t.img, dx, dy, 257, 257); t.rotulos.forEach((r) => rotulos.push({ ...r, x: dx + r.x, y: dy + r.y })); continue; }
      for (let s = 1; s <= 3; s++) { // mientras carga, amplía lo que ya había
        const p = listos.get((z - s) + "/" + (x >> s) + "/" + (ty >> s)); if (!p?.img) continue;
        const m = p.img.width / 2 ** s; ctx.drawImage(p.img, (x % 2 ** s) * m, (ty % 2 ** s) * m, m, m, dx, dy, 257, 257); break;
      }
    }
    const usados = [], nombres = new Set();
    ctx.font = "600 12px system-ui"; ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.fillStyle = "#3b4447";
    for (const r of rotulos) {
      if (nombres.has(r.texto) || usados.length > 35) continue;
      const w = ctx.measureText(r.texto).width / 2 + 4, ex = Math.abs(Math.cos(r.ang)) * w + 8, ey = Math.abs(Math.sin(r.ang)) * w + 8;
      if (usados.some((u) => Math.abs(u[0] - r.x) < u[2] + ex && Math.abs(u[1] - r.y) < u[3] + ey)) continue;
      usados.push([r.x, r.y, ex, ey]); nombres.add(r.texto);
      ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.ang); ctx.strokeText(r.texto, 0, 4); ctx.fillText(r.texto, 0, 4); ctx.restore();
    }
    ctx.textAlign = "left";
  }

  /* --- Zonas descargadas --- */
  function lista(lat, lng) {
    const l = [], tx = (lo, z) => Math.floor((lo + 180) / 360 * 2 ** z), ty = (la, z) => Math.floor((1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
    for (let z = 8; z <= MAXZ; z++) for (let x = tx(lng - RADIO, z); x <= tx(lng + RADIO, z); x++) for (let y = ty(lat + RADIO, z); y <= ty(lat - RADIO, z); y++) l.push([z, x, y]);
    return l;
  }
  function corredor(coords) { // mosaicos por donde pasa un camino (y los de alrededor)
    const m = new Map();
    for (let z = 8; z <= MAXZ; z++) {
      const px = (p) => (p[1] + 180) / 360 * 2 ** z, py = (p) => (1 - Math.asinh(Math.tan(p[0] * Math.PI / 180)) / Math.PI) / 2 * 2 ** z;
      coords.forEach((p, i) => {
        const a = coords[i - 1] || p, pasos = Math.ceil(Math.max(Math.abs(px(p) - px(a)), Math.abs(py(p) - py(a))) * 2) || 1;
        for (let s = 0; s <= pasos; s++) {
          const x = Math.floor(px(a) + (px(p) - px(a)) * s / pasos), y = Math.floor(py(a) + (py(p) - py(a)) * s / pasos);
          for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) m.set(`${z}/${x + dx}/${y + dy}`, [z, x + dx, y + dy]);
        }
      });
    }
    return [...m.values()];
  }
  const descargar = (id, lat, lng, progreso) => guardarMosaicos(id, lista(lat, lng), progreso);
  const descargarRuta = (id, coords, progreso) => guardarMosaicos(id, corredor(coords), progreso);
  async function guardarMosaicos(id, pend, progreso) {
    if (pend.length > 3000) throw new Error("La zona supera 3000 mosaicos");
    const total = pend.length, nombre = "cairn-zona-" + id, c = await caches.open(nombre); let n = 0, peso = 0, fallo = null;
    await direccion(true);
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (pend.length && !fallo) {
        const [z, x, y] = pend.shift();
        try { const r = await pedir(z, x, y), b = await r.arrayBuffer(); peso += b.byteLength; if (peso > 50e6) throw new Error("La zona supera 50 MB"); await c.put(llave(z, x, y), new Response(b)); progreso(++n, total); }
        catch (e) { fallo = e; }
      }
    }));
    if (fallo) { await caches.delete(nombre); throw fallo; }
    navigator.storage?.persist?.();
    return { n: total, mb: (peso / 1048576).toFixed(1), d: RADIO };
  }
  const eliminar = async (id) => { await caches.delete("cairn-zona-" + id); listos.clear(); fuentes.clear(); };
  const reintentar = () => listos.forEach((t, k) => { if (t.fallo) listos.delete(k); });

  return { pintar, descargar, descargarRuta, eliminar, reintentar, total: (lat, lng) => lista(lat, lng).length };
})();