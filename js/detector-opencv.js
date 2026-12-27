/*
 * Detector de monedas con OpenCV.
 *
 * Contrato (cualquier otro detector, p. ej. YOLO, solo tiene que cumplir esto):
 *
 *   detectar(cv, { data, width, height })  ->  {
 *     ancho, alto,
 *     monedas: [{ x, y, r }],                 // seguras: se cuentan (verde)
 *     dudas:   [{ motivo, puntos: [[x, y]] }] // no se cuentan (rojo)
 *     error:   null | 'vacia'
 *   }
 *
 * No se fía del brillo ni del color del fondo, que cambian con la luz y la
 * textura. Busca formas redondas: un punto es el centro de una moneda si, mirando
 * en todas direcciones, hay un borde a la misma distancia. Ante la duda, rojo.
 */
(function (global) {
  'use strict';

  // Todos los valores que se pueden retocar con fotos reales están aquí.
  const AJUSTES = {
    radioMinimo: 0.0135,     // radio de moneda más pequeño y más grande que se
    radioMaximo: 0.12,       //   busca, respecto al lado largo de la imagen
    bordeSeguro: 0.68,       // parte del contorno que debe verse para contarla
    bordeDuda: 0.45,         // con menos que eso, ni siquiera es una duda
    contrasteMinimo: 7,      // diferencia mínima entre moneda y alrededores (0-255)
    separacion: 1.5,         // distancia mínima entre centros, en radios
    toleranciaTamano: 0.08,  // diferencia de tamaño máxima respecto a sus vecinas
    ruido: 1.5,              // cuánto debe superar un borde a la textura del fondo
  };

  const N_ANG = 48;
  const COS = Array.from({ length: N_ANG }, (_, i) => Math.cos((i * 2 * Math.PI) / N_ANG));
  const SEN = Array.from({ length: N_ANG }, (_, i) => Math.sin((i * 2 * Math.PI) / N_ANG));
  const PASO = 1.25; // entre un tamaño buscado y el siguiente
  const Q = 13;      // radio, en píxeles, al que se reduce cada tamaño para buscarlo

  function detectar(cv, imagen, ajustes) {
    const A = Object.assign({}, AJUSTES, ajustes);
    const W = imagen.width, H = imagen.height, LARGO = Math.max(W, H);
    const basura = [];
    const g = (m) => (basura.push(m), m); // OpenCV no libera memoria solo
    const salida = (extra) => Object.assign(
      { ancho: W, alto: H, monedas: [], dudas: [], error: null }, extra);
    const niveles = new Map();
    const R0 = A.radioMinimo * LARGO;

    try {
      const foto = g(new cv.Mat(H, W, cv.CV_8UC4));
      foto.data.set(imagen.data);

      // 1. Buscar discos de todos los tamaños razonables.
      let discos = [];
      for (let k = 0; R0 * PASO ** k <= A.radioMaximo * LARGO; k++) {
        const n = nivel(k);
        for (const c of buscar(n, Q, 0.88, 1.13, 160, 0.76)) {
          const m = medir({ x: c.x / n.e, y: c.y / n.e, r: c.r / n.e }, k - 3, 0.8, 1.22);
          if (m && m.borde >= 0.8) discos.push(m);
        }
      }
      discos = quitarInteriores(discos);

      // 2. El tamaño que más se repite es el de las monedas de la bandeja.
      const R = tamanoComun(discos);
      if (!R) return salida({ error: 'vacia' });

      // 3. Volver a mirar con más detalle, solo a ese tamaño.
      const kFino = Math.round(Math.log(R / R0) / Math.log(PASO)) - 3;
      const nf = nivel(kFino);
      let todos = buscar(nf, R * nf.e, 0.89, 1.11, 900, A.bordeDuda * 0.9)
        .map((c) => medir({ x: c.x / nf.e, y: c.y / nf.e, r: c.r / nf.e }, kFino, 0.84, 1.16, true))
        .filter(Boolean);
      const px = pequena(foto, R);
      todos.sort((a, b) => b.borde * b.fuerza - a.borde * a.fuerza);

      let monedas = [];
      for (const c of todos) {
        if (c.borde < A.bordeSeguro || cortada(c)) continue;
        if (monedas.every((o) => dist(o, c) >= A.separacion * R)) monedas.push(c);
      }
      // Un nudo de la madera puede ser redondo, pero no destaca como una moneda.
      const claras = monedas.filter((c) => c.borde >= 0.9);
      const mitad = (l) => l.sort((a, b) => a - b)[l.length >> 1] || 0;
      const fuerzaNormal = mitad(claras.map((c) => c.fuerza));
      const contrasteNormal = mitad(claras.map((c) => contraste(px, c, monedas)).filter((v) => v < 255));
      const marcada = (c, parte) => c.fuerza >= parte * fuerzaNormal;
      const candidatas = monedas;
      monedas = monedas.filter((c) => marcada(c, 0.33)
        && contraste(px, c, candidatas) >= Math.max(A.contrasteMinimo, 0.25 * contrasteNormal));
      const raras = tamanoRaro(monedas, R);
      monedas = monedas.filter((m) => !raras.includes(m));

      // 4. Dudas: discos de otro tamaño, contornos a medias y bultos sin explicar.
      const dudas = raras.map((c) => ({ ...c, motivo: 'tamano' }));
      const fondo = quitarFondo(px, monedas), muestras = colores(px, monedas);
      const libre = (c, min, motivo) => {
        const u = restante(px, fondo, c, monedas);
        return u.parte >= min && u.distinta >= 0.6
          && parecido(px, muestras, c, monedas, motivo) >= 0.6;
      };
      for (const c of discos) {
        const t = c.r / R;
        if (t > 0.55 && t < 1.7 && Math.abs(t - 1) > A.toleranciaTamano && c.borde > 0.85 && marcada(c, 0.3)
          && monedas.every((m) => dist(m, c) > 0.75 * (m.r + c.r))
          && dudas.every((m) => dist(m, c) > 0.6 * R) && !cortada(c) && libre(c, 0.7, 'tamano')
          && cierre(px, c, monedas) > 0.85) {
          dudas.push({ ...c, motivo: 'tamano' });
        }
      }
      for (const c of todos) {
        if (c.borde < A.bordeDuda || !marcada(c, 0.2)) continue;
        if (monedas.some((m) => dist(m, c) < 0.3 * R) || dudas.some((d) => dist(d, c) < 0.6 * R)) continue;
        if (libre(c, 0.2, 'forma') && cierre(px, c, monedas) >= 0.8) dudas.push({ ...c, motivo: 'forma' });
      }
      for (const b of bultos(px, fondo, monedas, R)) {
        if (dudas.every((d) => dist(d, b) > 1.2 * R) && libre(b, 0.5, 'tamano')
          && cierre(px, b, monedas) >= 0.8) dudas.push({ ...b, motivo: 'forma' });
      }

      // Una moneda encimada con una duda no es segura: todo el montón en rojo.
      const firmes = [];
      for (const m of monedas) {
        if (asoma(px, muestras, m, monedas)
          || dudas.some((d) => !d.arrastrada && d.motivo === 'forma' && dist(d, m) < 1.5 * R)) {
          dudas.push({ ...m, motivo: 'forma', arrastrada: true });
        } else firmes.push(m);
      }

      return salida({
        monedas: firmes.map((m) => ({ x: m.x, y: m.y, r: m.r })),
        dudas: contornos(dudas, R),
        error: firmes.length || dudas.length ? null : 'vacia',
      });
    } finally {
      basura.forEach((m) => m.delete());
    }

    // --- Bordes a distintas escalas ----------------------------------------
    // En cada nivel las monedas de cierto radio miden siempre unos pocos píxeles.
    // Reducir la imagen promedia la textura del fondo y deja los contornos.

    function nivel(k) {
      const e = Math.min(1, Q / (R0 * PASO ** k));
      const clave = e.toFixed(4);
      if (niveles.has(clave)) return niveles.get(clave);
      const w = Math.round(W * e), h = Math.round(H * e), n = w * h;
      const p = new cv.Mat(), sx = new cv.Mat(), sy = new cv.Mat();
      cv.resize(foto_(), p, new cv.Size(w, h), 0, 0, cv.INTER_AREA);
      cv.GaussianBlur(p, p, new cv.Size(3, 3), 0);
      cv.Sobel(p, sx, cv.CV_16S, 1, 0, 3);
      cv.Sobel(p, sy, cv.CV_16S, 0, 1, 3);
      const X = sx.data16S, Y = sy.data16S;
      const gx = new Float32Array(n), gy = new Float32Array(n), mod = new Float32Array(n);
      const hist = new Uint32Array(1024);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        // El canal de color con el borde más marcado.
        let c = j, m = X[j] * X[j] + Y[j] * Y[j];
        for (let q = j + 1; q < j + 3; q++) {
          const v = X[q] * X[q] + Y[q] * Y[q];
          if (v > m) { m = v; c = q; }
        }
        gx[i] = X[c] / 8; gy[i] = Y[c] / 8; mod[i] = Math.sqrt(m) / 8;
        hist[Math.min(1023, (mod[i] * 8) | 0)]++;
      }
      p.delete(); sx.delete(); sy.delete();
      let suma = 0, q = 0;
      while (suma < n / 2) suma += hist[q++];
      const r = { e, w, h, gx, gy, mod, corte: Math.max(2, (A.ruido * q) / 8) };
      niveles.set(clave, r);
      return r;
    }
    function foto_() { return basura[0]; }

    // Parte del contorno con un borde bien orientado, y lo marcado que es.
    function contorno(n, x, y, r, salto, fino) {
      const { w, h, gx, gy, mod, corte } = n;
      let hay = 0, fuerza = 0;
      for (let k = 0; k < N_ANG; k += salto) {
        let mejor = 0;
        for (let t = -1; t <= 1; t++) {
          const X = Math.round(x + COS[k] * (r + t)), Y = Math.round(y + SEN[k] * (r + t));
          if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
          const i = Y * w + X, m = mod[i];
          if (m <= corte) continue;
          const a = Math.abs(gx[i] * COS[k] + gy[i] * SEN[k]);
          if (a <= 0.88 * m) continue;
          // Para medir cuenta más el borde que cae justo en el radio pedido.
          const v = Math.min(a, 40) * (fino && t ? 0.5 : 1);
          if (v > mejor) mejor = v;
        }
        if (mejor) { hay++; fuerza += mejor; }
      }
      return [(hay * salto) / N_ANG, (fuerza * salto) / N_ANG];
    }

    // Cada borde vota por los centros posibles; los más votados se comprueban.
    function buscar(n, q, b0, b1, maximo, minimo) {
      const { w, h, gx, gy, mod, corte } = n;
      const votos = new cv.Mat(h, w, cv.CV_32FC1, new cv.Scalar(0)), pico = new cv.Mat();
      const v = votos.data32F;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x, m = mod[i];
        if (m <= corte) continue;
        const ux = gx[i] / m, uy = gy[i] / m;
        for (let r = q * b0; r <= q * b1; r++) for (let s = -1; s <= 1; s += 2) {
          const X = Math.round(x + s * ux * r), Y = Math.round(y + s * uy * r);
          if (X >= 0 && Y >= 0 && X < w && Y < h) v[Y * w + X]++;
        }
      }
      cv.GaussianBlur(votos, votos, new cv.Size(0, 0), Math.max(1, q * 0.06));
      const lado = Math.round(q * 0.22) * 2 + 1, nucleo = cv.Mat.ones(lado, lado, cv.CV_8U);
      cv.dilate(votos, pico, nucleo);
      const a = votos.data32F, b = pico.data32F, puntos = [];
      for (let i = 0; i < a.length; i++) if (a[i] === b[i] && a[i] > 0.8) puntos.push([a[i], i]);
      votos.delete(); pico.delete(); nucleo.delete();
      puntos.sort((p, r) => r[0] - p[0]);
      const res = [];
      for (const [, i] of puntos.slice(0, maximo)) {
        const x0 = i % w, y0 = (i / w) | 0, e = Math.max(1, q * 0.06);
        let m = { p: -1 }, vistazo = 0;
        for (let r = q * b0; r <= q * b1 + 0.01; r += Math.max(1.5, q * 0.08)) {
          vistazo = Math.max(vistazo, contorno(n, x0, y0, r, 4)[0]);
        }
        if (vistazo < minimo * 0.6) continue; // descartar pronto lo que no promete
        for (let r = q * b0; r <= q * b1 + 0.01; r += Math.max(0.8, q * 0.04)) {
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const [hay, f] = contorno(n, x0 + dx * e, y0 + dy * e, r, 2);
            if (hay + f / 200 > m.p) m = { p: hay + f / 200, borde: hay, x: x0 + dx * e, y: y0 + dy * e, r };
          }
        }
        if (m.borde >= minimo) res.push(m);
      }
      return res;
    }

    // Afina centro y radio con más resolución. De varios anillos concéntricos
    // (relieve, borde interior de las de 1 y 2 €) se queda con el de fuera.
    function medir(c, k, b0, b1, aFondo) {
      const n = nivel(k), e = n.e;
      let x = c.x * e, y = c.y * e, r = c.r * e, m = null;
      for (let v = 0; v < 2; v++) {
        const paso = v ? 0.5 : Math.max(1, r * 0.05);
        const anillos = [];
        for (let q = v ? r - 1.5 : r * b0; q <= (v ? r + 1.5 : r * b1); q += v ? 0.5 : Math.max(0.7, r * 0.025)) {
          let mejor = null;
          const m0 = v || aFondo ? 2 : 1;
          for (let i = -m0; i <= m0; i++) for (let j = -m0; j <= m0; j++) {
            const [hay, f] = contorno(n, x + i * paso, y + j * paso, q, v ? 1 : 2, true);
            const p = hay * 20 + f;
            if (!mejor || p > mejor.p) mejor = { p, borde: hay, fuerza: f, x: x + i * paso, y: y + j * paso, r: q };
          }
          anillos.push(mejor);
        }
        const tope = Math.max(...anillos.map((a) => a.p));
        if (v) m = anillos.find((a) => a.p === tope);
        else {
          // El máximo local más exterior que siga siendo fuerte.
          for (let i = anillos.length - 1; i >= 0 && !m; i--) {
            const a = anillos[i];
            if (a.p >= 0.8 * tope && a.p >= (anillos[i - 1]?.p ?? 0) && a.p >= (anillos[i + 1]?.p ?? 0)) m = a;
          }
        }
        if (!m) return null;
        x = m.x; y = m.y; r = m.r;
      }
      return { x: x / e, y: y / e, r: r / e, borde: m.borde, fuerza: m.fuerza };
    }

    // --- Elegir ------------------------------------------------------------

    function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
    function cortada(c) {
      return Math.max(c.r - c.x, c.r - c.y, c.x + c.r - W, c.y + c.r - H) > c.r * 0.08;
    }

    // Los dibujos de una moneda también forman círculos: fuera los que caen dentro
    // de otro disco mejor, y las repeticiones del mismo.
    function quitarInteriores(ds) {
      const valor = (d) => d.borde ** 3 * d.fuerza * Math.sqrt(d.r);
      const orden = ds.map((d) => ({ ...d, valor: valor(d) })).sort((a, b) => b.valor - a.valor);
      const ok = [];
      for (const d of orden) {
        if (ok.every((o) => dist(o, d) > Math.max(o.r, d.r) * 0.85)) ok.push(d);
      }
      return ok;
    }

    function tamanoComun(ds) {
      let mejor = 0, R = 0;
      for (const a of ds) {
        let peso = 0, suma = 0;
        for (const b of ds) if (Math.abs(b.r / a.r - 1) < 0.08) {
          const p = b.borde ** 4 * b.fuerza * b.r * b.r;
          peso += p; suma += p * b.r;
        }
        if (peso > mejor) { mejor = peso; R = suma / peso; }
      }
      return R;
    }

    // Con el móvil algo inclinado, el tamaño cambia poco a poco a lo largo de la
    // bandeja: se ajusta un plano y solo se señalan las que se salen de él.
    function tamanoRaro(ms, R) {
      if (ms.length < 4) return ms.filter((m) => Math.abs(m.r / R - 1) > A.toleranciaTamano);
      const mediana = ms.map((m) => m.r).sort((a, b) => a - b)[ms.length >> 1];
      let pl = [mediana, 0, 0];
      const espera = (m) => pl[0] + (pl[1] * (m.x - W / 2)) / W + (pl[2] * (m.y - H / 2)) / H;
      if (ms.length >= 12) for (let v = 0; v < 4; v++) {
        const tol = [0.13, 0.08, 0.06, 0.05][v];
        const us = ms.filter((m) => Math.abs(m.r / espera(m) - 1) < tol);
        if (us.length < 10) break;
        const n = resolver(us.map((m) => [1, (m.x - W / 2) / W, (m.y - H / 2) / H, m.r]), us.length * 0.02);
        if (n) pl = n;
      }
      return ms.filter((m) => Math.abs(m.r / espera(m) - 1) > A.toleranciaTamano);
    }

    function resolver(filas, lambda) { // mínimos cuadrados 3x3
      const a = [[0, 0, 0, 0], [0, lambda, 0, 0], [0, 0, lambda, 0]];
      for (const f of filas) for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) a[i][j] += f[i] * f[j];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(a[i][i]) < 1e-9) return null;
        for (let k = 0; k < 3; k++) if (k !== i) {
          const q = a[k][i] / a[i][i];
          for (let j = i; j < 4; j++) a[k][j] -= q * a[i][j];
        }
      }
      return [0, 1, 2].map((i) => a[i][3] / a[i][i]);
    }

    // --- Moneda frente a fondo ---------------------------------------------
    // Imagen muy reducida (8 píxeles por radio): solo quedan los colores medios.

    function pequena(foto, R) {
      const e = Math.min(1, 8 / R), p = g(new cv.Mat());
      cv.resize(foto, p, new cv.Size(Math.round(W * e), Math.round(H * e)), 0, 0, cv.INTER_AREA);
      cv.GaussianBlur(p, p, new cv.Size(3, 3), 0);
      return { e, w: p.cols, h: p.rows, d: new Uint8Array(p.data) };
    }

    function contraste(px, c, ms) {
      const x = c.x * px.e, y = c.y * px.e, r = c.r * px.e;
      const cerca = ms.filter((m) => m !== c && dist(m, c) < 2.6 * c.r);
      let mejores = [];
      for (let k = 0; k < N_ANG; k += 2) {
        const fx = x + COS[k] * r * 1.28, fy = y + SEN[k] * r * 1.28;
        if (cerca.some((m) => Math.hypot(m.x * px.e - fx, m.y * px.e - fy) < m.r * px.e * 1.1)) continue;
        const a = color(px, x + COS[k] * r * 0.72, y + SEN[k] * r * 0.72), b = color(px, fx, fy);
        if (a && b) mejores.push(Math.max(...[0, 1, 2].map((q) => Math.abs(a[q] - b[q]))));
      }
      if (mejores.length < 5) return 255; // rodeada de monedas: no hay fondo que mirar
      return mejores.sort((a, b) => a - b)[Math.floor(mejores.length * 0.35)];
    }

    // Una moneda está cerrada: en cada dirección, o se ve su borde, o cambia el
    // color, o la tapa otra. La esquina de una bandeja, en cambio, está abierta.
    function cierre(px, c, ms) {
      const n = nivel(Math.round(Math.log(c.r / R0) / Math.log(PASO)) - 2), corteColor = A.contrasteMinimo * 2;
      let ok = 0;
      for (let k = 0; k < N_ANG; k++) {
        const x = c.x + COS[k] * c.r, y = c.y + SEN[k] * c.r;
        if (ms.some((m) => dist(m, c) > 0.2 * m.r && Math.hypot(m.x - x, m.y - y) < m.r * 1.04)) { ok++; continue; }
        const a = color(px, (c.x + COS[k] * c.r * 0.7) * px.e, (c.y + SEN[k] * c.r * 0.7) * px.e);
        const b = color(px, (c.x + COS[k] * c.r * 1.3) * px.e, (c.y + SEN[k] * c.r * 1.3) * px.e);
        if (a && b && Math.max(...[0, 1, 2].map((q) => Math.abs(a[q] - b[q]))) > corteColor) { ok++; continue; }
        if (bordeEn(n, c, k)) ok++;
      }
      return ok / N_ANG;
    }

    function bordeEn(n, c, k) {
      for (let t = -1; t <= 1; t++) {
        const X = Math.round(c.x * n.e + COS[k] * (c.r * n.e + t)), Y = Math.round(c.y * n.e + SEN[k] * (c.r * n.e + t));
        if (X < 0 || Y < 0 || X >= n.w || Y >= n.h) continue;
        const i = Y * n.w + X;
        if (n.mod[i] > n.corte && Math.abs(n.gx[i] * COS[k] + n.gy[i] * SEN[k]) > 0.88 * n.mod[i]) return true;
      }
      return false;
    }

    // Otra moneda que asoma por debajo: una franja pegada a esta que se parece
    // más a una moneda que al fondo (una sombra no lo hace).
    function asoma(px, muestras, c, ms) {
      const cerca = vecinas(muestras, c);
      let n = 0;
      for (let k = 0; k < N_ANG; k++) {
        const x = c.x + COS[k] * c.r * 1.2, y = c.y + SEN[k] * c.r * 1.2;
        if (ms.some((m) => m !== c && Math.hypot(m.x - x, m.y - y) < m.r * 1.2)) continue;
        const a = color(px, x * px.e, y * px.e);
        if (!a) continue;
        if (cerca.fondos.some((b) => esSombra(a, b))) continue;
        const [aMoneda, alFondo] = distancias(cerca, a);
        if (alFondo > 12 && aMoneda < 0.6 * alFondo) n++;
      }
      return n / N_ANG > 0.16;
    }

    // Una sombra es el mismo color del fondo, pero más oscuro.
    function esSombra(a, b) {
      const k = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.max(1, b[0] ** 2 + b[1] ** 2 + b[2] ** 2);
      return k < 1.05 && Math.hypot(...a.map((v, q) => v - k * b[q])) < 5 + 0.12 * Math.hypot(...a);
    }

    // Las monedas ya reconocidas enseñan de qué color son ellas y su bandeja.
    function colores(px, ms) {
      return ms.map((c) => {
        const dentro = [], fuera = [];
        for (let k = 0; k < N_ANG; k += 3) {
          for (const f of [0.35, 0.7]) {
            const a = color(px, (c.x + COS[k] * c.r * f) * px.e, (c.y + SEN[k] * c.r * f) * px.e);
            if (a) dentro.push(a);
          }
          const x = c.x + COS[k] * c.r * 1.32, y = c.y + SEN[k] * c.r * 1.32;
          if (ms.some((m) => m !== c && Math.hypot(m.x - x, m.y - y) < m.r * 1.15)) continue;
          const b = color(px, x * px.e, y * px.e);
          if (b) fuera.push(b);
        }
        const mediana = [0, 1, 2].map((q) => fuera.map((v) => v[q]).sort((a, b) => a - b)[fuera.length >> 1]);
        return { x: c.x, y: c.y, dentro, fondo: fuera.length > 3 ? mediana : null };
      });
    }
    function vecinas(muestras, c) {
      const orden = muestras.map((m) => [dist(m, c), m]).sort((a, b) => a[0] - b[0]).map((v) => v[1]);
      return { dentro: orden.slice(0, 6).flatMap((m) => m.dentro), fondos: orden.filter((m) => m.fondo).slice(0, 8).map((m) => m.fondo) };
    }
    function distancias(v, a) {
      const lejos = (l) => l.reduce((d, b) => Math.min(d, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), 1e3);
      return [lejos(v.dentro), lejos(v.fondos)];
    }
    // Parte visible del disco que parece moneda (o, al menos, que no es bandeja).
    function parecido(px, muestras, c, ms, motivo) {
      const v = vecinas(muestras, c);
      if (!v.fondos.length) return 1;
      let n = 0, total = 0;
      for (let k = 0; k < N_ANG; k += 2) for (const f of [0.25, 0.5, 0.75]) {
        const x = c.x + COS[k] * c.r * f, y = c.y + SEN[k] * c.r * f;
        if (ms.some((m) => Math.hypot(m.x - x, m.y - y) < m.r * 1.08)) continue;
        const a = color(px, x * px.e, y * px.e);
        if (!a) continue;
        total++;
        const [aMoneda, alFondo] = distancias(v, a);
        if (motivo === 'forma' ? aMoneda < alFondo : alFondo > 14) n++;
      }
      return total ? n / total : 0;
    }

    function color(px, x, y) {
      const X = Math.round(x), Y = Math.round(y);
      if (X < 0 || Y < 0 || X >= px.w || Y >= px.h) return null;
      const i = (Y * px.w + X) * 4;
      return [px.d[i], px.d[i + 1], px.d[i + 2]];
    }

    // Marca lo que se distingue del fondo que tiene alrededor, sin contar lo que
    // ya es una moneda.
    function quitarFondo(px, ms) {
      const { w, h, d, e } = px, n = w * h;
      const tapa = g(new cv.Mat(h, w, cv.CV_8UC1, new cv.Scalar(1)));
      for (const m of ms) cv.circle(tapa, new cv.Point(Math.round(m.x * e), Math.round(m.y * e)),
        Math.ceil(m.r * e * 1.12), new cv.Scalar(0), cv.FILLED);
      const pesos = g(new cv.Mat(h, w, cv.CV_32FC4)), pd = pesos.data32F, t = tapa.data;
      for (let i = 0; i < n; i++) {
        for (let q = 0; q < 3; q++) pd[i * 4 + q] = t[i] ? d[i * 4 + q] : 0;
        pd[i * 4 + 3] = t[i];
      }
      const s = g(new cv.Mat());
      cv.GaussianBlur(pesos, s, new cv.Size(0, 0), 20);
      const f = g(new cv.Mat(h, w, cv.CV_8UC3)), fd = f.data, sd = s.data32F;
      for (let i = 0; i < n; i++) for (let q = 0; q < 3; q++) {
        fd[i * 3 + q] = t[i] ? d[i * 4 + q] : sd[i * 4 + q] / Math.max(1e-3, sd[i * 4 + 3]);
      }
      const med = g(new cv.Mat());
      cv.medianBlur(f, med, 61); // mediana: un montón no arrastra el fondo hacia su color
      const md = med.data, dif = new Float32Array(n);
      for (let i = 0; i < n; i++) for (let q = 0; q < 3; q++) {
        dif[i] = Math.max(dif[i], Math.abs(d[i * 4 + q] - md[i * 3 + q]));
      }
      // Cuánto se distinguen aquí las monedas buenas, para tener una referencia.
      const cs = ms.map((m) => {
        const i = Math.round(m.y * e) * w + Math.round(m.x * e);
        return dif[i];
      }).sort((a, b) => a - b);
      const corte = Math.max(11, cs.length ? cs[cs.length >> 2] * 0.35 : 14);
      return { dif, corte, tapa: t.slice() };
    }

    function restante(px, fondo, c, ms) {
      const x = c.x * px.e, y = c.y * px.e, r = c.r * px.e * 0.9;
      let total = 0, libres = 0, distintas = 0;
      for (let Y = Math.ceil(y - r); Y <= y + r; Y++) for (let X = Math.ceil(x - r); X <= x + r; X++) {
        if ((X - x) ** 2 + (Y - y) ** 2 > r * r) continue;
        total++;
        if (X < 0 || Y < 0 || X >= px.w || Y >= px.h) continue;
        const i = Y * px.w + X;
        if (!fondo.tapa[i]) continue;
        libres++;
        if (fondo.dif[i] > fondo.corte) distintas++;
      }
      return { parte: libres / total, distinta: libres ? distintas / libres : 0 };
    }

    // Red de seguridad: algo compacto, del tamaño de una moneda, que se distingue
    // del fondo aunque no se le haya visto forma redonda.
    function bultos(px, fondo, ms, R) {
      const { w, h, e } = px, r = R * e;
      const m = g(new cv.Mat(h, w, cv.CV_8UC1)), o = m.data;
      for (let i = 0; i < w * h; i++) o[i] = fondo.tapa[i] && fondo.dif[i] > fondo.corte ? 255 : 0;
      const k = Math.round(r * 0.5) * 2 + 1;
      cv.morphologyEx(m, m, cv.MORPH_OPEN, g(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k))));
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat()), res = [];
      cv.findContours(m, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), caja = cv.boundingRect(c), a = cv.contourArea(c) / (Math.PI * r * r);
        const lados = [caja.width, caja.height].map((v) => v / (2 * r));
        const toca = caja.x < 2 || caja.y < 2 || caja.x + caja.width > w - 2 || caja.y + caja.height > h - 2;
        const casco = g(new cv.Mat());
        cv.convexHull(c, casco);
        const lleno = cv.contourArea(c) / Math.max(1, cv.contourArea(casco));
        if (a > 0.45 && a < 3 && !toca && lleno > 0.85 && Math.min(...lados) > 0.6 && Math.max(...lados) < 2.2) {
          res.push({ x: (caja.x + caja.width / 2) / e, y: (caja.y + caja.height / 2) / e, r: (Math.max(caja.width, caja.height) / 2) / e });
        }
      }
      return res;
    }

    function contornos(ds, R) {
      if (!ds.length) return [];
      const m = g(new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0)));
      for (const d of ds) cv.circle(m, new cv.Point(Math.round(d.x), Math.round(d.y)),
        Math.round(d.r + R * 0.12), new cv.Scalar(255), cv.FILLED);
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat()), res = [];
      cv.findContours(m, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), s = g(new cv.Mat()), puntos = [];
        cv.approxPolyDP(c, s, R * 0.04, true);
        const v = s.data32S;
        for (let k = 0; k < s.rows; k++) puntos.push([v[k * 2], v[k * 2 + 1]]);
        const dentro = ds.filter((d) => cv.pointPolygonTest(c, new cv.Point(d.x, d.y), false) >= 0);
        res.push({ motivo: dentro.every((d) => d.motivo === 'tamano') ? 'tamano' : 'forma', puntos });
      }
      return res;
    }
  }

  global.detectar = detectar;
  if (typeof module === 'object' && module.exports) module.exports = { detectar, AJUSTES };
})(typeof self !== 'undefined' ? self : globalThis);
