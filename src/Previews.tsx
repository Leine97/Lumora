import { useState, useEffect, useRef } from "react";
import { Play, Film, X, SkipForward } from "lucide-react";
import { api, art, clock, Item, Session, ticks, TileInfo } from "./client";
import { tr } from "./i18n";

export function usePreviewData(
  s: Session,
  entry: Item,
  source?: string,
  saved?: Item,
) {
  const [details, set] = useState<Item>();
  useEffect(() => {
    let active = true;
    if (!s.demo && navigator.onLine) {
      void api<Item>(s, "/Items/" + entry.Id, { fields: "Chapters,Trickplay" })
        .then((result) => {
          if (active && result?.Id === entry.Id) set(result);
        })
        .catch(() => {
          /* Older servers and offline playback still have time seeking. */
        });
    }
    return () => {
      active = false;
    };
  }, [entry.Id]);
  const chapters = details?.Chapters ?? saved?.Chapters ?? entry.Chapters ?? [];
  const manifest = details?.Trickplay ?? entry.Trickplay ?? {};
  const norm = (id: string) => id.replaceAll("-", "").toLowerCase();
  const id =
    Object.keys(manifest).find((id) => norm(id) === norm(source || entry.Id)) ??
    (!source || source === entry.Id ? Object.keys(manifest)[0] : undefined);
  const tile =
    id &&
    Object.values(manifest[id] || {})
      .filter(
        (t) =>
          t.Width > 0 &&
          t.Height > 0 &&
          t.Interval > 0 &&
          t.TileWidth > 0 &&
          t.TileHeight > 0 &&
          t.ThumbnailCount > 0,
      )
      .sort((a, b) => Math.abs(a.Width - 240) - Math.abs(b.Width - 240))[0];
  return { s, entry, chapters, source: id, tile: tile || undefined };
}
type Data = ReturnType<typeof usePreviewData>;
function cell(t: TileInfo, time: number) {
  const n = Math.max(
    0,
    Math.min(t.ThumbnailCount - 1, Math.floor((time * 1000) / t.Interval)),
  );
  const size = t.TileWidth * t.TileHeight;
  return {
    sheet: Math.floor(n / size),
    col: n % t.TileWidth,
    row: Math.floor((n % size) / t.TileWidth),
  };
}
function chapterAt(d: Data, t: number) {
  let index = -1;
  d.chapters.forEach((v, n) => {
    if (v.StartPositionTicks <= t * ticks) index = n;
  });
  return index;
}
function name(d: Data, n: number) {
  return d.chapters[n]?.Name || tr("Chapter") + " " + (n + 1);
}
function Frame({
  d,
  time,
  n,
  chapter = false,
}: {
  d: Data;
  time: number;
  n: number;
  chapter?: boolean;
}) {
  const { tile, s, entry, source } = d;
  const tag = d.chapters[n]?.ImageTag;
  const image = tag
    ? s.media +
      "/Items/" +
      entry.Id +
      "/Images/Chapter/" +
      n +
      "?maxWidth=360&tag=" +
      encodeURIComponent(tag)
    : "";
  const pos = tile && cell(tile, time);
  const sheet =
    pos &&
    tile &&
    s.media +
      "/Videos/" +
      entry.Id +
      "/Trickplay/" +
      tile.Width +
      "/" +
      pos.sheet +
      ".jpg?mediaSourceId=" +
      encodeURIComponent(source || entry.Id);
  const [failed, fail] = useState<Set<string>>(new Set());
  const url =
    chapter && image && !failed.has(image)
      ? image
      : sheet && !failed.has(sheet)
        ? sheet
        : image && !failed.has(image)
          ? image
          : "";
  if (!url)
    return chapter ? (
      <span className="storyFrame">
        <Film />
      </span>
    ) : null;
  const sprite = url === sheet && tile && pos;
  return (
    <span className="storyFrame">
      <img
        loading={chapter ? "lazy" : "eager"}
        alt=""
        src={url}
        onError={() => fail((old) => new Set([...old, url]))}
        style={
          sprite && tile && pos
            ? {
                width: tile.TileWidth * 100 + "%",
                height: tile.TileHeight * 100 + "%",
                left: -pos.col * 100 + "%",
                top: -pos.row * 100 + "%",
              }
            : undefined
        }
      />
    </span>
  );
}
export function SeekPreview({
  d,
  time,
  x,
}: {
  d: Data;
  time: number;
  x: number;
}) {
  const n = chapterAt(d, time);
  return (
    <span
      className="seekHint storyboard"
      style={{
        left: "clamp(min(105px, 42%), " + x + "px, max(58%, 100% - 105px))",
      }}
    >
      <Frame d={d} time={time} n={n} />
      <span>
        <b>{clock(time)}</b>
        {n >= 0 && <em>{name(d, n)}</em>}
      </span>
    </span>
  );
}
export function ChapterList({
  d,
  time,
  choose,
}: {
  d: Data;
  time: number;
  choose: (time: number) => void;
}) {
  const current = chapterAt(d, time);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="chapterList">
      {d.chapters.map(({ StartPositionTicks }, n) => {
        const t = StartPositionTicks / ticks;
        return (
          <button
            key={n}
            ref={current === n ? ref : null}
            aria-current={current === n}
            onClick={() => choose(t)}
          >
            <Frame d={d} n={n} time={t} chapter />
            <span>
              <small>
                {String(n + 1).padStart(2, "0")} · {clock(t)}
              </small>
              <b>{name(d, n)}</b>
            </span>
            {current === n && <Play fill="currentColor" />}
          </button>
        );
      })}
    </div>
  );
}
export function NextCard({
  s,
  item,
  remaining,
  countdown,
  play,
  cancel,
}: {
  s: Session;
  item: Item;
  remaining: number;
  countdown: number;
  play: () => void;
  cancel: () => void;
}) {
  return (
    <aside className="nextCard">
      <div>
        <img
          src={art(s, item, true)}
          alt=""
          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
        />
        <div>
          <small>
            {tr("Up next")} · {Math.ceil(remaining)}s
          </small>
          <b>{item.Name}</b>
          <span>
            {item.ParentIndexNumber != null &&
              "S" + item.ParentIndexNumber + " · E" + item.IndexNumber + "  "}
            {item.SeriesName}
          </span>
        </div>
      </div>
      <div>
        <button className="primary" onClick={play}>
          <SkipForward size={16} fill="currentColor" />
          {tr("Play now")}
        </button>
        <button className="secondary" onClick={cancel}>
          <X size={15} />
          {tr("Cancel")}
        </button>
      </div>
      <i style={{ width: Math.min(100, (remaining / countdown) * 100) + "%" }} />
    </aside>
  );
}
