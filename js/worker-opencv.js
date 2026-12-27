// Corre aparte de la pantalla para que nada se congele mientras cuenta.
importScripts('../vendor/opencv.js', 'detector-opencv.js');

// OpenCV tarda un poco en arrancar después de cargarse. Su módulo tiene un "then"
// propio que deja colgado a un await, así que se espera a que esté y ya.
const listo = new Promise((bien, mal) => {
  const limite = Date.now() + 60000;
  (function mirar() {
    if (self.cv?.Mat) bien();
    else if (Date.now() > limite) mal(new Error('OpenCV no arranca'));
    else setTimeout(mirar, 30);
  })();
});

listo.then(() => postMessage({ tipo: 'listo' }), (e) => postMessage({ tipo: 'fallo', error: String(e) }));

onmessage = async ({ data }) => {
  try {
    await listo;
    const pixeles = new Uint8ClampedArray(data.pixeles);
    const resultado = self.detectar(self.cv, { data: pixeles, width: data.ancho, height: data.alto }, data.opciones);
    postMessage({ tipo: 'resultado', id: data.id, resultado });
  } catch (e) {
    postMessage({ tipo: 'resultado', id: data.id, error: String(e) });
  }
};
