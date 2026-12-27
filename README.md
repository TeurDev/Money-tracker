# Cuentamonedas

Cuenta las monedas de una bandeja con la cámara del móvil. Eliges la moneda, enfocas la bandeja negra y sale cuántas hay y cuánto suman.

![Elegir moneda, enfocar, revisar y resumen](docs/pantallas.jpg)

*Las bandejas de las imágenes son simuladas.*

Nació de un problema real: contar la caja al final del turno cuando la máquina de contar monedas se ha roto.

## Cómo se usa

1. Extiende en la bandeja negra **un solo tipo de moneda**, sin montones.
2. Toca esa moneda en la pantalla.
3. Encuadra la bandeja entera, desde arriba, y deja el móvil quieto. Se captura sola; también puedes pulsar el botón.
4. Revisa las marcas. Toca la imagen para verla de cerca.
   - **Círculo verde:** moneda contada.
   - **Borde rojo:** zona dudosa (monedas encimadas, de otro tamaño, cortadas...). **No se cuenta.**
5. **Repetir** si quieres separar las rojas, o **Contabilizar igual** para quedarte solo con las verdes.

Si vuelves a contar la misma moneda, se suma a lo que llevabas. En **Ver resumen** está todo para anotarlo.

Para probarlo sin monedas, añade `?demo` al final de la dirección.

### Para que acierte

- Fondo oscuro, liso y mate (la bandeja negra), con luz repartida y sin flash.
- Si una moneda tapa a otra por completo, no hay forma de verla.
- Si todas las monedas son del tipo equivocado, el número será correcto, pero el importe no: comprueba la moneda que has elegido.

## Privacidad

Todo se calcula en el móvil. Las imágenes no se guardan ni se envían. Los totales se guardan solo en ese navegador hasta pulsar "Terminar y borrar".

## Cómo funciona

HTML, CSS y JavaScript, sin servidor, sin compilar y sin dependencias que instalar. OpenCV.js corre en un worker para no congelar la pantalla.

1. Reduce la imagen a varios tamaños. Eso borra la textura del fondo y conserva los contornos.
2. Busca discos: cada borde vota por los centros posibles, y los más votados se comprueban mirando en 48 direcciones.
3. El tamaño que más se repite es el de las monedas de la bandeja.
4. Repasa la imagen con más detalle, solo a ese tamaño, y descarta lo que no destaca como las demás (un nudo de la madera, por ejemplo).
5. Marca en rojo los discos de otro tamaño, los contornos a medias y las monedas que asoman por debajo de otra.

La regla es: **ante la duda, rojo**.

| Archivo | Qué hace |
|---|---|
| `js/app.js` | Pantallas y botones |
| `js/camara.js` | Vídeo, detección de quietud y captura |
| `js/detector.js` | Puerta de entrada al detector |
| `js/worker-opencv.js`, `js/detector-opencv.js` | El detector actual |
| `js/caja.js` | Totales |
| `js/envio.js` | Envío de fotos para entrenar la IA (apagado) |
| `js/config.js` | Ajustes |
| `sw.js` | Copia en el móvil, para abrir rápido y sin conexión |

### Ajustar el detector

Los valores están al principio de `js/detector-opencv.js`, en `AJUSTES`. Si no se captura sola o se captura demasiado pronto, cambia `movimientoMaximo` y `msQuieto` en `js/config.js`.

## Próximos pasos

- [x] Ajustar con las primeras fotos reales (tela y madera)
- [ ] Ajustar con la bandeja negra y muchas monedas
- [ ] Reunir fotos con sus marcas (`urlEnvio` en `js/config.js`; necesita un servicio que las reciba)
- [ ] Entrenar un modelo YOLO y compararlo con OpenCV: basta otro worker con el mismo contrato

## Ejecutar en el ordenador

```
python -m http.server 8000
```

Y abre `http://localhost:8000`. En el móvil la cámara exige HTTPS, así que hay que probarlo ya publicado.

## Créditos

[OpenCV.js](https://github.com/TechStark/opencv-js) (Apache 2.0) y la tipografía [Archivo](https://github.com/Omnibus-Type/Archivo) (OFL). Sus licencias están en `vendor/` y `fuentes/`.
