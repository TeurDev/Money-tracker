import { CONFIG, MONEDAS } from './config.js';
import { prepararDetector, detectar } from './detector.js';
import { abrirCamara, cerrarCamara, hayLinterna, linterna, vigilar, dejarDeVigilar, capturar } from './camara.js';
import { discosDe, coinciden, votar } from './consenso.js';
import * as caja from './caja.js';
import { enviarMuestra } from './envio.js';

const $ = (id) => document.getElementById(id);
const euros = (c) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const plural = (n, uno, varios) => `${n.toLocaleString('es-ES')} ${n === 1 ? uno : varios}`;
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
const lienzo = $('congelada'), video = $('video'), extra = document.createElement('canvas');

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
  if (conLuz && hayLinterna()) { await ponerLuz(true); await espera(CONFIG.msLinterna); }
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
  if (ocupado) return;
  const mio = turno;
  dejarDeVigilar();
  progreso(0);
  await ponerLuz(!conLuz);
  await espera(CONFIG.msLinterna);
  if (mio === turno && !ocupado && !$('camara').hidden) enDirecto('inicio', false);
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

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function contar(origen) {
  if (ocupado) return;
  const enVivo = origen === video;
  if (enVivo && !video.videoWidth) return;
  ocupado = true;
  const mio = turno;
  dejarDeVigilar();
  $('disparar').disabled = true;
  const opciones = { moneda: moneda.id, referencia: caja.referencia(), catalogo: MONEDAS };
  const primera = capturar(origen, lienzo);
  lienzo.hidden = false; // la imagen se queda fija mientras cuenta
  pista('contando');
  // Se cogen seguidos, antes de que el móvil se mueva. Se analizan de uno en uno.
  const fotogramas = [primera];
  if (enVivo) for (let i = 1; i < CONFIG.fotogramas; i++) {
    await espera(CONFIG.msEntreFotogramas);
    if (mio !== turno) return;
    fotogramas.push(capturar(video, extra));
  }
  let discos = null, r;
  try {
    const inicio = performance.now();
    r = await detectar(fotogramas[0], opciones);
    if (!r.error) {
      const listas = [discosDe(r)];
      // En un móvil lento, uno solo: mejor un resultado que una espera.
      const lento = performance.now() - inicio > CONFIG.msLento;
      for (const f of lento ? [] : fotogramas.slice(1)) {
        const otra = await detectar(f, opciones);
        if (mio !== turno) return;
        listas.push(discosDe(otra));
        if (listas.length === 2 && coinciden(listas[0], listas[1])) break;
      }
      discos = listas.length > 1 ? votar(listas) : listas[0];
    }
  } catch (e) { console.error(e); r = { error: 'fallo' }; }
  if (mio !== turno) return;
  ocupado = false;
  if (!r.error) return revisar(r, discos);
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

// ultimo.discos: cada moneda vista. "cuenta" es lo que vale; tocarla lo cambia.
function revisar(r, discos) {
  ultimo = {
    ancho: r.ancho, alto: r.alto, comprobado: r.comprobado, regla: r.regla,
    referencia: discos.some((d) => d.estado === 'ref'),
    discos: discos.map((d) => ({ ...d, cuenta: d.estado === 'si', aMano: false })),
  };
  $('lupa').classList.remove('cerca');
  mostrar('revision');
  pintarRevision();
}

function pintarRevision() {
  const { discos } = ultimo;
  const si = discos.filter((d) => d.cuenta), no = discos.filter((d) => !d.cuenta && d.estado !== 'ref');
  const n = si.length;
  pintarMarcas();
  $('cuantas').textContent = plural(n, 'moneda', 'monedas');
  $('importe').textContent = euros(n * moneda.centimos);
  $('aviso').textContent = no.length ? explicar(no, n) : 'Todo contado';
  $('aviso').classList.toggle('bien', !no.length);
  // Si no está la referencia elegida, sirve otra de 1 o 2 € que haya a la vista.
  const falta = refActiva() && !ultimo.referencia, ok = ultimo.comprobado && (!falta || !!ultimo.regla);
  $('comprobado').textContent = ok
    ? (ultimo.referencia ? `Comprobado con la de ${nombre(refActiva())}, que no se cuenta.`
      : ultimo.regla && ultimo.regla !== moneda.id ? `Comprobado con una de ${nombre(ultimo.regla)} que hay en la imagen.` : '')
    : falta ? `No veo la de ${nombre(refActiva())} de referencia. ${ultimo.comprobado ? '' : 'Tamaño sin comprobar.'}`
      : 'Sin referencia: el tamaño no está comprobado. Añade una de 1 o 2 €.';
  $('comprobado').classList.toggle('ojo', !ok);
  const mano = discos.filter((d) => d.aMano).length;
  $('corregir').textContent = mano ? `${plural(mano, 'cambiada', 'cambiadas')} a mano.` : '¿Algo mal? Toca esa moneda para corregirlo.';
  $('contabilizar').textContent = no.length ? 'Contabilizar igual' : 'Contabilizar';
  $('contabilizar').hidden = !n;
  $('marcas').setAttribute('aria-label', `${plural(n, 'moneda contada', 'monedas contadas')}. ${no.length ? $('aviso').textContent : ''}`);
}

const METALES = { cobre: ['de cobre', 'de cobre'], oro: ['dorada', 'doradas'] };

// "No contadas: 3 de 50 cént. y 2 encimadas o poco claras."
function explicar(no, contadas) {
  const grupos = new Map();
  for (const d of no) {
    const t = d.estado === 'si' ? ['quitada a mano', 'quitadas a mano']
      : d.motivo === 'forma' ? ['encimada o poco clara', 'encimadas o poco claras']
      : d.motivo === 'cortada' ? ['cortada por el borde', 'cortadas por el borde']
      : d.motivo === 'ajena' ? ['que no parece de euro', 'que no parecen de euro']
      : d.parece && d.parece !== moneda.id ? Array(2).fill(`de ${nombre(d.parece).replace(' ', '\u00a0')}`)
      : d.motivo === 'color' && d.metal !== moneda.metal && METALES[d.metal] ? METALES[d.metal]
      : d.motivo === 'color' ? ['de otro color', 'de otro color'] : ['de otro tamaño', 'de otro tamaño'];
    const g = grupos.get(t[1]) || { t, n: 0 };
    g.n++;
    grupos.set(t[1], g);
  }
  const partes = [...grupos.values()].sort((a, b) => b.n - a.n).map(({ t, n }) => `${n}\u00a0${n === 1 ? t[0] : t[1]}`);
  const lista = partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : partes[0];
  const intrusas = no.filter((d) => d.motivo === 'color' || d.motivo === 'tamano').length;
  return `No contadas: ${sinPunto(lista)}.` + (intrusas > contadas ? ` ¿Seguro que son de ${moneda.nombre}?` : '');
}

// Lo que se escribe encima de cada moneda.
function rotulo(d) {
  if (d.estado === 'ref') return 'ref.';
  if (d.cuenta) return moneda.id.replace('e', ' €');
  if (d.estado === 'si') return 'no';
  if (d.motivo === 'ajena') return 'no €';
  if (d.motivo === 'cortada') return 'cortada';
  if (d.motivo === 'forma') return '?';
  if (d.parece && d.parece !== moneda.id) return d.parece.replace('e', ' €');
  if (d.motivo === 'color' && d.metal !== moneda.metal) return { cobre: 'cobre', oro: 'dorada' }[d.metal] || '?';
  return '?';
}

function pintarMarcas() {
  const c = $('marcas'), { ancho, alto, discos } = ultimo;
  c.width = ancho; c.height = alto;
  const x = c.getContext('2d');
  x.drawImage(lienzo, 0, 0);
  const g = Math.max(ancho, alto) / 400;
  // Con muchas, los nombres de las contadas estorban: basta el círculo verde.
  const todas = discos.length <= 40;
  for (const d of [...discos].sort((a, b) => a.cuenta - b.cuenta)) {
    const mal = !d.cuenta && d.estado !== 'ref';
    x.beginPath();
    x.arc(d.x, d.y, d.r * (mal ? 1.04 : 1), 0, 7);
    x.lineWidth = g * (mal || d.estado === 'ref' ? 1.7 : d.aMano ? 2 : 1);
    x.strokeStyle = mal ? '#ff4d3d' : d.estado === 'ref' ? '#62b6ff' : '#3ddc84';
    if (mal) { x.fillStyle = '#ff4d3d33'; x.fill(); }
    x.stroke();
  }
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  x.strokeStyle = '#181c20';
  x.fillStyle = '#fff';
  for (const d of discos) {
    if (d.cuenta && !todas && !d.aMano) continue;
    const t = rotulo(d), cuerpo = Math.min(g * 9, d.r * (t.length > 4 ? 0.5 : 0.75));
    x.font = `800 ${cuerpo}px Archivo, sans-serif`;
    x.lineWidth = cuerpo * 0.22;
    x.strokeText(t, d.x, d.y); x.fillText(t, d.x, d.y);
  }
}

// Tocar una moneda la cambia. Si se ve demasiado pequeña para atinar con el
// dedo, el primer toque acerca la imagen. Tocar fuera acerca o aleja.
$('lupa').onclick = (e) => {
  const v = $('lupa'), c = $('marcas'), b = c.getBoundingClientRect();
  const lejos = !v.classList.contains('cerca');
  const esc = lejos ? Math.min(b.width / c.width, b.height / c.height) : 1;
  const px = (e.clientX - b.left - (lejos ? (b.width - c.width * esc) / 2 : 0)) / esc;
  const py = (e.clientY - b.top - (lejos ? (b.height - c.height * esc) / 2 : 0)) / esc;
  const d = ultimo.discos.filter((m) => m.estado !== 'ref')
    .map((m) => [Math.hypot(m.x - px, m.y - py) / m.r, m]).filter(([q]) => q < 1.1).sort((a, z) => a[0] - z[0])[0]?.[1];
  if (d && d.r * esc >= 15) {
    d.cuenta = !d.cuenta;
    d.aMano = d.cuenta !== (d.estado === 'si');
    return pintarRevision();
  }
  if (v.classList.toggle('cerca')) v.scrollTo(px - v.clientWidth / 2, py - v.clientHeight / 2);
};

$('contabilizar').onclick = () => {
  const n = ultimo.discos.filter((d) => d.cuenta).length;
  caja.sumar(moneda.id, n, ultimo.discos.filter((d) => !d.cuenta && d.estado === 'no').length);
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
  $('aviso-resumen').textContent = t.dudas ? `${plural(t.dudas, 'moneda se quedó', 'monedas se quedaron')} en rojo sin contar.` : '';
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
