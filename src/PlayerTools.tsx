import { tr } from "./i18n";
import { compact } from "./android";
import { useState, useEffect, useRef, RefObject } from "react";
import {
  Check,
  Heart,
  Play,
  AudioLines,
  Minus,
  Plus,
  ChevronDown,
} from "lucide-react";
import { Item, Session, art, seconds, length, progress } from "./client";

export const DIRECT_ONLY = -2;
export const qualities = [
  { value: 0, label: "Auto · prefer direct play" },
  { value: DIRECT_ONLY, label: "Force Direct Play" },
  { value: -1, label: "Force transcoding" },
  { value: 20, label: "Up to 1080p · 20 Mbps", height: 1080 },
  { value: 10, label: "Up to 1080p · 10 Mbps", height: 1080 },
  { value: 5, label: "Up to 720p · 5 Mbps", height: 720 },
  { value: 2, label: "Up to 480p · 2 Mbps", height: 480 },
  { value: 1, label: "Up to 360p · 1 Mbps", height: 360 },
];
export type EpisodeActions = {
  data: (i: Item) => Item;
  change: (i: Item, k: "IsFavorite" | "Played") => void;
};
export function EpisodeList({
  s,
  current,
  up,
  items,
  choose,
  data,
  change,
}: {
  s: Session;
  current: Item;
  up?: Item;
  items: Item[];
  choose: (i: Item) => void;
} & EpisodeActions) {
  const seasonOf = (e: Item) => e.ParentIndexNumber ?? 1;
  const [season, setSeason] = useState(seasonOf(current));
  const initialDetail = () =>
    compact() && window.innerWidth > window.innerHeight ? "" : current.Id;
  const [detail, expand] = useState(initialDetail);
  const active = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seasons = [...new Set(items.map(seasonOf))];
  const eps = items.filter((e) => seasonOf(e) === season).map(data);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    active.current?.scrollIntoView({ block: "center" });
  }, [season, items]);
  return (
    <>
      <div className="seasonLine">
        <select
          aria-label={tr("Season")}
          value={season}
          onChange={(e) => {
            setSeason(+e.target.value);
            expand(initialDetail());
          }}
        >
          {seasons.map((n) => (
            <option key={n} value={n}>
              {n ? tr("Season ") + n : tr("Specials")}
            </option>
          ))}
        </select>
        <span>
          {eps.length} {tr("episodes ·")}{" "}
          {length(eps.reduce((sum, e) => sum + seconds(e), 0))}
        </span>
      </div>
      <div className="queueList" ref={list}>
        {eps.map((e, n) => {
          const now = e.Id === current.Id,
            next = e.Id === up?.Id,
            played = e.UserData?.Played,
            fav = e.UserData?.IsFavorite;
          return (
            <div
              key={e.Id}
              ref={now ? active : null}
              className={"queueEntry" + (now ? " current" : "")}
              aria-current={now ? "true" : undefined}
            >
              <div className="queueLine">
                <button
                  className="queueTitle"
                  onClick={() => choose(e)}
                  title={now ? tr("Return to episode") : tr("Play ") + e.Name}
                >
                  {now ? <AudioLines /> : <span>{e.IndexNumber ?? n + 1}</span>}
                  <strong>{e.Name}</strong>
                  {(now || next) && (
                    <small>{now ? tr("Playing") : tr("Up next")}</small>
                  )}{" "}
                  {!now && <Play />}
                </button>
                <button
                  title={tr("Episode details")}
                  aria-expanded={detail === e.Id}
                  onClick={() => expand(e.Id === detail ? "" : e.Id)}
                >
                  <ChevronDown />
                </button>
                <button
                  className={played ? "on" : ""}
                  title={played ? tr("Mark unwatched") : tr("Mark watched")}
                  onClick={() => change(e, "Played")}
                >
                  <Check />
                </button>
                <button
                  className={fav ? "on" : ""}
                  title={
                    fav ? tr("Remove from favorites") : tr("Add to favorites")
                  }
                  onClick={() => change(e, "IsFavorite")}
                >
                  <Heart fill={fav ? "currentColor" : "none"} />
                </button>
              </div>
              {detail === e.Id && (
                <button className="queueInfo" onClick={() => choose(e)}>
                  <div>
                    <img src={art(s, e, true)} alt="" />
                    {!!progress(e) && (
                      <i style={{ width: progress(e) + "%" }} />
                    )}
                  </div>
                  <div>
                    <b>
                      {tr("Episode")} {e.IndexNumber ?? n + 1} ·{" "}
                      {length(seconds(e))}
                      {e.CommunityRating
                        ? " · ★ " + e.CommunityRating.toFixed(1)
                        : ""}
                    </b>
                    <p>{e.Overview}</p>
                  </div>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

export const standard = {
  color: "#ffffff",
  size: 100,
  location: 8,
  background: 35,
};
export function readStyle() {
  try {
    return {
      ...standard,
      ...JSON.parse(localStorage.captionStyle || "{}"),
    } as typeof standard;
  } catch {
    return standard;
  }
}
export function Slider({
  name,
  value,
  min,
  max,
  unit = "%",
  set,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  set: (n: number) => void;
}) {
  return (
    <label className="adjust">
      <span>
        {tr(name)}
        <output>
          {value}
          {unit}
        </output>
      </span>
      <input
        aria-label={tr(name)}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => set(+e.target.value)}
      />
    </label>
  );
}
export function CaptionStyle({
  style,
  save,
  delay,
  offset,
}: {
  style: typeof standard;
  save: (v: typeof standard) => void;
  delay: number;
  offset: (n: number) => void;
}) {
  function shift(n: number) {
    offset(Math.max(-30000, Math.min(30000, n)));
  }
  return (
    <>
      <div className="timing">
        {tr("Timing")}
        <div>
          <button
            title={tr("Earlier by 0.1 seconds")}
            onClick={() => shift(delay - 100)}
          >
            <Minus />
          </button>
          <button title={tr("Reset timing")} onClick={() => shift(0)}>
            {delay > 0 ? "+" : ""}
            {(delay / 1000).toFixed(1)} s
          </button>
          <button
            title={tr("Later by 0.1 seconds")}
            onClick={() => shift(delay + 100)}
          >
            <Plus />
          </button>
        </div>
      </div>
      <div className="palette">
        {tr("Color")}
        <div>
          {["#ffffff", "#ffdf57", "#9ceaff", "#9af4bf", "#ffb5ce"].map((c) => (
            <button
              key={c}
              title={c}
              aria-pressed={style.color === c}
              style={{ background: c }}
              onClick={() => save({ ...style, color: c })}
            >
              {style.color === c && <Check />}
            </button>
          ))}
          <input
            aria-label={tr("Custom color")}
            type="color"
            value={style.color}
            onChange={(e) => save({ ...style, color: e.target.value })}
          />
        </div>
      </div>
      <div className="captionSliders">
        <Slider
          name="Text size"
          min={60}
          max={180}
          value={style.size}
          set={(size) => save({ ...style, size })}
        />
        <Slider
          name="Height from bottom"
          min={2}
          max={90}
          value={style.location}
          set={(location) => save({ ...style, location })}
        />
        <Slider
          name="Background"
          min={0}
          max={100}
          value={style.background}
          set={(background) => save({ ...style, background })}
        />
      </div>
      <button
        className="resetLook"
        onClick={() => {
          save(standard);
          offset(0);
        }}
      >
        {tr("Reset subtitle settings")}
      </button>
    </>
  );
}

// Use Chromium's WebVTT parser. Keep text separate from the video filter and
// look up cues against the media clock so offset also works after seeking.
export function Captions({
  video,
  track,
  delay,
  style,
  preview,
  controls,
}: {
  video: RefObject<Pick<HTMLVideoElement, "currentTime" | "paused" | "seeking">>;
  track: RefObject<HTMLTrackElement | null>;
  delay: number;
  style: typeof standard;
  preview: boolean;
  controls: boolean;
}) {
  const [text, set] = useState("");
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const tt = el.track;
    tt.mode = "hidden";
    let cues: { startTime: number; endTime: number; text: string }[] = [],
      cursor = 0,
      last = -1,
      previous: string | undefined;
    function draw() {
      const time = video.current.currentTime - delay / 1000;
      if (time < last) cursor = 0;
      last = time;
      while (cursor < cues.length && cues[cursor].endTime <= time) cursor++;
      const lines = [];
      for (let j = cursor; j < cues.length && cues[j].startTime <= time; j++)
        if (cues[j].endTime > time) lines.push(cues[j].text);
      const next = lines.join("\n");
      if (next !== previous) {
        previous = next;
        set(next);
      }
    }
    function read() {
      cues = (Array.from(tt.cues ?? []) as VTTCue[]).map((c) => ({
        startTime: c.startTime,
        endTime: c.endTime,
        text: c.getCueAsHTML().textContent || "",
      }));
      cursor = 0;
      draw();
    }
    read();
    el.addEventListener("load", read);
    const id = setInterval(draw, 50);
    return () => {
      clearInterval(id);
      el.removeEventListener("load", read);
    };
  }, [delay, track, video]);
  if (!text && !preview) return null;
  return (
    <div
      className={"captions" + (preview ? " previewing" : "")}
      style={{
        bottom: "max(" + (controls ? 130 : 8) + "px, " + style.location + "%)",
        transform:
          "translateY(" + Math.max(0, (style.location - 50) * 2.25) + "%)",
        fontSize: "clamp(16px," + style.size * 0.036 + "vh,76px)",
        color: style.color,
      }}
    >
      <span
        style={{ background: "rgba(0,0,0," + style.background / 100 + ")" }}
      >
        {text || tr("Subtitle preview")}
      </span>
    </div>
  );
}
