const $ = (id) => document.getElementById(id);
const ic = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const API_URL = ""; // endpoint de sincronización (vacío = simulado)
const OVERPASS = "https://overpass-api.de/api/interpreter";
const FUERA = 50; // metros para avisar salida de ruta
const TIPO = { Agua: "droplet", Cumbre: "mountain", Mirador: "eye", Campamento: "tent", "Bifurcación": "git-fork", Peligro: "triangle-alert", Otro: "map-pin" };

/*  Datos JSON (se guardan con almacen.js). Las fotos van en base64 dentro del JSON  */
let D = { registros: [], rutas: [], zonas: [] }, cfg = {}, cargado = false;
try { cfg = JSON.parse(localStorage.getItem("cairn-cfg") || "{}"); } catch {}
const guardarCfg = () => { try { localStorage.setItem("cairn-cfg", JSON.stringify(cfg)); } catch {} };
function guardar() {
  if (!cargado) return false; // nunca escribir antes de haber leído lo guardado
  Almacen.guardar(D).then(() => { programarCopia(); mostrarUso(); })
    .catch((e) => { console.error(e); modal("No se pudo guardar", "El teléfono no aceptó más datos. Libera espacio y exporta tu bitácora como respaldo.", "cola"); });
  return true;
}
const poner = (r) => { const i = D.registros.findIndex((x) => x.id === r.id); if (i < 0) D.registros.push(r); else D.registros[i] = r; return guardar(); };
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const bajarArchivo = (n, txt, mime) => { const a = el("a"); a.href = URL.createObjectURL(new Blob([txt], { type: mime })); a.download = n; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };

