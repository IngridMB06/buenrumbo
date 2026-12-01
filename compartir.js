/*  Compartir y recibir rutas y puntos: selector, QR, mensaje y escáner dentro de la app  */
const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const QR_MAX = 360; // bytes del QR: más que esto cuesta escanearlo en pantalla

/*  Coordenadas en texto corto: cada punto es la diferencia con el anterior (precisión ~1 m)  */
function empaquetar(c) {
  let s = "", la = 0, ln = 0;
  const num = (v) => { v = v < 0 ? -2 * v - 1 : 2 * v; do { const x = v % 32; v = Math.floor(v / 32); s += ALFABETO[v ? x + 32 : x]; } while (v); };
  c.forEach((p) => { const a = Math.round(p[0] * 1e5), o = Math.round(p[1] * 1e5); num(a - la); num(o - ln); la = a; ln = o; });
  return s;
}
function desempaquetar(s) { // lanza error si el texto está dañado
  const c = []; let i = 0, la = 0, ln = 0;
  const num = () => { let v = 0, m = 1, x; do { x = ALFABETO.indexOf(s[i++]); if (x < 0) throw new Error("dañado"); v += (x & 31) * m; m *= 32; } while (x & 32); return v % 2 ? -(v + 1) / 2 : v / 2; };
  while (i < s.length) { la += num(); ln += num(); c.push([la / 1e5, ln / 1e5]); }
  return c;
}

/*  Quita puntos que casi no cambian la forma (Douglas-Peucker) hasta que el código quepa  */
function simplificar(c, tol) {
  const n = c.length, queda = new Uint8Array(n), pila = [[0, n - 1]]; queda[0] = queda[n - 1] = 1;
  while (pila.length) {
    const [a, b] = pila.pop(); let max = 0, k = -1;
    for (let i = a + 1; i < b; i++) { const d = distRuta(c[i], [c[a], c[b]]); if (d > max) { max = d; k = i; } }
    if (max > tol) { queda[k] = 1; pila.push([a, k], [k, b]); }
  }
  return c.filter((_, i) => queda[i]);
}

/*  Enlaces que lleva el QR: abren la app y le dicen qué guardar  */
const baseApp = () => location.origin + location.pathname;
const recorta = (t, n) => [...String(t ?? "")].slice(0, n).join("");
function enlace(nombre, coords, maxBytes) { // ruta -> { url, puntos }
  const pre = baseApp() + "#r=", fin = "&n=" + encodeURIComponent(recorta(nombre, 24));
  const limite = Math.max(20, maxBytes - pre.length - fin.length);
  let tol = 3, r = coords, s = empaquetar(r);
  while (s.length > limite && r.length > 2) { tol *= 1.4; r = simplificar(coords, tol); s = empaquetar(r); }
  return { url: pre + s + fin, puntos: r.length };
}
function enlacePunto(p) { // punto de referencia (sin foto); si no cabe con la nota, va sin ella
  const tipos = Object.keys(TIPO), i = tipos.indexOf(p.tipo), t = "&t=" + (i < 0 ? tipos.length - 1 : i);
  const arma = (nota) => baseApp() + "#p=" + empaquetar([[p.lat, p.lng]]) + "&n=" + encodeURIComponent(recorta(p.nombre, 30)) + t + (nota ? "&o=" + encodeURIComponent(recorta(nota, 60)) : "");
  const url = arma(p.nota);
  return url.length > QR_MAX ? arma("") : url;
}

