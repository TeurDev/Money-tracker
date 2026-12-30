import { CONFIG, MONEDAS } from './config.js';
import { prepararDetector, detectar } from './detector.js';
import { abrirCamara, cerrarCamara, hayLinterna, linterna, vigilar, dejarDeVigilar, capturar } from './camara.js';
import { discosDe, coinciden, votar } from './consenso.js';
import * as caja from './caja.js';
import * as envio from './envio.js';

const $ = (id) => document.getElementById(id);
const euros = (c) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const DEMO = new URLSearchParams(location.search).has('demo');
const icono = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
const corto = (m) => m.nombre.replace(' cént.', ''); // "20", "1 €"
const nombre = (id) => MONEDAS.find((m) => m.id === id).nombre;

const PISTAS = {
  abriendo: 'Abriendo la cámara…',
  contando: 'Contando…',
  vacia: 'No veo monedas. Acércate un poco o da más luz.',
  fallo: 'No se ha podido contar. Comprueba la conexión y vuelve a intentarlo.',
  permiso: 'La cámara está bloqueada. Permítela en los ajustes del navegador para esta página.',
  'sin-camara': 'No se ha podido abrir la cámara en este dispositivo.',
};

let moneda = null, ocupado = false, turno = 0;
// Lo visto en la última foto de cada moneda, para poder volver a ella desde la
// lista. Solo en memoria: al cerrar o recargar la página desaparece.
const fotos = new Map();
const lienzo = $('congelada'), video = $('video'), extra = document.createElement('canvas');

// --- Lista ----------------------------------------------------------------

function mostrar(id) {
  document.querySelectorAll('.pantalla').forEach((p) => { p.hidden = p.id !== id; });
  scrollTo(0, 0);
}

function irALista() {
  enviarFoto();
  turno++;
  ocupado = false;
  cerrarCamara(video);
  // Un cero solo cuenta como hecho si se ha dicho "No tengo" o "Seguir".
  if (!$('revision').hidden && !caja.total(moneda.id)) { caja.quitar(moneda.id); fotos.delete(moneda.id); }
  preguntarBorrar(false);
  pintarLista();
  mostrar('inicio');
}

const disco = (m) => `<span class="hueco"><span class="disco" style="--mm:${m.mm};--metal:var(--${m.aro || m.metal});--centro:var(--${m.centro || m.metal});--borde:${m.centro ? 0.15 : 0.04}">${m.cifra}</span></span>`;

function pintarLista() {
  const primera = MONEDAS.find((m) => !caja.contada(m.id));
  $('titulo').textContent = primera ? 'Monedas' : 'Todo contado';
  $('monedas').replaceChildren(...MONEDAS.map((m) => {
    const hecha = caja.contada(m.id), n = caja.total(m.id), { packs } = caja.de(m.id), b = document.createElement('button');
    b.type = 'button';
    b.className = 'moneda' + (m === primera ? ' toca' : '');
    b.setAttribute('aria-label', hecha ? `${m.nombre}: ${n}. Cambiar` : `Contar las de ${m.nombre}`);
    b.innerHTML = `${disco(m)}<span class="nombre">${m.nombre}${packs
      ? `<small>${packs} ${packs === 1 ? 'pack' : 'packs'} y ${caja.sueltas(m.id)} sueltas</small>` : ''}</span>${hecha
      ? `<span class="hecha"><strong>${n}</strong>${icono('lapiz')}</span>` : '<span class="contar">Contar</span>'}`;
    b.onclick = () => (hecha ? irAResultado(m) : irACamara(m));
    return b;
  }));
  $('importe').textContent = `Importe: ${euros(caja.centimos())}`;
  $('terminar').disabled = !MONEDAS.some((m) => caja.contada(m.id));
  const r = caja.referencia();
  $('referencia').textContent = r ? `Referencia ${nombre(r)}` : 'Sin referencia';
}

function preguntarBorrar(si) {
  $('pie').hidden = si;
  $('pie-borrar').hidden = !si;
}
$('terminar').onclick = () => { preguntarBorrar(true); $('no-borrar').focus({ preventScroll: true }); };
$('no-borrar').onclick = () => preguntarBorrar(false);
$('borrar').onclick = () => { caja.vaciar(); fotos.clear(); preguntarBorrar(false); pintarLista(); };

// --- Moneda de referencia -------------------------------------------------

