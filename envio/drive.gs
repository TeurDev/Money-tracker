// Recibe las fotos de Cuentamonedas y las guarda en tu Google Drive.
const CARPETA = 'Cuentamonedas fotos';
const MAXIMO_AL_DIA = 500;
const WEB = 'https://teurdev.github.io/Money-tracker/monedas.html';

function carpeta() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('carpeta');
  if (id) try { const c = DriveApp.getFolderById(id); if (!c.isTrashed()) return c; } catch (e) {}
  const c = DriveApp.createFolder(CARPETA);
  p.setProperty('carpeta', c.getId());
  return c;
}

// Al abrir la dirección del programa sale el enlace para los móviles.
function doGet() {
  carpeta();
  const codigo = ScriptApp.getService().getUrl().match(/\/s\/([\w-]+)\//)[1];
  const enlace = WEB + '#enviar=' + codigo;
  return HtmlService.createHtmlOutput('<div style="font:20px sans-serif;padding:20px;line-height:1.5"><b>Funciona.</b>'
    + '<p>Abre este enlace en cada móvil que vaya a mandar fotos:</p><p style="word-break:break-all"><a target="_top" href="'
    + enlace + '">' + enlace + '</a></p></div>').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  const responder = (r) => ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
  const candado = LockService.getScriptLock();
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.prueba) return responder({ ok: true });
    if (!/^[\w-]{8,60}$/.test(d.id) || !d.datos || (d.foto && !/^\/9j\//.test(d.foto))) return responder({ ok: false, descartar: true });
    candado.waitLock(20000);
    const c = carpeta(), p = PropertiesService.getScriptProperties();
    if (d.foto && !c.getFilesByName(d.id + '.jpg').hasNext()) {
      const hoy = new Date().toISOString().slice(0, 10), [dia, n] = (p.getProperty('dia') || '').split(' ');
      const van = dia === hoy ? Number(n) : 0;
      if (van >= MAXIMO_AL_DIA) return responder({ ok: false });
      c.createFile(Utilities.newBlob(Utilities.base64Decode(d.foto), 'image/jpeg', d.id + '.jpg'));
      p.setProperty('dia', hoy + ' ' + (van + 1));
    }
    const texto = JSON.stringify(d.datos), antes = c.getFilesByName(d.id + '.json');
    if (antes.hasNext()) antes.next().setContent(texto);
    else c.createFile(d.id + '.json', texto, 'application/json');
    return responder({ ok: true });
  } catch (error) {
    return responder({ ok: false, error: String(error) });
  } finally {
    candado.releaseLock();
  }
}
