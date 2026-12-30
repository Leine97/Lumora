import { connectOutput } from "./OutputSetting";
import { tr } from "./i18n";
import { android, AndroidAudio } from "./android";
import { useEffect, useRef, useState } from "react";
import { api, Item, Session, query, ticks, clock, seconds } from "./client";
import {
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Shuffle,
  Repeat,
  Repeat1,
  ListMusic,
  Heart,
  Maximize2,
  X,
  LoaderCircle,
} from "lucide-react";
import "./music.css";

export const artist = (i: Item) =>
  i.Artists?.join(", ") ||
  i.AlbumArtist ||
  i.ArtistItems?.map((a) => a.Name).join(", ") ||
  "";
const art = (s: Session, i: Item, width: number) =>
  s.media +
  "/Items/" +
  (i.AlbumId && !i.ImageTags?.Primary ? i.AlbumId : i.Id) +
  "/Images/Primary?maxWidth=" +
  width;
export function Sleeve({
  s,
  i,
  size = 360,
}: {
  s: Session;
  i: Item;
  size?: number;
}) {
  const url = art(s, i, size);
  const [bad, broken] = useState("");
  return (
    <span className={"sleeve " + (i.Type === "MusicArtist" ? "portrait" : "")}>
      {url === bad ? (
        <Music2 />
      ) : (
        <img src={url} alt="" loading="lazy" onError={() => broken(url)} />
      )}
    </span>
  );
}
export function Like({ i, change }: { i: Item; change: (i: Item) => void }) {
  const on = i.UserData?.IsFavorite;
  return (
    <button
      className={"icon" + (on ? " on" : "")}
      title={on ? tr("Remove from favorites") : tr("Add to favorites")}
      onClick={() => change(i)}
    >
      <Heart fill={on ? "currentColor" : "none"} />
    </button>
  );
}
function mix<T>(a: T[]) {
  for (let n = a.length - 1; n > 0; n--) {
    const k = Math.floor(Math.random() * (n + 1));
    [a[n], a[k]] = [a[k], a[n]];
  }
  return a;
}
type Entry = { item: Item; order: number };
export function useMusic() {
  const [queue, set] = useState<Entry[]>([]),
    [index, at] = useState(0),
    [shuffle, shuffling] = useState(false),
    [repeat, loop] = useState(0),
    [paused, pause] = useState(true),
    [panel, show] = useState<"art" | "queue" | null>(null);
  const audio = useRef<HTMLAudioElement | AndroidAudio | null>(null);
  const current = queue[index];
  const autoStart = useRef(true);
  function play(items: Item[], n = 0, random = false) {
    if (!items.length) return;
    autoStart.current = true;
    const entries = items.map((item, order) => ({ item, order }));
    set(random ? mix(entries) : entries);
    at(n);
    shuffling(random);
  }
  function add(item: Item, next = false) {
    if (!current) autoStart.current = false;
    const copy = queue.slice();
    copy.splice(next ? index + 1 : copy.length, 0, {
      item,
      order: queue.reduce((v, j) => Math.max(v, j.order + 1), 0),
    });
    set(copy);
  }
  function toggleShuffle() {
    if (!current) return;
    const rest = queue.filter((e) => e !== current);
    const all = shuffle
      ? queue.slice().sort((a, b) => a.order - b.order)
      : [current, ...mix(rest)];
    at(all.indexOf(current));
    set(all);
    shuffling(!shuffle);
  }
  function select(n: number) {
    if (n === index && audio.current) {
      if (!audio.current.src) {
        set(queue.map((e, k) => (k === n ? { ...e } : e)));
        return;
      }
      audio.current.currentTime = 0;
      void audio.current.play().catch(() => {});
    } else if (queue[n]) at(n);
  }
  function next(ended = false) {
    if (ended && repeat === 2) select(index);
    else if (index + 1 < queue.length) select(index + 1);
    else if (repeat === 1) select(0);
    else if (ended) pause(true);
  }
  function previous() {
    select(
      (audio.current?.currentTime || 0) > 3 ? index : Math.max(0, index - 1),
    );
  }
  function remove(n: number) {
    if (n === index) return;
    set(queue.filter((_, k) => k !== n));
    if (n < index) at(index - 1);
  }
  function stop() {
    audio.current?.pause();
    set([]);
    at(0);
    show(null);
    pause(true);
  }
  return {
    queue,
    autoStart,
    index,
    current,
    play,
    add,
    select,
    shuffle,
    toggleShuffle,
    repeat,
    cycle: () => loop((repeat + 1) % 3),
    paused,
    pause,
    panel,
    show,
    audio,
    next,
    previous,
    remove,
    stop,
  };
}
export type Music = ReturnType<typeof useMusic>;
export type MusicProps = {
  s: Session;
  m: Music;
  data: (i: Item) => Item;
  change: (i: Item) => void;
  warn: (e: unknown) => void;
};
export function MusicBar({
  s,
  m,
  data,
  change,
  warn,
  openAlbum,
  video,
}: MusicProps & { openAlbum: (i: Item) => void; video: boolean }) {
  const entry = m.current,
    i = data(entry.item);
  const [time, tell] = useState(0),
    [duration, length] = useState(seconds(i)),
    [volume, adjust] = useState(+(localStorage.musicVolume ?? 0.8)),
    [busy, wait] = useState(true),
    [error, fail] = useState(false),
    [retry, reload] = useState(0);
  const actions = useRef(m);
  actions.current = m;
  useEffect(() => {
    const a = android
      ? new AndroidAudio(
          { title: i.Name, author: artist(i), cover: art(s, i, 512) },
          () => actions.current.next(),
          () => actions.current.previous(),
        )
      : new Audio();
    const output = a instanceof HTMLMediaElement ? connectOutput(a) : null;
    m.pause(true);
    m.audio.current = a;
    a.volume = +(localStorage.musicVolume ?? 0.8);
    const session = crypto.randomUUID().replaceAll("-", "");
    let started = false,
      transcode = false,
      dead = false,
      last = 0,
      serial = Promise.resolve();
    function report(action: string) {
      if (!started) return;
      const body = {
        ItemId: i.Id,
        MediaSourceId: i.Id,
        PlaySessionId: session,
        PositionTicks: Math.round((a.currentTime || 0) * ticks),
        IsPaused: a.paused,
        CanSeek: true,
        PlayMethod: transcode ? "Transcode" : "DirectPlay",
        VolumeLevel: Math.round(a.volume * 100),
        IsMuted: a.volume === 0,
      };
      serial = serial
        .then(async () => {
          await api(s, "/Sessions/Playing" + action, {}, "POST", body);
        })
        .catch(() => {});
      if (action === "/Stopped") started = false;
    }
    function start() {
      wait(true);
      fail(false);
      a.src =
        s.media +
        "/Audio/" +
        i.Id +
        (transcode ? "/stream.mp3" : "/stream") +
        "?" +
        query({
          static: !transcode,
          deviceId: s.device,
          playSessionId: session,
          ...(transcode
            ? { audioCodec: "mp3", audioBitRate: 256000, maxAudioChannels: 2 }
            : {}),
        });
      void a.play().catch((e) => {
        if (!dead && e.name === "NotAllowedError") {
          wait(false);
          m.pause(true);
        }
      });
    }
    tell(0);
    length(seconds(i));
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) length(a.duration);
    };
    a.onwaiting = () => wait(true);
    a.onplaying = () => {
      if (document.querySelector(".player video")) {
        a.pause();
        return;
      }
      wait(false);
      m.pause(false);
      last = Date.now();
      if (!started) {
        started = true;
        report("");
      } else report("/Progress");
    };
    a.onpause = () => {
      m.pause(true);
      if (!a.ended) report("/Progress");
    };
    a.ontimeupdate = () => {
      tell(a.currentTime);
      if (Date.now() - last > 10000) {
        last = Date.now();
        report("/Progress");
      }
    };
    a.onseeked = () => {
      wait(false);
      report("/Progress");
    };
    a.onended = () => {
      report("/Stopped");
      actions.current.next(true);
    };
    a.onerror = () => {
      if (!transcode && !started) {
        transcode = true;
        start();
        return;
      }
      report("/Stopped");
      wait(false);
      fail(true);
      m.pause(true);
      warn(
        "Couldn’t play " +
          i.Name +
          ". Check the server connection or try another track.",
      );
    };
    if (m.autoStart.current) {
      if (output)
        void output.ready.then(() => {
          if (!dead) start();
        });
      else start();
    } else {
      wait(false);
      m.autoStart.current = true;
    }
    return () => {
      dead = true;
      output?.release();
      report("/Stopped");
      a.onplaying =
        a.onpause =
        a.onwaiting =
        a.ontimeupdate =
        a.onloadedmetadata =
        a.onseeked =
        a.onerror =
        a.onended =
          null;
      a.pause();
      if (a instanceof AndroidAudio) a.dispose();
      else {
        a.removeAttribute("src");
        a.load();
      }
      m.audio.current = null;
      if (transcode)
        void api(
          s,
          "/Videos/ActiveEncodings",
          { deviceId: s.device, playSessionId: session },
          "DELETE",
        ).catch(() => {});
    };
  }, [entry, retry]);
  function toggle() {
    const a = m.audio.current;
    if (error || !a?.src) {
      reload((n) => n + 1);
      return;
    }
    if (!a || video) return;
    if (a.paused) void a.play().catch(() => {});
    else a.pause();
  }
  function seek(n: number) {
    const a = m.audio.current;
    if (a?.readyState) a.currentTime = Math.max(0, Math.min(n, duration));
  }
  useEffect(() => {
    if (video) return;
    const session = android ? undefined : navigator.mediaSession;
    const handlers: Partial<
      Record<MediaSessionAction, MediaSessionActionHandler>
    > = {
      play: () => {
        if (m.audio.current?.paused) toggle();
      },
      pause: () => m.audio.current?.pause(),
      seekbackward: (d) =>
        seek((m.audio.current?.currentTime || 0) - (d.seekOffset || 10)),
      seekforward: (d) =>
        seek((m.audio.current?.currentTime || 0) + (d.seekOffset || 10)),
      previoustrack: () => actions.current.previous(),
      nexttrack: () => actions.current.next(),
      seekto: (d) => seek(d.seekTime || 0),
    };
    if (session) {
      session.metadata = new MediaMetadata({
        title: i.Name,
        artist: artist(i),
        album: i.Album || "",
        artwork: [{ src: art(s, i, 512) }],
      });
      for (const [name, fn] of Object.entries(handlers))
        try {
          session.setActionHandler(name as MediaSessionAction, fn);
        } catch {}
    }
    function key(e: KeyboardEvent) {
      if (
        e.code === "Space" &&
        !e.repeat &&
        !(e.target as HTMLElement)?.closest(
          "input,textarea,select,button,dialog,[contenteditable]",
        )
      ) {
        e.preventDefault();
        toggle();
      }
      if (e.key === "Escape" && actions.current.panel) {
        e.stopImmediatePropagation();
        actions.current.show(null);
      }
    }
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (session) {
        session.metadata = null;
        for (const name of Object.keys(handlers))
          try {
            session.setActionHandler(name as MediaSessionAction, null);
          } catch {}
      }
    };
  }, [entry, video, error, duration]);
  function volumeTo(n: number) {
    adjust(n);
    if (m.audio.current) m.audio.current.volume = n;
    localStorage.musicVolume = String(n);
  }
  return (
    <>
      {m.panel === "art" && (
        <div className="musicArt" onClick={() => m.show(null)}>
          <button title={tr("Collapse artwork")} className="icon">
            <X />
          </button>
          <Sleeve s={s} i={i} size={1200} />
          <div>
            <strong>{i.Name}</strong>
            <p>{artist(i)}</p>
          </div>
        </div>
      )}
      {m.panel === "queue" && (
        <aside className="musicQueue">
          <h2>
            {tr("Play queue")}
            <button
              className="icon"
              title={tr("Close queue")}
              onClick={() => m.show(null)}
            >
              <X />
            </button>
          </h2>
          {m.queue.map(({ item, order }, n) => (
            <div key={order} className={n === m.index ? "on" : ""}>
              <button onClick={() => m.select(n)}>
                <Sleeve s={s} i={item} size={96} />
                <span>
                  <b>{item.Name}</b>
                  <p>{artist(item)}</p>
                </span>
              </button>
              {n === m.index ? (
                <Music2 />
              ) : (
                <button
                  className="icon"
                  title={tr("Remove from queue")}
                  onClick={() => m.remove(n)}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </aside>
      )}
      <footer className="musicBar">
        <div className="songInfo">
          <button
            className="art-toggle"
            title={tr("Expand artwork")}
            aria-expanded={m.panel === "art"}
            onClick={() => m.show(m.panel === "art" ? null : "art")}
          >
            <Sleeve s={s} i={i} size={128} />
            <Maximize2 />
          </button>
          <button
            className="songText"
            onClick={() => {
              m.show(null);
              openAlbum(i);
            }}
          >
            <b>{i.Name}</b>
            <p>{artist(i)}</p>
          </button>
          <Like i={i} change={change} />
        </div>
        <div className="transport">
          <time>{clock(time)}</time>
          <button
            className="icon"
            title={tr("Shuffle")}
            aria-pressed={m.shuffle}
            onClick={m.toggleShuffle}
          >
            <Shuffle />
          </button>
          <button
            className="icon"
            title={tr("Previous track")}
            onClick={m.previous}
          >
            <SkipBack fill="currentColor" />
          </button>
          <button
            className="musicToggle"
            title={
              error
                ? tr("Retry song")
                : m.paused
                  ? tr("Play music")
                  : tr("Pause music")
            }
            onClick={toggle}
          >
            {busy ? (
              <LoaderCircle className="spin" />
            ) : m.paused ? (
              <Play fill="currentColor" />
            ) : (
              <Pause fill="currentColor" />
            )}
          </button>
          <button
            className="icon"
            title={tr("Next track")}
            disabled={m.index === m.queue.length - 1 && m.repeat !== 1}
            onClick={() => m.next()}
          >
            <SkipForward fill="currentColor" />
          </button>
          <button
            className="icon"
            title={
              [tr("Repeat off"), tr("Repeat all"), tr("Repeat one")][m.repeat]
            }
            aria-pressed={!!m.repeat}
            onClick={m.cycle}
          >
            {m.repeat === 2 ? <Repeat1 /> : <Repeat />}
          </button>
          <time>{clock(duration)}</time>
        </div>
        <input
          className="musicSeek"
          type="range"
          aria-label={tr("Seek music")}
          step=".1"
          value={time}
          max={duration || 1}
          onChange={(e) => seek(+e.target.value)}
          style={{
            backgroundImage:
              "linear-gradient(to right,var(--accent) " +
              (100 * time) / (duration || 1) +
              "%,#48494e 0)",
          }}
        />
        <div className="musicTools">
          <button
            className="icon"
            title={tr("Play queue")}
            aria-pressed={m.panel === "queue"}
            onClick={() => m.show(m.panel === "queue" ? null : "queue")}
          >
            <ListMusic />
          </button>
          <button
            className="icon"
            title={volume ? tr("Mute music") : tr("Unmute music")}
            onClick={() => {
              if (volume) localStorage.musicBeforeMute = String(volume);
              volumeTo(volume ? 0 : +(localStorage.musicBeforeMute || 0.8));
            }}
          >
            {volume ? <Volume2 /> : <VolumeX />}
          </button>
          <input
            aria-label={tr("Music volume")}
            type="range"
            min="0"
            max="1"
            step=".01"
            value={volume}
            onChange={(e) => volumeTo(+e.target.value)}
          />
          <button
            className="icon"
            title={tr("Stop music and clear queue")}
            onClick={m.stop}
          >
            <X />
          </button>
        </div>
      </footer>
    </>
  );
}
