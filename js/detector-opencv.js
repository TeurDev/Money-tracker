/*
 * Detector de monedas con OpenCV.
 *
 * Contrato (cualquier otro detector, p. ej. YOLO, solo tiene que cumplir esto):
 *
 *   detectar(cv, { data, width, height })  ->  {
 *     ancho, alto,
 *     monedas: [{ x, y, r }],                 // seguras: se cuentan (verde)
 *     dudas:   [{ motivo, puntos: [[x, y]] }] // no se cuentan (rojo)
 *     error:   null | 'sin-bandeja' | 'vacia'
 *   }
 *
 * Regla de oro: ante la duda, rojo. Todo lo que destaca sobre la bandeja y no
 * queda explicado por una moneda clara se devuelve como duda, nunca se calla.
 */
(function (global) {
  'use strict';

  // Todos los valores que se pueden retocar con fotos reales están aquí.
  const AJUSTES = {
    bandejaMinima: 0.2,      // parte de la imagen que debe ocupar el fondo negro
    contrasteMinimo: 16,     // cuánto debe destacar una moneda sobre el fondo (0-255)
    radioMinimo: 0.006,      // radio mínimo de moneda, respecto al lado largo
    bordeVisible: 0.64,      // parte del contorno que debe verse para fiarse
    relleno: 0.93,           // parte del círculo que debe ser moneda
    separacion: 1.5,         // distancia mínima entre centros, en radios
    toleranciaTamano: 0.07,  // diferencia de tamaño máxima respecto a sus vecinas
    restoMinimo: 0.06,       // trozo sin explicar que ya cuenta como duda (en monedas)
  };

  const TAU = Math.PI * 2;
  const N_ANG = 72;
  const COS = Array.from({ length: N_ANG }, (_, i) => Math.cos((i * TAU) / N_ANG));
  const SEN = Array.from({ length: N_ANG }, (_, i) => Math.sin((i * TAU) / N_ANG));

  function detectar(cv, imagen, ajustes) {
    const A = Object.assign({}, AJUSTES, ajustes);
    const W = imagen.width, H = imagen.height, N = W * H;
    const basura = [];
    const g = (m) => (basura.push(m), m); // OpenCV no libera memoria solo
    const elipse = (radio) => {
      const k = Math.max(1, Math.round(radio)) * 2 + 1;
      return g(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k)));
    };
    const salida = (extra) => Object.assign(
      { ancho: W, alto: H, monedas: [], dudas: [], error: null }, extra);

    try {
      // 1. Brillo + color. El negro no tiene ninguno de los dos; una moneda de
      //    cobre muy oscurecida casi no brilla, pero conserva el tono marrón.
      const rgba = g(new cv.Mat(H, W, cv.CV_8UC4));
      rgba.data.set(imagen.data);
      cv.GaussianBlur(rgba, rgba, new cv.Size(5, 5), 0);
      const V = g(new cv.Mat(H, W, cv.CV_8UC1));
      for (let i = 0, j = 0, d = rgba.data, v = V.data; i < N; i++, j += 4) {
        const a = d[j], b = d[j + 1], c = d[j + 2];
        const max = a > b ? (a > c ? a : c) : (b > c ? b : c);
        const min = a < b ? (a < c ? a : c) : (b < c ? b : c);
        const s = max + max - min;
        v[i] = s > 255 ? 255 : s;
      }

      // 2. Bandeja: lo que queda dentro de la envolvente de la zona oscura.
      const zona = buscarBandeja(V);
      if (!zona) return salida({ error: 'sin-bandeja' });

      // 3. Restar el fondo local (la luz nunca es uniforme) y separar.
      const D = restarFondo(V);
      const corte = Math.max(A.contrasteMinimo, 0.5 * otsuEn(D.data, zona.data));
      const masc = g(new cv.Mat(H, W, cv.CV_8UC1));
      umbral(D, zona, corte, masc);
      cv.morphologyEx(masc, masc, cv.MORPH_OPEN, elipse(1));

      // 4. Tamaño típico de moneda en esta imagen.
      const R = radioTipico(masc);
      if (!R) return salida({ error: 'vacia' });
      taparHuecos(masc, 0.045 * Math.PI * R * R);

      // 5. Buscar círculos de ese tamaño y comprobar cada uno.
      const gx = g(new cv.Mat()), gy = g(new cv.Mat());
      cv.Sobel(V, gx, cv.CV_16S, 1, 0, 3);
      cv.Sobel(V, gy, cv.CV_16S, 0, 1, 3);
      const bordeMin = 8 * Math.max(5, corte * 0.22);

      let monedas = buscarCirculos(gx, gy, masc, R, bordeMin);
      const malTamano = quitarTamanoRaro(monedas, R);
      monedas = monedas.filter((m) => !malTamano.includes(m));

      // 6. Lo que sobra es duda. Una moneda pegada a un resto grande también.
      let resto = calcularResto(masc, monedas, R);
      const sobra = resto.data;
      const firmes = monedas.filter((m) => {
        let toca = 0;
        for (let k = 0; k < N_ANG; k++) {
          const x = Math.round(m.x + COS[k] * m.r * 1.16), y = Math.round(m.y + SEN[k] * m.r * 1.16);
          if (x >= 0 && y >= 0 && x < W && y < H && sobra[y * W + x]) toca++;
        }
        return toca / N_ANG < 0.22;
      });
      if (firmes.length !== monedas.length) resto = calcularResto(masc, firmes, R);

      // Red de seguridad: algo del tamaño de una moneda que apenas destaca.
      anadirDebiles(resto, D, zona, Math.max(12, corte * 0.4), firmes, R);

      const dudas = contornosDuda(resto, R, malTamano);
      return salida({
        monedas: firmes.map((m) => ({ x: m.x, y: m.y, r: m.r })),
        dudas,
        error: firmes.length || dudas.length ? null : 'vacia',
      });
    } finally {
      basura.forEach((m) => m.delete());
    }

    // ---------------------------------------------------------------------

    // Las vistas .data se piden una vez y fuera del bucle: pedirlas es lento, y
    // caducan si OpenCV reserva más memoria.
    function umbral(D, zona, corte, salida) {
      const d = D.data, z = zona.data, o = salida.data;
      for (let i = 0; i < N; i++) o[i] = z[i] && d[i] > corte ? 255 : 0;
    }

    // Con distancias: igual de rápido sea cual sea el radio.
    function adelgazar(m, radio) {
      const d = g(new cv.Mat());
      cv.distanceTransform(m, d, cv.DIST_L2, 5);
      const o = m.data, v = d.data32F;
      for (let i = 0; i < N; i++) o[i] = v[i] > radio ? 255 : 0;
    }
    function engordar(m, radio) {
      cv.bitwise_not(m, m); adelgazar(m, radio); cv.bitwise_not(m, m);
    }
    function abrir(m, radio) { adelgazar(m, radio); engordar(m, radio); }

    function buscarBandeja(V) {
      const e = 400 / Math.max(W, H);
      const peq = g(new cv.Mat()), osc = g(new cv.Mat());
      cv.resize(V, peq, new cv.Size(Math.round(W * e), Math.round(H * e)), 0, 0, cv.INTER_AREA);
      const t = cv.threshold(peq, osc, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
      // Bandeja vacía o casi: Otsu partiría el ruido del propio negro.
      if (t < 45) cv.threshold(peq, osc, 45, 255, cv.THRESH_BINARY_INV);
      cv.morphologyEx(osc, osc, cv.MORPH_OPEN, elipse(1));
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat());
      cv.findContours(osc, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      let mejor = null, area = 0;
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), a = cv.contourArea(c);
        if (a > area) { area = a; mejor = c; }
      }
      if (!mejor || area < A.bandejaMinima * peq.rows * peq.cols) return null;
      const hull = g(new cv.Mat());
      cv.convexHull(mejor, hull);
      const lista = g(new cv.MatVector()); lista.push_back(hull);
      const z = g(cv.Mat.zeros(peq.rows, peq.cols, cv.CV_8UC1));
      cv.drawContours(z, lista, 0, new cv.Scalar(255), cv.FILLED);
      const zona = g(new cv.Mat());
      cv.resize(z, zona, new cv.Size(W, H), 0, 0, cv.INTER_NEAREST);
      return zona;
    }

    function restarFondo(V) {
      const e = 200 / Math.max(W, H);
      const p = g(new cv.Mat());
      cv.resize(V, p, new cv.Size(Math.round(W * e), Math.round(H * e)), 0, 0, cv.INTER_AREA);
      cv.erode(p, p, elipse(14));
      cv.GaussianBlur(p, p, new cv.Size(31, 31), 0);
      const fondo = g(new cv.Mat()), D = g(new cv.Mat());
      cv.resize(p, fondo, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
      cv.subtract(V, fondo, D);
      return D;
    }

    function otsuEn(datos, zona) {
      const h = new Float64Array(256);
      let n = 0, suma = 0;
      for (let i = 0; i < N; i++) if (zona[i]) { h[datos[i]]++; n++; suma += datos[i]; }
      let w = 0, s = 0, mejor = 0, corte = 0;
      for (let t = 0; t < 256; t++) {
        w += h[t]; s += t * h[t];
        if (!w || w === n) continue;
        const dif = s / w - (suma - s) / (n - w), v = w * (n - w) * dif * dif;
        if (v > mejor) { mejor = v; corte = t; }
      }
      return corte;
    }

    function radioTipico(masc) {
      const minimo = A.radioMinimo * Math.max(W, H);
      const votos = []; // [radio, peso]
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat());
      const llena = g(cv.Mat.zeros(H, W, cv.CV_8UC1));
      cv.findContours(masc, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), a = cv.contourArea(c), r = Math.sqrt(a / Math.PI);
        if (r < minimo) continue;
        const per = cv.arcLength(c, true);
        if ((4 * Math.PI * a) / (per * per) > 0.8) votos.push([r, 2 * r]);
      }
      // Monedas que se tocan: el punto más interior de cada una también da su radio.
      const cerr = g(new cv.Mat()), dist = g(new cv.Mat()), max = g(new cv.Mat());
      cv.morphologyEx(masc, cerr, cv.MORPH_CLOSE, elipse(2));
      taparHuecos(cerr, Math.PI * minimo * minimo * 0.25);
      cv.distanceTransform(cerr, dist, cv.DIST_L2, 5);
      const lado = Math.round(minimo) * 2 + 1;
      cv.dilate(dist, max, g(cv.Mat.ones(lado, lado, cv.CV_8U)));
      const d = dist.data32F, m = max.data32F;
      for (let i = 0; i < N; i++) if (d[i] >= minimo && d[i] === m[i]) votos.push([d[i], d[i] * 0.5]);
      if (!votos.length) return 0;
      let mejor = 0, centro = 0;
      for (const [r] of votos) {
        let p = 0, s = 0;
        for (const [q, w] of votos) if (Math.abs(q / r - 1) < 0.06) { p += w; s += q * w; }
        if (p > mejor) { mejor = p; centro = s / p; }
      }
      return centro;
    }

    function taparHuecos(m, areaMax) {
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat());
      cv.findContours(m, cont, jer, cv.RETR_CCOMP, cv.CHAIN_APPROX_NONE);
      for (let i = 0; i < cont.size(); i++) {
        if (jer.data32S[i * 4 + 3] < 0) continue;
        const c = g(cont.get(i));
        if (cv.contourArea(c) < areaMax) cv.drawContours(m, cont, i, new cv.Scalar(255), cv.FILLED);
      }
    }

    function buscarCirculos(gx, gy, masc, R, bordeMin) {
      // Cada borde vota por los centros posibles, a la mitad de resolución.
      const w = W >> 1, h = H >> 1;
      const acum = g(cv.Mat.zeros(h, w, cv.CV_32FC1)), a = acum.data32F;
      let GX = gx.data16S, GY = gy.data16S, M = masc.data;
      const r0 = R * 0.9, r1 = R * 1.1, paso = Math.max(1, R * 0.03);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x, dx = GX[i], dy = GY[i];
        if (Math.abs(dx) + Math.abs(dy) < bordeMin) continue;
        if (!M[i] && !M[i - 1] && !M[i + 1] && !M[i - W] && !M[i + W]) continue;
        const mod = Math.hypot(dx, dy);
        if (mod < bordeMin) continue;
        const ux = dx / mod, uy = dy / mod;
        for (let r = r0; r <= r1; r += paso) for (let s = -1; s <= 1; s += 2) {
          const px = (x + s * ux * r) >> 1, py = (y + s * uy * r) >> 1;
          if (px >= 0 && py >= 0 && px < w && py < h) a[py * w + px] += s > 0 ? 1 : 0.5;
        }
      }
      cv.GaussianBlur(acum, acum, new cv.Size(0, 0), Math.max(1, R * 0.04));
      const pico = g(new cv.Mat());
      cv.dilate(acum, pico, elipse(R * 0.2));
      GX = gx.data16S; GY = gy.data16S; M = masc.data;
      let tope = 0;
      const ac = acum.data32F, pi = pico.data32F;
      for (let i = 0; i < ac.length; i++) if (ac[i] > tope) tope = ac[i];
      const cand = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = ac[y * w + x];
        if (v > tope * 0.12 && v === pi[y * w + x]) {
          if (M[y * 2 * W + x * 2]) cand.push(afinar(x * 2, y * 2));
        }
      }
      const buenos = cand
        .filter((c) => c.borde >= A.bordeVisible && c.relleno >= A.relleno)
        .sort((p, q) => q.borde * q.nitidez - p.borde * p.nitidez);
      const ok = [];
      for (const c of buenos) {
        if (ok.every((o) => Math.hypot(o.x - c.x, o.y - c.y) >= A.separacion * R)) ok.push(c);
      }
      return ok;

      function borde(cx, cy, r, salto) {
        let n = 0, s = 0;
        for (let k = 0; k < N_ANG; k += salto) {
          let mejor = 0;
          for (let t = -1; t <= 1; t++) {
            const q = r + t;
            const x = Math.round(cx + COS[k] * q), y = Math.round(cy + SEN[k] * q);
            if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
            const i = y * W + x, p = Math.abs(GX[i] * COS[k] + GY[i] * SEN[k]);
            if (p > mejor) mejor = p;
          }
          if (mejor > bordeMin) n++;
          s += Math.min(mejor, bordeMin * 6);
        }
        const total = N_ANG / salto;
        return [n / total, s / (total * bordeMin * 6)];
      }

      function afinar(x0, y0) {
        let m = { p: -1 };
        const probar = (x, y, r, salto) => {
          const [b, n] = borde(x, y, r, salto);
          if (b + n > m.p) m = { p: b + n, x, y, r, borde: b, nitidez: n };
        };
        const e = Math.max(1, R * 0.05);
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++)
          for (let r = R * 0.86; r <= R * 1.14; r += Math.max(1, R * 0.025)) probar(x0 + i * e, y0 + j * e, r, 3);
        for (let v = 0; v < 2; v++) {
          const b = m;
          if (!v) m = { p: -1 };
          for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++)
            probar(b.x + i, b.y + j, b.r + k * 0.6, 1);
        }
        let dentro = 0, total = 0;
        for (let k = 0; k < N_ANG; k += 2) for (const f of [0.2, 0.45, 0.65, 0.8, 0.92]) {
          const x = Math.round(m.x + COS[k] * m.r * f), y = Math.round(m.y + SEN[k] * m.r * f);
          total++;
          if (x >= 0 && y >= 0 && x < W && y < H && M[y * W + x]) dentro++;
        }
        // Una moneda cortada por el borde de la imagen no es segura.
        const fuera = Math.max(m.r - m.x, m.r - m.y, m.x + m.r - W, m.y + m.r - H) > m.r * 0.08;
        m.relleno = fuera ? 0 : dentro / total;
        return m;
      }
    }

    // Con el móvil algo inclinado, el tamaño cambia poco a poco a lo largo de la
    // bandeja: se ajusta un plano y solo se señalan las que se salen de él.
    function quitarTamanoRaro(ms, R) {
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

    function calcularResto(masc, ms, R) {
      const resto = g(masc.clone());
      for (const m of ms) cv.circle(resto, new cv.Point(Math.round(m.x), Math.round(m.y)),
        Math.round(m.r * 1.07), new cv.Scalar(0), cv.FILLED);
      cv.morphologyEx(resto, resto, cv.MORPH_OPEN, elipse(R * 0.1));
      // Fuera migas, brillos finos y motas sueltas.
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat());
      cv.findContours(resto, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      const una = Math.PI * R * R;
      const dist = g(new cv.Mat());
      cv.distanceTransform(resto, dist, cv.DIST_L2, 3);
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), a = cv.contourArea(c);
        const marco = cv.boundingRect(c);
        const pegada = ms.some((m) => Math.abs(cv.pointPolygonTest(c, new cv.Point(m.x, m.y), true)) < m.r * 1.35);
        // El canto de la bandeja: muy largo y muy fino.
        const canto = Math.max(marco.width, marco.height) > 5 * R && grosor(dist, marco) < 0.45 * R;
        const vale = canto ? false : pegada ? a > A.restoMinimo * una : a > 0.2 * una && grosor(dist, marco) > 0.4 * R;
        if (!vale) cv.drawContours(resto, cont, i, new cv.Scalar(0), cv.FILLED);
      }
      return resto;
    }

    function grosor(dist, c) {
      const d = dist.data32F;
      let max = 0;
      for (let y = c.y; y < c.y + c.height; y++) for (let x = c.x; x < c.x + c.width; x++) {
        const v = d[y * W + x];
        if (v > max) max = v;
      }
      return max;
    }

    function anadirDebiles(resto, D, zona, corteBajo, ms, R) {
      const m = g(new cv.Mat(H, W, cv.CV_8UC1));
      umbral(D, zona, corteBajo, m);
      for (const c of ms) cv.circle(m, new cv.Point(Math.round(c.x), Math.round(c.y)),
        Math.round(c.r * 1.12), new cv.Scalar(0), cv.FILLED);
      cv.morphologyEx(m, m, cv.MORPH_CLOSE, elipse(R * 0.1));
      abrir(m, R * 0.45);
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat());
      cv.findContours(m, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), a = cv.contourArea(c) / (Math.PI * R * R);
        // Más grande que un montón razonable es un brillo de la bandeja.
        if (a > 0.45 && a < 6) cv.drawContours(resto, cont, i, new cv.Scalar(255), cv.FILLED);
      }
    }

    function contornosDuda(resto, R, malTamano) {
      const gordo = g(new cv.Mat());
      resto.copyTo(gordo);
      engordar(gordo, R * 0.2);
      const cont = g(new cv.MatVector()), jer = g(new cv.Mat());
      cv.findContours(gordo, cont, jer, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      const dudas = [];
      for (let i = 0; i < cont.size(); i++) {
        const c = g(cont.get(i)), s = g(new cv.Mat());
        cv.approxPolyDP(c, s, R * 0.05, true);
        const puntos = [];
        for (let k = 0; k < s.rows; k++) puntos.push([s.data32S[k * 2], s.data32S[k * 2 + 1]]);
        const rara = malTamano.some((m) => cv.pointPolygonTest(c, new cv.Point(m.x, m.y), false) >= 0);
        dudas.push({ motivo: rara ? 'tamano' : 'forma', puntos });
      }
      return dudas;
    }
  }

  global.detectar = detectar;
  if (typeof module === 'object' && module.exports) module.exports = { detectar, AJUSTES };
})(typeof self !== 'undefined' ? self : globalThis);
