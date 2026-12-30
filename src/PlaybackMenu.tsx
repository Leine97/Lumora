import { SoundSettings, Sound } from "./Sound";
import { tr } from "./i18n";
import { compact, tv } from "./android";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronLeft,
  Check,
  X,
  Gauge,
  MonitorPlay,
  Moon,
  AudioLines,
  RotateCcw,
  Sun,
  Contrast,
  Blend,
  Droplets,
  Thermometer,
} from "lucide-react";
import { qualities } from "./PlayerTools";
import { Track } from "./client";
import { SkipSettings, useSegments } from "./Segments";

const adjustments = [
  { name: "Brightness", min: 40, max: 180, icon: Sun },
  { name: "Gamma", min: 50, max: 220, icon: Blend },
  { name: "Contrast", min: 40, max: 180, icon: Contrast },
  { name: "Saturation", min: 0, max: 200, icon: Droplets },
  { name: "Warmth", min: -50, max: 50, icon: Thermometer },
] as const;
type Parameter = (typeof adjustments)[number]["name"];
type Picture = Record<Parameter, number>;
const neutral: Picture = {
  Brightness: 100,
  Gamma: 100,
  Contrast: 100,
  Saturation: 100,
  Warmth: 0,
};
export function readPicture(): Picture {
  try {
    return {
      ...neutral,
      Brightness: +(localStorage.brightness || 100),
      ...JSON.parse(localStorage.picture || "{}"),
    };
  } catch {
    return neutral;
  }
}
export function pictureFilter(p: Picture) {
  return (
    [
      p.Gamma !== 100 || p.Warmth !== 0 ? "url(#toneCurve)" : "",
      p.Brightness !== 100 ? "brightness(" + p.Brightness + "%)" : "",
      p.Contrast !== 100 ? "contrast(" + p.Contrast + "%)" : "",
      p.Saturation !== 100 ? "saturate(" + p.Saturation + "%)" : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
}
export function ToneCurve({ picture: p }: { picture: Picture }) {
  const exponent = 100 / p.Gamma;
  return (
    <svg className="toneDefs" aria-hidden="true">
      <defs>
        <filter
          id="toneCurve"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feComponentTransfer>
            <feFuncR
              type="gamma"
              amplitude={1 + p.Warmth / 250}
              exponent={exponent}
              offset="0"
            />
            <feFuncG
              type="gamma"
              amplitude="1"
              exponent={exponent}
              offset="0"
            />
            <feFuncB
              type="gamma"
              amplitude={1 - p.Warmth / 250}
              exponent={exponent}
              offset="0"
            />
          </feComponentTransfer>
        </filter>
      </defs>
    </svg>
  );
}

type Props = {
  sleep: number;
  setSleep: (n: number) => void;
  framing: number;
  frame: (n: number) => void;
  sync: number;
  native: boolean;
  setSync: (n: number) => void;
  close: () => void;
  setSound: (s: Sound) => void;
  method: string;
  together: boolean;
  speed: number;
  rate: (n: number) => void;
  quality: number;
  setQuality: (n: number) => void;
  demo?: boolean;
  audio?: number;
  audios: Track[];
  setAudio: (n: number) => void;
  picture: Picture;
  setPicture: (v: Picture) => void;
  segments: ReturnType<typeof useSegments>;
};
const tabs = ["Playback", "Sound", "Picture", "Skipping"] as const;
export function PlaybackMenu(p: Props) {
  const [tab, go] = useState<(typeof tabs)[number]>("Playback");
  const [detail, choose] = useState<
    "Quality" | "Audio" | "Timer & framing" | null
  >(null);
  const menu = useRef<HTMLElement>(null);
  const previous = useRef(detail);
  useLayoutEffect(() => {
    if (!tv) return;
    const origin = previous.current;
    previous.current = detail;
    if (!origin && !detail) return;
    const selector =
      detail === "Timer & framing"
        ? ".watchTools select"
        : detail
          ? '.pickList [aria-pressed="true"]'
          : '[data-choice="' + origin + '"]';
    menu.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [detail]);
  const tracks = p.audios.map((t) => ({
    value: t.Index,
    label: t.DisplayTitle || t.Language || t.Codec || "Track " + t.Index,
  }));
  const q = qualities.find((q) => q.value === p.quality);
  const current = p.audio ?? tracks[0]?.value;
  const track = tracks.find((t) => t.value === current);
  const [page, setPage] = useState(0);
  const options = detail === "Quality" ? qualities : tracks;
  const audioPageSize = compact() ? 6 : Math.max(tracks.length, 1);
  const perPage = detail === "Audio" ? audioPageSize : qualities.length;
  const pages = Math.ceil(options.length / perPage);
  const start = Math.min(page, Math.max(0, pages - 1)) * perPage;
  function adjust(v: Picture) {
    localStorage.picture = JSON.stringify(v);
    p.setPicture(v);
  }
  return (
    <section
      ref={menu}
      className="options playback"
      aria-label={tr("Playback settings")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && detail) {
          e.stopPropagation();
          choose(null);
        }
      }}
    >
      <div className="menuHead">
        {detail ? (
          <button className="returnToMenu" onClick={() => choose(null)}>
            <ChevronLeft />
            {detail && tr(detail)}
          </button>
        ) : (
          <div className="menuTabs">
            {tabs.map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => go(t)}>
                {tr(t)}
              </button>
            ))}
          </div>
        )}
        <button title={tr("Close options")} onClick={p.close}>
          <X />
        </button>
      </div>
      {detail === "Timer & framing" ? (
        <div className="watchTools">
          <label>
            {tr("Sleep timer")}
            <select
              value={p.sleep}
              onChange={(e) => {
                const n = +e.target.value;
                p.setSleep(n > 0 ? Date.now() + n * 60000 : n);
              }}
            >
              <option value="0">{tr("Off")}</option>
              <option value="-1">{tr("End of video")}</option>
              {p.sleep > 0 && (
                <option disabled value={p.sleep}>
                  {tr("Pause at")}{" "}
                  {new Date(p.sleep).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </option>
              )}
              {[10, 15, 20, 30, 45, 60, 90, 120].map((n) => (
                <option key={n} value={n}>
                  {n} min
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("Black bars")}
            <select
              value={p.framing}
              onChange={(e) => p.frame(+e.target.value)}
            >
              <option value="0">{tr("Fit video")}</option>
              <option value="-2">{tr("Auto crop")}</option>
              <option value="-1">{tr("Fill screen")}</option>
              {[105, 110, 115, 120, 125, 133, 140, 150, 175, 200].map((n) => (
                <option value={n} key={n}>
                  Zoom · {n}%
                </option>
              ))}
            </select>
          </label>
          <small>
            {tr("Fill and zoom crop the edges without stretching the picture.")}
          </small>
        </div>
      ) : detail ? (
        <div className={"pickList" + (pages > 1 ? " paged" : "")}>
          {options.slice(start, start + perPage).map((opt) => (
            <button
              key={opt.value}
              aria-pressed={
                opt.value === (detail === "Quality" ? p.quality : current)
              }
              onClick={() => {
                if (detail === "Quality") p.setQuality(opt.value);
                else if (opt.value !== current) p.setAudio(opt.value);
                choose(null);
              }}
            >
              <span>{detail === "Quality" ? tr(opt.label) : opt.label}</span>
              <Check />
            </button>
          ))}
          {pages > 1 && (
            <div className="pageTracks">
              <button
                disabled={!start}
                aria-label={tr("Previous tracks")}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </button>
              {1 + start / perPage} / {pages}
              <button
                disabled={start + perPage >= options.length}
                aria-label={tr("Next tracks")}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
      ) : tab === "Playback" ? (
        <div className="playChoices">
          <div className="rateGroup">
            <div className="speedHead">
              <Gauge />
              {tr("Playback speed")}
              <span>{p.speed}×</span>
            </div>
            <div
              role="group"
              aria-label={tr("Playback speed")}
              className="choices speeds"
            >
              {[0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2].map((n) => (
                <button
                  key={n}
                  aria-pressed={n === p.speed}
                  disabled={p.together}
                  onClick={() => p.rate(n)}
                >
                  {n}×
                </button>
              ))}
            </div>
          </div>
          <div className="streamChoices">
            {!p.demo && (
              <button
                className="preference"
                data-choice="Quality"
                onClick={() => {
                  setPage(0);
                  choose("Quality");
                }}
              >
                <MonitorPlay />
                <span>
                  {tr("Quality")}
                  <small>
                    {p.quality === 0 ? tr("Automatic") : tr(q?.label ?? "")}
                  </small>
                </span>
                <ChevronRight />
              </button>
            )}
            {track && (
              <button
                className="preference"
                data-choice="Audio"
                onClick={() => {
                  setPage(
                    Math.floor(
                      Math.max(
                        0,
                        tracks.findIndex((t) => t.value === current),
                      ) / audioPageSize,
                    ),
                  );
                  choose("Audio");
                }}
              >
                <AudioLines />
                <span>
                  {tr("Audio")}
                  <small>{track.label}</small>
                </span>
                <ChevronRight />
              </button>
            )}
          </div>
          <div className="streamStatus">
            <i />
            {tr(p.method)}
            <button
              className="timerChoice"
              data-choice="Timer & framing"
              onClick={() => choose("Timer & framing")}
            >
              <Moon />
              {tr(p.sleep ? "Timer on" : "Timer & framing")}
            </button>
          </div>
        </div>
      ) : tab === "Sound" ? (
        <>
          <SoundSettings change={p.setSound} />
          <div className="syncRow">
            <div>
              <b>{tr("Audio delay")}</b>
              <button onClick={() => p.setSync(0)}>
                {p.sync > 0 ? "+" : ""}
                {p.sync} ms · {tr("Reset")}
              </button>
            </div>
            <input
              aria-label={tr("Audio delay")}
              type="range"
              min={p.native ? -1000 : 0}
              max={1000}
              step={25}
              value={p.sync}
              onChange={(e) => p.setSync(+e.target.value)}
            />
            <small>
              {tr(
                p.native
                  ? "Negative plays audio earlier. Positive plays it later."
                  : "Earlier audio requires direct play.",
              )}
            </small>
          </div>
        </>
      ) : tab === "Picture" ? (
        <div className="pictureTools">
          {adjustments.map(({ name, min, max, icon: Icon }) => {
            const value = p.picture[name];
            return (
              <label key={name}>
                <Icon />
                <span>{tr(name)}</span>
                <input
                  aria-label={tr(name)}
                  type="range"
                  min={min}
                  max={max}
                  value={value}
                  onChange={(e) =>
                    adjust({ ...p.picture, [name]: +e.target.value })
                  }
                  style={{
                    background:
                      "linear-gradient(to right,var(--accent) " +
                      (100 * (value - min)) / (max - min) +
                      "%,#ffffff24 0)",
                  }}
                />
                <output>
                  {name === "Gamma"
                    ? (value / 100).toFixed(2)
                    : name === "Warmth"
                      ? value
                      : value + "%"}
                </output>
              </label>
            );
          })}
          <button className="resetPicture" onClick={() => adjust(neutral)}>
            <RotateCcw />
            {tr("Reset picture")}
          </button>
        </div>
      ) : (
        <SkipSettings {...p.segments} />
      )}
    </section>
  );
}
