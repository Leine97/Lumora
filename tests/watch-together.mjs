import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  const viewers = [await browser.newPage(), await browser.newPage()];
  const room = {
    GroupName: "Watch party",
    GroupId: "g",
    Participants: ["Guest"],
    State: "Idle",
  };
  const episodic = process.argv.includes("--episode");
  const expected = [
    "feature",
    ...(episodic ? Array.from({ length: 48 }, (_, i) => "next" + i) : []),
  ];
  const member = new Set(),
    ready = new Set();
  const broadcast = async (packet) =>
    Promise.all(
      [...member].map((p) =>
        p.evaluate((packet) => window.deliver(packet), packet),
      ),
    );
  const command = (Command, PositionTicks) =>
    broadcast({
      MessageType: "SyncPlayCommand",
      Data: {
        Command,
        GroupId: "g",
        PlaylistItemId: "slot" + attempts,
        PositionTicks,
        When: new Date(Date.now() + 120).toISOString(),
        EmittedAt: new Date().toISOString(),
      },
    });
  const ignored = new Set();
  let opened = false,
    attempts = 0,
    unpauses = 0;
  for (const p of viewers) {
    p.setDefaultTimeout(7500);
    await p.exposeFunction("sync", async (action, body) => {
      if (action === "List") return [room];
      if (action === "New" || action === "Join") {
        if (action === "Join")
          await broadcast({
            MessageType: "SyncPlayGroupUpdate",
            Data: { Type: "UserJoined", GroupId: "g", Data: "Guest" },
          });
        member.add(p);
        return room;
      }
      if (action === "SetIgnoreWait") {
        if (body.IgnoreWait) ignored.add(p);
        else ignored.delete(p);
        return;
      }
      if (action === "Leave") {
        member.delete(p);
        return;
      }
      if (action === "SetNewQueue") {
        assert.deepEqual(body.PlayingQueue, expected);
        assert.equal(body.PlayingItemPosition, 0);
        attempts++;
        opened = false;
        ready.clear();
        room.State = "Waiting";
        if (attempts === 2) assert.equal(body.StartPositionTicks, 1e7);
        await broadcast({
          MessageType: "SyncPlayGroupUpdate",
          Data: {
            Type: "PlayQueue",
            GroupId: "g",
            Data: {
              Reason: "NewPlaylist",
              PlayingItemIndex: 0,
              StartPositionTicks: 1e7,
              LastUpdate: new Date().toISOString(),
              Playlist: body.PlayingQueue.map((ItemId, index) => ({
                ItemId,
                PlaylistItemId: index ? "extra" + index : "slot" + attempts,
              })),
            },
          },
        });
      }
      if (action === "Ready") {
        if (attempts === 1) {
          if (p === viewers[0]) await command("Pause", 1e7);
          return;
        }
        ready.add(p);
        if (ready.size === 2 && !opened) {
          room.State = "Playing";
          opened = true;
          await command("Unpause", 1e7);
        }
      }
      if (action === "Pause") {
        room.State = "Paused";
        await command("Pause", 3e7);
      }
      if (action === "Seek") await command("Seek", body.PositionTicks);
      if (action === "Unpause") {
        unpauses++;
        await command("Unpause", 13e7);
      }
    });
    await p.addInitScript((ids) => {
      window.isTauri = true;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      const movie = {
        Id: "feature",
        Type: ids.length > 1 ? "Episode" : "Movie",
        SeriesId: ids.length > 1 ? "series" : undefined,
        Name: "Sample",
        RunTimeTicks: 15e7,
        ImageTags: { Primary: "img" },
        UserData: {
          PlaybackPositionTicks: 1e7,
          LastPlayedDate: new Date().toISOString(),
        },
      };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd, a) => {
          if (cmd === "restore")
            return {
              device: "example",
              name: "Guest",
              server: "https://example.invalid",
              media: location.origin,
              user: "u",
            };
          if (cmd === "sync_socket") {
            window.deliver = (packet) => a.channel.onmessage(packet);
            return;
          }
          if (cmd === "downloads") return { list: [], folder: "Test" };
          if (cmd !== "api") return null;
          const path = a.path.split("?")[0];
          if (path.startsWith("/SyncPlay/"))
            return window.sync(path.split("/").pop(), a.body);
          if (path === "/GetUtcTime")
            return {
              RequestReceptionTime: new Date().toISOString(),
              ResponseTransmissionTime: new Date().toISOString(),
            };
          if (path === "/Users/Me")
            return { Policy: { SyncPlayAccess: "CreateAndJoinGroups" } };
          if (path === "/UserItems/Resume") return [movie];
          if (path.endsWith("PlaybackInfo"))
            return {
              MediaSources: [
                { Id: "feature", SupportsDirectPlay: true, MediaStreams: [] },
              ],
            };
          if (path === "/Shows/series/Episodes")
            return { Items: ["older", ...ids].map((Id) => ({ ...movie, Id })) };
          if (path === "/Items/feature") return movie;
          return [];
        },
      };
    }, expected);
    await p.route("**/Videos/*/stream?*", (r) =>
      r.fulfill({ status: 302, headers: { location: "/art/preview0.mp4" } }),
    );
    await p.goto(server.resolvedUrls.local[0]);
    assert.equal(await p.locator("nav").getByText("Watch together").count(), 0);
    await p
      .locator("header")
      .getByRole("button", { name: "Watch together", exact: true })
      .click();
  }
  const [a, b] = viewers;
  await a.locator(".together input").fill(room.GroupName);
  await a.locator(".together .primary").click();
  await a.locator(".together .secondary").waitFor();
  await b.locator(".groupRow").click();
  await Promise.all(
    viewers.map((p) => p.locator(".together .secondary").waitFor()),
  );
  await a.getByText("Guest ×2").waitFor();
  await a.locator("nav button:has-text('Home')").first().click();
  await a
    .locator(".imageButton")
    .first()
    .click({ position: { x: 12, y: 18 } });
  await a.locator(".details .primary").first().click();
  const both = (fn) => Promise.all(viewers.map((p) => p.waitForFunction(fn)));
  await a.locator(".syncWait").waitFor();
  await a.keyboard.press("Space");
  await a.getByText("Retry together").waitFor();
  assert.equal(unpauses, 0);
  await a.getByText("Retry together").click();
  await both(() => document.querySelector("video")?.currentTime > 1.3);
  await a.keyboard.press("Space");
  await both(() => {
    const v = document.querySelector("video");
    return v.paused && Math.abs(v.currentTime - 3) < 0.1;
  });
  await b.keyboard.press("ArrowRight");
  await both(
    () => Math.abs(document.querySelector("video").currentTime - 13) < 0.1,
  );
  await b.keyboard.press("Space");
  await both(() => document.querySelector("video").currentTime > 13.15);
  const times = await Promise.all(
    viewers.map((p) => p.locator("video").evaluate((v) => v.currentTime)),
  );
  assert.ok(Math.abs(times[0] - times[1]) < 0.5);
  await a.keyboard.press("Escape");
  await a.locator(".player").waitFor({ state: "detached" });
  assert.equal(member.size, 2);
  assert.ok(ignored.has(a));
  assert.equal(await b.locator(".player").count(), 1);
  await a.locator(".details .primary").first().click();
  await both(() => {
    const v = document.querySelector("video");
    return v && !v.paused && v.currentTime > 1.2 && v.currentTime < 5;
  });
  assert.equal(ignored.size, 0);
  await a.locator(".top button").first().click();
  await a.locator(".player").waitFor({ state: "detached" });
  assert.equal(member.size, 2);
  await a.locator(".activeRoom").click();
  await a.locator(".together .secondary").click();
  await a.locator(".together .primary").waitFor();
  assert.equal(member.size, 1);
  console.log("Passed queue, sync, Back, replay and explicit leave", times);
} finally {
  await browser.close();
  await server.close();
}
