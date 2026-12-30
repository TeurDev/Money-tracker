import { deNumero, numeroDeDia, hoyNumero, semana, parecido, leerHoras } from './entender.js';
import { archivo, enlaceGoogle, horaDe, minutos } from './calendario.js';
import { calentar, leerFoto, leerDias, recortar } from './lector.js';

const $ = (id) => document.getElementById(id);
const CLAVE = 'horarios';
const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Se guarda en este móvil: tu nombre, el último horario (solo tus turnos) y las
// horas de las letras tipo M, T, N. La foto, no.
let guardado = { nombre: '', titulo: 'Trabajo', codigos: {}, ultimo: null };
try { guardado = { ...guardado, ...JSON.parse(localStorage.getItem(CLAVE)) }; } catch { /* vacío */ }
const guardar = () => { try { localStorage.setItem(CLAVE, JSON.stringify(guardado)); } catch { /* sin guardar */ } };

let foto = null, turno = 0, volverA = 'elegir';
// dia: { fecha, tipo, texto, duda, recorte, tramos: [{ ini, fin }] }  (minutos o null)
let dias = [], quien = '';

function mostrar(id) {
  document.querySelectorAll('.pantalla').forEach((p) => { p.hidden = p.id !== id; });
  scrollTo(0, 0);
}
const fechaLarga = (n) => { const { m, d } = deNumero(n); return `${DIAS[semana(n)]} ${d} de ${MESES[m - 1]}`; };
const fechaCorta = (n) => { const { m, d } = deNumero(n); return `${DIAS[semana(n)].slice(0, 3)} ${d} ${MESES[m - 1].slice(0, 3)}`; };
const nombrePropio = (t) => t.toLowerCase().replace(/(^|[\s.-])\p{L}/gu, (q) => q.toUpperCase());

// --- Foto -------------------------------------------------------------------

function irAElegir() {
  turno++;
  const u = guardado.ultimo;
  $('ultimo').hidden = !u?.dias?.length;
  if (u?.dias?.length) $('ultimo').lastElementChild.textContent = `${u.quien ? `${u.quien}, ` : ''}desde el ${fechaLarga(u.dias[0].fecha)}`;
  mostrar('elegir');
}

async function abrirFoto(archivoFoto) {
  const mio = ++turno;
  const url = URL.createObjectURL(archivoFoto), img = new Image();
  img.src = url;
  mostrar('leyendo');
  $('paso').textContent = 'La primera vez tarda más, porque se descarga el lector.';
  try {
    await img.decode();
    const e = Math.min(1, 700 / Math.max(img.naturalWidth, img.naturalHeight)), c = $('mini');
    c.width = img.naturalWidth * e; c.height = img.naturalHeight * e;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const f = await leerFoto(img);
    if (mio !== turno) return;
    foto = f;
    if (!f.tabla) return aMano('No he podido entender la tabla. Prueba con una foto más recta y cercana, o pon tus horas a mano.');
    // Una fila sin nombre ni horas no es de nadie.
    f.tabla.personas = f.tabla.personas.filter((p) => p.nombre || p.celdas.some((q) => leerHoras(q.texto).tipo === 'turno'));
    const [a, b] = ordenadas(guardado.nombre);
    if (guardado.nombre && a?.[0] >= 0.95 && !(b?.[0] >= 0.95)) return elegir(a[1]);
    irAQuien();
  } catch (e) {
    console.error(e);
    if (mio === turno) aMano('No se ha podido leer la foto. Comprueba la conexión y vuelve a probar, o pon tus horas a mano.');
  } finally { URL.revokeObjectURL(url); }
}
for (const id of ['archivo', 'hacer']) $(id).onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) abrirFoto(f);
};
$('cancelar').onclick = irAElegir;

// --- Nombre -----------------------------------------------------------------

const ordenadas = (busca) => foto.tabla.personas.map((p) => [p.nombre ? parecido(busca, p.nombre) : 0, p]).sort((a, b) => b[0] - a[0]);

