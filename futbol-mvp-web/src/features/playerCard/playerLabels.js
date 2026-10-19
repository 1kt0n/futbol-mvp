// Nivel e iniciales de un jugador: los usan la ficha y las canchas de la Home.

export const PLAYER_LEVEL_LABELS = {
  INICIAL: "Inicial",
  RECREATIVO: "Recreativo",
  COMPETITIVO: "Competitivo",
};

export function initials(name = "") {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] || "?";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase();
}
