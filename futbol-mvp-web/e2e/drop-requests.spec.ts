// Bajas pedidas (rediseño UX 0e, docs/ux/iteracion-0e-plan.md).
//
// A menos de 48 h del partido, un jugador común toca "No puedo ir": se abre la hoja
// "Pedir la baja" (botón principal a la vista, sin violaciones de axe), queda "Baja
// pedida" en su fila y sigue anotado; un admin la ve en Gestión con el contador, la
// acepta, y el jugador ve "Tu baja … fue aceptada".
// Corre en Pixel 7 (Chromium) y en iPhone 14 (WebKit):
//   npx playwright test e2e/drop-requests.spec.ts --project=mobile-chrome --project=iphone-14
// Hay un caso para la Home vieja (API con MATCH_SCREEN_ENABLED apagado, como hoy en
// producción) y otro para /p/:id (MATCH_SCREEN_ENABLED=all): corre el que coincide.
//
// Necesita la API local con DROP_APPROVAL_ENABLED=true y DROP_APPROVAL_GRACE_MINUTES=0
// (si no, la baja de recién anotado es libre y no hay hoja), la base con la 024 y el
// admin y el jugador de scripts/e2e_seed_admin.py:
//   E2E_WEB_URL, E2E_API_URL, E2E_ADMIN_PHONE / E2E_ADMIN_PIN,
//   E2E_PLAYER_PHONE / E2E_PLAYER_PIN (por defecto 1100000097 / 7351)
// Cada proyecto crea su partido (dentro de 5 h) con un sufijo único y lo finaliza al terminar.

import AxeBuilder from "@axe-core/playwright";
import { expect, request as playwrightRequest, test, type Browser, type Locator, type Page } from "@playwright/test";

const ADMIN_PHONE = (process.env.E2E_ADMIN_PHONE || "").trim();
const ADMIN_PIN = (process.env.E2E_ADMIN_PIN || "").trim();
const PLAYER_PHONE = (process.env.E2E_PLAYER_PHONE || "1100000097").trim();
const PLAYER_PIN = (process.env.E2E_PLAYER_PIN || "7351").trim();
const API_URL = (process.env.E2E_API_URL || "http://127.0.0.1:8000").trim().replace(/\/$/, "");

async function loginToken(browser: Browser, phone: string, pin: string): Promise<string> {
  const page = await browser.newPage();
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.clear());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("auth-login-mode-btn").click();
  await page.getByTestId("auth-phone-input").fill(phone);
  await page.getByTestId("auth-phone-next-btn").click();
  await page.getByTestId("auth-pin-input").fill(pin);
  await page.getByTestId("auth-login-submit").click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("actorUserId") || ""), { timeout: 25_000 }).not.toBe("");
  const token = await page.evaluate(() => localStorage.getItem("actorUserId") || "");
  await page.close();
  return token;
}

