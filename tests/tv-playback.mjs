import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dir = mkdtempSync(join(tmpdir(), "lumora-stall-"));
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--mute-audio"],
});
try {
  execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      "public/art/preview0.mp4",
      "-c",
      "copy",
      "-f",
      "hls",
      "-hls_playlist_type",
      "vod",
      join(dir, "main.m3u8"),
    ],
    { windowsHide: true },
  );
  await Promise.all(
    ["-2", "0", "paused", "exit", "both-stalled"].map(async (scenario) => {
      const page = await browser.newPage({
        userAgent: "Android LumoraAndroid LumoraTV",
        viewport: { width: 1280, height: 720 },
      });
      page.setDefaultTimeout(5000);
      await page.addInitScript((scenario) => {
        localStorage.quality = scenario === "0" ? "0" : "-2";
        const item = {
          Id: "movie",
          Type: "Movie",
          Name: "Local sample",
          RunTimeTicks: 150000000,
          UserData: {
            PlaybackPositionTicks: 40000000,
            LastPlayedDate: new Date().toISOString(),
          },
        };
        window.requests = [];
        window.isTauri = true;
        window.__TAURI_INTERNALS__ = {
          transformCallback: () => 1,
          invoke: async (cmd, args) => {
            if (cmd === "restore")
              return {
                name: "Test",
                server: "https://example.invalid",
                media: location.origin,
                user: "u",
                device: "fake",
              };
            if (cmd === "downloads") return { list: [], folder: "Test" };
            if (cmd !== "api") return null;
            switch (args.path.split("?")[0]) {
              case "/Users/Me":
                return { Policy: {} };
              case "/UserItems/Resume":
                return [item];
              case "/Items/movie":
                return item;
              case "/Items/movie/PlaybackInfo": {
                window.requests.push(args.body);
                return {
                  MediaSources: [
                    {
                      Id: "movie",
                      SupportsDirectPlay: args.body.EnableDirectPlay,
                      TranscodingUrl: "/Videos/movie/main.m3u8",
                      MediaStreams: [],
                    },
                  ],
                };
              }
              default:
                return [];
            }
          },
        };
      }, scenario);
      let release;
      const stall = new Promise((resolve) => {
        release = resolve;
      });
      await page.route("**/Videos/movie/stream?*", async (route) => {
        if (scenario === "paused")
          return route.fulfill({
            status: 302,
            headers: { location: "/art/preview0.mp4" },
          });
        await stall;
        await route.abort().catch(() => {});
      });
      await page.route(/\/Videos\/movie\/main(\d+\.ts|\.m3u8)$/, (route) =>
        route.fulfill({
          path: join(
            dir,
            new URL(route.request().url()).pathname.split("/").pop(),
          ),
        }),
      );
      if (scenario === "both-stalled")
        await page.route("**/Videos/movie/main.m3u8", async (route) => {
          await stall;
          await route.abort().catch(() => {});
        });
      await page.goto(server.resolvedUrls.local[0]);
      await page.locator(".imageButton").first().click();
      const direct = page.waitForRequest(/\/Videos\/movie\/stream\?/);
      await page.locator(".details .primary").click();
      await direct;
      if (scenario === "exit" || scenario === "paused") {
        if (scenario === "exit") await page.evaluate(() => window.lumoraBack());
        else {
          await page.waitForFunction(
            () => document.querySelector("video")?.currentTime > 4,
          );
          await page.locator("video").evaluate((v) => v.pause());
        }
        await page.waitForTimeout(11000);
        assert.equal(await page.evaluate(() => localStorage.quality), "-2");
        assert.equal(await page.evaluate(() => window.requests.length), 1);
      } else {
        await page.waitForFunction(() => window.requests.length > 1, null, {
          timeout: 14500,
        });
        const requests = await page.evaluate(() => window.requests);
        assert(requests[0].EnableDirectPlay);
        assert.equal(requests[0].EnableTranscoding, scenario === "0");
        assert.equal(requests[1].EnableDirectPlay, false);
        assert.equal(requests[1].AllowVideoStreamCopy, false);
        assert.equal(requests[1].EnableTranscoding, true);
        assert.equal(await page.evaluate(() => localStorage.quality), "0");
        if (scenario === "both-stalled")
          await page
            .locator(".player .failure .primary")
            .waitFor({ timeout: 34000 });
        else
          await page.waitForFunction(() => {
            const v = document.querySelector("video");
            return v?.currentTime > 4.1 && !v.paused;
          });
        assert.equal(await page.evaluate(() => window.requests.length), 2);
      }
      release();
      console.log("TV playback passed", scenario);
      await page.close();
    }),
  );
} finally {
  await browser.close();
  server.httpServer.close();
  rmSync(dir, { recursive: true, force: true });
}
