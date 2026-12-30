import { tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { api, list, Item, clock, seconds } from "./client";
import { MusicProps, artist, Like, Sleeve } from "./MusicPlayer";
import {
  Play,
  Shuffle,
  Plus,
  ListPlus,
  ListEnd,
  LoaderCircle,
  AudioLines,
  X,
} from "lucide-react";
const tabs = [
  "Overview",
  "Albums",
  "Artists",
  "Songs",
  "Playlists",
  "Liked songs",
] as const;
type Tab = (typeof tabs)[number];
export type MusicPage = { library: Item; tab?: Tab; detail?: Item };
type Props = MusicProps & {
  favorites?: boolean;
  page: MusicPage;
  go: (page: MusicPage) => void;
  search: string;
  refresh: number;
};
type Group = {
  offset: number;
  title: string;
  tab: Tab;
  items: Item[];
  total: number;
};
export const playlistQuery = {
  includeItemTypes: "Playlist",
  recursive: true,
  sortBy: "SortName",
  fields: "ChildCount",
};
export function MusicLibrary(props: Props) {
  const {
    s,
    m,
    data,
    change,
    warn,
    favorites,
    page: { library, tab = "Overview", detail },
    go,
    search,
    refresh,
  } = props;
  const [groups, show] = useState<Group[]>([]),
    [busy, wait] = useState(true),
    [error, fail] = useState(""),
    [adding, pick] = useState<Item>(),
    [rev, reload] = useState(0);
  const generation = useRef(0);
  const [preparing, prepare] = useState(false);
  const open = (detail: Item) => go({ library, detail });
  const simple = tab === "Overview" && !detail;
  const tracks = !search && detail && detail.Type !== "MusicArtist";
  const artistPage = detail?.Type === "MusicArtist";
  const sections: [Tab, string, string?][] = search
    ? [
        ["Songs", "Songs"],
        ["Albums", "Albums"],
        ["Artists", "Artists"],
        ["Playlists", "Playlists"],
      ]
    : artistPage
      ? [
          ["Albums", "Albums"],
          ["Songs", "Songs"],
        ]
      : tracks
        ? [["Songs", "Tracks"]]
        : simple
          ? [
              ["Albums", "Recently added", "DateCreated"],
              ["Songs", "Recently played", "DatePlayed"],
              ["Artists", "Artists"],
            ]
          : [[tab, tab]];
  async function get(
    t: Tab,
    title: string,
    sort?: string,
    start = 0,
    batch = false,
  ) {
    const playlist = detail?.Type === "Playlist" && !search;
    const album = detail?.Type === "MusicAlbum" && !search;
    const artistId = artistPage && !search ? detail.Id : undefined;
    const type =
      t === "Albums" ? "MusicAlbum" : t === "Playlists" ? "Playlist" : "Audio";
    const limit =
      batch || playlist || album ? 500 : search ? 12 : simple ? 8 : 80;
    const q = {
      parentId: album ? detail.Id : library.Id || undefined,
      recursive: true,
      fields: "ChildCount",
      searchTerm: search || undefined,
      sortBy:
        sort || (album ? "ParentIndexNumber,IndexNumber,SortName" : "SortName"),
      sortOrder: sort ? "Descending" : "Ascending",
      artistIds: artistId,
      isFavorite: t === "Liked songs" ? true : undefined,
      filters: sort === "DatePlayed" ? "IsPlayed" : undefined,
    };
    const load = (offset: number) =>
      list(
        s,
        playlist
          ? "/Playlists/" + detail.Id + "/Items"
          : t === "Artists"
            ? "/Artists"
            : "/Items",
        {
          ...(playlist
            ? { fields: "ChildCount" }
            : t === "Playlists"
              ? { ...playlistQuery, searchTerm: search || undefined }
              : t === "Artists"
                ? {
                    parentId: library.Id || undefined,
                    searchTerm: search || undefined,
                    sortBy: "SortName",
                    fields: "ChildCount",
                  }
                : { ...q, includeItemTypes: type }),
          ...(favorites ? { isFavorite: true } : {}),
          limit,
          startIndex: offset,
        },
      );
    const result = await load(start);
    const items = result.items.slice();
    while ((playlist || album) && items.length < result.total && items.length) {
      const extra = await load(items.length);
      if (!extra.items.length) break;
      items.push(...extra.items);
    }
    return {
      title,
      tab: t,
      items: items
        .map((i) => ({ ...i, musicLibraryId: library.Id }))
        .filter((i) =>
          t === "Playlists"
            ? i.MediaType !== "Video"
            : playlist
              ? i.Type === "Audio"
              : true,
        ),
      offset: start + items.length,
      total: result.total,
    };
  }
  useEffect(() => {
    let alive = true;
    prepare(false);
    wait(true);
    fail("");
    show([]);
    const id = setTimeout(
      async () => {
        const results = await Promise.allSettled(
          sections.map((args) => get(...args)),
        );
        if (!alive) return;
        show(
          results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
        );
        const bad = results.find((r) => r.status === "rejected");
        if (bad?.status === "rejected") fail(String(bad.reason));
        wait(false);
      },
      search ? 240 : 0,
    );
    return () => {
      alive = false;
      generation.current++;
      clearTimeout(id);
    };
  }, [library.Id, tab, detail?.Id, search, refresh, rev]);
  async function more(g: Group) {
    try {
      const part = await get(g.tab, g.title, undefined, g.offset);
      show((prev) =>
        prev.map((x) =>
          x === g ? { ...part, items: g.items.concat(part.items) } : x,
        ),
      );
    } catch (e) {
      warn(e);
    }
  }
  async function playList(
    g: Group,
    items: Item[],
    index: number,
    shuffle = false,
  ) {
    const request = ++generation.current;
    if (simple || search || tracks || g.offset >= g.total) {
      prepare(false);
      m.play(items, index, shuffle);
      return;
    }
    prepare(true);
    try {
      const all = [...items];
      let page = g;
      while (page.offset < page.total) {
        const part = await get(g.tab, g.title, undefined, page.offset, true);
        if (request !== generation.current) return;
        if (part.offset <= page.offset) break;
        all.push(...part.items);
        page = part;
      }
      m.play(all, index, shuffle);
    } catch (e) {
      if (request === generation.current) warn(e);
    } finally {
      if (request === generation.current) prepare(false);
    }
  }
  function queue(i: Item, next: boolean) {
    m.add(i, next);
    warn(tr(next ? "Playing next · " : "Added to queue · ") + i.Name);
  }
  const current = groups[0];
  return (
    <div className="music">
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
        <section className="albumHead">
          <Sleeve s={s} i={detail} size={500} />
          <div>
            <small>
              {artistPage
                ? tr("ARTIST")
                : tracks && detail.Type === "Playlist"
                  ? "PLAYLIST"
                  : "ALBUM"}
            </small>
            <h1>{detail.Name}</h1>
            <p>
              {[
                artist(detail),
                detail.ProductionYear,
                tracks && current && current.items.length + tr(" songs"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div>
              {tracks && !!current?.items.length && (
                <>
                  <button
                    className="primary"
                    onClick={() => m.play(current.items)}
                  >
                    <Play fill="currentColor" />
                    {tr("Play")}
                  </button>
                  <button
                    className="secondary"
                    onClick={() => m.play(current.items, 0, true)}
                  >
                    <Shuffle />
                    {tr("Shuffle")}
                  </button>
                </>
              )}
              <Like i={data(detail)} change={change} />
            </div>
          </div>
        </section>
      ) : (
        <h1>{favorites ? tr("Favorites") : simple ? library.Name : tr(tab)}</h1>
      )}
      {busy && <LoaderCircle className="spin" />}
      {preparing && (
        <p role="status">
          {tr("Preparing queue…")}{" "}
          <button
            onClick={() => {
              generation.current++;
              prepare(false);
            }}
          >
            {tr("Cancel")}
          </button>
        </p>
      )}
      {error && (
        <p role="alert">
          {tr(error)}{" "}
          <button onClick={() => reload((v) => v + 1)}>{tr("Retry")}</button>
        </p>
      )}
      {!busy &&
        !error &&
        !groups.some((g) =>
          g.items.some(
            (i) => !favorites || data(i).UserData?.IsFavorite !== false,
          ),
        ) && (
          <div className="empty">
            <AudioLines />{" "}
            {search
              ? tr("No matching music.")
              : favorites
                ? tr("Use the heart on a title to save it here.")
                : tab === "Playlists"
                  ? tr("Use + on a song to create a playlist.")
                  : tr("No music here yet.")}
          </div>
        )}
      {groups.map((g) => {
        const songs = g.tab === "Songs" || g.tab === "Liked songs";
        const items = g.items
          .map(data)
          .filter(
            (i) =>
              (!favorites && g.tab !== "Liked songs") ||
              i.UserData?.IsFavorite !== false,
          );
        if (!items.length) return null;
        return (
          <section key={g.title}>
            {(simple || search || artistPage) && (
              <h2>
                {tr(g.title)}
                {simple && !search && (
                  <button
                    className="showMusic"
                    onClick={() => go({ library, tab: g.tab })}
                  >
                    {tr("Show all")}
                  </button>
                )}
              </h2>
            )}
            {songs ? (
              <>
                {!tracks && !simple && !search && (
                  <div className="musicActions">
                    <button
                      className="primary"
                      onClick={() => playList(g, items, 0)}
                    >
                      <Play fill="currentColor" />
                      {tr("Play")}
                    </button>
                    <button
                      className="secondary"
                      onClick={() => playList(g, items, 0, true)}
                    >
                      <Shuffle />
                      {tr("Shuffle")}
                    </button>
                  </div>
                )}
                {items.map((i, n) => (
                  <div
                    className={
                      "songRow" +
                      (m.current?.item.Id === i.Id ? " currentSong" : "")
                    }
                    key={i.Id + "-" + n}
                  >
                    <button
                      className="songMain"
                      title={tr("Play ") + i.Name}
                      onClick={() => playList(g, items, n)}
                    >
                      <span>
                        {m.current?.item.Id === i.Id ? <AudioLines /> : n + 1}
                      </span>
                      <Sleeve s={s} i={i} size={96} />
                      <span>
                        <b>{i.Name}</b>
                        <p>{artist(i)}</p>
                      </span>
                    </button>
                    <button
                      className="songAlbum"
                      disabled={!i.AlbumId}
                      onClick={() =>
                        open({
                          Id: i.AlbumId!,
                          Type: "MusicAlbum",
                          Name: i.Album!,
                          AlbumArtist: artist(i),
                        })
                      }
                    >
                      {i.Album}
                    </button>
                    <Like i={i} change={change} />
                    <button
                      className="icon"
                      title={tr("Play next")}
                      onClick={() => queue(i, true)}
                    >
                      <ListPlus />
                    </button>
                    <button
                      className="icon"
                      title={tr("Add to queue")}
                      onClick={() => queue(i, false)}
                    >
                      <ListEnd />
                    </button>
                    <button
                      className="icon"
                      title={tr("Add to playlist")}
                      onClick={() => pick(i)}
                    >
                      <Plus />
                    </button>
                    <time>{clock(seconds(i))}</time>
                  </div>
                ))}
              </>
            ) : (
              <div className={simple && !search ? "musicRail" : "albumGrid"}>
                {items.map((i) => (
                  <button key={i.Id} onClick={() => open(i)}>
                    <Sleeve i={i} s={s} />
                    <b>{i.Name}</b>
                    <p>
                      {artist(i) ||
                        i.ProductionYear ||
                        (i.ChildCount ? i.ChildCount + tr(" items") : "")}
                    </p>
                  </button>
                ))}
              </div>
            )}
            {(!simple || search) && !tracks && g.offset < g.total && (
              <button className="secondary moreMusic" onClick={() => more(g)}>
                {tr("Load more")}
              </button>
            )}
          </section>
        );
      })}
      {adding && (
        <PlaylistDialog
          {...props}
          song={adding}
          close={() => pick(undefined)}
          saved={() => {
            pick(undefined);
            reload((n) => n + 1);
            warn("Saved to playlist");
          }}
        />
      )}
    </div>
  );
}
function PlaylistDialog({
  s,
  song,
  close,
  saved,
}: Props & { song: Item; close: () => void; saved: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [choices, set] = useState<Item[]>([]),
    [name, type] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    ref.current?.showModal();
    list(s, "/Items", playlistQuery)
      .then((r) => set(r.items.filter((i) => i.MediaType !== "Video")))
      .catch((e) => fail(String(e)));
  }, []);
  async function add(id?: string) {
    wait(true);
    try {
      if (id)
        await api(s, "/Playlists/" + id + "/Items", { ids: song.Id }, "POST");
      else
        await api(s, "/Playlists", {}, "POST", {
          Name: name.trim(),
          Ids: [song.Id],
          UserId: s.user,
          MediaType: "Audio",
          IsPublic: false,
        });
      saved();
    } catch (e) {
      fail(String(e));
      wait(false);
    }
  }
  return (
    <dialog className="playlistDialog" ref={ref} onCancel={close}>
      <h2>
        {tr("Add to playlist")}
        <button className="icon" onClick={close}>
          <X />
        </button>
      </h2>
      <p>{song.Name}</p>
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
      {choices.map((i) => (
        <button key={i.Id} disabled={busy} onClick={() => add(i.Id)}>
          <Sleeve i={i} s={s} size={96} />
          {i.Name}
        </button>
      ))}
    </dialog>
  );
}
