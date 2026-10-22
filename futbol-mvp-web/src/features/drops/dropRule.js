// Bajas pedidas (rediseño UX 0e, docs/ux/iteracion-0e-plan.md).
//
// A menos de DROP_APPROVAL_HOURS del inicio, la baja propia o de un invitado propio la
// tiene que aceptar un organizador. Quién necesita pedirla lo decide el server: la UI
// usa `my_drop` / `drop_needs_approval` de /events/active, /me/calendar y la página del
// externo, y si igual le llega el 409 (dato viejo), abre la hoja de "Pedir la baja".

export const DROP_NEEDS_APPROVAL = "DROP_NEEDS_APPROVAL";
export const REASON_MAX = 200;

/** ¿El error es el 409 de "esta baja hay que pedirla"? */
export function isDropNeedsApproval(err) {
  return err?.status === 409 && err?.code === DROP_NEEDS_APPROVAL;
}

/** "Faltan menos de 48 h" con las horas de /config; sin config, un texto que no miente. */
export function windowLabel(hours) {
  const n = Number(hours);
  return Number.isFinite(n) && n > 0 ? `Faltan menos de ${n} h` : "Falta poco para el partido";
}

/** "jueves" para "¿No podés ir el jueves?". */
export function weekdayLabel(startsAt) {
  if (!startsAt) return "";
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-AR", { weekday: "long", timeZone: "America/Argentina/Buenos_Aires" });
}

/** "jue 22/10 19:00" para Gestión. */
export function shortDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const tz = "America/Argentina/Buenos_Aires";
  const day = d.toLocaleDateString("es-AR", { weekday: "short", timeZone: tz }).replace(".", "");
  const date = d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: tz });
  const time = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
  return `${day} ${date} ${time}`;
}

/** "hace 2 h" / "hace 5 min" / "recién". */
export function agoLabel(iso, now = Date.now()) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const min = Math.max(0, Math.round((now - t) / 60000));
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const days = Math.round(h / 24);
  return days === 1 ? "hace 1 día" : `hace ${days} días`;
}

/**
 * Normaliza el estado de baja de una fila: `my_drop` (/events/active) o los campos
 * `drop_needs_approval` / `drop_request` (viewer.registration, calendario, externo).
 * Devuelve { needsApproval, request } con request PENDING | DENIED | null.
 */
export function dropStateOf(source) {
  if (!source) return { needsApproval: false, request: null };
  if (source.my_drop !== undefined) {
    return {
      needsApproval: Boolean(source.my_drop?.needs_approval),
      request: source.my_drop?.request || null,
    };
  }
  return {
    needsApproval: Boolean(source.drop_needs_approval),
    request: source.drop_request || null,
  };
}

export const isPending = (request) => request?.status === "PENDING";
export const isDenied = (request) => request?.status === "DENIED";
