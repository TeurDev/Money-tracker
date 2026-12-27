import { CONFIG } from './config.js';

let flujo = null, reloj = 0;
const mini = document.createElement('canvas');
mini.width = 48; mini.height = 48;
const ctx = mini.getContext('2d', { willReadFrequently: true });

export async function abrirCamara(video) {
  const viva = flujo?.getVideoTracks()[0]?.readyState === 'live';
  if (!viva) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('sin-camara');
    flujo = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    });
  }
  if (video.srcObject !== flujo) video.srcObject = flujo;
  await video.play();
}

// Linterna: solo en móviles y navegadores que dejan controlarla desde la web.
const pista = () => flujo?.getVideoTracks()[0];
export const hayLinterna = () => !!pista()?.getCapabilities?.().torch;
export async function linterna(encendida) {
  await pista().applyConstraints({ advanced: [{ torch: encendida }] });
}

export function cerrarCamara(video) {
  dejarDeVigilar();
  flujo?.getTracks().forEach((t) => t.stop());
  flujo = null;
  video.srcObject = null;
}

// Mira la imagen en pequeño varias veces por segundo. Avisa del progreso (0 a 1)
// y llama a alQuedarseQuieto una sola vez cuando el móvil deja de moverse.
export function vigilar(video, { progreso, alQuedarseQuieto, exigirMovimiento }) {
  dejarDeVigilar();
  let antes = null, quietoDesde = 0, seHaMovido = !exigirMovimiento;
  const inicio = performance.now();
  reloj = setInterval(() => {
    if (video.readyState < 2) return;
    ctx.drawImage(video, 0, 0, 48, 48);
    const d = ctx.getImageData(0, 0, 48, 48).data;
    const gris = new Float32Array(48 * 48);
    let media = 0;
    for (let i = 0; i < gris.length; i++) media += gris[i] = d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2];
    media /= gris.length;
    const ahora = performance.now();
    if (antes) {
      let cambio = 0, contraste = 0;
      for (let i = 0; i < gris.length; i++) {
        cambio += Math.abs(gris[i] - antes[i]);
        contraste += Math.abs(gris[i] - media);
      }
      const quieto = cambio / (contraste + gris.length * 6) < CONFIG.movimientoMaximo;
      if (!quieto) { quietoDesde = 0; seHaMovido = true; }
      else if (seHaMovido && ahora - inicio > 700) quietoDesde ||= ahora;
      const p = quietoDesde ? Math.min(1, (ahora - quietoDesde) / CONFIG.msQuieto) : 0;
      progreso(p);
      if (p === 1) { dejarDeVigilar(); alQuedarseQuieto(); }
    }
    antes = gris;
  }, 120);
}

export function dejarDeVigilar() { clearInterval(reloj); }

// Copia un fotograma del vídeo (o una foto) a un lienzo del tamaño de análisis.
export function capturar(origen, lienzo) {
  const w = origen.videoWidth || origen.naturalWidth || origen.width;
  const h = origen.videoHeight || origen.naturalHeight || origen.height;
  const e = Math.min(1, CONFIG.ladoLargo / Math.max(w, h));
  lienzo.width = Math.round(w * e);
  lienzo.height = Math.round(h * e);
  const c = lienzo.getContext('2d', { willReadFrequently: true });
  c.drawImage(origen, 0, 0, lienzo.width, lienzo.height);
  return c.getImageData(0, 0, lienzo.width, lienzo.height);
}
