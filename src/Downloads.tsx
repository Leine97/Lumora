import { tr } from "./i18n";
import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import {
  Download,
  Folder,
  Trash2,
  Play,
  X,
  RefreshCw,
  HardDrive,
  Check,
} from "lucide-react";
import {
  Session,
  Item,
  api,
  item,
  fullName,
  episode,
  progress,
  UserData,
} from "./client";
import "./downloads.css";

type Saved = {
  item: Item;
  size: number;
  available: boolean;
  cover: boolean;
  subtitles: number[];
};
type Catalog = { list: Saved[]; folder: string; custom: boolean };
type Job = { item: Item; size: number; total?: number; error?: string };
type Pending = { body: Record<string, unknown>; data: UserData };
const prefix = (s: Session) =>
  "lumora.resume." + JSON.stringify([s.server, s.user]) + ".";
const key = (s: Session, id: string) => prefix(s) + id;
export function pending(s: Session, id: string): Pending | null {
  try {
    return JSON.parse(localStorage.getItem(key(s, id)) || "null");
  } catch {
    return null;
  }
}
export function applyWatchState(
  s: Session,
  id: string,
  state: UserData,
  downloaded: boolean,
) {
  const k = key(s, id);
  localStorage.removeItem(k);
  if (downloaded || localStorage.getItem("saved." + k))
    localStorage.setItem("saved." + k, JSON.stringify(state));
}
export function remember(
  s: Session,
  id: string,
  body: Pending["body"],
  data: UserData,
) {
  const value = JSON.stringify({ body, data });
  localStorage.setItem(key(s, id), value);
  localStorage.setItem("saved." + key(s, id), JSON.stringify(data));
  return () => {
    if (localStorage.getItem(key(s, id)) === value)
      localStorage.removeItem(key(s, id));
  };
}
function bytes(n: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let u = 0;
  while (n >= 1024 && u < 4) {
    n /= 1024;
    u++;
  }
  return n.toFixed(u > 1 ? 1 : 0) + " " + units[u];
}

