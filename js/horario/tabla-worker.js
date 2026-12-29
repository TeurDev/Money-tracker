// Prepara la foto de un horario: la endereza, busca las líneas de la tabla y
// deja el texto en negro sobre blanco, sea cual sea el color de cada casilla.
importScripts('../../vendor/opencv.js');

const listo = new Promise((bien, mal) => {
  const limite = Date.now() + 60000;
  (function mirar() {
    if (self.cv?.Mat) bien();
    else if (Date.now() > limite) mal(new Error('OpenCV no arranca'));
    else setTimeout(mirar, 30);
  })();
});

onmessage = async ({ data }) => {
  try {
    await listo;
    const r = preparar(self.cv, data);
    postMessage(r, [r.color, r.limpia]);
  } catch (e) { postMessage({ error: String(e?.message || e) }); }
};

function preparar(cv, { pixeles, ancho, alto }) {
  const basura = [], g = (m) => (basura.push(m), m);
  try {
    let foto = g(new cv.Mat(alto, ancho, cv.CV_8UC4));
    foto.data.set(new Uint8ClampedArray(pixeles));
    const recta = enderezar(foto);
    if (recta) foto = recta;
    let rejilla = lineas(foto);
    const e = escala(foto, rejilla);
    if (e !== 1) {
      const f = g(new cv.Mat());
      cv.resize(foto, f, new cv.Size(0, 0), e, e, e > 1 ? cv.INTER_CUBIC : cv.INTER_AREA);
      foto = f;
      rejilla = lineas(foto);
    }
    const limpia = limpiar(foto, rejilla);
    const copia = (m) => new Uint8ClampedArray(m.data).buffer;
    return {
      ancho: foto.cols, alto: foto.rows, xs: rejilla?.xs || null, ys: rejilla?.ys || null, casillas: rejilla ? casillas(rejilla, marcas(foto, 60, 16)) : null,
      color: copia(foto), limpia: copia(limpia),
    };
  } finally { basura.forEach((m) => m.delete()); }

  // Letras de unos 25 píxeles o más: por debajo, se leen mal.
  function escala(f, r) {
    const largo = Math.max(f.cols, f.rows);
    let e = largo < 2000 ? Math.min(2.5, 2000 / largo) : 1;
    if (r) {
      const altos = r.ys.slice(1).map((y, i) => y - r.ys[i]).sort((a, b) => a - b);
      e = Math.max(1, Math.min(3, 50 / altos[altos.length >> 1]));
    }
    return Math.min(e, 3600 / largo, Math.sqrt(11e6 / (f.cols * f.rows)));
  }

  function marcas(f, corto, minimo = 24) {
    const gris = g(new cv.Mat()), bin = g(new cv.Mat()), h = g(new cv.Mat()), v = g(new cv.Mat());
    cv.cvtColor(f, gris, cv.COLOR_RGBA2GRAY);
    cv.adaptiveThreshold(gris, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 15, 6);
    const nucleo = (w, a) => g(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(w, a)));
    const lh = Math.max(minimo, Math.round(f.cols / corto)), lv = Math.max(minimo, Math.round(f.rows / corto));
    cv.dilate(bin, h, nucleo(1, 3)); cv.morphologyEx(h, h, cv.MORPH_OPEN, nucleo(lh, 1));
    cv.dilate(bin, v, nucleo(3, 1)); cv.morphologyEx(v, v, cv.MORPH_OPEN, nucleo(1, lv));
    return { gris, h, v, nucleo };
  }

  function mayor(m) { // el grupo de líneas unidas más grande
    const cs = g(new cv.MatVector()), jer = g(new cv.Mat());
    cv.findContours(m, cs, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    let mejor = null, area = 0;
    for (let i = 0; i < cs.size(); i++) {
      const c = g(cs.get(i)), b = cv.boundingRect(c);
      if (b.width * b.height > area) { area = b.width * b.height; mejor = { c, b }; }
    }
    return mejor && area > 0.12 * m.cols * m.rows ? mejor : null;
  }

  // Foto hecha de lado o en perspectiva: se estira hasta que la tabla queda recta.
  function enderezar(f) {
    const { h, v, nucleo } = marcas(f, 45), m = g(new cv.Mat());
    cv.bitwise_or(h, v, m);
    cv.dilate(m, m, nucleo(5, 5));
    const t = mayor(m);
    if (!t) return null;
    const p = t.c.data32S, pts = [];
    for (let i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
    const extremo = (fn) => pts.reduce((a, b) => (fn(b) > fn(a) ? b : a));
    const q = [extremo(([x, y]) => -x - y), extremo(([x, y]) => x - y), extremo(([x, y]) => x + y), extremo(([x, y]) => y - x)];
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const w = (d(q[0], q[1]) + d(q[3], q[2])) / 2, a = (d(q[0], q[3]) + d(q[1], q[2])) / 2;
    const torcida = Math.max(Math.abs(q[0][1] - q[1][1]), Math.abs(q[3][1] - q[2][1]), Math.abs(q[0][0] - q[3][0]), Math.abs(q[1][0] - q[2][0]));
    if (torcida < 4 || w < 80 || a < 40) return null;
    // Si le falta una esquina, esos cuatro puntos no son la tabla.
    let area = 0;
    q.forEach(([x, y], i) => { const [x2, y2] = q[(i + 1) % 4]; area += (x * y2 - x2 * y) / 2; });
    const casco = g(new cv.Mat());
    cv.convexHull(t.c, casco);
    if (Math.abs(area) < 0.88 * cv.contourArea(casco)) return null;
    const mx = Math.round(w * 0.03), my = Math.round(a * 0.12); // sitio para el título de encima
    const de = g(cv.matFromArray(4, 1, cv.CV_32FC2, q.flat()));
    const na = g(cv.matFromArray(4, 1, cv.CV_32FC2, [mx, my, mx + w, my, mx + w, my + a, mx, my + a]));
    const T = g(cv.getPerspectiveTransform(de, na)), r = g(new cv.Mat());
    cv.warpPerspective(f, r, T, new cv.Size(Math.round(w + 2 * mx), Math.round(a + my + mx)), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    return r;
  }

  // Posición de las líneas de la tabla, o null si no tiene.
  function lineas(f) {
    const { h, v, nucleo } = marcas(f, 13, 45), m = g(new cv.Mat());
    cv.bitwise_or(h, v, m);
    cv.dilate(m, m, nucleo(5, 5));
    const t = mayor(m);
    if (!t) return null;
    const { x, y, width: w, height: a } = t.b;
    const perfil = (mat, enY) => {
      const n = enY ? a : w, largo = enY ? w : a, d = mat.data, res = [];
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < largo; j++) if (enY ? d[(y + i) * mat.cols + x + j] : d[(y + j) * mat.cols + x + i]) s++;
        res.push(s / largo);
      }
      return res;
    };
    const cortes = (p, desde) => {
      // Una línea algo torcida reparte sus píxeles entre varias filas.
      const s = p.map((_, i) => Math.max(p[i], ((p[i - 2] || 0) + (p[i - 1] || 0) + p[i] + (p[i + 1] || 0) + (p[i + 2] || 0)) / 2.2));
      const l = [];
      for (let i = 0; i < s.length; i++) {
        if (s[i] < 0.38) continue;
        let j = i, suma = 0, peso = 0;
        while (j < s.length && s[j] >= 0.38) { suma += j * s[j]; peso += s[j]; j++; }
        l.push(desde + suma / peso);
        i = j;
      }
      return l.filter((q, i) => i === 0 || q - l[i - 1] > 9);
    };
    const ys = cortes(perfil(h, true), y), xs = cortes(perfil(v, false), x);
    return ys.length >= 3 && xs.length >= 3 ? { xs, ys, h, v } : null;
  }

  // Casillas reales: donde falta la línea entre dos, están combinadas.
  function casillas({ xs, ys }, { h, v }) {
    const nc = xs.length - 1, nf = ys.length - 1, W = h.cols, de = Array.from({ length: nc * nf }, (_, i) => i);
    const raiz = (i) => (de[i] === i ? i : (de[i] = raiz(de[i])));
    const hay = (m, x0, x1, y0, y1, alto) => { // parte del tramo con línea
      let n = 0, si = 0;
      const [a0, a1, b0, b1] = alto ? [y0, y1, x0, x1] : [x0, x1, y0, y1];
      for (let a = Math.ceil(a0 + (a1 - a0) * 0.04); a < a1 - (a1 - a0) * 0.04; a++, n++) {
        for (let b = Math.max(0, Math.round(b0)); b <= b1; b++) if (m.data[alto ? a * W + b : b * W + a]) { si++; break; }
      }
      return n ? si / n : 1;
    };
    for (let f = 0; f < nf; f++) for (let c = 0; c < nc; c++) {
      if (c + 1 < nc && hay(v, xs[c + 1] - 5, xs[c + 1] + 5, ys[f], ys[f + 1], true) < 0.62) de[raiz(f * nc + c)] = raiz(f * nc + c + 1);
      if (f + 1 < nf && hay(h, xs[c], xs[c + 1], ys[f + 1] - 5, ys[f + 1] + 5, false) < 0.62) de[raiz(f * nc + c)] = raiz((f + 1) * nc + c);
    }
    const g2 = new Map();
    for (let f = 0; f < nf; f++) for (let c = 0; c < nc; c++) {
      const k = raiz(f * nc + c), q = g2.get(k) || { f0: f, f1: f, c0: c, c1: c };
      q.f0 = Math.min(q.f0, f); q.f1 = Math.max(q.f1, f); q.c0 = Math.min(q.c0, c); q.c1 = Math.max(q.c1, c);
      g2.set(k, q);
    }
    return [...g2.values()].map((q) => ({ ...q, x0: xs[q.c0], x1: xs[q.c1 + 1], y0: ys[q.f0], y1: ys[q.f1 + 1] }));
  }

  // Contraste con el fondo de cada casilla: así da igual letra blanca sobre azul.
  function limpiar(f, r) {
    const gris = g(new cv.Mat()), W = f.cols, H = f.rows;
    cv.cvtColor(f, gris, cv.COLOR_RGBA2GRAY);
    const chico = g(new cv.Mat()), fondo = g(new cv.Mat());
    cv.resize(gris, chico, new cv.Size(Math.max(1, W >> 3), Math.max(1, H >> 3)), 0, 0, cv.INTER_AREA);
    cv.medianBlur(chico, chico, 15);
    cv.resize(chico, fondo, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
    const d = gris.data, b = fondo.data, sal = new Uint8Array(W * H).fill(255);
    const trozo = (x0, y0, x1, y1, propio) => {
      const hist = new Uint32Array(256);
      let n = 0, med = 0;
      if (propio) {
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[d[y * W + x]]++; n++; }
        for (let s = 0; med < 255 && (s += hist[med]) < n / 2;) med++;
      }
      const dif = new Uint32Array(256);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; dif[Math.abs(d[i] - (propio ? med : b[i]))]++; n += propio ? 0 : 1; }
      let tope = 255;
      for (let s = 0; tope > 0 && (s += dif[tope]) < n * 0.01;) tope--;
      const k = 255 / Math.max(70, tope);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = y * W + x, c = Math.abs(d[i] - (propio ? med : b[i])) * k;
        sal[i] = 255 - Math.min(255, c < 45 ? 0 : c);
      }
    };
    trozo(0, 0, W, H, false);
    if (r) {
      const X = r.xs.map(Math.round), Y = r.ys.map(Math.round);
      for (let j = 0; j + 1 < Y.length; j++) for (let i = 0; i + 1 < X.length; i++) trozo(X[i], Y[j], X[i + 1], Y[j + 1], true);
      const m = g(new cv.Mat());
      cv.bitwise_or(r.h, r.v, m);
      cv.dilate(m, m, g(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))));
      // Solo junto a las líneas de verdad: el borde de un texto claro también marca.
      const cerca = (l, n) => { const c = new Uint8Array(n); for (const q of l) for (let i = Math.max(0, Math.round(q) - 6); i <= Math.min(n - 1, q + 6); i++) c[i] = 1; return c; };
      const enX = cerca(r.xs, W), enY = cerca(r.ys, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((enX[x] || enY[y]) && m.data[y * W + x]) sal[y * W + x] = 255;
    }
    const uno = g(new cv.Mat(H, W, cv.CV_8UC1)), rgba = g(new cv.Mat());
    uno.data.set(sal);
    cv.cvtColor(uno, rgba, cv.COLOR_GRAY2RGBA);
    return rgba;
  }
}