function irAQuien() {
  $('nombre').value = guardado.nombre;
  pintarPersonas();
  mostrar('quien');
}
function pintarPersonas() {
  const busca = $('nombre').value.trim();
  const l = busca ? ordenadas(busca) : foto.tabla.personas.map((p) => [0, p]);
  const hay = busca && l[0]?.[0] >= 0.6;
  $('quien-nota').textContent = !busca ? 'O tócalo en la lista:' : hay ? '¿Eres tú? Toca tu nombre:' : 'No lo veo en la foto. Búscate en la lista:';
  $('personas').replaceChildren(...l.map(([v, p], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (hay && i === 0) b.className = 'mejor';
    if (p.nombre) b.textContent = nombrePropio(p.nombre);
    else { b.append(recortar(foto.color, p.cajaNombre, 0, 0)); b.setAttribute('aria-label', 'Nombre que no se lee bien'); }
    b.onclick = () => {
      guardado.nombre = busca && v >= 0.6 ? nombrePropio(busca) : p.nombre ? nombrePropio(p.nombre) : busca;
      guardar();
      elegir(p);
    };
    return b;
  }));
}
$('nombre').oninput = pintarPersonas;
$('nombre').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('nombre').blur(); $('personas').querySelector('.mejor')?.click(); } };
document.querySelectorAll('[data-ir]').forEach((b) => { b.onclick = irAElegir; });

async function elegir(p) {
  const mio = ++turno;
  mostrar('leyendo');
  $('paso').textContent = `Buscando los turnos de ${p.nombre ? nombrePropio(p.nombre) : 'esa fila'}`;
  let l;
  try { l = await leerDias(foto, p); } catch (e) { console.error(e); if (mio === turno) aMano('No se han podido leer tus horas. Ponlas a mano.'); return; }
  if (mio !== turno) return;
  // Si falta un día por en medio, se pone vacío y en duda: que nunca desaparezca.
  l = l.flatMap((d, i) => {
    const salto = i ? d.k - l[i - 1].k : 1, antes = l[i - 1];
    if (salto < 2 || salto > 6) return [d];
    return [...Array.from({ length: salto - 1 }, (_, j) => ({ fecha: antes.fecha === null ? null : antes.fecha + j + 1, k: antes.k + j + 1, tipo: 'vacio', tramos: [], texto: '', duda: true })), d];
  });
  // Sin fecha en la foto se supone la semana que viene (o esta, si aún es pronto).
  const hoy = hoyNumero(), w0 = l[0].w ?? 0;
  const base = hoy - semana(hoy) + (semana(hoy) > 2 ? 7 : 0) + w0, sinFecha = l.some((d) => d.fecha === null);
  dias = l.map((d) => {
    const c = d.tipo === 'codigo' && guardado.codigos[clave(d.texto)];
    return { ...d, fecha: sinFecha ? base + d.k - l[0].k : d.fecha, tramos: (c || d.tramos).map(([ini, fin]) => ({ ini, fin })) };
  });
  quien = p.nombre ? nombrePropio(p.nombre) : guardado.nombre;
  volverA = 'quien';
  irARevisar([foto.calidad < 78 && 'La foto está borrosa y puede haber horas mal leídas. Mejor haz otra, más cerca y sin mover el móvil.',
    sinFecha && 'No veo la fecha en la foto. Comprueba cuál es el primer día.'].filter(Boolean).join(' '));
}

// --- Revisar ----------------------------------------------------------------

const clave = (t) => t.toUpperCase().replace(/\s+/g, ' ').trim();

function aMano(aviso) {
  const hoy = hoyNumero(), lunes = hoy - semana(hoy) + (semana(hoy) > 2 ? 7 : 0);
  dias = Array.from({ length: 7 }, (_, i) => ({ fecha: lunes + i, tipo: 'vacio', texto: '', duda: false, tramos: [] }));
  quien = guardado.nombre;
  volverA = 'elegir';
  irARevisar(aviso);
}

function irARevisar(aviso) {
  $('de-quien').textContent = quien ? `Horario de ${quien}` : 'Tu horario';
  $('aviso').hidden = !aviso;
  $('aviso').textContent = aviso || '';
  pintarDias();
  mostrar('revisar');
}

function pintarDias() {
  const { a, m, d } = deNumero(dias[0].fecha), dos = (n) => String(n).padStart(2, '0');
  $('primer-dia').value = `${a}-${dos(m)}-${dos(d)}`;
  $('dias').replaceChildren(...dias.map(pintarDia));
  resumir();
}

