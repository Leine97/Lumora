import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  for (const width of [1280, 960, 1920]) {
    const page = await browser.newPage({
      userAgent: "Android LumoraAndroid LumoraTV",
      viewport: { width, height: (width * 9) / 16 },
      hasTouch: true,
    });
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    await page.addInitScript(() => {
      window.isTauri = true;
      window.keyboardRequests = 0;
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd) => {
          if (cmd === "tv_keyboard") {
            window.keyboardRequests++;
            if (window.keyboardRequests === 1)
              return { value: "https://example.invalid" };
          }
          return null;
        },
        transformCallback: () => 1,
      };
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForSelector(".welcome input:focus");
    async function press(key) {
      await page.keyboard.press(key);
      await page.waitForTimeout(100);
      if (process.env.TV_DEBUG)
        console.log(
          key,
          await page.evaluate(() =>
            document.activeElement.outerHTML.substring(0, 87),
          ),
        );
    }
    async function reach(key, sel, limit = 9) {
      for (
        let i = 0;
        i < limit && !(await page.locator(sel + ":focus").count());
        i++
      )
        await press(key);
      assert(
        await page.locator(sel + ":focus").count(),
        sel +
          " " +
          (await page.evaluate(() =>
            document.activeElement.outerHTML.slice(0, 120),
          )),
      );
    }
    const field = page.locator(".welcome input[name=server]");
    assert.equal(await field.getAttribute("inputmode"), "none");
    await press("Enter");
    assert.equal(await field.getAttribute("inputmode"), "none");
    assert.equal(await field.inputValue(), "https://example.invalid");
    await page.waitForFunction(() => window.keyboardRequests === 1);
    await press("Enter");
    await page.waitForFunction(() => window.keyboardRequests === 2);
    assert.equal(await field.inputValue(), "https://example.invalid");
    await reach("ArrowDown", ".sample");
    assert.equal(await page.evaluate(() => window.keyboardRequests), 2);
    await press("Enter");
    await page.waitForSelector(".rail");
    await page.waitForSelector(".hero .primary:focus");
    await reach("ArrowDown", ".rail .imageButton");
    await press("ArrowRight");
    const label = await page.locator(":focus").getAttribute("aria-label");
    await press("Enter");
    await page.waitForSelector(".details .primary:focus");
    await page.evaluate(() => window.lumoraBack());
    await page.waitForSelector(".rail .imageButton:focus");
    assert.equal(
      await page.locator(":focus").getAttribute("aria-label"),
      label,
    );
    await reach("ArrowLeft", "nav button");
    await press("ArrowDown");
    await press("Enter");
    await reach("ArrowDown", ".grid .imageButton");
    await press("Enter");
    await page.waitForSelector(".details .primary:focus");
    await press("Enter");
    await page.waitForSelector(".player .mainPlay:focus");
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 0,
    );
    await press("Enter");
    assert(await page.locator("video").evaluate((v) => v.paused));
    await reach("ArrowRight", 'button[title="Subtitles"]');
    await press("Enter");
    await page.waitForSelector(".options :focus");
    await page.evaluate(() => window.lumoraBack());
    await page.waitForSelector(".player .controls :focus");
    await page.evaluate(() => window.lumoraBack());
    await page.waitForSelector(".details .primary:focus");
    await page.locator('header [title="Settings"]').click();
    await page.locator(".settingsAbout").waitFor();
    assert.equal(await page.locator("kbd,.settingsAbout .key").count(), 0);
    assert.deepEqual(errors, []);
    console.log(width, "TV passed");
    await page.close();
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
