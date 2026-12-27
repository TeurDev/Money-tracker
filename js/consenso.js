// Compara lo que se ha visto en varios fotogramas seguidos. Un brillo o un
// temblor cambia de uno a otro; una moneda, no. Devuelve una lista de discos
// colocados sobre el primer fotograma:
//   { x, y, r, estado: 'si' | 'no' | 'ref', motivo, parece, metal }

export function discosDe(r) {
  return [
    ...(r.referencia ? [{ ...r.referencia, estado: 'ref' }] : []),
    ...r.monedas.map((m) => ({ ...m, estado: 'si' })),
    ...r.dudas.map((d) => ({ ...d, estado: 'no' })),
  ];
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const cerca = (a, b) => dist(a, b) < 0.4 * Math.min(a.r, b.r);

// El móvil se mueve un poco entre fotogramas: se busca el desplazamiento que
// hace coincidir más discos.
function alinear(base, otros) {
  let mejor = { n: 0, d: Infinity, dx: 0, dy: 0 };
  for (const a of base.slice(0, 25)) for (const b of otros) {
    if (Math.abs(a.r / b.r - 1) > 0.12 || dist(a, b) > 3 * a.r) continue;
    const dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy);
    const n = base.filter((p) => otros.some((q) => cerca(p, { x: q.x + dx, y: q.y + dy, r: q.r }))).length;
    if (n > mejor.n || (n === mejor.n && d < mejor.d)) mejor = { n, d, dx, dy };
  }
  return otros.map((o) => ({ ...o, x: o.x + mejor.dx, y: o.y + mejor.dy }));
}

export function coinciden(a, b) {
  const otros = alinear(a, b);
  return a.length === b.length && a.every((p) => otros.some((q) => cerca(p, q) && p.estado === q.estado));
}

export function votar(listas) {
  const base = listas[0], resto = listas.slice(1).map((l) => alinear(base, l));
  const mayoria = Math.floor(listas.length / 2) + 1;
  const res = [];
  const decidir = (d, votos) => {
    const n = (e) => votos.filter((v) => v.estado === e).length;
    const estado = ['ref', 'si', 'no'].find((e) => n(e) >= mayoria);
    if (!estado) {
      // Visto pero sin acuerdo: ante la duda, rojo. Visto una sola vez y mal: ruido.
      if (votos.length >= mayoria || n('si')) res.push({ ...d, estado: 'no', motivo: 'forma', parece: null });
      return;
    }
    const iguales = votos.filter((v) => v.estado === estado);
    const mejor = iguales.map((v) => [iguales.filter((o) => o.parece === v.parece && o.motivo === v.motivo).length, v])
      .sort((a, b) => b[0] - a[0])[0][1];
    res.push({ ...mejor, x: d.x, y: d.y, r: d.r });
  };
  const usados = new Set();
  for (const d of base) {
    const votos = [d];
    for (const l of resto) {
      const v = l.find((q) => !usados.has(q) && cerca(d, q));
      if (v) { votos.push(v); usados.add(v); }
    }
    decidir(d, votos);
  }
  // Lo que el primer fotograma no vio, pero los demás sí.
  resto.forEach((l, i) => l.forEach((d) => {
    if (usados.has(d)) return;
    const votos = [d];
    for (const m of resto.slice(i + 1)) {
      const v = m.find((q) => !usados.has(q) && cerca(d, q));
      if (v) { votos.push(v); usados.add(v); }
    }
    if (votos.length >= mayoria) decidir(d, votos);
  }));
  return res;
}
