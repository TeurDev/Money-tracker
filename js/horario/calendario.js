// Turnos → archivo .ics (todos juntos) o enlace de Google Calendar (uno a uno).
// turno: { fecha: número de día, ini, fin }  con ini y fin en minutos.
import { deNumero } from './entender.js';

const dos = (n) => String(n).padStart(2, '0');
// Si acaba antes de empezar, es que acaba al día siguiente.
export function instantes(t) {
  const { a, m, d } = deNumero(t.fecha), pon = (mm, mas) => new Date(a, m - 1, d + mas, Math.floor(mm / 60), mm % 60);
  return [pon(t.ini, 0), pon(t.fin, t.fin <= t.ini ? 1 : 0)];
}
export const minutos = (t) => (t.fin - t.ini + 1440) % 1440 || 1440;
const enUtc = (f) => f.toISOString().replace(/[-:]|\.\d{3}/g, '');
const texto = (t) => t.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

// El formato no admite líneas de más de 75 bytes: siguen en la siguiente.
function plegar(l) {
  const b = new TextEncoder();
  let sal = '', van = 0;
  for (const c of l) {
    const n = b.encode(c).length;
    if (van + n > 73) { sal += '\r\n '; van = 1; }
    sal += c; van += n;
  }
  return sal;
}

export function archivo(turnos, titulo) {
  const ahora = enUtc(new Date());
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Caja y horarios//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    ...turnos.flatMap((t) => {
      const [i, f] = instantes(t);
      return ['BEGIN:VEVENT', `UID:${enUtc(i)}-${enUtc(f)}@caja-y-horarios`, `DTSTAMP:${ahora}`,
        `DTSTART:${enUtc(i)}`, `DTEND:${enUtc(f)}`, `SUMMARY:${texto(titulo)}`, 'END:VEVENT'];
    }), 'END:VCALENDAR'].map(plegar).join('\r\n') + '\r\n';
}

export function enlaceGoogle(t, titulo) {
  const [i, f] = instantes(t);
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: titulo, dates: `${enUtc(i)}/${enUtc(f)}` })}`;
}
export const horaDe = (m) => `${dos(Math.floor(m / 60) % 24)}:${dos(m % 60)}`;
