// DROP_APPROVAL_HOURS de /config para el texto "Faltan menos de N h" (rediseño UX 0e).
// Pide /config una sola vez y sin sesión: sirve también en la página pública del externo
// (useMatchScreen pediría /me y, con un token viejo, cerraría la sesión).

import { useEffect, useState } from "react";

const API_BASE = (import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || "").trim();

let cached = null;
let pending = null;

function loadHours() {
  if (cached !== null) return Promise.resolve(cached);
  if (!pending) {
    pending = fetch(`${API_BASE}/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        cached = Number(c?.dropApprovalHours) || 0;
        return cached;
      })
      .catch(() => 0)
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** Horas de la ventana, o undefined mientras no llegó (windowLabel tiene un texto genérico). */
export function useDropHours(override) {
  const [loaded, setLoaded] = useState(cached || undefined);
  const given = override !== undefined && override !== null;
  useEffect(() => {
    if (given) return undefined;
    let alive = true;
    loadHours().then((h) => {
      if (alive) setLoaded(h || undefined);
    });
    return () => {
      alive = false;
    };
  }, [given]);
  return given ? override : loaded;
}
