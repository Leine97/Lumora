import { Item, Session, query } from "./client";
import { read } from "./musicData";
import { connectOutput } from "./OutputSetting";
import { VlcMusic } from "./VlcMusic";

export const bands = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const presets: Record<string, number[]> = {
  Flat: bands.map(() => 0),
  "Bass boost": [5, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  Vocal: [-3, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  Rock: [4, 3, 2, 0, -2, -1, 1, 3, 4, 4],
  Acoustic: [2, 2, 1, 1, 0, 1, 2, 2, 1, 2],
};
export function source(
  s: Session,
  i: Item,
  session: string,
  local: boolean,
  rate: number,
) {
  if (local) return s.media + "/offline/" + i.Id + "/video";
  return (
    s.media +
    "/Audio/" +
    i.Id +
    (rate ? "/stream.mp3" : "/stream") +
    "?" +
    query({
      static: !rate,
      deviceId: s.device,
      playSessionId: session,
      ...(rate
        ? { audioCodec: "mp3", audioBitRate: rate * 1000, maxAudioChannels: 2 }
        : {}),
    })
  );
}
export function deck(s: Session, i: Item, warn: (e: unknown) => void) {
  if (s.vlc && !s.demo) {
    const audio = new VlcMusic(() => {
      const bands = read(s, "eq", presets.Flat);
      const gain = read(s, "normalize", false)
        ? Math.max(-24, Math.min(10, i.NormalizationGain || 0))
        : 0;
      return { bands, preamp: gain - Math.max(0, ...bands) };
    });
    window.addEventListener("musicEQ", audio.equalize);
    return {
      audio,
      ready: Promise.resolve(),
      release() {
        window.removeEventListener("musicEQ", audio.equalize);
        audio.dispose();
      },
    };
  }
  const audio = new Audio();
  audio.crossOrigin = "anonymous";
  const output = connectOutput(audio);
  let ctx:
    (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | undefined;
  let filters: BiquadFilterNode[] = [],
    gain: GainNode | undefined;
  function route() {
    if (ctx?.setSinkId) void ctx.setSinkId(audio.sinkId || "").catch(warn);
  }
  function apply() {
    const eq = read(s, "eq", presets.Flat),
      normalize = read(s, "normalize", false);
    if (!ctx && (eq.some(Boolean) || normalize)) {
      try {
        ctx = new AudioContext();
        if (!ctx.setSinkId && audio.sinkId) {
          void ctx.close();
          ctx = undefined;
          warn("Equalizer requires the default output on this device.");
          return;
        }
        route();
        gain = ctx.createGain();
        filters = bands.map((hz) => {
          const b = ctx!.createBiquadFilter();
          b.type = "peaking";
          b.frequency.value = hz;
          b.Q.value = 1.35;
          return b;
        });
        const input = ctx.createMediaElementSource(audio);
        filters
          .reduce<AudioNode>((prev, b) => prev.connect(b), input)
          .connect(gain)
          .connect(ctx.destination);
      } catch (e) {
        warn(e);
        return;
      }
    }
    if (!ctx || !gain) return;
    filters.forEach((b, k) =>
      b.gain.setTargetAtTime(eq[k] || 0, ctx!.currentTime, 0.02),
    );
    const db =
      (normalize ? Math.max(-24, Math.min(10, i.NormalizationGain || 0)) : 0) -
      Math.max(0, ...eq);
    gain.gain.setTargetAtTime(10 ** (db / 20), ctx.currentTime, 0.02);
    if (ctx.state === "suspended") void ctx.resume().catch(warn);
  }
  audio.addEventListener("sinkchange", route);
  audio.addEventListener("play", apply);
  window.addEventListener("musicEQ", apply);
  return {
    audio,
    ready: output.ready,
    release() {
      output.release();
      window.removeEventListener("musicEQ", apply);
      audio.removeEventListener("play", apply);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      void ctx?.close();
    },
  };
}
