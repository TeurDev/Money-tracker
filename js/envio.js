// Envío de fotos para entrenar la IA. Apagado mientras no se abra, en ese móvil,
// un enlace del tipo  .../Money-tracker/#enviar=CODIGO  y se acepte.
// CODIGO es el del programa que guarda las fotos en Google Drive (envio/drive.gs).
// Es secreto: no se escribe en este código, que es público.
const CLAVE = 'cuentamonedas-envio';
const MAXIMO = 60; // fotos en espera, como mucho
let codigo = null, avisar = () => {}, enviando = false, version = 0;
try { codigo = localStorage.getItem(CLAVE); } catch { /* sin guardar */ }

const direccion = (c) => `https://script.google.com/macros/s/${c}/exec`;
// text/plain: así el navegador no pide permiso previo, que Google no contesta.
async function mandar(c, datos) {
  const r = await fetch(direccion(c), {
    method: 'POST', body: JSON.stringify(datos), headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  return r.json();
}

export const activo = () => !!codigo;
export function codigoDelEnlace() {
  const c = location.hash.match(/^#enviar=([\w-]{20,200})$/)?.[1] || null;
  if (c) history.replaceState(null, '', location.pathname + location.search);
  return c;
}
// Comprueba que el programa contesta antes de dejarlo activado.
export async function activar(c) {
  if (!(await mandar(c, { prueba: true })).ok) throw new Error('sin respuesta');
  codigo = c;
  try { localStorage.setItem(CLAVE, c); } catch { /* solo hasta cerrar */ }
  vaciarCola();
}
export async function desactivar() {
  codigo = null;
  try { localStorage.removeItem(CLAVE); } catch { /* nada */ }
  for (const m of await todas()) await borrar(m.id);
  avisar();
}
export function alCambiar(f) { avisar = f; }

// --- Cola: si no hay conexión, las fotos esperan en el móvil ----------------

let base = null;
const memoria = new Map(); // si el navegador no deja guardar
function abrir() {
  base ||= new Promise((bien) => {
    try {
      const p = indexedDB.open('cuentamonedas-envio', 1);
      p.onupgradeneeded = () => p.result.createObjectStore('cola', { keyPath: 'id' });
      p.onsuccess = () => bien(p.result);
      p.onerror = () => bien(null);
    } catch { bien(null); }
  });
  return base;
}
async function cola(modo, hacer) {
  const b = await abrir();
  if (!b) return undefined;
  return new Promise((bien, mal) => {
    const t = b.transaction('cola', modo), p = hacer(t.objectStore('cola'));
    t.oncomplete = () => bien(p.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}
async function todas() {
  const g = (await cola('readonly', (c) => c.getAll()).catch(() => null)) || [];
  return [...g, ...memoria.values()].sort((a, b) => a.orden - b.orden);
}
async function guardar(m) {
  try { if (await cola('readwrite', (c) => c.put(m)) !== undefined) return; } catch { /* sin sitio */ }
  memoria.set(m.id, m);
}
async function borrar(id) {
  memoria.delete(id);
  await cola('readwrite', (c) => c.delete(id)).catch(() => {});
}
export const pendientes = async () => (await todas()).length;

// muestra: { id, foto (JPEG en base64, o null si ya se mandó), datos }
export async function enviarMuestra(muestra) {
  if (!codigo) return;
  const espera = await todas(), anterior = espera.find((m) => m.id === muestra.id);
  await guardar({ ...muestra, foto: muestra.foto || anterior?.foto || null, orden: anterior?.orden || Date.now(), v: `${Date.now()}-${++version}` });
  if (!anterior && espera.length >= MAXIMO) await borrar(espera[0].id);
  vaciarCola();
}

export async function vaciarCola() {
  if (enviando || !codigo) return avisar();
  enviando = true;
  avisar();
  try {
    for (let m; codigo && (m = (await todas())[0]);) {
      const r = await mandar(codigo, { id: m.id, foto: m.foto, datos: m.datos });
      if (!r.ok && !r.descartar) break; // se reintenta más tarde
      const ahora = (await todas()).find((q) => q.id === m.id);
      // Si se ha corregido mientras se enviaba, queda por mandar solo lo nuevo.
      if (!ahora || ahora.v === m.v) await borrar(m.id); else await guardar({ ...ahora, foto: null });
      avisar();
    }
  } catch { /* sin conexión: esperan */ }
  enviando = false;
  avisar();
}
addEventListener('online', vaciarCola);
