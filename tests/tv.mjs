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
      localStorage.skip = "2"; // Fit multiple seeks into the 15-second sample.
      window.keyboardRequests = 0;
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd) => {
          if (cmd === "tv_keyboard") {
            window.keyboardRequests++;
            if (window.keyboardRequests === 3)
              return { value: "demo", direction: 1 };
            if (window.keyboardRequests === 4) return { value: "neon" };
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
    await press("ArrowDown");
    await page.waitForSelector(".welcome input[name=name]:focus");
    await press("Enter");
    await page.waitForSelector(".welcome input[name=password]:focus");
    await press("ArrowRight");
    await page.waitForSelector(".password button:focus");
    await press("ArrowUp");
    await page.waitForSelector(".welcome input[name=name]:focus");
    await reach("ArrowDown", ".sample");
    assert.equal(await page.evaluate(() => window.keyboardRequests), 3);
    await press("Enter");
    await page.waitForSelector(".rail");
    await page.waitForSelector(".hero .primary:focus");
    await press("ArrowDown");
    const resume = page.locator(".rail.land .imageButton:focus");
    assert.equal(await resume.count(), 1);
    async function checkCaption() {
      assert(
        await page.locator(".card:focus-within").evaluate((card) => {
          const a = card.getBoundingClientRect();
          const b = card.closest("main").getBoundingClientRect();
          return (
            a.top >= b.top - 1 &&
            a.bottom <= b.bottom + 1 &&
            a.left >= b.left &&
            a.right <= b.right
          );
        }),
        "Entire card and caption should be visible",
      );
    }
    await checkCaption();
    // Go to the last row, then hold Up. The header needs a separate press.
    for (const dir of [
      "ArrowDown",
      "ArrowDown",
      "ArrowUp",
      "ArrowUp",
      "ArrowUp",
      "ArrowUp",
    ]) {
      if (dir === "ArrowUp") await page.keyboard.down(dir);
      else await press(dir);
      if (dir === "ArrowUp")
        assert.equal(await page.locator("header :focus").count(), 0);
    }
    await page.keyboard.up("ArrowUp");
    await page.waitForSelector(".spotlight .primary:focus");
    await press("ArrowUp");
    await page.waitForSelector("header input:focus");
    const search = page.locator("header .search");
    assert(
      await search.evaluate((el) => {
        const pill = getComputedStyle(el);
        return (
          pill.boxShadow !== "none" &&
          parseFloat(pill.borderRadius) >= el.offsetHeight / 2 &&
          getComputedStyle(el.querySelector("input")).outlineStyle === "none"
        );
      }),
      "Search focus should follow the pill without a square inner outline",
    );
    await press("Enter");
    await page.waitForSelector(".grid .imageButton");
    await press("ArrowRight");
    await page.waitForSelector(".search button:focus");
    assert(
      await search.evaluate(
        (el) =>
          getComputedStyle(el.querySelector("button")).backgroundColor ===
          getComputedStyle(el).borderColor,
      ),
      "Clear should have its own highlight",
    );
    await press("ArrowLeft");
    await page.waitForSelector("header input:focus");
    await reach("ArrowDown", ".grid .imageButton");
    const resultId = await page.locator(":focus").getAttribute("data-item-id");
    await press("Enter");
    await page.waitForSelector(".details .primary:focus");
    await page.evaluate(() => window.lumoraBack());
    await page.waitForSelector(".grid .imageButton:focus");
    assert.equal(
      await page.locator(":focus").getAttribute("data-item-id"),
      resultId,
    );
    await page.evaluate(() => window.lumoraBack());
    await page.waitForSelector(".spotlight .primary:focus");
    await press("ArrowDown");
    await page.evaluate(() => {
      for (const type of ["keydown", "keydown", "keyup"])
        window.dispatchEvent(new KeyboardEvent(type, { key: "ArrowUp" }));
    });
    await page.waitForSelector(".spotlight .primary:focus");
    await press("ArrowRight");
    await press("ArrowDown");
    await checkCaption();
    await press("ArrowUp");
    await page.waitForSelector(".spotlight .secondary:focus");
    await press("ArrowDown");
    await press("ArrowRight");
    const second = await resume.getAttribute("data-item-id");
    const count = await page.locator(".rail.land .imageButton").count();
    for (let n = 2; n < count; n++) {
      await press("ArrowRight");
      await checkCaption();
    }
    await press("ArrowRight");
    await page.waitForSelector(".shelf h2 button:focus");
    for (let n = count; n > 1; n--) await press("ArrowLeft");
    assert.equal(await resume.getAttribute("data-item-id"), second);
    await press("ArrowDown");
    assert.equal(
      await page.locator(".shelf").nth(1).locator(".imageButton:focus").count(),
      1,
    );
    await checkCaption();
    await press("ArrowUp");
    assert.equal(await resume.getAttribute("data-item-id"), second);
    await press("ArrowLeft");
    await press("ArrowLeft");
    await page.waitForSelector("nav .selected:focus");
    await press("ArrowRight");
    await checkCaption();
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
    const gridId = await page.locator(":focus").getAttribute("data-item-id");
    await press("Enter");
    await page.waitForSelector(".details .primary:focus");
    await page.evaluate(() => window.lumoraBack());
    await page.waitForSelector(".grid .imageButton:focus");
    assert.equal(
      await page.locator(":focus").getAttribute("data-item-id"),
      gridId,
    );
    await press("Enter");
    await page.waitForSelector(".details .primary:focus");
    await press("Enter");
    await page.waitForSelector(".player .timeline input:focus");
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 0,
    );
    await page.waitForSelector(".player:not(.show)", { timeout: 5500 });
    const video = page.locator("video");
    const start = await video.evaluate((v) => v.currentTime);
    await press("ArrowRight");
    await press("ArrowRight");
    const after = await video.evaluate((v) => v.currentTime);
    assert(
      after >= start + 3.9 && after < start + 5,
      "Both presses should seek",
    );
    await press("Enter");
    assert(await video.evaluate((v) => v.paused));
    const pausedAt = await video.evaluate((v) => v.currentTime);
    await press("ArrowLeft");
    await press("ArrowLeft");
    assert(
      Math.abs((await video.evaluate((v) => v.currentTime)) - pausedAt + 4) <
        0.1,
    );
    assert.equal(await page.locator(".timeline input:focus").count(), 1);
    const seek = page.locator(".timeline input");
    const track = await seek.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        outline: style.outlineStyle,
        fill: style.backgroundImage,
        height: style.height,
      };
    });
    assert.equal(track.outline, "none");
    assert.match(track.fill, /linear-gradient/);
    await press("ArrowDown");
    await page.waitForSelector(".controls .mainPlay:focus");
    assert.equal(
      await seek.evaluate((el) => getComputedStyle(el).height),
      track.height,
    );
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
