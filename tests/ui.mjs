import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const b = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
try {
  const updates = await b.newPage();
  updates.setDefaultTimeout(4000);
  await updates.addInitScript(() => {
    window.isTauri = true;
    window.calls = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (cmd, args) => {
        window.calls.push(cmd);
        if (cmd === "open_project") {
          (window.projectLinks ??= []).push(args.source);
          if (args.source) throw "No browser";
          return null;
        }
        if (cmd === "check_update") {
          if (localStorage.failure) throw "Unavailable";
          return "9.0.0";
        }
        if (cmd === "download_update") {
          args.progress.onmessage(68);
          await new Promise((resolve) => setTimeout(resolve, 200));
          if (!window.allowUpdate) throw "Verification failed";
        }
        return null;
      },
    };
  });
  await updates.goto(server.resolvedUrls.local[0]);
  await updates.getByText("Later", { exact: true }).click();
  await updates.locator(".sample").click();
  await updates.locator('header [title="Settings"]').click();
  await updates.getByLabel("Check GitHub at startup").uncheck();
  await updates.reload();
  await updates.locator(".sample").click();
  assert.deepEqual(await updates.evaluate(() => window.calls), ["restore"]);
  await updates.locator('header [title="Settings"]').click();
  await updates.getByText("Check now").click();
  await updates.getByRole("button", { name: "Update and restart" }).click();
  await updates.getByText("68%").waitFor();
  await updates
    .locator(".updatePrompt")
    .getByText(/verification failed/)
    .waitFor();
  assert(
    !(await updates.evaluate(() => window.calls.includes("install_update"))),
  );
  await updates.evaluate(() => (window.allowUpdate = true));
  await updates.getByRole("button", { name: "Update and restart" }).click();
  await updates.waitForFunction(() => window.calls.includes("install_update"));
  await updates.getByLabel("Check GitHub at startup").check();
  await updates.evaluate(() => (localStorage.failure = "1"));
  await updates.reload();
  await updates.locator(".sample").waitFor();
  assert(await updates.evaluate(() => window.calls.includes("check_update")));
  assert.equal(await updates.locator(".updatePrompt").count(), 0);
  await updates.locator(".sample").click();
  await updates.locator('header [title="Settings"]').click();
  await updates.getByRole("button", { name: "About Lumora" }).click();
  await updates.getByRole("link", { name: "GitHub" }).click();
  await updates.getByRole("link", { name: "Source code" }).click();
  assert.deepEqual(await updates.evaluate(() => window.projectLinks), [
    false,
    true,
  ]);
  assert.match(
    await updates.getByRole("alert").innerText(),
    /Leine97\/Lumora\/tree\/main/,
  );
  await updates.close();
  console.log(
    "Update dismissal, opt-out, manual check, progress, verification failure, install handoff and unavailable release passed",
  );
  const shufflePage = await b.newPage();
  await shufflePage.clock.install();
  await shufflePage.goto(server.resolvedUrls.local[0]);
  await shufflePage.locator(".sample").click();
  await shufflePage.mouse.move(1, 1);
  await shufflePage.locator(".dots .current").waitFor();
  const titles = [];
  for (let n = 0; n < 15; n++) {
    if (n) await shufflePage.clock.fastForward(7100);
    const title = await shufflePage.locator(".spotlight h1").innerText();
    assert.notEqual(title, titles.at(-1));
    titles.push(title);
    if (titles.length % 5 === 0)
      assert.equal(new Set(titles.slice(-5)).size, 5);
  }
  await shufflePage.close();
  console.log("Three complete Spotlight cycles passed");
  for (const [width, height] of [
    [920, 600],
    [1380, 860],
    [1920, 1080],
  ]) {
    const page = await b.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(server.resolvedUrls.local[0]);
    const click = (selector) => page.locator(selector).first().click();
    const nav = (name) =>
      page.locator("nav").getByText(name, { exact: true }).click();
    const check = async () =>
      assert.deepEqual(
        await page
          .locator(
            "main,header,nav,form,.heading,.actions,.controls,.options,.queueLine",
          )
          .evaluateAll((nodes) =>
            nodes
              .filter((n) => n.scrollWidth > n.clientWidth + 3)
              .map((n) => n.className || n.tagName),
          ),
        [],
      );
    await page.locator(".sample").waitFor();
    assert((await page.locator(".sample").boundingBox()).y < height - 30);
    const strip = page.locator(".filmstrip img");
    assert.equal(await strip.count(), 3);
    await strip.evaluateAll((imgs) =>
      Promise.all(imgs.map((img) => img.decode())),
    );
    assert.equal(
      await page.getByText("Your Jellyfin Player", { exact: true }).count(),
      0,
    );
    assert.equal(
      await page.locator(".intro h1").innerText(),
      "Your library.\nYour way.",
    );
    await click(".sample");
    await page.locator(".spotlight h1").waitFor();
    assert.equal(await page.locator(".spotlight small").count(), 0);
    assert(
      await page.locator(".spotlight").evaluate((el) => {
        const overlay = getComputedStyle(el, "::after");
        return (
          overlay.borderLeftWidth === "0px" &&
          getComputedStyle(el).boxShadow === "none"
        );
      }),
    );
    await check();
    const shelves = page.locator("main .shelf h2");
    await shelves.nth(2).waitFor({ state: "attached" });
    assert.deepEqual(
      (await shelves.allTextContents()).map((s) =>
        s.split("Show all")[0].trim(),
      ),
      ["Continue watching", "Latest series", "Recently added movies"],
    );
    // Hold off-center through the pressed transition, then release on the same card.
    const quick = page.locator(".rail .wide .quick").first();
    await quick.hover();
    const center = () =>
      quick.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
    const [x, y] = await center();
    await page.mouse.move(x - 12, y - 5);
    await page.mouse.down();
    await page.waitForTimeout(250);
    assert.deepEqual(await center(), [x, y], "Play moved while pressed");
    await page.mouse.up();
    await page.locator(".player video").waitFor();
    await click('[title="Back to library"]');
    await page.locator(".player").waitFor({ state: "detached" });
    await click(".hero .primary");
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 2.2,
    );
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector("video").paused);
    await page.keyboard.press("ArrowRight");
    assert(await page.locator("video").evaluate((v) => v.currentTime > 11));
    await click('[title="Playback options"]');
    await page.getByRole("button", { name: "1.5×", exact: true }).click();
    await page.getByRole("button", { name: "Picture", exact: true }).click();
    await page.getByLabel("Gamma", { exact: true }).press("ArrowRight");
    assert.equal(
      await page.locator("feFuncR").getAttribute("exponent"),
      String(100 / 101),
    );
    await page.getByText("Reset picture").click();
    assert.equal(
      await page.locator("video").evaluate((v) => v.playbackRate),
      1.5,
    );
    await page.getByRole("button", { name: "Skipping", exact: true }).click();
    await page.getByRole("group", { name: "Intro" }).getByText("Auto").click();
    await check();
    await page
      .getByRole("group", { name: "Intro" })
      .getByText("Button")
      .click();
    await check();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator(".player").waitFor({ state: "detached" });
    await nav("Series");
    await click(".caption");
    await page.locator(".episode").first().waitFor();
    await check();
    await click(".episode button");
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 0,
    );
    await click('[title="Episodes"]');
    await page.locator(".queueEntry.current").waitFor();
    await page.getByText("Up next", { exact: true }).last().waitFor();
    assert.equal(await page.locator(".queueEntry").count(), 6);
    await check();
    await click('[title="Subtitles"]');
    await click('[title="#ffdf57"]');
    await page.getByText("Subtitle preview").waitFor();
    await page.getByLabel("Subtitle track").selectOption("0");
    await page.getByText("It all started with a photograph.").waitFor();
    await click('[title="Episodes"]');
    await page
      .locator(".queueEntry")
      .nth(1)
      .getByTitle("Episode details")
      .click();
    await page.locator(".queueEntry").nth(1).locator(".queueInfo").waitFor();
    await page
      .locator(".queueEntry")
      .nth(1)
      .getByTitle("Add to favorites")
      .click();
    await page
      .locator(".queueEntry")
      .nth(1)
      .getByTitle("Remove from favorites")
      .waitFor();
    await check();
    await click('[title="Next episode"]');
    await page.getByText("S1 · E2  A different path").first().waitFor();
    await click('[title="Back to library"]');
    await nav("Collections");
    await click(".caption");
    await page.locator(".card").first().waitFor();
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Undertow");
    await page
      .locator(".card")
      .filter({ hasText: "Undertow" })
      .first()
      .waitFor();
    await click(".caption");
    await click('[title="Add to favorites"]');
    await nav("Favorites");
    await page
      .locator(".card")
      .filter({ hasText: "Undertow" })
      .first()
      .waitFor();
    await click('header [title="Settings"]');
    await check();
    await page.getByRole("button", { name: "Exit sample library" }).click();
    await page.locator("form").waitFor();
    assert.deepEqual(errors, []);
    console.log(width, height, "passed");
    await page.close();
  }
} finally {
  await b.close();
  server.httpServer.close();
}