/*  Geodesia  */
const rad = (d) => d * Math.PI / 180;
const dist = (a, b) => { const x = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };
const rumbo = (a, b) => { const dg = rad(b[1] - a[1]), y = Math.sin(dg) * Math.cos(rad(b[0])), x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(dg); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; };
const fmtD = (m) => m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(2) + " km";
const fecha = (iso) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const stats = (t) => { let d = 0, g = 0; for (let i = 1; i < t.length; i++) { d += dist(t[i - 1], t[i]); if (t[i][2] != null && t[i - 1][2] != null && t[i][2] > t[i - 1][2]) g += t[i][2] - t[i - 1][2]; } return { d, g }; };
function distRuta(p, c) { // distancia mínima (m) de un punto a una polilínea
  let m = 1e9; const k = Math.cos(rad(p[0])) * 111320;
  for (let i = 1; i < c.length; i++) {
    const ax = (c[i - 1][1] - p[1]) * k, ay = (c[i - 1][0] - p[0]) * 110540, bx = (c[i][1] - p[1]) * k, by = (c[i][0] - p[0]) * 110540, dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0; m = Math.min(m, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return m;
}

/*  Estado de red  */
const pendientes = () => D.registros.filter((r) => r.estado !== "sincronizado" && !r.enCurso);
let redOn = null, tRed;
function banner() { // muestra el estado de la red y, unos segundos después, lo cambia por el del GPS
  const on = navigator.onLine, n = pendientes().length;
  $("banner").classList.toggle("sin-conexion", !on);
  $("bTexto").textContent = on ? "Con conexión" : "Sin señal";
  $("bSub").textContent = on ? "" : "Tus registros se guardan en el teléfono";
  $("bPend").hidden = !n; $("bPend").textContent = n;
  if (on === redOn) return; // solo reinicia la transición cuando cambia la conexión
  redOn = on; clearTimeout(tRed); $("banner").classList.remove("ver-gps");
  document.querySelector('meta[name="theme-color"]').content = on ? "#15262b" : "#4a2a22"; // barra del teléfono
  tRed = setTimeout(() => $("banner").classList.add("ver-gps"), on ? 3000 : 5000);
}
addEventListener("online", () => { banner(); sincronizar(false); MapaOffline.reintentar(); dibujar(); });
addEventListener("offline", banner);

/*  Mapa en canvas (modo oscuro, mosaicos en caché)  */
const cv = $("mapa"), ctx = cv.getContext("2d"), TS = 256;
let M = { lat: cfg.lat ?? 25.65, lng: cfg.lng ?? -100.3, z: cfg.z ?? 14 }, W = 0, H = 0, dpr = 1, siguiendo = true, PREV = [];
const mx = (lng, z) => (lng + 180) / 360 * TS * 2 ** z;
const my = (lat, z) => { const s = Math.sin(rad(lat)); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TS * 2 ** z; };
const ilng = (x, z) => x / (TS * 2 ** z) * 360 - 180;
const ilat = (y, z) => 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y / (TS * 2 ** z)));
function ajustar() { dpr = Math.min(2, devicePixelRatio || 1); const r = cv.getBoundingClientRect(); W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr; dibujar(); }
let pendDib = false, rutaVista = null; // ruta grabada que se está viendo
const FOTOS = new Map();
let TOCABLES = [], alFrente = null, armado = null; // zonas que se pueden tocar, tarjeta encima y tarjeta lista para abrir
function fotoDe(r) { // imagen lista para dibujar (null mientras carga)
  let im = FOTOS.get(r.foto);
  if (!im) { im = new Image(); im.onload = dibujar; im.src = r.foto; FOTOS.set(r.foto, im); }
  return im.complete && im.naturalWidth ? im : null;
}
function globo(im, nombre, x, y) { // cuadro flotante con foto y nombre; la punta señala el punto (x, y)
  const w = 96, h = 74, iz = x - w / 2, ar = y - 12 - h, ab = ar + h, caja = (a, b, c, d, r) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(a, b, c, d, r); else ctx.rect(a, b, c, d); };
  ctx.save();
  caja(iz, ar, w, h, 9); ctx.fillStyle = "#15262b"; ctx.fill(); ctx.strokeStyle = "#fec07f"; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 9, ab - 1); ctx.lineTo(x, y); ctx.lineTo(x + 9, ab - 1); ctx.fillStyle = "#15262b"; ctx.fill(); ctx.stroke();
  const fw = w - 8, fh = 48, e = Math.max(fw / im.naturalWidth, fh / im.naturalHeight), sw = fw / e, sh = fh / e; // recorta sin deformar
  ctx.save(); caja(iz + 4, ar + 4, fw, fh, 6); ctx.clip(); ctx.drawImage(im, (im.naturalWidth - sw) / 2, (im.naturalHeight - sh) / 2, sw, sh, iz + 4, ar + 4, fw, fh); ctx.restore();
  ctx.font = "600 11px system-ui"; ctx.textAlign = "center"; ctx.fillStyle = "#e8f1f2";
  let t = nombre; while (t.length > 1 && ctx.measureText(t).width > fw) t = t.replace(/.…?$/u, "…");
  ctx.fillText(t, x, ab - 8); ctx.restore();
}
function gotita(x, y) { // pin rojo de ubicación; la punta señala el punto (x, y)
  const c = y - 24;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x - 3, y - 9, x - 12, y - 15, x - 12, c); ctx.arc(x, c, 12, Math.PI, 0); ctx.bezierCurveTo(x + 12, y - 15, x + 3, y - 9, x, y); ctx.closePath();
  ctx.fillStyle = "#e53935"; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, c, 4.5, 0, 7); ctx.fillStyle = "#fff"; ctx.fill();
}
function dibujar() { if (pendDib || !W) return; pendDib = true; requestAnimationFrame(() => { pendDib = false; pintar(); }); }
function pintar() {
  const z = M.z, x0 = mx(M.lng, z) - W / 2, y0 = my(M.lat, z) - H / 2, pt = (la, ln) => [mx(ln, z) - x0, my(la, z) - y0];
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = "#e9ede8"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(40,80,90,.08)"; ctx.lineWidth = 1; ctx.beginPath();
  for (let g = -(((x0 % 64) + 64) % 64); g < W; g += 64) { ctx.moveTo(g, 0); ctx.lineTo(g, H); }
  for (let g = -(((y0 % 64) + 64) % 64); g < H; g += 64) { ctx.moveTo(0, g); ctx.lineTo(W, g); }
  ctx.stroke();
  MapaOffline.pintar(ctx, z, x0, y0, W, H, dibujar);
  ctx.lineJoin = ctx.lineCap = "round";
  const trazo = (c, col, w) => { ctx.beginPath(); c.forEach((p, i) => { const [a, b] = pt(p[0], p[1]); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.strokeStyle = "rgba(8,12,10,.85)"; ctx.lineWidth = w + 4; ctx.stroke(); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); };
  PREV.forEach((r) => trazo(r.coords, "#fec07f", 3));
  D.registros.forEach((r) => { if (r.kind === "ruta" && r.track.length > 1 && (r.enCurso || r.id === rutaVista)) trazo(r.track, r.enCurso ? "#e0644d" : "#4db6c9", 4); });
  const g = rutaGuia(); if (g) trazo(g.coords, "#fe9c1b", 5);
  $("btnOcultarRuta").hidden = !g && !D.registros.some((r) => r.kind === "ruta" && r.id === rutaVista);
  ctx.font = "600 12px system-ui"; ctx.textAlign = "left";
  const globos = []; TOCABLES = [];
  D.registros.forEach((r) => {
    if (r.kind !== "punto") return; const [a, b] = pt(r.lat, r.lng);
    const im = cfg.fotos !== false && r.foto && z >= 13 ? fotoDe(r) : null;
    if (im) return globos.push([im, r.nombre, a, b, r.id]); // la foto ocupa el lugar de la gotita; el nombre va dentro
    gotita(a, b); TOCABLES.push({ id: r.id, x: a - 22, y: b - 44, w: 44, h: 48 });
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.strokeText(r.nombre, a + 16, b - 20); ctx.fillStyle = "#15262b"; ctx.fillText(r.nombre, a + 16, b - 20);
  });
  if (pos) {
    const [a, b] = pt(pos.lat, pos.lng), res = 156543.03 * Math.cos(rad(pos.lat)) / 2 ** z;
    ctx.beginPath(); ctx.arc(a, b, Math.max(10, pos.acc / res), 0, 7); ctx.fillStyle = "rgba(77,182,201,.2)"; ctx.fill();
    if (heading != null) { ctx.save(); ctx.translate(a, b); ctx.rotate(rad(heading)); ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(10, -9); ctx.lineTo(-10, -9); ctx.closePath(); ctx.fillStyle = "#4db6c9"; ctx.fill(); ctx.restore(); }
    ctx.beginPath(); ctx.arc(a, b, 8, 0, 7); ctx.fillStyle = "#4db6c9"; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.stroke();
  }
  globos.sort((p, q) => (p[4] === alFrente) - (q[4] === alFrente)); // la tocada se dibuja al final, encima
  globos.forEach(([im, nombre, a, b, id]) => { globo(im, nombre, a, b); TOCABLES.push({ id, x: a - 48, y: b - 86, w: 96, h: 86 }); });
  $("zonaTag").hidden = !D.zonas.some((a) => Math.abs(a.lat - M.lat) < a.d && Math.abs(a.lng - M.lng) < a.d);
}
const ptrs = new Map(); let d0 = 0, tCfg, toque = null;
// Un toque corto (sin arrastrar) sobre un cuadro o punto abre ese registro en la bitácora
cv.addEventListener("pointerdown", (e) => { toque = ptrs.size ? null : { x: e.clientX, y: e.clientY }; });
cv.addEventListener("pointerup", (e) => {
  if (!toque || Math.hypot(e.clientX - toque.x, e.clientY - toque.y) > 10) return;
  toque = null; const c = cv.getBoundingClientRect(), x = e.clientX - c.left, y = e.clientY - c.top;
  const t = TOCABLES.findLast((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h);
  if (!t) { armado = null; return; }
  if (armado === t.id) { armado = null; abrirRegistro(t.id); } // segundo toque: bitácora
  else { armado = alFrente = t.id; dibujar(); } // primer toque: pasa al frente
});
function abrirRegistro(id) {
  const r = D.registros.find((x) => x.id === id); if (r) verSub(r.kind === "ruta" ? "rutas" : "puntos");
  vista("bitacora");
  const li = $("lista").querySelector(`[data-id="${id}"]`); if (!li) return;
  $("v-bitacora").scrollTop = li.offsetTop - 60;
  li.style.outline = "3px solid #fe9c1b"; setTimeout(() => { li.style.outline = ""; }, 2500);
}
cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, e); d0 = 0; });
cv.addEventListener("pointermove", (e) => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  if (ptrs.size === 1) { siguiendo = false; const z = M.z; M.lng = ilng(mx(M.lng, z) - (e.clientX - p.clientX), z); M.lat = ilat(my(M.lat, z) - (e.clientY - p.clientY), z); dibujar(); clearTimeout(tCfg); tCfg = setTimeout(() => { Object.assign(cfg, M); guardarCfg(); }, 400); }
  ptrs.set(e.pointerId, e);
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (!d0) d0 = d; else if (Math.abs(d - d0) > 50) { zoom(d > d0 ? 1 : -1); d0 = d; } }
});
["pointerup", "pointercancel"].forEach((t) => cv.addEventListener(t, (e) => ptrs.delete(e.pointerId)));
cv.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });
function zoom(d) { M.z = Math.max(3, Math.min(17, M.z + d)); cfg.z = M.z; guardarCfg(); dibujar(); }
function botonFotos() { const si = cfg.fotos !== false, b = $("btnFotos"); b.classList.toggle("apagado", !si); b.setAttribute("aria-pressed", si); }
$("btnFotos").onclick = () => { cfg.fotos = cfg.fotos === false; guardarCfg(); botonFotos(); dibujar(); };
$("btnOcultarRuta").onclick = () => { rutaVista = null; cfg.guia = null; fuera = false; apagarAlarma(); guardarCfg(); listarExplorar(); render(); vigilarRuta(); };
function verRutaGrabada(r) { // muestra solo esa ruta y encuadra el mapa en ella
  rutaVista = r.id; siguiendo = false; vista("mapa");
  const la = r.track.map((p) => p[0]), ln = r.track.map((p) => p[1]), n = Math.max(...la), s = Math.min(...la), e = Math.max(...ln), o = Math.min(...ln);
  let z = 17; while (z > 3 && (mx(e, z) - mx(o, z) > W - 100 || my(s, z) - my(n, z) > H - 220)) z--;
  M = { lat: (n + s) / 2, lng: (e + o) / 2, z }; dibujar();
}
$("zMas").onclick = () => zoom(1); $("zMenos").onclick = () => zoom(-1);
$("btnCentrar").onclick = () => {
  const ir = () => { siguiendo = true; M.lat = pos.lat; M.lng = pos.lng; M.z = Math.max(M.z, 15); cfg.z = M.z; guardarCfg(); dibujar(); };
  if (pos) return ir();
  if (!("geolocation" in navigator)) return modal("Sin GPS", "Este dispositivo no permite obtener la ubicación.", "cola");
  navigator.geolocation.getCurrentPosition((p) => { pos = { lat: p.coords.latitude, lng: p.coords.longitude, alt: p.coords.altitude, acc: p.coords.accuracy }; ir(); iniciarGPS(); },
    (e) => modal("No pude ubicarte", e.code === 1 ? "El permiso de ubicación está bloqueado. Actívalo en los ajustes del sitio (el candado junto a la dirección) y vuelve a intentar." : !isSecureContext ? "La ubicación solo funciona con HTTPS." : "Aún no hay señal GPS. Sal a cielo abierto y espera unos segundos.", "cola"),
    { enableHighAccuracy: true, timeout: 15000 });
};
const irA = (lat, lng, z) => { siguiendo = false; M.lat = lat; M.lng = lng; if (z) M.z = Math.max(M.z, z); vista("mapa"); };

