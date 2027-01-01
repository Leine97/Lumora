import { createServer } from "node:http";
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "lumora-webview-"));
const nativePlayback = process.argv.includes("--native-playback");
const media = readFileSync("public/art/preview0.mp4");
const photo = readFileSync("public/art/0.jpg");
execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-i",
  "public/art/preview0.mp4",
  ...(nativePlayback
    ? ["-f", "lavfi", "-i", "anullsrc", "-shortest", "-c:a", "aac"]
    : []),
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-vf",
  "scale=640:360",
  "-g",
  "96",
  "-f",
  "hls",
  "-hls_time",
  "4",
  "-hls_playlist_type",
  "vod",
  join(dir, "main.m3u8"),
]);
const silence = execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "anullsrc",
  "-t",
  "30",
  "-f",
  "mp3",
  "pipe:1",
]);
const album = {
  Id: "record",
  Name: "Daybreak",
  Type: "MusicAlbum",
  AlbumArtist: "Fixture",
  ProductionYear: 2026,
};
const songs = ["First light", "The long way", "After hours"].map((Name, n) => ({
  Id: "song" + n,
  Name,
  Type: "Audio",
  Artists: ["Fixture"],
  Album: "Daybreak",
  AlbumId: "record",
  RunTimeTicks: 300000000,
}));
let admin = false;
const movie = {
  Id: "abc",
  Name: "Local test",
  Type: "Movie",
  RunTimeTicks: 150000000,
  ImageTags: { Primary: "img" },
  BackdropImageTags: ["b"],
  UserData: { PlaybackPositionTicks: 20000000 },
  ProductionYear: 2026,
  Genres: ["Space"],
};
const log = [];
let offline = false,
  denyDownload = true;
const ep = {
  ...movie,
  Type: "Episode",
  Id: "episode1",
  Name: "Pilot",
  SeriesId: "series",
  SeriesName: "New series",
  IndexNumber: 1,
  ParentIndexNumber: 1,
};
const daysAgo = (n) => new Date(Date.now() - 86400000 * n).toISOString();
let testDates = false;
let watchRows = false,
  rowPlugin = false;
const hidden = new Set();
let slow = false;
let rejectProgress = false;
let badFile = false,
  library = "anime",
  japanese = true;
