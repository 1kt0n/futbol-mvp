// Mensaje de WhatsApp para compartir un evento. Lo usan "Acceso y compartir"
// (EventAccessPanel) y el paso Compartir de "Repetir partido" (AdminPanel).

import { dateTimeLabel } from '../../../dates.js'

// URL absoluta a partir de la ruta relativa que manda el backend (share_path).
export function shareUrlFromPath(path) {
  if (!path) return ''
  try { return `${window.location.origin}${path}` } catch { return path }
}

// event: { title, starts_at, location_name }. La clave nunca va en el mensaje.
export function buildEventShareMessage(event, shareUrl) {
  return [
    `⚽ ${event.title}`,
    event.starts_at ? `🗓️ ${dateTimeLabel(event.starts_at)}` : '',
    event.location_name ? `📍 ${event.location_name}` : '',
    shareUrl ? `Anotate: ${shareUrl}` : '',
  ].filter(Boolean).join('\n')
}

export function whatsAppHref(message) {
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}
