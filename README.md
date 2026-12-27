# Cuentamonedas

Cuenta las monedas de una bandeja con la cámara del móvil. Eliges la moneda, enfocas la bandeja negra y sale cuántas hay y cuánto suman.

![Elegir moneda, enfocar, revisar y resumen](docs/pantallas.jpg)

*Pruebas con monedas reales sobre una funda negra.*

Nació de un problema real: contar la caja al final del turno cuando la máquina de contar monedas se ha roto.

## Cómo se usa

1. Extiende en la bandeja negra **un solo tipo de moneda**, sin montones.
2. Añade a un lado **una moneda de 2 € como referencia** (o de 1 €, según lo que elijas en la pantalla de inicio). No se cuenta.
3. Toca en la pantalla la moneda que vas a contar.
4. Encuadra la bandeja entera, desde arriba, y deja el móvil quieto. Se captura sola; también puedes pulsar el botón.
5. Revisa las marcas. Cada moneda lleva escrito lo que parece. **Toca una moneda** para contarla o quitarla a mano; toca fuera para ampliar.
   - **Círculo verde:** moneda contada.
   - **Borde rojo:** no es la moneda elegida, o está encimada o poco clara. **No se cuenta**, y se explica por qué.
   - **Círculo azul:** la moneda de referencia.
6. **Repetir** si quieres separar las rojas, o **Contabilizar igual** para quedarte solo con las verdes.

Si vuelves a contar la misma moneda, se suma a lo que llevabas. En **Ver resumen** está todo para anotarlo.

Para probarlo sin monedas, añade `?demo` al final de la dirección.

### Para que acierte

- Fondo oscuro, liso y mate (la bandeja negra), con luz repartida.
- Si hay poca luz, prueba el botón **Linterna** (solo sale si el navegador lo permite). Si hace brillos en las monedas, apágala.
- Una medalla o moneda antigua del color y tamaño de un euro puede colar como tal: quítala a mano.
- Si una moneda tapa a otra por completo, no hay forma de verla.
- Mejor sobre fondo oscuro: en una superficie clara, las sombras confunden el tamaño.

### Por qué una moneda de referencia

Una moneda de 2 céntimos de cerca se ve igual que una de 5 de lejos. La de referencia se reconoce por sus dos metales y, como mide siempre lo mismo, dice cuántos píxeles son un milímetro. Con color y tamaño se distinguen las ocho.

Si no ve la elegida, usa cualquier otra de 1 o 2 € que haya en la imagen. Se puede quitar. Sin ninguna a la vista, la web sigue separando cobre, dorado, 1 € y 2 €, pero no puede asegurar, por ejemplo, que sean de 5 y no de 2, y lo avisa. Al contar las de 1 € o 2 € no hace falta.

## Privacidad

Todo se calcula en el móvil. Las imágenes no se guardan ni se envían. Los totales se guardan solo en ese navegador hasta pulsar "Terminar y borrar".

## Cómo funciona

HTML, CSS y JavaScript, sin servidor, sin compilar y sin dependencias que instalar. OpenCV.js corre en un worker para no congelar la pantalla.

1. Reduce la imagen a varios tamaños. Eso borra la textura del fondo y conserva los contornos.
2. Busca discos: cada borde vota por los centros posibles, y los más votados se comprueban mirando en 48 direcciones.
3. Mira el metal de cada disco: cobre (1, 2 y 5 cént.), dorado (10, 20 y 50 cént.) o dos metales (1 y 2 €). Mide el tono de forma que una luz cálida casi no influya. Las plateadas no son de euro y se rechazan.
4. Mide cada uno con la moneda de referencia como regla. Si hay muchas, descuenta también la inclinación del móvil.
5. En verde, solo lo que coincide en metal y tamaño con la moneda elegida.
6. En rojo, el resto, además de contornos a medias, montones y monedas que asoman por debajo de otra. Lo que no destaca como una moneda (un nudo de la madera) se descarta.

Lo anterior se repite con hasta tres fotogramas seguidos. Un reflejo o un temblor cambia de uno a otro; una moneda, no. Si no hay acuerdo sobre una, sale en rojo.

La regla es: **ante la duda, rojo**.

| Archivo | Qué hace |
|---|---|
| `js/app.js` | Pantallas y botones |
| `js/camara.js` | Vídeo, detección de quietud y captura |
| `js/detector.js` | Puerta de entrada al detector |
| `js/worker-opencv.js`, `js/detector-opencv.js` | El detector actual |
| `js/consenso.js` | Compara varios fotogramas y vota |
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
