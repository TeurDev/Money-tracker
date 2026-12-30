/*
 * Detector de monedas con OpenCV.
 *
 * Contrato (cualquier otro detector, p. ej. YOLO, solo tiene que cumplir esto):
 *
 *   detectar(cv, { data, width, height }, { moneda, referencia, catalogo })  ->  {
 *     ancho, alto,
 *     monedas:    [{ x, y, r }],   // seguras: se cuentan
 *     dudas:      [{ x, y, r, motivo, parece, metal }],   // no se cuentan
 *     referencia: { x, y, r } | null,            // no se cuenta (azul)
 *     comprobado: true | false,                  // ¿se ha podido verificar el tipo?
 *     regla:      '1e' | '2e' | null,            // si se midió con otra que había a la vista
 *     error:      null | 'vacia'
 *   }
 *   motivo: 'color' | 'tamano' | 'forma' (encimada o poco clara) |
 *           'cortada' (por el borde de la imagen) | 'ajena' (no parece de euro).
 *   parece: id de la moneda, o null.
 *   metal: 'cobre' | 'oro' | 'quemada' (tapada por un reflejo) | ... | undefined.
 *
 * Cómo decide:
 *   1. Busca formas redondas: un punto es el centro de una moneda si, mirando en
 *      todas direcciones, hay un borde a la misma distancia.
 *   2. Mira el color: cobre, dorado, o dos metales (1 y 2 euros).
 *   3. Mide. La moneda de referencia dice cuántos píxeles son un milímetro.
 *   4. Solo es verde lo que coincide con la moneda elegida. Ante la duda, rojo.
 *   5. Donde la luz engaña al color (un foco, una luz azul, una sombra), decide el
 *      tamaño, y solo si casi todas las demás son ya de la elegida.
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
    toleranciaTamano: 0.075, // diferencia de tamaño máxima respecto a lo esperado
    dorada: 0,               // tono (ver "metal"): por debajo es dorada, por encima
    cobriza: 0.03,           //   del otro es cobre; en medio, no se sabe
    plateado: 0.22,          // calidez máxima de una moneda toda plateada
    aval: 0.04,              // con luz rara, diferencia de tamaño máxima con las demás
    ruido: 1.5,              // cuánto debe superar un borde a la textura del fondo
  };

  const N_ANG = 48;
  const COS = Array.from({ length: N_ANG }, (_, i) => Math.cos((i * 2 * Math.PI) / N_ANG));
  const SEN = Array.from({ length: N_ANG }, (_, i) => Math.sin((i * 2 * Math.PI) / N_ANG));
  const PASO = 1.25; // entre un tamaño buscado y el siguiente
  const Q = 13;      // radio, en píxeles, al que se reduce cada tamaño para buscarlo

  function detectar(cv, imagen, opciones) {
    const { moneda, referencia = null, catalogo, ajustes } = opciones;
    const A = Object.assign({}, AJUSTES, ajustes);
    const elegida = catalogo.find((m) => m.id === moneda);
    const bimetal = (id) => id === '1e' || id === '2e';
    const W = imagen.width, H = imagen.height, LARGO = Math.max(W, H);
    const basura = [];
    const g = (m) => (basura.push(m), m); // OpenCV no libera memoria solo
    const salida = (extra) => Object.assign(
      { ancho: W, alto: H, monedas: [], dudas: [], referencia: null, comprobado: false, error: null }, extra);
    const niveles = new Map();
    const R0 = A.radioMinimo * LARGO;

    try {
      const foto = g(new cv.Mat(H, W, cv.CV_8UC4));
      foto.data.set(imagen.data);

      // 1. Buscar discos de todos los tamaños razonables.
      let discos = [];
      for (let k = 0; R0 * PASO ** k <= A.radioMaximo * LARGO; k++) {
        const n = nivel(k);
        for (const c of buscar(n, Q, 0.88, 1.13, 240, 0.76)) {
          const m = medir({ x: c.x / n.e, y: c.y / n.e, r: c.r / n.e }, k - 3, 0.8, 1.22);
          if (m && m.borde >= 0.8) discos.push(m);
        }
      }
      discos = quitarInteriores(discos);

      // 2. De qué metal es cada disco y qué tamaño debe tener la moneda elegida.
      const tono = mitadDeTamano(foto);
      const fuertes = discosFuertes(discos);
      const luces = luzFria(tono, fuertes);
      fuertes.forEach((d) => { ponerMetal(d); });
      aclarar(fuertes);
      if (!fuertes.length) return salida({ error: 'vacia' });

      const compatibles = (d) => catalogo.filter((m) => d.metal === m.metal
        || (d.metal === 'dudoso' && !bimetal(m.id)));
      function ponerMetal(d) {
        // La luz de cada sitio: la bandeja que rodea a la moneda dice si es azulada.
        const v = luces.neutra ? luzDe(tono, d, fuertes) : null, cambio = v === null ? 0 : v - luces.tipica;
        Object.assign(d, metal(tono, d, luces.frio + 0.5 * Math.max(-1, Math.min(0.3, cambio))));
        d.rara = d.rara || Math.abs(cambio) > 0.2;
      }
      const vale = (d) => d.metal === elegida.metal;
      // Si se cuentan justo las del tipo de referencia, no se aparta ninguna.
      const mmDe = (id) => catalogo.find((m) => m.id === id).mm;
      const candidatas = (id) => fuertes.filter((d) => d.metal === id && distinta(d, id)).sort((a, b) => ajuste(a, id) - ajuste(b, id) || b.fuerza - a.fuerza);
      let ref = referencia && referencia !== moneda ? candidatas(referencia)[0] || null : null;
      if (!ref && referencia) {
        // Han puesto la otra (1 € en vez de 2 €): si solo hay una y cuadra, sirve igual.
        const otra = ['1e', '2e'].filter((id) => id !== moneda && id !== referencia).flatMap(candidatas);
        if (otra.length === 1 && !otra[0].rara && ajuste(otra[0], otra[0].metal) === 0) [ref] = otra;
      }
      // La regla: la de referencia o, si no está, cualquier otra de 1 o 2 € a la vista.
      const regla = ref || reglaSuelta();
      const escala = regla ? (regla.r * 2) / mmDe(regla.metal) : 0; // píxeles por mm
      function reglaSuelta() {
        let dos = fuertes.filter((d) => bimetal(d.metal) && (d.metal === moneda || (distinta(d, d.metal) && posible(d))));
        dos = dos.filter((d) => d.metal === moneda || !d.rara || frenteAlGrupo(d) === null);
        const buenas = dos.filter((d) => d.metal !== moneda && !d.rara && ajuste(d, d.metal) === 0);
        if (buenas.length) dos = buenas;
        if (!dos.length) return null;
        // Si hay varias, la que mejor concuerda con las demás.
        const px = (d) => d.r / mmDe(d.metal);
        const acuerdo = (d) => dos.filter((o) => Math.abs(px(o) / px(d) - 1) < 0.05).length;
        return dos.sort((a, b) => acuerdo(b) - acuerdo(a) || b.fuerza - a.fuerza)[0];
      }
      // Cuánto más grande es que el grupo. null si no hay grupo con el que comparar.
      function frenteAlGrupo(d) {
        const otras = fuertes.filter((o) => o !== d), R = otras.length ? tamanoComun(otras) : 0;
        const grupo = otras.filter((o) => Math.abs(o.r / R - 1) < 0.12);
        if (grupo.length < 6 || grupo.length < 0.6 * otras.length) return null;
        return d.r / (grupo.length >= 12 ? plano(grupo).espera(d) : tamanoComun(grupo));
      }
      // Un reflejo puede parecer una de 1 o 2 €, pero mide lo mismo que sus vecinas.
      function distinta(d, id) {
        const q = frenteAlGrupo(d);
        return q === null || (q < 1.75 && (id === '2e' ? q > 1.035 : q > 0.9 && Math.abs(q - 1) > 0.025));
      }
      // Con ella de regla, ¿el grupo mide como alguna moneda que exista?
      function posible(d) {
        const q = frenteAlGrupo(d);
        return q === null || catalogo.some((m) => Math.abs(q / (mmDe(d.metal) / m.mm) - 1) < 0.045);
      }
      // 0 si, usándola de regla, el grupo sale del tamaño de la moneda elegida.
      function ajuste(d, id) {
        const q = frenteAlGrupo(d);
        return q !== null && Math.abs(q / (mmDe(id) / elegida.mm) - 1) > 0.05 ? 1 : 0;
      }
      // Con escala, color y tamaño se valoran juntos: cada uno resuelve las dudas
      // del otro. Si dos monedas explican casi igual de bien un disco, null.
      const parecida = (d) => {
        if (bimetal(d.metal)) return d.metal;
        if (!escala || d.metal === 'ajena' || d.metal === 'quemada' || d.tono == null) return null;
        const mm = (d.r * 2) / escala;
        const coste = (m) => {
          const desvio = m.metal === 'oro' ? d.tono + 0.05 : 0.07 - d.tono;
          return ((mm / m.mm - 1) / 0.025) ** 2 / 2 + (Math.max(0, desvio) / 0.045) ** 2 / 2;
        };
        const [a, b] = catalogo.filter((m) => !bimetal(m.id)).map((m) => [coste(m), m])
          .sort((x, y) => x[0] - y[0]);
        return a[0] < 5 && b[0] - a[0] > 0.8 ? a[1].id : null;
      };
      // Con escala, una "de 1 €" del tamaño de una de 10 cént. es un reflejo.
      const imposible = (d) => bimetal(d.metal) && d !== regla
        && Math.abs((d.r * 2) / escala / catalogo.find((m) => m.metal === d.metal).mm - 1) > 0.09;
      if (escala) for (const d of fuertes) {
        if (imposible(d)) Object.assign(d, { metal: 'dudoso', tono: 0.01 });
        afinarMetal(d);
      }
      function afinarMetal(d) {
        const id = parecida(d);
        if (id && !bimetal(id)) d.metal = catalogo.find((m) => m.id === id).metal;
      }
      const R = escala ? (elegida.mm * escala) / 2 : tamanoSupuesto(fuertes.filter(vale), fuertes, compatibles, elegida);
      // Ninguna es del metal elegido: nada que contar, pero sí que explicar.
      const Rv = R || tamanoComun(fuertes);

      // 3. Volver a mirar con más detalle, solo a ese tamaño.
      const kFino = Math.round(Math.log(Rv / R0) / Math.log(PASO)) - 3;
      const nf = nivel(kFino);
      let todos = buscar(nf, Rv * nf.e, 0.89, 1.11, 900, A.bordeDuda * 0.9)
        .map((c) => medir({ x: c.x / nf.e, y: c.y / nf.e, r: c.r / nf.e }, kFino, 0.84, 1.16, true))
        .filter(Boolean);
      const px = pequena(foto, Rv);
      todos.sort((a, b) => b.borde * b.fuerza - a.borde * a.fuerza);

      // "vistas": todo disco claro, sea o no de la moneda elegida.
      const vistas = ref ? [ref] : [];
      const encaja = (c) => vistas.every((o) => dist(o, c) >= A.separacion * Math.min(o.r, c.r)
        && dist(o, c) >= 0.72 * (o.r + c.r));
      // Primero los de borde completo, de cualquier tamaño: si no, el círculo interior
      // de una de 2 € se confunde con una de 10 cént.
      for (const c of fuertes) if (encaja(c)) vistas.push(c);
      for (const c of todos) {
        if (c.borde < A.bordeSeguro || cortada(c) || Math.abs(c.r / Rv - 1) > 0.13) continue;
        if (encaja(c)) vistas.push(c);
      }

      // Un nudo de la madera puede ser redondo, pero no destaca como una moneda.
      const claras = vistas.filter((c) => c.borde >= 0.9);
      const mitad = (l) => l.sort((a, b) => a - b)[l.length >> 1] || 0;
      const fuerzaNormal = mitad(claras.map((c) => c.fuerza));
      const contrasteNormal = mitad(claras.map((c) => contraste(px, c, vistas)).filter((v) => v < 255));
      const marcada = (c, parte) => c.fuerza >= parte * fuerzaNormal;
      const reales = vistas.filter((c) => c === ref || (marcada(c, 0.33)
        && contraste(px, c, vistas) >= Math.max(A.contrasteMinimo, 0.25 * contrasteNormal)));

      // 4. Cada disco claro: ¿es la moneda elegida?
      reales.forEach((d) => { if (!d.metal) ponerMetal(d); });
      aclarar(reales);
      if (escala) reales.forEach(afinarMetal);
      const dudas = [];
      const rechazar = (c, motivo) => dudas.push({ ...c, motivo, parece: parecida(c) });
      const delColor = [];
      for (const c of reales) {
        if (c === ref) continue;
        if (vale(c)) delColor.push(c); else rechazar(c, c.metal === 'ajena' ? 'ajena' : 'color');
      }
      for (const c of discos) {
        if (cortada(c) && c.borde >= 0.9 && marcada(c, 0.35) && Math.abs(c.r / Rv - 1) < 0.7
          && reales.every((m) => dist(m, c) > 0.75 * (m.r + c.r)) && dudas.every((m) => dist(m, c) > 0.75 * (m.r + c.r))) {
          dudas.push({ ...c, motivo: 'cortada', parece: null });
        }
      }
      let monedas = [];
      if (bimetal(moneda)) monedas = delColor.slice(); // el color ya las identifica
      else {
        const cuadran = porTamano(delColor, Rv, regla, escala);
        for (const c of delColor) if (cuadran.has(c)) monedas.push(c); else rechazar(c, 'tamano');
      }

      // Con luz rara el color engaña. Si casi todas las demás ya son de la elegida
      // y esta mide lo mismo que ellas, lo es.
      const grupo = monedas.slice(), otras = reales.filter((c) => c !== ref);
      const indecisa = (c) => !bimetal(moneda) && !bimetal(c.metal) && c.tono != null && c.tono > -0.05 && c.tono < 0.05;
      const claras2 = otras.filter((c) => !grupo.includes(c) && !c.rara && !indecisa(c)).length;
      if (grupo.length >= 6 && grupo.length >= 0.35 * otras.length && claras2 < 0.35 * grupo.length) {
        const comun = tamanoComun(grupo), pl = grupo.length >= 12 ? plano(grupo) : null;
        const espera = (c) => (pl && pl.base >= 0.6 * grupo.length ? pl.espera(c) : comun);
        for (let i = dudas.length - 1; i >= 0; i--) {
          const d = dudas[i], c = otras.find((o) => o.x === d.x && o.y === d.y);
          if (!c || !(c.rara || indecisa(c)) || (d.motivo !== 'color' && d.motivo !== 'ajena')) continue;
          // Salvo que pueda ser de verdad una de 1 o 2 € de tamaño casi igual (o la de
          // referencia, si no se ha encontrado y está tapada por un reflejo).
          const casi = (id) => Math.abs(mmDe(id) / elegida.mm - 1) < 0.09;
          if (bimetal(c.metal) ? casi(c.metal) : c.metal === 'quemada' && referencia && !ref && ['1e', '2e'].some(casi)) continue;
          // El resplandor de una quemada la hace parecer algo mayor.
          const q = c.r / espera(c) - 1;
          if (q > -A.aval && q < A.aval + (c.metal === 'quemada' ? 0.02 : 0)) { monedas.push(c); dudas.splice(i, 1); }
        }
      }

      // 5. Dudas: contornos a medias, bultos sin explicar y montones.
      const fondo = quitarFondo(px, reales), muestras = colores(px, reales);
      const libre = (c, min, tipo) => {
        const u = restante(px, fondo, c, reales);
        return u.parte >= min && u.distinta >= 0.6
          && parecido(px, muestras, c, reales, tipo) >= 0.6;
      };
      // Ninguna moneda es más azul que la luz que le da, ni mayor que una de 2 €.
      const mancha = (c) => {
        if (escala && (c.r * 2) / escala > 31 && c.r > 1.35 * Rv) {
          const dentro = reales.filter((m) => dist(m, c) < c.r + m.r * 0.5).length;
          if (!dentro) return true;
        }
        const med = (f0, f1) => {
          const l = [];
          for (let k = 0; k < N_ANG; k++) for (let f = f0; f <= f1; f += 0.15) {
            const x = c.x + COS[k] * c.r * f, y = c.y + SEN[k] * c.r * f;
            if (reales.some((m) => Math.hypot(m.x - x, m.y - y) < m.r * 1.1)) continue;
            const a = color(px, x * px.e, y * px.e);
            if (a) l.push(calido(a.map((v) => v + 2)));
          }
          return l.length > 10 ? l.sort((a, b) => a - b)[l.length >> 1] : null;
        };
        const d = med(0.1, 0.8), f = med(1.25, 1.6);
        return d !== null && d < -0.12 && (f === null || d < f + 0.05);
      };
      const nueva = (c, d) => reales.every((m) => dist(m, c) >= 0.3 * m.r) && dudas.every((m) => dist(m, c) > d * Rv);
      for (const c of todos) {
        if (c.borde < A.bordeDuda || cortada(c) || !marcada(c, 0.2) || !nueva(c, 0.6)) continue;
        if (libre(c, 0.2, 'forma') && cierre(px, c, reales) >= 0.8 && !mancha(c)) {
          dudas.push({ ...c, motivo: 'forma', parece: null });
        }
      }
      for (const b of bultos(px, fondo, reales, Rv)) {
        if (nueva(b, 1.2) && libre(b, 0.5, 'tamano') && cierre(px, b, reales) >= 0.8 && !mancha(b)) {
          dudas.push({ ...b, motivo: 'forma', parece: null });
        }
      }
      // Lo que está al otro lado del borde de la bandeja no son monedas. Ante la duda
      // se deja en rojo: fuera solo puede haber cosas sueltas, y ningún círculo limpio
      // del color de una moneda.
      const limpia = (d) => d.borde >= 0.9 && marcada(d, 0.5) && d.metal && !['ajena', 'quemada'].includes(d.metal);
      if (monedas.length >= 6 && dudas.length) {
        const limpias = [...monedas, ...dudas.filter(limpia)];
        const bordes = bordesDeBandeja(px, monedas).filter((b) => limpias.filter((d) => b(d) < 0.3 * d.r).length <= 0.05 * limpias.length);
        for (let i = dudas.length - 1; i >= 0; i--) {
          const d = dudas[i];
          if (limpia(d) && (!bimetal(d.metal) || Math.abs(d.r / Rv - 1) < 0.08)) continue;
          if (bordes.some((b) => b(d) < 0.3 * d.r)) dudas.splice(i, 1);
        }
      }
      // Una moneda encimada con una duda no es segura: todo el montón en rojo.
      const firmes = [];
      for (const m of monedas) {
        if (asoma(px, muestras, m, reales)
          || dudas.some((d) => !d.arrastrada && d.motivo === 'forma' && dist(d, m) < 0.75 * (d.r + m.r))) {
          dudas.push({ ...m, motivo: 'forma', parece: null, arrastrada: true });
        } else firmes.push(m);
      }

      const punto = (c) => ({ x: c.x, y: c.y, r: c.r });
      return salida({
        monedas: firmes.map(punto),
        dudas: dudas.map((d) => ({ ...punto(d), motivo: d.motivo, parece: d.parece, metal: d.metal })),
        referencia: ref ? punto(ref) : null,
        comprobado: bimetal(moneda) || !!regla,
        regla: regla && !ref ? regla.metal : null,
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
      const luz = new Uint8Array(n), pd = p.data;
      const hist = new Uint32Array(1024);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        // El canal de color con el borde más marcado.
        let c = j, m = X[j] * X[j] + Y[j] * Y[j];
        for (let q = j + 1; q < j + 3; q++) {
          const v = X[q] * X[q] + Y[q] * Y[q];
          if (v > m) { m = v; c = q; }
        }
        luz[i] = Math.max(pd[j], pd[j + 1], pd[j + 2]);
        gx[i] = X[c] / 8; gy[i] = Y[c] / 8; mod[i] = Math.sqrt(m) / 8;
        hist[Math.min(1023, (mod[i] * 8) | 0)]++;
      }
      p.delete(); sx.delete(); sy.delete();
      let suma = 0, q = 0;
      while (suma < n / 2) suma += hist[q++];
      const r = { e, w, h, gx, gy, mod, luz, corte: Math.max(2, (A.ruido * q) / 8) };
      niveles.set(clave, r);
      return r;
    }
    function foto_() { return basura[0]; }

    // Parte del contorno con un borde bien orientado, y lo marcado que es.
    function contorno(n, x, y, r, salto, fino) {
      const { w, h, gx, gy, mod, corte } = n;
      let hay = 0, fuerza = 0, fuera = 0;
      for (let k = 0; k < N_ANG; k += salto) {
        const bx = x + COS[k] * r, by = y + SEN[k] * r;
        if (bx < 1 || by < 1 || bx > w - 2 || by > h - 2) { fuera++; continue; }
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
      // De una moneda cortada por la imagen solo se juzga lo que se ve.
      const total = N_ANG / salto, vistos = total - fuera;
      if (vistos < 0.55 * total) return [0, 0];
      return [hay / vistos, fuerza / vistos];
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
          if (!v && conSombra(n, mejor)) mejor.p *= 0.6;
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

    // Un círculo demasiado grande incluye sombra o bandeja: por dentro de su borde
    // hay una franja mucho más oscura que la moneda.
    function conSombra(n, c) {
      const lee = (k, f) => {
        const X = Math.round(c.x + COS[k] * c.r * f), Y = Math.round(c.y + SEN[k] * c.r * f);
        return X < 0 || Y < 0 || X >= n.w || Y >= n.h ? 0 : n.luz[Y * n.w + X];
      };
      const dentro = [];
      for (let k = 0; k < N_ANG; k += 2) dentro.push(lee(k, 0.45), lee(k, 0.7));
      dentro.sort((a, b) => a - b);
      const normal = dentro[dentro.length >> 1];
      let oscuros = 0;
      for (let k = 0; k < N_ANG; k++) if (lee(k, 0.93) < 0.62 * normal) oscuros++;
      return oscuros / N_ANG > 0.14;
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

    // Discos de borde completo y bien marcado: monedas casi seguras.
    function discosFuertes(ds) {
      const l = ds.filter((d) => d.borde >= 0.9 && !cortada(d));
      if (!l.length) return [];
      // Referencia de "bien marcado": los discos que más imagen ocupan.
      const R = tamanoComun(l), f = l.filter((d) => Math.abs(d.r / R - 1) < 0.08).map((d) => d.fuerza).sort((a, b) => a - b);
      return l.filter((d) => d.fuerza >= 0.35 * f[f.length >> 1] && d.r > 0.55 * R && d.r < 1.75 * R);
    }

    // Sin referencia, el tamaño real no se puede saber. Se busca la explicación en
    // la que encajan más monedas y, a igualdad, más de la elegida.
    function tamanoSupuesto(propias, todas, compatibles, elegida) {
      let mejor = 0, R = 0;
      for (const a of propias) {
        const esc = (a.r * 2) / elegida.mm;
        let puntos = 0;
        for (const d of todas) {
          const err = Math.min(...compatibles(d).map((m) => Math.abs((d.r * 2) / esc / m.mm - 1)));
          puntos += Math.exp(-((err / 0.035) ** 2));
          if (propias.includes(d)) puntos += 0.6 * Math.exp(-(((d.r / a.r - 1) / 0.035) ** 2));
        }
        if (puntos > mejor) { mejor = puntos; R = a.r; }
      }
      const cerca = propias.filter((d) => Math.abs(d.r / R - 1) < 0.05).map((d) => d.r).sort((a, b) => a - b);
      return cerca.length ? cerca[cerca.length >> 1] : 0;
    }

    // De las del color correcto, cuáles tienen el tamaño de la elegida.
    function porTamano(ds, R, ref, escala) {
      const ok = new Set();
      // Entre 20 y 50 cént. solo hay un 8 % de diferencia: el margen se adapta.
      const salto = Math.min(...catalogo.filter((m) => m !== elegida && m.metal === elegida.metal)
        .map((m) => Math.abs(m.mm / elegida.mm - 1)));
      const margen = Math.min(A.toleranciaTamano, 0.58 * salto);
      const esElegida = (r) => {
        const mm = escala ? (r * 2) / escala : (elegida.mm * r) / R;
        const hermanas = catalogo.filter((m) => m.metal === elegida.metal);
        const m = hermanas.reduce((x, y) => (Math.abs(y.mm - mm) < Math.abs(x.mm - mm) ? y : x));
        return m === elegida && Math.abs(mm / elegida.mm - 1) < (escala ? A.toleranciaTamano : Math.max(margen, 0.06));
      };
      if (ds.length >= 12) {
        // Con muchas, la inclinación del móvil se puede calcular y descontar.
        const { espera, base } = plano(ds);
        if (base >= 0.6 * ds.length && esElegida(ref ? espera(ref) : R)) {
          for (const d of ds) if (Math.abs(d.r / espera(d) - 1) <= margen) ok.add(d);
          return ok;
        }
      }
      for (const d of ds) if (esElegida(d.r)) ok.add(d);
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
    function plano(ms) {
      let pl = [tamanoComun(ms), 0, 0], base = 0;
      const espera = (m) => pl[0] + (pl[1] * (m.x - W / 2)) / W + (pl[2] * (m.y - H / 2)) / H;
      for (const tol of [0.13, 0.08, 0.06, 0.05]) {
        const us = ms.filter((m) => Math.abs(m.r / espera(m) - 1) < tol);
        base = us.length;
        if (us.length < 10) break;
        const n = resolver(us.map((m) => [1, (m.x - W / 2) / W, (m.y - H / 2) / H, m.r]), us.length * 0.02);
        if (n) pl = n;
      }
      return { espera, base };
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

    // --- Metal ---------------------------------------------------------------

    function mitadDeTamano(foto) {
      const p = g(new cv.Mat());
      cv.resize(foto, p, new cv.Size(W >> 1, H >> 1), 0, 0, cv.INTER_AREA);
      cv.GaussianBlur(p, p, new cv.Size(3, 3), 0);
      return { e: 0.5, w: p.cols, h: p.rows, d: new Uint8Array(p.data) };
    }

    // Color mediano sobre varias circunferencias, y uno por cada dirección.
    function anillo(im, c, radios, valido) {
      const porAngulo = [];
      for (let k = 0; k < N_ANG; k++) {
        const s = [0, 0, 0];
        let n = 0;
        for (const f of radios) {
          const x = c.x + COS[k] * c.r * f, y = c.y + SEN[k] * c.r * f;
          if (valido && !valido(x, y)) continue;
          const a = color(im, x * im.e, y * im.e);
          if (a) { a.forEach((v, q) => { s[q] += v; }); n++; }
        }
        if (n) porAngulo.push(s.map((v) => v / n + 2));
      }
      const mediana = [0, 1, 2].map((q) => porAngulo.map((v) => v[q]).sort((a, b) => a - b)[porAngulo.length >> 1]);
      return { porAngulo, mediana };
    }

    function calido(v) { return Math.log(v[0] / v[2]); }

    // Una bandeja oscura casi no tiene color. Si se ve azulada o rojiza, es la luz
    // (o la cámara, que tarda en adaptarse al encender la linterna): se descuenta.
    function luzDe(im, c, ds) {
      const a = anillo(im, c, [1.3, 1.45], (x, y) => ds.every((d) => d === c || Math.hypot(d.x - x, d.y - y) > d.r * 1.12));
      return a.porAngulo.length > 12 ? calido(a.mediana) : null;
    }
    function luzFria(im, ds) {
      const l = ds.map((c) => luzDe(im, c, ds)).filter((v) => v !== null).sort((a, b) => a - b);
      if (!l.length) return { frio: 0, tipica: 0, neutra: false };
      const v = l[l.length >> 1], neutra = Math.abs(v) < 0.3; // con más color, el fondo no es neutro
      return { frio: neutra ? v - 0.07 : 0, tipica: v, neutra };
    }

    function metal(im, c, frio) {
      const centro = anillo(im, c, [0.4, 0.5, 0.6]), aro = anillo(im, c, [0.8, 0.86, 0.9]);
      if (centro.porAngulo.length < N_ANG || aro.porAngulo.length < N_ANG) return { metal: 'dudoso', tono: null };
      const zonas = anillo(im, c, [0.3, 0.5, 0.7, 0.85]).porAngulo;
      const quemada = zonas.filter((v) => Math.min(...v) > 200 && Math.max(...v) > 240).length / zonas.length;
      const brillo = zonas.map((v) => Math.max(...v)).sort((a, b) => a - b)[zonas.length >> 1];
      const rara = quemada > 0.15 || brillo > 230 || brillo < 110; // el color no es de fiar
      if (quemada > 0.6) return { metal: 'quemada', tono: null, rara };
      // Calidez: el plateado es casi 0; el dorado y el cobre pasan de 0,35.
      const wc = centro.porAngulo.map((v) => calido(v) - frio), wa = aro.porAngulo.map((v) => calido(v) - frio);
      const parte = (f) => wc.filter((v, k) => f(v, wa[k])).length / N_ANG;
      const dif = wc.map((v, k) => v - wa[k]).sort((a, b) => a - b)[N_ANG >> 1];
      const cc = calido(centro.mediana) - frio, ca = calido(aro.mediana) - frio;
      if (ca < 0.33 && dif > 0.1 && parte((v, a) => v > a) > 0.88) return { metal: '2e', rara };
      // Un reflejo también blanquea, pero solo un lado: lo plateado lo es entero.
      if (cc < 0.35 && dif < -0.04 && parte((v, a) => v < a) > 0.7 && parte((v) => v < 0.4) > 0.9) return { metal: '1e', rara };
      if (Math.max(cc, ca) < A.plateado && parte((v, a) => v < 0.32 && a < 0.32) > 0.8) return { metal: 'ajena', rara };

      // El cobre es más rojo; el dorado, más amarillo. Una luz cálida sube las dos
      // cosas a la vez, y al restarlas casi se anula. Se mira la mitad con más
      // color, donde no hay reflejos.
      const todo = zonas.sort((a, b) => calido(b) - calido(a)).slice(0, N_ANG >> 1);
      const t = [0, 1, 2].map((q) => todo.map((v) => v[q]).sort((a, b) => a - b)[todo.length >> 1]);
      const v = Math.log(t[0] / t[1]) - 0.65 * Math.log(t[1] / t[2]);
      return { rara, tono: v, metal: v < A.dorada ? 'oro' : v > A.cobriza ? 'cobre' : 'dudoso' };
    }

    // Una de tono intermedio (cobre muy gastado, por ejemplo) se compara con las
    // demás de la imagen, que tienen la misma luz. Si no queda claro, dudosa.
    function aclarar(ds) {
      const lejos = (d, m, tipico) => Math.min(Math.abs(d.tono - tipico),
        ...ds.filter((o) => o.metal === m && !o.aclarado).map((o) => Math.abs(d.tono - o.tono)));
      for (const d of ds) if (d.metal === 'dudoso' && d.tono !== null) {
        const oro = lejos(d, 'oro', -0.08), cobre = lejos(d, 'cobre', 0.1);
        if (Math.min(oro, cobre) < 0.6 * Math.max(oro, cobre)) {
          d.metal = oro < cobre ? 'oro' : 'cobre';
          d.aclarado = true;
        }
      }
    }

    // Rectas largas que dejan todas las monedas a un lado. Cada una devuelve a qué
    // distancia por dentro queda un punto (negativa: fuera).
    function bordesDeBandeja(px, ms) {
      const gris = g(new cv.Mat()), rayas = g(new cv.Mat()), l = g(new cv.Mat()), res = [];
      const p = g(cv.matFromArray(px.h, px.w, cv.CV_8UC4, px.d));
      cv.cvtColor(p, gris, cv.COLOR_RGBA2GRAY);
      cv.Canny(gris, rayas, 8, 20);
      const menor = Math.min(px.w, px.h);
      cv.HoughLinesP(rayas, l, 1, Math.PI / 360, Math.round(menor * 0.16), menor * 0.35, menor * 0.06);
      for (let i = 0; i < l.rows; i++) {
        const [x0, y0, x1, y1] = l.data32S.subarray(i * 4, i * 4 + 4), largo = Math.hypot(x1 - x0, y1 - y0);
        const lado = (m) => ((x1 - x0) * (m.y * px.e - y0) - (y1 - y0) * (m.x * px.e - x0)) / largo / px.e;
        const signo = Math.sign(lado(ms[0]));
        if (ms.every((m) => lado(m) * signo > 0.9 * m.r)) res.push((m) => lado(m) * signo);
      }
      return res;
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
  }

  global.detectar = detectar;
  if (typeof module === 'object' && module.exports) module.exports = { detectar, AJUSTES };
})(typeof self !== 'undefined' ? self : globalThis);