/*  Selector: tarjetas pequeñas en dos columnas, separadas en puntos y rutas grabadas  */
let selSub = "puntos", selId = null;
function armarSelector() {
  if ($("selector")) return;
  const d = el("div", "overlay", `<div class="hoja hoja-sel" role="dialog" aria-modal="true" aria-labelledby="selTitulo">
    <h2 id="selTitulo">¿Qué quieres compartir?</h2>
    <div class="pestanas" role="group" aria-label="Qué mostrar">
      <button type="button" data-k="puntos">Puntos <span id="selNP"></span></button>
      <button type="button" data-k="rutas">Rutas grabadas <span id="selNR"></span></button>
    </div>
    <div class="sel-lista"><ul id="selGrid" class="mini-grid"></ul><p id="selVacio" class="vacio" hidden></p></div>
    <div class="modal-acciones">
      <button id="selCancelar" class="btn btn-s btn-grande" type="button">Cancelar</button>
      <button id="selAceptar" class="btn btn-p btn-grande" type="button" disabled>Aceptar</button>
    </div></div>`);
  d.id = "selector"; d.hidden = true; $("modal").before(d);
  d.querySelectorAll(".pestanas button").forEach((b) => b.onclick = () => { selSub = b.dataset.k; selId = null; pintarSelector(); });
  $("selCancelar").onclick = cerrarSelector;
  $("selAceptar").onclick = () => { const r = D.registros.find((x) => x.id === selId); if (!r) return; cerrarSelector(); abrirCompartir(r); };
  d.onclick = (e) => { if (e.target === d) cerrarSelector(); };
}
const compartibles = () => D.registros.filter((r) => r.kind === "punto" || (r.kind === "ruta" && !r.enCurso && r.track.length > 1)).sort((a, b) => b.fecha.localeCompare(a.fecha));
function pintarSelector() {
  const todos = compartibles(), puntos = todos.filter((r) => r.kind === "punto"), rutas = todos.filter((r) => r.kind === "ruta"), lista = selSub === "rutas" ? rutas : puntos;
  $("selNP").textContent = puntos.length; $("selNR").textContent = rutas.length;
  $("selector").querySelectorAll(".pestanas button").forEach((b) => { b.classList.toggle("on", b.dataset.k === selSub); b.setAttribute("aria-pressed", b.dataset.k === selSub); });
  $("selVacio").hidden = lista.length > 0; $("selVacio").textContent = selSub === "rutas" ? "Aún no grabas rutas." : "Aún no hay puntos guardados.";
  $("selAceptar").disabled = !lista.some((r) => r.id === selId);
  const g = $("selGrid"); g.replaceChildren();
  lista.forEach((r) => {
    const ru = r.kind === "ruta", li = el("li"), b = el("button", "mini" + (r.id === selId ? " on" : ""));
    b.type = "button"; b.setAttribute("aria-pressed", r.id === selId);
    if (r.foto) { const im = el("img"); im.src = r.foto; im.alt = ""; b.append(im); }
    b.insertAdjacentHTML("beforeend", ic(ru ? "route" : TIPO[r.tipo] || "map-pin") + `<span><b>${esc(r.nombre)}</b>${esc(ru ? `${fmtD(metrosRuta(r))} · ${fmtMin(minutosRuta(r))}` : r.tipo)}</span>`);
    b.onclick = () => { g.querySelectorAll(".mini.on").forEach((x) => { x.classList.remove("on"); x.setAttribute("aria-pressed", false); }); b.classList.add("on"); b.setAttribute("aria-pressed", true); selId = r.id; $("selAceptar").disabled = false; };
    li.append(b); g.append(li);
  });
}
function abrirSelector() {
  const todos = compartibles();
  if (!todos.length) return modal("Nada que compartir", "Marca un punto o graba una ruta desde el mapa y luego podrás compartirlo.", "cola");
  armarSelector(); selId = null; selSub = cfg.sub === "rutas" ? "rutas" : "puntos";
  if (!todos.some((r) => (r.kind === "ruta") === (selSub === "rutas"))) selSub = selSub === "rutas" ? "puntos" : "rutas"; // si esa pestaña está vacía, abre la otra
  pintarSelector(); $("selector").hidden = false;
}
function cerrarSelector() { if ($("selector")) $("selector").hidden = true; }

