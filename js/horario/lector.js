// Foto → tabla leída. Une el que endereza la imagen (OpenCV) y el que lee las
// letras (Tesseract). Todo pasa en el móvil: la foto no sale de él.
import { entender, leerHoras, mismosTramos, separarDias } from './entender.js';

const V = new URL('../../vendor/tesseract/', import.meta.url).href;
let lector = null;

function prepararLector() {
  lector ||= (async () => {
    const { default: T } = await import(`${V}tesseract.esm.min.js`);
    const w = await T.createWorker('spa', 1, { workerPath: `${V}worker.min.js`, workerBlobURL: false, corePath: `${V}${conSimd() ? 'tesseract-core-simd-lstm' : 'tesseract-core-lstm'}.wasm.js`, langPath: V.slice(0, -1), gzip: true });
    return w;
  })();
  lector.catch(() => { lector = null; });
  return lector;
}
export const calentar = () => { prepararLector().catch(() => {}); };
const conSimd = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

function preparar(imagen) {
  const w = imagen.naturalWidth || imagen.width, h = imagen.naturalHeight || imagen.height;
  const e = Math.min(1, 2800 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * e); c.height = Math.round(h * e);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(imagen, 0, 0, c.width, c.height);
  const { data } = x.getImageData(0, 0, c.width, c.height);
  return new Promise((bien, mal) => {
    const o = new Worker(new URL('./tabla-worker.js', import.meta.url));
    o.onmessage = ({ data: r }) => { o.terminate(); if (r.error) mal(new Error(r.error)); else bien(r); };
    o.onerror = (e2) => { o.terminate(); mal(new Error(e2.message || 'worker')); };
    o.postMessage({ pixeles: data.buffer, ancho: c.width, alto: c.height }, [data.buffer]);
  });
}
function lienzo(pixeles, ancho, alto) {
  const c = document.createElement('canvas');
  c.width = ancho; c.height = alto;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixeles), ancho, alto), 0, 0);
  return c;
}

export async function leerFoto(imagen) {
  const [t, w] = await Promise.all([preparar(imagen), prepararLector()]);
  const limpia = lienzo(t.limpia, t.ancho, t.alto), color = lienzo(t.color, t.ancho, t.alto);
  await modo(w, '11');
  const { data } = await w.recognize(limpia, {}, { blocks: true, text: false });
  let palabras = (data.blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words)
    .map((p) => ({ ...p.bbox, t: p.text, c: p.confidence }));
  // Una casilla nunca ocupa dos días, aunque la línea que los separa no se vea bien.
  const { xs, entre } = separarDias(palabras, t.xs, t.ys);
  if (entre.length) t.casillas = t.casillas?.flatMap((q) => {
    const c = [q.x0, ...[...new Set(entre)].filter((x) => x > q.x0 + 1 && x < q.x1 - 1).sort((a, b) => a - b), q.x1];
    return c.length < 3 ? [q] : c.slice(1).map((x1, i) => ({ ...q, x0: c[i], x1, c1: q.c0 }));
  });
  // Días y nombres son lo que ordena todo lo demás: se releen de uno en uno.
  if (t.casillas) for (const q of t.casillas) {
    if ((q.f0 > 2 && q.c0 > 1) || (q.f1 - q.f0 > 3 && q.c1 - q.c0 > 3)) continue;
    const l = await leerCasilla(w, limpia, q);
    const suyas = (p) => { const x = (p.x0 + p.x1) / 2, y = (p.y0 + p.y1) / 2; return x >= q.x0 && x < q.x1 && y >= q.y0 && y < q.y1; };
    const antes = palabras.filter(suyas), c0 = antes.length ? antes.reduce((s, p) => s + p.c, 0) / antes.length : -1;
    if (!l || l.c < c0) continue;
    // En el centro de la casilla, para que una combinada caiga en su sitio.
    const mx = (q.x0 + q.x1) / 2, my = (q.y0 + q.y1) / 2, a = Math.min(12, (q.y1 - q.y0) / 3);
    palabras = palabras.filter((p) => !antes.includes(p));
    palabras.push({ x0: Math.max(q.x0, mx - 40), x1: Math.min(q.x1, mx + 40) - 0.01, y0: my - a, y1: my + a - 0.01, t: l.t, c: l.c });
  }
  // Cómo de seguro está el lector con las horas: baja mucho en fotos borrosas.
  const seg = palabras.filter((p) => /\d\D?\d/.test(p.t)).map((p) => p.c).sort((a, b) => a - b), calidad = seg.length ? seg[seg.length >> 1] : 0;
  return { calidad, tabla: entender({ palabras, xs, ys: t.ys, ancho: t.ancho, alto: t.alto }), palabras, limpia, color, rejilla: { xs, ys: t.ys } };
}

