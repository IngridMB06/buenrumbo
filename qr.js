/*  Generador de códigos QR (sin internet y sin librerías)  */
/*  Modo byte, corrección de errores L, versiones 1 a 14 (hasta 458 bytes)  */
const QR = (() => {
  /*  Campo de Galois y Reed-Solomon  */
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
  function correccion(datos, n) { // n bytes de corrección para un bloque
    let g = [1];
    for (let i = 0; i < n; i++) { const h = new Array(g.length + 1).fill(0); g.forEach((c, j) => { h[j] ^= c; h[j + 1] ^= mul(c, EXP[i]); }); g = h; }
    const r = new Array(n).fill(0);
    for (const b of datos) { const f = b ^ r.shift(); r.push(0); if (f) for (let i = 0; i < n; i++) r[i] ^= mul(g[i + 1], f); }
    return r;
  }

  /*  Tablas (nivel L): [corrección por bloque, bloques A, datos A, bloques B, datos B]  */
  const TABLA = [null, [7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0], [18, 2, 68, 0, 0], [20, 2, 78, 0, 0],
    [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69], [20, 4, 81, 0, 0], [24, 2, 92, 2, 93], [26, 4, 107, 0, 0], [30, 3, 115, 1, 116]];
  const ALINEAR = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66]];
  const datosTotales = (v) => { const t = TABLA[v]; return t[1] * t[2] + t[3] * t[4]; };

  /*  Texto -> palabras de código (datos + corrección, entrelazadas)  */
  function palabras(bytes, v) {
    const t = TABLA[v], total = datosTotales(v), bits = [];
    const poner = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    poner(4, 4); poner(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => poner(b, 8));
    for (let i = 0; i < 4 && bits.length < total * 8; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const datos = []; for (let i = 0; i < bits.length; i += 8) datos.push(parseInt(bits.slice(i, i + 8).join(""), 2));
    for (let pad = 0xec; datos.length < total; pad ^= 0xec ^ 0x11) datos.push(pad);
    const bloques = []; let p = 0;
    [[t[1], t[2]], [t[3], t[4]]].forEach(([n, d]) => { for (let i = 0; i < n; i++) { bloques.push(datos.slice(p, p + d)); p += d; } });
    const ec = bloques.map((b) => correccion(b, t[0])), salida = [];
    for (let i = 0; i < Math.max(t[2], t[4]); i++) bloques.forEach((b) => { if (i < b.length) salida.push(b[i]); });
    for (let i = 0; i < t[0]; i++) ec.forEach((b) => salida.push(b[i]));
    return salida;
  }

  /*  Matriz de módulos  */
  const bit = (n, i) => (n >>> i) & 1;
  function armar(v, pal) {
    const tam = 17 + 4 * v, m = Array.from({ length: tam }, () => new Array(tam).fill(0)), f = Array.from({ length: tam }, () => new Array(tam).fill(false));
    const poner = (x, y, b) => { if (x < 0 || y < 0 || x >= tam || y >= tam) return; m[y][x] = b ? 1 : 0; f[y][x] = true; };
    const buscador = (cx, cy) => { for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) { const d = Math.max(Math.abs(dx - 3), Math.abs(dy - 3)); poner(cx + dx, cy + dy, d !== 2 && d !== 4); } };
    buscador(0, 0); buscador(tam - 7, 0); buscador(0, tam - 7);
    for (let i = 8; i < tam - 8; i++) { poner(i, 6, i % 2 === 0); poner(6, i, i % 2 === 0); }
    const A = ALINEAR[v], ult = A.length - 1;
    A.forEach((a, i) => A.forEach((b, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === ult) || (i === ult && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) poner(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    if (v >= 7) {
      let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const b18 = (v << 12) | r;
      for (let i = 0; i < 18; i++) { const a = tam - 11 + (i % 3), b = Math.floor(i / 3); poner(a, b, bit(b18, i)); poner(b, a, bit(b18, i)); }
    }
    const formato = (mm, mascara) => { // información de formato (nivel L = 01)
      const d = (1 << 3) | mascara; let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412, p = (x, y, k) => { mm[y][x] = k; };
      for (let i = 0; i <= 5; i++) p(8, i, bit(b, i)); p(8, 7, bit(b, 6)); p(8, 8, bit(b, 7)); p(7, 8, bit(b, 8));
      for (let i = 9; i < 15; i++) p(14 - i, 8, bit(b, i));
      for (let i = 0; i < 8; i++) p(tam - 1 - i, 8, bit(b, i));
      for (let i = 8; i < 15; i++) p(8, tam - 15 + i, bit(b, i));
      mm[tam - 8][8] = 1;
    };
    for (let i = 0; i < 9; i++) { f[8][i] = f[i][8] = true; }
    for (let i = 0; i < 8; i++) { f[8][tam - 1 - i] = f[tam - 1 - i][8] = true; }
    // datos en zigzag
    let k = 0;
    for (let der = tam - 1; der >= 1; der -= 2) {
      if (der === 6) der = 5;
      for (let vert = 0; vert < tam; vert++) for (let j = 0; j < 2; j++) {
        const x = der - j, y = ((der + 1) & 2) === 0 ? tam - 1 - vert : vert;
        if (!f[y][x] && k < pal.length * 8) { m[y][x] = bit(pal[k >>> 3], 7 - (k & 7)); k++; }
      }
    }
    // la máscara con menos penalización
    const MASCARAS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
      (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
    let mejor = null, minimo = Infinity;
    MASCARAS.forEach((fn, n) => {
      const c = m.map((fila, y) => fila.map((val, x) => (!f[y][x] && fn(x, y) ? val ^ 1 : val)));
      formato(c, n);
      const p = penal(c); if (p < minimo) { minimo = p; mejor = c; }
    });
    return mejor;
  }
  function penal(m) {
    const n = m.length; let p = 0;
    const lineas = [...m, ...m[0].map((_, x) => m.map((fila) => fila[x]))];
    for (const l of lineas) {
      let corrida = 1;
      for (let i = 1; i <= n; i++) { if (i < n && l[i] === l[i - 1]) corrida++; else { if (corrida >= 5) p += corrida - 2; corrida = 1; } }
      const s = l.join("");
      for (const pat of ["10111010000", "00001011101"]) { let k = -1; while ((k = s.indexOf(pat, k + 1)) >= 0) p += 40; }
    }
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
    const oscuros = m.flat().reduce((a, b) => a + b, 0);
    return p + (Math.ceil(Math.abs(oscuros * 20 - n * n * 10) / (n * n)) - 1) * 10;
  }

  /*  API pública  */
  const BYTES_MAX = 458;
  function matriz(texto) { // lanza error si no cabe
    const bytes = [...new TextEncoder().encode(texto)];
    for (let v = 1; v <= 14; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= datosTotales(v) * 8) return armar(v, palabras(bytes, v));
    throw new Error("Texto demasiado largo para el QR");
  }
  function dibujar(lienzo, texto, px = 280) { // dibuja en negro sobre blanco con margen
    const m = matriz(texto), n = m.length, margen = 4, dpr = Math.min(2, devicePixelRatio || 1);
    const esc = Math.max(2, Math.floor(px * dpr / (n + margen * 2))), tam = esc * (n + margen * 2), g = lienzo.getContext("2d");
    lienzo.width = lienzo.height = tam; lienzo.style.width = lienzo.style.height = tam / dpr + "px";
    g.fillStyle = "#fff"; g.fillRect(0, 0, tam, tam); g.fillStyle = "#000";
    m.forEach((fila, y) => fila.forEach((v, x) => { if (v) g.fillRect((x + margen) * esc, (y + margen) * esc, esc, esc); }));
    return n;
  }
  return { matriz, dibujar, BYTES_MAX };
})();