/*  GPS, grabación y alerta de salida de ruta  */
let pos = null, wid = null, grabando = null, heading = null, fuera = false;
function iniciarGPS() {
  if (!("geolocation" in navigator)) { $("gpsInfo").textContent = "Este dispositivo no tiene GPS"; return; }
  if (wid != null) return;
  wid = navigator.geolocation.watchPosition((p) => {
    const primero = !pos; pos = { lat: p.coords.latitude, lng: p.coords.longitude, alt: p.coords.altitude, acc: p.coords.accuracy };
    if (siguiendo || primero) { M.lat = pos.lat; M.lng = pos.lng; }
    $("gpsInfo").textContent = `GPS ±${Math.round(pos.acc)} m · ` + (pos.acc <= 15 ? "buena señal" : pos.acc <= 50 ? "regular" : "baja: sal a cielo abierto");
    if (grabando) pasoRuta(); vigilarRuta(); infoBrujula(); dibujar();
  }, () => { wid = null; $("gpsInfo").textContent = "Sin GPS: revisa el permiso de ubicación"; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function pasoRuta() {
  if (pos.acc > 40) return; // no registra lecturas imprecisas
  const t = grabando.track, u = t[t.length - 1]; if (u && dist(u, [pos.lat, pos.lng]) < 8) return;
  t.push([pos.lat, pos.lng, pos.alt, Date.now()]); if (t.length % 5 === 1) guardar();
}
function rutaGuia() { // la ruta que se está siguiendo: guardada o grabada por ti
  const g = D.rutas.find((r) => r.id === cfg.guia); if (g) return g;
  const r = D.registros.find((x) => x.kind === "ruta" && !x.enCurso && x.id === cfg.guia);
  return r && { nombre: r.nombre, coords: r.track };
}
function seguir(r) { // activa o quita una ruta como guía
  cfg.guia = cfg.guia === r.id ? null : r.id; rutaVista = null; guardarCfg(); fuera = false; listarExplorar(); render(); vigilarRuta();
}
let alarma = null; // vibra sin parar mientras estés fuera de la ruta
function apagarAlarma() { if (!alarma) return; clearInterval(alarma); alarma = null; vibrar(0); }
function encenderAlarma() {
  if (alarma) return;
  const pulso = () => { if (!fuera || !rutaGuia()) return apagarAlarma(); vibrar([700, 200, 700]); };
  pulso(); alarma = setInterval(pulso, 1800);
}
function vigilarRuta() {
  const g = rutaGuia(), e = $("rutaEstado");
  if (!g) { e.textContent = ""; fuera = false; apagarAlarma(); return; }
  if (!pos) { e.textContent = "Esperando GPS…"; return; }
  const p = [pos.lat, pos.lng], d = distRuta(p, g.coords); let i = 0, m = 1e9;
  g.coords.forEach((c, k) => { const x = dist(p, c); if (x < m) { m = x; i = k; } });
  e.textContent = `${g.nombre}: a ${fmtD(d)} del sendero · quedan ${fmtD(stats(g.coords.slice(i)).d)}`;
  if (d > FUERA && !fuera && pos.acc <= FUERA) { fuera = true; encenderAlarma(); modal("Te saliste de la ruta", `Estás a ${fmtD(d)} del sendero. El teléfono vibrará hasta que regreses a la línea naranja.`, "cola"); }
  else if (d < FUERA * 0.6 && fuera) { fuera = false; apagarAlarma(); vibrar(60); modal("De vuelta en la ruta", "Ya estás sobre el sendero."); }
  else if (!fuera) apagarAlarma();
}
$("btnRuta").onclick = () => {
  const b = $("btnRuta"), t = b.querySelector("span");
  if (!grabando) {
    if (!pos) return modal("Sin posición", "Espera a que el GPS te encuentre para empezar la ruta.", "cola");
    grabando = { id: Date.now(), kind: "ruta", nombre: "Ruta " + fecha(new Date().toISOString()), fecha: new Date().toISOString(), track: [], estado: "guardado", enCurso: true };
    D.registros.push(grabando); pasoRuta(); t.textContent = "Detener"; b.classList.add("grabando"); pantalla(true);
  } else {
    const r = grabando; grabando = null; r.enCurso = false; t.textContent = "Grabar ruta"; b.classList.remove("grabando"); pantalla(false);
    if (r.track.length < 2) { D.registros = D.registros.filter((x) => x !== r); guardar(); render(); return modal("Ruta muy corta", "No se guardó porque casi no te moviste.", "cola"); }
    r.fin = new Date().toISOString(); guardar(); verSub("rutas"); const s = stats(r.track); modal("Ruta guardada", `${fmtD(s.d)} en ${fmtMin(minutosRuta(r))}, ${Math.round(s.g)} m de ascenso. Tócala en Bitácora para verla en el mapa.`);
  }
  vibrar();
};

/*  Puntos con foto + GPS (foto en base64 dentro del JSON)  */
let fotoURL = null, ptoPos = null, stream = null, facing = "environment", editando = null;
function prepararHoja(r) { // r = punto a editar; null = punto nuevo
  editando = r; $("form").reset(); $("errForm").hidden = true;
  const ruta = r?.kind === "ruta"; $("soloPunto").hidden = ruta; $("soloRuta").hidden = $("nombreAuto").hidden = !ruta;
  $("nombre").placeholder = ruta ? "Ej. Vuelta al arroyo" : "Ej. Ojo de agua bajo la cresta";
  $("form").querySelector("h2").textContent = ruta ? "Editar ruta" : r ? "Editar punto" : "Nuevo punto";
  $("form").querySelector("[type=submit]").textContent = r ? "Guardar cambios" : "Guardar punto";
  fotoURL = r?.foto || null; $("fotoPrev").hidden = !fotoURL; if (fotoURL) $("fotoPrev").src = fotoURL;
  $("btnFoto").lastChild.textContent = fotoURL ? "Otra foto" : "Tomar foto";
}
function editarRuta(r) {
  prepararHoja(r); $("nombre").value = r.nombre === nombreAuto(r) ? "" : r.nombre; $("nota").value = r.nota || "";
  $("nombreAuto").textContent = `Registro automático: ${nombreAuto(r)}`;
  $("infoMetros").textContent = fmtD(metrosRuta(r)); $("infoTiempo").textContent = fmtMin(minutosRuta(r));
  $("coordTxt").textContent = ""; $("hoja").hidden = false;
}
function editarPunto(r) {
  prepararHoja(r); $("tipo").value = r.tipo; $("nombre").value = r.nombre; $("nota").value = r.nota || "";
  $("coordTxt").textContent = `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)} (la ubicación no cambia)`; $("hoja").hidden = false;
}
$("btnPunto").onclick = () => {
  ptoPos = pos || { lat: M.lat, lng: M.lng, alt: null, acc: null, aprox: true };
  prepararHoja(null); coordTxt(); $("hoja").hidden = false;
};
const coordTxt = () => { $("coordTxt").textContent = `${ptoPos.lat.toFixed(5)}, ${ptoPos.lng.toFixed(5)}` + (ptoPos.aprox ? " (centro del mapa: aún no hay GPS)" : (ptoPos.alt != null ? ` · ${Math.round(ptoPos.alt)} m` : "") + ` · precisión ±${Math.round(ptoPos.acc)} m` + (ptoPos.acc > 50 ? ". Es baja: espera unos segundos a cielo abierto." : "")); };
$("btnCancelarPunto").onclick = () => { $("hoja").hidden = true; };
function aplicarFoto(url) { fotoURL = url; $("fotoPrev").src = url; $("fotoPrev").hidden = false; $("btnFoto").lastChild.textContent = "Otra foto"; if (pos && !editando) { ptoPos = pos; coordTxt(); } }
async function reducir(file, max = 960, q = 0.7) {
  try { const bm = await createImageBitmap(file), e = Math.min(1, max / Math.max(bm.width, bm.height)), c = el("canvas"); c.width = bm.width * e; c.height = bm.height * e; c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", q); }
  catch { return new Promise((ok) => { const l = new FileReader(); l.onload = (e) => ok(e.target.result); l.readAsDataURL(file); }); }
}
$("inputFoto").onchange = async (e) => { const f = e.target.files[0]; if (f) aplicarFoto(await reducir(f)); e.target.value = ""; };
async function abrirCamara() {
  if (!navigator.mediaDevices?.getUserMedia) return $("inputFoto").click();
  $("camara").hidden = false; try { await iniciarStream(); } catch { cerrarCamara(); $("inputFoto").click(); }
}
async function iniciarStream() { detener(); stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 } }, audio: false }); $("video").srcObject = stream; await $("video").play().catch(() => {}); }
function detener() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }
function cerrarCamara() { detener(); $("camara").hidden = true; }
$("btnFoto").onclick = abrirCamara; $("btnCerrarCam").onclick = cerrarCamara;
$("btnGirar").onclick = async () => { facing = facing === "environment" ? "user" : "environment"; try { await iniciarStream(); } catch {} };
$("btnDisparo").onclick = () => {
  const v = $("video"); if (!v.videoWidth) return;
  const e = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight)), c = el("canvas"); c.width = v.videoWidth * e; c.height = v.videoHeight * e; c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
  const f = $("flash"); f.classList.remove("on"); void f.offsetWidth; f.classList.add("on");
  aplicarFoto(c.toDataURL("image/jpeg", 0.7)); cerrarCamara(); vibrar(30);
};
document.addEventListener("visibilitychange", () => { if (document.hidden && !$("camara").hidden) cerrarCamara(); if (!document.hidden && grabando) pantalla(true); });
$("form").addEventListener("submit", (e) => {
  e.preventDefault(); const nombre = $("nombre").value.trim();
  if (!nombre && editando?.kind !== "ruta") { $("errForm").textContent = "Falta el nombre del punto."; $("errForm").hidden = false; return; }
  if (editando) {
    const antes = editando, cambiado = { ...antes, nombre, nota: $("nota").value.trim(), foto: fotoURL, estado: "guardado" };
    if (antes.kind === "ruta") { cambiado.nombre = nombre || nombreAuto(antes); delete cambiado.distancia; delete cambiado.minutos; }
    else cambiado.tipo = $("tipo").value;
    if (!poner(cambiado)) { D.registros[D.registros.indexOf(cambiado)] = antes; return; }
    $("hoja").hidden = true; editando = null; render(); return modal("Cambios guardados", "El registro se actualizó en tu teléfono.");
  }
  if (!poner({ id: Date.now(), kind: "punto", nombre, tipo: $("tipo").value, nota: $("nota").value.trim(), lat: ptoPos.lat, lng: ptoPos.lng, alt: ptoPos.alt, acc: ptoPos.acc, foto: fotoURL, fecha: new Date().toISOString(), estado: "guardado" })) { D.registros.pop(); return; }
  $("hoja").hidden = true; render(); vibrar([30, 40, 30]); modal("Punto guardado", "Quedó en tu teléfono con su ubicación GPS. Se sincroniza cuando tengas señal.");
});

