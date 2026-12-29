import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [width, height] of [
    [360, 780],
    [780, 360],
    [320, 568],
    [920, 600],
    [1380, 860],
    [1920, 1080],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 900,
      isMobile: width < 900,
      userAgent: width <= 920 ? "Android LumoraAndroid" : undefined,
    });
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(() => {
      window.isTauri = true;
      window.changes = [];
      window.commands = [];
      window.paused = true;
      const user = {
        Id: "abc",
        Name: "Sam",
        Policy: {
          IsAdministrator: false,
          IsDisabled: false,
          EnableMediaPlayback: true,
          EnableContentDownloading: true,
          EnableRemoteAccess: true,
          EnableAllFolders: true,
          OtherField: 72,
        },
      };
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: async (cmd, args) => {
          if (cmd === "restore")
            return {
              name: "Alex",
              server: "https://example.invalid",
              media: location.origin,
              device: "fake",
              user: "self",
            };
          if (cmd === "downloads") return { list: [], folder: "Test" };
          if (cmd !== "api") return null;
          const path = args.path.split("?")[0];
          if (args.method === "POST") {
            if (path.startsWith("/Sessions/")) {
              if (window.rejectCommand)
                throw "Your account does not have permission for this action.";
              window.commands.push(path);
              window.paused = path.endsWith("/Pause");
              return null;
            }
            window.changes.push(args);
            return null;
          }
          if (path === "/Users/Me")
            return {
              PrimaryImageTag: "current",
              Policy: { IsAdministrator: localStorage.role !== "member" },
            };
          if (path === "/Users")
            return [user, { ...user, Name: "Alex", Id: "self" }];
          if (path === "/Library/VirtualFolders")
            return [{ Name: "Cinema", ItemId: "film" }];
          if (path === "/Users/abc") return user;
          if (path === "/Sessions")
            return [
              {
                Id: "session",
                SupportsRemoteControl: window.innerWidth !== 320,
                UserName: "Alex",
                UserId: "self",
                UserPrimaryImageTag: "live",
                Client: "Lumora",
                DeviceName: "Phone",
                PlayState: {
                  IsPaused: window.paused,
                  PositionTicks: 650000000,
                },
                NowPlayingItem: { Name: "Preview", RunTimeTicks: 1000000000 },
              },
            ];
          if (path === "/Items")
            return {
              Items: [
                {
                  Id: "movie",
                  Type: "Movie",
                  Name: "Short",
                  Overview: "A long summary. ".repeat(30),
                  Genres: ["Adventure", "Science fiction"],
                  CommunityRating: 8.5,
                  ProductionYear: 2026,
                  OfficialRating: "PG-13",
                },
              ],
            };
          return [];
        },
      };
    });
    await page.route("**/UserImage?*", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("userId") === "self")
        await route.fulfill({ path: "public/art/0.jpg" });
      else await route.fulfill({ status: 404 });
    });
    async function checkAvatar(selector, tag) {
      const photo = page.locator(selector + " .avatar img").first();
      await photo.waitFor();
      await photo.evaluate((img) => img.decode());
      assert.equal(
        new URL(await photo.getAttribute("src")).searchParams.get("tag"),
        tag,
      );
      assert(
        await photo.evaluate(
          (img) =>
            img.width === img.height &&
            img.width === img.parentElement.clientWidth,
        ),
      );
    }
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('header [title="Settings"]').click();
    await page.locator(".settingsAbout").waitFor();
    assert.equal(
      await page.locator(".settingsAbout kbd").count(),
      width <= 920 ? 0 : 5,
    );
    assert.equal(
      await page.locator("header kbd").count(),
      width <= 920 ? 0 : 1,
    );
    await page.locator(".uiLocale select").selectOption("de");
    await page.getByRole("heading", { name: "Einstellungen" }).waitFor();
    await page.reload();
    await page.locator(".spotlight h1").waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "de");
    assert.equal(
      await page
        .locator(width < 900 ? ".dock button:nth-child(3)" : "nav button")
        .filter({ hasText: /^Serien$/ })
        .count(),
      1,
    );
    const sizes = await page.locator(".spotlight").evaluate((el) => {
      const measure = () => {
        const r = el.getBoundingClientRect(),
          a = el.querySelector(".actions").getBoundingClientRect(),
          h = el.querySelector("h1").getBoundingClientRect();
        return [
          r.height,
          h.top - r.top,
          r.bottom - a.bottom,
          r.right - a.right,
        ];
      };
      const before = measure();
      el.querySelector("h1").textContent =
        "Ein sehr langer Titel für eine Serie mit einem besonders langen Namen ".repeat(
          3,
        );
      return [before, measure()];
    });
    console.log(width, sizes);
    assert.equal(sizes[0][0], sizes[1][0]);
    assert(sizes.flat().every((n) => n >= -1));
    await page.locator('header [title="Einstellungen"]').click();
    await page.locator(".manage").waitFor();
    await checkAvatar(".account", "current");
    if (width >= 900) await checkAvatar(".profile", "current");
    const alignment = await page.locator(".uiLocale").evaluate((label) => {
      const center = (el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      };
      const select = label.querySelector("select");
      return [...label.querySelectorAll("svg"), label.nextElementSibling].map(
        (el) => Math.abs(center(el) - center(select)),
      );
    });
    assert(
      alignment.every((n) => n < 1),
      JSON.stringify(alignment),
    );
    const clipped = await page
      .locator(".settings section,.account,.account button")
      .evaluateAll((els) =>
        els
          .filter((e) => e.scrollWidth > e.clientWidth + 2)
          .map((e) => e.className),
      );
    assert.deepEqual(clipped, []);
    await page.locator(".manage").click();
    await page.getByText("1:05 / 1:40").waitFor();
    await checkAvatar(".liveCard", "live");
    if (width === 320)
      assert.equal(await page.locator(".liveCard .remotePlay").count(), 0);
    if (width === 780) {
      await page.evaluate(() => (window.rejectCommand = true));
      await page.locator(".liveCard .remotePlay").click();
      await page.locator(".toast").waitFor();
      await page.locator('.liveCard [title="Abspielen"]:enabled').waitFor();
      assert.equal(await page.evaluate(() => window.commands.length), 0);
    }
    if (width === 360 || width === 1380) {
      await page.locator('.liveCard [title="Abspielen"]').click();
      await page.locator('.liveCard [title="Pause"]').click();
      await page.locator('.liveCard [title="Abspielen"]:enabled').waitFor();
      assert.deepEqual(await page.evaluate(() => window.commands), [
        "/Sessions/session/Playing/Unpause",
        "/Sessions/session/Playing/Pause",
      ]);
    }
    await page.getByRole("button", { name: "Benutzer", exact: true }).click();
    await page
      .locator("article .avatar")
      .filter({ hasText: /^S$/ })
      .first()
      .waitFor();
    await page.getByText("Verwalten", { exact: true }).click();
    await page.getByLabel("Downloads erlauben").uncheck();
    await page.getByLabel("Alle Bibliotheken").uncheck();
    await page.getByLabel("Cinema").check();
    await page.getByText("Änderungen speichern").click();
    await page.waitForFunction(() => window.changes.length);
    const [req] = await page.evaluate(() => window.changes);
    assert.deepEqual(req.body.EnabledFolders, ["film"]);
    assert.equal(req.body.OtherField, 72);
    assert.equal(req.body.EnableContentDownloading, false);
    assert.equal(req.path.split("?")[0], "/Users/abc/Policy");
    if (width === 780 || width === 1380) {
      await page.getByRole("button", { name: "Benutzer hinzufügen" }).click();
      await page.locator('dialog input[name="name"]').fill("Placeholder");
      await page.locator('dialog input[name="password"]').fill("mock-only");
      await page.getByRole("button", { name: "Erstellen" }).click();
      await page.waitForFunction(() => window.changes.length === 2);
      assert.equal(
        await page.evaluate(() => window.changes[1].path.split("?")[0]),
        "/Users/New",
      );
      await page.evaluate(() => (localStorage.role = "member"));
      await page.reload();
      await page.locator(".spotlight h1").waitFor();
      await page.locator('header [title="Einstellungen"]').click();
      await page.locator(".uiLocale select").selectOption("en");
      assert.equal(await page.locator(".manage").count(), 0);
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
