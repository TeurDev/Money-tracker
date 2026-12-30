// De palabras sueltas con su posición a "quién trabaja qué día y a qué hora".
// Sin pantalla ni imágenes: solo datos, para poder probarlo aparte.

export const plano = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DIAS = [
  ['lunes', 'lun', 'lu', 'dilluns', 'monday', 'mon'], ['martes', 'mar', 'ma', 'dimarts', 'tuesday', 'tue'],
  ['miercoles', 'mie', 'mier', 'mi', 'dimecres', 'wednesday', 'wed'], ['jueves', 'jue', 'ju', 'dijous', 'thursday', 'thu'],
  ['viernes', 'vie', 'vi', 'divendres', 'friday', 'fri'], ['sabado', 'sab', 'sa', 'dissabte', 'saturday', 'sat'],
  ['domingo', 'dom', 'do', 'diumenge', 'sunday', 'sun'],
];
const LETRAS = { l: 0, m: 1, x: 2, j: 3, v: 4, s: 5, d: 6 };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIA_MS = 86400000;

export function distancia(a, b) {
  let f = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const n = [i];
    for (let j = 1; j <= b.length; j++) n[j] = Math.min(f[j] + 1, n[j - 1] + 1, f[j - 1] + (a[i - 1] !== b[j - 1]));
    f = n;
  }
  return f[b.length];
}

// --- Fechas -----------------------------------------------------------------
// Se manejan como número de día (sin horas) para que el cambio de hora no moleste.

export const numeroDeDia = (a, m, d) => Math.round(Date.UTC(a, m - 1, d) / DIA_MS);
export const deNumero = (n) => { const f = new Date(n * DIA_MS); return { a: f.getUTCFullYear(), m: f.getUTCMonth() + 1, d: f.getUTCDate() }; };
export const semana = (n) => (((n + 3) % 7) + 7) % 7; // 0 = lunes
export const hoyNumero = () => { const h = new Date(); return numeroDeDia(h.getFullYear(), h.getMonth() + 1, h.getDate()); };

function fechaCercana(d, m, a, hoy) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const y = deNumero(hoy).a;
  const op = (a ? [a < 100 ? 2000 + a : a] : [y - 1, y, y + 1]).map((q) => numeroDeDia(q, m, d)).filter((n) => deNumero(n).d === d);
  return op.length ? op.reduce((p, q) => (Math.abs(q - hoy) < Math.abs(p - hoy) ? q : p)) : null;
}

