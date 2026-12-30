import { tr, german } from "./i18n";
import { useEffect, useRef, useState, RefObject } from "react";
import { api, Session, ticks } from "./client";
import { SkipForward } from "lucide-react";

const names = {
  Intro: "Intro",
  Recap: "Recap",
  Outro: "Credits",
  Preview: "Preview",
  Commercial: "Commercial",
};
type Kind = keyof typeof names;
type Row = { Type: Kind; StartTicks: number; EndTicks: number };
type Mode = "Off" | "Button" | "Auto";
type Prefs = Record<Kind, Mode>;
const kinds = Object.keys(names) as Kind[];
function readModes() {
  return Object.fromEntries(
    kinds.map((kind) => [
      kind,
      localStorage.getItem("segment." + kind) || "Button",
    ]),
  ) as Prefs;
}
export function useSkipPreferences() {
  const [modes, save] = useState(readModes);
  return {
    modes,
    change: (k: Kind, m: Mode) => {
      save({ ...modes, [k]: m });
      localStorage.setItem("segment." + k, m);
    },
  };
}
export function useSegments(s: Session, id: string) {
  const [rows, set] = useState<Row[] | null>(null);
  const preferences = useSkipPreferences();
  useEffect(() => {
    let alive = true;
    if (s.demo) {
      set([
        { Type: "Intro", StartTicks: 0, EndTicks: 5 * ticks },
        { Type: "Outro", StartTicks: 12 * ticks, EndTicks: 15 * ticks },
      ]);
      return;
    }
    api<{ Items: Row[] }>(s, "/MediaSegments/" + id)
      .then((response) => {
        if (alive)
          set(
            (response?.Items || [])
              .filter(
                (r) =>
                  r &&
                  kinds.includes(r.Type) &&
                  Number.isFinite(r.StartTicks) &&
                  Number.isFinite(r.EndTicks) &&
                  r.StartTicks >= 0 &&
                  r.EndTicks > r.StartTicks,
              )
              .sort((a, b) => a.StartTicks - b.StartTicks),
          );
      })
      .catch(() => {
        if (alive) set([]);
      });
    return () => {
      alive = false;
    };
  }, [s, id]);
  return {
    rows,
    ...preferences,
  };
}
export function SkipSettings({
  rows,
  modes,
  change,
}: ReturnType<typeof useSkipPreferences> & { rows?: Row[] | null }) {
  return (
    <div className="skipping">
      {kinds.map((k) => (
        <div key={k}>
          <span>{tr(names[k])}</span>
          <div className="choices" role="group" aria-label={tr(names[k])}>
            {(["Off", "Button", "Auto"] as const).map((m) => (
              <button
                key={m}
                aria-pressed={modes[k] === m}
                onClick={() => change(k, m)}
              >
                {tr(m)}
              </button>
            ))}
          </div>
        </div>
      ))}
      <p>
        {rows === undefined
          ? tr(
              "Button shows a skip prompt. Auto skips the segment once, so you can rewind to watch it.",
            )
          : !rows
            ? tr("Checking for segments…")
            : rows.length
              ? tr("Detected here · ") +
                [...new Set(rows.map((r) => tr(names[r.Type])))].join(", ")
              : tr(
                  "No segments found for this title. These preferences apply when Jellyfin provides timestamps.",
                )}
      </p>
    </div>
  );
}
export function SkipPrompt({
  together,
  segments,
  video,
  time,
  duration,
  hidden,
  ready,
  seek,
}: {
  segments: ReturnType<typeof useSegments>;
  video: RefObject<
    Pick<HTMLVideoElement, "currentTime" | "paused" | "seeking">
  >;
  time: number;
  duration: number;
  hidden: boolean;
  together?: boolean;
  ready: boolean;
  seek: (t: number) => void;
}) {
  const used = useRef(new Set<Row>());
  const row = segments.rows?.find(
    (r) =>
      segments.modes[r.Type] !== "Off" &&
      time >= r.StartTicks / ticks &&
      time < r.EndTicks / ticks &&
      r.StartTicks / ticks < duration,
  );
  const end = row ? Math.min(row.EndTicks / ticks, duration) : 0;
  const auto =
    !together &&
    row &&
    segments.modes[row.Type] === "Auto" &&
    !used.current.has(row);
  useEffect(() => {
    const v = video.current;
    if (
      !ready ||
      !row ||
      !auto ||
      v.paused ||
      v.seeking ||
      v.currentTime < row.StartTicks / ticks ||
      v.currentTime >= end
    )
      return;
    // Let the viewer rewind and watch a previously skipped scene.
    used.current.add(row);
    seek(end);
  });
  if (!row || hidden || !ready || auto) return null;
  return (
    <button className="skipPrompt" onClick={() => seek(end)}>
      <SkipForward />
      {german()
        ? tr(names[row.Type]) + " überspringen"
        : "Skip " + names[row.Type].toLowerCase()}
    </button>
  );
}
