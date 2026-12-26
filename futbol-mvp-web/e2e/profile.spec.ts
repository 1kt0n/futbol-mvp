// Perfil: "Participar del ranking" se guarda al tocarlo, con Deshacer, sin llevarse puesto
// lo que se esté editando en el formulario.
//
// Necesita el backend con una base local y el jugador de scripts/e2e_seed_admin.py:
//   E2E_WEB_URL, E2E_API_URL, E2E_PLAYER_PHONE / E2E_PLAYER_PIN

import { expect, test, type Page } from "@playwright/test";

const PLAYER_PHONE = (process.env.E2E_PLAYER_PHONE || "").trim();
const PLAYER_PIN = (process.env.E2E_PLAYER_PIN || "").trim();
const API_URL = (process.env.E2E_API_URL || "http://127.0.0.1:8000").trim().replace(/\/$/, "");

let token = "";

async function me(patch?: Record<string, unknown>) {
  const res = await fetch(`${API_URL}/me`, {
    method: patch ? "PATCH" : "GET",
    headers: { "X-Actor-User-Id": token, "Content-Type": "application/json" },
    body: patch ? JSON.stringify(patch) : undefined,
  });
  if (!res.ok) throw new Error(`/me → ${res.status} ${await res.text()}`);
  return (await res.json()).user;
}

const rankingSwitch = (page: Page) => page.getByRole("switch", { name: "Participar del ranking" });
const toastWith = (page: Page, text: string) => page.getByTestId("toast").filter({ hasText: text });

test.describe("Perfil", () => {
  test.skip(!PLAYER_PHONE || !PLAYER_PIN, "Faltan E2E_PLAYER_* (ver scripts/e2e_seed_admin.py).");

  test.beforeAll(async () => {
    const res = await fetch(`${API_URL}/auth/pin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: PLAYER_PHONE, pin: PLAYER_PIN }),
    });
    token = (await res.json()).actor_user_id;
  });

  test.beforeEach(async ({ page }) => {
    await me({ ranking_opt_in: true });
    await page.addInitScript((t) => {
      localStorage.setItem("actorUserId", t);
      localStorage.setItem("actor_id", t);
    }, token);
    await page.goto("/profile", { waitUntil: "domcontentloaded" });
    await expect(rankingSwitch(page)).toBeChecked();
  });

  test.afterAll(async () => {
    if (token) await me({ ranking_opt_in: true });
  });

  test("Participar del ranking se guarda al tocarlo y se puede deshacer", async ({ page }) => {
    const before = (await me()).full_name;
    await page.getByLabel("Nombre completo").fill("Nombre sin guardar");

    await rankingSwitch(page).click();
    await expect(toastWith(page, "Saliste del ranking")).toBeVisible();
    await expect(rankingSwitch(page)).not.toBeChecked();
    const saved = await me();
    expect(saved.ranking_opt_in).toBe(false);
    expect(saved.full_name).toBe(before);
    await expect(page.getByLabel("Nombre completo")).toHaveValue("Nombre sin guardar");

    await toastWith(page, "Saliste del ranking").getByRole("button", { name: "Deshacer" }).click();
    await expect(toastWith(page, "Participás del ranking")).toBeVisible();
    await expect(rankingSwitch(page)).toBeChecked();
    expect((await me()).ranking_opt_in).toBe(true);
  });

  test("Si no se pudo guardar, el switch vuelve a su lugar y avisa", async ({ page }) => {
    await page.route(`${API_URL}/me`, (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"Falló"}' })
        : route.fallback()
    );
    await rankingSwitch(page).click();
    await expect(toastWith(page, "No se guardó")).toBeVisible();
    await expect(rankingSwitch(page)).toBeChecked();
    expect((await me()).ranking_opt_in).toBe(true);
  });
});