// ¿Este texto es un día? { w: día de la semana, n: fecha, d: número del mes }
export function leerDia(texto, hoy) {
  const r = {}, t = plano(texto).replace(/[|_*'"]/g, ' ').trim();
  let m = t.match(/(?:^|[^\d])(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?:\s*[/\-.]\s*(\d{4}|\d{2}))?(?!\d)/);
  if (m) { const n = fechaCercana(+m[1], +m[2], m[3] && +m[3], hoy); if (n !== null) r.n = n; }
  if (r.n === undefined && (m = t.match(/(\d{1,2})\s*(?:de\s+|-|\/)?\s*(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*/))) {
    const n = fechaCercana(+m[1], MESES.indexOf(m[2]) + 1, null, hoy);
    if (n !== null) r.n = n;
  }
  for (const p of t.split(/[^a-z]+/).filter(Boolean)) {
    const i = DIAS.findIndex((f) => f.some((q) => q === p || (p.length >= 5 && q.length >= 5 && distancia(p, q) <= 1)));
    if (i >= 0) { r.w = i; break; }
  }
  if (r.w === undefined) {
    m = t.match(/^([lmxjvsd])[.\s]*(\d{1,2})?$/);
    if (m) { r.w = LETRAS[m[1]]; r.letra = true; if (m[2]) r.d = +m[2]; }
  }
  if (r.n === undefined && r.d === undefined && (m = t.match(/^[a-z.\s]*(\d{1,2})$/)) && +m[1] >= 1 && +m[1] <= 31) r.d = +m[1];
  return Object.keys(r).length ? r : null;
}

// --- Horas ------------------------------------------------------------------

const LIBRES = ['libre', 'descanso', 'vacaciones', 'festivo', 'fiesta'];
const min = (h, m) => (h <= 24 && m < 60 && h * 60 + m <= 1440 ? h * 60 + m : null);

// Texto de una casilla → { tipo: 'turno'|'libre'|'vacio'|'codigo', tramos: [[ini, fin]], texto }
export function leerHoras(texto) {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  let t = plano(limpio).replace(/[|_*]/g, ' ').replace(/[–—~]/g, '-');
  // Confusiones típicas del lector, solo pegadas a números.
  t = t.replace(/(?<=\d|[:.])o|o(?=\d|[:.]\d)/g, '0').replace(/(?<=\d|[:.])[li]|[li](?=\d)/g, '1').replace(/;/g, ':')
    .replace(/(\d{1,2}:\d{2})(?=\d{1,2}:\d{2})/g, '$1 ')
    // "11:00 - 19-30" es 19:30, y "15:00-22301" lleva pegada una línea de la tabla.
    .replace(/(\d:\d{2}\s*-\s*\d{1,2})-(\d{2})(?!\d)/g, '$1:$2').replace(/(\d:\d{2}\s*-\s*(?:[01]\d|2[0-4]):?[0-5]\d)1(?!\d)/g, '$1');
  const sale = (tipo, tramos = []) => ({ tipo, tramos, texto: limpio });
  if (!/[a-z0-9]/.test(t)) return sale(/-/.test(t) ? 'libre' : 'vacio');
  const pares = (l) => {
    if (l.length < 2 || l.length % 2 || l.length > 6 || l.includes(null)) return null;
    const r = [];
    for (let i = 0; i < l.length; i += 2) { if (l[i] === l[i + 1] || l[i] === 1440) return null; r.push([l[i], l[i + 1] % 1440]); }
    return r;
  };
  // LIBRE se lee a veces UBRE o 1IBRE.
  if (/^\W*[il1u|]{1,2}bre\W*$/.test(t) || t.split(/[^a-z]+/).some((p) => p.length > 4 && LIBRES.some((q) => distancia(p, q) <= 1))) return sale('libre');
  let r = null;
  const conMin = [...t.matchAll(/(?<!\d)(\d{1,2})\s?(?:[:.,h'’]\s?(\d{2})(?!\d)|:(\d{2})(?=\d(?!\d)))|(?<!\d)([01]\d|2[0-4])([0-5]\d)(?!\d)/g)].map((m) => min(+(m[1] ?? m[4]), +(m[2] ?? m[3] ?? m[5])));
  if (conMin.length) r = pares(conMin);
  if (!r) { // "9-17", "9 a 17:30", "10-14 / 18-22"
    const l = [...t.matchAll(/(?<![\d:.])(\d{1,2})(?:[:.h](\d{2}))?\s?h?\s?(?:-|a|\/)\s?(\d{1,2})(?:[:.h](\d{2}))?(?![\d:])/g)];
    if (l.length) r = pares(l.flatMap((m) => [min(+m[1], +(m[2] || 0)), min(+m[3], +(m[4] || 0))]));
  }
  if (r) return sale('turno', r);
  if (/\b(libre|lib|vcf|ec|it|ap|descanso|desc|dso|vacaciones|vacas|vac|festivo|fest|fiesta|baja|off|lliure|l|x)\b/.test(t) && !/\d/.test(t)) return sale('libre');
  return sale('codigo');
}
export const mismosTramos = (a, b) => JSON.stringify(a.tramos) === JSON.stringify(b.tramos);

// "JORGE EUG. 0. (1SGE5) 35,00 Horas" → "JORGE EUG."
export function soloNombre(t) {
  const limpio = (q) => q.replace(/[^\p{L}\s.'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const corto = limpio(t.replace(/^[^\p{L}]+/u, '').split(/[([{]|\d{2}|\bhoras\b/iu)[0].replace(/\s+[0OQ]\s*[.,]*\s*$/, '')).replace(/(\s+[.'-]+)+$/, '');
  return corto.length > 1 ? corto : limpio(t);
}

// --- Tabla ------------------------------------------------------------------

const girar = (p) => ({ ...p, x0: p.y0, x1: p.y1, y0: p.x0, y1: p.x1 });
const cx = (p) => (p.x0 + p.x1) / 2, cy = (p) => (p.y0 + p.y1) / 2;
const mediana = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];

// Entre dos días seguidos siempre hay una línea, se haya visto o no. Devuelve las
// líneas de la tabla con las que falten, y cuáles separan días.
export function separarDias(palabras, xs, ys, hoy = hoyNumero()) {
  if (!xs || !ys) return { xs, entre: [] };
  const nuevas = [], entre = [], col = (x) => xs.findLastIndex((q) => q <= x);
  const paso = mediana(xs.slice(1).map((x, i) => x - xs[i]));
  for (let f = 0; f + 1 < ys.length; f++) {
    const ds = palabras.filter((p) => cy(p) >= ys[f] && cy(p) < ys[f + 1]).map((p) => ({ x: cx(p), y: cy(p), ...leerDia(p.t, hoy) }))
      .filter((d) => d.n !== undefined || (d.w !== undefined && !d.letra));
    if (ds.length < 3) continue; // no es la fila de los días
    for (const p of ds) for (const q of ds) {
      if (q.x - p.x < 0.4 * paso || q.x - p.x > 1.8 * paso || Math.abs(q.y - p.y) > 0.35 * (ys[f + 1] - ys[f])) continue;
      if (!(p.n !== undefined && q.n !== undefined ? q.n - p.n === 1 : p.w !== undefined && q.w !== undefined && (q.w - p.w + 7) % 7 === 1)) continue;
      const i = col(p.x), j = col(q.x);
      if (i < 0 || i + 1 >= xs.length) continue;
      if (i === j) { const m = (p.x + q.x) / 2; if (nuevas.every((x) => Math.abs(x - m) > 0.3 * paso)) { nuevas.push(m); entre.push(m); } } else if (j === i + 1) entre.push(xs[j]);
    }
  }
  return { xs: nuevas.length ? [...xs, ...nuevas].sort((p, q) => p - q) : xs, entre };
}

// palabras: [{ x0, y0, x1, y1, t, c }].  xs, ys: líneas de la tabla o null.
export function entender({ palabras, xs, ys, ancho, alto, hoy = hoyNumero() }) {
  const ps = palabras.filter((p) => /[\p{L}\d-]/u.test(p.t));
  const normal = intentar(ps, xs, ys, ancho, alto, hoy);
  const girada = intentar(ps.map(girar), ys, xs, alto, ancho, hoy);
  if (!normal && !girada) return null;
  if (!girada || (normal && normal.puntos >= girada.puntos)) return normal;
  for (const p of girada.personas) for (const c of p.celdas) c.caja = girar(c.caja);
  for (const p of girada.personas) p.cajaNombre = p.cajaNombre && girar(p.cajaNombre);
  return { ...girada, girada: true };
}

function intentar(ps, xs, ys, ancho, alto, hoy) {
  // 1. Filas: las de la tabla o, si no tiene líneas, palabras a la misma altura.
  let filas;
  if (ys) {
    filas = ys.slice(1).map((y1, i) => ({ y0: ys[i], y1, ps: [] }));
    for (const p of ps) filas.find((f) => cy(p) >= f.y0 && cy(p) < f.y1)?.ps.push(p);
  } else {
    filas = [];
    for (const p of [...ps].sort((a, b) => cy(a) - cy(b))) {
      const f = filas.find((q) => Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 0.45 * Math.min(q.y1 - q.y0, p.y1 - p.y0));
      if (f) { f.ps.push(p); f.y0 = Math.min(f.y0, p.y0); f.y1 = Math.max(f.y1, p.y1); } else filas.push({ y0: p.y0, y1: p.y1, ps: [p] });
    }
    filas.sort((a, b) => a.y0 - b.y0);
  }
  if (filas.length < 2) return null;

  // 2. Cabeceras: las filas con los días.
  const trozos = (f) => { // textos de una fila, por columna o por cercanía
    if (xs) return xs.slice(1).map((x1, i) => ({ x0: xs[i], x1, ps: f.ps.filter((p) => cx(p) >= xs[i] && cx(p) < x1) })).filter((c) => c.ps.length).map(unir);
    const l = [], a = mediana(f.ps.map((p) => p.y1 - p.y0)) || 1;
    for (const p of [...f.ps].sort((q, r) => q.x0 - r.x0)) {
      const u = l.at(-1);
      if (u && p.x0 - u.x1 < 0.7 * a) { u.ps.push(p); u.x1 = Math.max(u.x1, p.x1); } else l.push({ x0: p.x0, x1: p.x1, ps: [p] });
    }
    return l.map(unir);
  };
  const unir = (c) => ({ ...c, c: (Math.min(...c.ps.map((p) => p.x0)) + Math.max(...c.ps.map((p) => p.x1))) / 2, t: enOrden(c.ps) });
  const dias = filas.map((f) => trozos(f).map((c) => ({ c: c.c, ...leerDia(c.t, hoy), t: c.t })).filter((d) => d.w !== undefined || d.n !== undefined || d.d !== undefined));
  const valor = (l) => {
    const nombres = l.filter((d) => d.w !== undefined && !d.letra), letras = l.filter((d) => d.letra);
    let v = new Set(nombres.map((d) => d.w)).size * 2;
    if (!v && letras.length >= 5 && new Set(letras.map((d) => d.w)).size >= 5) {
      const seguidas = letras.filter((d, i) => i && (letras[i - 1].w + 1) % 7 === d.w).length;
      if (seguidas >= letras.length * 0.6) v = letras.length * 1.5;
    }
    for (const q of ['n', 'd']) {
      const u = l.filter((d) => d[q] !== undefined);
      const s = u.filter((d, i) => i && (d[q] - u[i - 1][q] === 1 || (q === 'd' && d.d === 1 && u[i - 1].d >= 28))).length;
      if (s >= 2 && s >= 0.6 * (u.length - 1)) v += s * (q === 'n' ? 2 : 1);
    }
    return v;
  };
  const vs = dias.map(valor), tope = Math.max(...vs);
  if (tope < 5) return null;
  const cabeceras = [];
  vs.forEach((v, i) => {
    if (v < Math.max(4, 0.45 * tope)) return;
    const u = cabeceras.at(-1);
    if (u && u.hasta === i - 1) { u.hasta = i; u.filas.push(i); } else cabeceras.push({ desde: i, hasta: i, filas: [i] });
  });
  // El número del mes a veces va en la fila de al lado, y no puntúa por sí solo.
  for (const c of cabeceras) for (const i of [c.desde - 1, c.hasta + 1]) {
    if (vs[i] >= 2 && !cabeceras.some((o) => o.filas.includes(i))) { c.filas.push(i); c.desde = Math.min(c.desde, i); c.hasta = Math.max(c.hasta, i); }
  }

  const personas = [];
  let sinFecha = false;
  cabeceras.forEach((cab, q) => {
    const cols = columnas(cab);
    if (!cols) return;
    sinFecha ||= cols.inicio === null;
    const fin = cabeceras[q + 1]?.desde ?? filas.length, izq = cols.lista[0].x0;
    const cuerpo = filas.slice(cab.hasta + 1, fin);
    const conNombre = [];
    for (const f of cuerpo) {
      const n = f.ps.filter((p) => cx(p) < izq && (p.t.match(/\p{L}/gu) || []).length >= 2);
      const horas = f.ps.some((p) => cx(p) >= izq);
      if (!n.length && !horas) continue;
      const o = { filas: [f], ps: n, nombre: soloNombre(enOrden(f.ps.filter((p) => cx(p) < izq))) };
      o.y = n.length ? n.reduce((s, p) => s + cy(p), 0) / n.length : (f.y0 + f.y1) / 2;
      conNombre.push(o);
    }
    // Un nombre que ocupa dos filas (turno partido): la que no lo lleva es suya.
    for (const o of conNombre) if (!o.nombre) {
      const f = o.filas[0], a = f.y1 - f.y0;
      const d = conNombre.filter((p) => p.nombre).map((p) => [Math.abs(p.y - o.y), p]).sort((x, y) => x[0] - y[0])[0];
      if (d && d[0] < 0.8 * a) { d[1].filas.push(f); o.quitar = true; }
    }
    conNombre.filter((o) => !o.quitar).forEach((o) => {
      if (/^(total|totales|horas|nombre|empleado|personal)\b/i.test(o.nombre)) return;
      o.filas.sort((a, b) => a.y0 - b.y0);
      const i0 = filas.indexOf(o.filas[0]), i1 = filas.indexOf(o.filas.at(-1));
      const y0 = ys ? o.filas[0].y0 : i0 ? (filas[i0 - 1].y1 + filas[i0].y0) / 2 : 0;
      const y1 = ys ? o.filas.at(-1).y1 : filas[i1 + 1] ? (filas[i1].y1 + filas[i1 + 1].y0) / 2 : alto;
      const celdas = cols.lista.map((c) => {
        const l = o.filas.flatMap((f) => f.ps).filter((p) => cx(p) >= c.x0 && cx(p) < c.x1);
        return { fecha: cols.inicio === null ? null : cols.inicio + c.k, k: c.k, w: c.w, caja: { x0: c.x0, x1: c.x1, y0, y1 }, texto: enOrden(l), confianza: l.length ? Math.min(...l.map((p) => p.c)) : 0 };
      });
      const igual = personas.find((p) => p.nombre && plano(p.nombre) === plano(o.nombre));
      if (igual) igual.celdas.push(...celdas);
      else personas.push({ nombre: o.nombre, celdas, cajaNombre: { x0: xs ? xs[0] : 0, x1: izq, y0, y1 } });
    });
  });
  if (!personas.length) return null;
  personas.forEach((p) => p.celdas.sort((a, b) => (a.fecha ?? a.k) - (b.fecha ?? b.k)));
  // Si casi todo son horas, unas siglas sueltas (EC, VCF…) son una ausencia.
  const todas = personas.flatMap((p) => p.celdas).filter((c) => c.texto);
  const conHoras = todas.filter((c) => leerHoras(c.texto).tipo === 'turno').length > 0.2 * todas.length;
  // Donde casi nadie tiene turno partido, dos turnos en un día huelen a error.
  // Y si solo pasa en un día de la semana, es que se han juntado dos columnas.
  const turnos = todas.map((c) => ({ k: c.k, n: leerHoras(c.texto).tramos.length })).filter((q) => q.n);
  const dobles = turnos.filter((q) => q.n > 1), hayPartidos = dobles.length > 0.1 * turnos.length && new Set(dobles.map((q) => q.k)).size > 1;
  return { personas, sinFecha, conHoras, hayPartidos, puntos: tope + Math.min(4, personas.filter((p) => p.nombre).length) };

  // 3. Qué columna es cada día, y qué fecha.
  function columnas(cab) {
    const l = [];
    for (const i of cab.filas) for (const d of dias[i]) {
      const u = l.find((o) => (xs ? columna(o.c) === columna(d.c) : Math.abs(o.c - d.c) < 0.02 * ancho));
      if (u) { for (const q of ['w', 'n', 'd']) if (u[q] === undefined) u[q] = d[q]; } else l.push({ ...d });
    }
    // Los nombres de los días mandan: fuera números sueltos de otras columnas.
    const conDia = l.filter((d) => d.w !== undefined || d.n !== undefined);
    const v = (conDia.length >= 3 ? conDia : l).sort((a, b) => a.c - b.c);
    if (v.length < 3) return null;
    const paso = mediana(v.slice(1).map((d, i) => d.c - v[i].c));
    v[0].k = 0;
    for (let i = 1; i < v.length; i++) {
      const a = v[i - 1], b = v[i], sitio = Math.max(1, Math.round((b.c - a.c) / paso));
      let s = sitio;
      if (a.w !== undefined && b.w !== undefined) { const q = (b.w - a.w + 7) % 7 || 7; if (Math.abs(q - sitio) <= 1 || !xs) s = q; }
      b.k = a.k + s;
    }
    const todos = [];
    v.forEach((d, i) => {
      if (i) for (let k = v[i - 1].k + 1; k < d.k; k++) todos.push({ k, c: v[i - 1].c + ((d.c - v[i - 1].c) * (k - v[i - 1].k)) / (d.k - v[i - 1].k), hueco: true });
      todos.push(d);
    });
    // Si no se ha leído el último (o el primero) y hay columna para él, también es un día.
    if (xs && l.some((d) => d.w !== undefined)) {
      const hueco = (c) => { const i = columna(c); return i > 0 && !esTotal(cab, i) && filas.some((f, q) => q > cab.hasta && f.ps.some((p) => columna(cx(p)) === i && /\d|libre/i.test(p.t))); };
      while (todos.length < 7 && hueco(todos.at(-1).c + paso)) todos.push({ k: todos.at(-1).k + 1, c: todos.at(-1).c + paso });
      while (todos.length < 7 && hueco(todos[0].c - paso)) todos.unshift({ k: todos[0].k - 1, c: todos[0].c - paso });
    }
    // Un hueco solo es un día si de verdad hay sitio para él.
    const lista = todos.filter((d, i) => !d.hueco || (todos[i + 1].c - todos[i - 1].c) > 1.5 * paso);
    if (xs) {
      const total = (i) => esTotal(cab, i);
      const de = lista.map(() => []);
      for (let i = 0; i + 1 < xs.length; i++) {
        const m = (xs[i] + xs[i + 1]) / 2;
        const j = lista.reduce((b, d, q) => (Math.abs(d.c - m) < Math.abs(lista[b].c - m) ? q : b), 0);
        if (Math.abs(lista[j].c - m) < 0.62 * paso && !total(i)) de[j].push(i);
      }
      lista.forEach((d, j) => {
        if (!de[j].length) de[j] = [columna(d.c)];
        d.x0 = xs[Math.min(...de[j])]; d.x1 = xs[Math.max(...de[j]) + 1];
      });
    } else lista.forEach((d, j) => {
      d.x0 = j ? (lista[j - 1].c + d.c) / 2 : d.c - paso / 2;
      d.x1 = lista[j + 1] ? (d.c + lista[j + 1].c) / 2 : d.c + paso / 2;
    });
    return { lista: lista.map((d) => ({ k: d.k, w: d.w, x0: d.x0, x1: d.x1 })), inicio: fechaInicial(v) };
  }
  function esTotal(cab, i) { return cab.filas.some((f) => /\b(total|horas|hrs|obs|notas)/.test(plano(enOrden(filas[f].ps.filter((p) => columna(cx(p)) === i))))); }
  function columna(x) { for (let i = 0; i + 1 < xs.length; i++) if (x >= xs[i] && x < xs[i + 1]) return i; return -1; }

  // Todas las columnas votan por la fecha de la primera: una mal leída no estropea el resto.
  function fechaInicial(v) {
    const votos = new Map(), vota = (n, p) => votos.set(n, (votos.get(n) || 0) + p);
    for (const d of v) {
      if (d.n !== undefined) vota(d.n - d.k, 3);
      else if (d.d !== undefined) {
        const { a, m } = deNumero(hoy);
        for (let q = -1; q <= 2; q++) {
          const f = new Date(Date.UTC(a, m - 1 + q, d.d));
          if (f.getUTCDate() !== d.d) continue;
          const n = Math.round(f / DIA_MS);
          if (d.w === undefined || semana(n) === d.w) vota(n - d.k, 2 - Math.abs(n - hoy) / 100);
        }
      }
    }
    // La fecha del título ("Semana del 29/12 al 4/1").
    const titulo = plano(enOrden(ps.filter((p) => !filas.some((f) => ys && f.ps.includes(p)) || (!ys && cy(p) < filas[0].y1 * 1.5))));
    for (const m of titulo.matchAll(/(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?:\s*[/\-.]\s*(\d{4}|\d{2}))?(?!\d)/g)) {
      const n = fechaCercana(+m[1], +m[2], m[3] && +m[3], hoy);
      if (n !== null) vota(n, 1);
    }
    const lunes = v.filter((d) => d.w !== undefined);
    const cuadra = (n) => lunes.filter((d) => semana(n + d.k) === d.w).length;
    const l = [...votos].map(([n, p]) => [n, p + (lunes.length ? (cuadra(n) / lunes.length) * 4 : 0), cuadra(n)]).sort((a, b) => b[1] - a[1]);
    if (!l.length || (lunes.length >= 3 && l[0][2] < lunes.length / 2)) return null;
    return l[0][0];
  }
}

function enOrden(ps) {
  const l = [...ps].sort((a, b) => cy(a) - cy(b)), lineas = [];
  for (const p of l) {
    const u = lineas.at(-1);
    if (u && cy(p) - cy(u[0]) < 0.6 * Math.max(p.y1 - p.y0, u[0].y1 - u[0].y0)) u.push(p); else lineas.push([p]);
  }
  return lineas.map((u) => u.sort((a, b) => a.x0 - b.x0).map((p) => p.t).join(' ')).join(' ');
}

// --- Nombres ----------------------------------------------------------------

// Cuánto se parece lo escrito a un nombre de la tabla, de 0 a 1.
export function parecido(busca, nombre) {
  const trozos = (t) => plano(t).split(/[^a-z]+/).filter((q) => q.length > 1);
  const a = trozos(busca), b = trozos(nombre);
  if (!a.length || !b.length) return 0;
  const uno = (p) => Math.max(...b.map((q) => (q.startsWith(p) && p.length >= 3 ? 0.97 : 1 - distancia(p, q) / Math.max(p.length, q.length))));
  const l = a.map(uno);
  return 0.6 * l[0] + 0.4 * (l.reduce((s, x) => s + x, 0) / l.length);
}