/*  Hoja con el QR y el mensaje  */
let compartiendo = null;
function armarHoja() {
  if ($("compartir")) return;
  const d = el("div", "overlay", `<div class="hoja" role="dialog" aria-modal="true" aria-labelledby="compTitulo">
    <h2 id="compTitulo">Compartir</h2>
    <p id="compInfo" class="ayuda"></p>
    <canvas id="qrLienzo" class="qr" aria-label="Código QR"></canvas>
    <p id="compAyuda" class="ayuda"></p>
    <label class="etiqueta" for="compNota">Mensaje (opcional)</label>
    <input id="compNota" type="text" maxlength="120">
    <div class="modal-acciones">
      <button id="compCerrar" class="btn btn-s btn-grande" type="button">Cerrar</button>
      <button id="compEnviar" class="btn btn-p btn-grande" type="button">${ic("share-2")}Enviar</button>
    </div></div>`);
  d.id = "compartir"; d.hidden = true; $("modal").before(d);
  $("compCerrar").onclick = cerrarCompartir; $("compEnviar").onclick = enviarPlan;
  d.onclick = (e) => { if (e.target === d) cerrarCompartir(); };
}
function abrirCompartir(r) { // r = registro de la bitácora (punto o ruta grabada)
  const ru = r.kind === "ruta"; armarHoja(); $("compNota").value = "";
  let url, info;
  if (ru) {
    const e = enlace(r.nombre, r.track, QR_MAX); url = e.url;
    compartiendo = { kind: "ruta", nombre: r.nombre, coords: r.track };
    info = `${r.nombre} · ${fmtD(stats(r.track).d)} · ${e.puntos} de ${r.track.length} puntos en el código.`;
  } else {
    url = enlacePunto(r);
    compartiendo = { kind: "punto", nombre: r.nombre, tipo: r.tipo, nota: r.nota, lat: r.lat, lng: r.lng, url };
    info = `${r.nombre} · ${r.tipo} · ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`;
  }
  $("compTitulo").textContent = ru ? "Compartir ruta" : "Compartir punto";
  $("compAyuda").textContent = ru ? "Quien tenga Cairn la escanea desde su Bitácora, sin internet. Va solo el trazo, sin fotos." : "Quien tenga Cairn lo escanea desde su Bitácora, sin internet. Va la ubicación, el tipo y la nota, sin foto.";
  $("compNota").placeholder = ru ? "Ej. Regreso a las 6 pm por el mismo camino" : "Ej. Aquí hay agua todo el año";
  $("compEnviar").lastChild.textContent = ru ? "Enviar ruta" : "Enviar punto";
  try { QR.dibujar($("qrLienzo"), url, Math.min(300, innerWidth - 70)); $("qrLienzo").hidden = false; $("compInfo").textContent = info; }
  catch (e) { console.error(e); $("qrLienzo").hidden = true; $("compInfo").textContent = "No se pudo crear el código QR, pero sí puedes enviar el mensaje."; }
  $("compartir").hidden = false;
}
function cerrarCompartir() { if ($("compartir")) $("compartir").hidden = true; compartiendo = null; }

/*  Mensaje: ruta planeada o punto, con enlace que lo abre en Cairn  */
async function enviarPlan() {
  if (!compartiendo) return;
  const c = compartiendo, nota = $("compNota").value.trim();
  const mapa = (la, ln) => `https://maps.google.com/?q=${la.toFixed(5)},${ln.toFixed(5)}`;
  const lineas = c.kind === "ruta"
    ? [`Voy a recorrer «${c.nombre}» (${fmtD(stats(c.coords).d)}).`, `Punto de inicio: ${mapa(c.coords[0][0], c.coords[0][1])}`, nota, `Si tienes Cairn, abre la ruta aquí: ${enlace(c.nombre, c.coords, 900).url}`]
    : [`Te comparto el punto «${c.nombre}» (${c.tipo}).`, `Ubicación: ${mapa(c.lat, c.lng)}`, c.nota && `Nota: ${c.nota}`, nota, `Si tienes Cairn, ábrelo aquí: ${c.url}`];
  const texto = lineas.filter(Boolean).join("\n");
  try {
    if (navigator.share) await navigator.share({ title: c.kind === "ruta" ? "Ruta planeada" : "Punto de referencia", text: texto });
    else { await navigator.clipboard.writeText(texto); modal("Mensaje copiado", "Pégalo en el chat de quien se queda al pendiente."); }
  } catch (e) { if (e.name !== "AbortError") modal("No se pudo compartir", "Intenta de nuevo en un momento.", "cola"); }
}