const sinHoras = (d) => d.tipo === 'codigo' && !d.tramos.some(completo);
const completo = (t) => t.ini !== null && t.fin !== null && t.ini !== t.fin;

function pintarDia(dia) {
  const s = document.createElement('section');
  s.className = 'dia';
  const estado = () => {
    s.classList.toggle('mirar', !!dia.duda || sinHoras(dia) || dia.tramos.some((t) => !completo(t)));
    const p = s.querySelector('p');
    if (p && dia.tramos.length && !dia.duda && !sinHoras(dia)) p.remove();
  };
  s.innerHTML = '<header><h2></h2></header>';
  const { m, d } = deNumero(dia.fecha);
  s.querySelector('h2').textContent = `${DIAS[semana(dia.fecha)]} ${d} ${MESES[m - 1].slice(0, 3)}`;
  if (dia.recorte && (dia.tipo !== 'vacio' || dia.duda)) s.querySelector('header').append(dia.recorte);
  const nota = sinHoras(dia) ? `Pone «${dia.texto}». ¿Qué horas son?` : dia.duda ? (dia.tramos.length > 1 ? 'Me salen dos turnos este día. Si es solo uno, quita el que sobra.' : 'No lo leo claro: compáralo con la foto.')
    : dia.tramos.length ? '' : dia.tipo !== 'libre' ? 'No trabajas'
      : /^lib/i.test(dia.texto) || dia.texto.length < 2 ? 'Libre' : `Libre (pone «${dia.texto.toUpperCase()}»)`;
  if (nota) { const p = document.createElement('p'); p.textContent = nota; s.append(p); }
  if (sinHoras(dia) && !dia.tramos.length) dia.tramos.push({ ini: null, fin: null });
  dia.tramos.forEach((t, i) => {
    const f = document.createElement('div');
    f.className = 'tramo';
    f.innerHTML = '<input type="time" aria-label="Entrada"><span>a</span><input type="time" aria-label="Salida"><button type="button" aria-label="Quitar estas horas">×</button>';
    const [ini, fin] = f.querySelectorAll('input');
    if (t.ini !== null) ini.value = horaDe(t.ini);
    if (t.fin !== null) fin.value = horaDe(t.fin);
    const lee = (e) => (/^\d\d:\d\d/.test(e.value) ? +e.value.slice(0, 2) * 60 + +e.value.slice(3, 5) : null);
    ini.oninput = fin.oninput = () => { t.ini = lee(ini); t.fin = lee(fin); dia.duda = false; estado(); resumir(); };
    // Las mismas horas valen para los demás días con la misma letra.
    ini.onblur = fin.onblur = () => { if (dia.tipo === 'codigo' && dia.tramos.every(completo)) repartir(dia); };
    f.querySelector('button').onclick = () => {
      dia.tramos.splice(i, 1);
      if (!dia.tramos.length) dia.tipo = 'vacio';
      dia.duda = false;
      cambiar(s, dia);
    };
    s.append(f);
  });
  const mas = document.createElement('button');
  mas.type = 'button'; mas.className = 'mas';
  mas.textContent = dia.tramos.length ? 'Añadir otro tramo' : 'Poner horas';
  mas.onclick = () => { dia.tramos.push({ ini: null, fin: null }); cambiar(s, dia).querySelector('.tramo:last-of-type input').focus({ preventScroll: true }); };
  if (dia.tramos.length < 3) s.append(mas);
  estado();
  return s;
}
function cambiar(s, dia) { const n = pintarDia(dia); s.replaceWith(n); resumir(); return n; }

function repartir(dia) {
  const k = clave(dia.texto), horas = dia.tramos.map((t) => [t.ini, t.fin]);
  if (JSON.stringify(guardado.codigos[k]) === JSON.stringify(horas)) return;
  guardado.codigos[k] = horas;
  guardar();
  let alguno = false;
  dias.forEach((d, i) => {
    if (d === dia || d.tipo !== 'codigo' || clave(d.texto) !== k || !sinHoras(d)) return;
    d.tramos = horas.map(([ini, fin]) => ({ ini, fin }));
    $('dias').children[i].replaceWith(pintarDia(d));
    alguno = true;
  });
  if (alguno) resumir();
}

