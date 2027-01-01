import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  for (const [w, h, language, tv = false] of [
    [1280, 720, "en", true],
    [360, 780, "de"],
    [320, 640, "en"],
    [412, 915, "de"],
    [360, 780, "en"],
  ]) {
    const page = await browser.newPage({
      viewport: { width: w, height: h },
      isMobile: !tv,
      hasTouch: true,
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(
      ([lang, tv]) => {
        localStorage.language = lang;
        localStorage.volume = "0";
        const item = {
          Id: "ep",
          Type: "Episode",
          SeriesName: "Neon District",
          Name: "An Unexpected Trip to the Other Side",
          IndexNumber: 9,
          ParentIndexNumber: 3,
          SeriesId: "show",
          OfficialRating: "TV-PG",
          ProductionYear: 2024,
          CommunityRating: 7.9,
          Genres: ["Comedy"],
          Overview: "A late-night train takes a detour.",
          RunTimeTicks: 150000000,
          UserData: {
            PlaybackPositionTicks: 10000000,
            LastPlayedDate: new Date().toISOString(),
          },
        };
        Object.defineProperty(navigator, "userAgent", {
          value: tv ? "Android LumoraAndroid LumoraTV" : "Android",
        });
        window.isTauri = true;
        window.__TAURI_INTERNALS__ = {
          transformCallback: () => 1,
          invoke: async (cmd, args) => {
            if (cmd === "restore")
              return {
                name: "Alex",
                server: "https://example.invalid",
                media: location.origin,
                user: "u",
                device: "fake",
              };
            if (cmd === "downloads") return { list: [], folder: "Test" };
            if (cmd !== "api") return null;
            const path = args.path.split("?")[0];
            if (path === "/Users/Me")
              return { Policy: { IsAdministrator: true } };
            if (path === "/UserItems/Resume") return [item];
            if (path === "/Items/ep") return item;
            if (path === "/Items/ep/PlaybackInfo")
              return {
                MediaSources: [
                  {
                    Id: "ep",
                    DefaultAudioStreamIndex: 1,
                    SupportsDirectPlay: true,
                    MediaStreams: [
                      ...Array.from({ length: 11 }, (_, n) => ({
                        Index: n + 1,
                        Type: "Audio",
                        DisplayTitle:
                          ["English", "Deutsch", "Japanese", "French"][n % 4] +
                          " · Dolby Digital Plus 5.1 · Track " +
                          (n + 1),
                      })),
                      ...["English", "Deutsch", "Japanese"].map((name, n) => ({
                        Index: 20 + n,
                        Type: "Subtitle",
                        DisplayTitle: name + " · SDH",
                        IsTextSubtitleStream: true,
                      })),
                    ],
                  },
                ],
              };
            return [];
          },
        };
      },
      [language, tv],
    );
    await page.route("**/Videos/ep/stream?*", (r) =>
      r.fulfill({ status: 302, headers: { location: "/art/preview0.mp4" } }),
    );
    await page.route("**/Items/ep/Images/**", (r) =>
      r.fulfill({ path: "public/art/1.jpg" }),
    );
    await page.route("**/UserImage?*", (r) => r.fulfill({ status: 404 }));
    await page.goto(server.resolvedUrls.local[0]);
    if (tv) {
      // No spotlight in this fixture. The first nonempty row is the top.
      const press = async (key) => {
        await page.keyboard.press(key);
        await page.waitForTimeout(80);
      };
      await page.waitForSelector(".imageButton:focus");
      await press("ArrowUp");
      await page.waitForSelector("header input:focus");
      await press("ArrowDown");
      await page.waitForSelector(".imageButton:focus");
      await press("Enter");
      await page.waitForSelector(".details .primary:focus");
      assert.equal(await page.locator(".deleteMedia").count(), 0);
      await press("ArrowDown");
      await page.waitForSelector(".viewSeries:focus");
      await press("ArrowRight");
      await page.waitForSelector(".detailLinks [aria-expanded]:focus");
      await press("ArrowUp");
      await page.locator(".details .mediaMore").focus();
      await press("Enter");
      await page.waitForSelector(".videoMenu:popover-open .deleteMedia");
      assert.equal(await page.locator(".deleteMedia:focus").count(), 0);
      await page.evaluate(() => window.lumoraBack());
      await page.waitForSelector(".details .mediaMore:focus");
      await page.locator(".details .primary").focus();
      await press("Enter");
      await page.waitForFunction(
        () => document.querySelector("video")?.currentTime > 0,
      );
      await press("Enter");
      await press("ArrowDown");
      for (
        let n = 0;
        n < 6 &&
        !(await page.locator('[title="Playback options"]:focus').count());
        n++
      )
        await press("ArrowRight");
      await page.waitForSelector('[title="Playback options"]:focus');
      await press("Enter");
      await page.waitForSelector(".menuTabs :focus");
      await press("ArrowDown");
      await press("ArrowDown");
      await page.waitForSelector(".preference:focus");
      for (const choice of ["Quality", "Audio"]) {
        const selector = '[data-choice="' + choice + '"]:focus';
        await page.waitForSelector(selector);
        await press("Enter");
        await page.waitForSelector('.pickList [aria-pressed="true"]:focus');
        await page.evaluate(() => window.lumoraBack());
        await page.waitForSelector(selector);
        if (choice === "Quality") await press("ArrowDown");
      }
      await page.evaluate(() => window.lumoraBack());
      await page.waitForSelector('[title="Playback options"]:focus');
      assert.deepEqual(errors, []);
      console.log("TV submenus passed");
      await page.close();
      continue;
    }
    await page.locator(".card .caption").first().tap();
    await page.locator(".details .mediaMore").waitFor();
    assert.equal(await page.locator(".deleteMedia").count(), 0);
    await page.locator(".details .mediaMore").tap();
    await page.locator(".videoMenu .refreshMedia").waitFor();
    await page.locator(".videoMenu .deleteMedia").waitFor();
    await page.keyboard.press("Escape");
    async function shot(key) {
      await page.waitForTimeout(120);
      if (process.env.LUMORA_PREVIEW)
        await page.screenshot({
          path: join(tmpdir(), "lumora-" + key + w + language + ".jpg"),
        });
    }
    await shot("buttons");
    const bounds = await page
      .locator(".details .actions button")
      .evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          return [Math.round(r.top), r.right, r.height];
        }),
      );
    assert.equal(
      new Set(bounds.map((b) => b[0])).size,
      2,
      JSON.stringify(bounds),
    );
    assert(bounds.every((b) => b[1] <= w && b[2] >= 42));
    await page.locator(".details .primary").tap();
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 0,
    );
    await page.locator("video").evaluate((v) => v.pause());
    async function checkTransport(width, height) {
      await page.waitForTimeout(300);
      const positions = await page
        .locator(".videoTransport button")
        .evaluateAll((buttons) =>
          buttons.map((b) => {
            const r = b.getBoundingClientRect();
            const x = r.left + r.width / 2,
              y = r.top + r.height / 2;
            return [x, y, b.contains(document.elementFromPoint(x, y))];
          }),
        );
      const [play, back, forward] = positions;
      assert(
        positions.every(([, y, hit]) => Math.abs(y - height / 2) < 1 && hit),
        JSON.stringify(positions),
      );
      assert(Math.abs(play[0] - width / 2) < 1);
      assert(back[0] < play[0] && forward[0] > play[0]);
      assert(Math.abs(back[0] + forward[0] - width) < 1);
    }
    await checkTransport(w, h);
    await page.setViewportSize({ width: h, height: w });
    await checkTransport(h, w);
    assert.equal(
      await page
        .locator(".controls .videoMute,.controls input[type=range]")
        .count(),
      0,
    );
    await page.keyboard.press("m");
    await page.keyboard.press("ArrowDown");
    assert.deepEqual(
      await page
        .locator("video")
        .evaluate((v) => [v.volume, v.muted, localStorage.volume]),
      [1, false, "0"],
    );
    await page.locator("video").evaluate((v) => (v.currentTime = 2));
    await page.waitForFunction(() => !document.querySelector("video").seeking);
    await shot("centerPlay");
    const v = page.locator("video");
    const start = await v.evaluate((v) => v.currentTime);
    await page.locator(".videoTransport .forward").tap();
    await page.waitForFunction(
      (t) => Math.abs(document.querySelector("video").currentTime - t) < 0.2,
      start + 10,
    );
    await page.locator(".videoTransport .rewind").tap();
    await page.waitForFunction(
      (t) => Math.abs(document.querySelector("video").currentTime - t) < 0.2,
      start,
    );
    await page.locator(".mainPlay").tap();
    await page.waitForFunction(() => !document.querySelector("video").paused);
    await shot("centerPause");
    if (w === 360 && language === "de") {
      await page.locator(".player:not(.show)").waitFor();
      await page.waitForTimeout(300);
      assert(
        await page.evaluate(
          () =>
            document.elementFromPoint(innerWidth / 2, innerHeight / 2) ===
            document.querySelector("video"),
        ),
      );
      await page.touchscreen.tap(h / 2, w / 2);
      await page.locator(".player.show").waitFor();
      assert.equal(await v.evaluate((v) => v.paused), false);
    }
    await page.locator(".mainPlay").tap();
    await page.waitForFunction(() => document.querySelector("video").paused);
    const pausedAt = await v.evaluate((video) => video.currentTime);
    for (const x of [h / 8, h / 2]) {
      await page.touchscreen.tap(h / 8, w / 2);
      await page.locator(".player:not(.show)").waitFor();
      await page.waitForTimeout(300);
      await page.touchscreen.tap(x, w / 2);
      await page.locator(".player.show").waitFor();
      assert.deepEqual(
        await v.evaluate((video) => [video.paused, video.currentTime]),
        [true, pausedAt],
      );
    }
    const tap = (s) => page.locator(s).first().tap();
    const check = async (key) => {
      await shot(key);
      const box = await page
        .locator(".options")
        .evaluate((el) => [
          el.scrollHeight - el.clientHeight,
          el.scrollWidth - el.clientWidth,
        ]);
      assert(
        box.every((n) => n < 2),
        key + " " + w + " " + box,
      );
    };
    await tap(
      '[title="' +
        (language === "de" ? "Wiedergabeoptionen" : "Playback options") +
        '"]',
    );
    await check("playmenu");
    assert.equal(await page.locator(".mainPlay").isVisible(), false);
    await tap(".preference");
    await check("quality");
    assert.equal(await page.locator(".pickList > button").count(), 8);
    await tap(".returnToMenu");
    await tap(".preference:last-child");
    await check("audio");
    await tap(".pageTracks button:last-child");
    assert.equal(await page.locator(".pickList > button").count(), 5);
    await tap(".menuHead button[title]");
    await tap(
      '[title="' + (language === "de" ? "Untertitel" : "Subtitles") + '"]',
    );
    await check("captions");
    assert.equal(await page.locator(".subtitles option").count(), 4);
    assert.deepEqual(errors, []);
    console.log(w, h, language, "passed");
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
