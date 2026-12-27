import { MONEDAS } from './config.js';
import { prepararDetector, detectar } from './detector.js';
import { abrirCamara, cerrarCamara, hayLinterna, linterna, vigilar, dejarDeVigilar, capturar } from './camara.js';
import * as caja from './caja.js';
import { enviarMuestra } from './envio.js';

const $ = (id) => document.getElementById(id);
const euros = (c) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const plural = (n, uno, varios) => `${n.toLocaleString('es-ES')} ${n === 1 ? uno : varios}`;
const zonas = (n) => plural(n, 'zona sin contar', 'zonas sin contar');
const DEMO = new URLSearchParams(location.search).has('demo');

const PISTAS = {
  abriendo: 'Abriendo la cámara…',
  contando: 'Contando…',
  vacia: 'No veo monedas. Acércate un poco o da más luz.',
  fallo: 'No se ha podido contar. Comprueba la conexión y vuelve a intentarlo.',
  permiso: 'La cámara está bloqueada. Permítela en los ajustes del navegador para esta página.',
  'sin-camara': 'No se ha podido abrir la cámara en este dispositivo.',
};

let moneda = null, ultimo = null, ocupado = false, turno = 0;
const lienzo = $('congelada'), video = $('video');

// --- Navegación -----------------------------------------------------------

function mostrar(id) {
  document.querySelectorAll('.pantalla').forEach((p) => { p.hidden = p.id !== id; });
  scrollTo(0, 0);
}

function irAInicio(reciente) {
  turno++;
  ocupado = false;
  cerrarCamara(video);
  pintarInicio(reciente);
  mostrar('inicio');
}

function pintarInicio(reciente) {
  $('monedas').replaceChildren(...MONEDAS.map((m) => {
    const c = caja.de(m.id), b = document.createElement('button');
    b.type = 'button';
    b.className = 'moneda' + (m.id === reciente ? ' recien' : '');
    b.style.cssText = `--mm:${m.mm};--metal:var(--${m.aro || m.metal});--centro:var(--${m.centro || m.metal});--aro:${m.centro ? 0.024 : 0.008}`;
    b.setAttribute('aria-label', `Contar monedas de ${m.nombre}` + (c.n ? `. Llevas ${c.n}` : ''));
    b.innerHTML = `<span class="disco">${m.cifra}</span><span class="apunte">${c.n
      ? `<strong>${c.n.toLocaleString('es-ES')}</strong><span>${euros(c.n * m.centimos)}</span>`
      : `<span>${m.nombre}</span>`}</span>`;
    b.onclick = () => irACamara(m);
    return b;
  }));
  const t = caja.totales();
  $('total').textContent = euros(t.centimos);
  $('ver-resumen').disabled = !t.n;
}

// --- Cámara ---------------------------------------------------------------

async function irACamara(m, exigirMovimiento = false) {
  moneda = m;
  ocultarMensaje();
  $('camara-moneda').textContent = $('revision-moneda').textContent = m.nombre;
  mostrar('camara');
  lienzo.hidden = true;
  $('sin-camara').hidden = true;
  $('controles').hidden = false;
  $('disparar').disabled = true;
  progreso(0);
  const mio = ++turno;
  if (DEMO) return usarImagen('img/ejemplo.jpg');
  pista('abriendo');
  try {
    await abrirCamara(video);
  } catch (e) {
    if (mio !== turno) return cerrarCamara(video);
    return sinCamara(e.name === 'NotAllowedError' ? 'permiso' : 'sin-camara');
  }
  if (mio !== turno) return moneda && !$('camara').hidden ? undefined : cerrarCamara(video);
  $('linterna').hidden = !hayLinterna();
  if (conLuz && hayLinterna()) await ponerLuz(true);
  if (mio !== turno) return;
  enDirecto('inicio', exigirMovimiento);
}

// Se queda como la dejes mientras la página esté abierta.
let conLuz = false;
async function ponerLuz(si) {
  try { await linterna(si); conLuz = si; } catch (e) { console.warn(e); conLuz = false; $('linterna').hidden = true; }
  $('linterna').setAttribute('aria-pressed', conLuz);
}
$('linterna').onclick = async () => {
  await ponerLuz(!conLuz);
  // La imagen tarda un momento en adaptarse: se vuelve a esperar a que esté quieta.
  if (!ocupado && !$('camara').hidden) enDirecto('inicio', false);
};

function enDirecto(clave, exigirMovimiento) {
  pista(clave);
  lienzo.hidden = true;
  $('disparar').disabled = false;
  vigilar(video, { progreso, exigirMovimiento, alQuedarseQuieto: () => contar(video) });
}

