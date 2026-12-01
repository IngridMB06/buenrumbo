/*  Ajustes (engranaje de la Bitácora): espacio, carpeta de copia y restaurar  */
const ARCHIVO = "mi-bitacora.json", ARCHIVO_ANTERIOR = "cairn-bitacora.json";
let carpeta = null, tCopia = null, copiando = Promise.resolve();
const mb = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(1) + " GB" : (b / 1048576).toFixed(1) + " MB";

async function mostrarUso() {
  let t = "Almacenamiento: no disponible";
  try { const { usage, quota } = await navigator.storage.estimate(); t = `Almacenamiento: ${mb(usage)} de ${mb(quota)} disponibles para la app`; } catch {}
  $("uso").textContent = t; $("usoAjustes").textContent = t;
}
const permiso = async (pedir) => {
  if (!carpeta?.queryPermission) return !!carpeta;
  const o = { mode: "readwrite" };
  return await carpeta.queryPermission(o) === "granted" || (pedir && await carpeta.requestPermission(o) === "granted");
};
async function escribirArchivo(nombre, txt) {
  const w = await (await carpeta.getFileHandle(nombre, { create: true })).createWritable();
  await w.write(txt); await w.close();
}
function estadoCarpeta(txt, reconectar = false) {
  const hay = !!carpeta;
  $("carpetaEstado").textContent = txt || (hay ? `Carpeta: ${carpeta.name}` : "Aún no eliges una carpeta.");
  $("btnCarpeta").lastChild.textContent = hay ? "Cambiar carpeta" : "Elegir carpeta";
  $("btnReconectar").hidden = !reconectar; $("btnQuitarCarpeta").hidden = !hay;
}
// Escribe la copia en la carpeta elegida (de una en una)
function copiar() {
  return copiando = copiando.then(async () => {
    if (!carpeta) return;
    try {
      if (!await permiso(false)) return estadoCarpeta(`Carpeta: ${carpeta.name}. El teléfono pide permiso otra vez para guardar ahí.`, true);
      await escribirArchivo(ARCHIVO, JSON.stringify(D)); await escribirArchivo("mis-rutas.gpx", gpx());
      cfg.copia = new Date().toISOString(); guardarCfg(); estadoCarpeta(`Carpeta: ${carpeta.name}. Última copia: ${fecha(cfg.copia)}`);
    } catch (e) { console.error(e); estadoCarpeta("No se pudo escribir en la carpeta. Revisa que exista (¿quitaste la memoria SD?) o elige otra.", true); }
  });
}
const programarCopia = () => { if (!carpeta) return; clearTimeout(tCopia); tCopia = setTimeout(copiar, 1500); };

function restaurar(texto) {
  const origen = JSON.parse(texto);
  if (!Array.isArray(origen?.registros)) throw new Error("formato");
  const n = Almacen.unir(D, { registros: origen.registros, rutas: origen.rutas }); // las zonas descargadas no viajan en la copia
  D.registros.forEach((r) => { r.enCurso = !!grabando && r === grabando; });
  guardar(); render(); listarExplorar(); revisarDescargas();
  return n;
}
$("btnCarpeta").onclick = async () => {
  let nueva;
  try { nueva = await showDirectoryPicker({ id: "cairn", mode: "readwrite", startIn: "documents" }); }
  catch (e) { if (e.name !== "AbortError") estadoCarpeta("El teléfono no dejó usar esa carpeta. Crea una dentro de Documentos y elígela.", false); return; }
  try {
    let previa = null;
    for (const nombre of [ARCHIVO, ARCHIVO_ANTERIOR]) { // si no está el nombre nuevo, busca una copia con el anterior
      try { previa = await (await (await nueva.getFileHandle(nombre)).getFile()).text(); break; } catch (e) { if (e.name !== "NotFoundError") throw e; }
    }
    if (previa?.trim()) { // nunca se sobrescribe una copia sin recuperar antes lo que tiene
      const total = JSON.parse(previa).registros.length;
      if (!await confirmar("Ya hay una copia ahí", `Tiene ${total} registros. Se agregarán a tu bitácora los que falten y después se actualizará el archivo.`, "Usar carpeta", "ok")) return;
      restaurar(previa);
    }
    carpeta = nueva; await Almacen.escribir("carpeta", carpeta).catch(console.error); await copiar();
  } catch (e) { console.error(e); modal("No se pudo usar la carpeta", "El archivo de copia que hay ahí no se pudo leer. Elige otra carpeta.", "cola"); }
};
$("btnReconectar").onclick = async () => { try { await permiso(true); } catch {} copiar(); };
$("btnQuitarCarpeta").onclick = async () => { clearTimeout(tCopia); carpeta = null; await Almacen.escribir("carpeta", null).catch(console.error); estadoCarpeta(); };
$("inputCopia").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { const n = restaurar(await f.text()); modal("Copia restaurada", n ? `Se agregaron ${n} elementos.` : "No había nada nuevo que agregar."); }
  catch { modal("Archivo no válido", "Elige el archivo .json de tu bitácora.", "cola"); }
};
$("btnAjustes").onclick = () => { mostrarUso(); if (carpeta) copiar(); $("ajustes").hidden = false; };
$("btnCerrarAjustes").onclick = () => { $("ajustes").hidden = true; };
$("ajustes").onclick = (e) => { if (e.target === $("ajustes")) $("ajustes").hidden = true; };

async function iniciarAjustes() {
  navigator.storage?.persist?.(); // pide al navegador no borrar los datos si falta espacio
  const puede = "showDirectoryPicker" in window;
  $("btnCarpeta").hidden = !puede; $("sinCarpeta").hidden = puede;
  if (puede) { try { carpeta = await Almacen.leer("carpeta") || null; } catch {} }
  estadoCarpeta(); copiar();
}