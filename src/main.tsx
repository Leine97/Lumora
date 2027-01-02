import { useCasting, useTVReceiver } from "./Casting";
import { Upcoming } from "./Upcoming";
import { Room, Together } from "./SyncPlay";
import { CalendarDays, Users } from "lucide-react";
import { Requests, useSeerr, SubtitleSearch } from "./Discovery";
import { Ticket, Captions } from "lucide-react";
import { SoundSettings } from "./Sound";
import { OutputSetting } from "./OutputSetting";
import { Globe, ChevronDown } from "lucide-react";
import { useLanguage, setLanguage, german, tr } from "./i18n";
import { watching, expiryMonths, expiryOptions } from "./watching";
import { Playlists } from "./Playlists";
import {
  read as readMusic,
  save as saveMusic,
  useOfflineMusic,
} from "./musicData";
import { MusicSettings } from "./MusicPanels";
import {
  PlaylistDialog,
  MusicLibrary,
  MusicPage,
  MusicNav,
} from "./MusicLibrary";
import { useMusic, MusicBar } from "./MusicPlayer";
import { Trash2 } from "lucide-react";
import { Admin, RefreshMedia } from "./Admin";
import { Music2, ShieldCheck } from "lucide-react";
import { version } from "../package.json";
import { Avatar } from "./Avatar";
import { About } from "./About";
import { UpdateProvider, UpdateSettings, useUpdateBlock } from "./Updates";
import { Download, DownloadCloud, CircleCheck } from "lucide-react";
import {
  Downloads,
  DownloadSettings,
  applyWatchState,
  useDownloads,
  pending as localProgress,
  Store,
} from "./Downloads";
import React, {
  useEffect,
  useCallback,
  useRef,
  useState,
  createContext,
  useContext,
} from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SkipSettings, useSkipPreferences } from "./Segments";
import { AudioPreferences } from "./AudioPreferences";
import { useSpotlight } from "./spotlight";
import {
  Pause,
  Radio,
  Pin,
  PinOff,
  ChevronLeft,
  ChevronRight,
  Home,
  Film,
  Tv,
  Layers,
  Folder,
  Heart,
  History,
  Settings2,
  Search,
  X,
  Play,
  Info,
  Check,
  Star,
  RefreshCw,
  CloudOff,
  LogOut,
  Eye,
  EyeOff,
  MonitorPlay,
  SkipForward,
  Clapperboard,
  LoaderCircle,
  UserRound,
  RotateCcw,
  ListVideo,
  Ellipsis,
  Menu,
  ArrowUpDown,
  Library,
} from "lucide-react";
import {
  Session,
  Item,
  Track,
  UserData,
  api,
  list,
  art,
  fullName,
  position,
  progress,
  seconds,
  length,
  episode,
  sample,
  demo,
  demoAll,
  saveLocal,
  videos,
  seriesEpisodes,
  item,
} from "./client";
import { qualities } from "./PlayerTools";
import Player from "./Player";
import "@fontsource-variable/inter";
import "./style.css";
import mobileStyles from "./mobile.css?inline";
import { setupTV, rememberTVFocus, restoreTVFocus } from "./tv";
import "./tv.css";
import "./story.css";
import { android, compact, startFullscreen, tv } from "./android";
if (tv) setupTV();
else {
  const style = document.createElement("style");
  style.textContent = mobileStyles;
  document.head.append(style);
}

const logo = (
  <div className="logo">
    <img src="/lumora.svg" alt="" />
    Lumora
  </div>
);
const spinner = <LoaderCircle className="spin" />;
const sections = [
  ["Home", Home],
  ["Movies", Film],
  ["Series", Tv],
  ["Collections", Layers],
  ["Favorites", Heart],
  ["Continue watching", History],
  ["Downloads", Download],
] as const;
const icon = (name: string) =>
  sections.find(([n]) => n === name)?.[1] || Folder;
type Page = {
  about?: boolean;
  music?: MusicPage;
  playlists?: boolean;
  videoList?: Item;
  admin?: boolean;
  originalQuery?: string;
  title: string;
  folder?: Item;
  detail?: Item;
  items?: Item[];
};
type Row = "Continue watching";
function isPlaylistView(f: Item) {
  return (
    f.CollectionType?.toLowerCase() === "playlists" ||
    f.Type === "PlaylistsFolder" ||
    f.Name.trim().toLowerCase() === "playlists"
  );
}
const deletableMedia = (i: Item) =>
  ["Series", "Movie", "Episode", "MusicVideo", "Video", "Audio"].includes(
    i.Type,
  );