/*  Recibir: viene del escáner de la app o de un enlace abierto  */
async function recibir(hash) { // "#r=...&n=..." (ruta) o "#p=...&n=...&t=..." (punto)
  const q = new URLSearchParams(hash.slice(1)), nombre = (q.get("n") || "").trim().slice(0, 60);
  const malo = (c, n) => !c || (n ? c.length !== n : c.length < 2 || c.length > 3000) || c.some((p) => Math.abs(p[0]) > 90 || Math.abs(p[1]) > 180); // n = cuántos puntos debe traer (0 = una ruta)
  if (q.has("p")) {
    let c = null; try { c = desempaquetar(q.get("p")); } catch {}
    if (malo(c, 1)) return modal("Código no válido", "No pude leer el punto de ese código.", "cola");
    const tipo = Object.keys(TIPO)[+q.get("t")] || "Otro", nom = nombre || "Punto compartido";
    if (!await confirmar("Punto compartido", `«${nom}» (${tipo}). ¿Guardarlo en tu bitácora?`, "Guardar", "ok")) return;
    const r = { id: Date.now(), kind: "punto", nombre: nom, tipo, nota: (q.get("o") || "").slice(0, 300), lat: c[0][0], lng: c[0][1], alt: null, acc: null, foto: null, fecha: new Date().toISOString(), estado: "guardado" };
    if (poner(r)) { render(); irA(r.lat, r.lng, 15); modal("Punto guardado", "Ya está en tu bitácora, sin foto."); }
    return;
  }
  let c = null; try { c = desempaquetar(q.get("r") || ""); } catch {}
  if (malo(c, 0)) return modal("Código no válido", "No pude leer la ruta de ese código o enlace.", "cola");
  const nom = nombre || "Ruta compartida";
  if (!await confirmar("Ruta compartida", `«${nom}» · ${fmtD(stats(c).d)}. ¿Guardarla en Mis rutas?`, "Guardar", "ok")) return;
  D.rutas.push({ id: "qr" + Date.now(), nombre: nom, coords: c, fuente: "Compartida", fecha: new Date().toISOString() });
  if (guardar()) { listarExplorar(); irA(c[0][0], c[0][1], 14); modal("Ruta guardada", "Está en «Mis rutas». Toca la flecha para usarla como guía y el ícono de descarga para verla sin señal."); }
  else D.rutas.pop();
}
function leerEnlace() { // enlace abierto en el navegador
  if (!cargado || !/^#[rp]=/.test(location.hash)) return; // si aún no carga, iniciar() vuelve a llamarla
  const h = location.hash; history.replaceState(null, "", location.pathname + location.search); recibir(h);
}
addEventListener("hashchange", leerEnlace);

/*  Escáner: la misma cámara a pantalla completa que usa el punto de referencia  */
let escStream = null, escActivo = false;
function armarEscaner() {
  if ($("escaner")) return;
  const d = el("div", "camara", `<video id="videoQR" playsinline muted></video><div class="marco-qr"></div>
    <div class="camara-top"><button id="btnCerrarEsc" class="camara-btn" type="button" aria-label="Cancelar">${ic("x")}</button></div>
    <div class="camara-bottom"><p id="escTip" class="camara-tip"></p></div>`);
  d.id = "escaner"; d.hidden = true; d.style.overflow = "hidden"; $("modal").before(d);
  $("btnCerrarEsc").onclick = cerrarEscaner;
}
function detenerCamara() { escActivo = false; escStream?.getTracks().forEach((t) => t.stop()); escStream = null; }
function cerrarEscaner() { detenerCamara(); if ($("escaner")) { $("videoQR").srcObject = null; $("escaner").hidden = true; } }
async function abrirEscaner() {
  const aviso = () => modal("Escáner no disponible", "Este navegador no puede leer códigos QR dentro de la app. Escanéalo con la cámara del teléfono.", "cola");
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) return aviso();
  let det; try { if (!(await BarcodeDetector.getSupportedFormats()).includes("qr_code")) return aviso(); det = new BarcodeDetector({ formats: ["qr_code"] }); } catch { return aviso(); }
  armarEscaner(); $("escTip").textContent = "Apunta al código QR"; $("escaner").hidden = false;
  try { escStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false }); }
  catch { cerrarEscaner(); return modal("Sin acceso a la cámara", "Permite la cámara para escanear el código.", "cola"); }
  if ($("escaner").hidden) return detenerCamara(); // lo cerraron mientras pedía el permiso
  $("videoQR").srcObject = escStream; await $("videoQR").play().catch(() => {});
  escActivo = true; vigilarQR(det);
}
async function vigilarQR(det) {
  const v = $("videoQR");
  while (escActivo) {
    try {
      if (v.readyState >= 2) {
        const codigos = await det.detect(v), ok = codigos.map((c) => c.rawValue).find((t) => /#[rp]=/.test(t));
        if (ok) { cerrarEscaner(); vibrar(40); return recibir(ok.slice(ok.indexOf("#"))); }
        $("escTip").textContent = codigos.length ? "Ese código no es de Cairn" : "Apunta al código QR";
      }
    } catch {}
    await new Promise((fin) => setTimeout(fin, 200));
  }
}
document.addEventListener("visibilitychange", () => { if (document.hidden) cerrarEscaner(); });

/*  Botones de la Bitácora y tecla Escape (cierra solo la capa de arriba)  */
$("btnCompartir").onclick = abrirSelector; $("btnEscanear").onclick = abrirEscaner;
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !$("modal").hidden) return;
  const capa = ["escaner", "compartir", "selector"].find((id) => $(id) && !$(id).hidden);
  if (!capa) return;
  e.stopImmediatePropagation(); ({ escaner: cerrarEscaner, compartir: cerrarCompartir, selector: cerrarSelector })[capa]();
}, true);