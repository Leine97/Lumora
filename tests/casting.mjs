import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const kind of ["jellyfin", "google", "tv"]) {
    const p = await browser.newPage({
      viewport: { width: kind === "google" ? 340 : 1250, height: 740 },
      userAgent:
        kind === "google"
          ? "Android"
          : kind === "tv"
            ? "Android LumoraTV"
            : "Windows",
    });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript((kind) => {
      localStorage.language = kind === "google" ? "de" : "en";
      window.isTauri = true;
      window.actions = [];
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      const movie = {
        Id: "abcd",
        Type: "Movie",
        Name: "Cast demo",
        RunTimeTicks: 1800e7,
        UserData: {
          PlaybackPositionTicks: 120e7,
          LastPlayedDate: new Date().toISOString(),
        },
      };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd, args) => {
          if (cmd === "restore")
            return {
              name: "Demo",
              server: "https://example.invalid",
              media: location.origin,
              user: "u",
              device: "fake",
            };
          if (cmd === "downloads") return { list: [], folder: "Test" };
          if (cmd === "sync_socket") {
            window.receiver = args.channel;
            return;
          }
          if (cmd === "cast_scan")
            return [{ kind: "google", name: "Living room", id: "a" }];
          if (cmd === "cast_jellyfin" && args.action === "List")
            return [
              {
                kind: "jellyfin",
                name: "Bedroom",
                client: "Lumora TV",
                id: "b",
                current: window.target,
              },
            ];
          if (cmd.startsWith("cast_")) {
            window.actions.push([cmd, args]);
            window.target = args.item;
            return { time: 120, paused: false };
          }
          if (cmd !== "api") return null;
          const path = args.path.split("?")[0];
          if (path === "/Users/Me") return { Policy: {} };
          if (path === "/UserItems/Resume") return [movie];
          if (path === "/Items/abcd") return movie;
          return { Items: [], TotalRecordCount: 0 };
        },
      };
    }, kind);
    await p.goto(server.resolvedUrls.local[0], { timeout: 30000 });
    await p.locator(".card").first().waitFor();
    if (kind === "tv") {
      assert.equal(await p.locator(".castTrigger").count(), 0);
      await p.waitForFunction(() => !!window.receiver);
      await p.evaluate(() =>
        window.receiver.onmessage({
          MessageType: "Play",
          Data: { ItemIds: ["abcd"], StartPositionTicks: 120e7 },
        }),
      );
      await p.locator(".player").waitFor();
      assert.equal(await p.locator(".castTrigger").count(), 0);
      await p.evaluate(() =>
        window.receiver.onmessage({
          MessageType: "Playstate",
          Data: { Command: "Stop" },
        }),
      );
      await p.locator(".player").waitFor({ state: "detached" });
    } else {
      await p.locator(".castTrigger").click();
      const d = p.locator(".castDialog");
      await d.locator(".castRow").first().waitFor();
      assert(await d.evaluate((el) => el.scrollWidth <= el.clientWidth));
      if (process.env.LUMORA_PREVIEW)
        await d.screenshot({
          path: process.env.LUMORA_PREVIEW + "/cast-" + kind + ".png",
        });
      await d.getByText(kind === "google" ? "Living room" : "Bedroom").click();
      await p
        .locator(".card .quick")
        .first()
        .evaluate((el) => el.click());
      await p.waitForFunction(() => window.actions.length > 0);
      await d.waitFor();
      const timeline = d.locator(".castRemote label");
      assert(
        await timeline.evaluate(
          (el) => el.offsetHeight < 48 && el.scrollWidth <= el.clientWidth,
        ),
      );
      if (process.env.LUMORA_PREVIEW)
        await d.screenshot({
          path: process.env.LUMORA_PREVIEW + "/remote-" + kind + ".png",
        });
      await d.locator(".primary").click();
      await d.locator(".primary").click();
      await d.locator("input").press("ArrowRight");
      await d.locator(".secondary").click();
      const calls = await p.evaluate(() => window.actions);
      assert.equal(calls[0][0], "cast_" + kind);
      assert.equal(calls[0][1].time, 120);
      assert.deepEqual(
        calls.filter(([, a]) => a.action !== "Status").map(([, a]) => a.action),
        ["Play", "Pause", "Unpause", "Seek", "Stop"],
      );
      assert.equal(await p.locator(".player").count(), 0);
      if (kind === "google") {
        await p.setViewportSize({ width: 820, height: 390 });
        await p
          .locator(".card .quick")
          .first()
          .evaluate((el) => el.click());
        const cast = p.locator(".player .castTrigger");
        const lock = p.locator(".player .lockVideo");
        await cast.waitFor();
        const a = await cast.boundingBox();
        const b = await lock.boundingBox();
        assert(a.x > 600 && b.x > a.x && b.x - a.x - a.width < 18);
      } else {
        await p
          .locator(".card .quick")
          .first()
          .evaluate((el) => el.click());
        await p.locator(".player .castTrigger").evaluate((el) => el.click());
        await d.getByText("Bedroom").click();
        await p.locator(".player").waitFor({ state: "detached" });
        assert.equal(
          await p.evaluate(
            () =>
              window.actions.filter(([, a]) => a.action === "Play").at(-1)[1]
                .time,
          ),
          120,
        );
      }
    }
    assert.deepEqual(errors, []);
    console.log(kind + " passed");
    await p.close();
  }
} finally {
  await browser.close();
  await server.close();
}