const turnos = () => dias.flatMap((d) => d.tramos.filter(completo).map((t) => ({ fecha: d.fecha, ini: t.ini, fin: t.fin })));
const faltan = () => dias.filter((d) => d.tramos.some((t) => !completo(t))).length;

function resumir() {
  const l = turnos(), total = l.reduce((s, t) => s + minutos(t), 0), n = new Set(l.map((t) => t.fecha)).size;
  const mirar = dias.filter((d) => d.duda || d.tramos.some((t) => !completo(t))).length;
  $('resumen').textContent = (l.length ? `${n} ${n === 1 ? 'día' : 'días'}, ${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ''}` : 'Sin turnos todavía')
    + (mirar ? `. ${mirar} por comprobar` : '');
  $('exportar').disabled = !l.length;
  if (l.length) {
    guardado.ultimo = { quien, dias: dias.map(({ fecha, tipo, texto, duda, tramos }) => ({ fecha, tipo, texto, duda, tramos })) };
    guardar();
  }
}

$('primer-dia').onchange = (e) => {
  const [a, m, d] = e.target.value.split('-').map(Number);
  if (!d) return pintarDias();
  const salto = numeroDeDia(a, m, d) - dias[0].fecha;
  dias.forEach((q) => { q.fecha += salto; });
  $('aviso').hidden = true;
  pintarDias();
};
$('otro-dia').onclick = () => {
  const d = { fecha: dias.at(-1).fecha + 1, tipo: 'vacio', texto: '', duda: false, tramos: [{ ini: null, fin: null }] };
  dias.push(d);
  $('dias').append(pintarDia(d));
  resumir();
};
$('atras-revisar').onclick = () => { if (volverA === 'quien' && foto?.tabla) irAQuien(); else irAElegir(); };
$('mano').onclick = () => aMano('');
$('ultimo').onclick = () => { dias = guardado.ultimo.dias.map((d) => ({ ...d, tramos: d.tramos.map((t) => ({ ...t })) })); quien = guardado.ultimo.quien; volverA = 'elegir'; irARevisar(''); };

// --- Calendario ---------------------------------------------------------------

