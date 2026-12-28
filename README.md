# Cuentamonedas

Cuenta las monedas de una bandeja con la cámara del móvil. Eliges la moneda, enfocas la bandeja negra y sale cuántas hay.

![Lista, resultado, errores y cambiar el número](docs/pantallas.jpg)

*Capturas con la bandeja de ejemplo.*

Nació de un problema real: contar la caja al final del turno cuando la máquina de contar monedas se ha roto.

## Cómo se usa

1. En la lista, pulsa **Contar** en la moneda que toque.
2. Extiende en la bandeja negra **un solo tipo de moneda**, sin montones, y a un lado **una de 2 € como referencia** (o de 1 €, o ninguna: se elige arriba a la derecha). La de referencia no se cuenta.
3. Encuadra la bandeja entera, desde arriba, y deja el móvil quieto. Se cuenta sola; también puedes pulsar el botón.
4. Sale el número. En esa misma pantalla puedes:
   - **Mirar los errores:** si algo no está claro, avisa. Al desplegarlo se ve cada uno, con el mismo número que lleva la moneda en la foto. **Contarla** la suma. También vale tocar la moneda en la foto.
   - **Sumar packs** (cartuchos de 50, 40 o 25 monedas, según el tipo).
   - **Cambiar** el número a mano.
   - **Repetir foto**, para cambiarla o para sumar otra bandeja.
5. **Seguir con las de…** pasa a la siguiente que falte y **Lista** vuelve al inicio. Si no hay de una, **No tengo** la salta.

Tocando un número de la lista se puede corregir más tarde. **Terminar** lo borra todo para el próximo cierre.

En la foto, el círculo verde es una moneda contada, el rojo una que **no se cuenta** y el azul la de referencia.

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

Todo se calcula en el móvil. Las imágenes no se guardan ni se envían, salvo que en ese móvil se abra un enlace de envío y se acepte (ver abajo). Las cantidades se guardan solo en ese navegador hasta pulsar "Terminar".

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
| `js/caja.js` | Cantidades, packs y correcciones |
| `js/envio.js` | Envío de fotos para entrenar la IA (apagado si no se activa) |
| `envio/drive.gs` | Programa de Google que las guarda en Drive |
| `js/config.js` | Ajustes |
| `sw.js` | Copia en el móvil, para abrir rápido y sin conexión |

### Cambiar colores y packs

Los colores están al principio de `estilos.css`. Las monedas por pack, en `js/config.js`.

### Ajustar el detector

Los valores están al principio de `js/detector-opencv.js`, en `AJUSTES`. Si no se captura sola o se captura demasiado pronto, cambia `movimientoMaximo` y `msQuieto` en `js/config.js`.

## Reunir fotos para la IA

1. En [script.google.com](https://script.google.com), crea un proyecto y pega `envio/drive.gs`.
2. **Implementar > Nueva implementación > Aplicación web**. Ejecutar como: tú. Acceso: cualquier usuario.
3. Abre la dirección que te da. Sale un enlace: ábrelo en cada móvil que vaya a mandar fotos y acepta.

Cada foto llega a la carpeta "Cuentamonedas fotos" de tu Drive con un `.json`: moneda, posición de cada una, cuántas vio la app y cuántas había de verdad. Sin conexión, esperan en el móvil. Ese enlace es privado: quien lo tenga puede mandarte fotos.

## Próximos pasos

- [x] Ajustar con las primeras fotos reales (tela y madera)
- [ ] Ajustar con la bandeja negra y muchas monedas
- [ ] Reunir fotos con sus marcas (ver "Reunir fotos para la IA")
- [ ] Entrenar un modelo YOLO y compararlo con OpenCV: basta otro worker con el mismo contrato

## Ejecutar en el ordenador

```
python -m http.server 8000
```

Y abre `http://localhost:8000`. En el móvil la cámara exige HTTPS, así que hay que probarlo ya publicado.

## Créditos

[OpenCV.js](https://github.com/TechStark/opencv-js) (Apache 2.0) y la tipografía [Onest](https://github.com/googlefonts/onest) (OFL). Sus licencias están en `vendor/` y `fuentes/`.