async function api(token: string, method: string, path: string, data?: unknown) {
  const ctx = await playwrightRequest.newContext({ extraHTTPHeaders: { "X-Actor-User-Id": token } });
  const res = await ctx.fetch(`${API_URL}${path}`, { method, data });
  const body = res.ok() ? await res.json() : null;
  const text = res.ok() ? "" : await res.text();
  await ctx.dispose();
  if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${text}`);
  return body;
}

async function asUser(browser: Browser, token: string): Promise<Page> {
  // axe necesita una página de un contexto propio (browser.newContext, no browser.newPage),
  // y el contexto tiene que llevar el dispositivo del proyecto (isMobile, hasTouch, escala):
  // sin eso, en WebKit las medidas no coinciden con lo que se ve.
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use;
  const context = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  const page = await context.newPage();
  await page.addInitScript((t) => {
    localStorage.setItem("actorUserId", t);
    localStorage.setItem("actor_id", t);
  }, token);
  return page;
}

async function waitForAnimations(page: Page) {
  await page.waitForFunction(() => {
    const root = document.getElementById("overlay-root");
    return document.getAnimations().every((a) => {
      const target = (a.effect as KeyframeEffect | null)?.target;
      return a.playState !== "running" || !target || !root?.contains(target);
    });
  });
}

// En WebKit, el @import de Google Fonts de index.css frena todo el CSS hasta que la
// fuente responde (lo arregla la rama claude/goofy-bohr-fc4a50): sin esperar, se mide
// la página sin estilos. Se espera a que las hojas estén aplicadas.
async function waitForStyles(page: Page) {
  await page.waitForFunction(() => document.styleSheets.length > 0, null, { timeout: 30_000 });
}

// Abre el overlay como lo haría alguien que scrolleó hasta el fondo, sin que Playwright
// mueva la pantalla para alcanzar el botón (en WebKit eso desfasa las medidas; mismo
// patrón que overlays.spec.ts).
async function openFromBottom(page: Page, trigger: Locator) {
  await expect(trigger).toBeAttached({ timeout: 25_000 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await trigger.evaluate((el: HTMLElement) => {
    el.focus({ preventScroll: true });
    el.click();
  });
}

async function expectInViewport(page: Page, target: Locator, name: string) {
  const vp = page.viewportSize()!;
  const box = await target.boundingBox();
  const dom = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const panel = el.closest(".ov-panel")?.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, innerHeight, body: document.body.style.cssText, panel: panel && [panel.top, panel.bottom] };
  });
  test.info().annotations.push({ type: "geom", description: `${name}: ${JSON.stringify({ box, dom })}` });
  expect(box, `${name}: el botón principal no tiene caja`).not.toBeNull();
  expect(box!.y, `${name}: el botón principal queda arriba de la pantalla`).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `${name}: el botón principal queda abajo de la pantalla`).toBeLessThanOrEqual(vp.height + 0.5);
}

async function expectNoSeriousA11y(page: Page, name: string) {
  const results = await new AxeBuilder({ page }).include("#overlay-root").withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations.filter((v) => ["critical", "serious"].includes(String(v.impact)));
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
    `${name}: violaciones de accesibilidad`
  ).toEqual([]);
}

type Screen = {
  name: string;
  matchScreen: string; // el valor de /config.matchScreen con el que corre
  path: (eventId: string) => string;
  leave: (page: Page, regId: string) => Locator;
  pending: (page: Page, regId: string) => Locator;
};

// La baja se pide desde la Home vieja (matchScreen apagado, como hoy en producción) o
// desde la pantalla del partido /p/:id (matchScreen=all). Cada caso corre con su config.
const SCREENS: Screen[] = [
  {
    name: "Home",
    matchScreen: "off",
    path: (id) => `/?event_id=${id}`,
    leave: (page, regId) => page.getByTestId(`player-cancel-${regId}`),
    pending: (page, regId) => page.getByTestId(`player-drop-status-${regId}`),
  },
  {
    name: "pantalla del partido",
    matchScreen: "all",
    path: (id) => `/p/${id}`,
    leave: (page) => page.getByTestId("match-leave-btn"),
    pending: (page) => page.getByTestId("drop-status-pending"),
  },
];

test.describe("Bajas pedidas (0e)", () => {
  test.skip(!ADMIN_PHONE || !ADMIN_PIN, "Faltan E2E_ADMIN_PHONE / E2E_ADMIN_PIN (ver scripts/e2e_seed_admin.py).");

  for (const screen of SCREENS) {
    test(`${screen.name}: pedir la baja, aceptarla en Gestión y que el jugador se entere`, async ({ browser }, testInfo) => {
      const config = await (await fetch(`${API_URL}/config`)).json();
      test.skip(!config.dropApprovalEnabled, "La API local no tiene DROP_APPROVAL_ENABLED=true.");
      test.skip(config.matchScreen !== screen.matchScreen, `Este caso corre con MATCH_SCREEN_ENABLED=${screen.matchScreen}.`);

      const adminToken = await loginToken(browser, ADMIN_PHONE, ADMIN_PIN);
      const playerToken = await loginToken(browser, PLAYER_PHONE, PLAYER_PIN);

      // Un partido dentro de 5 h con el jugador anotado (por API).
      const suffix = `${testInfo.project.name}-${Date.now().toString(36)}`;
      const ev = await api(adminToken, "POST", "/admin/events", {
        title: `Bajas ${suffix}`,
        starts_at: new Date(Date.now() + 5 * 3_600_000).toISOString(),
        location_name: "Cancha E2E",
      });
      const court = await api(adminToken, "POST", `/admin/events/${ev.event_id}/courts`, { name: "Cancha 1", capacity: 10, sort_order: 1 });
      const reg = await api(playerToken, "POST", `/events/${ev.event_id}/register`, { court_id: court.court_id });
      const regId = reg.registration_id as string;

      try {
        // 1) El jugador toca "No puedo ir": se abre la hoja de pedir la baja.
        const player = await asUser(browser, playerToken);
        await player.goto(screen.path(ev.event_id), { waitUntil: "domcontentloaded" });
        await waitForStyles(player);
        await openFromBottom(player, screen.leave(player, regId));
        const sheet = player.getByTestId("request-drop-sheet");
        await expect(sheet).toBeVisible();
        await expect(sheet).toContainText("tu baja la tiene que aceptar un organizador");
        await waitForAnimations(player);
        await expectInViewport(player, player.getByTestId("request-drop-confirm"), "Pedir la baja");
        await expectNoSeriousA11y(player, "Pedir la baja");
        const reason = `Me lesioné ${suffix}`;
        await player.getByTestId("request-drop-reason").fill(reason);
        await player.getByTestId("request-drop-confirm").click();
        await expect(screen.pending(player, regId)).toContainText("Baja pedida");
        await expect(screen.leave(player, regId)).toHaveCount(0);
        await player.close();

        // 2) El admin la ve en Gestión (con contador) y la acepta.
        const admin = await asUser(browser, adminToken);
        await admin.goto("/admin", { waitUntil: "domcontentloaded" });
        await waitForStyles(admin);
        await expect(admin.getByTestId("open-admin-panel")).toBeVisible({ timeout: 25_000 });
        await admin.getByTestId("admin-tab-bajas").click();
        // El motivo lleva el sufijo: identifica la fila aunque queden pedidas de otras corridas.
        const row = admin.getByTestId("drop-request-row").filter({ hasText: reason });
        await expect(row).toHaveCount(1, { timeout: 20_000 });
        await expect(row).toContainText("Jugador E2E");
        await openFromBottom(admin, row.getByTestId("drop-approve-btn"));
        await expect(admin.getByTestId("drop-approve-dialog")).toBeVisible();
        await waitForAnimations(admin);
        await expectInViewport(admin, admin.getByTestId("drop-approve-confirm-btn"), "Aceptar baja");
        await expectNoSeriousA11y(admin, "Aceptar baja");
        await admin.getByTestId("drop-approve-confirm-btn").click();
        await expect(admin.getByTestId("drop-approve-dialog")).toHaveCount(0);
        await expect(row).toHaveCount(0);
        await admin.close();

        // 3) El jugador ve que se la aceptaron y ya no está anotado.
        const back = await asUser(browser, playerToken);
        await back.goto(screen.path(ev.event_id), { waitUntil: "domcontentloaded" });
        await expect(back.getByTestId("drop-accepted-notice")).toContainText("fue aceptada", { timeout: 20_000 });
        await expect(screen.leave(back, regId)).toHaveCount(0);
        await back.close();
      } finally {
        // Limpieza: el partido de prueba no queda como "el próximo" de la base local.
        await api(adminToken, "POST", `/admin/events/${ev.event_id}/finalize`).catch(() => null);
      }
    });
  }
});
