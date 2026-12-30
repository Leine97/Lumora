import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { join } from "node:path";
const srv = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  async function shot(name) {
    if (!process.env.LUMORA_PREVIEW) return;
    await page.waitForTimeout(280);
    await page.screenshot({
      path: join(process.env.LUMORA_PREVIEW, name + ".jpg"),
      quality: 90,
    });
  }
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    const episodes = [
      "The Signal",
      "Beyond the Horizon",
      "Solar Wind",
      "The Return",
      "Rendezvous",
    ].map((Name, n) => ({
      Name,
      Type: "Episode",
      SeriesName: "The Last Orbit",
      SeriesId: "show",
      ParentIndexNumber: 1,
      IndexNumber: n + 1,
      Id: "ep" + n,
      RunTimeTicks: 150000000,
      ImageTags: { Primary: "img" },
      UserData: {
        LastPlayedDate: new Date().toISOString(),
        PlaybackPositionTicks: n ? 0 : 10000000,
        Played: n === 2,
      },
      Chapters: [
        "Departure",
        "Into the dark",
        "First contact",
        "The crossing",
        "End credits",
      ].map((Name, i) => ({
        Name,
        StartPositionTicks: i * 30000000,
        ImageTag: "img",
      })),
      Trickplay: {
        ep0: {
          240: {
            Width: 240,
            Height: 135,
            TileWidth: 2,
            TileHeight: 2,
            ThumbnailCount: 15,
            Interval: 1000,
          },
        },
      },
    }));
    window.jobs = [];
    window.syncLog = [];
    const group = {
      GroupName: "Friday movie night",
      GroupId: "room",
      Participants: ["Sam", "Casey"],
    };
    const update = (Type, Data) =>
      window.events({
        MessageType: "SyncPlayGroupUpdate",
        Data: { Type, GroupId: "room", Data },
      });
    const queue = () =>
      update("PlayQueue", {
        Playlist: [{ ItemId: "ep0", PlaylistItemId: "q0" }],
        PlayingItemIndex: 0,
        LastUpdate: new Date().toISOString(),
        StartPositionTicks: 20000000,
      });
    window.command = (Command, PositionTicks) =>
      window.events({
        MessageType: "SyncPlayCommand",
        Data: {
          Command,
          GroupId: "room",
          PlaylistItemId: "q0",
          When: new Date().toISOString(),
          PositionTicks,
        },
      });

    if (location.search) {
      for (const i of episodes) {
        delete i.Trickplay;
        for (const c of i.Chapters) delete c.ImageTag;
      }
    }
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
        if (cmd === "downloads") return { list: [], folder: "Test" };
        if (cmd === "download") {
          window.jobs.push(args.item);
          return null;
        }
        if (cmd === "sync_socket") {
          window.events = (msg) => args.channel.onmessage(msg);
          return;
        }
        if (cmd !== "api") return null;
        const [path, q] = args.path.split("?"),
          params = new URLSearchParams(q);
        if (path === "/Users/Me")
          return {
            Policy: {
              EnableSubtitleManagement: true,
              SyncPlayAccess: "CreateAndJoinGroups",
            },
          };
        if (path === "/GetUtcTime")
          return {
            RequestReceptionTime: new Date().toISOString(),
            ResponseTransmissionTime: new Date().toISOString(),
          };
        if (path === "/Items" && params.get("ids") === "show")
          return [{ Id: "show", ProviderIds: { Tmdb: "41" } }];
        if (path === "/Shows/Upcoming")
          return episodes.slice(1, 4).map((i, n) => ({
            ...i,
            ParentIndexNumber: n === 2 ? 2 : 1,
            PremiereDate: new Date(
              Date.now() + 86400000 * (n + 1),
            ).toISOString(),
          }));
        if (path.startsWith("/SyncPlay/")) {
          window.syncLog.push({ path, body: args.body });
          if (path.endsWith("/List")) return [group];
          if (path.endsWith("/New"))
            return { ...group, GroupName: args.body.GroupName };
          if (path.endsWith("/Join")) {
            update("GroupJoined", group);
            queue();
          }
          if (path.endsWith("/SetNewQueue")) queue();
          return null;
        }
        if (path.includes("/RemoteSearch/Subtitles/")) {
          if (args.method === "POST") {
            window.added = path;
            return null;
          }
          window.subtitleCalls = (window.subtitleCalls || 0) + 1;
          await new Promise((resolve) => {
            window.completeSubtitles = resolve;
          });
          return [
            {
              Id: "provider_123",
              Name: "The Last Orbit · S01E01 · 1080p",
              Format: "srt",
              ProviderName: "Open Subtitles",
              IsHashMatch: true,
            },
          ];
        }
        if (path.startsWith("/JellyfinEnhanced/jellyseerr/")) {
          if (params.has("userId")) throw Error("unexpected user id");
          if (path.endsWith("user-status"))
            return location.search ? null : { active: true, userFound: true };
          if (path.endsWith("/request") && args.method === "GET")
            return {
              pageInfo: { results: 5 },
              results:
                params.get("skip") === "0"
                  ? [
                      {
                        type: "tv",
                        status: 2,
                        media: { tmdbId: 41, status: 4 },
                        seasons: [
                          { seasonNumber: 1, status: 2 },
                          { seasonNumber: 2, status: 3 },
                        ],
                      },
                      {
                        type: "movie",
                        status: 3,
                        media: { tmdbId: 42, status: 1 },
                      },
                      {
                        type: "movie",
                        status: 4,
                        media: { tmdbId: 43, status: 1 },
                      },
                    ]
                  : [
                      {
                        type: "movie",
                        status: 1,
                        media: { tmdbId: 44, status: 2 },
                      },
                      {
                        type: "tv",
                        status: 2,
                        media: { tmdbId: 45, status: 3 },
                        seasons: [{ seasonNumber: 1, status: 2 }],
                      },
                    ],
            };
          if (path.endsWith("/tv/41"))
            return {
              id: 41,
              name: "The Last Orbit",
              nextEpisodeToAir: {
                seasonNumber: 2,
                episodeNumber: 1,
                airDate: "2099-01-02",
              },
            };
          if (path.endsWith("/tv/45"))
            return { id: 45, name: "New show", firstAirDate: "2099-02-02" };
          if (path.endsWith("/movie/44"))
            return {
              id: 44,
              title: "Pending movie",
              releaseDate: "2099-04-04",
            };
          if (path.endsWith("/request")) {
            window.requested = JSON.parse(JSON.stringify(args.body));
            return { id: 99 };
          }
          if (path.endsWith("/tv/3"))
            return {
              id: 3,
              seasons: [1, 2].map((seasonNumber) => ({
                seasonNumber,
                episodeCount: 8,
              })),
              mediaInfo: {
                status: 4,
                seasons: [
                  { seasonNumber: 1, status: 5 },
                  { seasonNumber: 2, status: 3 },
                ],
              },
            };
          if (path.endsWith("/tv/1"))
            return {
              id: 1,
              seasons: [1, 2, 3].map((seasonNumber) => ({
                seasonNumber,
                episodeCount: 8,
              })),
              mediaInfo: {
                status: 4,
                seasons: [{ seasonNumber: 1, status: 5 }],
              },
            };
          return {
            totalPages: 1,
            results: [
              "The Last Orbit",
              "Northern Lights",
              "Mirage",
              "Blue Hour",
              "Departure",
              "Solar Wind",
            ].map((title, i) => ({
              id: i + 1,
              title,
              overview:
                "A crew follows an unexpected transmission to the edge of the solar system.",
              mediaType: i % 2 ? "movie" : "tv",
              releaseDate: "2026",
              posterPath: "/" + i + ".jpg",
              mediaInfo: { status: [4, 1, 5, 3, 2, 1][i] },
            })),
          };
        }
        if (path === "/UserItems/Resume") return [episodes[0]];
        if (path === "/Shows/show/Episodes") return episodes;
        if (path.endsWith("/PlaybackInfo"))
          return {
            MediaSources: [
              { Id: "ep0", SupportsDirectPlay: true, MediaStreams: [] },
            ],
          };
        if (path.startsWith("/Items/"))
          return episodes.find((i) => i.Id === path.split("/")[2]);
        if (
          (path === "/Items" || path === "/Artists") &&
          params.get("isFavorite") === "true"
        ) {
          const type =
            path === "/Artists"
              ? "MusicArtist"
              : params.get("includeItemTypes");
          if (type.includes(",")) return [];
          return [
            "After Hours",
            "Blue Hour",
            "Static Bloom",
            "Northern Lines",
            "Echoes",
            "First Light",
          ].map((Name, n) => ({
            Name,
            Id: "m" + n,
            Type: type,
            MediaType: "Audio",
            ImageTags: { Primary: "img" },
            ProductionYear: 2020 + n,
            AlbumArtist: "Artist " + n,
            UserData: { IsFavorite: true },
          }));
        }
        return [];
      },
    };
  });
  await page.route("**/Videos/*/stream?*", (r) =>
    r.fulfill({ status: 302, headers: { location: "/art/preview0.mp4" } }),
  );
  await page.route("**/Items/*/Images/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    const n = path.includes("/Chapter/")
      ? [0, 5, 8, 2, 6][+path.split("/").pop()]
      : path.includes("/Items/m")
        ? [7, 12, 16, 2, 4, 8][+path.split("/")[2].slice(1)]
        : path.includes("ep1")
          ? 5
          : 0;
    return r.fulfill({ path: "public/art/" + n + ".jpg" });
  });
  await page.route("**/Trickplay/**", (r) =>
    r.fulfill({ path: "public/art/0.jpg" }),
  );
  await page.route("https://image.tmdb.org/**", (r) =>
    r.fulfill({ path: "public/art/" + r.request().url().split("/").pop() }),
  );
  await page.goto(srv.resolvedUrls.local[0]);
  const click = (selector) => page.locator(selector).first().click();
  await click("nav button:has-text('Upcoming')");
  await page.locator(".airing").first().waitFor();
  await page.locator(".calendar > p").waitFor({ state: "detached" });
  assert.equal(await page.locator(".calendar .airing").count(), 2);
  assert.equal(await page.locator(".calendar .requestRow").count(), 0);
  await shot("upcoming");
  await click(".calendar button:has-text('Movies')");
  assert.deepEqual(await page.locator(".calendar h3").allTextContents(), [
    "Pending movie",
  ]);
  await click(".calendar button:has-text('New series')");
  assert.deepEqual(await page.locator(".calendar h3").allTextContents(), [
    "New show",
  ]);
  await click("nav button:has-text('Watch together')");
  await page.locator(".groupRow").waitFor();
  await shot("together");
  await page.locator(".together input").fill("Test group");
  await click(".together .primary");
  await page.getByText("Test group", { exact: true }).waitFor();
  await click(".together .secondary");
  await click(".groupRow");
  await page.waitForFunction(() =>
    window.syncLog.some((x) => x.path === "/SyncPlay/Ready"),
  );
  await page.evaluate(() => window.command("Unpause", 20000000));
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 2.2,
  );
  await click(".mainPlay");
  await page.waitForFunction(() =>
    window.syncLog.some((x) => x.path === "/SyncPlay/Pause"),
  );
  await page.evaluate(() => window.command("Pause", 30000000));
  await page.waitForFunction(() => document.querySelector("video")?.paused);
  await page.evaluate(() => window.command("Seek", 60000000));
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime === 6,
  );
  await click('[title="Back to library"]');
  await page.locator(".player").waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    window.syncLog.some((x) => x.path === "/SyncPlay/SetIgnoreWait"),
  );
  await click(".together .secondary");
  await page.locator(".groupRow").first().waitFor();
  assert.equal(
    await page.evaluate(
      () => window.syncLog.filter((x) => x.path === "/SyncPlay/Leave").length,
    ),
    2,
  );
  await click('header [title="Settings"]');
  const smart = page.getByLabel("Smart downloads", { exact: true });
  assert.equal(await smart.isChecked(), false);
  await smart.check();
  await page.locator(".storage").scrollIntoViewIfNeeded();
  await shot("smart");
  await click("nav button:has-text('Favorites')");
  for (const tab of ["Songs", "Artists", "Playlists", "Albums"]) {
    await click(".favoriteTabs button:has-text('" + tab + "')");
    await page.getByText("After Hours", { exact: true }).first().waitFor();
  }
  await shot("favorites");
  await click("nav button:has-text('Requests')");
  await page.locator(".requestRow").first().waitFor();
  await shot("requests");
  await click(".requestRow .secondary");
  const seasons = page.locator("dialog[open] .seasonOption");
  await seasons.nth(1).click();
  assert.equal(await seasons.first().isDisabled(), true);
  await shot("season-picker");
  assert.equal(await page.evaluate(() => window.requested), undefined);
  await click("dialog[open] .primary");
  await page.getByText("Request submitted").waitFor();
  assert.deepEqual(await page.evaluate(() => window.requested), {
    mediaType: "tv",
    mediaId: 1,
    seasons: [2],
  });

  await page.locator(".requestRow").nth(2).locator(".secondary").click();
  await page.locator("dialog[open]").getByText("Requested").waitFor();
  assert.equal(await seasons.count(), 2);
  assert.equal(await page.locator("dialog[open] .primary").count(), 0);
  await page.keyboard.press("Escape");
  await click("nav button:has-text('Home')");
  await page
    .locator(".imageButton")
    .first()
    .click({ position: { x: 12, y: 18 } });
  await click(".synopsis button:has-text('Find subtitles')");
  await click(".remoteSubs .secondary");
  await page.locator(".remoteSubs [role=status]").waitFor({ timeout: 7500 });
  await click(".synopsis button:has-text('Find subtitles')");
  await click(".synopsis button:has-text('Find subtitles')");
  await page.locator(".remoteSubs .secondary:disabled").waitFor();
  await page.evaluate(() => window.completeSubtitles());
  await page.locator(".subResult").waitFor();
  await click(".synopsis button:has-text('Find subtitles')");
  await click(".synopsis button:has-text('Find subtitles')");
  await page.locator(".subResult").waitFor();
  assert.equal(await page.evaluate(() => window.subtitleCalls), 1);
  await click(".details .primary");
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 1.3,
  );
  await page.evaluate(() => document.querySelector("video").pause());
  const bar = page.locator(".timeline input");
  await bar.hover({ position: { x: 520, y: 2 } });
  await page.locator(".storyboard img").waitFor();
  await shot("timeline");
  await click('[title="Chapters"]');
  await shot("chapters");
  await page.locator(".chapterList button").nth(2).click();
  await page.waitForFunction(
    () => Math.abs(document.querySelector("video").currentTime - 6) < 0.2,
  );
  await click('[title="Playback options"]');
  await click(".timerChoice");
  const timers = page.locator(".watchTools select");
  await timers.first().selectOption("-1");
  await timers.nth(1).selectOption("-1");
  assert.equal(
    await page.locator("video").evaluate((v) => v.style.objectFit),
    "cover",
  );
  await shot("timer");
  await timers.first().selectOption("0");
  await timers.nth(1).selectOption("0");
  await click(".returnToMenu");
  await click('.menuTabs button:has-text("Sound")');
  await click(".options [role=switch]");
  await shot("sound");
  await click('[title="Close options"]');
  await page.evaluate(() => {
    document.querySelector("video").currentTime = 12;
  });
  await page.locator(".nextCard").waitFor();
  await shot("next");
  await page.setViewportSize({ width: 780, height: 360 });
  await shot("phone-next");
  await page.setViewportSize({ width: 1280, height: 720 });
  await click(".nextCard .secondary");
  await page.evaluate(() => {
    const v = document.querySelector("video");
    v.currentTime = 1;
    void v.play();
  });
  await page.waitForFunction(() => window.jobs.length === 3, null, {
    timeout: 12000,
  });
  assert.deepEqual(await page.evaluate(() => window.jobs.map((v) => v.Id)), [
    "ep1",
    "ep3",
    "ep4",
  ]);
  await page.evaluate(() => {
    document.querySelector("video").currentTime = 14.85;
  });
  await page.locator(".player").waitFor({ state: "detached" });
  await page.goto(srv.resolvedUrls.local[0] + "?fallback");
  await click('header [title="Settings"]');
  await page.locator(".requestPrefs").getByText("Unavailable").waitFor();
  assert.equal(
    await page
      .locator(
        "nav button:has-text('Requests'),nav button:has-text('Upcoming')",
      )
      .count(),
    0,
  );
  await page.locator(".requestPrefs").scrollIntoViewIfNeeded();
  await shot("request-settings");
  await click("nav button:has-text('Home')");
  await page
    .locator(".imageButton")
    .first()
    .click({ position: { x: 12, y: 18 } });
  await click(".details .primary");
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 1.3,
  );
  await page.evaluate(() => document.querySelector("video").pause());
  await bar.hover({ position: { x: 520, y: 2 } });
  await page.locator(".storyboard em").waitFor();
  assert.equal(await page.locator(".storyboard img").count(), 0);
  await bar.click({ position: { x: 600, y: 2 } });
  await page.waitForFunction(
    () => document.querySelector("video").currentTime > 7,
  );
  await click('[title="Subtitles"]');
  await click(".findSubs");
  await click(".options .remoteSubs button");
  await page.evaluate(() => window.completeSubtitles());
  await page.locator(".options .subResult").waitFor();
  assert.equal(await page.evaluate(() => window.subtitleCalls), 1);
  await shot("subsearch");
  await click(".options .subResult");
  await page.waitForFunction(
    () => window.added === "/Items/ep0/RemoteSearch/Subtitles/provider_123",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Favorites, previews, chapter seek, sound, cancel and smart downloads passed",
  );
} finally {
  await browser.close();
  await srv.close();
}
