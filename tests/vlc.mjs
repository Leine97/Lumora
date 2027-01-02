import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--mute-audio"],
});
try {
  for (const action of [
    "windows-output",
    "end",
    "exit",
    "error",
    "paused-audio",
    "phone-focus",
    "software",
  ]) {
    const page = await browser.newPage({
      userAgent:
        action === "windows-output"
          ? "Windows"
          : action === "phone-focus"
            ? "Android LumoraAndroid"
            : "Android LumoraAndroid LumoraTV",
      viewport: { width: 1280, height: 720 },
    });
    page.setDefaultTimeout(6500);
    page.on("pageerror", console.error);
    await page.addInitScript(() => {
      const episodes = ["first", "second"].map((Id, index) => ({
        Id,
        Name: Id,
        SeriesName: "Test",
        Type: "Episode",
        SeriesId: "s",
        ParentIndexNumber: 1,
        IndexNumber: index + 1,
        RunTimeTicks: 150000000,
        UserData: {
          PlaybackPositionTicks: index ? 0 : 40000000,
          LastPlayedDate: new Date().toISOString(),
        },
      }));
      window.log = [];
      window.statusVlc = { state: 3, time: 4, duration: 15, video: true };
      window.isTauri = true;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd, args) => {
          if (cmd === "video_screen") {
            window.awake = args.awake;
            return null;
          }
          if (cmd === "restore")
            return {
              name: "Test",
              server: "https://example.invalid",
              media: location.origin,
              user: "u",
              device: "fake",
              vlc: true,
            };
          if (cmd === "downloads") return { list: [], folder: "Test" };
          if (cmd === "vlc_video") {
            const p = args.payload;
            if (p.action === "focus") return { focused: document.hasFocus() };
            if (p.action !== "status") window.log.push(p);
            if (p.action === "open")
              window.statusVlc = {
                state: window.failHardware && !p.software ? 7 : 3,
                time: p.seconds,
                duration: 15,
                video: true,
              };
            if (p.action === "seek") window.statusVlc.time = p.seconds;
            return { ...window.statusVlc };
          }
          if (cmd !== "api") return null;
          const path = args.path.split("?")[0];
          if (path === "/Users/Me") return { Policy: {} };
          if (path === "/UserItems/Resume") return [episodes[0]];
          if (path === "/Shows/s/Episodes") return episodes;
          if (path.startsWith("/Sessions/"))
            window.log.push({ path, ...args.body });
          if (path.endsWith("/PlaybackInfo")) {
            window.log.push({ path, ...args.body });
            return {
              PlaySessionId: "session",
              MediaSources: [
                {
                  Id: path.split("/")[2],
                  SupportsDirectPlay: args.body.EnableDirectPlay,
                  DefaultAudioStreamIndex: 1,
                  MediaStreams: [
                    {
                      Type: "Audio",
                      Index: 1,
                      DisplayTitle: "English",
                      IsDefault: true,
                    },
                    { Type: "Audio", Index: 4, DisplayTitle: "Deutsch" },
                    ...(path.includes("/first/")
                      ? [{ Type: "Subtitle", Index: 2, Language: "eng" }]
                      : [
                          { Type: "Subtitle", Index: 2, Language: "deu" },
                          { Type: "Subtitle", Index: 6, Language: "en", IsForced: true },
                          { Type: "Subtitle", Index: 7, Language: "en" },
                        ]),
                  ],
                },
              ],
            };
          }
          if (path.startsWith("/Items/"))
            return episodes.find((e) => e.Id === path.split("/")[2]) || [];
          return [];
        },
      };
    });
    if (action === "windows-output") {
      await page.addInitScript(() => {
        localStorage.mediaOutput = JSON.stringify({
          id: "test",
          label: "USB Headset",
        });
        navigator.mediaDevices.enumerateDevices = async () => [
          { kind: "audiooutput", deviceId: "test", label: "USB Headset" },
        ];
      });
    }
    await page.goto(server.resolvedUrls.local[0]);
    if (action === "software")
      await page.evaluate(() => (window.failHardware = true));
    await page
      .locator(".imageButton")
      .first()
      .click({ position: { x: 16, y: 65 } });
    if (action === "phone-focus")
      await page.evaluate(() => {
        document.hasFocus = () => false;
      });
    await page.locator(".details .primary").click();
    if (action === "windows-output") {
      await page.waitForFunction(() =>
        window.log.some((x) => x.action === "open"),
      );
      assert.equal(
        await page.evaluate(
          () => window.log.find((x) => x.action === "open").output,
        ),
        "USB Headset",
      );
      await page.evaluate(() => {
        navigator.mediaDevices.enumerateDevices = async () => [
          { kind: "audiooutput", deviceId: "other", label: "Speakers" },
        ];
        navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
      });
      await page.waitForFunction(() =>
        window.log.some((x) => x.action === "output" && x.output === ""),
      );
      await page.waitForFunction(() => window.awake === true);
      await page.keyboard.press("Space");
      await page.waitForFunction(() => window.awake === false);
      await page.keyboard.press("Space");
      await page.waitForFunction(() => window.awake === true);
      await page.keyboard.press("Escape");
      await page.locator(".player").waitFor({ state: "detached" });
      await page.waitForFunction(() => window.awake === false);
      console.log(
        "LibVLC Windows output, unplug and display wake on play, pause, resume and exit passed",
      );
      await page.close();
      continue;
    }
    if (action === "phone-focus") {
      await page.locator(".player").waitFor();
      await page.waitForTimeout(1700);
      assert.equal(
        await page.evaluate(() => window.log.some((x) => x.action === "open")),
        false,
      );
      await page.evaluate(() => {
        document.hasFocus = () => true;
        window.dispatchEvent(new Event("focus"));
      });
      await page.waitForFunction(() =>
        window.log.some((x) => x.path === "/Sessions/Playing"),
      );
      assert.equal(
        await page.evaluate(
          () => window.log.filter((x) => x.action === "open").length,
        ),
        1,
      );
      await page
        .locator('[title="Playback options"]')
        .evaluate((el) => el.click());
      await page.locator(".menuTabs").waitFor();
      await page.evaluate(() => window.lumoraBack());
      await page.locator(".menuTabs").waitFor({ state: "detached" });
      assert.equal(await page.locator(".player.immersive").count(), 1);
      await page.evaluate(() => window.lumoraBack());
      await page.locator(".player").waitFor({ state: "detached" });
      await page.locator(".details").waitFor();
      assert.equal(
        await page.evaluate(
          () =>
            window.log.filter((x) => x.path === "/Sessions/Playing/Stopped")
              .length,
        ),
        1,
      );
      console.log("LibVLC first fullscreen focus and Android Back passed");
      await page.close();
      continue;
    }
    await page.waitForFunction(() =>
      window.log.some((x) => x.path === "/Sessions/Playing"),
    );
    if (action === "software") {
      const log = await page.evaluate(() => window.log);
      assert.deepEqual(
        log
          .filter((x) => x.action === "open")
          .map((x) => [x.software, x.seconds]),
        [
          [false, 4],
          [true, 4],
        ],
      );
      assert.equal(log.filter((x) => x.path === "/Sessions/Playing").length, 1);
      assert(
        !log.some(
          (x) =>
            x.path === "/Sessions/Playing/Stopped" ||
            x.EnableDirectPlay === false,
        ),
      );
      console.log("LibVLC software fallback passed");
      await page.close();
      continue;
    }
    await page.evaluate(() => (window.statusVlc.time = 8));
    await page.waitForFunction(() =>
      window.log.some(
        (x) =>
          x.path === "/Sessions/Playing/Progress" &&
          x.PositionTicks === 80000000,
      ),
    );
    if (action === "paused-audio") {
      const click = (selector) =>
        page
          .locator(selector)
          .first()
          .evaluate((el) => el.click());
      await click(".mainPlay");
      await click('[title="Playback options"]');
      await click('[data-choice="Audio"]');
      await click(".pickList button:nth-child(2)");
      await page.waitForFunction(() =>
        window.log.some((x) => x.action === "seek" && x.seconds === 8),
      );
      const log = await page.evaluate(() => window.log);
      const opens = log.filter((x) => x.action === "open");
      assert.deepEqual(
        opens.map((x) => [x.seconds, x.paused, x.track]),
        [
          [4, false, 0],
          [8, true, 1],
        ],
      );
      assert.equal(opens[1].volume, 0);
      assert.equal(log.filter((x) => x.action === "pause").length, 2);
      assert.deepEqual(
        log
          .filter((x) => x.path === "/Sessions/Playing/Stopped")
          .map((x) => x.PositionTicks),
        [80000000],
      );
      await click(".mainPlay");
      await page.waitForFunction(() =>
        window.log.some(
          (x) =>
            x.path === "/Sessions/Playing" &&
            x.AudioStreamIndex === 4 &&
            x.PositionTicks === 80000000,
        ),
      );
      if (!(await page.locator(".menuTabs").count()))
        await click('[title="Playback options"]');
      await click('.menuTabs button:has-text("Sound")');
      await page.locator(".syncRow input").press("ArrowLeft");
      await page.waitForFunction(
        () =>
          window.log.some(
            (x) => x.action === "settings" && x.audioDelay === -25,
          ),
        null,
        { timeout: 3000 },
      );
      for (const [index, night] of [
        [0, false],
        [1, true],
      ]) {
        await page.locator(".options [role=switch]").nth(index).click();
        await page.waitForFunction(
          (night) =>
            window.log.some(
              (x) =>
                x.action === "open" && x.dialogue === true && x.night === night,
            ),
          night,
          { timeout: 3000 },
        );
      }
      console.log("LibVLC paused audio switch and sound filters passed");
      await page.close();
      continue;
    }
    if (action === "end") {
      await page.route("**/*.vtt*", (route) =>
        route.fulfill({ contentType: "text/vtt", body: "WEBVTT\n\n" }),
      );
      const cc = page.locator('.player [title="Subtitles"]');
      await cc.evaluate((el) => el.click());
      await page.locator('select[aria-label="Subtitle track"]').selectOption("2");
      await cc.evaluate((el) => el.click());
      await page.evaluate(() => (window.statusVlc.time = 12));
      const positions = await page.locator(".nextCard .primary").evaluate((el) => {
        const player = el.closest(".player");
        const initial = player.className;
        const result = [false, true].map((visible) => {
          player.classList.toggle("show", visible);
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height];
        });
        player.className = initial;
        return result;
      });
      assert.deepEqual(positions[0], positions[1]);
    }
    if (action === "exit") {
      await page.locator(".mainPlay").evaluate((el) => el.click());
      await page.waitForFunction(() =>
        window.log.some(
          (x) =>
            x.path === "/Sessions/Playing/Progress" &&
            x.IsPaused &&
            x.PositionTicks === 80000000,
        ),
      );
      await page.evaluate(() => window.lumoraBack());
    } else
      await page.evaluate(
        (action) =>
          Object.assign(
            window.statusVlc,
            action === "end" ? { state: 6, time: 15 } : { state: 7 },
          ),
        action,
      );
    await page.waitForFunction(() =>
      window.log.some((x) => x.path === "/Sessions/Playing/Stopped"),
    );
    if (action === "end")
      await page.waitForFunction(() =>
        window.log.some(
          (x) => x.ItemId === "second" && x.path === "/Sessions/Playing",
        ),
      );
    const log = await page.evaluate(() => window.log);
    const opened = log.filter((x) => x.action === "open");
    if (action === "end") {
      const start = log.find((x) => x.ItemId === "second" && x.path === "/Sessions/Playing");
      assert.equal(start.SubtitleStreamIndex, 7);
      await page.locator('track[src*="/Subtitles/7/"]').waitFor({ state: "attached" });
    }
    assert.deepEqual(
      opened.map((x) => x.seconds),
      action === "end" ? [4, 0] : [4],
    );
    const stopped = log.filter((x) => x.path === "/Sessions/Playing/Stopped");
    assert.deepEqual(
      stopped.map((x) => [x.ItemId, x.PositionTicks]),
      [["first", action === "end" ? 150000000 : 80000000]],
    );
    if (action === "error")
      assert(log.some((x) => x.EnableDirectPlay === false));
    await page.close();
    console.log("LibVLC progress and transition", action, "passed");
  }
} finally {
  await browser.close();
  await server.close();
}
