import { tr } from "./i18n";
import { useEffect, useState } from "react";
import {
  Film,
  Music2,
  Play,
  Shuffle,
  LoaderCircle,
  ListVideo,
} from "lucide-react";
import {
  Item,
  Session,
  list,
  art,
  episode,
  seconds,
  length,
  progress,
} from "./client";
import { Sleeve } from "./MusicPlayer";
import { playlistQuery } from "./MusicLibrary";
import "./playlists.css";

type Props = {
  mediaMenu: (
    e: React.MouseEvent,
    target: { i: Item; open?: () => void; start?: () => void },
  ) => void;
  s: Session;
  selected?: Item;
  refresh: number;
  search: string;
  open: (item: Item) => void;
  play: (items: Item[], index: number) => void;
  data: (item: Item) => Item;
};
function shuffled(items: Item[]) {
  const copy = items.slice();
  for (let n = copy.length - 1; n > 0; n--) {
    const k = Math.floor(Math.random() * (n + 1));
    [copy[n], copy[k]] = [copy[k], copy[n]];
  }
  return copy;
}
export function Playlists({
  mediaMenu,
  s,
  selected,
  refresh,
  search,
  open,
  play,
  data,
}: Props) {
  const [items, set] = useState<Item[]>([]),
    [busy, wait] = useState(true),
    [error, fail] = useState(""),
    [retry, reload] = useState(0);
  useEffect(() => {
    let alive = true;
    set([]);
    wait(true);
    fail("");
    async function load() {
      const rows: Item[] = [];
      const path = selected ? "/Playlists/" + selected.Id + "/Items" : "/Items";
      while (alive) {
        const result = await list(s, path, {
          ...(!selected ? playlistQuery : {}),
          startIndex: rows.length,
          limit: rows.length ? 300 : 48,
        });
        if (!alive) return;
        rows.push(...result.items);
        set(rows.slice());
        if (!result.items.length || rows.length >= result.total) break;
      }
    }
    void load()
      .catch((e) => {
        if (alive) fail(String(e));
      })
      .finally(() => {
        if (alive) wait(false);
      });
    return () => {
      alive = false;
    };
  }, [s, selected?.Id, refresh, retry]);
  const filter = search.trim().toLowerCase();
  const matches = (i: Item) =>
    !filter || [i.Name, i.SeriesName].join(" ").toLowerCase().includes(filter);
  const shown = items.filter(matches);
  const videos = items.filter(
    (i) =>
      i.MediaType === "Video" ||
      ["Movie", "Episode", "MusicVideo", "Video"].includes(i.Type),
  );
  const entries = videos.map(data);
  return (
    <div className="playlistPage">
      {selected ? (
        <section className="albumHead">
          <Sleeve s={s} i={selected} size={500} />
          <div>
            <small>
              <ListVideo />
              {tr("VIDEO PLAYLIST")}
            </small>
            <h1>{selected.Name}</h1>
            {!busy && !error && (
              <p>
                {entries.length}{" "}
                {entries.length === 1 ? tr("video") : tr("videos")}
                {entries.length > 0 &&
                  " · " + length(entries.reduce((n, i) => n + seconds(i), 0))}
              </p>
            )}
            {!!entries.length && (
              <div>
                <button className="primary" onClick={() => play(entries, 0)}>
                  <Play fill="currentColor" />
                  {tr("Play all")}
                </button>
                <button
                  className="secondary"
                  onClick={() => play(shuffled(entries), 0)}
                >
                  <Shuffle />
                  {tr("Shuffle")}
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <h1>{tr("Playlists")}</h1>
      )}
      {busy && !items.length ? (
        <LoaderCircle className="spin" />
      ) : error ? (
        <p role="alert">
          {tr(error)}{" "}
          <button onClick={() => reload((v) => v + 1)}>{tr("Retry")}</button>
        </p>
      ) : !shown.length ? (
        <div className="empty">
          <ListVideo />
          {filter
            ? tr("No matching results.")
            : selected
              ? tr("This playlist is empty.")
              : tr("No playlists yet.")}
        </div>
      ) : !selected ? (
        <div className="albumGrid">
          {shown.map((i) => (
            <button
              key={i.Id}
              onContextMenu={(e) => mediaMenu(e, { i, open: () => open(i) })}
              onClick={() => open(i)}
            >
              <Sleeve s={s} i={i} />
              <b>{i.Name}</b>
              <p>
                {i.MediaType === "Audio" ? (
                  <>
                    <Music2 />
                    {tr("Music")}
                  </>
                ) : i.MediaType === "Video" ? (
                  <>
                    <Film />
                    Video
                  </>
                ) : (
                  <>
                    <ListVideo />
                    Playlist
                  </>
                )}
                {i.ChildCount != null && " · " + i.ChildCount}
              </p>
            </button>
          ))}
        </div>
      ) : !entries.length ? (
        <p>{tr("No playable videos in this playlist.")}</p>
      ) : (
        entries.map(
          (i, n) =>
            matches(i) && (
              <button
                key={n}
                className="videoRow"
                onContextMenu={(e) =>
                  mediaMenu(e, { i, start: () => play(entries, n) })
                }
                onClick={() => play(entries, n)}
              >
                <span>{n + 1}</span>
                <div className="videoThumb">
                  <img alt="" src={art(s, i, true)} />
                  <Play fill="currentColor" />
                  {progress(i) > 0 && (
                    <i style={{ width: progress(i) + "%" }} />
                  )}
                </div>
                <div>
                  <b>{i.SeriesName || i.Name}</b>
                  <p>
                    {episode(i) ||
                      [i.ProductionYear, i.Type].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <time>{length(seconds(i))}</time>
              </button>
            ),
        )
      )}
    </div>
  );
}