/*  Bitácora  */
const nombreAuto = (r) => "Ruta " + fecha(r.fecha);
const metrosRuta = (r) => Math.round(stats(r.track).d);
function minutosRuta(r) { // lo que duró la grabación
  const ms = (r.fin ? Date.parse(r.fin) : r.track.at(-1)?.[3]) - Date.parse(r.fecha);
  return ms >= 0 ? Math.max(1, Math.round(ms / 60000)) : null;
}
const fmtMin = (m) => m == null ? "--" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
function verSub(s) { cfg.sub = s; guardarCfg(); render(); }
document.querySelectorAll(".sub button").forEach((b) => b.onclick = () => verSub(b.dataset.s));
function render() {
  const rs = [...D.registros].sort((a, b) => b.fecha.localeCompare(a.fecha)), ul = $("lista"); ul.replaceChildren();
  const sub = cfg.sub === "rutas" ? "rutas" : "puntos", visibles = rs.filter((r) => (r.kind === "ruta") === (sub === "rutas")), nr = rs.filter((r) => r.kind === "ruta").length;
  $("contador").textContent = rs.length; $("nRutas").textContent = nr; $("nPuntos").textContent = rs.length - nr;
  document.querySelectorAll(".sub button").forEach((b) => { b.classList.toggle("on", b.dataset.s === sub); b.setAttribute("aria-pressed", b.dataset.s === sub); });
  $("listaVacia").hidden = visibles.length > 0; $("listaVacia").textContent = sub === "rutas" ? "Aún no grabas rutas. Toca «Grabar ruta» en el mapa." : "Aún no hay puntos. Toca «Marcar punto» en el mapa.";
  mostrarUso();
  for (const r of visibles) {
    const li = el("li", "reg"), ru = r.kind === "ruta", s = ru ? stats(r.track) : null;
    li.dataset.id = r.id;
    if (r.foto) { const im = el("img"); im.src = r.foto; im.alt = ""; li.append(im); }
    const est = r.enCurso ? ["local", "Grabando…"] : r.estado === "sincronizado" ? ["ok", "Sincronizado"] : r.estado === "en-cola" ? ["cola", "En cola: se enviará con señal"] : ["local", "Solo en este teléfono"];
    li.append(el("div", "reg-txt", `<h3>${ic(ru ? "route" : TIPO[r.tipo] || "map-pin")}${esc(r.nombre)}</h3><p>${ru ? `${fmtD(metrosRuta(r))} · ${fmtMin(minutosRuta(r))} · ascenso ${Math.round(s.g)} m` : esc(r.tipo)} · ${fecha(r.fecha)}</p>${ru && r.nombre !== nombreAuto(r) ? `<p>${esc(nombreAuto(r))}</p>` : ""}${r.nota ? `<p>${esc(r.nota)}</p>` : ""}<span class="est ${est[0]}">${est[1]}</span>`));
    const ac = el("div", "reg-acc"), v = el("button", "ib", ic("map-pin")), d = el("button", "ib", ic("trash-2"));
    v.setAttribute("aria-label", "Ver en mapa"); d.setAttribute("aria-label", "Eliminar");
    v.onclick = () => { if (ru) verRutaGrabada(r); else irA(r.lat, r.lng, 15); };
    d.onclick = async () => { if (r.enCurso || !await confirmar("¿Eliminar registro?", "Se borrará de este teléfono. Lo ya sincronizado no se cancela.", "Eliminar")) return; D.registros = D.registros.filter((x) => x !== r); const suyas = D.rutas.filter((x) => x.punto === r.id); D.rutas = D.rutas.filter((x) => !suyas.includes(x)); suyas.forEach((x) => { if (x.mapa) MapaOffline.eliminar(x.mapa); if (cfg.guia === x.id) cfg.guia = null; }); listarExplorar(); if (r.mapa) MapaOffline.eliminar(r.mapa); if (cfg.guia === r.id) { cfg.guia = null; guardarCfg(); vigilarRuta(); } guardar(); render(); };
    ac.append(v);
    if (!ru) {
      const c = el("button", "chip chip-p llegar", ic("navigation") + "Cómo llegar"); c.type = "button"; c.onclick = () => irAlPunto(r); li.querySelector(".reg-txt").append(c);
      const g = rutaDePunto(r.id), dl = botonDescarga(g || { id: "pt" + r.id }, () => descargarPunto(r)); dl.classList.add("reg-dl"); li.append(dl);
    }
    if (ru && !r.enCurso) {
      const s = el("button", "ib" + (cfg.guia === r.id ? " on" : ""), ic("navigation")); s.setAttribute("aria-label", "Seguir esta ruta");
      s.onclick = () => { seguir(r); if (cfg.guia === r.id) irA(r.track[0][0], r.track[0][1], 16); };
      ac.append(s); const dl = botonDescarga(r); dl.classList.add("reg-dl"); li.append(dl);
    }
    if (!r.enCurso) { const ed = el("button", "ib", ic("pencil")); ed.setAttribute("aria-label", "Editar"); ed.onclick = () => ru ? editarRuta(r) : editarPunto(r); ac.append(ed); }
    ac.append(d); li.append(ac); ul.append(li);
  }
  const sel = $("destino"), v0 = sel.value; sel.length = 1;
  rs.forEach((r) => { const p = r.kind === "ruta" ? r.track[0] : [r.lat, r.lng]; if (p) sel.add(new Option((r.kind === "ruta" ? "Inicio de " : "") + r.nombre, r.id)); });
  sel.value = v0; if (sel.value !== v0) sel.value = "";
  banner(); infoBrujula(); dibujar();
}
$("btnExportar").onclick = () => bajarArchivo("mi-bitacora.json", JSON.stringify(D, null, 2), "application/json");
function gpx() {
  const x = ['<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="cairn" xmlns="http://www.topografix.com/GPX/1/1">'], e = (v) => v != null ? `<ele>${v}</ele>` : "";
  D.registros.filter((r) => r.kind === "punto").forEach((r) => x.push(`<wpt lat="${r.lat}" lon="${r.lng}">${e(r.alt)}<name>${esc(r.nombre)}</name><desc>${esc(r.nota)}</desc><type>${esc(r.tipo)}</type></wpt>`));
  D.registros.filter((r) => r.kind === "ruta").forEach((r) => x.push(`<trk><name>${esc(r.nombre)}</name><trkseg>${r.track.map((p) => `<trkpt lat="${p[0]}" lon="${p[1]}">${e(p[2])}</trkpt>`).join("")}</trkseg></trk>`));
  return x.join("") + "</gpx>";
}
$("btnGpx").onclick = () => bajarArchivo("mis-rutas.gpx", gpx(), "application/gpx+xml");

