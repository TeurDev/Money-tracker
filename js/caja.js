import { MONEDAS } from './config.js';

// Totales del conteo en curso. Se guardan solo en este móvil, por si la página
// se recarga, y se borran al pulsar "Terminar y borrar".
const CLAVE = 'cuentamonedas';
let cuenta = leer(), anterior = null;

function leer() {
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE)) || {};
    return Object.fromEntries(MONEDAS.filter((m) => g[m.id])
      .map((m) => [m.id, { n: Number(g[m.id].n) || 0, dudas: Number(g[m.id].dudas) || 0 }]));
  } catch { return {}; }
}

function cambiar(nueva) {
  anterior = cuenta;
  cuenta = nueva;
  guardar();
}

function guardar() {
  try {
    if (Object.keys(cuenta).length) localStorage.setItem(CLAVE, JSON.stringify(cuenta));
    else localStorage.removeItem(CLAVE);
  } catch { /* navegación privada: se sigue sin guardar */ }
}

export const de = (id) => cuenta[id] || { n: 0, dudas: 0 };
export function sumar(id, n, dudas) {
  const a = de(id);
  cambiar({ ...cuenta, [id]: { n: a.n + n, dudas: a.dudas + dudas } });
}
export const vaciar = () => cambiar({});
export function deshacer() {
  if (!anterior) return;
  cuenta = anterior;
  anterior = null;
  guardar();
}
// Moneda de referencia: '2e', '1e' o null. Es una preferencia: no se borra al terminar.
const CLAVE_REF = 'cuentamonedas-referencia';
let ref = '2e';
try { ref = { '1e': '1e', '2e': '2e', no: null }[localStorage.getItem(CLAVE_REF) || '2e'] ?? null; } catch { /* sin guardar */ }
export const referencia = () => ref;
export function ponerReferencia(id) {
  ref = id;
  try { localStorage.setItem(CLAVE_REF, id || 'no'); } catch { /* sin guardar */ }
}

export const totales = () => MONEDAS.reduce((t, m) => {
  const c = de(m.id);
  return { n: t.n + c.n, centimos: t.centimos + c.n * m.centimos, dudas: t.dudas + c.dudas };
}, { n: 0, centimos: 0, dudas: 0 });
