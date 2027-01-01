import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { join } from "node:path";
const srv = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
const p = await browser.newPage({ viewport: { width: 1380, height: 840 } });
const errors = [];
p.setDefaultTimeout(4500);
p.on("pageerror", (e) => errors.push(e.message));
const shot = async (n) => {
  if (process.env.LUMORA_PREVIEW)
    await p.screenshot({
      path: join(process.env.LUMORA_PREVIEW, n + ".jpg"),
      quality: 90,
    });
};
try {
  await p.addInitScript(() => {
    window.isTauri = true;
    window.decks = [];
    window.Audio = class extends Audio {
      constructor() {
        super();
        window.decks.push(this);
      }
    };

    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    const artists = [
      "Nova Vale",
      "Sol Arden",
      "North Shore",
      "Drift Club",
      "Iris Lane",
      "Echo Hill",
    ].map((Name, n) => ({ Name, Id: "a" + n, Type: "MusicArtist" }));
    const albums = [
      "Travellers",
      "Nocturne",
      "Winter Sky",
      "Horizons",
      "First Light",
      "Another Life",
      "Carousel",
      "Mercury",
    ].map((Name, n) => ({
      Name,
      Id: "r" + n,
      Type: "MusicAlbum",
      AlbumArtists: [artists[n % 6]],
      ProductionYear: 2026 - n,
    }));
    const tracks = Array.from({ length: 317 }, (_, n) => ({
      Name:
        [
          "Lighthouse",
          "Nightfall",
          "Into the blue",
          "Stay a while",
          "Iris",
          "Daybreak",
        ][n] || "Track " + (n + 1),
      Id: "s" + n,
      Type: "Audio",
      Artists: ["Nova Vale", "Sol Arden"],
      ArtistItems: artists.slice(0, 2),
      AlbumId: albums[n % 8].Id,
      Album: albums[n % 8].Name,
      RunTimeTicks: 120000000,
      Container: "flac",
      Genres: location.search === "?large" ? ["x".repeat(20000)] : [],
      UserData: { IsFavorite: n % 3 === 0 },
    }));
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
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
        if (cmd === "downloads")
          return {
            list: [{ item: tracks[0], available: true, size: 12 }],
            folder: "Test",
          };
        if (cmd !== "api") return null;
        const [path, q] = args.path.split("?"),
          params = new URLSearchParams(q);
        if (path === "/Users/Me")
          return { Policy: { IsAdministrator: location.search === "?admin" } };
        if (path === "/UserItems/Resume" || path === "/Items/movie") {
          const movie = {
            Id: "movie",
            Name: "Test movie",
            Type: "Movie",
            UserData: {
              PlaybackPositionTicks: 1e7,
              LastPlayedDate: new Date().toISOString(),
            },
            RunTimeTicks: 60e7,
          };
          return path === "/Items/movie" ? movie : [movie];
        }
        if (path === "/Items/show")
          return { Id: "show", Name: "Test series", Type: "Series" };
        if (path.startsWith("/AdminMedia/")) {
          window.confirmed = args.body;
          (window.deleted ??= []).push([args.method, path]);
          return null;
        }
        if (path === "/UserViews")
          return [
            {
              Name: "Music",
              Id: "lib",
              Type: "CollectionFolder",
              CollectionType: "music",
            },
          ];
        if (path.endsWith("/Lyrics"))
          return {
            Lyrics: [
              { Start: 0, Text: "First line" },
              { Start: 2e7, Text: "Second line" },
              { Start: 7e7, Text: "Third line" },
            ],
          };
        if (path === "/Playlists" && args.method === "POST") {
          window.created = args.body;
          return { Id: "new" };
        }
        const startIndex = Number(params.get("startIndex"));
        const limit = Number(params.get("limit"));
        if (
          limit >= 48 &&
          params.get("parentId") === "lib" &&
          !params.has("artistIds") &&
          !params.has("albumArtistIds")
        ) {
          const type =
            path === "/Artists" ? "artist" : params.get("includeItemTypes");
          if (["artist", "MusicAlbum", "Audio"].includes(type)) {
            (window.calls ??= []).push([type, startIndex, limit]);
            if (startIndex && window.block === type)
              await new Promise((resolve) => {
                window.releasePage = resolve;
              });
            if (type !== "Audio") {
              const base = type === "artist" ? artists : albums;
              const all = Array.from({ length: 317 }, (_, n) =>
                n < base.length
                  ? base[n]
                  : { ...base[0], Id: "extra" + n, Name: "Extra " + n },
              );
              return {
                TotalRecordCount: all.length,
                Items: all.slice(startIndex, startIndex + limit),
              };
            }
          }
        }
        if (path === "/Artists") return artists;
        if (path.startsWith("/Items/"))
          return (
            artists.find((a) => a.Id === path.slice(7)) ||
            albums.find((a) => a.Id === path.slice(7)) ||
            []
          );
        if (path === "/Items") {
          const t = params.get("includeItemTypes");
          if (t === "Series")
            return [
              {
                Id: "show",
                Name: "Test series",
                Type: "Series",
                ImageTags: { Primary: "img" },
              },
            ];
          if (t === "MusicAlbum") return albums;
          if (t === "Audio") {
            const start = +params.get("startIndex");
            return {
              TotalRecordCount: tracks.length,
              Items: tracks.slice(start, start + (+params.get("limit") || 10)),
            };
          }
        }
        return [];
      },
    };
  });
  await p.route("**/Items/*/Images/**", (r) =>
    r.fulfill({
      path:
        "public/art/" +
        (+r.request().url().split("/Items/")[1].split("/")[0].slice(1) % 10 ||
          0) +
        ".jpg",
    }),
  );
  const wave = Buffer.alloc(44 + 8000 * 12 * 2);
  wave.write("RIFF");
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(wave.length - 44, 40);
  await p.route(/\/(Audio\/[^/]+\/stream|offline\/s0\/video)/, (r) =>
    r.fulfill({
      status: 206,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range": "bytes 0-" + (wave.length - 1) + "/" + wave.length,
      },
      contentType: "audio/wav",
      body: wave,
    }),
  );
  const click = (s) => p.locator(s).first().click();
  await p.goto(srv.resolvedUrls.local[0]);
  await p.locator("nav button").getByText("Music", { exact: true }).click();
  await p.locator(".musicTile img").first().waitFor();
  await shot("music-home");
  const nav = (title) =>
    p.locator("nav button").getByText(title, { exact: true }).click();
  for (const [tab, type] of [
    ["Albums", "MusicAlbum"],
    ["Artists", "artist"],
  ]) {
    await p.evaluate((type) => {
      window.block = type;
      window.releasePage = null;
    }, type);
    await nav(tab);
    await p
      .locator(".albumGrid .musicTile")
      .nth(47)
      .waitFor({ state: "attached" });
    assert.equal(await p.locator(".albumGrid .musicTile").count(), 48);
    await p.locator(".trackFilter input").fill("Extra 316");
    await p.waitForFunction(() => !!window.releasePage);
    await p.evaluate(() => {
      window.block = null;
      window.releasePage();
    });
    await p.locator(".albumGrid").getByText("Extra 316").waitFor();
  }
  await p.evaluate(() => {
    window.block = "Audio";
    window.releasePage = null;
  });
  await nav("Songs");
  await p.waitForFunction(() => !!window.releasePage);
  await p.locator(".songRow").nth(47).waitFor({ state: "attached" });
  await click(".trackTitle");
  await p.locator('[title="Pause music"]').waitFor();
  await nav("Mixes");
  await p.locator(".mixMaker").waitFor();
  await p.locator(".songRow").nth(47).waitFor({ state: "attached" });
  await shot("music-mixes");
  await p.evaluate(() => {
    window.block = null;
    window.releasePage();
  });
  await p.locator(".songRow").nth(316).waitFor({ state: "attached" });
  await click('[title="Play queue"]');
  await p.locator(".musicQueue>div").nth(316).waitFor({ state: "attached" });
  await click('[title="Close queue"]');
  await click('[title="Stop music and clear queue"]');
  await nav("Albums");
  await p
    .locator(".albumGrid .musicTile")
    .nth(316)
    .waitFor({ state: "attached" });
  assert.deepEqual(
    await p.evaluate(() =>
      window.calls.filter((x) => x[1] === 0).map((x) => x[0]),
    ),
    ["MusicAlbum", "artist", "Audio"],
  );
  console.log(
    "Blocked-page tests passed for albums, artists, songs, mixes, cached back navigation and live queue expansion",
  );
  await click(".musicTile .tileMain");
  await click(".albumHead .artistLinks button");
  await p.locator(".songRow").nth(316).waitFor({ state: "attached" });
  await click(".songRow .artistLinks button:nth-child(1)");
  await p
    .locator(".songRow")
    .first()
    .locator(".artistLinks button")
    .nth(1)
    .click();
  await p.locator(".albumHead h1").getByText("Sol Arden").waitFor();
  await p.locator(".songRow").nth(316).waitFor({ state: "attached" });
  await click(".trackTitle");
  await p.locator('[title="Pause music"]').waitFor();
  assert(
    await p.evaluate(() =>
      window.decks.some(
        (a) => a.src.endsWith("/offline/s0/video") && !a.paused,
      ),
    ),
  );
  for (const width of [920, 1101, 1380]) {
    await p.setViewportSize({ width, height: 840 });
    const layout = await p.locator(".musicBar").evaluate((bar) => {
      const box = (s) => bar.querySelector(s).getBoundingClientRect();
      return {
        buttons: Array.from(bar.querySelectorAll(".desktopTrack button"))
          .filter((b) => b.getBoundingClientRect().width > 0)
          .map((b) => b.title),
        spacing:
          box(".barTrackActions").right <= box(".transport").left &&
          box(".transport").right <= box(".musicTools").left &&
          box(".songText").width > 80,
        centered:
          Math.abs(
            box(".musicToggle").left +
              box(".musicToggle").width / 2 -
              innerWidth / 2,
          ) < 2,
      };
    });
    assert.deepEqual(layout, {
      buttons: [
        "Start radio",
        "Add to playlist",
        "Downloaded",
        "Music settings",
      ],
      spacing: true,
      centered: true,
    });
  }
  if (process.env.LUMORA_PREVIEW)
    await p
      .locator(".musicBar")
      .screenshot({ path: join(process.env.LUMORA_PREVIEW, "music-bar.png") });
  await shot("music");
  await click('.musicBar [title="Add to playlist"]');
  await p.locator(".playlistDialog").waitFor();
  await p.keyboard.press("Escape");
  await click('.musicBar [title="Music settings"]');
  await p.locator(".musicPreferences").waitFor();
  for (const [width, height] of [
    [1380, 890],
    [920, 600],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(100);
    assert(
      await p.locator(".musicPreferences").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          Math.abs(r.x + r.width / 2 - innerWidth / 2) < 2 &&
          Math.abs(r.y + r.height / 2 - innerHeight / 2) < 2 &&
          el.scrollHeight <= el.clientHeight + 1 &&
          el.scrollWidth <= el.clientWidth + 1
        );
      }),
    );
    if (process.env.LUMORA_PREVIEW)
      await p.locator(".musicPreferences").screenshot({
        path: join(process.env.LUMORA_PREVIEW, "settings" + width + ".png"),
      });
  }
  await p.setViewportSize({ width: 1380, height: 840 });
  await p.keyboard.press("Escape");
  await click(".art-toggle");
  await p.locator(".musicLyrics button").nth(1).click();
  await shot("music-art");
  await click(".nowCover .artistLinks button");
  await p.locator(".albumHead h1").getByText("Nova Vale").waitFor();
  await click('[title="Play queue"]');
  await click('.musicQueue [title="Move down"]');
  await click('.musicQueue [title="Remove from queue"]');
  assert.equal(await p.locator(".musicQueue>div").count(), 316);
  await click(".musicQueue [title='Music settings']");
  await p.locator(".musicPreferences select").last().selectOption("Rock");
  await p.locator(".musicPreferences input[type=range]").first().press("End");
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 390, height: 844 });
  await shot("music-mobile");
  assert(
    await p
      .locator(".musicHub")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await p.waitForFunction(
    () =>
      window.decks.filter((a) => !a.paused && a.volume > 0 && a.volume < 0.8)
        .length === 2,
    null,
    { timeout: 13000 },
  );
  await p.waitForFunction(
    () => document.querySelector(".musicBar b").textContent !== "Lighthouse",
    null,
    { timeout: 10000 },
  );
  assert(
    await p.evaluate(() =>
      window.decks.some((a) => !a.paused && a.currentTime > 2),
    ),
  );
  await click('[title="Pause music"]');
  await p.waitForTimeout(300);
  const saved = await p.evaluate(() =>
    JSON.parse(
      localStorage[
        Object.keys(localStorage).find((k) => k.includes("position"))
      ],
    ),
  );
  assert(saved.time > 2, JSON.stringify(saved));
  await p.reload();
  await p.locator('[title="Play music"]').waitFor();
  await click('[title="Play music"]');
  await p.waitForFunction(
    () => window.decks.some((a) => !a.paused && a.currentTime > 2),
    null,
    { timeout: 1800 },
  );
  await p.setViewportSize({ width: 1280, height: 768 });
  await click('[title="Play queue"]');
  await p.locator(".musicQueue").getByText("Save to playlist").click();
  await p.getByLabel("New playlist name").fill("Road trip");
  await click(".playlistDialog .primary");
  await p.waitForFunction(
    () =>
      window.created?.Ids.length === 316 && window.created.IsPublic === false,
  );
  await p.goto(srv.resolvedUrls.local[0] + "?regular");
  await p
    .locator(".card .imageButton")
    .first()
    .click({ button: "right", position: { x: 50, y: 45 } });
  assert.equal(await p.locator(".videoMenu .deleteMedia").count(), 0);
  await p.keyboard.press("Escape");
  const series = p.locator(".card").filter({ hasText: "Test series" }).first();
  await p.evaluate(() =>
    window.addEventListener("contextmenu", (e) => (window.coverEvent = e), {
      once: true,
      capture: true,
    }),
  );
  await series
    .locator(".imageButton img")
    .click({ button: "right", position: { x: 50, y: 45 }, timeout: 5000 });
  await p
    .locator(".videoMenu:popover-open")
    .getByText("Mark series watched")
    .waitFor({ timeout: 3000 });
  assert.equal(
    await p.evaluate(() => window.coverEvent.defaultPrevented),
    true,
  );
  assert.equal(await p.locator(".videoMenu .deleteMedia").count(), 0);
  await p.keyboard.press("Escape");
  await p.goto(srv.resolvedUrls.local[0] + "?admin");
  await series
    .locator(".imageButton img")
    .click({ button: "right", position: { x: 50, y: 45 } });
  await click(".videoMenu .deleteMedia");
  await p
    .locator(".confirmDelete")
    .getByText("Delete entire series?")
    .waitFor();
  await p
    .locator(".confirmDelete")
    .getByText(/all seasons, episodes/)
    .waitFor();
  assert.equal(
    await p.evaluate(() => document.activeElement.textContent),
    "Cancel",
  );
  await click(".confirmDelete .secondary");
  assert.equal(await p.evaluate(() => window.deleted), undefined);
  await series.locator(".imageButton").click({ position: { x: 50, y: 45 } });
  await click(".details .mediaMore");
  assert.equal(await p.locator("main .deleteMedia").count(), 0);
  await click(".videoMenu .deleteMedia");
  await p
    .locator(".confirmDelete")
    .getByText("Delete series", { exact: true })
    .click();
  await p.locator(".confirmDelete").waitFor({ state: "detached" });
  assert.deepEqual(await p.evaluate(() => window.deleted), [
    ["DELETE", "/AdminMedia/show"],
  ]);
  assert.deepEqual(await p.evaluate(() => window.confirmed), {
    Type: "Series",
    Name: "Test series",
    EntireSeries: true,
  });
  await p.goto(srv.resolvedUrls.local[0] + "?admin");
  await p
    .locator(".card .imageButton")
    .first()
    .click({ button: "right", position: { x: 50, y: 45 } });
  await click(".videoMenu .deleteMedia");
  await p.locator(".confirmDelete").getByText("Test movie").waitFor();
  assert.equal(
    await p.evaluate(() => document.activeElement.textContent),
    "Cancel",
  );
  await click(".confirmDelete .secondary");
  assert.equal(await p.evaluate(() => window.deleted), undefined);
  await p
    .locator(".card .imageButton")
    .first()
    .click({ position: { x: 50, y: 45 } });
  await click(".details .mediaMore");
  assert.equal(await p.locator("main .deleteMedia").count(), 0);
  await click(".videoMenu .deleteMedia");
  await click(".confirmDelete .primary");
  await p.locator(".confirmDelete").waitFor({ state: "detached" });
  assert.deepEqual(await p.evaluate(() => window.deleted), [
    ["DELETE", "/AdminMedia/movie"],
  ]);
  console.log("Admin file removal, cancel and permissions passed");
  await p.goto(srv.resolvedUrls.local[0] + "?large");
  await nav("Music");
  await nav("Songs");
  await p.locator(".songRow").nth(316).waitFor({ state: "attached" });
  await click(".trackTitle");
  await p.locator('[title="Pause music"]').waitFor();
  await click('[title="Next track"]');
  await p.locator(".musicBar").getByText("Nightfall").waitFor();
  let persisted = false;
  for (let n = 0; n < 40 && !persisted; n++) {
    await p.waitForTimeout(100);
    persisted = await p.evaluate(async () => {
      const db = await new Promise((resolve) => {
        indexedDB.open("lumora-music").onsuccess = (e) =>
          resolve(e.target.result);
      });
      const data = await new Promise((resolve) => {
        db.transaction("queues").objectStore("queues").getAll().onsuccess = (
          e,
        ) => resolve(e.target.result);
      });
      db.close();
      return (
        data.some((x) => x.index === 1) &&
        data.some(
          (x) => x.length === 317 && x[316].item.Genres?.[0]?.length === 20000,
        )
      );
    });
  }
  assert(persisted);
  await p.reload();
  await p.locator('[title="Play music"]').waitFor();
  await p.locator(".musicBar").getByText("Nightfall").waitFor();
  await click('[title="Play queue"]');
  await p.locator(".musicQueue>div").nth(316).waitFor({ state: "attached" });
  console.log("Queue over 6 MB restored paused at track 2");
  assert.deepEqual(errors, []);
  console.log(
    "Artist links, 317 tracks, queue, playback, lyrics, EQ control, phone layout, offline preference, crossfade, saved playlist and paused restore passed",
  );
} catch (e) {
  await shot("music-error");
  console.log(errors, (await p.locator("body").innerText()).slice(0, 320));
  throw e;
} finally {
  await browser.close();
  await srv.close();
}
