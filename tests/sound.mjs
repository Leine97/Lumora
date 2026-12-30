import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";
const s = await createServer({
  server: { host: "127.0.0.1", port: 0 },
  configFile: false,
});
await s.listen();
const b = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
try {
  const p = await b.newPage();
  await p.goto(s.resolvedUrls.local[0]);
  const results = await p.evaluate(async () => {
    const { videoAudio } = await import("/src/Sound.tsx");
    // Render actual Web Audio filters offline with the same three signals as the VLC test.
    let data = [];
    for (const dialogue of [false, true])
      for (const night of [false, true]) {
        const ctx = new OfflineAudioContext(1, 115200, 48000);
        const buf = ctx.createBuffer(1, 115200, 48000),
          arr = buf.getChannelData(0);
        for (let i = 0; i < arr.length; i++)
          arr[i] =
            (i < 76800 ? 0.03 : 0.56) *
            Math.sin((2 * Math.PI * (i < 38400 ? 100 : 2000) * i) / 48000);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        ctx.createMediaElementSource = () => src;
        ctx.resume = async () => {};
        window.AudioContext = function () {
          return ctx;
        };
        const audio = videoAudio(document.createElement("video"));
        audio.apply({ dialogue, night });
        src.start();
        const out = (await ctx.startRendering()).getChannelData(0);
        data.push({
          dialogue,
          night,
          db: [0, 38400, 76800].map((j) =>
            (
              10 *
              Math.log10(
                out.slice(j + 24000, j + 36000).reduce((a, v) => a + v * v, 0) /
                  12000,
              )
            ).toFixed(1),
          ),
        });
      }
    return data;
  });
  for (const { dialogue, night, db } of results) {
    const [bass, voice, loud] = db.map(Number);
    console.log({ dialogue, night, bass, voice, loud });
    assert.ok(dialogue ? voice - bass > 6 : Math.abs(voice - bass) < 1);
    assert.ok(
      night
        ? loud - voice < 17 && voice > -30 && loud < -12
        : loud - voice > 23,
    );
  }
} finally {
  await b.close();
  await s.close();
}
