import { tr } from "./i18n";
import { useState } from "react";
export type Sound = { dialogue: boolean; night: boolean };
export const readSound = (): Sound => ({
  dialogue: localStorage.dialogue === "on",
  night: localStorage.night === "on",
});
export function SoundSettings({ change }: { change?: (s: Sound) => void }) {
  const [sound, set] = useState(readSound);
  return (
    <div className="soundPrefs">
      {(["dialogue", "night"] as const).map((key) => (
        <button
          type="button"
          key={key}
          role="switch"
          aria-checked={sound[key]}
          onClick={() => {
            const value = { ...sound, [key]: !sound[key] };
            localStorage[key] = value[key] ? "on" : "off";
            set(value);
            change?.(value);
          }}
        >
          <span>
            <b>
              {tr(key === "dialogue" ? "Dialogue enhancement" : "Night mode")}
            </b>
            <small>
              {tr(
                key === "dialogue"
                  ? "Bring voices forward in the mix."
                  : "Soften loud peaks and lift quiet sounds.",
              )}
            </small>
          </span>
          <i />
        </button>
      ))}
    </div>
  );
}
// One source node per video element, even when changing HLS streams.
export function videoAudio(video: HTMLVideoElement) {
  const ctx = new AudioContext();
  const src = ctx.createMediaElementSource(video);
  const sync = ctx.createDelay(1);
  const voice = ctx.createBiquadFilter(),
    bass = ctx.createBiquadFilter(),
    dynamics = ctx.createDynamicsCompressor(),
    gain = ctx.createGain();
  voice.type = "peaking";
  voice.frequency.value = 2200;
  voice.Q.value = 0.8;
  bass.type = "lowshelf";
  bass.frequency.value = 300;
  dynamics.threshold.value = -24;
  dynamics.ratio.value = 5;
  dynamics.attack.value = 0.005;
  dynamics.release.value = 0.28;
  dynamics.knee.value = 10;
  // Chromium applies makeup gain inside DynamicsCompressorNode.
  // Trim it back so loud peaks get quieter when night mode is enabled.
  gain.gain.value = 0.6;
  src.connect(sync).connect(bass).connect(voice);
  const route = () => {
    const sink = ctx as AudioContext & {
      setSinkId?: (s: string) => Promise<void>;
    };
    void sink.setSinkId?.(video.sinkId || "").catch(() => {});
  };
  route();
  video.addEventListener("sinkchange", route);
  const resume = () => {
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  };
  video.addEventListener("playing", resume);
  return {
    delay(ms: number) {
      sync.delayTime.value = Math.max(0, ms) / 1000;
    },
    apply(s: Sound) {
      resume();
      voice.gain.value = s.dialogue ? 3 : 0;
      bass.gain.value = s.dialogue ? -7 : 0;
      voice.disconnect();
      dynamics.disconnect();
      gain.disconnect();
      if (s.night)
        voice.connect(dynamics).connect(gain).connect(ctx.destination);
      else voice.connect(ctx.destination);
      route();
    },
    close() {
      video.removeEventListener("sinkchange", route);
      video.removeEventListener("playing", resume);
      void ctx.close();
    },
  };
}