let plugin = !nativePlayback,
  transcode = false;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname.slice("/jellyfin".length);
  const json = (v) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(v));
  };
  let raw = "";
  for await (const chunk of req) raw += chunk;
  log.push({
    path,
    body: raw ? JSON.parse(raw) : {},
    method: req.method,
    range: req.headers.range,
  });
  if (offline) {
    res.writeHead(503);
    return res.end();
  }
  if (!url.pathname.startsWith("/jellyfin/")) {
    res.writeHead(404);
    res.end();
    return;
  }
  if (
    path === "/Users/AuthenticateByName" &&
    JSON.parse(raw).Pw === "test-pass"
  )
    return json({ User: { Id: "u1" }, AccessToken: "fixture-token" });
  if (!req.headers.authorization?.includes('Token="fixture-token"')) {
    res.writeHead(401);
    res.end();
    return;
  }
  if (path === "/Sessions/Playing/Progress") {
    res.writeHead(rejectProgress ? 503 : 204);
    return res.end();
  }
  if (path === "/Users/Me") return json({ Policy: { IsAdministrator: admin } });
  if (path === "/Library/VirtualFolders" && req.method === "GET")
    return json([
      {
        ItemId: "films",
        Name: "Cinema",
        CollectionType: "movies",
        Locations: ["/media/films"],
      },
    ]);
  if (path === "/ScheduledTasks")
    return json([
      { Name: "Test task", State: "Idle", Id: "t1", Description: "Mock task" },
    ]);
  if (path === "/Artists")
    return json({
      Items: [{ Id: "artist1", Name: "Fixture", Type: "MusicArtist" }],
    });
  if (path === "/Items") {
    const type = url.searchParams.get("includeItemTypes");
    if (type === "Episode" && url.searchParams.get("sortBy") === "DatePlayed")
      return json({
        Items: [
          {
            ...ep,
            SeriesId: "recent",
            UserData: { LastPlayedDate: daysAgo(1) },
          },
        ],
      });
    if (type === "MusicAlbum") return json({ Items: [album] });
    if (type === "Audio") {
      if (
        url.searchParams.get("parentId") === "music" &&
        url.searchParams.get("sortBy") === "SortName" &&
        !url.searchParams.get("searchTerm")
      ) {
        const start = Number(url.searchParams.get("startIndex"));
        const all = Array.from({ length: 95 }, (_, i) => ({
          ...songs[0],
          Id: "audio" + i,
          Name: "Track " + i,
        }));
        return json({
          Items: all.slice(
            start,
            start + Number(url.searchParams.get("limit")),
          ),
          TotalRecordCount: all.length,
        });
      }
      return json({ Items: songs });
    }
    if (type === "Playlist")
      return json({
        Items: [
          {
            Id: "plist",
            Type: "Playlist",
            Name: "Road trip",
            MediaType: "Audio",
          },
          {
            Id: "cinema",
            Type: "Playlist",
            Name: "Film night",
            MediaType: "Video",
          },
        ],
      });
  }
  if (path === "/Playlists/cinema/Items") return json({ Items: [ep, movie] });
  if (path === "/Playlists/plist/Items" && req.method === "GET")
    return json({ Items: songs.slice().reverse() });
  if (path.startsWith("/Audio/")) {
    if (path === "/Audio/song1/stream") {
      res.writeHead(415);
      return res.end();
    }
    const n = Number(req.headers.range?.split("=")[1].split("-")[0] || 0);
    res.writeHead(206, {
      "Content-Type": "audio/mpeg",
      "Content-Range":
        "bytes " + n + "-" + (silence.length - 1) + "/" + silence.length,
      "Content-Length": silence.length - n,
      "Accept-Ranges": "bytes",
    });
    return res.end(silence.subarray(n));
  }
  if (path === "/MediaBarEnhanced/Config") {
    if (!plugin) {
      res.writeHead(404);
      return res.end();
    }
    return json({
      EnableCustomMediaIds: true,
      CustomMediaIds:
        "22222222222222222222222222222222 | First\n11111111111111111111111111111111",
      ShuffleInterval: 3000,
      CustomPlaylists: JSON.stringify([{ Name: "Picks", MediaIds: "Weekend" }]),
    });
  }
  if (path === "/Items" && url.searchParams.has("ids"))
    return json({
      Items: [
        { ...movie, Id: "1".repeat(32), Name: "Second pick" },
        { ...movie, Id: "2".repeat(32), Name: "First pick" },
      ],
    });
  if (path === "/Items" && url.searchParams.get("searchTerm") === "Weekend")
    return json({
      Items: [{ Id: "mylist", Name: "Weekend", Type: "Playlist" }],
    });
  if (path === "/Items" && url.searchParams.get("parentId") === "mylist")
    return json({
      Items: Array.from({ length: 12 }, (_, n) => ({
        ...movie,
        Id: "weekend" + n,
        Name: "Weekend pick " + (n + 1),
      })),
    });
  if (path === "/Items")
    return json({
      Items:
        url.searchParams.get("includeItemTypes") === "Series"
          ? [
              {
                ...movie,
                Id: "series",
                Type: "Series",
                Name: "New series",
                DateCreated: "2026-04-04T10:00:00Z",
              },
            ]
          : [{ ...movie, DateCreated: "2026-04-02T10:00:00Z" }],
      TotalRecordCount: 1,
    });
  if (path === "/MediaSegments/abc")
    return json({
      Items: [
        { Type: "Intro", StartTicks: 0, EndTicks: 55000000 },
        { Type: "Outro", StartTicks: 120000000, EndTicks: 150000000 },
      ],
    });
  if (path === "/UserViews")
    return json({
      Items: [
        {
          Id: "playlists",
          Name: "Playlists",
          Type: "CollectionFolder",
          CollectionType: "playlists",
        },
        {
          Id: "music",
          Name: "Music",
          Type: "CollectionFolder",
          CollectionType: "music",
        },
        {
          Id: "anime",
          Name: "Anime",
          Type: "CollectionFolder",
          CollectionType: "tvshows",
        },
        {
          Id: "movies",
          Name: "Films",
          Type: "CollectionFolder",
          CollectionType: "movies",
        },
      ],
    });
  if (path === "/Items/abc/Ancestors")
    return json([{ Id: "season" }, { Id: library }]);
  if (path === "/Shows/series/Seasons")
    return json({
      Items: [
        { Id: "season1", IndexNumber: 1 },
        { Id: "season2", IndexNumber: 2 },
      ],
    });
  if (path === "/Shows/series/Episodes")
    return json({
      Items: watchRows
        ? [
            ep,
            {
              ...ep,
              Id: "episode2",
              Name: "Return",
              ParentIndexNumber: 2,
              UserData: {},
            },
          ]
        : [ep],
    });
  if (path === "/Items/series")
    return json({ ...movie, Id: "series", Type: "Series", Name: "New series" });
  if (path === "/Items/episode1") return json(ep);
  if (path === "/Items/abc/Download" || path === "/Items/episode1/Download") {
    if (denyDownload) {
      res.writeHead(403);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": "video/mp4",
      "Content-Length": media.length,
    });
    if (slow) {
      res.write(media.subarray(0, 4000));
      return;
    }
    return res.end(media);
  }
  if (path === "/Items/abc")
    return json({
      ...movie,
      MediaStreams: [
        {
          Index: 2,
          Type: "Subtitle",
          IsTextSubtitleStream: true,
          DisplayTitle: "English",
        },
      ],
    });
  if (path.startsWith("/JellyfinEnhanced/")) {
    if (!rowPlugin) {
      res.writeHead(404);
      return res.end();
    }
    assert.equal(req.method, "POST");
    hidden.add(path);
    return json({ success: true });
  }
  if (path === "/UserItems/Resume" || path === "/Shows/NextUp") {
    const surface =
      path === "/UserItems/Resume" ? "continue-watching" : "next-up";
    const items =
      watchRows &&
      !hidden.has("/JellyfinEnhanced/" + surface + "/hide/episode1")
        ? [{ ...ep, UserData: { ...ep.UserData, LastPlayedDate: daysAgo(10) } }]
        : [];
    if (testDates) {
      if (surface === "continue-watching")
        items.push({
          ...movie,
          Id: "older",
          Name: "Older movie",
          UserData: { LastPlayedDate: daysAgo(400) },
        });
      else
        items.push({
          ...ep,
          Id: "unstarted",
          SeriesId: "recent",
          SeriesName: "Fresh series",
          UserData: {},
        });
    }
    return json({ Items: items });
  }
  if (path.includes("/Images/")) {
    res.writeHead(200, { "Content-Type": "image/jpeg" });
    return res.end(photo);
  }
  if (
    path === "/Items/abc/PlaybackInfo" ||
    path === "/Items/episode1/PlaybackInfo"
  )
    return json({
      PlaySessionId: badFile ? "bad" : "ps1",
      MediaSources: [
        {
          Id: "abc",
          SupportsDirectPlay: !transcode,
          TranscodingUrl:
            "/jellyfin/videos/abc/master.m3u8?api_key=fixture-token",
          DefaultAudioStreamIndex: 1,
          MediaStreams: [
            {
              Index: 1,
              Type: "Audio",
              Language: "deu",
              DisplayTitle: "German",
              IsDefault: true,
            },
            {
              Index: 3,
              Type: "Audio",
              Language: "eng",
              DisplayTitle: "English",
            },
            ...(japanese
              ? [
                  {
                    Index: 4,
                    Type: "Audio",
                    Language: "jpn",
                    DisplayTitle: "Japanese",
                  },
                ]
              : []),
            {
              Index: 2,
              Type: "Subtitle",
              IsTextSubtitleStream: true,
              DisplayTitle: "English",
            },
          ],
        },
      ],
    });
  if (path.includes("Subtitles/")) {
    res.writeHead(200, { "Content-Type": "text/vtt" });
    return res.end(
      "WEBVTT\n\n00:00:00.000 --> 00:00:13.000\nA sample caption.\n",
    );
  }
  if (path === "/videos/abc/master.m3u8") {
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
    return res.end(
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nmain.m3u8?api_key=fixture-token\n",
    );
  }
  if (/^\/videos\/abc\/main(\d+\.ts|\.m3u8)$/.test(path)) {
    const f = join(dir, path.split("/").pop());
    if (existsSync(f)) {
      res.writeHead(200, {
        "Content-Type": path.endsWith(".ts")
          ? "video/mp2t"
          : "application/vnd.apple.mpegurl",
      });
      return res.end(readFileSync(f));
    }
  }
  if (path === "/Videos/abc/stream" || path === "/Videos/episode1/stream") {
    if (badFile) {
      res.writeHead(200, { "Content-Type": "video/mp4" });
      return res.end("invalid fixture");
    }
    const start = Number(req.headers.range?.split("=")[1].split("-")[0] || 0);
    res.writeHead(206, {
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Content-Range":
        "bytes " + start + "-" + (media.length - 1) + "/" + media.length,
      "Content-Length": media.length - start,
    });
    return res.end(media.subarray(start));
  }
  res.writeHead(204);
  res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const debug = createServer();
