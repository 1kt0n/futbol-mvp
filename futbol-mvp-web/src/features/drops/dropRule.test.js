import { describe, expect, it } from "vitest";
import {
  agoLabel,
  dropStateOf,
  isDenied,
  isDropNeedsApproval,
  isPending,
  windowLabel,
} from "./dropRule.js";

describe("isDropNeedsApproval", () => {
  it("reconoce solo el 409 con el code de la 0e", () => {
    expect(isDropNeedsApproval({ status: 409, code: "DROP_NEEDS_APPROVAL" })).toBe(true);
    expect(isDropNeedsApproval({ status: 409, code: "COURT_FULL" })).toBe(false);
    expect(isDropNeedsApproval({ status: 400, code: "DROP_NEEDS_APPROVAL" })).toBe(false);
    // El texto no cuenta: cambia con DROP_APPROVAL_HOURS.
    expect(isDropNeedsApproval(new Error("Faltan menos de 48 h"))).toBe(false);
    expect(isDropNeedsApproval(null)).toBe(false);
  });
});

describe("windowLabel", () => {
  it("usa las horas de /config y, sin ellas, un texto que no miente", () => {
    expect(windowLabel(48)).toBe("Faltan menos de 48 h");
    expect(windowLabel("24")).toBe("Faltan menos de 24 h");
    expect(windowLabel(undefined)).toBe("Falta poco para el partido");
    expect(windowLabel(0)).toBe("Falta poco para el partido");
  });
});

describe("dropStateOf", () => {
  const pending = { id: "1", status: "PENDING", reason: "lesión" };

  it("lee my_drop de una fila de /events/active", () => {
    expect(dropStateOf({ my_drop: { needs_approval: true, request: pending } })).toEqual({
      needsApproval: true,
      request: pending,
    });
    // Fila ajena: my_drop null.
    expect(dropStateOf({ my_drop: null })).toEqual({ needsApproval: false, request: null });
  });

  it("lee drop_needs_approval/drop_request (viewer.registration, calendario, externo)", () => {
    expect(dropStateOf({ drop_needs_approval: true, drop_request: null })).toEqual({
      needsApproval: true,
      request: null,
    });
    expect(dropStateOf(undefined)).toEqual({ needsApproval: false, request: null });
  });

  it("isPending / isDenied", () => {
    expect(isPending(pending)).toBe(true);
    expect(isDenied({ status: "DENIED" })).toBe(true);
    expect(isPending(null)).toBe(false);
  });
});

describe("agoLabel", () => {
  const now = Date.parse("2026-10-22T15:00:00Z");
  it("arma 'hace N' corto", () => {
    expect(agoLabel("2026-10-22T14:59:50Z", now)).toBe("recién");
    expect(agoLabel("2026-10-22T14:55:00Z", now)).toBe("hace 5 min");
    expect(agoLabel("2026-10-22T13:00:00Z", now)).toBe("hace 2 h");
    expect(agoLabel("2026-10-21T15:00:00Z", now)).toBe("hace 1 día");
    expect(agoLabel("", now)).toBe("");
  });
});