function pintarReferencias() {
  const filas = [['2e', 'De 2 €', 'La más fiable'], ['1e', 'De 1 €', 'Si no tienes una de 2 €'], [null, 'Ninguna', 'Puede fallar más']];
  $('referencias').replaceChildren(...filas.map(([id, titulo, detalle]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', caja.referencia() === id);
    b.innerHTML = `${id ? disco(MONEDAS.find((m) => m.id === id)) : '<span class="hueco"></span>'}<span class="nombre">${titulo}<small>${detalle}</small></span>${icono('bien')}`;
    b.onclick = () => { caja.ponerReferencia(id); $('hoja').close(); pintarLista(); };
    return b;
  }));
}
$('abrir-referencia').onclick = () => { pintarReferencias(); $('hoja').showModal(); };
$('hoja').onclick = (e) => { if (e.target === $('hoja')) $('hoja').close(); }; // tocar fuera

// --- Cámara ---------------------------------------------------------------

const EJEMPLO = 'img/ejemplo.jpg';
let propia = true; // la de ejemplo no se envía
let modo = 'nueva'; // qué hacer con la próxima foto: 'nueva' cambia la anterior, 'sumar' la añade

async function irACamara(m, exigirMovimiento = false) {
  enviarFoto();
  moneda = m;
  modo = 'nueva';
  $('camara-moneda').textContent = m.nombre;
  const antes = caja.sueltas(m.id) > 0, sig = caja.siguiente(m.id);
  $('modos').hidden = !antes;
  $('no-tengo').hidden = antes;
  $('no-tengo').textContent = sig ? `No tengo, seguir con las de ${corto(sig)}` : 'No tengo, ver la lista';
  $('modo-sumar').textContent = `Sumar a las ${caja.total(m.id)}`;
  pintarModo();
  mostrar('camara');
  lienzo.hidden = true;
  propia = true;
  $('sin-camara').hidden = true;
  $('controles').hidden = false;
  $('disparar').disabled = true;
  progreso(0);
  const mio = ++turno;
  ocupado = false;
  if (DEMO) return usarImagen(EJEMPLO);
  pista('abriendo');
  try {
    await abrirCamara(video);
  } catch (e) {
    if (mio !== turno) return $('camara').hidden ? cerrarCamara(video) : undefined;
    return sinCamara(e.name === 'NotAllowedError' ? 'permiso' : 'sin-camara');
  }
  if (mio !== turno) return $('camara').hidden ? cerrarCamara(video) : undefined;
  $('linterna').hidden = !hayLinterna();
  if (conLuz && hayLinterna()) { await ponerLuz(true); await espera(CONFIG.msLinterna); }
  if (mio !== turno) return;
  // Si ya había una foto, no se dispara sola hasta elegir qué hacer con ella.
  if (antes) { pista('inicio'); $('disparar').disabled = false; } else enDirecto('inicio', exigirMovimiento);
}

function pintarModo() {
  $('modo-nueva').setAttribute('aria-pressed', modo === 'nueva');
  $('modo-sumar').setAttribute('aria-pressed', modo === 'sumar');
}
for (const m of ['nueva', 'sumar']) $(`modo-${m}`).onclick = () => {
  modo = m;
  pintarModo();
  if (!ocupado && !$('disparar').disabled && !$('controles').hidden) enDirecto('inicio', true);
};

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
  vigilar(video, { progreso, exigirMovimiento, alQuedarseQuieto: () => contar(video, true) });
}

function sinCamara(clave) {
  dejarDeVigilar();
  pista(clave);
  lienzo.hidden = true;
  $('controles').hidden = true;
  $('sin-camara').hidden = false;
}

// La referencia solo se usa si no se están contando justo las de ese tipo.
const refActiva = () => (caja.referencia() !== moneda.id ? caja.referencia() : null);
function pista(clave) {
  $('pista').textContent = clave === 'otras' ? `No veo ninguna de ${moneda.nombre.replace(/\.$/, '')}. Cámbialas, o pulsa el botón para contar igual.`
    : clave !== 'inicio' ? PISTAS[clave]
      : refActiva() ? `Pon las de ${moneda.nombre} y una de ${nombre(refActiva())} a un lado`
        : `Pon las de ${moneda.nombre}` + (caja.referencia() ? ', sin apartar ninguna' : '');
}
const progreso = (p) => $('disparar').style.setProperty('--quieto', p);

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function contar(origen, sola = false) {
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
  if (!r.error) {
    // Al pasar de una moneda a otra puede quedar la bandeja de antes: si se ha
    // disparado sola y no hay ninguna de las que tocan, se sigue esperando.
    if (!sola || discos.some((d) => d.estado === 'si')) return guardarFoto(r, discos);
    r.error = 'otras';
  }
  progreso(0);
  if (enVivo) enDirecto(r.error, true); else sinCamara(r.error);
}