/*  Descarga de rutas para usarlas sin conexión  */
const bajando = new Map(); // id de ruta -> porcentaje
function botonDescarga(r, accion) {
  const lista = !!r.mapa, pct = bajando.get(r.id), b = el("button", "ib dl" + (lista ? " ok" : ""), `<span>${pct == null ? ic("arrow-down") : pct + "%"}</span>`);
  b.type = "button"; b.dataset.dl = r.id;
  b.setAttribute("aria-label", pct != null ? "Descargando" : lista ? "Descargada: disponible sin conexión" : "Sin descargar: tocar para descargar");
  b.onclick = accion || (() => alternarDescarga(r));
  return b;
}
const repintar = () => { listarExplorar(); render(); };
async function alternarDescarga(r) {
  if (bajando.has(r.id)) return;
  if (r.mapa) {
    if (!await confirmar("¿Quitar descarga?", "La ruta se conserva, pero su mapa ya no estará disponible sin conexión.", "Quitar")) return;
    await MapaOffline.eliminar(r.mapa); delete r.mapa; guardar(); return repintar();
  }
  if (!navigator.onLine) return modal("Sin conexión", "Para descargar esta ruta necesitas internet.", "cola");
  const coords = r.track || r.coords, id = Date.now(); bajando.set(r.id, 0); repintar();
  try {
    await MapaOffline.descargarRuta(id, coords, (n, t) => { bajando.set(r.id, Math.floor(n / t * 100)); document.querySelectorAll(`[data-dl="${r.id}"] span`).forEach((s) => s.textContent = bajando.get(r.id) + "%"); });
    if (D.rutas.includes(r) || D.registros.some((x) => x.id === r.id)) { // si se editó mientras bajaba, usa la versión actual
      (D.registros.find((x) => x.id === r.id) || r).mapa = id; guardar();
    } else await MapaOffline.eliminar(id);
  } catch (e) { console.error(e); modal("No se pudo descargar", "Revisa tu conexión e inténtalo de nuevo.", "cola"); }
  finally { bajando.delete(r.id); repintar(); }
}
async function revisarDescargas() { // quita la marca si el teléfono borró el mapa guardado
  const hay = await caches.keys(); let cambio = false;
  [...D.rutas, ...D.registros].forEach((r) => { if (r.mapa && !hay.includes("cairn-zona-" + r.mapa)) { delete r.mapa; cambio = true; } });
  if (cambio) { guardar(); repintar(); }
}
function filaR(titulo, meta, botones) { const li = el("li", "fila-r"); li.append(el("div", "", `<h3>${esc(titulo)}</h3><p>${esc(meta)}</p>`)); botones.forEach((x) => { if (x instanceof Element) return li.append(x); const [i, lbl, fn, on] = x, b = el("button", "ib" + (on ? " on" : ""), ic(i)); b.setAttribute("aria-label", lbl); b.onclick = fn; li.append(b); }); return li; }
function listarExplorar() {
  const r = $("resultados"); r.replaceChildren();
  PREV.forEach((p) => r.append(filaR(p.nombre, `${fmtD(p.dist)} · ${p.fuente}`, [["map-pin", "Ver en mapa", () => irA(p.coords[0][0], p.coords[0][1], 14)], botonDescarga(D.rutas.find((x) => x.id === p.id) || p, () => {
    let g = D.rutas.find((x) => x.id === p.id);
    if (!g) { g = { ...p, fecha: new Date().toISOString() }; D.rutas.push(g); if (!guardar()) return D.rutas.pop(); listarExplorar(); }
    alternarDescarga(g);
  })])));
  $("btnQuitar").hidden = !PREV.length && !$("busqInfo").textContent;
  const m = $("misRutas"); m.replaceChildren();
  if (!D.rutas.length) m.append(el("li", "ayuda", "Aún no guardas rutas. Busca senderos o importa un GPX."));
  D.rutas.forEach((p) => m.append(filaR(p.nombre, `${fmtD(stats(p.coords).d)} · ${p.fuente}`, [botonDescarga(p), ["navigation", "Seguir esta ruta", () => seguir(p), cfg.guia === p.id], ["trash-2", "Eliminar", () => { D.rutas = D.rutas.filter((x) => x !== p); if (p.mapa) MapaOffline.eliminar(p.mapa); if (cfg.guia === p.id) cfg.guia = null; guardar(); guardarCfg(); listarExplorar(); render(); vigilarRuta(); }]])));
  const z = $("misZonas"); z.replaceChildren();
  if (!D.zonas.length) z.append(el("li", "ayuda", "Aún no descargas mapas. Muévete a tu zona y toca «Descargar mapa»."));
  D.zonas.forEach((a) => z.append(filaR(a.nombre, `${fecha(a.fecha)} · ${a.mb} MB`, [["map-pin", "Ir a la zona", () => irA(a.lat, a.lng, 14)], ["trash-2", "Eliminar mapa", async () => { if (!await confirmar("¿Eliminar este mapa?", "Se liberará el espacio, pero ya no podrás verlo sin señal.", "Eliminar")) return; await MapaOffline.eliminar(a.id); D.zonas = D.zonas.filter((q) => q !== a); guardar(); listarExplorar(); dibujar(); }]])));
}
$("btnQuitar").onclick = () => { PREV = []; $("busqInfo").textContent = ""; listarExplorar(); dibujar(); };
$("btnBuscar").onclick = async () => {
  if (!navigator.onLine) return modal("Sin conexión", "Buscar senderos requiere internet. Hazlo antes de salir al cerro.", "cola");
  const d = 0.06, b = [M.lat - d, M.lng - d, M.lat + d, M.lng + d].map((v) => v.toFixed(4)).join(","), info = $("busqInfo"), btn = $("btnBuscar");
  info.textContent = "Buscando senderos…"; btn.disabled = true; $("btnQuitar").hidden = true;
  const q = `[out:json][timeout:25];(relation["route"="hiking"](${b});way["highway"="path"]["name"](${b}););out geom 60;`, ctrl = new AbortController(), to = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(OVERPASS, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status); const j = await res.json();
    PREV = j.elements.map((e) => {
      const c = e.type === "way" ? (e.geometry || []).map((p) => [p.lat, p.lon]) : (e.members || []).filter((m) => m.geometry).flatMap((m) => m.geometry.map((p) => [p.lat, p.lon]));
      return { id: "osm" + e.type[0] + e.id, nombre: e.tags?.name || e.tags?.ref || "Sendero sin nombre", coords: c, fuente: "OpenStreetMap", dist: stats(c).d };
    }).filter((r) => r.coords.length > 1).sort((a, b) => b.dist - a.dist).slice(0, 30);
    info.textContent = PREV.length ? `${PREV.length} senderos encontrados (en durazno sobre el mapa). Guarda los que quieras usar sin conexión.` : "No hay senderos registrados en OpenStreetMap para esta zona. Prueba mover el mapa o importa un GPX.";
  } catch { info.textContent = "No se pudo consultar el servicio. Intenta de nuevo con mejor conexión."; }
  finally { clearTimeout(to); btn.disabled = false; listarExplorar(); dibujar(); }
};
$("inputGpx").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const doc = new DOMParser().parseFromString(await f.text(), "text/xml"), c = [...doc.querySelectorAll("trkpt,rtept")].map((p) => [+p.getAttribute("lat"), +p.getAttribute("lon"), p.querySelector("ele") ? +p.querySelector("ele").textContent : null]);
  if (c.length < 2) return modal("GPX no válido", "No encontré un recorrido dentro del archivo.", "cola");
  D.rutas.push({ id: "gpx" + Date.now(), nombre: doc.querySelector("trk > name, rte > name, metadata > name")?.textContent || f.name.replace(/\.gpx$/i, ""), coords: c, fuente: "GPX", fecha: new Date().toISOString() });
  if (guardar()) { listarExplorar(); irA(c[0][0], c[0][1], 14); modal("Ruta importada", "Ya está en «Mis rutas». Toca la flecha para usarla como guía."); }
};
$("btnZona").onclick = async () => {
  if (!navigator.onLine) return modal("Sin conexión", "Para descargar el mapa necesitas internet. Hazlo antes de salir.", "cola");
  const lat = M.lat, lng = M.lng, id = Date.now(), btn = $("btnZona");
  if (!await confirmar("¿Descargar esta zona?", `Se guardarán unos 17 km alrededor del centro del mapa (${MapaOffline.total(lat, lng)} mosaicos).`, "Descargar", "ok")) return;
  const info = $("zonaInfo"); info.hidden = false; info.textContent = "Preparando descarga…"; btn.disabled = true; vista("mapa");
  try {
    const r = await MapaOffline.descargar(id, lat, lng, (n, t) => info.textContent = `Descargando mapa… ${n} de ${t}`);
    D.zonas.push({ id, nombre: `Zona ${lat.toFixed(2)}, ${lng.toFixed(2)}`, lat, lng, ...r, fecha: new Date().toISOString() }); guardar(); listarExplorar();
    modal("Mapa listo", `La zona quedó guardada (${r.mb} MB) y funciona en modo avión.`);
  } catch (e) { console.error(e); modal("Descarga incompleta", "No se pudo guardar la zona. Revisa tu conexión e inténtalo de nuevo.", "cola"); }
  finally { info.hidden = true; btn.disabled = false; dibujar(); }
};

