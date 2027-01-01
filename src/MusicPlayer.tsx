import { queueStore, type Entry } from "./musicQueue";
import { read, save, mixFor, recordListen } from "./musicData";
import type { Store } from "./Downloads";
import { deck, source } from "./musicAudio";
import { Artists } from "./MusicLinks";
import { NowPlaying, Queue, TrackActions, SoundButton } from "./MusicPanels";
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
export const art = (s: Session, i: Item, width: number) =>
  i.offlineCover
    ? s.media + "/offline/" + i.Id + "/cover"
    : s.media +
      "/Items/" +
      (i.AlbumId && !i.ImageTags?.Primary ? i.AlbumId : i.Id) +
      "/Images/Primary?maxWidth=" +
      width +
      (i.ImageTags?.Primary || i.AlbumPrimaryImageTag
        ? "&tag=" +
          encodeURIComponent(i.ImageTags?.Primary || i.AlbumPrimaryImageTag!)
        : "");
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
export function useMusic(s: Session, warn: (e: unknown) => void) {
  const [storage] = useState(() => queueStore(s));
  const [stored] = useState(() => storage.legacy ?? {
    queue: [] as Entry[], index: 0, shuffle: false, repeat: 0,
  });
  const [queue, set] = useState<Entry[]>(stored.queue),
    [index, at] = useState(stored.index),
    [shuffle, shuffling] = useState(stored.shuffle),
    [repeat, loop] = useState(stored.repeat),
    [paused, pause] = useState(true),
    [panel, show] = useState<"art" | "settings" | "queue" | null>(null);
  const audio = useRef<ReturnType<typeof deck>["audio"] | AndroidAudio | null>(null);
  const current = queue[index];
  const autoStart = useRef(!stored.queue.length);
  const resume = useRef(read(s, "position", { id: "", time: 0 }));
  const [undo, setUndo] = useState<{
    queue: Entry[];
    index: number;
    shuffle: boolean;
  }>();
  const [adding, addToList] = useState<Item[]>([]);
  const [sleep, setSleep] = useState(0);
  const [auto, radio] = useState(read(s, "radio", false));
  const live = useRef(current);
  live.current = current;
  const warned = useRef(false);
  useEffect(() => {
    if (storage.legacy || queue !== stored.queue) return;
    let active = true;
    storage.load().then((saved) => {
      if (!active || !saved) return;
      autoStart.current = !saved.queue.length;
      set(saved.queue);
      at(saved.index);
      loop(saved.repeat);
      shuffling(saved.shuffle);
    }).catch(() => {
      if (active) warn(tr("Could not restore the music queue."));
    });
    return () => { active = false; };
  }, [queue, storage, stored, warn]);
  useEffect(() => {
    // Don't persist the initial empty state over an existing queue.
    if (!storage.legacy && queue === stored.queue) return;
    const timer = setTimeout(() => {
      storage.save({queue, index, repeat, shuffle}).then(() => {
        warned.current = false;
      }).catch(() => {
        if (!warned.current) warn(tr("Could not save the queue. Playback will continue."));
        warned.current = true;
      });
    }, 120);
    return () => clearTimeout(timer);
  }, [queue, index, repeat, shuffle, storage, stored, warn]);
  useEffect(() => {
    if (sleep <= 0) return;
    const t = setTimeout(
      () => {
        audio.current?.pause();
        setSleep(0);
      },
      Math.max(0, sleep - Date.now()),
    );
    return () => clearTimeout(t);
  }, [sleep]);
  function move(from: number, to: number) {
    if (!queue[from] || !queue[to] || to === from) return;
    const updated = queue.slice();
    updated.splice(to, 0, updated.splice(from, 1)[0]);
    at(updated.indexOf(current));
    set(updated);
  }
  function append(items: Item[], next = false) {
    if (!items.length) return;
    if (!current) autoStart.current = false;
    const list = queue.slice(),
      base = queue.reduce((n, j) => Math.max(n, j.order + 1), 0);
    list.splice(
      next && current ? index + 1 : list.length,
      0,
      ...items.map((item, k) => ({ item, order: base + k })),
    );
    set(list);
  }
  async function startRadio(i: Item) {
    try {
      const rows = await mixFor(s, i);
      if (!rows.length) throw tr("No similar songs found.");
      play(i.Type === "Audio" ? [i, ...rows] : rows);
    } catch (e) {
      warn(e);
    }
  }
  function restore() {
    if (!undo) return;
    set(undo.queue);
    at(undo.index);
    shuffling(undo.shuffle);
    setUndo(undefined);
  }
  function remember() {
    if (current) setUndo({ queue, index, shuffle });
  }
  function clearUpcoming() {
    remember();
    set(queue.slice(0, index + 1));
  }

  function play(
    items: Item[],
    n = 0,
    random = false,
    remaining?: Promise<Item[]>,
  ) {
    if (!items.length) return;
    remember();
    resume.current = { id: "", time: 0 };
    autoStart.current = true;
    const entries = items.map((item, order) => ({ item, order }));
    const initial = random ? mix(entries) : entries;
    set(initial);
    // Keep the playing entry stable and never overwrite a later queue edit.
    if (remaining)
      void remaining
        .then((rows) => {
          const tail = rows.map((item, k) => ({
            item,
            order: k + initial.length,
          }));
          if (random) mix(tail);
          set((old) => (old === initial ? initial.concat(tail) : old));
        })
        .catch(warn);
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
    resume.current = { id: "", time: 0 };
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
    if (
      ended &&
      (sleep === -1 ||
        (sleep === -2 &&
          (!queue[index + 1] ||
            queue[index + 1].item.AlbumId !== current.item.AlbumId)))
    ) {
      setSleep(0);
      pause(true);
      return;
    }
    if (ended && repeat === 2) select(index);
    else if (index + 1 < queue.length) select(index + 1);
    else if (repeat === 1) select(0);
    else if (ended && auto && current) {
      pause(true);
      const played = new Set(queue.slice(-60).map((e) => e.item.Id));
      void mixFor(s, current.item)
        .then((items) => {
          if (live.current !== current) return;
          const fresh = items.filter((i) => !played.has(i.Id));
          if (fresh.length) {
            append(fresh);
            at(index + 1);
          }
        })
        .catch(warn);
    } else if (ended) pause(true);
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
  function discard(id: string) {
    const keep = queue.filter((e) => e.item.Id !== id);
    if (keep.length === queue.length) return;
    setUndo(undefined);
    if (!keep.length) {
      stop();
      return;
    }
    if (current.item.Id === id) {
      autoStart.current = false;
      pause(true);
      at(Math.min(index, keep.length - 1));
    } else at(keep.indexOf(current));
    set(keep);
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
    undo,
    restore,
    clearUpcoming,
    discard,
    append,
    move,
    adding,
    addToList,
    sleep,
    setSleep,
    auto,
    startRadio,
    resume,
    setAuto: (v: boolean) => {
      save(s, "radio", v);
      radio(v);
    },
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
  askDelete?: (i: Item) => void;
  downloads: Store;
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
  downloads,
  openAlbum,
  video,
}: MusicProps & { openAlbum: (i: Item) => void; video: boolean }) {
  const entry = m.current,
    file = downloads.catalog.list.find(
      (r) => r.item.Id === entry.item.Id && r.available,
    ),
    i = { ...data(entry.item), offlineCover: !!file?.cover };
  const [time, tell] = useState(0),
    [duration, length] = useState(seconds(i)),
    [volume, adjust] = useState(+(localStorage.musicVolume ?? 0.8)),
    [busy, wait] = useState(true),
    [error, fail] = useState(false),
    [retry, reload] = useState(0);
  const actions = useRef(m);
  actions.current = m;
  const upcoming =
    m.repeat === 2 || m.sleep === -1 ? undefined : m.queue[m.index + 1];
  type Prepared = {
    entry: Entry;
    player: ReturnType<typeof deck>;
    session: string;
    local: boolean;
  };
  const prepared = useRef<Prepared | null>(null);
  const ahead = useRef(upcoming);
  ahead.current = upcoming;
  useEffect(() => {
    if (
      prepared.current &&
      prepared.current.entry !== upcoming &&
      prepared.current.entry !== entry
    ) {
      prepared.current.player.release();
      prepared.current = null;
      if (m.audio.current) m.audio.current.volume = volume;
    }
  }, [entry, upcoming]);
  useEffect(
    () => () => {
      prepared.current?.player.release();
      prepared.current = null;
    },
    [],
  );
  const library = useRef(downloads);
  library.current = downloads;
  useEffect(() => {
    const warm = prepared.current?.entry === entry ? prepared.current : null;
    if (warm) prepared.current = null;
    const player = android ? null : warm?.player || deck(s, i, warn);
    const a = android
      ? new AndroidAudio(
          { title: i.Name, author: artist(i), cover: art(s, i, 512) },
          () => actions.current.next(),
          () => actions.current.previous(),
        )
      : player!.audio;
    m.pause(true);
    m.audio.current = a;
    a.volume = +(localStorage.musicVolume ?? 0.8);
    const session = warm?.session || crypto.randomUUID().replaceAll("-", "");
    let started = false,
      local = warm?.local ?? !!file,
      rate = local || warm ? 0 : read<number>(s, "rate", 0),
      listened = 0,
      previous = 0,
      offset = m.resume.current.id === i.Id ? m.resume.current.time : 0,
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
        PlayMethod: rate ? "Transcode" : "DirectPlay",
        VolumeLevel: Math.round(a.volume * 100),
        IsMuted: a.volume === 0,
      };
      serial = serial
        .then(async () => {
          await api(s, "/Sessions/Playing" + action, {}, "POST", body);
        })
        .catch(() => {});
      if (action === "/Stopped") {
        if (listened >= Math.min(5, seconds(i) / 2 || 5))
          recordListen(s, i, listened);
        listened = 0;
        started = false;
      }
    }
    function start() {
      wait(true);
      fail(false);
      if (!warm || warm.player.audio.error || rate || (!local && warm.local))
        a.src = source(s, i, session, local, rate);
      if (warm && !a.paused) {
        wait(false);
        m.pause(false);
        started = true;
        report("");
        return;
      }
      void a.play().catch((e) => {
        if (!dead && e.name === "NotAllowedError") {
          wait(false);
          m.pause(true);
        }
      });
    }
    tell(offset);
    function saveTime() {
      if (!started || dead) return;
      m.resume.current = { id: i.Id, time: a.ended ? 0 : a.currentTime };
      save(s, "position", m.resume.current);
    }
    length(seconds(i));
    a.onloadedmetadata = () => {
      if (offset > 0) {
        a.currentTime = offset;
        offset = 0;
      }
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
        saveTime();
        report("");
      } else report("/Progress");
    };
    a.onpause = () => {
      m.pause(true);
      prepared.current?.player.audio.pause();
      saveTime();
      if (!a.ended) report("/Progress");
    };
    a.ontimeupdate = () => {
      tell(a.currentTime);
      const delta = a.currentTime - previous;
      if (delta > 0 && delta < 2 && !a.paused) listened += delta;
      previous = a.currentTime;
      const next = ahead.current,
        left = a.duration - a.currentTime;
      if (
        player &&
        next &&
        !rate &&
        !a.paused &&
        !a.ended &&
        left > 0 &&
        left <= 15 &&
        !(actions.current.sleep === -2 && next.item.AlbumId !== i.AlbumId)
      ) {
        if (!prepared.current) {
          const session = crypto.randomUUID().replaceAll("-", "");
          const cached = library.current.catalog.list.some(
            (r) => r.item.Id === next.item.Id && r.available,
          );
          const pre = deck(s, next.item, warn);
          prepared.current = {
            entry: next,
            session,
            player: pre,
            local: cached,
          };
          pre.audio.preload = "auto";
          pre.audio.src = source(s, next.item, session, cached, 0);
        }
        const pre = prepared.current.player.audio,
          fade = Math.min(
            read<number>(s, "fade", 0),
            a.duration / 2,
            pre.duration / 2,
          );
        if (fade > 0 && left < fade && pre.readyState >= 3) {
          const vol = Number(localStorage.musicVolume ?? 0.8);
          pre.volume = vol * (1 - left / fade);
          if (pre.paused)
            void prepared.current.player.ready
              .then(() => {
                if (prepared.current?.player.audio === pre && !a.paused)
                  return pre.play();
              })
              .catch(() => {
                a.volume = vol;
              });
          if (!pre.paused) a.volume = (vol * left) / fade;
        }
      }
      if (Date.now() - last > 10000) {
        saveTime();
        last = Date.now();
        report("/Progress");
      }
    };
    a.onseeked = () => {
      if (prepared.current) {
        prepared.current.player.release();
        prepared.current = null;
        a.volume = +(localStorage.musicVolume ?? 0.8);
      }
      wait(false);
      report("/Progress");
    };
    a.onended = () => {
      saveTime();
      report("/Stopped");
      actions.current.next(true);
    };
    a.onerror = () => {
      if (local && !started) {
        local = false;
        rate = 0;
        start();
        return;
      }
      if (!rate && !started) {
        rate = 256;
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
      if (player)
        void player.ready.then(() => {
          if (!dead) start();
        });
      else start();
    } else {
      wait(false);
      m.autoStart.current = true;
    }
    return () => {
      dead = true;
      if (prepared.current?.entry !== actions.current.current) {
        prepared.current?.player.release();
        prepared.current = null;
      }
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
      else player?.release();
      m.audio.current = null;
      if (rate)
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
      if (
        e.key === "Escape" &&
        actions.current.panel &&
        !document.querySelector("dialog[open]")
      ) {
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
        <NowPlaying
          key={i.Id}
          {...{ s, m, i, openAlbum, warn, time, seek, change, downloads }}
        />
      )}
      {m.panel === "queue" && <Queue {...{ s, m, openAlbum, warn }} />}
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
          <div className="songText">
            <button className="trackTitle" onClick={() => openAlbum(i)}>
              <b>{i.Name}</b>
            </button>
            <Artists s={s} item={i} open={openAlbum} warn={warn} />
          </div>
          <span className="barTrackActions">
            <Like i={i} change={change} />
            {!android && (
              <span className="desktopTrack">
                <TrackActions {...{ i, m, downloads }} />
              </span>
            )}
          </span>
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
          {!android && (
            <span className="desktopTrack">
              <SoundButton m={m} />
            </span>
          )}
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
