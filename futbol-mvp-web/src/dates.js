// Fechas en pantalla, siempre igual: "mar 22/12, 22:25". Hora local del teléfono, 24 h.
// Sin toLocaleString(): cambia con el idioma del teléfono ("Tue, Dec 22, 10:25 PM").

const WEEKDAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
export const pad2 = (n) => String(n).padStart(2, '0')

// El backend manda "2026-10-29 22:00:00+00:00": con la "T" también lo entiende Safari.
export function parseApiDate(value) {
  if (!value) return null
  const date = new Date(value instanceof Date ? value : String(value).replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? null : date
}

// "jue 29/10"
export function slotLabel(date) {
  return `${WEEKDAYS_SHORT[date.getDay()]} ${date.getDate()}/${date.getMonth() + 1}`
}

// "22:25"
export function timeLabel(value) {
  const date = parseApiDate(value)
  return date ? `${pad2(date.getHours())}:${pad2(date.getMinutes())}` : ''
}

// "mar 22/12, 22:25"
export function dateTimeLabel(value) {
  const date = parseApiDate(value)
  return date ? `${slotLabel(date)}, ${timeLabel(date)}` : ''
}

export function sortByStart(events) {
  return [...(events || [])].sort((a, b) => (parseApiDate(a.starts_at) || 0) - (parseApiDate(b.starts_at) || 0))
}

// El partido con el que abre Gestión: el que se está jugando o el próximo. Uno viejo que
// quedó sin finalizar no le gana. `events` viene ordenado por sortByStart.
export function pickCurrentEvent(events, now = new Date()) {
  const since = now.getTime() - 4 * 60 * 60 * 1000
  return events.find((ev) => (parseApiDate(ev.starts_at)?.getTime() ?? 0) >= since) || events[0] || null
}