/*  Ir a una dirección: busca (Nominatim) y traza el camino a pie por calles y senderos (OSRM)  */
const BUSCADOR = "https://nominatim.openstreetmap.org/search", RUTEADOR = "https://routing.openstreetmap.de/routed-foot/route/v1/foot/";
const consultas = new Map(); let ultimaConsulta = 0;
async function consultar(url) { // respeta el límite de 1 petición por segundo y no repite búsquedas
  if (consultas.has(url)) return consultas.get(url);
  const espera = Math.max(0, ultimaConsulta + 1100 - Date.now()); ultimaConsulta = Date.now() + espera;
  await new Promise((ok) => setTimeout(ok, espera));
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => null); if (!j || (!r.ok && !j.code)) throw new Error(r.status);
  if (r.ok) consultas.set(url, j);
  return j;
}
let busqueda = 0; // permite ignorar respuestas de una búsqueda ya borrada
function limpiarBusqueda() {
  busqueda++; $("lugares").replaceChildren(); $("dirInfo").textContent = ""; $("busqInfo").textContent = "";
  PREV = []; listarExplorar(); dibujar();
}
$("direccion").oninput = () => { const vacio = !$("direccion").value; $("btnLimpiar").hidden = vacio; if (vacio) limpiarBusqueda(); };
$("btnLimpiar").onclick = () => { $("direccion").value = ""; $("btnLimpiar").hidden = true; limpiarBusqueda(); $("direccion").focus(); };
$("formDir").onsubmit = async (e) => {
  e.preventDefault(); const q = $("direccion").value.trim(), info = $("dirInfo"), ul = $("lugares"); if (!q) return;
  if (!navigator.onLine) return modal("Sin conexión", "Buscar direcciones requiere internet. Las rutas que ya guardaste están en «Mis rutas».", "cola");
  const turno = ++busqueda; ul.replaceChildren(); info.textContent = "Buscando dirección…"; $("btnDir").disabled = true;
  try {
    const caja = [M.lng - .3, M.lat + .3, M.lng + .3, M.lat - .3].map((v) => v.toFixed(2)).join(",");
    const j = await consultar(`${BUSCADOR}?format=jsonv2&limit=5&accept-language=es&viewbox=${caja}&q=${encodeURIComponent(q)}`);
    if (turno !== busqueda) return;
    info.textContent = j.length ? "Elige el lugar y toca la flecha para seguirlo." : "No encontré esa dirección. Prueba con calle, colonia y municipio, o sin el número.";
    j.forEach((l) => { const [n, ...resto] = l.display_name.split(", "), nombre = /^\d+\w?$/.test(n) ? `${resto.shift()} ${n}` : n; ul.append(filaR(nombre, resto.join(", "), [["navigation", "Seguir", () => trazarRuta(nombre, +l.lat, +l.lon)]])); });
  } catch { if (turno === busqueda) info.textContent = "No se pudo consultar el buscador. Intenta de nuevo."; }
  finally { $("btnDir").disabled = false; }
};
const rutaDePunto = (id) => D.rutas.findLast((x) => x.punto === id); // hay un solo camino guardado por punto
function activarCamino(g) { // sigue un camino ya guardado, sin volver a calcular ni descargar
  cfg.guia = g.id; rutaVista = null; fuera = false; siguiendo = true; M.lat = pos.lat; M.lng = pos.lng; M.z = 16; Object.assign(cfg, M); guardarCfg();
  listarExplorar(); render(); vista("mapa"); vigilarRuta();
}
async function calcularCamino(lat, lng) { // null = no hay camino a pie; error = el servicio no respondió
  const j = await consultar(`${RUTEADOR}${pos.lng},${pos.lat};${lng},${lat}?overview=full&geometries=geojson`);
  if (j.code !== "Ok") return null;
  const r = j.routes[0];
  return { coords: r.geometry.coordinates.map(([x, y]) => [y, x]), distancia: r.distance, duracion: r.duration, lejos: j.waypoints[1].distance };
}
function guardarCamino(nombre, coords, punto) {
  const ruta = { id: "ir" + Date.now(), nombre: "Hacia " + nombre, coords, fuente: "Ruta a pie", fecha: new Date().toISOString(), punto };
  const viejas = punto == null ? [] : D.rutas.filter((x) => x.punto === punto), antes = D.rutas;
  D.rutas = [...D.rutas.filter((x) => !viejas.includes(x)), ruta];
  if (!guardar()) { D.rutas = antes; return null; }
  viejas.forEach((v) => { if (v.mapa) MapaOffline.eliminar(v.mapa); });
  return ruta;
}
function irAlPunto(p) { // camino a un punto de referencia
  if (!pos) return modal("Sin posición", "Necesito tu ubicación GPS para saber desde dónde trazar el camino.", "cola");
  const g = rutaDePunto(p.id);
  if (g && distRuta([pos.lat, pos.lng], g.coords) <= FUERA * 2) return activarCamino(g);
  if (navigator.onLine) return trazarRuta(p.nombre, p.lat, p.lng, p.id);
  $("destino").value = p.id; vista("brujula"); infoBrujula();
  modal("Sin conexión", (g ? "Estás lejos del camino que guardaste y " : "") + "no puedo calcular uno nuevo sin internet. En Rumbo verás la distancia y dirección en línea recta; avanza solo por caminos seguros.", "cola");
}
async function descargarPunto(p) { // icono de descarga de la tarjeta
  const clave = "pt" + p.id; if (bajando.has(clave)) return;
  let g = rutaDePunto(p.id);
  if (!g) {
    if (!navigator.onLine) return modal("Sin conexión", "Para descargar el camino necesitas internet.", "cola");
    if (!pos) return modal("Sin posición", "Necesito tu ubicación GPS para saber desde dónde empieza el camino.", "cola");
    bajando.set(clave, 0); render();
    try {
      const c = await calcularCamino(p.lat, p.lng);
      if (!c) modal("Sin camino", "No encontré un camino a pie registrado hasta ese punto.", "cola");
      else if (c.distancia > 30000) modal("Demasiado lejos", "El punto está a más de 30 km a pie.", "cola");
      else g = guardarCamino(p.nombre, c.coords, p.id);
    } catch { modal("No se pudo calcular", "El servicio de rutas no respondió. Intenta de nuevo.", "cola"); }
    finally { bajando.delete(clave); repintar(); }
    if (!g) return;
  }
  alternarDescarga(g);
}
let trazando = false;
async function trazarRuta(nombre, lat, lng, punto) {
  if (trazando) return;
  if (!pos) return modal("Sin posición", "Necesito tu ubicación GPS para saber desde dónde trazar el camino.", "cola");
  const info = $("dirInfo"), barra = $("zonaInfo"); trazando = true; info.textContent = barra.textContent = "Calculando el camino…"; barra.hidden = false;
  try {
    const c = await calcularCamino(lat, lng); barra.hidden = true;
    if (!c) return modal("Sin camino", "No encontré un camino a pie registrado entre tu posición y ese lugar.", "cola");
    if (c.distancia > 30000) return modal("Demasiado lejos", `Son ${fmtD(c.distancia)} a pie. Elige un destino a menos de 30 km.`, "cola");
    const aviso = (c.lejos > 100 ? ` El camino termina a ${fmtD(c.lejos)} del destino.` : "") + (punto != null && rutaDePunto(punto)?.mapa ? " Reemplazará tu camino descargado; tendrás que descargar este." : "");
    if (!await confirmar("Camino listo", `${fmtD(c.distancia)}, unos ${Math.round(c.duracion / 60)} min a pie.${aviso}`, "Seguir", "ok")) return;
    const g = guardarCamino(nombre, c.coords, punto); if (!g) return;
    $("direccion").blur(); activarCamino(g);
  } catch { modal("No se pudo calcular", "El servicio de rutas no respondió. Intenta de nuevo.", "cola"); }
  finally { trazando = false; info.textContent = ""; barra.hidden = true; }
}
function unirCaminos() { // limpia caminos repetidos de versiones anteriores: queda uno por punto (el descargado, si lo hay)
  const elegidos = new Map();
  D.rutas.forEach((r) => { if (r.punto != null && (r.mapa || !elegidos.get(r.punto)?.mapa)) elegidos.set(r.punto, r); });
  const sobran = D.rutas.filter((r) => r.punto != null && elegidos.get(r.punto) !== r); if (!sobran.length) return;
  sobran.forEach((r) => { if (r.mapa) MapaOffline.eliminar(r.mapa); if (cfg.guia === r.id) cfg.guia = elegidos.get(r.punto).id; });
  D.rutas = D.rutas.filter((r) => !sobran.includes(r)); guardar(); guardarCfg();
}

