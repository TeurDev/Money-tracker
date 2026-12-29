// Foto → tabla leída. Une el que endereza la imagen (OpenCV) y el que lee las
// letras (Tesseract). Todo pasa en el móvil: la foto no sale de él.
import { entender, leerHoras, mismosTramos } from './entender.js';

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
  return { tabla: entender({ palabras, xs: t.xs, ys: t.ys, ancho: t.ancho, alto: t.alto }), palabras, limpia, color, rejilla: { xs: t.xs, ys: t.ys } };
}

async function leerCasilla(w, limpia, caja) {
  const alto = caja.y1 - caja.y0, ancho = caja.x1 - caja.x0;
  const r = recortar(limpia, caja, Math.max(70, Math.min(220, alto * 1.4)));
  if (!hayTinta(r)) return null;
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
    const util = (q) => ({ turno: 3, libre: 2, codigo: 1, vacio: 0 })[q.tipo];
    const m = util(b) >= util(a) ? b : a;
    const igual = a.tipo === b.tipo && mismosTramos(a, b);
    const duda = m.tipo === 'turno' && (!igual && a.tipo === 'turno' && b.tipo === 'turno' || (!igual && Math.max(conf, c.confianza) < 80) || m.tramos.some(([i, f]) => ((f - i + 1440) % 1440) > 780));
    dias.push({ fecha: c.fecha, k: c.k, w: c.w, tipo: m.tipo, tramos: m.tramos, texto: m.texto, duda, recorte: recortar(foto.color, c.caja, 0, 3) });
  }
  return dias;
}

function hayTinta(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 130) n++;
  return n > 12;
}