function sinCamara(clave) {
  dejarDeVigilar();
  pista(clave);
  $('controles').hidden = true;
  $('sin-camara').hidden = false;
}

const nombre = (id) => MONEDAS.find((m) => m.id === id).nombre;
const sinPunto = (t) => t.replace(/\.$/, '');
// La referencia solo se usa si no se están contando justo las de ese tipo.
const refActiva = () => (caja.referencia() !== moneda.id ? caja.referencia() : null);
function pista(clave) {
  $('pista').textContent = clave !== 'inicio' ? PISTAS[clave]
    : refActiva() ? `Pon también una de ${nombre(refActiva())} como referencia. Encuadra todo y deja el móvil quieto.`
      : caja.referencia() ? `Se cuentan todas las de ${moneda.nombre}, sin apartar ninguna. Encuadra todo y deja el móvil quieto.`
        : 'Encuadra la bandeja entera y deja el móvil quieto.';
}
const progreso = (p) => $('disparar').style.setProperty('--quieto', p);

async function contar(origen) {
  if (ocupado) return;
  const enVivo = origen === video;
  if (enVivo && !video.videoWidth) return;
  ocupado = true;
  const mio = turno;
  dejarDeVigilar();
  $('disparar').disabled = true;
  const imagen = capturar(origen, lienzo);
  lienzo.hidden = false; // la imagen se queda fija mientras cuenta
  pista('contando');
  let r;
  try { r = await detectar(imagen, { moneda: moneda.id, referencia: caja.referencia(), catalogo: MONEDAS }); } catch (e) { console.error(e); r = { error: 'fallo' }; }
  if (mio !== turno) return;
  ocupado = false;
  if (!r.error) return revisar(r);
  progreso(0);
  if (enVivo) enDirecto(r.error, true); else sinCamara(r.error);
}

function usarImagen(url) {
  const img = new Image();
  img.onload = () => contar(img);
  img.onerror = () => sinCamara('fallo');
  img.src = url;
}

// --- Revisión -------------------------------------------------------------

function revisar(r) {
  ultimo = r;
  const n = r.monedas.length, d = r.dudas.length;
  pintarMarcas(r);
  $('cuantas').textContent = plural(n, 'moneda', 'monedas');
  $('importe').textContent = euros(n * moneda.centimos);
  $('aviso').textContent = d ? explicar(r) : 'Todo contado';
  $('aviso').classList.toggle('bien', !d);
  const falta = refActiva() && !r.referencia;
  $('comprobado').textContent = r.comprobado && !falta
    ? (r.referencia ? `Tamaño comprobado con la de ${sinPunto(nombre(refActiva()))}. Esa no se cuenta.` : '')
    : falta ? `No veo la de ${nombre(refActiva())} de referencia. ${r.comprobado ? '' : 'Tamaño sin comprobar.'}`
      : 'Sin referencia: el tamaño no está comprobado.';
  $('comprobado').classList.toggle('ojo', !!falta || !r.comprobado);
  $('contabilizar').textContent = d ? 'Contabilizar igual' : 'Contabilizar';
  $('contabilizar').hidden = !n;
  $('marcas').setAttribute('aria-label', `${plural(n, 'moneda marcada', 'monedas marcadas')} en verde. En rojo, ${zonas(d)}.`);
  $('lupa').classList.remove('cerca');
  mostrar('revision');
}

// "No contadas: 3 de 50 cént. y 2 encimadas o poco claras."
function explicar(r) {
  const grupos = new Map();
  const mas = (t) => grupos.set(t, (grupos.get(t) || 0) + 1);
  for (const m of r.motivos) {
    if (m.motivo === 'forma') mas('forma');
    else if (m.motivo === 'ajena') mas('que no parece de euro');
    else mas(m.parece && m.parece !== moneda.id ? `de ${nombre(m.parece).replace(' ', '\u00a0')}` : m.motivo === 'color' ? 'de otro color' : 'de otro tamaño');
  }
  const partes = [...grupos].sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${n}\u00a0${t === 'forma' ? (n === 1 ? 'encimada o poco clara' : 'encimadas o poco claras') : t}`);
  const lista = partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : partes[0];
  const intrusas = r.motivos.filter((m) => m.motivo === 'color' || m.motivo === 'tamano').length;
  return `No contadas: ${sinPunto(lista)}.` + (intrusas > r.monedas.length ? ` ¿Seguro que son de ${moneda.nombre}?` : '');
}

function pintarMarcas(r) {
  const c = $('marcas');
  c.width = r.ancho; c.height = r.alto;
  const x = c.getContext('2d');
  x.drawImage(lienzo, 0, 0);
  const g = Math.max(r.ancho, r.alto) / 400;
  x.lineJoin = 'round';
  x.lineWidth = g;
  x.strokeStyle = '#3ddc84';
  for (const m of r.monedas) { x.beginPath(); x.arc(m.x, m.y, m.r, 0, 7); x.stroke(); }
  x.lineWidth = g * 1.7;
  x.strokeStyle = '#ff4d3d';
  x.fillStyle = '#ff4d3d33';
  for (const d of r.dudas) {
    x.beginPath();
    d.puntos.forEach(([px, py]) => x.lineTo(px, py));
    x.closePath(); x.fill(); x.stroke();
  }
  if (r.referencia) {
    const { x: rx, y: ry, r: rr } = r.referencia;
    x.lineWidth = g * 1.7;
    x.strokeStyle = '#62b6ff';
    x.beginPath(); x.arc(rx, ry, rr, 0, 7); x.stroke();
  }
  // Sobre cada moneda equivocada, cuál parece.
  x.font = `800 ${g * 8}px Archivo, sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineWidth = g * 1.6;
  x.strokeStyle = '#181c20';
  x.fillStyle = '#fff';
  for (const m of r.motivos) if (m.parece && m.parece !== moneda.id) {
    const t = m.parece.replace('e', ' €');
    x.strokeText(t, m.x, m.y); x.fillText(t, m.x, m.y);
  }
}

