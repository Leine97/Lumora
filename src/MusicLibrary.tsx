import { tr } from "./i18n";
import { useEffect, useRef, useState, Fragment } from "react";
import { api, list, Item, Session, clock, seconds } from "./client";
import { MusicProps, Like, Sleeve, artist, art } from "./MusicPlayer";
import { albumOf, Artists } from "./MusicLinks";
import {
  read,
  save,
  collect,
  musicFeed,
  fields,
  playlistQuery,
  quality,
  matches,
  duration,
  synced,
  compactSong,
  type Listen,
} from "./musicData";
import {
  Play,
  Shuffle,
  Plus,
  ListPlus,
  ListEnd,
  LoaderCircle,
  AudioLines,
  X,
  ArrowLeft,
  House,
  Disc3,
  Mic2,
  Music2,
  ListMusic,
  Heart,
  History,
  ChartNoAxesColumn,
  Download,
  Radio,
  SlidersHorizontal,
  Pin,
  PinOff,
  ArrowUp,
  ArrowDown,
  Trash2,
  Pencil,
  Check,
  Ellipsis,
  Clock3,
  Settings2,
  GripVertical,
  LibraryBig,
  Headphones,
  ChevronRight,
  Menu,
} from "lucide-react";
import "./music7.css";
export { playlistQuery };
const tabs = [
  "Overview",
  "Albums",
  "Artists",
  "Songs",
  "Playlists",
  "Liked songs",
  "Mixes",
  "History",
  "Statistics",
  "Downloads",
] as const;
const icons = [
  House,
  Disc3,
  Mic2,
  Music2,
  ListMusic,
  Heart,
  Radio,
  History,
  ChartNoAxesColumn,
  Download,
];
type Tab = (typeof tabs)[number];
export type MusicPage = {
  library: Item;
  tab?: Tab;
  detail?: Item;
  filter?: string;
  sort?: string;
};
type Props = MusicProps & {
  mediaMenu: (
    e: React.MouseEvent,
    target: {
      i: Item;
      open: () => void;
      pin: () => void;
      pinned: boolean;
      radio?: () => void;
      details?: boolean;
    },
  ) => void;
  favorites?: boolean;
  page: MusicPage;
  go: (p: MusicPage) => void;
  search: string;
  refresh: number;
};
type Group = {
  title: string;
  items: Item[];
  tab: Tab;
  finish?: () => Promise<Item[]>;
};
type BrowsePage = {
  group: Group;
  total: number;
  expires: number;
  refresh: number;
};
const browseCache = new WeakMap<Session, Map<string, BrowsePage>>();
type Nav = {
  s: Session;
  page: MusicPage;
  libraries: Item[];
  go: Props["go"];
  exit: () => void;
};
export function MusicNav({ s, page, libraries, go, exit }: Nav) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const update = () => redraw((x) => x + 1);
    window.addEventListener("musicPins", update);
    return () => window.removeEventListener("musicPins", update);
  }, []);
  const pins = read<Item[]>(s, "pins", []);
  return (
    <>
      <button onClick={exit}>
        <ArrowLeft />
        <span>{tr("Movies and series")}</span>
      </button>
      {libraries.length > 1 && (
        <select
          value={page.library.Id}
          onChange={(e) =>
            go({ library: libraries.find((x) => x.Id === e.target.value)! })
          }
        >
          {libraries.map((i) => (
            <option key={i.Id} value={i.Id}>
              {i.Name}
            </option>
          ))}
        </select>
      )}
      <small>{tr("Music")}</small>
      {tabs.map((tab, k) => {
        const Icon = icons[k];
        return (
          <button
            key={tab}
            className={
              !page.detail && (page.tab || "Overview") === tab ? "selected" : ""
            }
            onClick={() => go({ library: page.library, tab })}
          >
            <Icon />
            <span>{tr(tab === "Overview" ? "Music home" : tab)}</span>
          </button>
        );
      })}
      {!!pins.length && <small>{tr("Pinned")}</small>}
      {pins.map((i) => (
        <button
          className="musicPin"
          key={i.Id}
          onClick={() => go({ library: page.library, detail: i })}
        >
          <Sleeve i={i} s={s} size={80} />
          <span>{i.Name}</span>
        </button>
      ))}
    </>
  );
}
const rails = [
  "Recently added",
  "Recently played",
  "On repeat",
  "Your playlists",
  "Unplayed",
  "Forgotten favorites",
  "Artists",
];
const sorts = [
  "Original order",
  "Title",
  "Artist",
  "Album",
  "Newest",
  "Most played",
  "Recently played",
  "Duration",
];
const compare = (mode: string) => (a: Item, b: Item) => {
  switch (mode) {
    case "Title":
      return a.Name.localeCompare(b.Name);
    case "Album":
      return (
        (a.Album || "").localeCompare(b.Album || "") ||
        (a.ParentIndexNumber || 0) - (b.ParentIndexNumber || 0) ||
        (a.IndexNumber || 0) - (b.IndexNumber || 0)
      );
    case "Artist":
      return artist(a).localeCompare(artist(b));
    case "Newest":
      return (b.ProductionYear || 0) - (a.ProductionYear || 0);
    case "Duration":
      return seconds(b) - seconds(a);
    case "Most played":
      return (b.UserData?.PlayCount || 0) - (a.UserData?.PlayCount || 0);
    case "Recently played":
      return (b.UserData?.LastPlayedDate || "").localeCompare(
        a.UserData?.LastPlayedDate || "",
      );
    default:
      return 0;
  }
};
type Rule = {
  name: string;
  genre: string;
  since: string;
  until: string;
  min: string;
  days: string;
  liked: boolean;
  unplayed: boolean;
  lossless: boolean;
};
const emptyRule: Rule = {
  name: "",
  genre: "",
  since: "",
  until: "",
  min: "",
  days: "",
  liked: false,
  unplayed: false,
  lossless: false,
};
const lossless = (i: Item) => /flac|alac|wav|pcm|ape/i.test(quality(i));
function fits(i: Item, r: Rule) {
  return (
    (!r.genre ||
      i.Genres?.some((g) => g.toLowerCase().includes(r.genre.toLowerCase()))) &&
    (!r.since || (i.ProductionYear || 0) >= +r.since) &&
    (!r.until || (i.ProductionYear || 9999) <= +r.until) &&
    (!r.min || (i.UserData?.PlayCount || 0) >= +r.min) &&
    (!r.days ||
      !i.UserData?.LastPlayedDate ||
      Date.parse(i.UserData.LastPlayedDate) <
        Date.now() - 86400000 * +r.days) &&
    (!r.liked || i.UserData?.IsFavorite) &&
    (!r.unplayed || !i.UserData?.Played) &&
    (!r.lossless || lossless(i))
  );
}
export function MusicLibrary({
  mediaMenu,
  askDelete,
  s,
  m,
  data,
  change,
  warn,
  downloads: d,
  favorites,
  page,
  go,
  search,
  refresh,
}: Props) {
  const { library, tab = "Overview", detail } = page;
  const home = !detail && !search && tab === "Overview";
  const artistPage = !search && detail?.Type === "MusicArtist";
  const playlist = !search && detail?.Type === "Playlist";
  const album = !search && detail?.Type === "MusicAlbum";
  const [groups, show] = useState<Group[]>([]),
    [info, setInfo] = useState<Item>(),
    [busy, wait] = useState(true),
    [error, fail] = useState(""),
    [rev, reload] = useState(0);
  const [selected, select] = useState<number[]>([]),
    anchor = useRef(-1),
    drag = useRef(-1);
  const [query, filter] = useState(""),
    [sort, order] = useState("Original order"),
    [view, choose] = useState(""),
    [only, limit] = useState(""),
    [menu, pick] = useState<Item>(),
    [editing, edit] = useState(false),
    [name, rename] = useState(""),
    [saving, lock] = useState(false);
  const [pins, pin] = useState(() => read<Item[]>(s, "pins", []));
  const [config, configure] = useState(false),
    [layout, arrange] = useState(() => read<string[]>(s, "rails", rails));
  const [rule, ruleSet] = useState(emptyRule),
    [rules, rulesSet] = useState(() => read<Rule[]>(s, "rules", []));
  const [range, period] = useState(30);
  const active = info?.Id === detail?.Id && info ? info : detail;
  const downloadRows = d.catalog.list.filter(
    (r) => r.item.Type === "Audio" && r.available,
  );
  const cached = new Map(downloadRows.map((r) => [r.item.Id, r]));
  const local = (i: Item) => {
    const r = cached.get(i.Id);
    return r?.cover ? { ...i, offlineCover: true } : i;
  };
  const open = (i: Item) => go({ library, detail: i });
  const key = [library.Id, detail?.Id, tab, page.filter, search].join("|");
  const paged = !search && !detail && (tab === "Albums" || tab === "Artists");
  const [more, setMore] = useState<(() => void) | null>(null);
  const marker = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!more || !paged) return;
    // Local filters and sort orders need the complete collection.
    if (query.trim() || sort !== "Original order") {
      const timer = setTimeout(more, 60);
      return () => clearTimeout(timer);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more();
      },
      { rootMargin: "600px" },
    );
    if (marker.current) observer.observe(marker.current);
    return () => observer.disconnect();
  }, [more, paged, query, sort]);
  const [renderCount, renderMore] = useState(400);
  const endSongs = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    renderMore(400);
  }, [key, query, sort, only]);
  useEffect(() => {
    const marker = endSongs.current;
    if (!marker) return;
    const obs = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) renderMore((n) => n + 300);
      },
      { rootMargin: "900px" },
    );
    obs.observe(marker);
    return () => obs.disconnect();
  });
  const pref = "sort." + tab + "." + detail?.Type;
  const history = read<Listen[]>(s, "history", []).filter(
    (r) =>
      !library.Id ||
      !r.item.musicLibraryId ||
      r.item.musicLibraryId === library.Id,
  );
  const [syncRows, setSync] = useState(() => synced(s));
  const syncId = playlist ? detail!.Id : "liked." + library.Id;
  const sync = syncRows.some((v) => v.Id === syncId);
  const [grid, setGrid] = useState(() => read(s, "grid", true));
  const pinned = (id: string) => pins.some((p) => p.Id === id);
  function togglePin(i: Item) {
    const a = pinned(i.Id)
      ? pins.filter((x) => x.Id !== i.Id)
      : [...pins, compactSong(i)];
    pin(a);
    save(s, "pins", a);
    window.dispatchEvent(new Event("musicPins"));
  }
  function toggleSync() {
    const next = sync
      ? syncRows.filter((v) => v.Id !== syncId)
      : [
          ...syncRows,
          {
            Id: syncId,
            library: library.Id,
            liked: !playlist,
            Name: active?.Name || tr("Liked songs"),
          },
        ];
    save(s, "subscriptions", next);
    setSync(next);
    window.dispatchEvent(new Event("musicSync"));
  }
  useEffect(() => {
    filter(page.filter || "");
    order(page.sort || read(s, pref, "Original order"));
    limit("");
    choose(artistPage ? "All songs" : "");
    edit(false);
    select([]);
    pick(undefined);
    configure(false);
    setInfo(undefined);
    anchor.current = -1;
  }, [key]);
  useEffect(() => {
    let alive = true;
    wait(true);
    setMore(null);
    show([]);
    fail("");
    const base = {
      parentId: library.Id || undefined,
      recursive: true,
      fields,
      sortBy: "SortName",
      isFavorite: favorites || tab === "Liked songs" ? true : undefined,
    };
    const tagged = new WeakMap<Item, Item>();
    const tag = (items: Item[]) =>
      items.map((i) => {
        let value = tagged.get(i);
        if (!value) {
          value = { ...i, musicLibraryId: library.Id };
          tagged.set(i, value);
        }
        return value;
      });
    if (paged) {
      const cache = browseCache.get(s) ?? new Map<string, BrowsePage>();
      browseCache.set(s, cache);
      const cacheKey = JSON.stringify([library.Id, tab, !!favorites]);
      const prior = cache.get(cacheKey);
      const hit =
        prior && prior.refresh === refresh && prior.expires > Date.now()
          ? prior
          : undefined;
      let rows = hit?.group.items || [],
        loading = false;
      const expires = hit?.expires ?? Date.now() + 120000;
      async function load() {
        if (!alive || loading) return;
        loading = true;
        setMore(null);
        wait(true);
        fail("");
        try {
          const page = await list(
            s,
            tab === "Artists" ? "/Artists" : "/Items",
            {
              ...base,
              fields: "DateCreated",
              includeItemTypes: tab === "Albums" ? "MusicAlbum" : undefined,
              startIndex: rows.length,
              limit: rows.length ? 150 : 48,
            },
          );
          if (!alive) return;
          rows = rows.concat(tag(page.items));
          const group = { tab, title: tab, items: rows };
          const total = page.items.length ? page.total : rows.length;
          show([group]);
          if (cache.size >= 6 && !cache.has(cacheKey))
            cache.delete(cache.keys().next().value!);
          cache.set(cacheKey, { group, total, expires, refresh });
          if (rows.length < total) setMore(() => load);
        } catch (e) {
          if (alive) fail(String(e));
        } finally {
          loading = false;
          if (alive) wait(false);
        }
      }
      if (hit) {
        show([hit.group]);
        wait(false);
        if (rows.length < hit.total) setMore(() => load);
      } else void load();
      return () => {
        alive = false;
      };
    }
    const ready: Group[] = [];
    const cleanups: (() => void)[] = [];
    const partial = new Map<string, Group>();
    function publish() {
      if (alive) show([...ready.filter(Boolean), ...partial.values()]);
    }
    function progressive(
      t: Tab,
      title: string,
      path: string,
      params: Parameters<typeof list>[2],
      format: (rows: Item[]) => Item[],
    ) {
      const receive = (items: Item[]) => {
        if (!alive) return;
        partial.set(title, {
          title,
          tab: t,
          items: format(items),
          finish: () => {
            feed.keep = true;
            return feed.done.then(format);
          },
        });
        publish();
      };
      const feed = musicFeed(s, path, params, refresh + ":" + rev, receive);
      cleanups.push(() => feed.listeners.delete(receive));
      return feed.done.then((items) => ({
        title,
        tab: t,
        items: format(items),
      }));
    }
    async function fetchGroup(
      t: Tab,
      title: string,
      extra: Record<string, string | boolean | undefined> = {},
      cap = 0,
    ) {
      const path = t === "Artists" ? "/Artists" : "/Items";
      const params = {
        ...(t === "Playlists"
          ? { ...playlistQuery, isFavorite: base.isFavorite }
          : t === "Artists"
            ? { ...base, fields: "DateCreated" }
            : {
                ...base,
                fields: t === "Albums" ? "DateCreated" : fields,
                includeItemTypes: t === "Albums" ? "MusicAlbum" : "Audio",
              }),
        ...extra,
      };
      const format = (rows: Item[]) =>
        tag(
          t === "Playlists"
            ? rows.filter((i) => i.MediaType !== "Video")
            : rows,
        );
      if (!cap) return progressive(t, title, path, params, format);
      return {
        title,
        tab: t,
        items: format((await list(s, path, { ...params, limit: cap })).items),
      };
    }
    async function start() {
      const jobs: Promise<Group>[] = [];
      if (search) {
        for (const t of ["Songs", "Albums", "Artists", "Playlists"] as Tab[])
          jobs.push(fetchGroup(t, t, { searchTerm: search }));
      } else if (home) {
        for (const name of layout) {
          const t =
            name === "Recently added"
              ? "Albums"
              : name === "Artists"
                ? "Artists"
                : name === "Your playlists"
                  ? "Playlists"
                  : "Songs";
          const sortBy = (
            {
              "Recently added": "DateCreated",
              "Recently played": "DatePlayed",
              "On repeat": "PlayCount",
              "Forgotten favorites": "DatePlayed",
              Unplayed: "Random",
            } as Record<string, string>
          )[name];
          jobs.push(
            fetchGroup(
              t,
              name,
              {
                sortBy: sortBy || "SortName",
                sortOrder:
                  sortBy && name !== "Forgotten favorites"
                    ? "Descending"
                    : "Ascending",
                filters:
                  name === "Unplayed"
                    ? "IsUnplayed"
                    : [
                          "Recently played",
                          "On repeat",
                          "Forgotten favorites",
                        ].includes(name)
                      ? "IsPlayed"
                      : undefined,
                isFavorite: name === "Forgotten favorites" ? true : undefined,
              },
              t === "Songs" ? 6 : 12,
            ),
          );
        }
      } else if (detail) {
        void api<Item>(s, "/Items/" + detail.Id, {
          fields: "Overview,Genres,People,ChildCount",
        })
          .then((x) => {
            if (alive && x?.Id === detail.Id) setInfo({ ...detail, ...x });
          })
          .catch(() => {});
        if (artistPage) {
          jobs.push(fetchGroup("Songs", "All songs", { artistIds: detail.Id }));
          jobs.push(
            fetchGroup("Albums", "Discography", {
              albumArtistIds: detail.Id,
              sortBy: "ProductionYear,SortName",
              sortOrder: "Descending",
            }),
          );
          jobs.push(
            list(s, "/Items/" + detail.Id + "/Similar", { limit: 12 }).then(
              (x) => ({
                tab: "Artists",
                title: "Similar artists",
                items: tag(x.items.filter((i) => i.Type === "MusicArtist")),
              }),
            ),
          );
        } else if (playlist) {
          jobs.push(
            progressive(
              "Songs",
              "Tracks",
              "/Playlists/" + detail.Id + "/Items",
              { fields },
              (rows) => tag(rows.filter((i) => i.Type === "Audio")),
            ),
          );
        } else {
          jobs.push(
            fetchGroup("Songs", "Tracks", {
              parentId: detail.Id,
              sortBy: "ParentIndexNumber,IndexNumber,SortName",
            }),
          );
          const id =
            detail.AlbumArtists?.[0]?.Id || detail.ArtistItems?.[0]?.Id;
          if (id)
            jobs.push(
              fetchGroup(
                "Albums",
                "More by this artist",
                { albumArtistIds: id },
                12,
              ).then((g) => ({
                ...g,
                items: g.items.filter((i) => i.Id !== detail.Id),
              })),
            );
        }
      } else if (
        tab === "Downloads" ||
        tab === "Statistics" ||
        tab === "History"
      ) {
        // Local sections render from the download manifest and listening log.
      } else jobs.push(fetchGroup(tab, tab));
      // Slow secondary requests must not block the rest of the screen.
      const out = await Promise.allSettled(
        jobs.map(async (job, n) => {
          const group = await job;
          if (alive && jobs.length > 1) {
            ready[n] = group;
            partial.delete(group.title);
            publish();
          }
          return group;
        }),
      );
      if (!alive) return;
      const results = out.flatMap((r) =>
        r.status === "fulfilled" ? [r.value] : [],
      );
      if (artistPage && results[0]?.tab === "Songs") {
        const albums = new Set(
          results.find((g) => g.tab === "Albums")?.items.map((i) => i.Id),
        );
        const others = new Map<string, Item>();
        for (const i of results[0].items)
          if (i.AlbumId && !albums.has(i.AlbumId))
            others.set(i.AlbumId, albumOf(i));
        if (others.size)
          results.push({
            title: "Appears on",
            tab: "Albums",
            items: [...others.values()],
          });
      }
      show(results);
      if (out[0]?.status === "rejected") fail(String(out[0].reason));
      wait(false);
    }
    const timer = setTimeout(start, search ? 230 : 0);
    return () => {
      alive = false;
      cleanups.forEach((fn) => fn());
      clearTimeout(timer);
    };
  }, [key, refresh, rev, layout]);
  const current = groups.find(
    (g) => g.tab === "Songs" || g.tab === "Liked songs" || g.tab === "Mixes",
  );
  const all = current?.items || [];
  const visible: Group[] =
    !search && !detail && tab === "Downloads"
      ? [
          {
            title: "Downloads",
            tab: "Songs",
            items: downloadRows.map((r) => r.item),
          },
        ]
      : !search && !detail && tab === "History"
        ? [
            {
              title: "History",
              tab: "Songs",
              items: history.map((h) => h.item),
            },
          ]
        : groups;
  const isSong = (g: Group) =>
    ["Songs", "Liked songs", "Mixes"].includes(g.tab);
  const filtered = (g: Group) => {
    let rows = g.items
      .map(data)
      .filter(
        (i) =>
          ((!favorites && g.tab !== "Liked songs") ||
            i.UserData?.IsFavorite !== false) &&
          (!query || matches(i, query)),
      );
    if (g.tab === "Mixes") rows = rows.filter((i) => fits(i, rule));
    if (only === "Downloaded") rows = rows.filter((i) => cached.has(i.Id));
    if (only === "Lossless") rows = rows.filter(lossless);
    if (only === "Unplayed") rows = rows.filter((i) => !i.UserData?.Played);
    if (only === "Favorites") rows = rows.filter((i) => i.UserData?.IsFavorite);
    if (!home && !search && sort !== "Original order") rows.sort(compare(sort));
    return rows.map(local);
  };
  const listOnly = !search && !home && tab !== "Statistics";
  const canMove =
    playlist &&
    !current?.finish &&
    !query &&
    !only &&
    sort === "Original order" &&
    !saving;
  const sel = (items: Item[]) => selected.map((n) => items[n]).filter(Boolean);
  function selectRow(n: number, shift: boolean) {
    const last = anchor.current;
    select(
      shift && last >= 0
        ? Array.from(
            { length: Math.abs(n - last) + 1 },
            (_, k) => Math.min(n, last) + k,
          )
        : selected.includes(n)
          ? selected.filter((k) => k !== n)
          : [...selected, n].sort((a, b) => a - b),
    );
    anchor.current = n;
  }
  async function mutate(fn: () => Promise<unknown>) {
    if (saving) return;
    lock(true);
    try {
      await fn();
      reload((n) => n + 1);
      select([]);
      edit(false);
      window.dispatchEvent(new Event("musicSync"));
    } catch (e) {
      warn(e);
    } finally {
      lock(false);
    }
  }
  const playlistPath = "/Playlists/" + detail?.Id;
  function move(from: number, to: number) {
    const entry = all[from]?.PlaylistItemId;
    if (!canMove || !entry || !all[to] || from === to) return;
    void mutate(() =>
      api(s, playlistPath + "/Items/" + entry + "/Move/" + to, {}, "POST"),
    );
  }
  function remove(items: Item[]) {
    const ids = items.map((i) => i.PlaylistItemId);
    if (
      !ids.length ||
      ids.some((i) => !i) ||
      !window.confirm(tr("Remove selected songs from this playlist?"))
    )
      return;
    void mutate(async () => {
      for (let n = 0; n < ids.length; n += 80)
        await api(
          s,
          playlistPath + "/Items",
          { entryIds: ids.slice(n, n + 80).join(",") },
          "DELETE",
        );
    });
  }
  function download(items: Item[]) {
    d.add(items);
    warn(tr("Added to downloads"));
  }
  function queue(items: Item[], next = false) {
    m.append(items, next);
    warn(tr(next ? "Playing next" : "Added to queue"));
  }
  function musicMenu(e: React.MouseEvent, i: Item, details = false) {
    if (i.Type === "Audio") {
      e.preventDefault();
      pick(i);
      return;
    }
    mediaMenu(e, {
      i,
      open: () => open(i),
      pin: () => togglePin(i),
      pinned: pinned(i.Id),
      radio: i.Type === "Playlist" ? undefined : () => m.startRadio(i),
      details,
    });
  }
  const summary = active && (
    <section
      onContextMenu={(e) => musicMenu(e, active, true)}
      className={"albumHead musicHero" + (artistPage ? " artistHero" : "")}
    >
      <img
        className="musicWash"
        src={art(s, active, 480)}
        alt=""
        onError={(e) => (e.currentTarget.style.visibility = "hidden")}
      />
      <Sleeve s={s} i={active} size={600} />
      <div>
        <small>
          {tr(artistPage ? "Artist" : playlist ? "Playlist" : "Album")}
        </small>
        <h1>{active.Name}</h1>
        {!artistPage && <Artists s={s} item={active} open={open} warn={warn} />}
        <p>
          {[
            active.ProductionYear,
            active.Genres?.slice(0, 3).join(", "),
            all.length ? all.length + tr(" songs") : null,
            duration(all),
            album && all[0] && quality(all[0]),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div>
          {!!all.length && (
            <>
              <button
                className="primary"
                onClick={() => playGroup(current, all, 0, false, true)}
              >
                <Play fill="currentColor" />
                {tr("Play all")}
              </button>
              <button
                className="secondary"
                onClick={() => playGroup(current, all, 0, true, true)}
              >
                <Shuffle />
                {tr("Shuffle")}
              </button>
            </>
          )}
          <Like i={data(active)} change={change} />
          <button
            className="icon"
            title={tr("Start radio")}
            onClick={() => m.startRadio(active)}
          >
            <Radio />
          </button>
          <button
            className="icon"
            title={tr("Pin to sidebar")}
            aria-pressed={pinned(active.Id)}
            onClick={() => togglePin(active)}
          >
            {pinned(active.Id) ? <PinOff /> : <Pin />}
          </button>
          {!!all.length && !current?.finish && (
            <>
              <button
                className="icon"
                title={tr("Download all")}
                onClick={() => download(all)}
              >
                <Download />
              </button>
              <button
                className="icon"
                title={tr("Queue all")}
                onClick={() => queue(all)}
              >
                <ListEnd />
              </button>
              <button
                className="icon"
                title={tr("Save to playlist")}
                onClick={() => m.addToList(all)}
              >
                <ListPlus />
              </button>
            </>
          )}
          {playlist && (
            <button
              className="icon"
              title={tr("Edit playlist")}
              onClick={() => {
                rename(active.Name);
                edit(!editing);
              }}
            >
              <Pencil />
            </button>
          )}
        </div>
      </div>
    </section>
  );
  function cards(g: Group, items: Item[]) {
    return (
      <div
        className={home ? "musicRail" : grid ? "albumGrid" : "albumGrid asRows"}
      >
        {items.map((i) => (
          <article
            key={i.Id}
            className="musicTile"
            onContextMenu={(e) => musicMenu(e, i)}
          >
            <button className="tileMain" onClick={() => open(i)}>
              <Sleeve i={i} s={s} />
              <b>{i.Name}</b>
            </button>
            {g.tab === "Albums" ? (
              <p>
                <Artists s={s} open={open} warn={warn} item={i} />
                {i.ProductionYear ? " · " + i.ProductionYear : ""}
              </p>
            ) : (
              <p>
                {i.ChildCount
                  ? i.ChildCount + tr(" items")
                  : tr(g.tab === "Artists" ? "Artist" : "Playlist")}
              </p>
            )}
          </article>
        ))}
      </div>
    );
  }
  function playGroup(
    g: Group | undefined,
    items: Item[],
    index = 0,
    shuffle = false,
    raw = false,
  ) {
    const pending = g?.finish?.().then((rows) => {
      const rest = rows.slice(g.items.length);
      return raw ? rest : filtered({ ...g, items: rest });
    });
    m.play(items, index, shuffle, pending);
  }
  function songs(g: Group, items: Item[]) {
    const choosing = listOnly && selected.length > 0;
    const discs =
      album &&
      sort === "Original order" &&
      new Set(items.map((i) => i.ParentIndexNumber)).size > 1;
    return (
      <>
        {listOnly && (!detail || choosing) && (
          <div className="musicActions">
            <button
              className="primary"
              onClick={() =>
                choosing ? m.play(sel(items)) : playGroup(g, items)
              }
            >
              <Play fill="currentColor" />
              {tr(choosing ? "Play selected" : "Play")}
            </button>
            <button
              className="secondary"
              onClick={() =>
                choosing
                  ? m.play(sel(items), 0, true)
                  : playGroup(g, items, 0, true)
              }
            >
              <Shuffle />
              {tr("Shuffle")}
            </button>
            <button
              className="icon"
              title={tr("Download")}
              disabled={!!g.finish && !choosing}
              onClick={() => download(choosing ? sel(items) : items)}
            >
              <Download />
            </button>
            <button
              className="icon"
              title={tr("Save to playlist")}
              disabled={!!g.finish && !choosing}
              onClick={() => m.addToList(choosing ? sel(items) : items)}
            >
              <ListPlus />
            </button>
            {choosing && (
              <>
                <button
                  className="icon"
                  title={tr("Add to queue")}
                  onClick={() => queue(sel(items))}
                >
                  <ListEnd />
                </button>
                {playlist && (
                  <button
                    className="icon"
                    title={tr("Remove from playlist")}
                    onClick={() => remove(sel(items))}
                  >
                    <Trash2 />
                  </button>
                )}
                <button className="secondary" onClick={() => select([])}>
                  {selected.length} <X />
                </button>
              </>
            )}
          </div>
        )}
        {listOnly && (
          <div className="trackHead">
            <button
              disabled={!!g.finish}
              title={tr("Select all")}
              onClick={() => select(choosing ? [] : items.map((_, n) => n))}
            >
              {choosing ? <Check size={15} /> : "#"}{" "}
            </button>
            <span>{tr("Title")}</span>
            <span>{tr("Album")}</span>
            <Clock3 size={15} />
          </div>
        )}
        {items.slice(0, renderCount).map((i, n) => (
          <Fragment key={(i.PlaylistItemId || i.Id) + ":" + n}>
            {discs &&
              (!n ||
                i.ParentIndexNumber !== items[n - 1].ParentIndexNumber) && (
                <h3 className="disc">
                  <Disc3 />
                  {tr("Disc")} {i.ParentIndexNumber || 1}
                </h3>
              )}
            <div
              className={
                "songRow" +
                (m.current?.item.Id === i.Id ? " currentSong" : "") +
                (choosing && selected.includes(n) ? " picked" : "")
              }
              draggable={!!canMove}
              onDragStart={() => (drag.current = n)}
              onDragOver={(e) => {
                if (canMove) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                move(drag.current, n);
                drag.current = -1;
              }}
              onDragEnd={() => (drag.current = -1)}
              onContextMenu={(e) => {
                e.preventDefault();
                pick(i);
              }}
              onClickCapture={(e) => {
                if (listOnly && (e.ctrlKey || e.shiftKey || e.metaKey)) {
                  e.preventDefault();
                  e.stopPropagation();
                  selectRow(n, e.shiftKey);
                }
              }}
            >
              <button
                className="trackNum"
                onClick={() =>
                  listOnly ? selectRow(n, false) : playGroup(g, items, n)
                }
                title={tr(listOnly ? "Select song" : "Play")}
              >
                {choosing && selected.includes(n) ? (
                  <Check />
                ) : m.current?.item.Id === i.Id ? (
                  <AudioLines />
                ) : canMove ? (
                  <GripVertical />
                ) : album ? (
                  i.IndexNumber || n + 1
                ) : (
                  n + 1
                )}
              </button>
              <div className="songMain">
                <button
                  className="trackCover"
                  onClick={() => playGroup(g, items, n)}
                  title={tr("Play ") + i.Name}
                >
                  <Sleeve s={s} i={i} size={112} />
                  <Play fill="currentColor" />
                </button>
                <span>
                  <button
                    className="trackTitle"
                    onClick={() => playGroup(g, items, n)}
                  >
                    <b>{i.Name}</b>
                  </button>
                  <Artists item={i} open={open} s={s} warn={warn} />
                </span>
              </div>
              <button
                className="songAlbum"
                disabled={!i.AlbumId}
                onClick={() => open(albumOf(i))}
              >
                {i.Album}
              </button>
              {cached.has(i.Id) && (
                <Download className="musicCached" size={14} />
              )}
              <Like i={i} change={change} />
              <button
                className="icon rowExtra"
                title={tr("Play next")}
                onClick={() => queue([i], true)}
              >
                <ListPlus />
              </button>
              <button
                className="icon rowExtra"
                title={tr("Add to queue")}
                onClick={() => queue([i])}
              >
                <ListEnd />
              </button>
              <button
                className="icon rowExtra"
                title={tr("Add to playlist")}
                onClick={() => m.addToList([i])}
              >
                <Plus />
              </button>
              <time>{clock(seconds(i))}</time>
              <button
                className="icon"
                title={tr("More")}
                onClick={() => pick(i)}
              >
                <Ellipsis />
              </button>
            </div>
          </Fragment>
        ))}
      </>
    );
  }
  const totals = history.filter(
    (h) => range === 0 || Date.now() - h.at < range * 86400000,
  );
  const header = !search && !detail && tab === "Statistics";
  const groupsToShow = artistPage
    ? groups.filter((g) => g.title === view)
    : visible;
  const renderGroups = groupsToShow.map((group) => ({
    group,
    items: filtered(group),
  }));
  const menuIndex = menu
    ? all.findIndex((i) => i.PlaylistItemId === menu.PlaylistItemId)
    : -1;
  return (
    <div className="music musicHub">
      {!favorites && (
        <div className="musicTabs">
          {tabs.map((t) => (
            <button
              key={t}
              aria-pressed={!search && !detail && tab === t}
              onClick={() => go({ library, tab: t })}
            >
              {tr(t)}
            </button>
          ))}
        </div>
      )}
      {search ? (
        <h1>
          {tr("Results for “")}
          {search}”
        </h1>
      ) : detail ? (
        summary
      ) : (
        <div className="musicHeading">
          <h1>{tr(home ? "Music" : tab)}</h1>
          {home && (
            <button
              title={tr("Customize music home")}
              aria-expanded={config}
              className={config ? "icon on" : "icon"}
              onClick={() => configure(!config)}
            >
              <SlidersHorizontal />
            </button>
          )}
          {!favorites && (
            <button
              className="icon"
              title={tr("Music settings")}
              onClick={() => m.show("settings")}
            >
              <Settings2 />
            </button>
          )}
        </div>
      )}
      {home && config && (
        <div className="panelRows homeEditor">
          <h2>
            {tr("Customize music home")}
            <button
              className="icon"
              title={tr("Close")}
              onClick={() => configure(false)}
            >
              <X />
            </button>
          </h2>
          {[...layout, ...rails.filter((r) => !layout.includes(r))].map(
            (r, n) => (
              <div key={r}>
                <label>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={layout.includes(r)}
                    onChange={() => {
                      const a = layout.includes(r)
                        ? layout.filter((x) => x !== r)
                        : [...layout, r];
                      arrange(a);
                      save(s, "rails", a);
                    }}
                  />
                  {tr(r)}
                </label>
                {n < layout.length &&
                  [-1, 1].map((k) => (
                    <button
                      key={k}
                      className="icon"
                      title={
                        tr(k < 0 ? "Move up" : "Move down") + " · " + tr(r)
                      }
                      disabled={!layout[n + k]}
                      onClick={() => {
                        const a = layout.slice();
                        a.splice(n + k, 0, a.splice(n, 1)[0]);
                        arrange(a);
                        save(s, "rails", a);
                      }}
                    >
                      {k < 0 ? <ArrowUp /> : <ArrowDown />}
                    </button>
                  ))}
              </div>
            ),
          )}
        </div>
      )}
      {home && pins.length > 0 && (
        <section>
          <h2>{tr("Pinned")}</h2>
          <div className="quickMusic">
            {pins.map((i) => (
              <button
                key={i.Id}
                onContextMenu={(e) => musicMenu(e, i)}
                onClick={() => (i.Type === "Audio" ? m.play([i]) : open(i))}
              >
                <Sleeve s={s} i={local(i)} size={140} />
                <b>{i.Name}</b>
                <Play fill="currentColor" />
              </button>
            ))}
          </div>
        </section>
      )}
      {artistPage && (
        <>
          <div className="musicTabs artistTabs">
            {groups
              .filter((g) => g.items.length)
              .map((g) => (
                <button
                  key={g.title}
                  aria-pressed={view === g.title}
                  onClick={() => {
                    choose(g.title);
                    select([]);
                    filter("");
                  }}
                >
                  {tr(g.title)} · {g.items.length}
                </button>
              ))}
            {active?.Overview && (
              <button
                aria-pressed={view === "About"}
                onClick={() => choose("About")}
              >
                {tr("About")}
              </button>
            )}
          </div>
          {view === "About" && <p className="artistBio">{active?.Overview}</p>}
        </>
      )}
      {playlist && editing && (
        <div className="musicActions">
          <input value={name} onChange={(e) => rename(e.target.value)} />
          <button
            className="secondary"
            disabled={!name.trim() || saving}
            onClick={() =>
              mutate(async () => {
                await api(s, playlistPath, {}, "POST", { Name: name.trim() });
                setInfo({ ...active!, Name: name.trim() });
              })
            }
          >
            {tr("Rename")}
          </button>
          <button
            className="secondary"
            onClick={() => {
              if (
                window.confirm(
                  tr(
                    "Delete this playlist? Your music files will stay in the library.",
                  ),
                )
              )
                void mutate(async () => {
                  await api(s, "/MusicPlaylists/" + detail!.Id, {}, "DELETE");
                  if (pinned(detail!.Id)) togglePin(detail!);
                  go({ library, tab: "Playlists" });
                });
            }}
          >
            {tr("Delete playlist")}
          </button>
        </div>
      )}
      {header && (
        <>
          <div className="musicTabs">
            {[7, 30, 365, 0].map((n) => (
              <button
                key={n}
                aria-pressed={range === n}
                onClick={() => period(n)}
              >
                {n ? n + " " + tr("days") : tr("All time")}
              </button>
            ))}
          </div>
          <div className="musicNumbers">
            <div>
              <strong>
                {Math.round(
                  totals.reduce((sum, h) => sum + h.duration, 0) / 60,
                )}
              </strong>
              {tr("Minutes listened")}
            </div>
            <div>
              <strong>{new Set(totals.map((h) => h.item.Id)).size}</strong>
              {tr("Songs")}
            </div>
            <div>
              <strong>
                {
                  new Set(
                    totals.flatMap((h) => h.item.Artists || [artist(h.item)]),
                  ).size
                }
              </strong>
              {tr("Artists")}
            </div>
          </div>
          <p>{tr("Listening on this device")}</p>
          {["Artists", "Albums", "Songs", "Genres"].map((t) => {
            const counts = new Map<string, number>();
            for (const h of totals) {
              const i = h.item;
              const names =
                t === "Artists"
                  ? i.Artists || [artist(i)]
                  : t === "Genres"
                    ? i.Genres || []
                    : [t === "Songs" ? i.Name : i.Album];
              for (const k of names)
                if (k) counts.set(k, (counts.get(k) || 0) + 1);
            }
            return counts.size ? (
              <section key={t}>
                <h2>{tr(t)}</h2>
                <div className="panelRows">
                  {[...counts]
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 10)
                    .map(([v, n]) => (
                      <div key={v}>
                        <span>{v}</span>
                        <b>{n}</b>
                      </div>
                    ))}
                </div>
              </section>
            ) : null;
          })}
        </>
      )}
      {listOnly && tab === "Mixes" && !detail && (
        <div className="mixMaker">
          <div className="musicTabs">
            {[
              { ...emptyRule, name: tr("On repeat"), min: "3" },
              {
                ...emptyRule,
                name: tr("Forgotten favorites"),
                liked: true,
                days: "30",
              },
              { ...emptyRule, name: tr("Unplayed"), unplayed: true },
            ].map((r) => (
              <button
                key={r.name}
                aria-pressed={rule.name === r.name}
                onClick={() => {
                  select([]);
                  ruleSet({ ...r, name: r.name });
                }}
              >
                {r.name}
              </button>
            ))}
            {rules.map((r) => (
              <button
                key={r.name}
                aria-pressed={rule.name === r.name}
                onClick={() => {
                  select([]);
                  ruleSet(r);
                }}
              >
                {r.name}
              </button>
            ))}
            <button
              onClick={() => {
                select([]);
                ruleSet(emptyRule);
              }}
            >
              <Plus />
              {tr("New mix")}
            </button>
          </div>
          <div>
            {(["name", "genre", "since", "until", "min", "days"] as const).map(
              (field, k) => (
                <label key={field}>
                  {tr(
                    [
                      "Name",
                      "Genre",
                      "From year",
                      "To year",
                      "Minimum plays",
                      "Days since last play",
                    ][k],
                  )}
                  <input
                    type={k < 2 ? "text" : "number"}
                    min="0"
                    value={rule[field]}
                    onChange={(e) => {
                      select([]);
                      ruleSet({ ...rule, [field]: e.target.value });
                    }}
                  />
                </label>
              ),
            )}
          </div>
          <div>
            {(["liked", "unplayed", "lossless"] as const).map((field, k) => (
              <label key={field}>
                <input
                  type="checkbox"
                  checked={rule[field]}
                  onChange={(e) => {
                    select([]);
                    ruleSet({ ...rule, [field]: e.target.checked });
                  }}
                />
                {tr(["Favorites", "Unplayed", "Lossless"][k])}
              </label>
            ))}
            <button
              className="secondary"
              disabled={!rule.name.trim()}
              onClick={() => {
                const a = [...rules.filter((v) => v.name !== rule.name), rule];
                save(s, "rules", a);
                rulesSet(a);
              }}
            >
              {tr("Save mix")}
            </button>
            {rules.some((v) => v.name === rule.name) && (
              <button
                className="icon"
                title={tr("Delete mix")}
                onClick={() => {
                  const a = rules.filter((v) => v.name !== rule.name);
                  save(s, "rules", a);
                  rulesSet(a);
                  ruleSet(emptyRule);
                }}
              >
                <Trash2 />
              </button>
            )}
          </div>
        </div>
      )}
      {listOnly && view !== "About" && (
        <div className="trackFilter">
          <input
            type="search"
            value={query}
            placeholder={tr("Filter this view")}
            onChange={(e) => {
              filter(e.target.value);
              select([]);
            }}
          />
          <select
            value={sort}
            aria-label={tr("Sort by")}
            onChange={(e) => {
              order(e.target.value);
              save(s, pref, e.target.value);
              select([]);
            }}
          >
            {sorts.map((v) => (
              <option key={v} value={v}>
                {tr(v)}
              </option>
            ))}
          </select>
          {groupsToShow.some(isSong) ? (
            <select
              value={only}
              aria-label={tr("Filter")}
              onChange={(e) => {
                limit(e.target.value);
                select([]);
              }}
            >
              {["", "Downloaded", "Favorites", "Unplayed", "Lossless"].map(
                (k) => (
                  <option key={k} value={k}>
                    {tr(k || "All songs")}
                  </option>
                ),
              )}
            </select>
          ) : (
            <button
              className="icon"
              title={tr("Switch layout")}
              onClick={() => {
                save(s, "grid", !grid);
                setGrid(!grid);
              }}
            >
              {grid ? <Menu /> : <LibraryBig />}
            </button>
          )}
          {(playlist || tab === "Liked songs") && (
            <button
              className="secondary"
              aria-pressed={sync}
              onClick={toggleSync}
            >
              {sync ? <Check /> : <Download />}
              {tr("Keep offline")}
            </button>
          )}
        </div>
      )}
      {busy && !groups.length && <LoaderCircle className="spin" />}
      {error && <p role="alert">{tr(error)}</p>}
      {!busy &&
        !more &&
        !error &&
        !header &&
        view !== "About" &&
        !renderGroups.some((g) => g.items.length > 0) && (
          <p>
            {tr(
              favorites
                ? "Use the heart on a title to save it here."
                : tab === "Playlists"
                  ? "Use + on a song to create a playlist."
                  : "No music here yet.",
            )}
          </p>
        )}
      {renderGroups.map(({ group: g, items }) => {
        if (!items.length) return null;
        return (
          <section key={g.title}>
            {(home || search || (album && !isSong(g))) && (
              <h2>
                {tr(g.title)}
                {home && (
                  <button
                    className="showMusic"
                    onClick={() =>
                      go({
                        library,
                        tab: g.tab,
                        sort:
                          g.title === "On repeat"
                            ? "Most played"
                            : g.title === "Recently played"
                              ? "Recently played"
                              : undefined,
                      })
                    }
                  >
                    {tr("Show all")}
                  </button>
                )}
              </h2>
            )}
            {isSong(g) ? songs(g, items) : cards(g, items)}
            {isSong(g) && items.length > renderCount && (
              <button
                className="secondary"
                ref={endSongs}
                onClick={() => renderMore((n) => n + 300)}
              >
                {tr("Load more")}
              </button>
            )}
            {g.finish && <LoaderCircle className="spin" />}
          </section>
        );
      })}
      {paged && more && (
        <button ref={marker} className="secondary" onClick={more}>
          {tr("Load more")}
        </button>
      )}
      {paged && busy && groups.length > 0 && <LoaderCircle className="spin" />}
      {menu && (
        <dialog
          className="playlistDialog musicMenu"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={() => pick(undefined)}
        >
          <h2>
            {menu.Name}
            <button className="icon" onClick={() => pick(undefined)}>
              <X />
            </button>
          </h2>
          <Artists
            s={s}
            open={(i) => {
              pick(undefined);
              open(i);
            }}
            item={menu}
            warn={warn}
          />
          <p>{quality(menu, true)}</p>
          <div onClick={() => pick(undefined)}>
            {menu.AlbumId && (
              <button onClick={() => open(albumOf(menu))}>
                <Disc3 />
                {menu.Album}
              </button>
            )}
            <button onClick={() => m.startRadio(menu)}>
              <Radio />
              {tr("Start radio")}
            </button>
            <button onClick={() => queue([menu], true)}>
              <ListPlus />
              {tr("Play next")}
            </button>
            <button onClick={() => queue([menu])}>
              <ListEnd />
              {tr("Add to queue")}
            </button>
            <button onClick={() => m.addToList([menu])}>
              <Plus />
              {tr("Add to playlist")}
            </button>
            {cached.has(menu.Id) ? (
              <button
                onClick={() => {
                  if (window.confirm(tr("Remove download?")))
                    void d.remove(menu.Id).catch(warn);
                }}
              >
                <Trash2 />
                {tr("Remove download")}
              </button>
            ) : (
              <button onClick={() => download([menu])}>
                <Download />
                {tr("Download")}
              </button>
            )}
            {canMove &&
              [-1, 1].map((k) => (
                <button
                  disabled={!all[menuIndex + k]}
                  key={k}
                  onClick={() => move(menuIndex, menuIndex + k)}
                >
                  {k < 0 ? <ArrowUp /> : <ArrowDown />}
                  {tr(k < 0 ? "Move up" : "Move down")}
                </button>
              ))}
            {askDelete && menu.Type === "Audio" && (
              <button className="deleteMedia" onClick={() => askDelete(menu)}>
                <Trash2 />
                {tr("Delete from server")}
              </button>
            )}
            {playlist && (
              <button onClick={() => remove([menu])}>
                <Trash2 />
                {tr("Remove from playlist")}
              </button>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}
export function PlaylistDialog({
  s,
  m,
  warn,
  refresh,
}: {
  s: Session;
  m: MusicProps["m"];
  warn: MusicProps["warn"];
  refresh: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [choices, set] = useState<Item[]>([]),
    [name, type] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const close = () => m.addToList([]);
  useEffect(() => {
    ref.current?.showModal();
    collect(s, "/Items", playlistQuery)
      .then((r) => set(r.filter((i) => i.MediaType !== "Video")))
      .catch((e) => fail(String(e)));
  }, []);
  async function add(id?: string) {
    wait(true);
    try {
      const ids = m.adding.map((i) => i.Id);
      if (id) {
        const existing = new Set(
          (await collect(s, "/Playlists/" + id + "/Items")).map((x) => x.Id),
        );
        const unique = [...new Set(ids)].filter((x) => !existing.has(x));
        const addIds =
          unique.length === ids.length ||
          !window.confirm(tr("Skip duplicate songs?"))
            ? ids
            : unique;
        if (!addIds.length) {
          fail(tr("Already in this playlist"));
          wait(false);
          return;
        }
        for (let k = 0; k < addIds.length; k += 75)
          await api(
            s,
            "/Playlists/" + id + "/Items",
            { ids: addIds.slice(k, k + 75).join(",") },
            "POST",
          );
      } else
        await api(s, "/Playlists", {}, "POST", {
          Name: name.trim(),
          Ids: ids,
          UserId: s.user,
          MediaType: "Audio",
          IsPublic: false,
        });
      close();
      refresh();
      warn(tr("Saved to playlist"));
    } catch (e) {
      fail(String(e));
      wait(false);
    }
  }
  return (
    <dialog className="playlistDialog musicMenu" ref={ref} onCancel={close}>
      <h2>
        {tr("Add to playlist")}
        <button className="icon" onClick={close}>
          <X />
        </button>
      </h2>
      <p>
        {m.adding.length === 1
          ? m.adding[0].Name
          : m.adding.length + tr(" songs")}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input
          autoFocus
          aria-label={tr("New playlist name")}
          placeholder={tr("New playlist name")}
          value={name}
          onChange={(e) => type(e.target.value)}
        />
        <button className="primary" disabled={!name.trim() || busy}>
          {tr("Create")}
        </button>
      </form>
      {error && <p role="alert">{tr(error)}</p>}
      <div>
        {choices.map((i) => (
          <button key={i.Id} disabled={busy} onClick={() => add(i.Id)}>
            <ListMusic />
            {i.Name}
          </button>
        ))}
      </div>
    </dialog>
  );
}
