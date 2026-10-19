// Caché de las fichas de jugador (GET /events/{id}/courts/{court_id}/player-cards),
// una entrada por cancha. Funciones puras: las usa usePlayerCards y se testean en
// playerCardCache.test.js.
//
// Entrada: { status: "loading" | "ready" | "error", fetchedAt, cardsByRegistration, error }

export const PLAYER_CARD_CACHE_TTL_MS = 60_000;

/** La cancha ya está cargada y hace menos de `ttl` ms: no hace falta volver a pedirla. */
export function isFresh(entry, now, ttl = PLAYER_CARD_CACHE_TTL_MS) {
  return Boolean(entry && entry.status === "ready" && now - entry.fetchedAt < ttl);
}

/**
 * Hay que pedir la cancha: no está fresca, o lo está pero no trae a ese jugador
 * (entró después de cargarla: se anotó, subió de la espera o lo movieron).
 */
export function needsFetch(entry, now, registrationId, ttl = PLAYER_CARD_CACHE_TTL_MS) {
  if (!isFresh(entry, now, ttl)) return true;
  return Boolean(registrationId) && !entry.cardsByRegistration?.[registrationId];
}

/** La respuesta del endpoint, indexada por registration_id. */
export function indexCards(res, fetchedAt) {
  const cardsByRegistration = {};
  for (const card of res?.cards || []) cardsByRegistration[card.registration_id] = card;
  return {
    status: "ready",
    fetchedAt,
    viewerOptIn: Boolean(res?.viewer?.ranking_opt_in),
    cardsByRegistration,
    error: "",
  };
}

/** Lo que pinta la ficha de un jugador: cargando, el error o su card (null si no vino). */
export function cardView(entry, registrationId) {
  return {
    loading: entry?.status === "loading",
    error: entry?.status === "error" ? entry.error : "",
    cardData: entry?.cardsByRegistration?.[registrationId] || null,
  };
}
