// Fichas de jugador de un partido, cargadas por cancha con un caché de 60 s
// (GET /events/{id}/courts/{court_id}/player-cards). Lo usan la Home y la
// pantalla del partido:
//
//   const cards = usePlayerCards(eventId, (eventId, courtId) => apiFetch(...));
//   cards.load(courtId, { registrationId })   // pide la cancha si no está fresca o no lo trae
//   cards.view(courtId, registrationId)       // { loading, error, cardData }
//
// "Cargando" y el error son de cada cancha: una respuesta de otra cancha no pisa
// la ficha que está abierta. Al cambiar de partido el caché se vacía y las
// respuestas del partido anterior se descartan.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cardView, indexCards, needsFetch } from "./playerCardCache.js";

const NO_COURTS = {};
const LOAD_ERROR = "No se pudo cargar el perfil del jugador.";

export function usePlayerCards(eventId, fetchCards) {
  const [cache, setCache] = useState({ eventId, courts: NO_COURTS });
  // Otro partido: se vacía (así volver al anterior no trae entradas viejas).
  if (cache.eventId !== eventId) setCache({ eventId, courts: NO_COURTS });
  const courts = cache.eventId === eventId ? cache.courts : NO_COURTS;
  const latest = useRef({ eventId, courts, fetchCards });
  const inflight = useRef(new Set());

  useLayoutEffect(() => {
    latest.current = { eventId, courts, fetchCards };
  });

  const put = useCallback((ev, courtId, update) => {
    if (latest.current.eventId !== ev) return; // llegó tarde: ya es otro partido
    setCache((prev) => {
      const base = prev.eventId === ev ? prev.courts : NO_COURTS;
      return { eventId: ev, courts: { ...base, [courtId]: update(base[courtId]) } };
    });
  }, []);

  const load = useCallback(
    async (courtId, { force = false, registrationId = null } = {}) => {
      const { eventId: ev, courts: current, fetchCards: fetcher } = latest.current;
      if (!ev || !courtId) return;
      const key = `${ev}:${courtId}`;
      if (inflight.current.has(key)) return;
      if (!force && !needsFetch(current[courtId], Date.now(), registrationId)) return;

      inflight.current.add(key);
      put(ev, courtId, (entry) => ({ ...entry, status: "loading", error: "" }));
      try {
        const res = await fetcher(ev, courtId);
        put(ev, courtId, () => indexCards(res, Date.now()));
      } catch (e) {
        put(ev, courtId, (entry) => ({ ...entry, status: "error", error: e?.message || LOAD_ERROR }));
      } finally {
        inflight.current.delete(key);
      }
    },
    [put]
  );

  const view = useCallback((courtId, registrationId) => cardView(courts[courtId], registrationId), [courts]);

  return useMemo(() => ({ load, view }), [load, view]);
}
