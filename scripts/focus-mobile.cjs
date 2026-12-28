/** Run against an isolated local production build. Browser responses are fixtures. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
async function run(record) {
  const browser = await chromium.launch({
    executablePath: process.env.FOCUS_CHROMIUM || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    for (const width of [320, 390, 412]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      page.setDefaultTimeout(12000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const es = width === 320,
        bridge = width !== 390;
      const user = {
        id: "fixture",
        role: width === 412 ? "coach" : "athlete",
        onboarded: true,
        language: es ? "es" : "en",
        timezone: "UTC",
        name: "Alex M.",
        nolioBridge: bridge,
      };
      const day = new Date().toISOString().slice(0, 10);
      const step = { phase: "work", timed: true, text: "Relaxed", seconds: 60 };
      const session = {
        id: "one",
        name: "Timed run",
        header: "Run",
        revision: "1",
        steps: [step, { ...step, phase: "recovery", text: "Easy" }],
      };
      const saved = record || {
        title: "Recorded workout",
        sport: "run",
        durationMin: 35,
        completed: true,
      };
      const native = {
        ...saved,
        id: "private-test",
        revision: "1",
        verdict: "ready",
        prescription: { verdict: "full", targets: {}, steps: [] },
      };
      let denied = false;
      await page.route("**/api/**", (r) => {
        const path = new URL(r.request().url()).pathname;
        if (path === "/api/auth/me") return r.fulfill({ json: { user } });
        if (path === "/api/nolio/day")
          return denied
            ? r.fulfill({ status: 503, body: "" })
            : r.fulfill({
                json: { day, userId: user.id, sessions: [session] },
              });
        if (path === "/api/today")
          return r.fulfill({
            json: {
              userId: user.id,
              date: day,
              timezone: "UTC",
              connectors: [],
              sessions: [native],
              recovery: { mode: "training", safetyStatus: "clear" },
            },
          });
        if (path === "/api/calendar")
          return r.fulfill({
            json: {
              displayWorkouts: [{ title: saved.title, userId: user.id, date: day }],
            },
          });
        return r.fulfill({ json: {} });
      });
      await page.goto("http://127.0.0.1:3181/today/focus");
      await page.evaluate(async () => {
        const art = new Image();
        art.src = "/focus-coast.svg";
        await art.decode();
      });
      const btn = (name) => page.getByRole("button", { name, exact: true });
      assert(await page.locator("header a").evaluate((a) => a.scrollHeight <= a.clientHeight), "profile initials overflow");
      const fit = async () =>
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          "horizontal overflow at " + width,
        );
      await page
        .getByRole("heading", {
          name: bridge ? session.name : saved.title,
          exact: true,
        })
        .waitFor();
      await fit();
      if (bridge) {
        await btn(es ? "Iniciar temporizador" : "Start timer").click();
        await btn(es ? "Pausa" : "Pause").click();
        await btn(es ? "Cerrar y borrar" : "Close and reset").click();
      } else assert.equal(await btn("Start timer").count(), 0);
      await btn(es ? "Semana" : "Week").click();
      if (bridge)
        assert.equal(
          await page.locator('a[href^="/calendar?day="]').count(),
          7,
        );
      else await page.getByText(saved.title, { exact: true }).waitFor();
      await fit();
      await btn(es ? "Carrera" : "Race").click();
      await btn("5 km").click();
      await page.getByText("20:00", { exact: true }).waitFor();
      await fit();
      await btn(es ? "Entrenador" : "Coach").click();
      assert.equal(
        await page.locator('a[href="/admin"]').count(),
        user.role === "coach" ? 1 : 0,
      );
      await fit();
      if (bridge) {
        denied = true;
        await btn(es ? "Hoy" : "Today").click();
        await btn(es ? "Actualizar" : "Refresh").click();
        await page.locator("main").getByRole("alert").waitFor();
        assert.equal(
          await btn(es ? "Iniciar temporizador" : "Start timer").count(),
          0,
        );
      }
      assert.deepEqual(errors, []);
      console.log(
        width,
        user.role,
        user.language,
        bridge ? "Nolio fixture" : record ? "private replay" : "JMM fixture",
        "passed",
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
module.exports = run;
if (require.main === module)
  run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
