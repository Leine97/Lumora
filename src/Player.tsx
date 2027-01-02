import { type Room, participants } from "./SyncPlay";
import { useCrop } from "./framing";
import { SubtitleSearch } from "./Discovery";
import { ChapterList, SeekPreview, NextCard, usePreviewData } from "./Previews";
import { GalleryHorizontalEnd } from "lucide-react";
import { readSound, videoAudio } from "./Sound";
import { connectOutput } from "./OutputSetting";
import { VlcVideo } from "./VlcVideo";
import { tr } from "./i18n";
import { TouchLock } from "./TouchLock";
import { android, compact, screenMode, startFullscreen, tv } from "./android";
import { remember, Store } from "./Downloads";
import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  LockKeyhole,
  Search,
  ArrowLeft,
  Captions as CC,
  ListVideo,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  SkipForward,
  RotateCcw,
  RotateCw,
  LoaderCircle,
  Settings2,
  X,
  PictureInPicture2,
} from "lucide-react";
import {
  Item,
  Track,
  Session,
  UserData,
  api,
  art,
  ticks,
  position,
  clock,
  fullName,
  seconds,
  episode,
  seriesEpisodes,
  query,
} from "./client";
import {
  qualities,
  DIRECT_ONLY,
  EpisodeList,
  EpisodeActions,
  CaptionStyle,
  Captions,
  readStyle,
} from "./PlayerTools";
import {
  PlaybackMenu,
  pictureFilter,
  readPicture,
  ToneCurve,
} from "./PlaybackMenu";
import { useSegments, SkipPrompt } from "./Segments";
import { audioMatch, preferredLanguages, subtitleMatch } from "./AudioPreferences";
import "./player.css";
type Panel = "find" | "chapters" | "episodes" | "subtitles" | "playback" | null;
type Source = {
  Id: string;
  Container: string;
  SupportsDirectPlay: boolean;
  TranscodingUrl?: string;
  MediaStreams?: Track[];
  DefaultAudioStreamIndex?: number;
};
type Info = { PlaySessionId?: string; MediaSources?: Source[] };
const profile = {
  Name: "Lumora",
  DirectPlayProfiles: [
    {
      Container: "mp4,m4v,mov",
      Type: "Video",
      VideoCodec: "h264",
      AudioCodec: "aac,mp3",
    },
    {
      Container: "webm",
      Type: "Video",
      VideoCodec: "vp8,vp9",
      AudioCodec: "vorbis,opus",
    },
  ],
  TranscodingProfiles: [
    {
      Container: "ts",
      Type: "Video",
      VideoCodec: "h264",
      AudioCodec: "aac",
      Protocol: "hls",
      Context: "Streaming",
      MaxAudioChannels: "2",
      MinSegments: 2,
      SegmentLength: 4,
      BreakOnNonKeyFrames: true,
    },
  ],
  SubtitleProfiles: ["srt", "subrip", "vtt", "webvtt", "ass", "ssa"].map(
    (Format) => ({ Format, Method: "External" }),
  ),
};
function scrollToPlaying(el: HTMLDivElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}
type Props = EpisodeActions & {
  cast?: ReturnType<typeof import("./Casting").useCasting>;
  room?: Room;
  sleep: number;
  setSleep: (n: number) => void;
  subtitlesAllowed: boolean;
  downloads: Store;
  saved: Store["catalog"]["list"];
  s: Session;
  locked: boolean;
  lock: (value: boolean) => void;
  entry: Item;
  sessionSubtitles: Map<string, Track>;
  playlist?: Item[];
  restart: boolean;
  close: () => void;
  next: (i: Item) => void;
  update: (i: Item, d: UserData) => void;
};
export default function Player({
  s,
  locked,
  lock,
  entry: i,
  sessionSubtitles,
  cast,
  room,
  sleep,
  setSleep,
  subtitlesAllowed,
  downloads,
  playlist,
  saved,
  data,
  change,
  restart,
  close,
  next,
  update,
}: Props) {
  const playlistIndex = playlist?.indexOf(i) ?? -1;
  const advancing = useRef(false);
  const isLocked = useRef(locked);
  isLocked.current = locked;
  const restoreChoice = useRef(i.SeriesId ? sessionSubtitles.get(i.SeriesId) : undefined);
  const [download] = useState(() => saved.find((r) => r.item.Id === i.Id));
  const localUrl = s.media + "/offline/" + i.Id + "/";
  const element = useRef<HTMLVideoElement>(null!),
    canvas = useRef<HTMLCanvasElement>(null!),
    video = useRef<HTMLVideoElement | VlcVideo>(null!),
    [native, setNative] = useState(false),
    root = useRef<HTMLDivElement>(null!),
    [time, setTime] = useState(0),
    [hint, hintAt] = useState<{ x: number; time: number }>(),
    [duration, setDuration] = useState(seconds(i)),
    [paused, pause] = useState(true),
    [loading, wait] = useState(true),
    [error, fail] = useState(""),
    [visible, show] = useState(true),
    [full, fs] = useState(() => android && startFullscreen()),
    [panel, configure] = useState<Panel>(null),
    [episodes, setEpisodes] = useState<Item[]>([]),
    [quality, setQuality] = useState(+(localStorage.quality || 0)),
    [sound, setSound] = useState(readSound),
    [sync, setSync] = useState(+(localStorage.audioDelay || 0)),
    [framing, frame] = useState(0),
    [soundRevision, restartSound] = useState(0),
    [picture, setPicture] = useState(readPicture),
    segments = useSegments(s, i.Id),
    [look, style] = useState(readStyle),
    [delay, offset] = useState(0),
    [subError, subFail] = useState(false),
    [burn, setBurn] = useState(-1),
    track = useRef<HTMLTrackElement>(null),
    hold = useRef(!!room),
    [up, setNext] = useState<Item>(),
    [audio, setAudio] = useState<number>(),
    languageOrder = useRef<Promise<string[]> | null>(null),
    [subtitle, setSub] = useState(-1),
    [source, media] = useState<Source>(),
    [force, transcode] = useState(false),
    [speed, rate] = useState(room ? 1 : +(localStorage.speed || 1)),
    [volume, setVolume] = useState(android ? 1 : +(localStorage.volume ?? 0.8)),
    [mute, muted] = useState(false),
    [method, mode] = useState(""),
    [retry, again] = useState(0);
  const start = useRef(room ? room.start : restart ? 0 : position(i)),
    timer = useRef(0),
    finish = useRef<() => Promise<void>>(async () => {}),
    auto = useRef<Item | undefined>(undefined),
    leaving = useRef(false),
    serial = useRef(Promise.resolve());
  const effects = useRef<ReturnType<typeof videoAudio> | null>(null);
  useEffect(() => {
    if (native || (s.vlc && !android && !s.demo)) return;
    if (
      !effects.current &&
      (sound.dialogue || sound.night || sync > 0) &&
      typeof AudioContext !== "undefined"
    ) {
      try {
        effects.current = videoAudio(element.current);
      } catch {
        return;
      }
    }
    effects.current?.apply(sound);
    effects.current?.delay(sync);
  }, [native, sound, sync]);
  const sleepRef = useRef(sleep);
  sleepRef.current = sleep;
  useEffect(() => {
    if (sleep <= 0) return;
    const id = setTimeout(
      () => {
        hold.current = true;
        if (room) room.browse();
        else video.current?.pause();
        setSleep(0);
        wake();
      },
      Math.max(0, sleep - Date.now()),
    );
    return () => clearTimeout(id);
  }, [sleep]);
  useEffect(
    () => () => {
      effects.current?.close();
      effects.current = null;
    },
    [],
  );
  const previews = usePreviewData(s, i, source?.Id, download?.item);
  const [dismissed, dismiss] = useState(false);
  const skipAuto = useRef(false);
  const [drag, dragTo] = useState<number>();
  const seekBar = useRef<HTMLInputElement>(null);
  const hintTimer = useRef(0);
  useEffect(() => () => clearTimeout(hintTimer.current), []);
  const remaining = Math.max(0, duration - time) / speed;
  const countdown = Math.min(15, (duration * 0.3) / speed);
  const showNext =
    !room &&
    !!up &&
    !playlist &&
    !panel &&
    !locked &&
    !dismissed &&
    sleep !== -1 &&
    !error &&
    !loading &&
    localStorage.auto !== "off" &&
    time > 0 &&
    remaining > 0 &&
    remaining <= countdown;
  function cancelNext() {
    skipAuto.current = true;
    dismiss(true);
  }
  useEffect(
    () => () => {
      const d = store.current;
      if (
        completed.current &&
        download?.item.smartDownload &&
        d.ahead &&
        d.clean
      )
        window.setTimeout(() => void d.remove(i.Id).catch(d.warn), 750);
    },
    [],
  );
  const skip = +(localStorage.skip || 10);
  const queued = useRef(false);
  const completed = useRef(false);
  const store = useRef(downloads);
  store.current = downloads;
  useEffect(() => {
    if (
      paused ||
      loading ||
      error ||
      queued.current ||
      playlist ||
      s.demo ||
      !downloads.ahead ||
      !downloads.catalog.folder ||
      !i.SeriesId ||
      !episodes.length
    )
      return;
    const index = episodes.findIndex((ep) => ep.Id === i.Id);
    if (index < 0) return;
    const id = setTimeout(() => {
      if (!navigator.onLine || !store.current.ahead) return;
      queued.current = true;
      store.current.add(
        episodes
          .slice(index + 1)
          .filter((ep) => ep.Type === "Episode" && !data(ep).UserData?.Played)
          .slice(0, store.current.ahead)
          .map((ep) => ({ ...ep, smartDownload: true })),
      );
    }, 8000);
    return () => clearTimeout(id);
  }, [
    paused,
    loading,
    error,
    episodes,
    downloads.ahead,
    downloads.catalog.folder,
  ]);
  function switchStream() {
    const v = video.current;
    if (v.readyState && !v.error) {
      start.current = v.currentTime;
      hold.current = v.paused && !v.error;
    }
  }
  function open(which: Panel) {
    configure(panel === which ? null : which);
    wake();
  }
  function wake() {
    show(true);
    clearTimeout(timer.current);
    if (!compact() || !video.current?.paused)
      timer.current = window.setTimeout(() => show(false), 2700);
  }
  useEffect(() => {
    if (compact()) wake();
  }, [paused]);
  useEffect(() => {
    if (!tv || room) return;
    const remote = (event: Event) => {
      const {command,time} = (event as CustomEvent).detail;
      const v = video.current;
      if (command === "Stop") void leave();
      else if (command === "Seek") seek(time);
      else if (command === "PlayPause" || (command === "Unpause" && v?.paused) || (command === "Pause" && v && !v.paused)) toggle();
    };
    window.addEventListener("lumora-remote",remote);
    return () => window.removeEventListener("lumora-remote",remote);
  });
  function toggle() {
    const v = video.current;
    if (!v || (v instanceof VlcVideo && !v.readyState)) return;
    if (room) {
      // Unpause while Jellyfin is waiting explicitly skips unready clients.
      if (room.waitingForGroup) {
        wake();
        return;
      }
      room.send(v.paused ? "Unpause" : "Pause");
      wake();
      return;
    }
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
    wake();
  }
  async function fullscreen(on: boolean) {
    if (android) {
      fs(on);
      return;
    } else if (isTauri()) await getCurrentWindow().setFullscreen(on);
    else if (on) await root.current.requestFullscreen();
    else if (document.fullscreenElement) await document.exitFullscreen();
    fs(on);
  }
  async function leave(to?: Item) {
    if (room && to) {
      await room.play(to, true);
      return;
    }
    if (leaving.current) return;
    leaving.current = true;
    room?.browse();
    const done = finish.current();
    if (
      !to &&
      (android
        ? full
        : isTauri()
          ? await getCurrentWindow().isFullscreen()
          : document.fullscreenElement)
    )
      await fullscreen(false);
    await Promise.race([done, new Promise((r) => setTimeout(r, 1600))]);
    if (to) {
      advancing.current = true;
      next(to);
    } else close();
  }
  function seek(n: number) {
    const v = video.current;
    if (room) {
      room.send("Seek", {
        PositionTicks: Math.round(
          Math.max(0, Math.min(v.duration || duration, n)) * ticks,
        ),
      });
      wake();
      return;
    }
    if (v.readyState)
      v.currentTime = Math.max(0, Math.min(v.duration || duration, n));
    if (tv && seekBar.current && duration > 0) {
      const el = seekBar.current;
      const t = Math.max(0, Math.min(duration, n));
      hintAt({ time: t, x: el.offsetLeft + (el.offsetWidth * t) / duration });
      clearTimeout(hintTimer.current);
      hintTimer.current = window.setTimeout(() => hintAt(undefined), 1400);
    }
    wake();
  }
  function volumeTo(n: number) {
    n = Math.max(0, Math.min(1, n));
    localStorage.volume = String(n);
    setVolume(n);
    muted(false);
  }
  useEffect(() => {
    const v = video.current ?? element.current;
    v.volume = volume;
    v.muted = mute;
    v.playbackRate = speed;
    if (v instanceof VlcVideo) {
      v.picture = picture;
      v.audioDelay = sync;
      v.framing = framing;
      v.apply();
    }
  }, [volume, mute, speed, loading, picture, sync, framing, native]);
  useEffect(() => {
    if (playlist) {
      auto.current = playlist[playlistIndex + 1];
      setNext(auto.current);
    } else if (i.SeriesId && download) {
      const eps = saved
        .map((r) => r.item)
        .filter((e) => e.SeriesId === i.SeriesId)
        .sort(
          (a, b) =>
            (a.ParentIndexNumber || 0) - (b.ParentIndexNumber || 0) ||
            (a.IndexNumber || 0) - (b.IndexNumber || 0),
        );
      setEpisodes(eps);
      auto.current = eps.find(
        (e) =>
          e.ParentIndexNumber === i.ParentIndexNumber &&
          e.IndexNumber === (i.IndexNumber ?? 0) + 1,
      );
      setNext(auto.current);
    }
    if (!playlist && i.SeriesId)
      seriesEpisodes(s, i.SeriesId)
        .then((eps) => {
          setEpisodes(eps);
          const idx = eps.findIndex((e) => e.Id === i.Id);
          if (idx >= 0) {
            auto.current = eps[idx + 1];
            setNext(auto.current);
          }
        })
        .catch(() => {});
    if (!android && isTauri()) {
      const w = getCurrentWindow();
      w.isFullscreen().then((on) => {
        if (on) fs(true);
        else if (localStorage.full === "true") void fullscreen(true);
      });
    }
    const unlisten =
      isTauri() && !android
        ? getCurrentWindow().onCloseRequested(async (e) => {
            e.preventDefault();
            await Promise.race([
              finish.current(),
              new Promise((r) => setTimeout(r, 2000)),
            ]);
            await getCurrentWindow().destroy();
          })
        : null;
    const changed = () => {
      if (!android) fs(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", changed);
    wake();
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("fullscreenchange", changed);
      void unlisten?.then((f) => f());
    };
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if(document.querySelector(".castDialog[open]")) return;
      if (tv && e.key === "TVWake") {
        wake();
        return;
      }
      if (tv && e.key.startsWith("Arrow")) return;
      if (
        e.key !== "Escape" &&
        (e.target instanceof HTMLSelectElement ||
          (e.target instanceof HTMLInputElement &&
            e.target.closest(".options")))
      )
        return;
      const v = video.current;
      switch (e.key.toLowerCase()) {
        case "escape":
          if (panel) configure(null);
          else if (showNext) cancelNext();
          else if (full && !android) void fullscreen(false);
          else void leave();
          break;
        case "mediaplay":
          if (tv && v.paused) toggle();
          break;
        case "mediapause":
          if (tv && !v.paused) toggle();
          break;
        case "mediaplaypause":
        case " ":
        case "k":
          toggle();
          break;
        case "c":
          open("subtitles");
          break;
        case "e":
          if (playlist || i.SeriesId) open("episodes");
          break;
        case "f":
          void fullscreen(!full);
          break;
        case "mediafastforward":
        case "arrowright":
          seek(v.currentTime + skip);
          break;
        case "mediarewind":
        case "arrowleft":
          seek(v.currentTime - skip);
          break;
        case "arrowup":
          if (android) return;
          volumeTo(volume + 0.05);
          break;
        case "arrowdown":
          if (android) return;
          volumeTo(volume - 0.05);
          break;
        case "m":
          if (android) return;
          muted(!mute);
          break;
        default:
          return;
      }
      e.preventDefault();
      wake();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    const html = element.current;
    const usingDownload =
      download && !force && (audio === undefined || s.vlc) && burn < 0;
    const engine =
      s.vlc &&
      !s.demo &&
      (!android || (!force && burn < 0 &&
        (usingDownload || quality === 0 || quality === DIRECT_ONLY)))
        ? new VlcVideo(canvas.current, picture)
        : null;
    const v = (video.current = engine ?? html);
    const unbind = room?.bind(v, () => void leave());
    const output = android || engine ? null : connectOutput(html);
    if (engine) {
      engine.audioDelay = sync;
      engine.framing = framing;
    }
    setNative(!!engine);
    v.volume = volume;
    v.muted = mute;
    v.playbackRate = speed;
    function originalFile(url: string, tracks: Track[]) {
      if (engine)
        engine.open(
          url,
          start.current,
          hold.current,
          tracks
            .filter((t) => t.Type === "Audio")
            .findIndex((t) => t.Index === selectedAudio),
          android && retry > 0,
        );
      else html.src = url;
    }
    const directOnly = quality === DIRECT_ONLY;
    let gone = false,
      started = false,
      stopped = false,
      hls: import("hls.js").default | undefined,
      session = "",
      sourceId = "",
      method = "DirectPlay",
      configured = false,
      last = 0,
      selectedAudio = audio;
    wait(true);
    fail("");
    mode("Connecting…");
    let released = false;
    function release() {
      if (method !== "Transcode" || !session || released)
        return Promise.resolve();
      released = true;
      return api(
        s,
        "/Videos/ActiveEncodings",
        { deviceId: s.device, playSessionId: session },
        "DELETE",
      ).catch(() => {});
    }
    const report = (action: string) => {
      if (!started || stopped) return serial.current;
      const ending = action === "Stopped",
        now = v.currentTime,
        done = v.ended;
      if (ending) {
        stopped = true;
        update(i, {
          PlaybackPositionTicks: done ? 0 : Math.round(now * ticks),
          PlayedPercentage: done
            ? 0
            : (now / (v.duration || seconds(i) || 1)) * 100,
          Played: done,
        });
      }
      if (s.demo) return serial.current;
      const body = {
        ItemId: i.Id,
        MediaSourceId: sourceId,
        PlaySessionId: session,
        PositionTicks: Math.round(now * ticks),
        CanSeek: true,
        IsPaused: v.paused,
        VolumeLevel: Math.round(v.volume * 100),
        IsMuted: v.muted,
        PlayMethod: method,
        PlaybackRate: v.playbackRate,
        AudioStreamIndex: selectedAudio,
        SubtitleStreamIndex: subRef.current,
      };
      const acknowledge = download
        ? remember(s, i.Id, body, {
            PlaybackPositionTicks: done ? 0 : body.PositionTicks,
            Played: done,
            PlayedPercentage: done
              ? 0
              : (v.currentTime / (v.duration || seconds(i) || 1)) * 100,
          })
        : undefined;
      const path = "/Sessions/Playing" + (action ? "/" + action : "");
      serial.current = serial.current
        .then(async () => {
          await api(s, path, {}, "POST", body);
          if (ending) acknowledge?.();
          if (!gone) setSyncError("");
        })
        .catch((error) => {
          if (!gone) setSyncError(String(error));
        });
      return serial.current;
    };
    function finishNow() {
      const work = report("Stopped");
      v.pause();
      return Promise.all([work, release()]).then(() => {});
    }
    finish.current = finishNow;
    function fallback(decodeFailed = false) {
      if (gone || stopped || leaving.current) return;
      if (started && v.currentTime > 0) start.current = v.currentTime;
      localStorage.quality = "0";
      setQuality(0);
      // A decoder failure already ruled out this file for this attempt.
      transcode(decodeFailed);
    }
    // TV WebView can leave a stream pending indefinitely without a media
    // error. Keep one deadline per stall, even across repeated waiting events.
    let deadline: number | undefined;
    function disarm() {
      window.clearTimeout(deadline);
      deadline = undefined;
    }
    function watchStall() {
      if (
        (!tv && !engine) ||
        s.demo ||
        gone ||
        stopped ||
        deadline !== undefined
      )
        return;
      deadline = window.setTimeout(
        () => {
          deadline = undefined;
          if (document.hidden) watchStall();
          else if (!v.ended && (!configured || !v.paused)) {
            if (method === "Transcode") {
              hls?.destroy();
              hls = undefined;
              v.pause();
              void release();
            }
            problem();
          }
        },
        method === "DirectPlay" ? 10000 : 30000,
      );
    }
    const problem = () => {
      disarm();
      if (gone || stopped || leaving.current) return;
      // Some Android decoders never deliver the first frame. Try software
      // decoding once before asking Jellyfin to convert the original.
      if (engine && android && !configured && !retry) {
        again(1);
        return;
      }
      if (usingDownload && !tv) {
        if (started) start.current = v.currentTime;
        transcode(true);
        return;
      }
      if (!s.demo && directOnly) {
        fallback(true);
        return;
      }
      if (!s.demo && method === "DirectPlay" && !force) {
        if (started) start.current = v.currentTime;
        transcode(true);
      } else {
        fail(
          "This video could not be played. Check your connection and Jellyfin transcoding permissions.",
        );
        wait(false);
      }
    };
    v.onloadedmetadata = () => {
      v.playbackRate = room ? 1 : +(localStorage.speed || 1);
      if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
      if (!configured) {
        configured = true;
        if (!engine && start.current > 0 && start.current < v.duration)
          v.currentTime = start.current;
        if (room) {
          if (engine || v.readyState >= 3) room.ready(v);
          hold.current = true;
        }
        if (hold.current) {
          disarm();
          pause(true);
          wait(false);
          return;
        }
        void v.play().catch((err) => {
          if (gone) return;
          if (tv && err?.name === "NotSupportedError") problem();
          else if (!tv || v.paused) {
            disarm();
            wait(false);
          }
        });
      }
    };
    v.onplay = watchStall;
    v.onplaying = () => {
      disarm();
      wait(false);
      pause(false);
      if (!started) {
        started = true;
        report("");
      } else report("Progress");
    };
    v.onwaiting = () => {
      room?.waiting(v);
      wait(true);
      if (!v.paused) watchStall();
    };
    v.oncanplay = () => {
      wait(false);
      room?.resume(v);
    };
    v.onpause = () => {
      disarm();
      pause(true);
      if (!v.ended) report("Progress");
    };
    v.onseeked = () => {
      wait(false);
      report("Progress");
    };
    v.ontimeupdate = () => {
      // Adaptive streams may publish their duration after the first frame.
      if (engine && Number.isFinite(v.duration) && v.duration > 0)
        setDuration(v.duration);
      room?.check(v);
      setTime(v.currentTime);
      if (started && Date.now() - last > 10000) {
        last = Date.now();
        report("Progress");
      }
    };
    v.onended = () => {
      completed.current = true;
      pause(true);
      report("Stopped");
      if (room) {
        room.next();
        return;
      }
      if (
        sleepRef.current !== -1 &&
        (!sleepRef.current || sleepRef.current > Date.now()) &&
        auto.current &&
        !skipAuto.current &&
        localStorage.auto !== "off"
      )
        void leave(auto.current);
      else if (!isLocked.current) void leave();
    };
    v.onerror = problem;
    function prepareSource(src: Source) {
      const wanted = restoreChoice.current;
      restoreChoice.current = undefined;
      const match = wanted && subtitleMatch(src.MediaStreams || [], wanted);
      if (match) {
        subRef.current = match.Index;
        setSub(match.Index);
        // Bitmap subtitles require a new playback request before opening the stream.
        if (match.IsTextSubtitleStream === false && burn !== match.Index) {
          setBurn(match.Index);
          return false;
        }
      }
      media(src);
      return true;
    }
    async function load() {
      if (output) await output.ready;
      if (gone) return;
      // Android shows a first-use system overlay while rotating into immersive
      // mode. Let the window settle before attaching a native video surface.
      if (engine && android && !tv && full && !localStorage.immersiveReady) {
        await new Promise((resolve) => window.setTimeout(resolve, 1400));
        while (
          !gone &&
          !(
            await invoke<{ focused: boolean }>("vlc_video", {
              payload: { action: "focus" },
            })
          ).focused
        ) {
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }
        if (gone) return;
        localStorage.immersiveReady = "1";
      }
      if (s.demo) {
        mode("Sample preview");
        prepareSource({
          Id: i.Id,
          Container: "mp4",
          SupportsDirectPlay: true,
          MediaStreams: [
            {
              Index: 0,
              Type: "Subtitle",
              DisplayTitle: tr("English · Sample"),
              IsTextSubtitleStream: true,
            },
          ],
        });
        html.src = "/art/preview" + i.clip + ".mp4";
        return;
      }
      if (usingDownload && download) {
        mode("Downloaded · Original");
        sourceId = i.Id;
        session = crypto.randomUUID().replaceAll("-", "");
        const tracks = download.item.MediaStreams || [];
        selectedAudio ??=
          tracks.find((t) => t.Type === "Audio" && t.IsDefault)?.Index ??
          tracks.find((t) => t.Type === "Audio")?.Index;
        prepareSource({
          Id: i.Id,
          Container: "",
          SupportsDirectPlay: true,
          DefaultAudioStreamIndex: selectedAudio,
          MediaStreams: tracks.filter(
            (t) =>
              t.Type !== "Subtitle" || download.subtitles.includes(t.Index),
          ),
        });
        watchStall();
        originalFile(localUrl + "video", tracks);
        return;
      }
      // The browser needs server processing for non-default audio.
      if (directOnly && (burn >= 0 || (!engine && audio !== undefined))) {
        fallback();
        return;
      }
      const bitrate = directOnly
        ? 2147483647
        : quality > 0
          ? quality * 1000000
          : 120000000;
      const height = qualities.find((q) => q.value === quality)?.height;
      const encode = !directOnly && (force || quality !== 0 || burn >= 0);
      const direct = !encode && (!!engine || audio === undefined);
      if (audio === undefined)
        languageOrder.current ??= preferredLanguages(s, i);
      const info = await api<Info>(
        s,
        "/Items/" + i.Id + "/PlaybackInfo",
        {},
        "POST",
        {
          UserId: s.user,
          DeviceProfile: {
            ...profile,
            MaxStreamingBitrate: bitrate,
            MaxStaticBitrate: bitrate,
            DirectPlayProfiles:
              directOnly || (engine && direct)
                ? [{ Type: "Video" }]
                : direct
                  ? profile.DirectPlayProfiles
                  : [],
            TranscodingProfiles: directOnly ? [] : profile.TranscodingProfiles,
            CodecProfiles: height
              ? [
                  {
                    Type: "Video",
                    Codec: "h264",
                    Conditions: [
                      {
                        Condition: "LessThanEqual",
                        Property: "Height",
                        Value: String(height),
                        IsRequired: false,
                      },
                    ],
                  },
                ]
              : [],
          },
          MaxStreamingBitrate: bitrate,
          AudioStreamIndex: audio,
          SubtitleStreamIndex: burn,
          EnableDirectPlay: direct,
          EnableDirectStream: false,
          EnableTranscoding: !directOnly,
          AllowVideoStreamCopy: !encode,
          AllowAudioStreamCopy: !force,
          AutoOpenLiveStream: true,
          StartTimeTicks: 0,
        },
      );
      if (gone) return;
      const original =
        direct && info.MediaSources?.find((m) => m.SupportsDirectPlay);
      if (engine && direct && !original && !directOnly) {
        transcode(true);
        return;
      }
      if (directOnly && !original) {
        fallback();
        return;
      }
      const src =
        original ||
        info.MediaSources?.find((m) => m.TranscodingUrl) ||
        info.MediaSources?.[0];
      if (!src) throw "Jellyfin returned no compatible source.";
      if (audio === undefined && languageOrder.current) {
        const tracks = src.MediaStreams || [];
        const match = audioMatch(
          tracks,
          await languageOrder.current,
          src.DefaultAudioStreamIndex,
        );
        if (gone) return;
        // A static file plays its own default track, which may differ from Jellyfin's.
        const fileDefault =
          tracks.find((t) => t.Type === "Audio" && t.IsDefault) ??
          tracks.find((t) => t.Type === "Audio");
        if (
          (!engine || !original) &&
          match &&
          match.Index !==
            (original ? fileDefault?.Index : src.DefaultAudioStreamIndex)
        ) {
          setAudio(match.Index);
          if (directOnly) fallback();
          return;
        }
        if (match) selectedAudio = match.Index;
      }
      selectedAudio ??= src.DefaultAudioStreamIndex;
      if (!prepareSource({ ...src, DefaultAudioStreamIndex: selectedAudio })) return;
      session = info.PlaySessionId || "";
      sourceId = src.Id;
      if (src.SupportsDirectPlay && direct) {
        mode("Direct play");
        watchStall();
        originalFile(
          s.media +
            "/Videos/" +
            i.Id +
            "/stream?" +
            query({
              static: true,
              mediaSourceId: sourceId,
              deviceId: s.device,
              playSessionId: session,
            }),
          src.MediaStreams || [],
        );
        return;
      }
      if (!src.TranscodingUrl)
        throw "No compatible stream. Check Jellyfin transcoding permissions.";
      method = "Transcode";
      mode("Jellyfin · HLS" + (quality > 0 ? " · " + quality + " Mbps" : ""));
      const url = new URL(src.TranscodingUrl, s.server + "/");
      const path = url.pathname.slice(
        url.pathname.toLowerCase().indexOf("/videos/"),
      );
      if (!/^\/videos\//i.test(path)) throw "Unexpected video URL.";
      for (const key of [...url.searchParams.keys()])
        if (["api_key", "access_token"].includes(key.toLowerCase()))
          url.searchParams.delete(key);
      if (height) {
        const field =
          [...url.searchParams.keys()].find(
            (k) => k.toLowerCase() === "maxheight",
          ) || "MaxHeight";
        url.searchParams.set(
          field,
          String(
            Math.min(height, Number(url.searchParams.get(field)) || height),
          ),
        );
      }
      const local = s.media + path + url.search;
      if (engine) {
        // Jellyfin has already selected the audio track for this HLS rendition.
        watchStall();
        engine.open(local, start.current, hold.current, -1, false, true);
        return;
      }
      const Hls = (await import("hls.js")).default;
      if (gone) return;
      watchStall();
      if (Hls.isSupported()) {
        hls = new Hls({ maxBufferLength: 35, backBufferLength: 15 });
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) problem();
        });
        hls.loadSource(local);
        hls.attachMedia(html);
      } else if (html.canPlayType("application/vnd.apple.mpegurl"))
        html.src = local;
      else throw "HLS is unavailable on this device.";
    }
    load().catch((e) => {
      disarm();
      if (!s.demo && directOnly) {
        fallback();
        return;
      }
      if (!gone) {
        fail(
          download && force
            ? "This download needs Jellyfin to convert it. Reconnect to play it."
            : String(e),
        );
        wait(false);
      }
    });
    return () => {
      gone = true;
      unbind?.();
      output?.release();
      disarm();
      report("Stopped");
      v.onplay =
        v.onloadedmetadata =
        v.oncanplay =
        v.onpause =
        v.onplaying =
        v.onended =
        v.onwaiting =
        v.onseeked =
        v.ontimeupdate =
        v.onerror =
          null;
      hls?.destroy();
      void release();
      if (engine) {
        engine.dispose();
        if (html.srcObject instanceof MediaStream) {
          html.srcObject.getTracks().forEach((t) => t.stop());
          html.srcObject = null;
          html.onloadedmetadata = null;
        }
      } else {
        html.pause();
        html.removeAttribute("src");
        html.load();
      }
    };
  }, [audio, force, retry, quality, burn, soundRevision]);
  const [syncError, setSyncError] = useState(""),
    subRef = useRef(-1);
  useEffect(() => {
    subRef.current = subtitle;
  }, [subtitle]);
  const audios = source?.MediaStreams?.filter((t) => t.Type === "Audio") || [],
    subs = source?.MediaStreams?.filter((t) => t.Type === "Subtitle") || [];
  useEffect(() => {
    if (isTauri()) void screenMode(full, !paused && !error);
  }, [full, paused, error]);
  useEffect(() => {
    if (!isTauri()) return;
    if (!android) {
      const release = () => {
        void screenMode(false, false);
      };
      window.addEventListener("pagehide", release);
      return () => {
        window.removeEventListener("pagehide", release);
        release();
      };
    }
    const background = () => {
      if (document.hidden) video.current?.pause();
    };
    document.addEventListener("visibilitychange", background);
    return () => {
      document.removeEventListener("visibilitychange", background);
      if (!advancing.current) void screenMode(false, false);
    };
  }, []);
  const crop = useCrop(
    framing === -2 && !(android && native),
    native,
    element,
    canvas,
  );
  const frameStyle = {
    objectFit: framing < 0 ? ("cover" as const) : ("contain" as const),
    transform:
      framing > 0
        ? "scale(" + framing / 100 + ")"
        : crop > 1
          ? "scale(" + crop + ")"
          : undefined,
  };
  const controls =
    !locked &&
    (visible ||
      drag !== undefined ||
      (paused && !compact()) ||
      panel ||
      !!error ||
      loading);
  return (
    <div
      className={
        "player " +
        (controls ? "show" : "") +
        (native ? (android ? " nativeVideo texture" : " nativeVideo") : "") +
        (android && full ? " immersive" : "")
      }
      ref={root}
      onMouseMove={() => {
        if (!compact()) wake();
      }}
      onPointerDown={(e) => {
        if (compact() && e.target !== element.current) wake();
      }}
    >
      {locked && (
        <TouchLock
          unlock={() => {
            lock(false);
            if (video.current.ended) void leave();
            else wake();
          }}
        />
      )}
      <ToneCurve picture={picture} />
      <canvas
        ref={canvas}
        className="vlcFrames"
        style={{ filter: pictureFilter(picture), ...frameStyle }}
      />
      <video
        ref={element}
        style={{
          filter: pictureFilter(picture),
          ...frameStyle,
        }}
        crossOrigin="anonymous"
        poster={download?.cover ? localUrl + "cover" : art(s, i, true, true)}
        onClick={() => {
          if (panel) open(null);
          else if (compact()) {
            if (visible) show(false);
            else wake();
          } else toggle();
        }}
        onDoubleClick={() => {
          if (!tv && !compact()) void fullscreen(!full);
        }}
        playsInline
      >
        {subtitle >= 0 && burn < 0 && source && (
          <track
            key={subtitle}
            kind="subtitles"
            ref={track}
            onError={() => subFail(true)}
            src={
              s.demo
                ? "/art/sample.vtt"
                : method === "Downloaded · Original"
                  ? localUrl + subtitle + ".vtt"
                  : s.media +
                    "/Videos/" +
                    i.Id +
                    "/" +
                    source.Id +
                    "/Subtitles/" +
                    subtitle +
                    "/Stream.vtt"
            }
          />
        )}
      </video>
      {((subtitle >= 0 && burn < 0 && source) ||
        (panel === "subtitles" && burn < 0)) && (
        <Captions
          key={String(subtitle) + source?.Id}
          video={video}
          track={track}
          delay={delay}
          style={look}
          preview={panel === "subtitles"}
          controls={!!controls}
        />
      )}
      <div className="top">
        <button
          className="icon"
          title={tr("Back to library")}
          onClick={() => leave()}
        >
          <ArrowLeft />
        </button>
        <div>
          <h3>{fullName(i)}</h3>
          <span>{episode(i) || tr(method)}</span>
        </div>
        {cast?.button({
          item: i,
          position: () => video.current?.currentTime || start.current,
          release: () => leave(),
        })}
        {compact() && (
          <button
            className="icon lockVideo"
            title={tr("Lock screen")}
            onClick={() => {
              configure(null);
              lock(true);
            }}
          >
            <LockKeyhole />
          </button>
        )}
        {room && (
          <span className="groupLabel">
            {room.group?.GroupName} · {room.group && participants(room.group)}
          </span>
        )}
        {syncError && (
          <span role="status" title={tr(syncError)}>
            {tr("Couldn’t sync watch progress")}
          </span>
        )}
      </div>
      {room?.waitingForGroup &&
        paused &&
        !loading &&
        !error &&
        !panel &&
        !locked && (
          <div className="syncWait" role="status">
            <strong>{tr("Waiting for other players…")}</strong>
            {room.delayed && (
              <>
                <span>
                  {tr(
                    "Check the other device or reload the video for everyone.",
                  )}
                </span>
                <div>
                  <button className="primary" onClick={() => room.retryQueue()}>
                    {tr("Retry together")}
                  </button>
                  <button
                    className="secondary"
                    onClick={() => room.send("Unpause")}
                  >
                    {tr("Start anyway")}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      {loading && !error && <LoaderCircle className="spin center" />}
      {error && (
        <div className="failure">
          <p>{tr(error)}</p>
          <button
            className="primary"
            onClick={() => {
              hold.current = false;
              again((n) => n + 1);
            }}
          >
            {tr("Try again")}
          </button>
        </div>
      )}
      {showNext && up && !(hint && controls) && (
        <NextCard
          s={s}
          item={up}
          remaining={remaining}
          countdown={countdown}
          play={() => leave(up)}
          cancel={cancelNext}
        />
      )}
      <SkipPrompt
        video={video}
        segments={segments}
        time={time}
        duration={duration}
        ready={!error && !loading}
        together={!!room}
        hidden={!!panel || showNext || locked || !!hint}
        seek={seek}
      />
      {panel === "playback" && (
        <PlaybackMenu
          sync={native ? sync : Math.max(0, sync)}
          native={native}
          setSync={(n) => {
            localStorage.audioDelay = String(n);
            setSync(n);
          }}
          sleep={sleep}
          setSleep={setSleep}
          framing={framing}
          frame={frame}
          close={() => configure(null)}
          demo={s.demo || method === "Downloaded · Original"}
          method={method}
          together={!!room}
          speed={speed}
          rate={(n) => {
            localStorage.speed = String(n);
            rate(n);
          }}
          quality={quality}
          setQuality={(n) => {
            switchStream();
            transcode(false);
            setQuality(n);
            localStorage.quality = String(n);
          }}
          audio={audio ?? source?.DefaultAudioStreamIndex}
          audios={audios}
          setAudio={(n) => {
            switchStream();
            setAudio(n);
          }}
          picture={picture}
          setSound={(value) => {
            if (native) {
              switchStream();
              restartSound((n) => n + 1);
            }
            setSound(value);
          }}
          setPicture={setPicture}
          segments={segments}
        />
      )}
      {panel && panel !== "playback" && (
        <section className={"options " + panel} aria-label={panel}>
          <h3>
            {panel === "find"
              ? tr("Find subtitles")
              : panel === "chapters"
                ? tr("Chapters")
                : panel === "episodes"
                  ? playlist
                    ? "Playlist"
                    : tr("Episodes")
                  : tr("Subtitles")}
            {panel === "subtitles" &&
              subtitlesAllowed &&
              !s.demo &&
              method !== "Downloaded · Original" && (
                <button
                  className="findSubs"
                  title={tr("Find subtitles")}
                  aria-label={tr("Find subtitles")}
                  onClick={() => configure("find")}
                >
                  <Search />
                  {tr("Find subtitles")}
                </button>
              )}
            <button title={tr("Close options")} onClick={() => configure(null)}>
              <X />
            </button>
          </h3>
          {panel === "find" && (
            <SubtitleSearch
              s={s}
              item={i}
              done={() => {
                switchStream();
                setBurn(-1);
                restartSound((n) => n + 1);
                configure("subtitles");
              }}
            />
          )}
          {panel === "chapters" && (
            <ChapterList
              d={previews}
              time={time}
              choose={(t) => {
                seek(t);
                open(null);
              }}
            />
          )}
          {panel === "episodes" &&
            (playlist ? (
              <div className="queueList">
                {playlist.map((entry, n) => (
                  <div
                    className={
                      "queueEntry" + (n === playlistIndex ? " current" : "")
                    }
                    key={n}
                    aria-current={n === playlistIndex || undefined}
                    ref={n === playlistIndex ? scrollToPlaying : undefined}
                  >
                    <div className="queueLine">
                      <button
                        className="queueTitle"
                        onClick={() => {
                          configure(null);
                          if (n !== playlistIndex) void leave(entry);
                        }}
                      >
                        <span>{n + 1}</span>
                        <strong>
                          {entry.SeriesName
                            ? entry.SeriesName + " · " + episode(entry)
                            : entry.Name}
                        </strong>
                        {n === playlistIndex && <small>{tr("Playing")}</small>}
                        {n === playlistIndex + 1 && (
                          <small>{tr("Up next")}</small>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : episodes.length ? (
              <EpisodeList
                items={episodes}
                s={s}
                current={i}
                up={up}
                data={data}
                change={change}
                choose={(e) => {
                  configure(null);
                  if (i.Id !== e.Id) void leave(e);
                }}
              />
            ) : (
              <p>{tr("Episode list unavailable.")}</p>
            ))}
          {panel === "subtitles" && (
            <>
              <label>
                {tr("Subtitle track")}
                <select
                  aria-label={tr("Subtitle track")}
                  value={subtitle}
                  disabled={!subs.length}
                  onChange={(e) => {
                    const n = +e.target.value,
                      t = subs.find((t) => t.Index === n);
                    if (i.SeriesId) {
                      if (t) sessionSubtitles.set(i.SeriesId, t);
                      else sessionSubtitles.delete(i.SeriesId);
                    }
                    const bitmap =
                      t && t.IsTextSubtitleStream === false ? n : -1;
                    if (bitmap !== burn) {
                      switchStream();
                      setBurn(bitmap);
                    }
                    offset(0);
                    subFail(false);
                    setSub(n);
                  }}
                >
                  <option value="-1">
                    {subs.length ? tr("Off") : tr("No subtitles available")}
                  </option>
                  {subs.map((t) => (
                    <option key={t.Index} value={t.Index}>
                      {t.DisplayTitle ||
                        t.Language ||
                        t.Codec ||
                        tr("Track ") + t.Index}
                      {t.IsTextSubtitleStream === false ? tr(" · Burn in") : ""}
                    </option>
                  ))}
                </select>
              </label>
              {subError && (
                <p role="alert">{tr("Couldn’t load this subtitle track.")}</p>
              )}
              {burn >= 0 ? (
                <p>
                  {tr(
                    "Jellyfin renders image subtitles into the video. Appearance and timing controls are available for text tracks.",
                  )}
                </p>
              ) : (
                <CaptionStyle
                  style={look}
                  save={(v) => {
                    localStorage.captionStyle = JSON.stringify(v);
                    style(v);
                  }}
                  delay={delay}
                  offset={offset}
                />
              )}
            </>
          )}
        </section>
      )}
      <div className="bottom">
        <div className="timeline">
          {hint && !panel && <SeekPreview d={previews} {...hint} />}
          <span>{clock(time)}</span>
          <input
            ref={seekBar}
            aria-label={tr("Seek")}
            style={
              tv
                ? {
                    backgroundImage: `linear-gradient(to right, var(--accent) ${(time / (duration || 1)) * 100}%, transparent 0)`,
                  }
                : undefined
            }
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              dragTo(time);
            }}
            onPointerUp={(e) => {
              if (drag !== undefined) seek(+e.currentTarget.value);
              dragTo(undefined);
              hintAt(undefined);
            }}
            onPointerCancel={() => {
              dragTo(undefined);
              hintAt(undefined);
            }}
            onPointerMove={(e) => {
              const el = e.currentTarget,
                rect = el.getBoundingClientRect();
              const x = e.clientX - rect.left;
              hintAt({
                x: el.offsetLeft + x,
                time:
                  duration *
                  Math.min(1, Math.max(0, (x - 8) / (rect.width - 16))),
              });
            }}
            onPointerLeave={() => {
              if (drag === undefined) hintAt(undefined);
            }}
            type="range"
            min="0"
            max={duration || 1}
            step=".1"
            value={drag ?? time}
            onChange={(e) => {
              const el = e.currentTarget,
                t = +el.value;
              if (drag === undefined) seek(t);
              else {
                dragTo(t);
                hintAt({
                  time: t,
                  x: el.offsetLeft + (el.offsetWidth * t) / (duration || 1),
                });
              }
            }}
          />
          <span>{clock(duration)}</span>
        </div>
        <div className="controls">
          <div className="videoTransport" data-busy={loading || !!error}>
            <button
              title={paused ? tr("Play") : "Pause"}
              className="mainPlay"
              onClick={toggle}
            >
              {paused ? (
                <Play fill="currentColor" />
              ) : (
                <Pause fill="currentColor" />
              )}
            </button>
            {[-1, 1].map((n) => (
              <button
                key={n}
                className={n < 0 ? "jump rewind" : "jump forward"}
                title={
                  (n < 0 ? tr("Back ") : tr("Forward ")) +
                  skip +
                  " " +
                  tr("seconds")
                }
                onClick={() => seek(video.current.currentTime + n * skip)}
              >
                {n < 0 ? <RotateCcw /> : <RotateCw />}
                <b>{skip}</b>
              </button>
            ))}
          </div>
          {!android && (
            <>
              <button
                className="videoMute"
                title={tr("Mute")}
                onClick={() => muted(!mute)}
              >
                {mute || !volume ? <VolumeX /> : <Volume2 />}
              </button>
              <input
                aria-label={tr("Volume")}
                type="range"
                min="0"
                max="1"
                step=".01"
                value={mute ? 0 : volume}
                onChange={(e) => volumeTo(+e.target.value)}
              />
            </>
          )}
          <div className="spacer" />
          {up && (
            <button
              title={playlist ? tr("Next video") : tr("Next episode")}
              onClick={() => leave(up)}
            >
              <SkipForward />{" "}
              <span>{playlist ? tr("Next video") : tr("Next episode")}</span>
            </button>
          )}
          {previews.chapters.length > 0 && (
            <button
              title={tr("Chapters")}
              aria-pressed={panel === "chapters"}
              onClick={() => open("chapters")}
            >
              <GalleryHorizontalEnd />
            </button>
          )}
          {(playlist || i.SeriesId) && (
            <button
              title={playlist ? "Playlist" : tr("Episodes")}
              aria-pressed={panel === "episodes"}
              onClick={() => open("episodes")}
            >
              <ListVideo />
            </button>
          )}
          <button
            title={tr("Subtitles")}
            className={subtitle >= 0 ? "on" : ""}
            aria-pressed={panel === "subtitles"}
            onClick={() => open("subtitles")}
          >
            <CC />
          </button>
          <button
            title={tr("Playback options")}
            aria-pressed={panel === "playback"}
            onClick={() => open("playback")}
          >
            <Settings2 />
          </button>
          {!tv && !(native && android) && document.pictureInPictureEnabled && (
            <button
              title={tr("Picture in picture")}
              onClick={() => {
                if (native && !element.current.srcObject) {
                  const pip = element.current;
                  pip.srcObject = canvas.current.captureStream();
                  pip.muted = true;
                  pip.onloadedmetadata = () => {
                    pip.onloadedmetadata = null;
                    void pip.requestPictureInPicture().catch(() => {});
                  };
                  void pip.play().catch(() => {});
                  return;
                }
                void (
                  document.pictureInPictureElement
                    ? document.exitPictureInPicture()
                    : element.current.requestPictureInPicture()
                ).catch(() => {});
              }}
            >
              <PictureInPicture2 />
            </button>
          )}
          {!tv && (
            <button title={tr("Fullscreen")} onClick={() => fullscreen(!full)}>
              {full ? <Minimize /> : <Maximize />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
