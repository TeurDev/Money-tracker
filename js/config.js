export const CONFIG = {
  // Detector que se usa. Para probar otro (p. ej. YOLO), crea su worker con el
  // mismo contrato que worker-opencv.js y cambia esta línea.
  detector: 'js/worker-opencv.js',

  // Lado largo de la imagen que se analiza. Más grande = más preciso y más lento.
  ladoLargo: 1600,

  // Captura automática: milisegundos que la imagen debe estar quieta, y cuánto
  // puede cambiar entre dos miradas para considerarla quieta (0 a 1).
  msQuieto: 900,
  movimientoMaximo: 0.06,

  // Se analizan varios fotogramas seguidos y se compara el resultado. Si el
  // primero tarda más de msLento, se queda con ese.
  fotogramas: 3,
  msEntreFotogramas: 150,
  msLento: 2500,

  // Al encender la linterna, la cámara tarda en corregir la luz y el color.
  msLinterna: 1200,

  // Envío de fotos para entrenar la IA. Apagado: con null no sale nada del móvil.
  urlEnvio: null,
};

// mm = diámetro real. metal = lo que distingue el detector; las de 1 y 2 € son
// únicas por sus dos colores. pack = monedas de cada cartucho; 0 si no se usan.
export const MONEDAS = [
  { id: '1c', nombre: '1 cént.', cifra: '1', centimos: 1, mm: 16.25, pack: 50, metal: 'cobre' },
  { id: '2c', nombre: '2 cént.', cifra: '2', centimos: 2, mm: 18.75, pack: 50, metal: 'cobre' },
  { id: '5c', nombre: '5 cént.', cifra: '5', centimos: 5, mm: 21.25, pack: 50, metal: 'cobre' },
  { id: '10c', nombre: '10 cént.', cifra: '10', centimos: 10, mm: 19.75, pack: 40, metal: 'oro' },
  { id: '20c', nombre: '20 cént.', cifra: '20', centimos: 20, mm: 22.25, pack: 40, metal: 'oro' },
  { id: '50c', nombre: '50 cént.', cifra: '50', centimos: 50, mm: 24.25, pack: 40, metal: 'oro' },
  { id: '1e', nombre: '1 €', cifra: '1', centimos: 100, mm: 23.25, pack: 25, metal: '1e', aro: 'oro', centro: 'niquel' },
  { id: '2e', nombre: '2 €', cifra: '2', centimos: 200, mm: 25.75, pack: 0, metal: '2e', aro: 'niquel', centro: 'oro' },
];