await new Promise((r) => debug.listen(0, "127.0.0.1", r));
const d = debug.address().port;
await new Promise((r) => debug.close(r));
const app = spawn("src-tauri/target/release/examples/fixture.exe", [], {
  windowsHide: true,
  env: {
    // These cases directly exercise the HTML video fallback and HLS.
    ...(nativePlayback ? {} : { LUMORA_TEST_WEB_VIDEO: "1" }),
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: join(dir, "profile"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=" + d + " --mute-audio",
  },
});
let b, p;
async function run() {
  for (let i = 0; i < 60 && !b; i++) {
    await delay(200);
    try {
      b = await chromium.connectOverCDP("http://127.0.0.1:" + d);
    } catch {}
  }
  assert(b);
  const ctx = b.contexts()[0];
  p = ctx.pages()[0] || (await ctx.waitForEvent("page", { timeout: 5000 }));
  p.setDefaultTimeout(7500);
  p.on("pageerror", (err) => console.error(err.message));
  const urls = [];
  p.on("request", (req) => urls.push(req.url()));
  const click = (sel) => p.locator(sel).first().click();
  await p
    .locator("[name=server]")
    .fill("http://127.0.0.1:" + server.address().port + "/jellyfin");
  await p.locator("[name=name]").fill("local");
  await p.locator("[name=password]").fill("test-pass");
  await click("form .primary");
  await p.locator(".hero").waitFor();
  await p.reload();
  await p.locator(".hero").waitFor();
  assert.equal(
    log.filter((v) => v.path.includes("AuthenticateByName")).length,
    1,
  );
  const hero = (name) =>
    p.locator(".hero h1").filter({ hasText: name }).waitFor();
  await p.mouse.move(1, 1);
  if (nativePlayback) {
    p.setDefaultTimeout(25000);
    transcode = true;
    await p.evaluate(() => (localStorage.quality = "4"));
    await click('header [title="Settings"]');
    await p.locator(".spotSettings select").last().selectOption("movies");
    await click("nav .links button");
    await hero("Local test");
    await click(".hero .primary");
    await p.locator(".player.nativeVideo").waitFor();
    await p.waitForFunction(
      () =>
        Number(document.querySelector(".player input[type=range]")?.value) > 3,
    );
    assert(log.some((v) => v.path.endsWith(".ts")));
    assert(log.some((v) => v.body?.PlayMethod === "Transcode"));
    console.log("Native HLS playing", app.pid);
    await delay(1200);
    await p.keyboard.press("Escape");
    await p.locator(".player").waitFor({ state: "detached" });
    await p.locator("nav").getByText("Music", { exact: true }).click();
    await click(".musicRail button");
    await click(".albumHead .primary");
    await p.locator('[title="Pause music"]').waitFor();
    await click('[title="Next track"]');
    await p.locator(".musicBar").getByText("The long way").waitFor();
    await p.locator('[title="Pause music"]').waitFor();
    await delay(1000);
    assert(log.some((r) => r.path === "/Audio/song1/stream.mp3"));
    assert(!urls.some((url) => url.includes("/Audio/")));
    console.log("Native music playing", app.pid);
    await delay(1200);
    await click('[title="Pause music"]');
    await p.locator('[title="Play music"]').waitFor();
    return;
  }
  await p.locator('.spotlight .dots [title="First pick"]').waitFor();
  const first = await p.locator(".spotlight h1").innerText();
  assert(["First pick", "Second pick"].includes(first));
  await hero(first === "First pick" ? "Second pick" : "First pick");
  await click('header [title="Settings"]');
  await p.locator(".spotSettings select").first().selectOption("list:Picks");
  await click("nav .links button");
  await hero("Weekend pick");
  const controls = p.locator(".spotlight .dots");
  await controls.getByTitle("Pause rotation").click();
  assert.equal((await controls.innerText()).trim(), "");
  const current = await p.locator(".spotlight h1").innerText();
  await controls.getByTitle("Next title").click();
  assert.notEqual(await p.locator(".spotlight h1").innerText(), current);
  await controls.getByTitle("Previous title").click();
  assert.equal(await p.locator(".spotlight h1").innerText(), current);
  await controls.getByTitle("Start rotation").click();
  console.log(
    "12-title Spotlight without counter, navigation and pause passed",
  );
  plugin = false;
  await p.reload();
  await p.locator('.spotlight .dots [title="New series"]').waitFor();
  await click('header [title="Settings"]');
  await p.locator(".spotSettings select").last().selectOption("hide");
  await click("nav .links button");
  await p.locator(".hero").waitFor({ state: "detached" });
  await click('header [title="Settings"]');
  await p.locator(".spotSettings select").last().selectOption("movies");
  const quality = p.getByLabel("Streaming quality");
  const skipField = p.getByLabel("Skip interval");
  assert(
    (await skipField.boundingBox()).width < (await quality.boundingBox()).width,
  );
  assert(
    await p.locator(".settings select").evaluateAll((fields) =>
      fields.every((field) => {
        const css = getComputedStyle(field);
        return (
          css.backgroundImage !== "none" &&
          css.appearance === "none" &&
          field.getBoundingClientRect().width <= 275
        );
      }),
    ),
  );
  await quality.selectOption({ label: "Force Direct Play" });
  await p.getByRole("group", { name: "Recap" }).getByText("Off").click();
  const playbackRequests = () =>
    log.filter((v) => v.path.endsWith("/PlaybackInfo")).map((v) => v.body);
  await click("nav .links button");
  await hero("Local test");
  await click(".hero .round");
  await p.locator(".hero .on").waitFor();
  assert(log.some((v) => v.path === "/UserFavoriteItems/abc"));
  for (const hls of [false, true]) {
    transcode = hls;
    await click(".hero .primary");
    await p.waitForFunction(() => {
      const v = document.querySelector("video");
      return (
        v?.currentTime > 2.3 &&
        !v.paused &&
        !v.seeking &&
        v.readyState >= 3 &&
        v.getVideoPlaybackQuality().totalVideoFrames > 3
      );
    });
    if (!hls) {
      rejectProgress = true;
      await p.locator("video").evaluate((v) => v.pause());
      const warning = p.getByText("Couldn’t sync watch progress");
      await warning.waitFor({ state: "attached" });
      assert.match(await warning.getAttribute("title"), /503/);
      rejectProgress = false;
      await p.locator("video").evaluate((v) => v.play());
      await warning.waitFor({ state: "detached" });
      console.log("Progress sync warning cleared after 503 then 204");
      const forced = playbackRequests().at(-1);
      assert(
        forced.EnableDirectPlay &&
          !forced.EnableTranscoding &&
          !forced.EnableDirectStream,
      );
      await click('[title="Playback options"]');
      await p.getByRole("button", { name: "Skipping", exact: true }).click();
      assert.equal(
        await p
          .getByRole("group", { name: "Recap" })
          .getByText("Off")
          .getAttribute("aria-pressed"),
        "true",
      );
    } else {
      const history = playbackRequests();
      assert(
        !history.at(-2).EnableTranscoding && history.at(-1).EnableTranscoding,
      );
      assert.equal(await p.evaluate(() => localStorage.quality), "0");
    }
    if (!hls) {
      await click('[title="Subtitles"]');
      await p.getByLabel("Subtitle track").selectOption("2");
      await p.getByText("A sample caption.", { exact: true }).waitFor();
      await click('[title="#ffdf57"]');
      await click('[title="Later by 0.1 seconds"]');
      assert.equal(
        await p
          .locator(".captions")
          .evaluate((el) => getComputedStyle(el).color),
        "rgb(255, 223, 87)",
      );
      await p.waitForFunction(
        () =>
          document.querySelector("video")?.textTracks[0]?.activeCues?.length >
          0,
      );
      await click('[title="Close options"]');
    }
    await p.keyboard.press("ArrowRight");
    await p.waitForFunction(
      () => document.querySelector("video")?.currentTime > 10,
    );
    await p.keyboard.press("Escape");
    await p.locator(".player").waitFor({ state: "detached" });
    assert(
      log.some(
        (v) =>
          v.path === "/Sessions/Playing/Stopped" &&
          v.body.PositionTicks > 100000000 &&
          v.body.PlayMethod === (hls ? "Transcode" : "DirectPlay"),
      ),
    );
    console.log(hls ? "HLS passed" : "Direct play & subtitles passed");
  }
  transcode = false;
  await click(".hero .primary");
  await p.waitForFunction(
    () => document.querySelector("video")?.currentTime > 2.2,
  );
  await click(".mainPlay");
  await p.waitForFunction(() => document.querySelector("video").paused);
  // Earlier playback saved progress in the credits. Rewind to the intro.
  await p.locator("video").evaluate((v) => {
    v.currentTime = 3;
  });
  await p.getByRole("button", { name: "Skip intro", exact: true }).click();
  await p.waitForFunction(
    () => Math.abs(document.querySelector("video")?.currentTime - 5.5) < 0.05,
  );
  const before = await p.locator("video").evaluate((v) => v.currentTime);
  await click('[title="Playback options"]');
  await click(".preference");
  await p.getByText("Up to 360p · 1 Mbps", { exact: true }).click();
  await p.waitForFunction(() => {
    const v = document.querySelector("video");
    return (
      v?.videoHeight === 360 &&
      v.readyState >= 2 &&
      v.paused &&
      !v.seeking &&
      v.currentTime > 2
    );
  });
  assert(
    Math.abs(
      before - (await p.locator("video").evaluate((v) => v.currentTime)),
    ) < 0.25,
  );
  const request = log
    .filter((r) => r.path.endsWith("PlaybackInfo"))
    .at(-1).body;
  assert(
    !request.EnableDirectPlay &&
      request.EnableTranscoding &&
      !request.AllowVideoStreamCopy &&
      request.MaxStreamingBitrate === 1000000,
  );
  await click(".mainPlay");
  await p.waitForFunction(
    () => document.querySelector("video").currentTime > 3,
  );
  await click(".preference");
  await p.getByText("Auto · prefer direct play", { exact: true }).click();
  await p.waitForFunction(() => {
    const v = document.querySelector("video");
    return v.videoHeight === 540 && v.currentTime > 5 && !v.paused;
  });
  await p.getByRole("button", { name: "Skipping", exact: true }).click();
  await p.getByRole("group", { name: "Intro" }).getByText("Auto").click();
  await p.locator("video").evaluate((v) => {
    v.currentTime = 1;
  });
  await p.waitForFunction(
    () => document.querySelector("video").currentTime >= 5.5,
    null,
    { timeout: 2000 },
  );
  await p.locator("video").evaluate((v) => {
    v.currentTime = 1;
  });
  await click('[title="Close options"]');
  await p.getByRole("button", { name: "Skip intro", exact: true }).waitFor();
  console.log("Intro prompt, automatic skip and rewind passed");
  await click('[title="Back to library"]');
  await p.locator(".player").waitFor({ state: "detached" });
  assert(
    log.some(
      (v) => v.path === "/Videos/ActiveEncodings" && v.method === "DELETE",
    ),
  );
  console.log(
    "Paused 360p switch, HLS playback, original quality and encoder cleanup passed",
  );
  assert(log.some((v) => v.path === "/Videos/abc/stream" && v.range));
  assert(log.some((v) => v.path.endsWith(".ts")));
  assert(log.some((v) => v.path === "/Sessions/Playing/Progress"));
  assert(!urls.some((url) => url.includes("fixture-token")));
  await click('header [title="Settings"]');
  assert.equal(
    await p
      .getByRole("group", { name: "Intro" })
      .getByText("Auto")
      .getAttribute("aria-pressed"),
    "true",
  );
  await quality.selectOption({ label: "Force Direct Play" });
  badFile = true;
  await click("nav .links button");
  await click(".hero .primary");
  await p.waitForFunction(
    () =>
      document.querySelector("video")?.videoHeight === 360 &&
      localStorage.quality === "0",
  );
  const fallback = playbackRequests().at(-1);
  assert(fallback.EnableTranscoding && !fallback.EnableDirectPlay);
  await click('[title="Back to library"]');
  badFile = false;
  await click('header [title="Settings"]');
  assert.equal(await quality.inputValue(), "0");
  console.log(
    "Shared skipping preferences, forced direct play, refusal and decoder fallback passed",
  );
  await p.getByLabel("Default audio language").selectOption("en");
  await p.getByLabel("Anime audio language").selectOption("ja");
  await p.reload();
  for (const [folder, hasJapanese, expected] of [
    ["anime", true, 4],
    ["movies", true, 3],
    ["anime", false, 3],
  ]) {
    library = folder;
    japanese = hasJapanese;
    await hero("Local test");
    await click(".hero .primary");
    await p.waitForFunction(
      () => document.querySelector("video")?.videoHeight === 360,
    );
    assert.equal(playbackRequests().at(-1).AudioStreamIndex, expected);
    await click('[title="Back to library"]');
    await p.locator(".player").waitFor({ state: "detached" });
  }
  console.log(
    "Japanese library override, English default and missing track fallback passed",
  );
  await hero("Local test");
  await p
    .locator(".card .caption")
    .filter({ hasText: "Local test" })
    .first()
    .click({ button: "right" });
  await click('.videoMenu:popover-open [title="Download movie"]');
  await p.getByRole("navigation").getByText("Downloads").click();
  await p
    .locator(".downloads")
    .getByText(/Jellyfin denied/)
    .waitFor();
  denyDownload = false;
  slow = true;
  await click('[title="Retry download"]');

  for (
    let n = 0;
    n < 50 && log.filter((v) => v.path.endsWith("/Download")).length < 2;
    n++
  )
    await delay(50);
  assert.equal(log.filter((v) => v.path.endsWith("/Download")).length, 2);
  await click('[title="Cancel download"]');
  await p.locator(".downloads .empty").waitFor();
  slow = false;
  await click("nav .links button");
  await click('.picture [title="Download movie"]');
  await p.getByRole("navigation").getByText("Downloads").click();

  await p.locator(".localPlay img").waitFor();
  assert(
    (await p.locator(".localPlay progress").first().boundingBox()).height <= 5,
  );
  await click('header [title="Settings"]');
  await p.getByText("Choose folder", { exact: true }).click();
  await p
    .locator(".storage")
    .getByText(/fixture-drive/)
    .waitFor();

  await click("nav .links button");
  await p.locator(".caption").filter({ hasText: "New series" }).first().click();
  await click('[title="Download episode"]');
  await p.getByRole("navigation").getByText("Downloads").click();
  await p.locator(".localPlay").nth(1).waitFor();
  await click('header [title="Settings"]');
  await p.locator(".storage").getByText("Use default").click();
  await p
    .locator(".storage")
    .getByText(/Lumora app data/)
    .waitFor();
  await p.getByRole("navigation").getByText("Downloads").click();
  const streams = playbackRequests().length;
  await click('.localPlay[title="Play New series"]');
  await p.waitForFunction(
    () => document.querySelector("video")?.currentTime > 2.2,
  );
  await click('[title="Back to library"]');
  await p.locator(".player").waitFor({ state: "detached" });
  offline = true;
  await p.reload();
  await click(".empty .primary");
  await click('.localPlay[title="Play Local test"]');
  await p.waitForFunction(
    () => document.querySelector("video")?.videoHeight > 0,
  );
  await p.locator("video").evaluate((v) => (v.currentTime = 6));
  await p.waitForFunction(
    () => document.querySelector("video")?.currentTime > 6.1,
  );
  await click('[title="Subtitles"]');
  await p.getByLabel("Subtitle track").selectOption("2");
  await p.waitForFunction(
    () => document.querySelector("track")?.readyState === 2,
  );
  await click('[title="Back to library"]');
  await p.locator(".player").waitFor({ state: "detached" });
  assert.equal(playbackRequests().length, streams);
  await p
    .getByText(/Waiting to sync/)
    .first()
    .waitFor();
  await p.reload();
  await click(".empty .primary");
  await click('.localPlay[title="Play Local test"]');
  await p.waitForFunction(
    () => document.querySelector("video")?.currentTime > 6,
  );
  assert.equal(playbackRequests().length, streams);
  await click('[title="Back to library"]');
  await p.locator(".player").waitFor({ state: "detached" });
  offline = false;
  const mark = log.length;
  await click('[title="Refresh"]');
  await p.waitForFunction(
    () =>
      !Object.keys(localStorage).some((k) => k.startsWith("lumora.resume.")),
  );
  assert(
    log
      .slice(mark)
      .some(
        (v) => v.path.endsWith("/Stopped") && v.body.PositionTicks >= 60000000,
      ),
  );
  await click('[title="Remove download"]');
  await click(".downloads .primary");
  await p.locator(".localPlay").nth(1).waitFor({ state: "detached" });
  console.log(
    "Permission denial, retry, cancellation, episode and movie downloads, local-first playback, offline restore, seeking, captions, sync and removal passed",
  );
  await click('header [title="Settings"]');
  assert.equal(
    await p.getByText("Server management", { exact: true }).count(),
    0,
  );
  const music = () =>
    p.locator("nav").getByText("Music", { exact: true }).click();
  await music();
  await click(".musicRail button");
  await click(".albumHead .primary");
  await p.locator('[title="Pause music"]').waitFor();
  await click('[title="Next track"]');
  await p.locator(".musicBar").getByText("The long way").waitFor();
  await p.locator('[title="Pause music"]').waitFor();
  assert(log.some((r) => r.path === "/Audio/song1/stream.mp3"));
  await click('[title="Expand artwork"]');
  await click('[title="Collapse artwork"]');
  await click('[title="Add to queue"]');
  await click('[title="Play queue"]');
  assert.equal(await p.locator(".musicQueue>div").count(), 4);
  await click('[title="Remove from queue"]');
  await click('[title="Close queue"]');
  await click('[title="Shuffle"]');
  await click('[title="Repeat off"]');
  await click('[title="Add to playlist"]');
  await p.getByLabel("New playlist name").fill("Test playlist");
  await click(".playlistDialog .primary");
  await p.locator("dialog").waitFor({ state: "detached" });
  assert(log.some((r) => r.path === "/Playlists" && r.body.IsPublic === false));
  await p.locator("nav").getByText("Playlists").click();
  await p.locator(".albumGrid").getByText("Road trip").waitFor();
  assert.equal(await p.locator(".albumGrid button").count(), 1);
  await click(".albumGrid button");
  await p.locator(".songMain").first().waitFor();
  assert.match(await p.locator(".songMain").first().innerText(), /After hours/);
  await p.locator(".search input").fill("light");
  await p.getByText(/Results for/).waitFor();
  await p.locator(".music .songMain").first().waitFor();
  await p.locator("nav").getByText("Songs", { exact: true }).click();
  await click(".musicActions .secondary");
  await click('[title="Play queue"]');
  await p.locator(".musicQueue>div").nth(94).waitFor({ state: "attached" });
  assert.equal(await p.locator(".musicQueue>div").count(), 95);
  await click('[title="Close queue"]');
  await click("nav .links button");
  await p.locator('[title="Pause music"]').waitFor();
  await click(".hero .primary");
  await p.locator(".player").waitFor();
  await p.locator('[title="Play music"]').waitFor({ state: "attached" });
  await click('[title="Back to library"]');
  await p.locator('[title="Play music"]').waitFor();
  await click('[title="Stop music and clear queue"]');
  await p.locator(".musicBar").waitFor({ state: "detached" });
  console.log(
    "Music discovery, direct play, audio fallback, artwork, queue, playlists, search and navigation passed",
  );
  const navTo = (title) =>
    p.locator("nav").getByText(title, { exact: true }).click();
  await navTo("Playlists");
  await p.locator(".albumGrid").getByText("Film night").waitFor();
  await p.locator(".albumGrid").getByText("Road trip").click();
  await p.locator(".songMain").first().waitFor();
  assert.equal(await p.locator(".songMain").count(), 3);
  assert.match(await p.locator(".songMain").first().innerText(), /After hours/);
  await click('[title="Go back"]');
  await p.locator(".albumGrid").getByText("Film night").click();
  await p.locator(".videoRow").nth(1).waitFor();
  await click(".albumHead .primary");
  await p.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
  );
  await click('[title="Playlist"]');
  await p.locator(".queueEntry.current").getByText(/Pilot/).waitFor();
  assert.match(await p.locator(".queueEntry").nth(1).innerText(), /Local test/);
  await click('[title="Close options"]');
  await click('[title="Next video"]');
  await p.locator(".player").getByText("Local test", { exact: true }).waitFor();
  await click('[title="Back to library"]');
  console.log("Combined playlist navigation and episode-to-movie queue passed");
  testDates = true;
  watchRows = true;
  await navTo("Home");
  await click('[title="Refresh"]');
  const rail = (t) => p.locator(".shelf").filter({ hasText: t });
  const menuAction = async (loc, action) => {
    await loc.locator(".caption").first().click({ button: "right" });
    await p
      .locator(".videoMenu:popover-open")
      .getByText(action, { exact: true })
      .click();
  };
  const watching = rail("Continue watching");
  await watching.getByText("Fresh series", { exact: true }).waitFor();
  assert.equal(await watching.locator(".caption").count(), 2);
  assert.match(
    await watching.locator(".caption").first().innerText(),
    /Fresh series/,
  );
  assert.equal(await rail("Up next").count(), 0);
  await click('header [title="Settings"]');
  const expiry = p.getByLabel("Continue watching · Hide after");
  assert.equal(await expiry.inputValue(), "12");
  await expiry.selectOption("0");
  await navTo("Home");
  assert.equal(
    await p.locator("nav").getByText("Continue watching").count(),
    0,
  );
  await watching.getByText("Show all", { exact: true }).click();
  await p.locator(".grid").getByText("Older movie", { exact: true }).waitFor();
  assert.equal(await p.locator(".grid .caption").count(), 3);
  testDates = false;
  await click('header [title="Settings"]');
  assert.equal(await expiry.inputValue(), "0");
  await expiry.selectOption("12");
  await navTo("Home");
  await watching
    .getByText("Fresh series", { exact: true })
    .waitFor({ state: "detached" });
  console.log(
    "Merged watch activity, duplicate handling, ordering and expiry settings passed",
  );
  await menuAction(rail("Continue watching"), "Remove from Continue watching");
  await p.getByText(/Row removal requires/).waitFor();
  assert.equal(await rail("Continue watching").count(), 1);
  rowPlugin = true;
  await menuAction(rail("Continue watching"), "Remove from Continue watching");
  await rail("Continue watching").waitFor({ state: "detached" });
  assert.equal(hidden.size, 2);
  assert(!log.some((r) => r.path.startsWith("/UserPlayedItems/")));
  hidden.clear();
  await click('[title="Refresh"]');
  await watching.getByText("Show all", { exact: true }).click();
  await menuAction(p.locator(".grid"), "Mark watched");
  await p.locator(".grid .watched").waitFor();
  assert(
    log.some(
      (r) => r.path === "/UserPlayedItems/episode1" && r.method === "POST",
    ),
  );
  await navTo("Series");
  await click(".caption");
  await p.getByLabel("Season", { exact: true }).selectOption("2");
  await p.getByText("Mark season watched", { exact: true }).click();
  await p.getByText("Mark season unwatched", { exact: true }).waitFor();
  assert.equal(await p.getByLabel("Season", { exact: true }).inputValue(), "2");
  assert(!log.some((r) => r.path === "/UserPlayedItems/season1"));
  await p.getByText("Mark season unwatched", { exact: true }).click();
  await p.getByText("Mark season watched", { exact: true }).waitFor();
  await p.getByText("Mark series watched", { exact: true }).click();
  await p.getByText("Mark series unwatched", { exact: true }).click();
  await p.getByText("Mark series watched", { exact: true }).waitFor();
  await navTo("Movies");
  await click(".caption");
  await p.getByText("Mark watched", { exact: true }).click();
  await p.getByText("Mark unwatched", { exact: true }).click();
  await p.getByText("Mark watched", { exact: true }).waitFor();
  for (const id of ["season2", "series", "abc"])
    assert.deepEqual(
      log
        .filter((x) => x.path === "/UserPlayedItems/" + id)
        .map((x) => x.method),
      ["POST", "DELETE"],
    );
  console.log(
    "Sidebar playlist, server row removal, missing plugin, episode, season, series and movie status passed",
  );
  admin = true;
  await click('[title="Refresh"]');
  await click('header [title="Settings"]');
  await p.getByText("Server management", { exact: true }).click();
  await p.getByRole("button", { name: "Libraries", exact: true }).click();
  await click(".adminActions .secondary");
  await click(".adminDialog .primary");
  await p.locator("dialog").waitFor({ state: "detached" });
  assert(log.some((r) => r.path === "/Items/films/Refresh"));
  await p.getByText("Scheduled tasks").click();
  await p.getByText("Run task").click();
  admin = false;
  await click(".adminDialog .primary");
  await p.getByText("Administrator access required.").waitFor();
  assert(!log.some((r) => r.path === "/ScheduledTasks/Running/t1"));
  await click('.adminDialog [title="Close"]');
  await click('[title="Refresh"]');
  await click('header [title="Settings"]');
  console.log(
    "Admin visibility, confirmed library scan and revoked access passed",
  );
  await p.locator(".account").getByText("Sign out").click();
  await p.locator("form").waitFor();
  assert(log.some((v) => v.path === "/Sessions/Logout"));
  console.log(
    "Login, restore, favorite, range requests, resume, sync and logout passed",
  );
}
try {
  await run();
} catch (err) {
  console.error(log.slice(-14).map((v) => v.path));
  console.error((await p?.locator("body").innerText())?.slice(0, 320));
  throw err;
} finally {
  await b?.close();
  app.kill();
  server.closeAllConnections();
  server.close();
}