/*  Sincronización  */
let sincronizando = false;
async function enviar(r) { if (!API_URL) return new Promise((ok) => setTimeout(ok, 400)); const res = await fetch(API_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r) }); if (!res.ok) throw new Error(res.status); }
async function sincronizar(manual = true) {
  if (sincronizando) return; const pend = pendientes();
  if (!pend.length) { if (manual) modal("Todo al día", "No hay registros pendientes de sincronizar."); return; }
  if (!navigator.onLine) { pend.forEach((r) => r.estado = "en-cola"); guardar(); render(); registrarSync(); return manual && modal("Sin señal", "Tus registros quedaron en cola y se enviarán solos al volver la conexión.", "cola"); }
  sincronizando = true; $("btnSync").disabled = true; let n = 0;
  try { for (const r of pend) { try { await enviar(r); r.estado = "sincronizado"; r.fechaSync = new Date().toISOString(); n++; } catch { break; } } } finally { sincronizando = false; $("btnSync").disabled = false; }
  guardar(); render();
  if (n) modal("Sincronizado", n === 1 ? "Se envió 1 registro." : `Se enviaron ${n} registros.`); else if (manual) modal("No se pudo enviar", "El servidor no respondió. Tus registros siguen guardados en el teléfono.", "cola");
}
async function registrarSync() { try { const reg = await navigator.serviceWorker.ready; if ("sync" in reg) await reg.sync.register("sync-bitacora"); } catch {} }
$("btnSync").onclick = () => sincronizar(true);