function usarImagen(url) {
  const img = new Image();
  img.onload = () => { propia = url !== EJEMPLO; contar(img); };
  img.onerror = () => sinCamara('fallo');
  img.src = url;
}

function noTengo() {
  caja.quitar(moneda.id);
  caja.poner(moneda.id, {});
  fotos.delete(moneda.id);
  siguiente();
}

function siguiente() {
  const m = caja.siguiente(moneda.id);
  if (!m) return irALista();
  dejarDeVigilar();
  irACamara(m, true);
}

// --- Resultado ------------------------------------------------------------

// foto.discos: cada moneda vista. "cuenta" es lo que vale; tocarla lo cambia.
function guardarFoto(r, discos) {
  const copia = document.createElement('canvas');
  copia.width = r.ancho; copia.height = r.alto;
  copia.getContext('2d').drawImage(lienzo, 0, 0);
  const foto = {
    imagen: copia, ancho: r.ancho, alto: r.alto, comprobado: r.comprobado, regla: r.regla, refPedida: refActiva(),
    referencia: discos.some((d) => d.estado === 'ref'),
    discos: discos.map((d) => ({ ...d, cuenta: d.estado === 'si' })).sort((a, b) => a.y - b.y),
  };
  // En JPEG ocupa mucha menos memoria que en un lienzo.
  const imagen = new Image();
  imagen.onload = () => { foto.imagen = imagen; copia.width = copia.height = 0; };
  imagen.src = copia.toDataURL('image/jpeg', 0.9);
  if (propia) {
    const f = new Date(), dos = (n) => String(n).padStart(2, '0');
    foto.id = `${moneda.id}-${f.getFullYear()}${dos(f.getMonth() + 1)}${dos(f.getDate())}-${dos(f.getHours())}${dos(f.getMinutes())}${dos(f.getSeconds())}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
    foto.vistas = foto.discos.filter((d) => d.cuenta).length;
  }
  fotos.set(moneda.id, foto);
  const c = caja.de(moneda.id), n = foto.discos.filter((d) => d.cuenta).length;
  caja.poner(moneda.id, modo === 'sumar' ? { base: c.base + c.foto + c.mano, foto: n, mano: 0 } : { base: 0, foto: n, mano: 0 });
  irAResultado(moneda);
}

function irAResultado(m) {
  turno++;
  dejarDeVigilar();
  moneda = m;
  $('revision-moneda').textContent = m.nombre;
  $('lupa').classList.remove('cerca');
  desplegar(false);
  teclear(null);
  pintarResultado();
  mostrar('revision');
}

const foto = () => fotos.get(moneda.id);
const fallosDe = (f) => f.discos.filter((d) => d.estado === 'no' || (d.estado === 'si' && !d.cuenta));

function pintarResultado() {
  const f = foto(), c = caja.de(moneda.id), sig = caja.siguiente(moneda.id);
  ponerNumero($('cuantas'), caja.total(moneda.id));
  $('fila-packs').hidden = !moneda.pack;
  $('packs-de').textContent = `Packs de ${moneda.pack}`;
  $('packs').textContent = c.packs;
  $('pack-menos').disabled = !c.packs;
  $('repetir').lastElementChild.textContent = f || c.base + c.foto ? 'Repetir foto' : 'Hacer foto';
  $('seguir').textContent = sig ? `Seguir con las de ${corto(sig)}` : 'Ver la lista';
  $('marcas').hidden = !f;
  $('sin-foto').hidden = !!f;
  if (f) pintarMarcas(f);
  pintarErrores(f);
}

function ponerNumero(e, n) {
  e.textContent = n;
  e.classList.toggle('larga', String(n).length > 3);
}

const METALES = { cobre: 'Es de cobre', oro: 'Es dorada' };
function motivo(d) {
  if (d.estado === 'si') return 'Quitada a mano';
  if (d.cuenta) return 'Contada';
  if (d.motivo === 'forma') return 'Encimada o poco clara';
  if (d.motivo === 'cortada') return 'Cortada por el borde';
  if (d.metal === 'quemada') return 'Tapada por un reflejo';
  if (d.motivo === 'ajena') return 'No parece de euro';
  if (d.parece && d.parece !== moneda.id) return `Parece de ${nombre(d.parece)}`;
  if (d.motivo === 'color') return (d.metal !== moneda.metal && METALES[d.metal]) || 'Es de otro color';
  return 'Es de otro tamaño';
}

function pintarErrores(f) {
  const fallos = f ? fallosDe(f) : [], notas = [];
  if (f) {
    const contadas = f.discos.filter((d) => d.cuenta).length;
    if (fallos.filter((d) => !d.cuenta && (d.motivo === 'color' || d.motivo === 'tamano')).length > contadas) notas.push(`¿Seguro que son de ${moneda.nombre}?`);
    if (f.refPedida && !f.referencia && !f.comprobado) notas.push(`No veo la de ${nombre(f.refPedida)}: el tamaño está sin comprobar`);
  }
  const quedan = fallos.filter((d) => !d.cuenta).length + notas.length;
  $('errores').hidden = !(fallos.length + notas.length);
  $('correcto').hidden = !$('errores').hidden;
  $('errores-texto').textContent = !quedan ? 'Todo comprobado' : quedan === 1 ? 'Hay 1 error, compruébalo' : `Hay ${quedan} errores, compruébalos`;
  $('correcto').textContent = !f ? (caja.de(moneda.id).foto ? 'La foto ya no está guardada' : 'Puesto a mano')
    : f.comprobado ? 'Todas correctas' : 'Sin referencia: tamaño sin comprobar';
  $('lista-errores').replaceChildren(...notas.map((t) => {
    const li = document.createElement('li');
    li.innerHTML = '<b>!</b><span></span>';
    li.lastElementChild.textContent = t;
    return li;
  }), ...fallos.map((d, i) => {
    const li = document.createElement('li');
    li.className = d.cuenta ? 'contada' : '';
    li.innerHTML = `<b>${i + 1}</b><span>${motivo(d)}</span><button type="button" aria-label="${d.cuenta ? 'Quitar' : 'Contar'} la moneda ${i + 1}">${d.cuenta ? 'Quitar' : 'Contarla'}</button>`;
    li.lastElementChild.onclick = () => {
      alternar(d);
      $('lista-errores').querySelectorAll('li')[notas.length + i]?.querySelector('button')?.focus({ preventScroll: true });
    };
    return li;
  }));
}

function alternar(d) {
  d.cuenta = !d.cuenta;
  caja.poner(moneda.id, { foto: caja.de(moneda.id).foto + (d.cuenta ? 1 : -1) });
  pintarResultado();
}

function desplegar(si) {
  $('desplegar').setAttribute('aria-expanded', si);
  $('lista-errores').hidden = !si;
}
$('desplegar').onclick = () => desplegar($('lista-errores').hidden);

// Lo que se escribe encima de cada moneda.
function rotulo(d) {
  if (d.estado === 'ref') return 'ref.';
  if (d.cuenta) return corto(moneda);
  if (d.estado === 'si') return 'no';
  if (d.motivo === 'ajena') return 'no €';
  if (d.motivo === 'cortada') return 'cortada';
  if (d.motivo !== 'forma' && d.parece && d.parece !== moneda.id) return corto(MONEDAS.find((m) => m.id === d.parece));
  if (d.motivo === 'color' && d.metal !== moneda.metal) return { cobre: 'cobre', oro: 'dorada' }[d.metal] || '?';
  return '?';
}

function pintarMarcas(f) {
  const c = $('marcas'), { ancho, alto, discos } = f, fallos = fallosDe(f);
  c.width = ancho; c.height = alto;
  const x = c.getContext('2d');
  x.drawImage(f.imagen, 0, 0);
  const g = Math.max(ancho, alto) / 400;
  // Con muchas, los nombres de las contadas estorban: basta el círculo verde.
  const todas = discos.length <= 40;
  for (const d of [...discos].sort((a, b) => a.cuenta - b.cuenta)) {
    const mal = !d.cuenta && d.estado !== 'ref';
    x.beginPath();
    x.arc(d.x, d.y, d.r * (mal ? 1.04 : 1), 0, 7);
    x.lineWidth = g * (mal || d.estado === 'ref' ? 1.7 : d.estado === 'no' ? 2 : 1);
    x.strokeStyle = mal ? '#ff5a48' : d.estado === 'ref' ? '#7cc0ff' : '#46e08c';
    if (mal) { x.fillStyle = '#ff5a4833'; x.fill(); }
    x.stroke();
  }
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  x.strokeStyle = '#181c20';
  x.fillStyle = '#fff';
  for (const d of discos) {
    if (d.cuenta && !todas && d.estado === 'si') continue;
    const t = rotulo(d), cuerpo = Math.min(g * 9, d.r * (t.length > 4 ? 0.5 : 0.75));
    x.font = `800 ${cuerpo}px Onest, sans-serif`;
    x.lineWidth = cuerpo * 0.22;
    x.strokeText(t, d.x, d.y); x.fillText(t, d.x, d.y);
  }
  // El mismo número que lleva en la lista de errores.
  fallos.forEach((d, i) => {
    if (d.cuenta) return;
    const r = Math.max(g * 5.5, d.r * 0.3);
    const px = Math.min(ancho - r, Math.max(r, d.x + d.r * 0.78)), py = Math.min(alto - r, Math.max(r, d.y - d.r * 0.78));
    x.beginPath(); x.arc(px, py, r, 0, 7);
    x.fillStyle = '#fff'; x.fill();
    x.fillStyle = '#a3271d';
    x.font = `800 ${r * 1.25}px Onest, sans-serif`;
    x.fillText(i + 1, px, py + r * 0.06);
  });
  const n = discos.filter((d) => d.cuenta).length;
  c.setAttribute('aria-label', `Foto de la bandeja: ${n} contadas, ${fallos.filter((d) => !d.cuenta).length} sin contar`);
}

// Tocar una moneda la cambia. Si se ve demasiado pequeña para atinar con el
// dedo, el primer toque acerca la imagen. Tocar fuera acerca o aleja.
$('lupa').onclick = (e) => {
  if (!foto()) return;
  const v = $('lupa'), c = $('marcas'), b = c.getBoundingClientRect();
  const lejos = !v.classList.contains('cerca');
  const esc = lejos ? Math.min(b.width / c.width, b.height / c.height) : 1;
  const px = (e.clientX - b.left - (lejos ? (b.width - c.width * esc) / 2 : 0)) / esc;
  const py = (e.clientY - b.top - (lejos ? (b.height - c.height * esc) / 2 : 0)) / esc;
  const d = foto().discos.filter((m) => m.estado !== 'ref')
    .map((m) => [Math.hypot(m.x - px, m.y - py) / m.r, m]).filter(([q]) => q < 1.1).sort((a, z) => a[0] - z[0])[0]?.[1];
  // Mientras se escribe el número, la foto solo se mira.
  if (d && d.r * esc >= 15 && tecleo === null) return alternar(d);
  if (v.classList.toggle('cerca')) v.scrollTo(px - v.clientWidth / 2, py - v.clientHeight / 2);
};

// --- Envío de fotos para la IA (solo si se ha activado en este móvil) ---------

// Se manda al salir del resultado, ya corregido. Si luego se corrige otra vez, se
// manda de nuevo solo el dato.
function enviarFoto() {
  if ($('revision').hidden || !envio.activo()) return;
  const f = foto(), c = caja.de(moneda.id);
  if (!f?.id) return;
  const datos = {
    moneda: moneda.id, referencia: f.refPedida, ancho: f.ancho, alto: f.alto, comprobado: f.comprobado,
    contadasPorLaApp: f.vistas, reales: Math.max(0, c.foto + c.mano),
    discos: f.discos.map((d) => ({ x: Math.round(d.x), y: Math.round(d.y), r: Math.round(d.r * 10) / 10, estado: d.estado, motivo: d.motivo, parece: d.parece, metal: d.metal, cuenta: d.cuenta })),
  };
  const texto = JSON.stringify(datos);
  if (texto === f.enviado) return;
  const src = f.imagen.src || f.imagen.toDataURL('image/jpeg', 0.9);
  envio.enviarMuestra({ id: f.id, foto: f.enviado ? null : src.split(',')[1], datos });
  f.enviado = texto;
}

async function pintarEnvio() {
  const n = envio.activo() ? await envio.pendientes() : 0;
  $('ver-envio').hidden = !envio.activo();
  $('ver-envio').textContent = n ? `Fotos por enviar: ${n}` : 'Envío de fotos activado';
}
envio.alCambiar(pintarEnvio);

function preguntarEnvio(codigo) {
  const pon = (titulo, texto, no, si) => {
    $('envio-titulo').textContent = titulo; $('envio-texto').textContent = texto;
    $('envio-no').textContent = no; $('envio-si').textContent = si;
  };
  $('envio-no').onclick = () => $('envio').close();
  $('envio-si').disabled = false;
  if (codigo) {
    pon('¿Enviar las fotos?', 'Cada foto que cuentes en este móvil se guardará en el Google Drive de quien te ha pasado el enlace, para enseñar a la app a contar mejor. Se envía la imagen entera: que salga solo la bandeja.', 'No', 'Sí, enviar');
    $('envio-si').onclick = async () => {
      $('envio-si').disabled = true;
      $('envio-si').textContent = 'Probando…';
      try { await envio.activar(codigo); $('envio').close(); pintarEnvio(); } catch (e) {
        console.warn(e);
        pon('No ha funcionado', 'No contesta el programa que guarda las fotos. Mira si hay conexión. Si la hay, en Google revisa que el acceso sea para «Cualquier usuario».', 'Cerrar', 'Reintentar');
        $('envio-si').disabled = false;
      }
    };
  } else {
    pon('Envío de fotos activado', 'Las fotos que cuentas se guardan en el Google Drive de quien te pasó el enlace. Si no hay conexión, esperan aquí y se mandan después.', 'Dejar de enviar', 'Vale');
    $('envio-no').onclick = async () => { await envio.desactivar(); $('envio').close(); };
    $('envio-si').onclick = () => $('envio').close();
  }
  if (!$('envio').open) $('envio').showModal();
}
$('ver-envio').onclick = () => preguntarEnvio(null);
function mirarEnlace() { const c = envio.codigoDelEnlace(); if (c) preguntarEnvio(c); }
addEventListener('hashchange', mirarEnlace);

// --- Cambiar el número a mano ----------------------------------------------

let tecleo = null, nuevo = false; // nuevo: lo primero que se escriba sustituye al número

function teclear(texto, esNuevo = false) {
  tecleo = texto;
  nuevo = esNuevo;
  $('ver').hidden = texto !== null;
  $('teclear').hidden = texto === null;
  if (texto === null) return;
  ponerNumero($('tecleado'), texto || '0');
  $('tecleado').classList.toggle('nuevo', nuevo);
}
const MAXIMO = 9999;
const tecla = (k) => teclear(k === 'Borrar' ? tecleo.slice(0, -1) : String(Number((nuevo ? '' : tecleo) + k)).slice(0, 4));
const salto = (d) => teclear(String(Math.min(MAXIMO, Math.max(0, Number(tecleo) + d))));
$('teclas').replaceChildren(...['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Borrar', '0', 'Listo'].map((k) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = k;
  if (k === 'Listo') b.className = 'listo';
  b.onclick = k !== 'Listo' ? () => tecla(k) : () => {
    caja.escribir(moneda.id, Number(tecleo));
    teclear(null);
    pintarResultado();
  };
  return b;
}));
$('una-menos').onclick = () => salto(-1);
$('una-mas').onclick = () => salto(1);
const cambiar = () => teclear(String(caja.total(moneda.id)), true);

function aMano() {
  cerrarCamara(video);
  ocupado = false;
  irAResultado(moneda);
  cambiar();
}

// --- Botones --------------------------------------------------------------

$('disparar').onclick = () => contar(video);
$('reintentar').onclick = () => irACamara(moneda);
$('repetir').onclick = () => irACamara(moneda, true);
$('a-mano').onclick = $('a-mano-2').onclick = aMano;
$('no-tengo').onclick = noTengo;
$('cambiar').onclick = cambiar;
$('pack-mas').onclick = () => { caja.poner(moneda.id, { packs: caja.de(moneda.id).packs + 1 }); pintarResultado(); };
$('pack-menos').onclick = () => { caja.poner(moneda.id, { packs: Math.max(0, caja.de(moneda.id).packs - 1) }); pintarResultado(); };
$('cerrar-camara').onclick = $('cerrar-revision').onclick = irALista;
$('seguir').onclick = () => {
  caja.poner(moneda.id, {}); // aunque sea un cero, queda hecha
  if (caja.siguiente(moneda.id)) siguiente(); else { mostrar('inicio'); irALista(); }
};
$('ejemplo').onclick = () => usarImagen(EJEMPLO);
$('archivo').onchange = (e) => {
  const f = e.target.files[0];
  if (f) usarImagen(URL.createObjectURL(f));
  e.target.value = '';
};

// Al cambiar de app el móvil apaga la cámara: se vuelve a abrir al regresar.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { enviarFoto(); if (!ocupado) cerrarCamara(video); }
  else if (!$('camara').hidden && !ocupado && !DEMO && $('sin-camara').hidden) irACamara(moneda);
});

pintarLista();
pintarEnvio();
envio.vaciarCola();
mirarEnlace();
prepararDetector();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