const agente = navigator.userAgent;
const iPhone = /iPhone|iPad|iPod/.test(agente) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = /Android/.test(agente);
// En iPhone solo Safari abre el Calendario; ni otros navegadores ni la app instalada.
const fueraDeSafari = iPhone && (/CriOS|FxiOS|EdgiOS|OPT\/|GSA|DuckDuckGo|YaBrowser|Instagram|FBAN|FBAV/.test(agente) || !/Safari\//.test(agente) || navigator.standalone === true);
let url = null;
const hechos = new Set();

function prepararHoja() {
  const l = turnos(), titulo = $('titulo').value.trim() || 'Trabajo', ics = archivo(l, titulo);
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  $('descargar').href = $('archivo-todos').href = url;
  $('abrir-safari').href = `x-safari-${enlacePropio()}`; // abre Safari desde otros navegadores
  // En iPhone, sin "download": si se descarga, solo se puede mirar, no añadir.
  if (iPhone) {
    $('otra-forma').href = `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
    $('otra-forma').download = 'horario.ics';
  } else $('descargar').download = 'horario.ics';
  $('enlaces').replaceChildren(...l.map((t) => {
    const a = document.createElement('a'), k = `${t.fecha}-${t.ini}-${t.fin}`;
    a.href = enlaceGoogle(t, titulo); a.target = '_blank'; a.rel = 'noopener';
    a.innerHTML = '<span></span><svg aria-hidden="true"><use href="#i-bien"/></svg>';
    a.firstChild.textContent = `${fechaCorta(t.fecha)}, ${horaDe(t.ini)} a ${horaDe(t.fin)}`;
    a.className = hechos.has(k) ? 'hecho' : '';
    a.onclick = () => { hechos.add(k); a.className = 'hecho'; setTimeout(pintarSiguiente, 300); };
    return a;
  }));
  pintarSiguiente();
}
// Android: un botón que va pasando turno a turno por Google Calendar.
function pintarSiguiente() {
  const l = [...$('enlaces').children], a = l.find((q) => !q.classList.contains('hecho')), van = l.filter((q) => q.classList.contains('hecho')).length;
  $('siguiente').hidden = !a;
  $('van').textContent = !a ? 'Ya los has abierto todos. Si te has dejado alguno sin guardar, tócalo en la lista.'
    : van ? `Llevas ${van} de ${l.length}. Sigue hasta el último.` : 'Se abre con todo puesto. Pulsa «Guardar» y vuelve aquí a por el siguiente.';
  if (!a) return;
  $('siguiente').href = a.href;
  $('siguiente').textContent = l.length === 1 ? 'Añadir a Google Calendar' : van ? `Añadir el siguiente (${van + 1} de ${l.length})` : `Añadir a Google Calendar (1 de ${l.length})`;
  $('siguiente').onclick = () => a.onclick();
}
$('exportar').onclick = () => {
  const n = faltan(), dudas = dias.filter((d) => d.duda).length;
  $('hoja-aviso').hidden = !n && !dudas;
  $('hoja-aviso').textContent = [n && (n === 1 ? 'Hay 1 día sin horas: no se añadirá.' : `Hay ${n} días sin horas: no se añadirán.`),
    dudas && (dudas === 1 ? 'Hay 1 día que no se lee claro. Compruébalo antes.' : `Hay ${dudas} días que no se leen claros. Compruébalos antes.`)].filter(Boolean).join(' ');
  $('titulo').value = guardado.titulo;
  // Cada móvil, solo con lo suyo.
  $('en-safari').hidden = !fueraDeSafari;
  $('en-google').hidden = $('archivo-todos').hidden = !android;
  $('juntos').hidden = android || fueraDeSafari;
  $('otra-forma').hidden = !iPhone;
  $('uno-a-uno').open = android;
  $('hoja').classList.toggle('android', android);
  $('copiar').textContent = 'No se abre: copiar el enlace';
  $('instrucciones').textContent = iPhone ? 'Pulsa «Añadir todo» y elige el calendario.' : 'Se descarga un archivo. Ábrelo o impórtalo en tu calendario.';
  prepararHoja();
  $('hoja').showModal();
  document.activeElement?.blur(); // que no salte el teclado
  $('hoja').scrollTop = 0;
};
$('titulo').oninput = () => { guardado.titulo = $('titulo').value.trim() || 'Trabajo'; guardar(); prepararHoja(); };
$('hoja').onclick = (e) => { if (e.target === $('hoja')) $('hoja').close(); };

// Enlace con los turnos dentro, para pasarlos a Safari. Lo que va detrás de #
// no se envía a ningún servidor.
function enlacePropio() {
  const b = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ q: quien, n: guardado.titulo, t: turnos().map((t) => [t.fecha, t.ini, t.fin]) })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${location.origin}${location.pathname}#turnos=${b}`;
}
$('copiar').onclick = async () => {
  const enlace = enlacePropio();
  try { await navigator.clipboard.writeText(enlace); $('copiar').textContent = 'Copiado. Pégalo en Safari'; } catch { prompt('Copia este enlace y ábrelo en Safari:', enlace); }
};
function deEnlace() {
  const m = location.hash.match(/^#turnos=([\w-]+)$/);
  if (!m) return false;
  history.replaceState(null, '', location.pathname);
  try {
    const d = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const l = d.t.slice(0, 200).map((t) => t.map(Number)).filter(([f, i, n]) => Number.isInteger(f) && Math.abs(f - hoyNumero()) < 800 && [i, n].every((q) => Number.isInteger(q) && q >= 0 && q < 1440));
    if (!l.length) return false;
    const por = new Map();
    for (const [fecha, ini, fin] of l) { if (!por.has(fecha)) por.set(fecha, { fecha, tipo: 'turno', texto: '', duda: false, tramos: [] }); por.get(fecha).tramos.push({ ini, fin }); }
    dias = [...por.values()].sort((a, b) => a.fecha - b.fecha);
    quien = String(d.q || '').slice(0, 60);
    guardado.titulo = String(d.n || 'Trabajo').slice(0, 60);
    volverA = 'elegir';
    irARevisar('');
    $('exportar').click(); // ya estaba revisado: directo a añadir
    return true;
  } catch { return false; }
}
addEventListener('hashchange', deEnlace);

if (!deEnlace()) irAElegir();
// Adelantar la descarga del lector mientras se elige la foto.
setTimeout(calentar, 400);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
