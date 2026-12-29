// Canchas del Inicio (vista clásica): los nombres se leen enteros en un teléfono, y mover o
// quitar a alguien sale del menú que abre tocarlo.
//
// Necesita el backend con una base local y los usuarios de scripts/e2e_seed_admin.py:
//   E2E_WEB_URL, E2E_API_URL, E2E_ADMIN_PHONE / E2E_ADMIN_PIN

import { expect, test } from "@playwright/test";

const ADMIN_PHONE = (process.env.E2E_ADMIN_PHONE || "").trim();
const ADMIN_PIN = (process.env.E2E_ADMIN_PIN || "").trim();
const API_URL = (process.env.E2E_API_URL || "http://127.0.0.1:8000").trim().replace(/\/$/, "");

const NAMES = ["Maximiliano Gutiérrez", "Agustín Rodríguez Paz", "Juan Cruz Etcheverry"];
let token = "";
let eventId = "";
const courts: Record<string, string> = {};
const regs: Record<string, string> = {};

async function call(method: string, path: string, data?: unknown) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { "X-Actor-User-Id": token } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}

test.describe("Canchas del Inicio", () => {
  test.skip(!ADMIN_PHONE || !ADMIN_PIN, "Faltan E2E_ADMIN_* (ver scripts/e2e_seed_admin.py).");

  test.beforeAll(async () => {
    token = (await call("POST", "/auth/pin/login", { phone: ADMIN_PHONE, pin: ADMIN_PIN })).actor_user_id;
    eventId = (
      await call("POST", "/admin/events", {
        title: `Canchas ${test.info().project.name}-${Date.now().toString(36)}`,
        starts_at: new Date(Date.now() + 72 * 3_600_000).toISOString(),
        location_name: "Club E2E",
      })
    ).event_id;
    for (const [i, [name, capacity]] of ([["Cancha A", 10], ["Cancha B", 2], ["Cancha C", 1]] as const).entries()) {
      courts[name] = (await call("POST", `/admin/events/${eventId}/courts`, { name, capacity, sort_order: i + 1 })).court_id;
    }
    for (const name of NAMES) {
      const r = await call("POST", `/events/${eventId}/guests`, { guest_name: name, court_id: courts["Cancha A"] });
      regs[name] = r.registration_id;
    }
    await call("POST", `/events/${eventId}/guests`, { guest_name: "Ocupa C", court_id: courts["Cancha C"] });
  });

  test.afterAll(async () => {
    if (eventId) await call("POST", `/admin/events/${eventId}/finalize`);
  });

  test("Nombres enteros, y mover y quitar desde el menú del jugador", async ({ page }) => {
    await page.addInitScript((t) => {
      localStorage.setItem("actorUserId", t);
      localStorage.setItem("actor_id", t);
    }, token);
    await page.goto(`/?event_id=${eventId}&vista=clasica`, { waitUntil: "domcontentloaded" });
    const court = (name: string) => page.getByTestId(`court-card-${courts[name]}`);
    const tile = (name: string) => page.getByTestId(`player-row-${regs[name]}`);

    for (const name of NAMES) {
      await expect(tile(name)).toContainText(name);
      const cut = await tile(name).evaluate((el) =>
        [el, ...el.querySelectorAll("span")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline")
          || [...el.querySelectorAll("span")].some((e) => getComputedStyle(e).webkitLineClamp !== "none" && e.scrollHeight > e.clientHeight + 3)
      );
      expect(cut, `${name} aparece cortado`).toBe(false);
    }
    // Una cancha con pocos no se estira hasta el alto de la más llena, y nada desborda de costado.
    expect((await court("Cancha B").boundingBox())!.height).toBeLessThan(260);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await tile(NAMES[0]).click();
    await expect(page.getByTestId(`player-move-${courts["Cancha C"]}`)).toBeDisabled();
    await expect(page.getByTestId(`player-move-${courts["Cancha C"]}`)).toContainText("Llena");
    await page.getByTestId(`player-move-${courts["Cancha B"]}`).click();
    await expect(page.getByTestId("toast").filter({ hasText: "pasó a Cancha B" })).toBeVisible();
    await expect(court("Cancha B").getByTestId(`player-row-${regs[NAMES[0]]}`)).toBeVisible();

    await tile(NAMES[1]).click();
    await page.getByTestId(`player-cancel-${regs[NAMES[1]]}`).click();
    await page.getByTestId("confirm-sheet-confirm").click();
    await expect(tile(NAMES[1])).toHaveCount(0);
  });

  test("Anotarse, y ya anotado no se ofrece otra cancha", async ({ page }) => {
    await page.addInitScript((t) => {
      localStorage.setItem("actorUserId", t);
      localStorage.setItem("actor_id", t);
    }, token);
    await page.goto(`/?event_id=${eventId}&vista=clasica`, { waitUntil: "domcontentloaded" });
    await page.getByTestId(`court-register-${courts["Cancha A"]}`).click();
    await page.getByTestId("register-confirm-btn").click();
    await expect(page.getByText("Estás anotado", { exact: true })).toBeVisible();
    await expect(page.locator('[data-testid^="court-register-"]')).toHaveCount(0);
    await page.getByRole("button", { name: "No puedo ir" }).click();
    await page.getByTestId("confirm-sheet-confirm").click();
    await expect(page.locator('[data-testid^="court-register-cta-"]').first()).toBeVisible();
  });
});
