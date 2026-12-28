import { MONEDAS } from './config.js';

// El conteo en curso. De cada moneda se guarda:
//   base   las de fotos anteriores a las que se ha sumado otra
//   foto   las de la última foto
//   packs  cartuchos enteros
//   mano   lo que se ha corregido escribiendo (puede ser negativo)
// Se queda solo en este móvil, por si la página se recarga, hasta borrarlo.
const CLAVE = 'cuentamonedas';
const VACIA = { base: 0, foto: 0, packs: 0, mano: 0 };
const packDe = Object.fromEntries(MONEDAS.map((m) => [m.id, m.pack]));
const suma = (id, c) => c.base + c.foto + c.packs * packDe[id] + c.mano;
let cuenta = leer();

function leer() {
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE)) || {};
    const num = (v) => Math.trunc(Number(v)) || 0;
    return Object.fromEntries(MONEDAS.filter((m) => g[m.id]).map((m) => {
      const c = g[m.id];
      // "n" es como lo guardaba la versión anterior.
      return [m.id, { base: num(c.base ?? c.n), foto: num(c.foto), packs: num(c.packs), mano: num(c.mano) }];
    }));
  } catch { return {}; }
}

function guardar() {
  try {
    if (Object.keys(cuenta).length) localStorage.setItem(CLAVE, JSON.stringify(cuenta));
    else localStorage.removeItem(CLAVE);
  } catch { /* navegación privada: se sigue sin guardar */ }
}

export const contada = (id) => id in cuenta;
export const de = (id) => cuenta[id] || VACIA;
export const total = (id) => suma(id, de(id));
export const sueltas = (id) => total(id) - de(id).packs * packDe[id];

export function poner(id, cambios) {
  const c = { ...de(id), ...cambios };
  c.mano = Math.max(c.mano, c.mano - suma(id, c)); // nunca menos de cero
  cuenta[id] = c;
  guardar();
}
export const escribir = (id, n) => poner(id, { mano: n - (total(id) - de(id).mano) });
export function quitar(id) { delete cuenta[id]; guardar(); }
export function vaciar() { cuenta = {}; guardar(); }

// La siguiente sin contar, dando la vuelta a la lista. null si están todas.
export function siguiente(id) {
  const i = MONEDAS.findIndex((m) => m.id === id);
  return [...MONEDAS.slice(i + 1), ...MONEDAS.slice(0, Math.max(0, i))].find((m) => !contada(m.id)) || null;
}

export const centimos = () => MONEDAS.reduce((t, m) => t + total(m.id) * m.centimos, 0);

// Moneda de referencia: '2e', '1e' o null. Es una preferencia: no se borra al terminar.
const CLAVE_REF = 'cuentamonedas-referencia';
let ref = '2e';
try { ref = { '1e': '1e', '2e': '2e', no: null }[localStorage.getItem(CLAVE_REF) || '2e'] ?? null; } catch { /* sin guardar */ }
export const referencia = () => ref;
export function ponerReferencia(id) {
  ref = id;
  try { localStorage.setItem(CLAVE_REF, id || 'no'); } catch { /* sin guardar */ }
}
