import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const userAgent of [
    "Windows",
    "Android LumoraAndroid",
    "Android LumoraAndroid LumoraTV",
  ]) {
    const phone = userAgent.endsWith("Android");
    const page = await browser.newPage({
      userAgent,
      viewport: phone
        ? { width: 390, height: 844 }
        : { width: 1280, height: 720 },
    });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        invoke: async () => null,
        transformCallback: () => 1,
      };
    });
    await page.goto(server.resolvedUrls.local[0]);
    const enter = async () => {
      await page.locator(".sample").click();
      await page.locator(".rail.land").first().waitFor();
    };
    const settings = page.locator('header [title="Settings"]');
    const toggle = page.getByLabel("Show spotlight", { exact: true });
    await enter();
    await page.locator(".spotlight").waitFor();
    await settings.click();
    await toggle.uncheck();
    assert.equal(await page.locator(".spotSettings input").count(), 1);
    await page.reload();
    await enter();
    assert.equal(await page.locator(".spotlight").count(), 0);
    if (userAgent.endsWith("TV"))
      await page.waitForSelector(".rail.land .imageButton:focus");
    await settings.click();
    assert.equal(await toggle.isChecked(), false);
    await toggle.check();
    await page.reload();
    await enter();
    await page.locator(".spotlight").waitFor();
    await page.close();
    console.log(userAgent, "Spotlight passed");
  }
} finally {
  await browser.close();
  await server.close();
}