$('lupa').onclick = (e) => {
  const v = $('lupa'), c = $('marcas'), caja = v.getBoundingClientRect();
  if (v.classList.toggle('cerca')) {
    const e0 = Math.min(caja.width / c.width, caja.height / c.height);
    const px = (e.clientX - caja.left - (caja.width - c.width * e0) / 2) / e0;
    const py = (e.clientY - caja.top - (caja.height - c.height * e0) / 2) / e0;
    v.scrollTo(px - caja.width / 2, py - caja.height / 2);
  }
};

$('contabilizar').onclick = () => {
  const n = ultimo.monedas.length;
  caja.sumar(moneda.id, n, ultimo.dudas.length);
  enviarMuestra(lienzo, ultimo, moneda.id);
  irAInicio(moneda.id);
  mensaje(`${plural(n, 'moneda', 'monedas')} de ${moneda.nombre}`);
};

// --- Resumen --------------------------------------------------------------

function irAResumen() {
  const t = caja.totales();
  $('filas').replaceChildren(...MONEDAS.filter((m) => caja.de(m.id).n).map((m) => {
    const n = caja.de(m.id).n, f = document.createElement('tr');
    f.innerHTML = `<th scope="row">${m.nombre}</th><td>${n.toLocaleString('es-ES')}</td><td>${euros(n * m.centimos)}</td>`;
    return f;
  }));
  $('total-monedas').textContent = t.n.toLocaleString('es-ES');
  $('total-resumen').textContent = euros(t.centimos);
  $('aviso-resumen').textContent = t.dudas ? `Has aceptado ${zonas(t.dudas)}. Suma esas monedas a mano.` : '';
  ocultarMensaje();
  mostrar('resumen');
}

// --- Mensaje con "Deshacer" -----------------------------------------------

let tiempo = 0;
function mensaje(texto) {
  $('mensaje').firstElementChild.textContent = texto;
  $('mensaje').hidden = false;
  clearTimeout(tiempo);
  tiempo = setTimeout(ocultarMensaje, 4000);
}
function ocultarMensaje() { $('mensaje').hidden = true; }

$('mensaje').lastElementChild.onclick = () => { caja.deshacer(); ocultarMensaje(); pintarInicio(); };

// --- Botones --------------------------------------------------------------

$('disparar').onclick = () => contar(video);
$('reintentar').onclick = () => irACamara(moneda);
$('repetir').onclick = () => irACamara(moneda, true);
$('cerrar-camara').onclick = $('cerrar-revision').onclick = $('seguir').onclick = () => irAInicio();
$('ver-resumen').onclick = irAResumen;
$('terminar').onclick = () => { caja.vaciar(); irAInicio(); mensaje('Conteo borrado'); };
$('ejemplo').onclick = () => usarImagen('img/ejemplo.jpg');
$('archivo').onchange = (e) => {
  const f = e.target.files[0];
  if (f) usarImagen(URL.createObjectURL(f));
  e.target.value = '';
};

// Al cambiar de app el móvil apaga la cámara: se vuelve a abrir al regresar.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (!ocupado) cerrarCamara(video); }
  else if (!$('camara').hidden && !ocupado && !DEMO && $('sin-camara').hidden) irACamara(moneda);
});

document.querySelectorAll('input[name=ref]').forEach((i) => {
  i.checked = i.value === (caja.referencia() || '');
  i.onchange = () => caja.ponerReferencia(i.value || null);
});

pintarInicio();
prepararDetector();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