function ConfirmDelete({
  s,
  target,
  cancel,
  deleted,
}: {
  s: Session;
  target: Item;
  cancel: () => void;
  deleted: () => void;
}) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    modal.current?.showModal();
  }, []);
  async function confirm() {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await api(s, "/AdminMedia/" + target.Id, {}, "DELETE", {
        Type: target.Type,
        Name: target.Name,
        EntireSeries: target.Type === "Series",
      });
      deleted();
    } catch (e) {
      fail(String(e));
      wait(false);
    }
  }
  return (
    <dialog
      className="playlistDialog confirmDelete"
      ref={modal}
      aria-labelledby="delete-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
    >
      <h2 id="delete-title">
        {tr(
          target.Type === "Series"
            ? "Delete entire series?"
            : "Delete from Jellyfin?",
        )}
      </h2>
      <strong>{fullName(target)}</strong>
      <p>
        {episode(target) ||
          [target.Artists?.join(", "), target.Album, target.ProductionYear]
            .filter(Boolean)
            .join(" · ")}
      </p>
      <p>
        {tr(
          target.Type === "Series"
            ? "This permanently deletes all seasons, episodes and their files from the server for everyone."
            : "This permanently deletes the media files for this item from the server for everyone. This can include multiple versions.",
        )}
      </p>
      {error && <p role="alert">{tr(error)}</p>}
      <footer>
        <button
          autoFocus
          className="secondary"
          disabled={busy}
          onClick={cancel}
        >
          {tr("Cancel")}
        </button>
        <button className="primary" disabled={busy} onClick={confirm}>
          <Trash2 />
          {tr(
            busy
              ? "Deleting…"
              : target.Type === "Series"
                ? "Delete series"
                : "Delete",
          )}
        </button>
      </footer>
    </dialog>
  );
}
type MediaTarget = {
  refreshMetadata?: () => void;
  i: Item;
  row?: Row;
  episodes?: Item[];
  details?: boolean;
  start?: () => void;
  open?: () => void;
  pin?: () => void;
  pinned?: boolean;
  radio?: () => void;
};
type Popup = MediaTarget & { x: number; y: number };
type Context = {
  mediaMenu: (event: React.MouseEvent, target: MediaTarget) => void;
  askDelete?: (i: Item) => void;
  mark: (target: Item, played: boolean, children?: Item[]) => Promise<void>;
  removeFrom: (i: Item, row: Row) => Promise<void>;
  seerr: string;
  subtitlesAllowed: boolean;
  admin: boolean;
  avatarTag?: string;
  reload: () => void;
  downloads: Store;
  s: Session;
  go: (p: Page) => void;
  play: (i: Item, restart?: boolean) => void;
  change: (i: Item, k: "IsFavorite" | "Played") => void;
  data: (i: Item) => Item;
  refresh: number;
  spotlight: ReturnType<typeof useSpotlight>;
  playing: boolean;
  warn: (e: unknown) => void;
};
const ctx = createContext<Context>(null!);
const useApp = () => useContext(ctx);
function Welcome({ enter }: { enter: (s: Session) => void }) {
  const [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, set] = useState("");
  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    set("");
    const f = new FormData(e.currentTarget);
    try {
      if (!isTauri()) throw "Open Lumora to connect to Jellyfin.";
      const server = String(f.get("server")).trim();
      const session = await invoke<Session>("connect", {
        server: server.includes("://") ? server : "https://" + server,
        name: f.get("name"),
        password: f.get("password"),
        remember: f.has("remember"),
      });
      localStorage.setItem("server", session.server);
      enter(session);
    } catch (e) {
      set(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="welcome">
      <article>
        {logo}
        <div className="intro">
          <h1>
            {tr("Your library.")}
            <br />
            <em>{tr("Your way.")}</em>
          </h1>
          <p>{tr("Your movies and series, all in one place.")}</p>
        </div>
        <div className="filmstrip" aria-hidden="true">
          {["skyline.png", "falling.png", "flare.png"].map((image) => (
            <img key={image} src={"/art/" + image} alt="" />
          ))}
        </div>
      </article>
      <section>
        <form onSubmit={login}>
          <h1>{tr("Connect to Jellyfin")}</h1>
          <p>{tr("Sign in with your Jellyfin server account.")}</p>
          <label>
            {tr("Server address")}
            <input
              required
              name="server"
              autoFocus={!compact() && !tv}
              defaultValue={localStorage.getItem("server") || ""}
              placeholder="http://192.168.1.10:8096"
              autoCapitalize="off"
            />
          </label>
          <label>
            {tr("Username")}
            <input
              name="name"
              required
              autoComplete="username"
              placeholder={tr("Your username")}
            />
          </label>
          <label>
            {tr("Password")}
            <div className="password">
              <input
                type={show ? "text" : "password"}
                name="password"
                autoComplete="current-password"
                placeholder={tr("Your password")}
              />
              <button
                type="button"
                className="icon"
                aria-label={show ? tr("Hide password") : tr("Show password")}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </label>
          <label className="check">
            <input type="checkbox" name="remember" defaultChecked />
            {tr("Keep me signed in")}
          </label>
          {error && <p role="alert">{tr(error)}</p>}
          <button disabled={busy} className="primary">
            {busy ? spinner : <Play fill="currentColor" />}
            {busy ? tr("Connecting…") : tr("Sign in")}
          </button>
          <button
            type="button"
            disabled={busy}
            className="sample"
            onClick={() => enter(demo)}
          >
            {tr("Explore the sample library")} <ChevronRight />
          </button>
        </form>
      </section>
    </div>
  );
}
function Cover({
  i,
  wide = false,
  large = false,
}: {
  i: Item;
  wide?: boolean;
  large?: boolean;
}) {
  const { s } = useApp();
  return (
    <div className="cover">
      <img
        key={art(s, i, wide, large)}
        loading={large ? "eager" : "lazy"}
        src={art(s, i, wide, large)}
        alt=""
        onError={(e) => (e.currentTarget.hidden = true)}
      />
      {!wide && s.demo && <b className={"lettering f" + i.clip}>{i.Name}</b>}
    </div>
  );
}
function Meta({ i }: { i: Item }) {
  return (
    <div className="meta">
      {!!i.CommunityRating && (
        <strong>
          <Star fill="currentColor" />
          {i.CommunityRating.toFixed(1)}
        </strong>
      )}
      {i.ProductionYear && <span>{i.ProductionYear}</span>}
      {i.OfficialRating && <span className="rating">{i.OfficialRating}</span>}
      {!!seconds(i) && (
        <span>{i.art != null ? tr("Preview") : length(seconds(i))}</span>
      )}
      <span>{i.Genres?.slice(0, 2).join(" · ")}</span>
    </div>
  );
}
function Favorite({ i }: { i: Item }) {
  const { change } = useApp();
  const on = i.UserData?.IsFavorite;
  return (
    <button
      className={"round " + (on ? "on" : "")}
      title={on ? tr("Remove from favorites") : tr("Add to favorites")}
      onClick={() => change(i, "IsFavorite")}
    >
      <Heart fill={on ? "currentColor" : "none"} />
    </button>
  );
}
function SaveVideo({
  i,
  row = false,
  menu = false,
}: {
  i: Item;
  row?: boolean;
  menu?: boolean;
}) {
  const { downloads: d, go } = useApp();
  if (d.s.demo || !["Movie", "Episode"].includes(i.Type)) return null;
  const saved = d.catalog.list.some((r) => r.item.Id === i.Id);
  const queued = d.jobs.some((j) => j.item.Id === i.Id);
  const label = saved
    ? "Downloaded"
    : queued
      ? "View downloads"
      : i.Type === "Movie"
        ? "Download movie"
        : "Download episode";
  return (
    <button
      className={
        (menu ? "menuAction" : row ? "icon" : "round") +
        " saveVideo" +
        (saved || queued ? " on" : "")
      }
      title={tr(label)}
      aria-label={tr(label) + " · " + fullName(i)}
      onClick={() =>
        saved || queued ? go({ title: "Downloads" }) : d.add([i])
      }
    >
      {saved ? <CircleCheck /> : queued ? <DownloadCloud /> : <Download />}
      {menu && (saved ? tr("View downloads") : tr(label))}
    </button>
  );
}
function MediaActions({ target, close }: { target: Popup; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { data, go, play, mark, removeFrom, change, askDelete, s, warn } =
    useApp();
  const { row, episodes, details, start, open, pin, pinned, radio } = target;
  const i = data(target.i),
    series = i.Type === "Series",
    video =
      series || ["Episode", "Movie", "Video", "MusicVideo"].includes(i.Type);
  const watched = !row && !!i.UserData?.Played,
    liked = i.UserData?.IsFavorite;
  React.useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    el.style.left =
      Math.max(8, Math.min(target.x, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top =
      Math.max(8, Math.min(target.y, innerHeight - el.offsetHeight - 8)) + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
    const dismiss = () => {
      if (!el.matches(":popover-open")) close();
    };
    el.addEventListener("toggle", dismiss);
    return () => el.removeEventListener("toggle", dismiss);
  }, [target]);
  async function watch() {
    try {
      const children = series
        ? (episodes ?? (await seriesEpisodes(s, i.Id)))
        : undefined;
      await mark(i, !watched, children);
    } catch (e) {
      warn(e);
    }
  }
  return (
    <div
      ref={ref}
      className="videoMenu"
      popover="auto"
      onClick={() => ref.current?.hidePopover()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {video && (
        <button onClick={start ?? (() => play(i))}>
          <Play />
          {tr("Play")}
        </button>
      )}
      {row && (
        <button onClick={() => removeFrom(i, row)}>
          <X />
          {tr("Remove from")} {tr(row)}
        </button>
      )}
      {video && (
        <button onClick={watch}>
          {watched ? <EyeOff /> : <Check />}
          {tr(
            series
              ? watched
                ? "Mark series unwatched"
                : "Mark series watched"
              : watched
                ? "Mark unwatched"
                : "Mark watched",
          )}
        </button>
      )}
      <button onClick={() => change(i, "IsFavorite")}>
        <Heart fill={liked ? "currentColor" : "none"} />
        {tr(liked ? "Remove from favorites" : "Add to favorites")}
      </button>
      {radio && (
        <button onClick={radio}>
          <Radio />
          {tr("Start radio")}
        </button>
      )}
      {pin && (
        <button onClick={pin}>
          {pinned ? <PinOff /> : <Pin />}
          {tr(pinned ? "Unpin from sidebar" : "Pin to sidebar")}
        </button>
      )}
      <SaveVideo i={i} menu />
      {i.SeriesId && (
        <button
          onClick={() =>
            go({
              title: fullName(i),
              detail: { Id: i.SeriesId!, Name: fullName(i), Type: "Series" },
            })
          }
        >
          <Tv />
          {tr("View series")}
        </button>
      )}
      {!details && (
        <button onClick={open ?? (() => go({ title: i.Name, detail: i }))}>
          <Info />
          {tr(
            i.Type === "BoxSet"
              ? "Open collection"
              : i.Type === "Playlist"
                ? "Open playlist"
                : "Details",
          )}
        </button>
      )}
      {target.refreshMetadata && (
        <button className="refreshMedia" onClick={target.refreshMetadata}>
          <RefreshCw />
          {tr("Refresh metadata")}
        </button>
      )}
      {askDelete && deletableMedia(i) && (
        <button className="deleteMedia" onClick={() => askDelete(i)}>
          <Trash2 />
          {tr("Delete from server")}
        </button>
      )}
    </div>
  );
}
function Card({
  value,
  wide = false,
  row,
}: {
  value: Item;
  wide?: boolean;
  row?: Row;
}) {
  const { go, play, data, mediaMenu } = useApp(),
    i = data(value),
    played = i.UserData?.Played,
    pct = progress(i),
    collection = i.Type === "BoxSet";
  const open = () =>
    go(
      collection ? { title: i.Name, folder: i } : { title: i.Name, detail: i },
    );
  return (
    <div
      className={"card " + (wide ? "wide" : "")}
      onContextMenu={(e) => mediaMenu(e, { i, row, open })}
    >
      <div className="picture">
        <button
          className="imageButton"
          data-item-id={tv ? i.Id : undefined}
          onClick={open}
          aria-label={tr("Details for ") + fullName(i)}
        >
          <Cover i={i} wide={wide} />
        </button>
        {played && (
          <span className="watched">
            <Check />
          </span>
        )}
        {!collection && (
          <>
            <button
              className="round quick"
              title={tr("Play ") + fullName(i)}
              onClick={() => play(i)}
            >
              <Play fill="currentColor" />
            </button>
            <Favorite i={i} />
            <SaveVideo i={i} />
          </>
        )}
        {pct > 0 && !played && (
          <div className="progress">
            <div style={{ width: pct + "%" }} />
          </div>
        )}
      </div>
      <button
        className="mobileOnly cardMenu"
        aria-label={tr("More options for ") + fullName(i)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: r.right,
              clientY: r.bottom,
            }),
          );
        }}
      >
        <Ellipsis />
      </button>
      <button className="caption" onClick={open}>
        <b>{fullName(i)}</b>
        <span>
          {episode(i) ||
            (wide && pct
              ? length(seconds(i) - position(i)) + tr(" left")
              : [
                  i.ProductionYear,
                  i.Type === "Series" ? tr("Series") : i.Genres?.[0],
                ]
                  .filter(Boolean)
                  .join(" · "))}
        </span>
      </button>
    </div>
  );
}
function Rail({
  title,
  items,
  wide = false,
  link,
}: {
  title: string;
  items: Item[];
  wide?: boolean;
  link?: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    { go } = useApp();
  if (!items.length) return null;
  return (
    <section className="shelf" data-shelf={title}>
      <h2>
        {tr(title)}
        <div>
          <button
            onClick={() =>
              go({ title: link || title, items: link ? undefined : items })
            }
          >
            {tr("Show all")}
          </button>
          {[-1, 1].map((n) => (
            <button
              key={n}
              className="icon"
              aria-label={(n < 0 ? tr("Previous ") : tr("Next ")) + title}
              onClick={() =>
                ref.current?.scrollBy({
                  left: n * ref.current.clientWidth * 0.86,
                  behavior: "smooth",
                })
              }
            >
              {n < 0 ? <ChevronLeft /> : <ChevronRight />}
            </button>
          ))}
        </div>
      </h2>
      <div ref={ref} className={"rail " + (wide ? "land" : "")}>
        {items.map((i) => (
          <Card
            key={i.Id}
            value={i}
            wide={wide}
            row={title === "Continue watching" ? title : undefined}
          />
        ))}
      </div>
    </section>
  );
}
function Spotlight({ items }: { items: Item[] }) {
  const { go, data, play, spotlight, playing, mediaMenu } = useApp();
  // Draw without replacement. Keep the dots in library order for manual selection.
  const [index, select] = useState(() =>
    Math.floor(Math.random() * items.length),
  );
  const seen = useRef(new Set([index]));
  const history = useRef<number[]>([]);
  function showTitle(n: number) {
    if (n === index) return;
    history.current.push(index);
    if (history.current.length > items.length) history.current.shift();
    seen.current.add(n);
    select(n);
  }
  function advance() {
    const available = items
      .map((_, n) => n)
      .filter((n) => !seen.current.has(n));
    if (!available.length) {
      seen.current.clear();
      // The first draw of a new cycle cannot repeat the last one.
      for (let n = 0; n < items.length; n++) if (n !== index) available.push(n);
    }
    showTitle(available[Math.floor(Math.random() * available.length)]);
  }
  function previous() {
    const n =
      history.current.pop() ?? (index + items.length - 1) % items.length;
    seen.current.add(n);
    select(n);
  }
  const [hover, setHover] = useState(false);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (items.length < 2 || hover || spotlight.paused || playing) return;
    const id = setInterval(() => {
      if (
        !document.hidden &&
        !(tv && bar.current?.contains(document.activeElement)) &&
        (bar.current?.getBoundingClientRect().bottom ?? 0) > 100
      )
        advance();
    }, spotlight.ms);
    return () => clearInterval(id);
  }, [items.length, hover, spotlight.ms, spotlight.paused, playing, index]);

  if (!items.length) return null;
  const i = data(items[index % items.length]);
  return (
    <section
      ref={bar}
      className="hero spotlight"
      onContextMenu={(e) => mediaMenu(e, { i })}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <Cover i={i} large wide />
      <div className="copy">
        <h1 title={i.Name}>{i.Name}</h1>
        <Meta i={i} />
        <p>{i.Overview}</p>
        <div className="actions">
          <button className="primary" onClick={() => play(i)}>
            <Play fill="currentColor" />
            {position(i) > 0 ? tr("Resume") : tr("Play")}
          </button>
          <button
            className="secondary"
            onClick={() => go({ title: i.Name, detail: i })}
          >
            <Info />
            Details
          </button>
          <Favorite i={i} />
        </div>
      </div>
      {items.length > 1 && (
        <div className="dots">
          <button
            className="step"
            title={
              spotlight.paused ? tr("Start rotation") : tr("Pause rotation")
            }
            onClick={() => spotlight.pause(!spotlight.paused)}
          >
            {spotlight.paused ? (
              <Play fill="currentColor" />
            ) : (
              <Pause fill="currentColor" />
            )}
          </button>
          {items.length > 7 ? (
            <>
              <button
                className="step"
                title={tr("Previous title")}
                onClick={previous}
              >
                <ChevronLeft />
              </button>
              <button
                className="step"
                title={tr("Next title")}
                onClick={advance}
              >
                <ChevronRight />
              </button>
            </>
          ) : (
            items.map((v, n) => (
              <button
                key={v.Id}
                title={v.Name}
                className={index % items.length === n ? "current" : ""}
                onClick={() => showTitle(n)}
              />
            ))
          )}
        </div>
      )}
    </section>
  );
}
const homeData = {
  resume: [] as Item[],
  movies: [] as Item[],
  series: [] as Item[],
};
function Landing({ library: h }: { library: typeof homeData }) {
  const { spotlight } = useApp();
  const recent =
    spotlight.fallback === "movies"
      ? h.movies
      : spotlight.fallback === "series"
        ? h.series
        : [...h.movies, ...h.series].sort(
            (a, b) =>
              (Date.parse(b.DateCreated || "") || 0) -
              (Date.parse(a.DateCreated || "") || 0),
          );
  const featured = spotlight.items.length
    ? spotlight.items
    : spotlight.fallback === "hide" && spotlight.choice !== "recent"
      ? []
      : recent.slice(0, 5);
  return (
    <>
      {spotlight.visible && featured.length > 0 && (
        <Spotlight key={featured.map((i) => i.Id).join(",")} items={featured} />
      )}
      <Rail
        title="Continue watching"
        items={h.resume.slice(0, 24)}
        wide
        link="Continue watching"
      />
      <Rail title="Latest series" items={h.series} link="Series" />
      <Rail title="Recently added movies" items={h.movies} link="Movies" />
      {!Object.values(h).some((x) => x.length) && (
        <p className="empty">
          {tr("No movies or series here yet. Choose a library in the sidebar.")}
        </p>
      )}
    </>
  );
}
function Details({ value }: { value: Item }) {
  const {
      admin,
      mediaMenu,
      askDelete,
      subtitlesAllowed,
      reload,
      downloads,
      s,
      data,
      change,
      play,
      go,
      warn,
      mark,
      refresh,
    } = useApp(),
    [full, set] = useState(value),
    [eps, episodes] = useState<Item[]>([]),
    [season, pick] = useState<number>(),
    [loading, wait] = useState(true);
  const [finding, findSubs] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const i = data(full),
    series = i.Type === "Series",
    seasons = [...new Set(eps.map((v) => v.ParentIndexNumber ?? 1))];
  const all = eps.map(data);
  const first =
    all.find((v) => position(v) > 0 && !v.UserData?.Played) ||
    all.find((v) => !v.UserData?.Played) ||
    all[0];
  const selected = season ?? first?.ParentIndexNumber ?? seasons[0];
  const visible = all.filter((v) => (v.ParentIndexNumber ?? 1) === selected);
  const [saving, save] = useState(false);
  async function setWatch(scope: "season" | "title", played: boolean) {
    if (saving) return;
    save(true);
    if (series) pick(selected);
    try {
      if (scope === "season") {
        let id = visible.find((v) => v.SeasonId)?.SeasonId;
        if (!s.demo && !id)
          id = (await list(s, "/Shows/" + i.Id + "/Seasons")).items.find(
            (v) => v.IndexNumber === selected,
          )?.Id;
        if (!id && !s.demo) throw "Jellyfin couldn’t identify this season.";
        await mark(
          {
            Id: id || i.Id + "-season-" + selected,
            Type: "Season",
            Name: "Season " + selected,
            SeriesId: i.Id,
          },
          played,
          visible,
        );
      } else await mark(i, played, all);
    } catch (e) {
      warn(e);
    } finally {
      save(false);
    }
  }
  function watchControl(scope: "season" | "title") {
    const group = scope === "season" ? visible : all;
    const watched = group.length
      ? group.every((v) => v.UserData?.Played)
      : !!i.UserData?.Played;
    const partial =
      !watched && group.some((v) => v.UserData?.Played || position(v) > 0);
    const noun = scope === "season" ? "season " : series ? "series " : "";
    return (
      <div className="watchControl">
        <button
          className="secondary"
          aria-label={tr("Mark " + noun + (watched ? "unwatched" : "watched"))}
          disabled={saving || (series && loading)}
          onClick={() => setWatch(scope, !watched)}
        >
          {watched ? <EyeOff /> : <Check />}
          <span className="watchLong">
            {tr("Mark " + noun + (watched ? "unwatched" : "watched"))}
          </span>
          <span className="mobileOnly watchShort">
            {tr(watched ? "Unwatched" : "Watched")}
          </span>
        </button>
        {partial && (
          <button
            className="icon"
            title={tr("Mark " + noun + "unwatched")}
            aria-label={tr("Mark " + noun + "unwatched")}
            disabled={saving}
            onClick={() => setWatch(scope, false)}
          >
            <EyeOff />
          </button>
        )}
      </div>
    );
  }
  useEffect(() => {
    let active = true;
    item(s, value)
      .then((v) => active && set(v))
      .catch(warn);
    if (series)
      seriesEpisodes(s, i.Id)
        .then((v) => {
          if (active) episodes(v);
        })
        .catch(warn)
        .finally(() => wait(false));
    return () => {
      active = false;
    };
  }, [value.Id, refresh]);
  const target = series ? first : i;
  const showMenu = (e: React.MouseEvent) =>
    mediaMenu(e, {
      i,
      details: true,
      episodes: loading ? undefined : all,
      refreshMetadata: admin ? () => setRefreshing(true) : undefined,
    });
  const canFind = subtitlesAllowed && ["Movie", "Episode"].includes(i.Type);
  return (
    <>
      {admin && refreshing && (
        <RefreshMedia i={i} s={s} warn={warn} refresh={reload} close={() => setRefreshing(false)} />
      )}
      <section className="hero details" onContextMenu={showMenu}>
        <Cover i={i} wide large />
        <div className="copy">
          <small>
            <i />
            {tr(i.Type.toUpperCase())}
          </small>
          <h1>{fullName(i)}</h1>
          {episode(i) && <h3>{episode(i)}</h3>}
          <Meta i={i} />
          <div className="actions">
            <button
              className="primary"
              disabled={!target}
              onClick={() => play(target)}
            >
              <Play fill="currentColor" />
              {target && position(target) ? tr("Resume") : tr("Play")}
              {series && first
                ? " S" + first.ParentIndexNumber + " E" + first.IndexNumber
                : ""}
            </button>
            {!!target && position(target) > 0 && (
              <button
                className="round restartTitle"
                title={tr("Start over")}
                onClick={() => play(target, true)}
              >
                <RotateCcw />
              </button>
            )}
            <Favorite i={i} />
            <SaveVideo i={i} />
            {admin && (
              <button
                className="round mediaMore"
                aria-label={tr("More options for ") + i.Name}
                title={tr("More")}
                onClick={showMenu}
              >
                <Ellipsis />
              </button>
            )}
            {watchControl("title")}
          </div>
        </div>
      </section>
      <div className="synopsis">
        {i.Overview && <p>{i.Overview}</p>}
        {(i.SeriesId || canFind) && (
          <div className="detailLinks">
            {i.SeriesId && (
              <button
                className="secondary viewSeries"
                onClick={() =>
                  go({
                    title: fullName(i),
                    detail: { Id: i.SeriesId!, Name: fullName(i), Type: "Series" },
                  })
                }
              >
                <Tv />
                {tr("View series")}
              </button>
            )}
            {canFind && (
              <button
                className="secondary"
                aria-expanded={finding}
                onClick={() => findSubs(!finding)}
              >
                <Captions />
                {tr("Find subtitles")}
              </button>
            )}
          </div>
        )}
        {canFind && finding && (
          <SubtitleSearch s={s} item={i} done={reload} />
        )}
      </div>
      {series && (
        <>
          <h2 className="seasonHeading">
            {tr("Episodes")}{" "}
            {seasons.length > 0 && (
              <select
                aria-label={tr("Season")}
                value={selected}
                onChange={(e) => pick(+e.target.value)}
              >
                {seasons.map((n) => (
                  <option key={n} value={n}>
                    {n ? tr("Season ") + n : tr("Specials")}
                  </option>
                ))}
              </select>
            )}
            <span className="spacer" />
            {!!visible.length && watchControl("season")}
            {!s.demo && visible.length > 0 && (
              <button
                className="secondary seasonDownload"
                onClick={() => {
                  downloads.add(visible);
                  go({ title: "Downloads" });
                }}
              >
                <Download />
                {tr("Download season")}
              </button>
            )}
          </h2>
          {loading
            ? spinner
            : eps.length === 0
              ? tr("No episodes available.")
              : visible.map((v) => (
                  <div
                    key={v.Id}
                    className="episode"
                    onContextMenu={(e) => mediaMenu(e, { i: v })}
                  >
                    <button onClick={() => play(v)}>
                      <Cover i={v} wide />
                      <div>
                        <b>
                          {v.IndexNumber}. {v.Name}
                        </b>
                        <p>{v.Overview}</p>
                      </div>
                      <span>{length(seconds(v))}</span>
                    </button>
                    <SaveVideo i={v} row />
                    <button
                      title={
                        v.UserData?.Played
                          ? tr("Mark unwatched")
                          : tr("Mark watched")
                      }
                      className={"icon " + (v.UserData?.Played ? "on" : "")}
                      onClick={() => change(v, "Played")}
                    >
                      <Check />
                    </button>
                    {askDelete && (
                      <button
                        className="icon mediaMore"
                        aria-label={tr("More options for ") + v.Name}
                        title={tr("More")}
                        onClick={(e) => mediaMenu(e, { i: v })}
                      >
                        <Ellipsis />
                      </button>
                    )}
                  </div>
                ))}
        </>
      )}
      {i.People?.length ? (
        <>
          <h2>{tr("Cast & crew")}</h2>
          <div className="cast">
            {i.People.slice(0, 18).map((v, n) => (
              <div key={n}>
                {v.PrimaryImageTag ? (
                  <img
                    loading="lazy"
                    src={
                      s.media +
                      "/Items/" +
                      v.Id +
                      "/Images/Primary?maxWidth=180"
                    }
                  />
                ) : (
                  <UserRound />
                )}
                <b>{v.Name}</b>
                <p>{v.Role || v.Type}</p>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}
const sampleSets = ["Beyond Earth", "After dark", "Into nature"].map(
  (Name, n) => ({
    Name,
    Id: "set" + n,
    Type: "BoxSet",
    clip: [0, 1, 3][n],
    art: [21, 5, 7][n],
  }),
);
function Browse({
  page,
  search,
  queue,
}: {
  page: Page;
  search: string;
  queue?: Item[];
}) {
  const { s, data, refresh } = useApp(),
    [sort, order] = useState("SortName"),
    [filter, setFilter] = useState(""),
    [items, set] = useState<Item[]>([]),
    [total, count] = useState(0),
    [busy, wait] = useState(true),
    [error, fail] = useState("");
  const seq = useRef(0),
    title = search ? "Search" : page.title,
    folder = search ? undefined : page.folder,
    land = !!queue;
  async function load(start = 0) {
    const id = ++seq.current;
    wait(true);
    fail("");
    try {
      const options = { startIndex: start, limit: 48 };
      let rows: Item[] = [],
        num = 0;
      if (queue) {
        rows = queue.slice(start, start + options.limit);
        num = queue.length;
      } else if (s.demo || (!search && page.items)) {
        rows = search
          ? demoAll.filter((i) =>
              (i.Name + " " + (i.Genres?.join(" ") || ""))
                .toLowerCase()
                .includes(search.toLowerCase()),
            )
          : page.items ||
            (folder
              ? sample.filter((i) => i.clip === folder.clip)
              : title === "Movies"
                ? sample.filter((i) => i.Type === "Movie")
                : title === "Series"
                  ? sample.filter((i) => i.Type === "Series")
                  : title === "Collections"
                    ? sampleSets
                    : title === "Favorites"
                      ? demoAll.filter((i) => data(i).UserData?.IsFavorite)
                      : []);
        rows = rows.filter(
          (v) =>
            !filter || !!data(v).UserData?.Played === (filter === "played"),
        );
        rows.sort((a, b) =>
          sort === "SortName"
            ? a.Name.localeCompare(b.Name)
            : sort === "CommunityRating"
              ? (b.CommunityRating || 0) - (a.CommunityRating || 0)
              : (b.ProductionYear || 0) - (a.ProductionYear || 0),
        );
        num = rows.length;
      } else {
        const result = await videos(s, {
          ...options,
          parentId: folder?.Id,
          recursive: folder?.Type !== "BoxSet",
          includeItemTypes:
            search || title === "Favorites"
              ? "Movie,Series,Episode,BoxSet,Video"
              : folder
                ? "Movie,Series,Video,BoxSet"
                : title === "Series"
                  ? "Series"
                  : title === "Collections"
                    ? "BoxSet"
                    : "Movie",
          searchTerm: search || undefined,
          isFavorite: title === "Favorites" ? true : undefined,
          isPlayed: filter ? filter === "played" : undefined,
          sortBy: sort,
          sortOrder: sort === "SortName" ? "Ascending" : "Descending",
        });
        rows = result.items;
        num = result.total;
      }
      if (seq.current === id) {
        set((old) => (start ? [...old, ...rows] : rows));
        count(rows.length ? num : start);
      }
    } catch (e) {
      if (seq.current === id) fail(String(e));
    } finally {
      if (seq.current === id) wait(false);
    }
  }
  useEffect(() => {
    set([]);
    count(0);
    wait(true);
    const t = setTimeout(() => void load(), search ? 230 : 0);
    return () => {
      seq.current++;
      clearTimeout(t);
    };
  }, [title, search, sort, filter, refresh, folder?.Id, queue]);
  const shown =
    title === "Favorites"
      ? items.filter((i) => data(i).UserData?.IsFavorite !== false)
      : items;
  return (
    <>
      <div className="heading">
        <h1>
          {folder ? title : tr(title)}
          {!!total && (
            <sub>
              {title === "Favorites" && items.length === total
                ? shown.length
                : total}
            </sub>
          )}
        </h1>
        {!land && (
          <div>
            <select
              aria-label={tr("Watch status")}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">{tr("All titles")}</option>
              <option value="unplayed">{tr("Unwatched")}</option>
              <option value="played">{tr("Watched")}</option>
            </select>
            <ArrowUpDown />
            <select
              aria-label={tr("Sort")}
              value={sort}
              onChange={(e) => order(e.target.value)}
            >
              <option value="SortName">{tr("Title A–Z")}</option>
              <option value="DateCreated">{tr("Date added")}</option>
              <option value="ProductionYear">{tr("Release year")}</option>
              <option value="CommunityRating">{tr("Rating")}</option>
            </select>
          </div>
        )}
      </div>
      <div className={"grid " + (land ? "land" : "")} aria-busy={busy}>
        {shown.map((i) => (
          <Card
            wide={land}
            key={i.Id}
            value={i}
            row={land ? (title as Row) : undefined}
          />
        ))}
      </div>
      {error ? (
        <div className="empty">
          <p>{tr(error)}</p>
          <button className="secondary" onClick={() => load()}>
            {tr("Try again")}
          </button>
        </div>
      ) : busy ? (
        <div className="empty">{spinner}</div>
      ) : !shown.length ? (
        <div className="empty">
          <Clapperboard />
          <p>
            {search
              ? tr("No matches for “") + search + "”"
              : title === "Favorites"
                ? tr("Use the heart on a title to save it here.")
                : tr("Nothing to show yet.")}
          </p>
        </div>
      ) : items.length < total ? (
        <button className="secondary more" onClick={() => load(items.length)}>
          {tr("Load more")}
        </button>
      ) : null}
    </>
  );
}
function Settings({ out, folders }: { out: () => void; folders: Item[] }) {
  const { s, spotlight, downloads, admin, go, reload, avatarTag, seerr } =
    useApp();
  const preferences = useSkipPreferences();
  return (
    <>
      <h1>{tr("Settings")}</h1>
      <div className="account">
        <Avatar s={s} id={s.user} name={s.name} tag={avatarTag} />
        <div>
          <h3>{s.name}</h3>
          <p>{tr(s.server)}</p>
        </div>
        <section className="accountActions">
          <label className="uiLocale" title={tr("Language")}>
            <Globe />
            <select
              aria-label={tr("Language")}
              value={german() ? "de" : "en"}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="en" lang="en">
                English
              </option>
              <option value="de" lang="de">
                Deutsch
              </option>
            </select>
            <ChevronDown />
          </label>
          <button
            className="secondary"
            onClick={() => go({ title: "About Lumora", about: true })}
          >
            <Info /> {tr("About Lumora")}
          </button>
          {admin && (
            <button
              className="secondary manage"
              onClick={() => go({ title: "Server management", admin: true })}
            >
              <ShieldCheck />
              {tr("Server management")}
            </button>
          )}
          <button className="secondary" onClick={out}>
            <LogOut />
            {s.demo ? tr("Exit sample library") : tr("Sign out")}
          </button>
        </section>
      </div>
      <div className="settings">
        <section className="spotSettings">
          <div>
            <h2>
              <Clapperboard />
              Spotlight
            </h2>
            <label className="check">
              <input
                type="checkbox"
                checked={spotlight.visible}
                onChange={(e) => spotlight.show(e.target.checked)}
              />
              {tr("Show spotlight")}
            </label>
            {spotlight.visible && (
              <p>
                {tr(spotlight.status) || tr("Checking Media Bar Enhanced…")}
              </p>
            )}
          </div>
          {spotlight.visible && (
            <>
              {!s.demo && (
                <label>
                  {tr("Featured content")}
                  <select
                    value={spotlight.choice}
                    onChange={(e) => spotlight.select(e.target.value)}
                  >
                    <option value="auto">Media Bar Enhanced · Auto</option>
                    <option value="custom">{tr("Custom Content")}</option>
                    {spotlight.choice.startsWith("list:") &&
                      !spotlight.names.includes(spotlight.choice.slice(5)) && (
                        <option value={spotlight.choice}>
                          {spotlight.choice.slice(5)} {tr("(unavailable)")}
                        </option>
                      )}
                    {spotlight.names.map((name) => (
                      <option key={name} value={"list:" + name}>
                        {name}
                      </option>
                    ))}
                    <option value="recent">{tr("Recently added")}</option>
                  </select>
                </label>
              )}
              {!s.demo && (
                <label>
                  {spotlight.choice === "recent"
                    ? tr("Show")
                    : tr("If unavailable")}
                  <select
                    value={
                      spotlight.choice === "recent" &&
                      spotlight.fallback === "hide"
                        ? "both"
                        : spotlight.fallback
                    }
                    onChange={(e) => spotlight.changeFallback(e.target.value)}
                  >
                    <option value="both">
                      {tr("Latest movies and series")}
                    </option>
                    <option value="movies">{tr("Latest movies")}</option>
                    <option value="series">{tr("Latest series")}</option>
                    {spotlight.choice !== "recent" && (
                      <option value="hide">{tr("Hide spotlight")}</option>
                    )}
                  </select>
                </label>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={!spotlight.paused}
                  onChange={(e) => spotlight.pause(!e.target.checked)}
                />
                {tr("Rotate every")} {spotlight.ms / 1000}s
              </label>
            </>
          )}
        </section>
        <section className="playbackPrefs">
          <h2>
            <MonitorPlay /> {tr("Playback")}
          </h2>
          <OutputSetting />
          <SoundSettings />
          <label>
            {tr("Continue watching · Hide after")}
            <select
              title={tr("Continue watching")}
              defaultValue={expiryMonths()}
              onChange={(e) => {
                localStorage.watchingMonths = e.target.value;
                reload();
              }}
            >
              {expiryOptions.map(([value, label]) => (
                <option key={value} value={value}>
                  {tr(label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("Streaming quality")}
            <select
              defaultValue={localStorage.quality || "0"}
              onChange={(e) => (localStorage.quality = e.target.value)}
            >
              {qualities.map(({ value: n, label }) => (
                <option key={n} value={n}>
                  {tr(label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("Skip interval")}
            <select
              defaultValue={localStorage.skip || "10"}
              onChange={(e) => (localStorage.skip = e.target.value)}
            >
              {[5, 10, 15, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {n} {tr("seconds")}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              defaultChecked={localStorage.auto !== "off"}
              onChange={(e) =>
                (localStorage.auto = e.target.checked ? "on" : "off")
              }
            />
            {tr("Play the next episode automatically")}
          </label>
          {!tv && (
            <label className="check">
              <input
                type="checkbox"
                defaultChecked={startFullscreen()}
                onChange={(e) => (localStorage.full = e.target.checked)}
              />
              {android
                ? tr("Start videos in landscape fullscreen")
                : tr("Start playback in fullscreen")}
            </label>
          )}
        </section>
        <section>
          <h2>
            <SkipForward />
            {tr("Skipping")}
          </h2>
          <SkipSettings {...preferences} />
        </section>
        {!s.demo && <AudioPreferences s={s} folders={folders} />}
        {!s.demo && <DownloadSettings d={downloads} />}
        <section className="requestPrefs">
          <h2>
            <Ticket />
            {tr("Requests")}
          </h2>
          <strong className={seerr === "Connected" ? "linked" : ""}>
            {tr(seerr)}
          </strong>
          <p>
            {tr(
              "Request movies and TV seasons from Seerr using your Jellyfin login.",
            )}
          </p>
          <p>
            {tr(
              "Requires the Jellyfin Enhanced plugin on your server with Seerr enabled and your account linked. The Requests tab appears automatically once connected.",
            )}
          </p>
          {!s.demo &&
            (seerr === "Connected" ? (
              <button
                className="secondary"
                onClick={() => go({ title: "Requests" })}
              >
                {tr("Open Requests")}
              </button>
            ) : (
              <button className="secondary" onClick={reload}>
                {tr("Check again")}
              </button>
            ))}
        </section>
        <UpdateSettings />
        <section className="settingsAbout">
          <div>
            {logo}
            <p>
              Version {version} ·{" "}
              {tv ? "Android TV" : android ? "Android" : "Windows"}
            </p>
            <p>
              {tr(
                "An independent Jellyfin player for your movies, series and music.",
              )}
            </p>
            {s.demo && (
              <p>
                {tr(
                  "The sample library features fictional titles and short, silent previews. Sample progress stays on this device.",
                )}
              </p>
            )}
          </div>
          {!android && (
            <div>
              <p>{tr("Keyboard controls")}</p>
              {[
                [tr("Search"), tr("Ctrl K")],
                [tr("Play or pause"), tr("Space")],
                [tr("Seek"), "←   →"],
                [tr("Fullscreen"), "F"],
                [tr("Mute"), "M"],
              ].map(([a, b]) => (
                <div key={a} className="key">
                  {a}
                  <kbd>{b}</kbd>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
function libraryNotice(reason: unknown) {
  const message = String(reason);
  if (/^(Session expired\.|Your account does not have permission)/.test(message))
    return { title: "Unable to access your library", detail: message };
  if (/^(Jellyfin returned (408|50[0234]) |Could not connect to Jellyfin|Jellyfin took too long)/.test(message))
    return {
      title: "Can't connect to Jellyfin",
      detail: "Check your connection or try again when the server is available.",
    };
  return {
    title: "Couldn't load your library",
    detail: "Try again in a moment.",
  };
}

function Shell({ s, out }: { s: Session; out: () => void }) {
  const [pages, nav] = useState<Page[]>([{ title: "Home" }]),
    page = pages.at(-1)!,
    [q, search] = useState(""),
    [h, home] = useState(homeData),
    [folders, libs] = useState<Item[]>([]),
    [problem, fail] = useState<ReturnType<typeof libraryNotice>>(),
    [loading, wait] = useState(true),
    [refresh, bump] = useState(0),
    [patch, patches] = useState<Record<string, UserData>>({}),
    [playing, watch] = useState<{
      i: Item;
      restart: boolean;
      groupSlot?: string;
      receiverKey?: number;
      playlist?: Item[];
    } | null>(null),
    [toast, msg] = useState(""),
    [opening, open] = useState(false);
  const spotlight = useSpotlight(s, refresh);
  const seerr = useSeerr(s, refresh);
  const sessionSubtitles = useRef(new Map<string, Track>());
  useEffect(() => {
    if (!playing) sessionSubtitles.current.clear();
  }, [playing]);
  const [subtitlesAllowed, allowSubtitles] = useState(false);
  const [sleep, setSleep] = useState(0);
  const input = useRef<HTMLInputElement>(null),
    content = useRef<HTMLElement>(null),
    notice = useRef(0),
    pending = useRef(new Set<string>());
  const warn = useCallback((e: unknown) => {
    msg(String(e));
    clearTimeout(notice.current);
    notice.current = window.setTimeout(() => msg(""), 5200);
  }, []);
  const downloads = useDownloads(s, warn, !!playing, refresh);
  useOfflineMusic(s, downloads, refresh);
  const m = useMusic(s, warn);
  const cast = useCasting(s, warn);
  const [access, allowGroup] = useState("");
  const [group, displayGroup] = useState<Room["group"]>();
  const [room] = useState(
    () =>
      new Room(
        s,
        displayGroup,
        (i, groupSlot) => {
          m.audio.current?.pause();
          m.show(null);
          watch({ i, groupSlot, restart: true });
        },
        warn,
      ),
  );
  useEffect(() => () => room.leave(), [room]);
  useTVReceiver(
    s,
    !group,
    (i, time) => {
      m.audio.current?.pause();
      m.show(null);
      if (i.Type === "Audio") {
        watch(null);
        m.play([i]);
        m.resume.current = { id: i.Id, time };
      } else {
        watch({
          receiverKey: Date.now(),
          i: {
            ...i,
            UserData: { ...i.UserData, PlaybackPositionTicks: time * 10000000 },
          },
          restart: !time,
        });
      }
    },
    (command, time) => {
      if (playing) {
        window.dispatchEvent(
          new CustomEvent("lumora-remote", { detail: { command, time } }),
        );
        return;
      }
      const audio = m.audio.current;
      if (!audio) return;
      if (command === "Stop") m.stop();
      if (command === "Seek") audio.currentTime = time;
      if (command === "Pause" || (command === "PlayPause" && !audio.paused))
        audio.pause();
      else if (command === "Unpause" || command === "PlayPause")
        void audio.play().catch(warn);
    },
  );
  const [favoriteTab, chooseFavorites] = useState<
    "Videos" | "Albums" | "Artists" | "Songs" | "Playlists"
  >("Videos");
  const [avatarTag, setAvatarTag] = useState<string>();
  const [admin, grant] = useState(false),
    [musicLibraries, libraries] = useState<Item[]>([]);
  const reload = () => bump((n) => n + 1);
  const offlineMusic = !!downloads.catalog.list.some(
    (r) => r.item.Type === "Audio" && r.available,
  );
  const musicViews =
    musicLibraries.length || !offlineMusic
      ? musicLibraries
      : readMusic<Item[]>(s, "libraries", [
          { Name: "Music", Id: "", Type: "CollectionFolder" },
        ]);
  useEffect(() => {
    if (musicLibraries.length)
      saveMusic(
        s,
        "libraries",
        musicLibraries.map(({ Id, Name, Type }) => ({ Id, Name, Type })),
      );
  }, [musicLibraries]);
  const [deleteTarget, requestDeletion] = useState<Item>();
  const askDelete = admin && !s.demo ? requestDeletion : undefined;
  const [popup, setPopup] = useState<Popup>();
  const mediaMenu: Context["mediaMenu"] = (e, target) => {
    e.preventDefault();
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    const keyboard = !e.clientX && !e.clientY;
    setPopup({
      ...target,
      x: keyboard ? box.left + 16 : e.clientX,
      y: keyboard ? box.top + 16 : e.clientY,
    });
  };
  const routedMusic =
    cast.selected && !group
      ? {
          ...m,
          play: (
            items: Item[],
            index = 0,
            random = false,
            remaining?: Promise<Item[]>,
          ) => {
            void remaining?.catch(warn);
            const song =
              items[random ? Math.floor(Math.random() * items.length) : index];
            if (song)
              void cast
                .start(cast.selected!, song, 0, () => m.audio.current?.pause())
                .catch(warn);
          },
        }
      : m;
  const musicProps = {
    mediaMenu,
    askDelete,
    downloads,
    s,
    m: routedMusic,
    data,
    change: (i: Item) => change(i, "IsFavorite"),
    warn,
  };
  function musicPage(music: MusicPage) {
    go({
      title: music.library.Name,
      music:
        !musicLibraries.length && offlineMusic && !music.tab && !music.detail
          ? { ...music, tab: "Downloads" }
          : music,
    });
  }
  async function openPlaylist(item: Item) {
    try {
      let audio = item.MediaType === "Audio";
      if (!audio && item.MediaType !== "Video") {
        const first = (
          await list(s, "/Playlists/" + item.Id + "/Items", { limit: 1 })
        ).items[0];
        audio = first?.Type === "Audio" || first?.MediaType === "Audio";
      }
      if (audio)
        musicPage({
          library: musicLibraries[0] ?? {
            Id: "",
            Name: "Music",
            Type: "CollectionFolder",
          },
          detail: item,
        });
      else go({ title: item.Name, playlists: true, videoList: item });
    } catch (e) {
      warn(e);
    }
  }
  useUpdateBlock(
    !!playing || !m.paused || downloads.jobs.some((j) => !j.error),
  );
  const [more, setMore] = useState(false),
    [locked, lock] = useState(false);
  useEffect(() => {
    if (!android) return;
    window.lumoraBack = () => {
      if (cast.open) {
        if (!cast.busy) cast.close();
        return true;
      }
      const dismiss = document.querySelector<HTMLElement>(
        ".updatePrompt .dismiss",
      );
      if (dismiss) {
        dismiss.click();
        return true;
      }
      const popup = document.querySelector<HTMLElement>(":popover-open");
      if (popup) {
        popup.hidePopover();
        return true;
      }
      const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (dialog) {
        dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        return true;
      }
      if (more) {
        setMore(false);
        return true;
      }
      if (playing || m.panel) {
        // Let the focused TV submenu handle Back before the player closes.
        const target = tv ? (document.activeElement ?? window) : window;
        target.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
          }),
        );
        return true;
      }
      if (q || pages.length > 1) {
        back();
        return true;
      }
      return false;
    };
    return () => {
      delete window.lumoraBack;
    };
  });
  const rememberedScroll = useRef(new WeakMap<Page, number>());
  function go(p: Page) {
    if (page.music && content.current)
      rememberedScroll.current.set(page, content.current.scrollTop);
    if (tv) rememberTVFocus(page, q);
    setMore(false);
    if (compact()) m.show(null);
    if (q && (p.detail || p.folder || p.music?.detail || p.videoList))
      p = { ...p, originalQuery: q };
    search("");
    nav((old) =>
      p.music || p.videoList
        ? [...old, p]
        : p.title === "Home"
          ? [p]
          : !p.detail && !old.at(-1)?.videoList && old.at(-1)?.title === p.title
            ? old
            : [...old, p],
    );
  }
  function back() {
    if (q) {
      search("");
      input.current?.blur();
    } else {
      search(page.originalQuery || "");
      nav((old) => (old.length > 1 ? old.slice(0, -1) : old));
    }
  }
  function data(i: Item) {
    const local = i.Type === "Audio" ? null : localProgress(s, i.Id);
    if (local)
      return {
        ...i,
        UserData: { ...i.UserData, ...patch[i.Id], ...local.data },
      };
    return patch[i.Id]
      ? { ...i, UserData: { ...i.UserData, ...patch[i.Id] } }
      : i;
  }
  function update(i: Item, u: UserData) {
    if (s.demo) saveLocal(i, u);
    patches((old) => ({ ...old, [i.Id]: { ...old[i.Id], ...u } }));
  }
  async function removeFrom(i: Item, row: Row) {
    const token = "watching:" + i.Id;
    if (pending.current.has(token) || !i.watchSources?.length) return;
    pending.current.add(token);
    try {
      for (const source of i.watchSources) {
        await api(
          s,
          "/JellyfinEnhanced/" + source + "/hide/" + i.Id,
          {},
          "POST",
          {},
        );
      }
      const remaining = await Promise.all(
        i.watchSources.map((source) =>
          source === "continue-watching"
            ? list(s, "/UserItems/Resume", { limit: 48, mediaTypes: "Video" })
            : list(s, "/Shows/NextUp", { limit: 48 }),
        ),
      );
      if (remaining.some((r) => r.items.some((x) => x.Id === i.Id)))
        warn(
          "Jellyfin still returns this item. Check row filtering in Jellyfin Enhanced.",
        );
      else warn(tr("Removed from ") + tr(row));
    } catch (e) {
      warn(e);
    } finally {
      pending.current.delete(token);
      reload();
    }
  }
  async function mark(i: Item, played: boolean, children: Item[] = []) {
    if (pending.current.has(i.Id)) return;
    pending.current.add(i.Id);
    try {
      if (!s.demo)
        await api(
          s,
          "/UserPlayedItems/" + i.Id,
          {},
          played ? "POST" : "DELETE",
        );
      const status = {
        Played: played,
        PlaybackPositionTicks: 0,
        PlayedPercentage: 0,
      };
      const changed = i.Type === "Season" ? children : [i, ...children];
      const saved = new Set(downloads.catalog.list.map((r) => r.item.Id));
      for (const v of changed) {
        if (s.demo) saveLocal(v, status);
        else applyWatchState(s, v.Id, status, saved.has(v.Id));
      }
      patches((old) => {
        const next = { ...old };
        for (const v of changed) next[v.Id] = { ...next[v.Id], ...status };
        if (i.SeriesId && next[i.SeriesId]) {
          const { Played, PlaybackPositionTicks, PlayedPercentage, ...other } =
            next[i.SeriesId];
          next[i.SeriesId] = other;
        }
        return next;
      });
      reload();
    } catch (e) {
      warn(e);
    } finally {
      pending.current.delete(i.Id);
    }
  }
  async function change(i: Item, k: "IsFavorite" | "Played") {
    if (k === "Played") return mark(i, !i.UserData?.Played);
    if (pending.current.has(i.Id)) return;
    pending.current.add(i.Id);
    try {
      const yes = !i.UserData?.[k];
      if (!s.demo)
        await api(s, "/UserFavoriteItems/" + i.Id, {}, yes ? "POST" : "DELETE");
      update(i, { IsFavorite: yes });
    } catch (e) {
      warn(e);
    } finally {
      pending.current.delete(i.Id);
    }
  }
  async function play(i: Item, restart = false, playlist?: Item[]) {
    if (opening) return;
    if (i.Type === "BoxSet") {
      go({ title: i.Name, folder: i });
      return;
    }
    open(true);
    try {
      if (i.Type === "Series") {
        const eps = (await seriesEpisodes(s, i.Id)).map(data);
        i =
          eps.find((e) => position(e) > 0 && !e.UserData?.Played) ||
          eps.find((e) => !e.UserData?.Played) ||
          eps[0];
        if (!i) throw "No episodes available.";
      }
      m.audio.current?.pause();
      m.show(null);
      if (room.group) {
        await room.play(data(i), restart, playlist);
        return;
      }
      if (cast.selected) {
        await cast.start(cast.selected, i, restart ? 0 : position(data(i)), () => {});
        return;
      }
      watch({ i: playlist ? i : data(i), restart, playlist });
    } catch (e) {
      warn(e);
    } finally {
      open(false);
    }
  }
  useEffect(() => {
    content.current?.scrollTo(0, 0);
    if (tv) restoreTVFocus(page, q);
    const y = rememberedScroll.current.get(page),
      el = content.current;
    if (!tv && y && el && !q) {
      const observer = new MutationObserver(() => {
        if (el.scrollHeight - el.clientHeight >= y) {
          el.scrollTop = y;
          observer.disconnect();
        }
      });
      observer.observe(el, { childList: true, subtree: true });
      const t = setTimeout(() => observer.disconnect(), 3500);
      return () => {
        clearTimeout(t);
        observer.disconnect();
      };
    }
  }, [page, q]);
  useEffect(() => {
    if (playing) return;
    function key(e: KeyboardEvent) {
      if (document.querySelector(".castDialog[open]")) return;
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
      if (document.querySelector(".videoMenu:popover-open,dialog[open]"))
        return;
      if (e.key === "Escape" || (e.altKey && e.key === "ArrowLeft")) {
        e.preventDefault();
        back();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [q, playing, page]);
  useEffect(() => {
    let alive = true;
    fail(undefined);
    wait(true);
    const watchJob = watching(
      s,
      () => alive,
      (error) => warn(libraryNotice(error).title),
      (resume) => {
        if (alive)
          home((old) => (old.resume.length ? old : { ...old, resume }));
      },
    ).then((resume) => {
      if (alive) home((old) => ({ ...old, resume }));
    });
    if (s.demo) {
      home({
        resume: [],
        movies: sample
          .filter((i) => i.Type === "Movie")
          .slice(2)
          .concat(sample[0], sample[2]),
        series: sample.filter((i) => i.Type === "Series"),
      });
      wait(false);
      return () => {
        alive = false;
      };
    }
    void api<{
      PrimaryImageTag?: string;
      Policy?: {
        IsAdministrator?: boolean;
        EnableSubtitleManagement?: boolean;
        SyncPlayAccess?: string;
      };
    }>(s, "/Users/Me")
      .then((user) => {
        if (alive) {
          grant(user?.Policy?.IsAdministrator === true);
          allowGroup(user?.Policy?.SyncPlayAccess || "");
          allowSubtitles(
            !!(
              user?.Policy?.EnableSubtitleManagement ||
              user?.Policy?.IsAdministrator
            ),
          );
          setAvatarTag(user?.PrimaryImageTag);
        }
      })
      .catch(() => {
        if (alive) grant(false);
      });
    const jobs = [
      list(s, "/UserViews", { fields: undefined }).then((r) => {
        if (alive)
          libraries(
            r.items.filter(
              (i) =>
                i.CollectionType === "music" ||
                (!i.CollectionType && i.Name.toLowerCase() === "music"),
            ),
          );
        if (alive)
          libs(
            r.items.filter(
              (i) =>
                !(!i.CollectionType && i.Name.toLowerCase() === "music") &&
                !["music", "photos", "books", "livetv"].includes(
                  i.CollectionType || "",
                ),
            ),
          );
      }),
      watchJob,
      ...(["movies", "series"] as const).map(async (k) => {
        const result = await videos(s, {
          includeItemTypes: k === "movies" ? "Movie" : "Series",
          limit: 24,
          sortBy: "DateCreated",
          sortOrder: "Descending",
        });
        if (alive) {
          home((old) => ({ ...old, [k]: result.items }));
          if (result.items.length) wait(false);
        }
      }),
    ];
    Promise.allSettled(jobs).then((r) => {
      if (!alive) return;
      wait(false);
      const bad = r.filter((x) => x.status === "rejected");
      if (bad.length === jobs.length) fail(libraryNotice(bad[0].reason));
      else if (bad.length) warn(libraryNotice(bad[0].reason).title);
    });
    return () => {
      alive = false;
    };
  }, [refresh]);
  const current = q ? "Search" : page.title;
  const collectionsInLibraries =
    !android &&
    folders.some(
      (f) =>
        f.CollectionType?.toLowerCase() === "boxsets" ||
        f.Name.trim().toLowerCase() === "collections",
    );
  const canWatchTogether = ["CreateAndJoinGroups", "JoinGroups"].includes(
    access,
  );
  const link = (name: string, folder?: Item) => {
    const playlists = folder && isPlaylistView(folder);
    const Icon = playlists
      ? ListVideo
      : folder
        ? Library
        : name === "Upcoming"
          ? CalendarDays
          : name === "Watch together"
            ? Users
            : name === "Requests"
              ? Ticket
              : icon(name);
    return (
      <button
        key={folder?.Id || name}
        className={
          (
            playlists
              ? page.playlists
              : current === name && !page.detail && !page.playlists
          )
            ? "selected"
            : ""
        }
        onClick={() =>
          playlists
            ? go({ title: name, playlists: true })
            : go({ title: name, folder })
        }
      >
        <Icon />
        <span>{folder && !playlists ? name : tr(name)}</span>
        {name === "Downloads" && downloads.jobs.length > 0 && (
          <b>{downloads.jobs.length}</b>
        )}
      </button>
    );
  };
  return (
    <ctx.Provider
      value={{
        s,
        go,
        play,
        data,
        change,
        mark,
        removeFrom,
        mediaMenu,
        askDelete,
        refresh,
        warn,
        spotlight,
        admin,
        seerr,
        subtitlesAllowed,
        avatarTag,
        reload,
        downloads,
        playing: !!playing,
      }}
    >
      <div
        className={"app" + (m.current && !playing ? " withMusic" : "")}
        onContextMenu={(e) => {
          if (e.target instanceof HTMLImageElement) e.preventDefault();
        }}
      >
        {cast.dialog}
        {popup && (
          <MediaActions target={popup} close={() => setPopup(undefined)} />
        )}
        {more && (
          <button
            className="mobileOnly menuShade"
            aria-label={tr("Close navigation")}
            onClick={() => setMore(false)}
          />
        )}
        <nav className={more ? "menuOpen" : ""}>
          {logo}
          <div className="links">
            {page.music ? (
              <MusicNav
                s={s}
                page={page.music}
                libraries={musicViews}
                go={musicPage}
                exit={() => go({ title: "Home" })}
              />
            ) : (
              <>
                {sections
                  .slice(0, 4)
                  .filter(
                    ([v]) => v !== "Collections" || !collectionsInLibraries,
                  )
                  .map(([v]) => link(v))}
                {musicViews.map((f) => (
                  <button
                    key={f.Id}
                    className={
                      page.music?.library.Id === f.Id ? "selected" : ""
                    }
                    onClick={() => musicPage({ library: f })}
                  >
                    <Music2 />
                    <span>{f.Name}</span>
                  </button>
                ))}
                <small>{tr("YOUR SHELF")}</small>
                {seerr === "Connected" && link("Upcoming")}
                {android && canWatchTogether && link("Watch together")}
                {seerr === "Connected" && link("Requests")}
                {sections
                  .slice(4)
                  .filter(([v]) => android || v !== "Continue watching")
                  .filter(([v]) => !s.demo || v !== "Downloads")
                  .map(([v]) => link(v))}
                {!s.demo &&
                  link(
                    "Playlists",
                    folders.find(isPlaylistView) ?? {
                      Id: "lumora-playlists",
                      Type: "PlaylistsFolder",
                      Name: "Playlists",
                    },
                  )}
                {!!folders.some((f) => !isPlaylistView(f)) && (
                  <small>{tr("LIBRARIES")}</small>
                )}
                {folders
                  .filter((f) => !isPlaylistView(f))
                  .map((f) => link(f.Name, f))}
              </>
            )}
          </div>
          <button className="profile" onClick={() => go({ title: "Settings" })}>
            <Avatar s={s} id={s.user} name={s.name} tag={avatarTag} />
            <span>{s.name}</span>
            <Settings2 />
          </button>
        </nav>
        <div
          className="mobileOnly dock"
          role="navigation"
          aria-label={tr("Main")}
        >
          {sections.slice(0, 3).map(([v]) => link(v))}
          {musicViews.length ? (
            <button
              className={page.music ? "selected" : ""}
              onClick={() => musicPage({ library: musicViews[0] })}
            >
              <Music2 />
              <span>{tr("Music")}</span>
            </button>
          ) : (
            link("Favorites")
          )}
          <button
            aria-expanded={more}
            className={more ? "selected" : ""}
            onClick={() => setMore(!more)}
          >
            <Menu />
            <span>{tr("More")}</span>
          </button>
        </div>
        <div className="workspace">
          <header>
            <button
              title={tr("Go back")}
              className="icon"
              disabled={pages.length === 1 && !q}
              onClick={back}
            >
              <ChevronLeft />
            </button>
            <div className="search">
              <Search />
              <input
                placeholder={
                  page.title === "Upcoming" && !page.detail && !page.folder
                    ? tr("Search upcoming…")
                    : page.title === "Requests" && !page.detail && !page.folder
                      ? tr("Search Seerr…")
                      : page.playlists
                        ? page.videoList
                          ? tr("Search this playlist…")
                          : tr("Search playlists…")
                        : page.music
                          ? compact()
                            ? tr("Search music")
                            : tr("Search songs, albums, artists…")
                          : compact()
                            ? tr("Search your library")
                            : tr("Search movies, series, episodes…")
                }
                ref={input}
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              {q ? (
                <button title={tr("Clear search")} onClick={() => search("")}>
                  <X />
                </button>
              ) : (
                !android && <kbd>{tr("Ctrl K")}</kbd>
              )}
            </div>
            <div className="spacer" />
            {s.demo && (
              <button className="demo" onClick={out}>
                {tr("Sample library")} <LogOut />
              </button>
            )}
            {!s.demo &&
              !tv &&
              !group &&
              cast.button(
                m.current && !m.paused
                  ? {
                      item: m.current.item,
                      position: () => m.audio.current?.currentTime || 0,
                      release: () => m.audio.current?.pause(),
                    }
                  : undefined,
              )}
            {!android && !page.music && canWatchTogether && !cast.selected && (
              <button
                className={
                  "icon " + (current === "Watch together" || group ? "on" : "")
                }
                title={tr("Watch together")}
                aria-label={tr("Watch together")}
                onClick={() => go({ title: "Watch together" })}
              >
                <Users />
              </button>
            )}
            <button
              className="icon"
              title={tr("Refresh")}
              onClick={() => {
                patches({});
                bump((x) => x + 1);
              }}
            >
              <RefreshCw className={loading ? "spin" : ""} />
            </button>
            <button
              className={"icon " + (current === "Settings" ? "on" : "")}
              title={tr("Settings")}
              onClick={() => go({ title: "Settings" })}
            >
              <Settings2 />
            </button>
          </header>
          <main ref={content}>
            {group && page.title !== "Watch together" && (
              <button
                className="activeRoom"
                onClick={() => go({ title: "Watch together" })}
              >
                <Users />
                {tr("Watch together")} · {group.GroupName}
              </button>
            )}
            {!page.folder && !page.detail && page.title === "Upcoming" ? (
              <Upcoming
                key={refresh}
                connected={seerr === "Connected"}
                details={(i) => go({ title: fullName(i), detail: i })}
                s={s}
                search={q.trim()}
              />
            ) : !page.folder &&
              !page.detail &&
              page.title === "Watch together" &&
              !q.trim() ? (
              <Together s={s} group={group} room={room} access={access} />
            ) : page.title === "Requests" &&
              !page.folder &&
              !page.detail &&
              seerr === "Connected" ? (
              <Requests s={s} query={q.trim()} key={refresh + ":" + q.trim()} />
            ) : page.playlists ? (
              <Playlists
                mediaMenu={mediaMenu}
                key={page.videoList?.Id ?? "hub"}
                s={s}
                selected={page.videoList}
                refresh={refresh}
                search={q}
                data={data}
                open={openPlaylist}
                play={(items, index) => play(items[index], false, items)}
              />
            ) : page.music ? (
              <MusicLibrary
                {...musicProps}
                page={page.music}
                go={musicPage}
                search={q.trim()}
                refresh={refresh}
              />
            ) : q.trim() ? (
              <Browse page={page} search={q.trim()} />
            ) : page.admin ? (
              admin ? (
                <Admin s={s} warn={warn} refresh={reload} revision={refresh} />
              ) : (
                <p>{tr("Administrator access required.")}</p>
              )
            ) : page.detail ? (
              <Details key={page.detail.Id} value={page.detail} />
            ) : !page.folder && page.title === "Downloads" ? (
              <Downloads
                d={downloads}
                play={(i) =>
                  i.Type === "Audio" ? routedMusic.play([i]) : play(i)
                }
                data={data}
              />
            ) : page.title === "Home" ? (
              problem ? (
                <div className="empty libraryNotice">
                  <CloudOff aria-hidden="true" />
                  <div role="status">
                    <h2>{tr(problem.title)}</h2>
                    <p>{tr(problem.detail)}</p>
                  </div>
                  <div className="noticeActions">
                    <button
                      className="primary"
                      onClick={() => bump((x) => x + 1)}
                    >
                      <RefreshCw />
                      {tr("Retry")}
                    </button>
                    {!!downloads.catalog.list.length && (
                      <button
                        className="secondary"
                        onClick={() => go({ title: "Downloads" })}
                      >
                        <Download />
                        {tr("Watch downloads")}
                      </button>
                    )}
                  </div>
                  <button className="noticeSignOut" onClick={out}>
                    {tr("Sign out")}
                  </button>
                </div>
              ) : loading && !Object.values(h).some((x) => x.length) ? (
                <div className="empty">
                  {spinner}
                  <p>{tr("Loading your library…")}</p>
                </div>
              ) : (
                <Landing library={h} />
              )
            ) : page.title === "Favorites" && !page.folder && !s.demo ? (
              <>
                <div className="musicTabs favoriteTabs">
                  {(
                    [
                      "Videos",
                      "Albums",
                      "Artists",
                      "Songs",
                      "Playlists",
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab}
                      aria-pressed={tab === favoriteTab}
                      onClick={() => chooseFavorites(tab)}
                    >
                      {tr(tab)}
                    </button>
                  ))}
                </div>
                {favoriteTab === "Videos" ? (
                  <Browse key="Favorites" page={page} search="" />
                ) : (
                  <MusicLibrary
                    key={favoriteTab}
                    {...musicProps}
                    favorites
                    page={{
                      library: {
                        Id: "",
                        Name: "Music",
                        Type: "CollectionFolder",
                      },
                      tab: favoriteTab,
                    }}
                    go={musicPage}
                    search=""
                    refresh={refresh}
                  />
                )}
              </>
            ) : page.about ? (
              <About />
            ) : page.title === "Settings" ? (
              <Settings
                out={out}
                folders={folders.filter((f) => !isPlaylistView(f))}
              />
            ) : (
              <Browse
                key={page.title}
                page={page}
                search=""
                queue={
                  !page.folder && page.title === "Continue watching"
                    ? h.resume
                    : undefined
                }
              />
            )}
          </main>
        </div>
        {askDelete && deleteTarget && (
          <ConfirmDelete
            s={s}
            target={deleteTarget}
            cancel={() => requestDeletion(undefined)}
            deleted={() => {
              const id = deleteTarget.Id;
              requestDeletion(undefined);
              if (page.detail?.Id === id)
                nav((old) =>
                  old.length > 1 ? old.slice(0, -1) : [{ title: "Home" }],
                );
              if (deleteTarget.Type === "Audio") m.discard(id);
              reload();
              warn(tr("Deleted from Jellyfin"));
            }}
          />
        )}
        {!!m.adding.length && (
          <PlaylistDialog s={s} m={m} warn={warn} refresh={reload} />
        )}
        {m.panel === "settings" && <MusicSettings s={s} m={m} />}
        {m.current && (
          <MusicBar
            {...musicProps}
            video={!!playing}
            openAlbum={(i) => {
              m.show(null);
              const library = musicLibraries.find(
                (f) => f.Id === i.musicLibraryId,
              ) ||
                musicLibraries[0] || {
                  Id: "",
                  Type: "CollectionFolder",
                  Name: "Music",
                };
              if (library)
                musicPage({
                  library,
                  detail:
                    i.Type === "MusicArtist" || i.Type === "MusicAlbum"
                      ? i
                      : i.AlbumId
                        ? {
                            Id: i.AlbumId,
                            Name: i.Album || i.Name,
                            Type: "MusicAlbum",
                            AlbumArtist: i.AlbumArtist,
                            AlbumArtists: i.AlbumArtists,
                            ArtistItems: i.ArtistItems,
                          }
                        : undefined,
                });
            }}
          />
        )}
        {toast && (
          <button className="toast" onClick={() => msg("")}>
            {tr(toast)}
            <X />
          </button>
        )}
        {opening && (
          <div className="toast">
            {spinner}
            {cast.selected ? tr("Connecting…") + " " + cast.selected.name : tr("Opening…")}
          </div>
        )}
        {playing && (
          <Player
            key={
              playing.receiverKey ||
              playing.groupSlot ||
              playing.i.Id + ":" + (playing.playlist?.indexOf(playing.i) ?? -1)
            }
            cast={!tv && !s.demo && !group ? cast : undefined}
            room={playing.groupSlot ? room : undefined}
            sleep={sleep}
            setSleep={setSleep}
            sessionSubtitles={sessionSubtitles.current}
            subtitlesAllowed={subtitlesAllowed}
            locked={locked}
            lock={lock}
            playlist={playing.playlist}
            data={data}
            change={change}
            s={s}
            entry={playing.i}
            downloads={downloads}
            saved={downloads.catalog.list.filter((v) => v.available)}
            restart={playing.restart}
            close={() => {
              lock(false);
              setSleep(0);
              watch((current) => (current === playing ? null : current));
              bump((x) => x + 1);
            }}
            next={(i) =>
              watch({ i, restart: true, playlist: playing.playlist })
            }
            update={update}
          />
        )}
      </div>
    </ctx.Provider>
  );
}
function App() {
  useLanguage();
  const [s, set] = useState<Session | null | undefined>();
  useEffect(() => {
    if (isTauri())
      invoke<Session | null>("restore")
        .then(set)
        .catch(() => set(null));
    else set(null);
  }, []);
  if (s === undefined)
    return (
      <div className="startup">
        {logo}
        {spinner}
      </div>
    );
  if (!s) return <Welcome enter={set} />;
  return (
    <Shell
      s={s}
      out={async () => {
        if (!s.demo) {
          try {
            await invoke("logout");
          } catch (e) {
            alert(String(e));
            return;
          }
        }
        set(null);
      }}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <UpdateProvider>
    <App />
  </UpdateProvider>,
);
