// Nivel, atributos e iniciales de un jugador: los usan la ficha, el Perfil y las canchas de la Home.

export const PLAYER_LEVEL_LABELS = {
  INICIAL: "Inicial",
  RECREATIVO: "Recreativo",
  COMPETITIVO: "Competitivo",
};

// Orden de los ejes del radar (el mismo de ALL_ATTRIBUTES en app/utils/scoring.py).
export const ATTRIBUTE_CODES = ["EQUIPO", "VISION", "INTENSIDAD", "DEFENSA", "ATAQUE", "FAIRPLAY"];

export const ATTRIBUTE_LABELS = {
  EQUIPO: "Equipo",
  VISION: "Visión",
  INTENSIDAD: "Intensidad",
  DEFENSA: "Defensa",
  ATAQUE: "Ataque",
  FAIRPLAY: "Fair Play",
};

export function initials(name = "") {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] || "?";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase();
}