async function leerCasilla(w, limpia, caja) {
  const t = tinta(limpia, caja);
  if (!t) return null;
  const alto = caja.y1 - caja.y0, ancho = caja.x1 - caja.x0, h = t.y1 - t.y0;
  // Se amplía el texto, no la casilla: "LIB" en una esquina queda enano.
  const r = recortar(limpia, t, h * Math.min(3, Math.max(1, h < 0.62 * alto ? 44 / h : 80 / h)));
  const blanco = document.createElement('canvas'); // sin aire alrededor, falla más
  blanco.width = r.width + 40; blanco.height = r.height + 40;
  const x = blanco.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, blanco.width, blanco.height); x.drawImage(r, 20, 20);
  // Una casilla estrecha solo lleva una letra o un número.
  await modo(w, ancho < 1.7 * alto && alto < 90 ? '7' : '6');
  const { data } = await w.recognize(blanco);
  return { t: data.text.replace(/\s+/g, ' ').trim().replace(/^(\p{L})\1$/iu, '$1'), c: data.confidence };
}
let puesto = '';
const modo = (w, m) => (m === puesto ? null : (puesto = m, w.setParameters({ tessedit_pageseg_mode: m, user_defined_dpi: '200' })));

export function recortar(c, { x0, y0, x1, y1 }, alto, margen = 0) {
  const m = margen, w = Math.max(1, x1 - x0 + 2 * m), h = Math.max(1, y1 - y0 + 2 * m), e = alto ? alto / h : 1, r = document.createElement('canvas');
  r.width = Math.max(1, Math.round(w * e)); r.height = Math.max(1, Math.round(h * e));
  const x = r.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, r.width, r.height);
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, x0 - m, y0 - m, w, h, 0, 0, r.width, r.height);
  return r;
}

// Los días de una persona, leyendo cada casilla otra vez y de cerca. Si las dos
// lecturas no dicen lo mismo, se marca para que lo mire quien sabe la verdad.
export async function leerDias(foto, persona) {
  const w = await prepararLector();
  const dias = [];
  for (const c of persona.celdas) {
    const a = leerHoras(c.texto);
    const l = await leerCasilla(w, foto.limpia, c.caja), b = leerHoras(l?.t || ''), conf = l?.c || 0;
    if (foto.tabla.conHoras) for (const q of [a, b]) if (q.tipo === 'codigo' && !/\d/.test(q.texto) && q.texto.length <= 5) q.tipo = 'libre';
    const util = (q) => ({ turno: 3, libre: 2, codigo: 1, vacio: 0 })[q.tipo];
    const m = util(b) > util(a) || (util(b) === util(a) && conf >= c.confianza - 15) ? b : a;
    const igual = a.tipo === b.tipo && mismosTramos(a, b), mejor = Math.max(conf, igual ? c.confianza : 0);
    const raras = m.tramos.some(([i, f]) => ((f - i + 1440) % 1440) > 780 || ((f - i + 1440) % 1440) < 120 || i % 5 || f % 5);
    const duda = m.tipo === 'turno' ? raras || (!igual && a.tipo === 'turno' && b.tipo === 'turno') || mejor < 55 || (m.tramos.length > 1 && !foto.tabla.hayPartidos) || (!igual && mejor < 80) || foto.calidad < 78
      // Hay algo escrito que no se entiende, o que puede no ser "libre".
      : m.tipo === 'vacio' ? !!tinta(foto.limpia, c.caja) : m.tipo === 'libre' && foto.calidad < 78;
    dias.push({ fecha: c.fecha, k: c.k, w: c.w, tipo: m.tipo, tramos: m.tramos, texto: m.texto, duda, recorte: recortar(foto.color, c.caja, 0, 3) });
  }
  return dias;
}

// Rectángulo que ocupa el texto de una casilla, sin motas ni restos de líneas.
function tinta(c, caja) {
  const x0 = Math.max(0, Math.round(caja.x0) + 3), y0 = Math.max(0, Math.round(caja.y0) + 3);
  const w = Math.min(c.width, Math.round(caja.x1) - 3) - x0, h = Math.min(c.height, Math.round(caja.y1) - 3) - y0;
  if (w < 4 || h < 4) return null;
  const d = c.getContext('2d').getImageData(x0, y0, w, h).data, fy = new Uint16Array(h), fx = new Uint16Array(w);
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4] < 130) { fy[y]++; fx[x]++; n++; }
  if (n < 10) return null;
  const lim = (f) => { let a = 0, b = f.length - 1; while (a < b && f[a] < 1 + (f[a + 1] ? 0 : 1)) a++; while (b > a && f[b] < 1 + (f[b - 1] ? 0 : 1)) b--; return [a, b + 1]; };
  const [a, b] = lim(fy), [i, j] = lim(fx);
  return b - a < 5 ? null : { x0: x0 + i - 2, x1: x0 + j + 2, y0: y0 + a - 2, y1: y0 + b + 2 };
}
