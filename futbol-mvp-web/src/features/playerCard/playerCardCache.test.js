import { describe, expect, it } from "vitest";
import { PLAYER_CARD_CACHE_TTL_MS, cardView, indexCards, isFresh, needsFetch } from "./playerCardCache.js";
import { initials } from "./playerLabels.js";

const RES = {
  viewer: { user_id: "me", ranking_opt_in: true },
  cards: [
    { registration_id: "r1", subject_type: "USER", full_name: "Juan Pérez", participates: true },
    { registration_id: "r2", subject_type: "GUEST", guest_name: "Gabi", participates: false, reason: "GUEST" },
  ],
};

describe("playerCardCache", () => {
  it("indexa la respuesta por registration_id", () => {
    const entry = indexCards(RES, 1000);
    expect(entry).toMatchObject({ status: "ready", fetchedAt: 1000, viewerOptIn: true, error: "" });
    expect(Object.keys(entry.cardsByRegistration)).toEqual(["r1", "r2"]);
    expect(indexCards(null, 5)).toMatchObject({ status: "ready", viewerOptIn: false, cardsByRegistration: {} });
  });

  it("una cancha cargada vale 60 s; cargando o con error, no", () => {
    const entry = indexCards(RES, 1000);
    expect(isFresh(entry, 1000 + PLAYER_CARD_CACHE_TTL_MS - 1)).toBe(true);
    expect(isFresh(entry, 1000 + PLAYER_CARD_CACHE_TTL_MS)).toBe(false);
    expect(isFresh({ ...entry, status: "loading" }, 1000)).toBe(false);
    expect(isFresh({ ...entry, status: "error" }, 1000)).toBe(false);
    expect(isFresh(undefined, 1000)).toBe(false);
  });

  it("se vuelve a pedir si no está fresca o no trae a ese jugador (entró después)", () => {
    const entry = indexCards(RES, 1000);
    expect(needsFetch(entry, 1001)).toBe(false);
    expect(needsFetch(entry, 1001, "r1")).toBe(false);
    expect(needsFetch(entry, 1001, "nuevo")).toBe(true);
    expect(needsFetch(entry, 1000 + PLAYER_CARD_CACHE_TTL_MS, "r1")).toBe(true);
    expect(needsFetch(undefined, 1001, "r1")).toBe(true);
    expect(needsFetch({ status: "loading" }, 1001)).toBe(true);
  });

  it("lo que pinta la ficha", () => {
    const entry = indexCards(RES, 1000);
    expect(cardView(entry, "r1")).toEqual({ loading: false, error: "", cardData: RES.cards[0] });
    expect(cardView(entry, "otro")).toEqual({ loading: false, error: "", cardData: null });
    expect(cardView({ status: "loading" }, "r1")).toEqual({ loading: true, error: "", cardData: null });
    // Con error se muestra el error (la card vieja, si había, sigue para el nombre y el nivel).
    expect(cardView({ ...entry, status: "error", error: "Sin red" }, "r1")).toMatchObject({ loading: false, error: "Sin red" });
    expect(cardView(undefined, "r1")).toEqual({ loading: false, error: "", cardData: null });
  });

  it("iniciales", () => {
    expect(initials("Juan Pérez García")).toBe("JG");
    expect(initials("gabi")).toBe("G");
    expect(initials("")).toBe("?");
  });
});
