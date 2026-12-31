import { api, list, Item, Session, seconds } from "./client";
import type { Store } from "./Downloads";
import { useEffect, useRef } from "react";
export const musicKey = (s: Session, part: string) =>
  "music.7." + JSON.stringify([s.server, s.user, part]);
export function read<T>(s: Session, part: string, def: T): T {
  try {
    return JSON.parse(localStorage.getItem(musicKey(s, part)) ?? "null") ?? def;
  } catch {
    return def;
  }
}
export function save(s: Session, part: string, value: unknown) {
  try {
    localStorage.setItem(musicKey(s, part), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function compactSong(i: Item): Item {
  const {
    Id,
    Type,
    Name,
    Album,
    AlbumId,
    AlbumArtist,
    AlbumArtists,
    Artists,
    ArtistItems,
    ProductionYear,
    ParentIndexNumber,
    IndexNumber,
    RunTimeTicks,
    Genres,
    Container,
    NormalizationGain,
    musicLibraryId,
    AlbumPrimaryImageTag,
    ImageTags,
    UserData,
  } = i;
  return {
    Id,
    Type,
    Name,
    Album,
    AlbumId,
    AlbumArtist,
    AlbumArtists,
    Artists,
    ArtistItems,
    ProductionYear,
    ParentIndexNumber,
    IndexNumber,
    RunTimeTicks,
    Genres,
    Container,
    NormalizationGain,
    musicLibraryId,
    AlbumPrimaryImageTag,
    ImageTags,
    UserData,
  };
}
export type Listen = { at: number; item: Item; duration: number };
export function recordListen(s: Session, i: Item, duration: number) {
  const rows = read<Listen[]>(s, "history", []);
  save(
    s,
    "history",
    [{ at: Date.now(), item: compactSong(i), duration }, ...rows].slice(
      0,
      1200,
    ),
  );
}
export const fields = "ChildCount,Genres,DateCreated,MediaStreams";
export const playlistQuery = {
  includeItemTypes: "Playlist",
  recursive: true,
  sortBy: "SortName",
  fields: "ChildCount",
};
export type Query = Parameters<typeof list>[2];
export async function collect(
  s: Session,
  path: string,
  params: Query = {},
  alive = () => true,
) {
  const out: Item[] = [];
  let total = Infinity;
  while (alive() && out.length < total) {
    const r = await list(s, path, {
      ...params,
      startIndex: out.length,
      limit: 300,
    });
    if (!r.items.length) break;
    total = r.total;
    out.push(...r.items);
  }
  return out;
}
export async function mixFor(s: Session, i: Item) {
  const r = await list(s, "/Items/" + i.Id + "/InstantMix", {
    limit: 60,
    fields,
  });
  return r.items
    .filter((x) => x.Type === "Audio" && x.Id !== i.Id)
    .map((x) => ({ ...x, musicLibraryId: i.musicLibraryId }));
}
export function quality(i: Item, full = false) {
  const t = i.MediaStreams?.find((t) => t.Type === "Audio");
  return [
    (t?.Codec || i.Container?.split(",")[0] || "").toUpperCase(),
    full && t?.BitDepth && t.BitDepth + " bit",
    full && t?.SampleRate && t.SampleRate / 1000 + " kHz",
    full && t?.BitRate && Math.round(t.BitRate / 1000) + " kbps",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function matches(i: Item, q: string) {
  return [
    i.Name,
    i.Artists?.join(" "),
    i.AlbumArtist,
    i.Album,
    i.Genres?.join(" "),
    i.ProductionYear,
  ]
    .join(" ")
    .toLocaleLowerCase()
    .includes(q.trim().toLocaleLowerCase());
}
export function duration(items: Item[]) {
  const mins = Math.round(items.reduce((n, i) => n + seconds(i), 0) / 60);
  return mins
    ? (mins >= 60 ? Math.floor(mins / 60) + " h " : "") + (mins % 60) + " min"
    : "";
}
export type Subscription = {
  Id: string;
  library: string;
  Name: string;
  liked: boolean;
};
export const synced = (s: Session) =>
  read<Subscription[]>(s, "subscriptions", []);
export function useOfflineMusic(s: Session, d: Store, refresh: number) {
  const latest = useRef(d);
  latest.current = d;
  useEffect(() => {
    if (s.demo) return;
    let alive = true,
      working = false;
    async function run() {
      const subs = synced(s);
      if (!subs.length || working || !navigator.onLine) return;
      const conn = (navigator as Navigator & { connection?: { type?: string } })
        .connection;
      if (read(s, "wifi", true) && conn?.type === "cellular") return;
      working = true;
      try {
        const wanted = new Map<string, Item>();
        for (const sub of subs) {
          const rows = await collect(
            s,
            sub.liked ? "/Items" : "/Playlists/" + sub.Id + "/Items",
            sub.liked
              ? {
                  includeItemTypes: "Audio",
                  isFavorite: true,
                  recursive: true,
                  parentId: sub.library || undefined,
                }
              : {},
            () => alive,
          );
          if (!alive) return;
          for (const i of rows)
            if (i.Type === "Audio")
              wanted.set(i.Id, {
                ...i,
                musicLibraryId: sub.library,
                autoMusic: true,
              });
        }
        if (!alive || JSON.stringify(synced(s)) !== JSON.stringify(subs))
          return;
        latest.current.add([...wanted.values()]);
        if (read(s, "cleanupSongs", false))
          for (const r of latest.current.catalog.list) {
            if (!alive) return;
            if (
              r.item.Type === "Audio" &&
              r.item.autoMusic &&
              !wanted.has(r.item.Id) &&
              r.available
            )
              await latest.current.remove(r.item.Id);
          }
      } catch {
        /* Retry on reconnect. */
      } finally {
        working = false;
      }
    }
    const timer = setInterval(run, 900000);
    const initial = setTimeout(run, 2000);
    window.addEventListener("online", run);
    window.addEventListener("musicSync", run);
    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(initial);
      window.removeEventListener("online", run);
      window.removeEventListener("musicSync", run);
    };
  }, [s, refresh]);
}

type Feed = {
  items: Item[];
  done: Promise<Item[]>;
  listeners: Set<(items: Item[]) => void>;
  keep: boolean;
  expires: number;
};
const feeds = new WeakMap<Session, Map<string, Feed>>();
// Reuse a running request when switching between views of the same songs.
// An explicit refresh or playlist edit starts a new generation.
export function musicFeed(
  s: Session,
  path: string,
  params: Query,
  revision: string,
  listen: (items: Item[]) => void,
) {
  const key = JSON.stringify([path, params, revision]);
  let cache = feeds.get(s);
  if (!cache) {
    cache = new Map();
    feeds.set(s, cache);
  }
  let feed = cache.get(key);
  if (!feed || feed.expires < Date.now()) {
    const entry: Feed = {
      items: [],
      listeners: new Set(),
      keep: false,
      expires: Infinity,
      done: Promise.resolve([]),
    };
    feed = entry;
    if (cache.size >= 6) cache.delete(cache.keys().next().value!);
    cache.set(key, entry);
    entry.done = (async () => {
      let total = Infinity,
        lastPaint = -Infinity;
      try {
        while (entry.items.length < total) {
          const result = await list(s, path, {
            ...params,
            startIndex: entry.items.length,
            limit: entry.items.length ? 300 : 48,
          });
          if (!entry.listeners.size && !entry.keep) {
            if (cache.get(key) === entry) cache.delete(key);
            break;
          }
          if (!result.items.length) break;
          total = result.total;
          entry.items.push(...result.items);
          if (
            entry.items.length < total &&
            (entry.items.length <= 400 || Date.now() - lastPaint > 900)
          ) {
            lastPaint = Date.now();
            for (const listener of entry.listeners)
              listener(entry.items.slice());
          }
        }
        entry.expires =
          Date.now() + (path.startsWith("/Playlists/") ? 0 : 90000);
        return entry.items;
      } catch (e) {
        if (cache.get(key) === entry) cache.delete(key);
        throw e;
      } finally {
        entry.listeners.clear();
      }
    })();
  }
  if (feed.expires === Infinity) {
    feed.listeners.add(listen);
    if (feed.items.length) queueMicrotask(() => listen(feed.items.slice()));
  }
  return feed;
}
