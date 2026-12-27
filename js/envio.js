import { CONFIG } from './config.js';

// Fase 2: mandar la foto y sus marcas para entrenar la IA. Apagado mientras
// CONFIG.urlEnvio sea null. GitHub Pages no puede recibir fotos: la dirección
// tendrá que ser de otro servicio. Nunca pongas una clave en este código, que es
// público: se escribe una vez en el móvil y se queda en su almacenamiento.
export async function enviarMuestra(lienzo, resultado, moneda) {
  if (!CONFIG.urlEnvio) return;
  try {
    const foto = await new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', 0.9));
    const datos = new FormData();
    datos.append('foto', foto, 'bandeja.jpg');
    datos.append('marcas', JSON.stringify({ moneda, ...resultado }));
    await fetch(CONFIG.urlEnvio, {
      method: 'POST',
      headers: { 'X-Clave': localStorage.getItem('cuentamonedas-clave') || '' },
      body: datos,
    });
  } catch { /* si falla, el conteo sigue igual y esta foto no se envía */ }
}