export function useDownloads(
  s: Session,
  warn: (e: unknown) => void,
  playing: boolean,
  refresh: number,
) {
  const [catalog, set] = useState<Catalog>({
    list: [],
    folder: "",
    custom: false,
  });
  const smartKey = "lumora.smart." + JSON.stringify([s.server, s.user]);
  const [ahead, setAhead] = useState(() => {
    const n = Number(localStorage.getItem(smartKey));
    return [1, 3, 5].includes(n) ? n : 0;
  });
  const [clean, setClean] = useState(
    () => localStorage.getItem(smartKey + ".clean") === "yes",
  );
  function smart(n: number) {
    localStorage.setItem(smartKey, String(n));
    setAhead(n);
    if (!n) for (const j of jobs) if (j.item.smartDownload) cancel(j.item.Id);
  }
  const [, redraw] = useState(0);
  const [jobs, queue] = useState<Job[]>([]);
  const active = useRef<{ id: string; cancelled: boolean } | undefined>(
    undefined,
  );
  const sync = useRef(false);
  const load = async (location?: string) => {
    const c = await invoke<Catalog>("downloads", {
      device: s.device,
      location,
    });
    set(c);
  };
  useEffect(() => {
    if (!s.demo) void load().catch(warn);
  }, [refresh]);
  useEffect(() => {
    if (s.demo || playing) return;
    let alive = true;
    async function flush() {
      if (sync.current) return;
      sync.current = true;
      try {
        for (const k of Object.keys(localStorage).filter((k) =>
          k.startsWith(prefix(s)),
        )) {
          if (!alive) break;
          const id = k.slice(prefix(s).length),
            raw = localStorage.getItem(k),
            saved = pending(s, id);
          if (!saved) continue;
          await api(s, "/Sessions/Playing/Stopped", {}, "POST", saved.body);
          if (localStorage.getItem(k) === raw) {
            localStorage.removeItem(k);
            if (alive) redraw((n) => n + 1);
          }
        }
      } catch {
        /* Retry when Jellyfin is reachable. */
      } finally {
        sync.current = false;
      }
    }
    void flush();
    const timer = setInterval(flush, 30000);
    window.addEventListener("online", flush);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", flush);
    };
  }, [playing, refresh]);
  function add(items: Item[]) {
    queue((old) => {
      const ids = new Set([
        ...catalog.list.map((v) => v.item.Id),
        ...old.map((v) => v.item.Id),
      ]);
      const result = [...old];
      for (const i of items)
        if (!ids.has(i.Id) && ["Movie", "Episode", "Audio"].includes(i.Type)) {
          ids.add(i.Id);
          result.push({ item: i, size: 0 });
        }
      return result;
    });
  }
  function drop(id: string) {
    queue((old) => old.filter((v) => v.item.Id !== id));
  }
  function cancel(id: string) {
    if (active.current?.id === id) {
      active.current.cancelled = true;
      void invoke("cancel_download", { id }).catch(warn);
    } else drop(id);
  }
  useEffect(() => {
    const job = jobs.find((v) => !v.error);
    if (!job || active.current) return;
    const id = job.item.Id;
    const run = { id, cancelled: false };
    active.current = run;
    redraw((n) => n + 1);
    function patch(v: Partial<Job>) {
      queue((old) => old.map((j) => (j.item.Id === id ? { ...j, ...v } : j)));
    }
    async function start(i: Item) {
      try {
        const full = await item(s, i);
        if (run.cancelled) return;
        const channel = new Channel<{ size: number; total: number }>();
        channel.onmessage = patch;
        // Keep only display and playback metadata. Jellyfin sources can contain sensitive URLs.
        const {
          Id,
          Type,
          Name,
          SeriesId,
          SeriesName,
          ParentIndexNumber,
          IndexNumber,
          RunTimeTicks,
          ProductionYear,
          UserData,
          MediaStreams,
        } = full;
        await invoke("download", {
          device: s.device,
          item: {
            Id,
            Type,
            Name,
            SeriesId,
            SeriesName,
            ParentIndexNumber,
            IndexNumber,
            RunTimeTicks,
            ProductionYear,
            UserData,
            ...(Type === "Audio"
              ? {
                  Artists: full.Artists,
                  ArtistItems: full.ArtistItems,
                  AlbumArtists: full.AlbumArtists,
                  AlbumArtist: full.AlbumArtist,
                  AlbumId: full.AlbumId,
                  Album: full.Album,
                  Genres: full.Genres,
                  Container: full.Container,
                  ImageTags: full.ImageTags,
                  NormalizationGain: full.NormalizationGain,
                  musicLibraryId: i.musicLibraryId,
                  autoMusic: i.autoMusic,
                }
              : {}),
            smartDownload: !!i.smartDownload,
            Chapters: full.Chapters?.map(
              ({ Name, StartPositionTicks, ImageTag }) => ({
                Name,
                StartPositionTicks,
                ImageTag,
              }),
            ),
            MediaStreams: MediaStreams?.map(
              ({
                Index,
                Type,
                DisplayTitle,
                Language,
                Codec,
                IsDefault,
                IsTextSubtitleStream,
              }) => ({
                Index,
                Type,
                DisplayTitle,
                Language,
                Codec,
                IsDefault,
                IsTextSubtitleStream,
              }),
            ),
          },
          progress: channel,
        });
        await load();
      } catch (e) {
        if (!run.cancelled) {
          patch({ error: String(e) });
          warn(e);
          return;
        }
      } finally {
        active.current = undefined;
        if (run.cancelled) drop(id);
      }
      if (!run.cancelled) drop(id);
    }
    void start(job.item);
  }, [jobs]);
  async function remove(id: string) {
    await invoke("remove_download", { device: s.device, id });
    localStorage.removeItem("saved." + key(s, id));
    await load();
  }
  return {
    ahead,
    smart,
    clean,
    cleanup: (value: boolean) => {
      setClean(value);
      localStorage.setItem(smartKey + ".clean", value ? "yes" : "no");
    },
    catalog,
    jobs,
    add,
    cancel,
    drop,
    remove,
    load,
    active: active.current?.id,
    s,
    warn,
  };
}
export type Store = ReturnType<typeof useDownloads>;
export function DownloadSettings({ d }: { d: Store }) {
  return (
    <section className="storage">
      <h2>
        <HardDrive />
        Downloads
      </h2>
      <section className="smartPrefs">
        <label className="check">
          <input
            type="checkbox"
            checked={!!d.ahead}
            onChange={(e) => d.smart(e.target.checked ? 3 : 0)}
          />
          {tr("Smart downloads")}
        </label>
        {d.ahead > 0 && (
          <>
            <label>
              {tr("Keep ahead")}
              <select
                value={d.ahead}
                onChange={(e) => d.smart(+e.target.value)}
              >
                {[1, 3, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} {tr(n === 1 ? "episode" : "episodes")}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={d.clean}
                onChange={(e) => d.cleanup(e.target.checked)}
              />
              {tr("Remove finished smart downloads")}
            </label>
          </>
        )}
        <p>
          {tr(
            "Download upcoming unwatched episodes while you watch. Uses your current connection. Manual downloads are kept.",
          )}
        </p>
      </section>
      <div>
        <div>
          <b>{tr("Download folder")}</b>
          <p title={d.catalog.folder}>
            {d.catalog.custom
              ? d.catalog.folder.slice(0, d.catalog.folder.lastIndexOf("\\"))
              : tr("Default · Lumora app data")}
          </p>
        </div>
        {d.catalog.custom && (
          <button
            className="secondary"
            onClick={() => d.load("reset").catch(d.warn)}
          >
            {tr("Use default")}
          </button>
        )}
        <button
          className="secondary"
          onClick={() => d.load("choose").catch(d.warn)}
        >
          <Folder />
          {tr("Choose folder")}
        </button>
      </div>
      <p>
        {tr(
          "Changing folders only affects new downloads. Select “Keep me signed in” to watch offline after a restart.",
        )}
      </p>
    </section>
  );
}
export function Downloads({
  d,
  play,
  data,
}: {
  d: Store;
  play: (i: Item) => void;
  data: (i: Item) => Item;
}) {
  const [confirm, ask] = useState("");
  const { list } = d.catalog;
  return (
    <div className="downloads">
      <h1>
        Downloads{" "}
        <small>
          {list.length > 0 && bytes(list.reduce((n, r) => n + r.size, 0))}
        </small>
      </h1>
      {!list.length && !d.jobs.length && (
        <div className="empty">
          <Download />
          <h2>{tr("Watch offline")}</h2>
          <p>{tr("Choose Download on a movie or episode to save it here.")}</p>
        </div>
      )}
      {d.jobs.map(({ item: i, size, total, error }) => (
        <article key={i.Id}>
          <Download />
          <div>
            <b>{fullName(i)}</b>
            {episode(i) && <p>{episode(i)}</p>}
            <p>
              {error ||
                (d.active !== i.Id
                  ? tr("Queued")
                  : total && size === total
                    ? tr("Saving artwork and subtitles…")
                    : bytes(size) +
                      (total ? tr(" of ") + bytes(total) : tr(" downloaded")))}
            </p>
            {!error && d.active === i.Id && (
              <progress value={total ? size : undefined} max={total || 1} />
            )}
          </div>
          {error && (
            <button
              className="icon"
              title={tr("Retry download")}
              onClick={() => {
                d.drop(i.Id);
                d.add([i]);
              }}
            >
              <RefreshCw />
            </button>
          )}
          <button
            className="icon"
            title={error ? tr("Dismiss") : tr("Cancel download")}
            onClick={() => d.cancel(i.Id)}
          >
            <X />
          </button>
        </article>
      ))}
      {[...list]
        .sort(
          (a, b) =>
            fullName(a.item).localeCompare(fullName(b.item)) ||
            (a.item.ParentIndexNumber || 0) - (b.item.ParentIndexNumber || 0) ||
            (a.item.IndexNumber || 0) - (b.item.IndexNumber || 0),
        )
        .map((r) => {
          const cached = localStorage.getItem("saved." + key(d.s, r.item.Id));
          const i = data(
            cached
              ? {
                  ...r.item,
                  UserData: { ...r.item.UserData, ...JSON.parse(cached) },
                }
              : r.item,
          );
          return (
            <article key={i.Id}>
              <button
                className="localPlay"
                disabled={!r.available}
                title={tr("Play ") + fullName(i)}
                onClick={() => play(i)}
              >
                {r.cover && r.available && (
                  <img src={d.s.media + "/offline/" + i.Id + "/cover"} />
                )}
                <Play fill="currentColor" />
                {progress(i) > 0 && <progress value={progress(i)} max="100" />}
              </button>
              <div>
                <b>
                  {fullName(i)} {i.UserData?.Played && <Check />}
                </b>
                {i.Type === "Audio" ? (
                  <p>
                    {i.Artists?.join(", ")} · {i.Album}
                  </p>
                ) : (
                  episode(i) && <p>{episode(i)}</p>
                )}
                <p>
                  {r.available ? tr("Downloaded") : tr("File unavailable")} ·{" "}
                  {bytes(r.size)}
                  {pending(d.s, i.Id) && " · Waiting to sync"}
                </p>
              </div>
              {confirm === i.Id ? (
                <>
                  <button className="secondary" onClick={() => ask("")}>
                    {tr("Cancel")}
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      ask("");
                      void d.remove(i.Id).catch(d.warn);
                    }}
                  >
                    {tr("Remove download")}
                  </button>
                </>
              ) : (
                <button
                  className="icon"
                  title={tr("Remove download")}
                  onClick={() => ask(i.Id)}
                >
                  <Trash2 />
                </button>
              )}
            </article>
          );
        })}
    </div>
  );
}
