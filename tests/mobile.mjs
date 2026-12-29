import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
const german = process.env.LUMORA_LANG === "de";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  for (const [width, height] of [
    [780, 360],
    [390, 844],
    [360, 640],
    [320, 568],
    [800, 380],
    [915, 412],
    [800, 1100],
  ]) {
    const page = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width, height },
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    async function check(name) {
      await page.waitForTimeout(170);
      if (process.env.LUMORA_PREVIEW)
        await page.screenshot({
          path: join(
            tmpdir(),
            "lumora-" + (german ? "german" : "") + name + width + ".jpg",
          ),
          quality: 90,
        });
      const clipped = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "body,.about,.about section,.welcome,main,.controls,.player,.dock,.settings section,.actions,.options",
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 2)
          .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
      );
      assert.deepEqual(clipped, [], name + JSON.stringify(clipped));
    }
    const labels = {
      Settings: "Einstellungen",
      "About Lumora": "Über Lumora",
      "Lock screen": "Bildschirm sperren",
      "Playback options": "Wiedergabeoptionen",
      "Close options": "Optionen schließen",
      Subtitles: "Untertitel",
      Episodes: "Folgen",
      "Episode details": "Folgendetails",
      "Back to library": "Zur Bibliothek",
    };
    const tap = (s) =>
      page
        .locator(
          german
            ? s.replace(/"([^"]+)"/g, (match, key) =>
                labels[key] ? JSON.stringify(labels[key]) : match,
              )
            : s,
        )
        .first()
        .tap();
    if (german) await page.addInitScript(() => (localStorage.language = "de"));
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator(".sample").waitFor();
    await check("login");
    if (height >= 640) {
      const r = await page.locator("form .primary").boundingBox();
      assert(r.y + r.height <= height);
    }
    await tap(".sample");
    await page.locator(".rail").first().waitFor();
    await check("home");
    await tap(".dock [aria-expanded]");
    await check("more");
    await tap(".dock [aria-expanded]");
    await tap('header [title="Settings"]');
    await check("settings");
    await tap('.account button:has-text("About Lumora")');
    await check("about");
    assert.deepEqual(
      await page
        .locator(".about-links a")
        .evaluateAll((links) => links.map((link) => link.href)),
      [
        "https://github.com/Leine97/Lumora",
        "https://github.com/Leine97/Lumora/tree/main",
      ],
    );
    for (const doc of await page.locator(".about details").all()) {
      await doc.locator("summary").tap();
      await doc.locator("pre").waitFor();
      await doc.locator("summary").tap();
    }
    await tap(".dock button");
    await tap(".dock button:nth-child(3)");
    await page.locator(".grid .caption").first().waitFor();
    await check("grid");
    await tap(".grid .caption");
    await page.locator(".episode").first().waitFor();
    await check("details");
    await tap(".episode button");
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 0,
    );
    await check("player");
    if (width === 390) {
      await tap('[title="Lock screen"]');
      assert.equal(await page.locator(".videoTransport").isVisible(), false);
      await page.touchscreen.tap(185, 410);
      await tap(".touchLock button");
      await page.keyboard.press("Escape");
      assert(await page.locator(".touchLock").isVisible());
      assert.equal(
        await page.locator("video").evaluate((v) => v.paused),
        false,
      );
      await check("locked");
      const r = await page.locator(".touchLock button").boundingBox();
      await page.mouse.move(r.x + 22, r.y + 20);
      await page.mouse.down();
      await page.waitForTimeout(2110);
      await page.mouse.up();
      await page.locator(".touchLock").waitFor({ state: "detached" });
    }
    await tap('[title="Playback options"]');
    await check("options");
    const panel = await page.locator(".options").boundingBox();
    assert(
      panel.x >= 0 && panel.x + panel.width <= width + 1,
      "Playback panel outside viewport",
    );
    assert.equal(await page.locator(".speeds button").count(), 8);
    for (const choice of await page.locator(".speeds button").all()) {
      const box = await choice.boundingBox();
      assert(box.width >= 54 && box.height >= 40);
    }
    await tap(".menuTabs button:nth-child(2)");
    await check("picture");
    await tap(".menuTabs button:nth-child(3)");
    await check("skipping");
    await tap('.options [title="Close options"]');
    await tap('[title="Subtitles"]');
    await check("subs");
    const preview = await page.locator(".captions.previewing").boundingBox();
    const menu = await page.locator(".options").boundingBox();
    assert(
      preview.width > 130 &&
        (preview.x + preview.width <= menu.x ||
          preview.y + preview.height <= menu.y),
      "Subtitle preview overlaps menu",
    );
    await tap('.options [title="Close options"]');
    await tap('[title="Episodes"]');
    await check("episodes");
    if (width > height) {
      const list = await page.locator(".queueList").boundingBox();
      const third = await page.locator(".queueEntry").nth(2).boundingBox();
      assert(
        third.y + third.height <= list.y + list.height,
        "Show at least three episode rows",
      );
      await tap('[title="Episode details"]');
      await page.locator(".queueInfo").waitFor();
    }
    await tap('.options [title="Close options"]');
    if (width === 360) {
      await page.evaluate(() => (localStorage.auto = "off"));
      await tap('[title="Lock screen"]');
      await page
        .locator("video")
        .evaluate((v) => (v.currentTime = v.duration - 0.15));
      await page.waitForTimeout(500);
      assert(await page.locator(".touchLock").isVisible());
      const button = await page.locator(".touchLock button").boundingBox();
      await page.mouse.move(button.x + 22, button.y + 20);
      await page.mouse.down();
      await page.waitForTimeout(2120);
      await page.mouse.up();
    } else await tap('[title="Back to library"]');
    await page.locator(".player").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(width, height, "passed");
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
