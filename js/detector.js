import { CONFIG } from './config.js';

// La app solo conoce esta función. Qué hay detrás (OpenCV, YOLO...) da igual.
let worker, siguiente = 0;
const pendientes = new Map();

export function prepararDetector() {
  if (worker) return;
  worker = new Worker(CONFIG.detector);
  worker.onmessage = ({ data }) => {
    if (data.tipo === 'fallo') return reiniciar(data.error);
    const p = pendientes.get(data.id);
    if (!p) return;
    pendientes.delete(data.id);
    data.error ? p.mal(new Error(data.error)) : p.bien(data.resultado);
  };
  worker.onerror = (e) => reiniciar(e.message);
}

function reiniciar(motivo) {
  worker?.terminate();
  worker = null;
  pendientes.forEach((p) => p.mal(new Error(motivo || 'El detector no ha cargado')));
  pendientes.clear();
}

// opciones: { moneda, referencia, catalogo }
export function detectar(imageData, opciones) {
  prepararDetector();
  const id = ++siguiente;
  const pixeles = imageData.data.buffer;
  return new Promise((bien, mal) => {
    pendientes.set(id, { bien, mal });
    worker.postMessage({ id, pixeles, ancho: imageData.width, alto: imageData.height, opciones }, [pixeles]);
  });
}