/*  Brújula / giroscopio  */
const CARD = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
for (let i = 0; i < 72; i++) { const l = document.createElementNS("http://www.w3.org/2000/svg", "line"), g = i % 9 === 0 ? 10 : 5; [["x1", 100], ["x2", 100], ["y1", 8], ["y2", 8 + g], ["class", "tick"], ["transform", `rotate(${i * 5} 100 100)`]].forEach(([k, v]) => l.setAttribute(k, v)); $("ticks").append(l); }
let escuchando = false, absoluto = false, ultOri = 0, ultRumbo = 0;
function onOri(e) {
  if (e.type === "deviceorientationabsolute") absoluto = true; else if (absoluto) return;
  const h = e.webkitCompassHeading ?? (e.alpha != null ? (360 - e.alpha) % 360 : null); if (h == null) return;
  heading = heading == null ? h : (heading + ((h - heading + 540) % 360 - 180) * 0.3 + 360) % 360;
  const ahora = performance.now(); if (ahora - ultOri < 100) return; ultOri = ahora; // máximo 10 veces por segundo
  $("grados").textContent = Math.round(heading); $("cardinal").textContent = CARD[Math.round(heading / 45) % 8]; $("dial").style.transform = `rotate(${-heading}deg)`;
  if (e.beta != null) $("tilt").textContent = `${Math.round(e.beta)}° / ${Math.round(e.gamma)}°`;
  infoBrujula();
  if (cfg.vista === "mapa" && Math.abs((heading - ultRumbo + 540) % 360 - 180) > 3) { ultRumbo = heading; dibujar(); }
}
function infoBrujula() {
  if (pos) { $("alt").textContent = pos.alt != null ? Math.round(pos.alt) + " m" : "--"; $("prec").textContent = "±" + Math.round(pos.acc) + " m"; }
  const r = D.registros.find((x) => String(x.id) === $("destino").value), d = $("destInfo");
  if (!r) { $("meta").style.opacity = 0; d.textContent = "Elige un destino y la flecha naranja te indica hacia dónde caminar."; return; }
  const p = r.kind === "ruta" ? r.track[0] : [r.lat, r.lng]; if (!pos) { d.textContent = "Esperando GPS para calcular el regreso…"; return; }
  const a = [pos.lat, pos.lng], b = rumbo(a, p); d.textContent = `${fmtD(dist(a, p))} hacia ${CARD[Math.round(b / 45) % 8]}` + (heading == null ? ". Activa la brújula para ver la flecha." : "");
  $("meta").style.opacity = 1; $("meta").style.transform = `rotate(${b - (heading ?? 0)}deg)`;
}
$("destino").onchange = infoBrujula;
function botonSensor() { const b = $("btnSensor"); b.innerHTML = ic("compass") + (escuchando ? "Desactivar brújula" : "Activar brújula"); b.className = "btn " + (escuchando ? "btn-s" : "btn-p"); }
function apagarBrujula() {
  removeEventListener("deviceorientationabsolute", onOri); removeEventListener("deviceorientation", onOri);
  escuchando = absoluto = false; heading = null;
  $("grados").textContent = $("tilt").textContent = "--"; $("cardinal").textContent = ""; $("dial").style.transform = "";
  $("sensorInfo").textContent = "Brújula desactivada."; botonSensor(); infoBrujula(); dibujar();
}
$("btnSensor").onclick = async () => {
  if (escuchando) return apagarBrujula();
  if (!("DeviceOrientationEvent" in window)) { $("sensorInfo").textContent = "Este dispositivo no tiene giroscopio ni brújula."; return; }
  try { if (typeof DeviceOrientationEvent.requestPermission === "function" && await DeviceOrientationEvent.requestPermission() !== "granted") { $("sensorInfo").textContent = "Permiso denegado. Actívalo en Ajustes del navegador."; return; } }
  catch { $("sensorInfo").textContent = "No se pudo pedir el permiso del sensor."; return; }
  if (!escuchando) { addEventListener("deviceorientationabsolute", onOri); addEventListener("deviceorientation", onOri); escuchando = true; }
  $("sensorInfo").textContent = "Sensor activo. Mantén el teléfono plano para mayor precisión."; botonSensor();
};

/*  Pestañas, modales y extras móviles  */
function vista(v) {
  document.querySelectorAll(".vista").forEach((s) => s.classList.toggle("abierta", s.id === "v-" + v));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.v === v));
  cfg.vista = v; guardarCfg(); dibujar();
}
document.querySelectorAll(".tab").forEach((t) => t.onclick = () => vista(t.classList.contains("on") ? "mapa" : t.dataset.v)); // tocar la pestaña abierta la cierra
addEventListener("resize", ajustar);
// Deslizar hacia abajo desde la rayita o el título cierra la tarjeta
document.querySelectorAll(".vista").forEach((s) => s.querySelectorAll(".asa, .cab").forEach((zona) => {
  let y0 = null, dy = 0;
  zona.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; y0 = e.clientY; dy = 0; zona.setPointerCapture(e.pointerId); s.style.transition = "none"; });
  zona.addEventListener("pointermove", (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); s.style.transform = `translateY(${dy}px)`; });
  const soltar = (e) => { if (y0 == null) return; y0 = null; s.style.transition = s.style.transform = ""; if (e.type === "pointerup" && dy > 80) vista("mapa"); };
  zona.addEventListener("pointerup", soltar); zona.addEventListener("pointercancel", soltar);
}));
let resolverModal = null;
function cfgModal(t, txt, estilo, ok, cancelar) {
  $("modalIcono").className = "modal-icono " + estilo; $("modalIcono").innerHTML = ic(estilo === "cola" ? "triangle-alert" : estilo === "peligro" ? "trash-2" : "check");
  $("modalTitulo").textContent = t; $("modalTexto").textContent = txt; $("modalCerrar").textContent = ok;
  $("modalCerrar").className = "btn btn-grande " + (estilo === "peligro" ? "btn-peligro" : "btn-p"); $("modalCancelar").hidden = !cancelar; $("modal").hidden = false;
}
function modal(t, txt, estilo = "ok") { cfgModal(t, txt, estilo, "Entendido", false); $("modalCerrar").focus(); }
function confirmar(t, txt, ok, estilo = "peligro") { return new Promise((r) => { resolverModal = r; cfgModal(t, txt, estilo, ok, true); $("modalCancelar").focus(); }); }
function cerrarModal(v) { $("modal").hidden = true; if (resolverModal) { const r = resolverModal; resolverModal = null; r(v); } }
$("modalCerrar").onclick = () => cerrarModal(true); $("modalCancelar").onclick = () => cerrarModal(false);
$("modal").onclick = (e) => { if (e.target === $("modal")) cerrarModal(false); };
document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (!$("camara").hidden) cerrarCamara(); else if (!$("modal").hidden) cerrarModal(false); else if (!$("ajustes").hidden) $("ajustes").hidden = true; else if (!$("hoja").hidden) $("hoja").hidden = true; else vista("mapa"); });
let wl = null;
async function pantalla(on) { try { if (on && "wakeLock" in navigator) wl = await navigator.wakeLock.request("screen"); else { await wl?.release(); wl = null; } } catch {} }
const vibrar = (p = 40) => { try { navigator.vibrate?.(p); } catch {} };

/*  Instalación y arranque  */
let instalar;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); instalar = e; $("btnInstalar").hidden = false; });
$("btnInstalar").onclick = async () => { if (!instalar) return; instalar.prompt(); await instalar.userChoice; instalar = null; $("btnInstalar").hidden = true; };
addEventListener("appinstalled", () => { $("btnInstalar").hidden = true; });

(async function iniciar() {
  await new Promise((ok) => addEventListener("DOMContentLoaded", ok, { once: true })); // espera a ajustes.js
  const leido = await Almacen.cargar(D); cargado = true;
  if (!leido) modal("Almacenamiento limitado", "No se pudo abrir el almacenamiento amplio; la app usará el básico.", "cola");
  unirCaminos(); revisarDescargas(); botonFotos();
  D.registros.forEach((r) => { if (r.enCurso) r.enCurso = false; }); // ruta que quedó grabándose al cerrar: se conserva lo recorrido
  ajustar(); render(); listarExplorar(); vista(cfg.vista || "mapa"); iniciarGPS();
  if (navigator.onLine) sincronizar(false);
  iniciarAjustes();
  leerEnlace();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./service-worker.js").catch(console.error);
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.tipo === "SYNC_BITACORA") sincronizar(false); });
  }
})();