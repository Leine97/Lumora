import { readSound } from "./Sound";
import { outputName, watchOutput } from "./OutputSetting";
import { invoke } from "@tauri-apps/api/core";
import { attachFrames } from "./vlcFrames";
import type { readPicture } from "./PlaybackMenu";

type Status = { time: number; duration: number; state: number; video: boolean };
type Handler = (() => void) | null;
// One decoder per window. Finish a previous close before opening the next item.
let queue = Promise.resolve();
export class VlcVideo {
  private id = crypto.randomUUID();
  private position = 0;
  private active = false;
  private unwatch?: () => void;
  private disposed = false;
  private revision = 0;
  private timer = 0;
  private lastMove = 0;
  private hls = false;
  private get timeout() {
    return this.hls ? 30000 : 10000;
  }
  private starting = false;
  private detach: () => void;
  readyState = 0;
  duration = 0;
  seeking = false;
  paused = true;
  ended = false;
  error = false;
  volume = 1;
  audioDelay = 0;
  framing = 0;
  muted = false;
  playbackRate = 1;
  onplay: Handler = null;
  onplaying: Handler = null;
  onloadedmetadata: Handler = null;
  oncanplay: Handler = null;
  onwaiting: Handler = null;
  onpause: Handler = null;
  onseeked: Handler = null;
  ontimeupdate: Handler = null;
  onended: Handler = null;
  onerror: Handler = null;

  constructor(
    canvas: HTMLCanvasElement,
    public picture: ReturnType<typeof readPicture>,
  ) {
    this.detach = attachFrames(canvas, this.id, () => this.fail());
  }
  private command(
    action: string,
    args: object = {},
    receive?: (status: Status) => void,
  ) {
    const id = this.id;
    queue = queue
      .then(async () => {
        if (this.disposed && action !== "stop") return;
        const result = await invoke<Status>("vlc_video", {
          payload: { id, action, ...args },
        });
        if (!this.disposed) receive?.(result);
      })
      .catch(() => this.fail());
  }
  private fail() {
    if (this.disposed || this.error || this.ended) return;
    this.error = true;
    this.onerror?.();
  }
  private settings() {
    return {
      volume:
        this.muted || (this.paused && !this.readyState)
          ? 0
          : Math.round(this.volume * 100),
      rate: this.playbackRate,
      audioDelay: this.audioDelay,
      framing: this.framing,
      picture: this.picture,
    };
  }
  apply() {
    if (this.active) this.command("settings", this.settings());
  }
  open(
    url: string,
    seconds: number,
    paused: boolean,
    track: number,
    software = false,
    hls = false,
  ) {
    this.hls = hls;
    this.position = seconds;
    this.paused = paused;
    this.active = true;
    let output = outputName();
    this.unwatch = watchOutput(() => {
      if (output === outputName()) return;
      output = outputName();
      this.command("output", { output });
    });
    this.starting = seconds > 0;
    this.lastMove = Date.now();
    this.command(
      "open",
      {
        url,
        seconds,
        paused,
        track,
        software,
        output,
        ...readSound(),
        ...this.settings(),
      },
      () => this.poll(),
    );
  }
  private poll() {
    if (this.disposed || this.error || this.ended) return;
    const revision = this.revision;
    this.command("status", {}, (s) => {
      if (revision === this.revision) this.observe(s);
      this.timer = window.setTimeout(
        () => this.poll(),
        this.paused && this.readyState ? 450 : 180,
      );
    });
  }
  private observe(s: Status) {
    if (s.state === 7 || s.state === 5) return this.fail();
    if (s.duration > 0) this.duration = s.duration;
    if (s.state === 6) {
      if (
        !this.readyState ||
        (this.duration && Math.max(s.time, this.position) + 2 < this.duration)
      )
        return this.fail();
      this.position = this.duration || Math.max(this.position, s.time);
      this.ended = this.paused = true;
      this.ontimeupdate?.();
      this.onended?.();
      return;
    }
    if (!s.video || (s.state !== 3 && s.state !== 4)) {
      if (!this.paused && Date.now() - this.lastMove > this.timeout)
        this.fail();
      return;
    }
    if (!this.readyState) {
      this.readyState = 1;
      this.lastMove = Date.now();
      this.onloadedmetadata?.();
      this.ontimeupdate?.();
      // Starting LibVLC paused can leave track discovery blocked. Prime it
      // silently, pause on the first frame and restore the exact switch point.
      if (this.paused) {
        if (s.state === 3) this.command("pause");
        this.command("seek", { seconds: this.position });
      } else this.onplaying?.();
      this.apply();
      return;
    }
    if (this.paused && this.starting) return;
    if (this.starting && s.time + 1 < this.position) {
      if (Date.now() - this.lastMove > (this.hls ? this.timeout : 2500))
        this.fail();
      return;
    }
    this.starting = false;
    if (
      this.seeking &&
      Math.abs(s.time - this.position) > 2 &&
      Date.now() - this.lastMove < 2500
    )
      return;
    if (s.time !== this.position) this.lastMove = Date.now();
    else if (!this.paused && Date.now() - this.lastMove > this.timeout)
      return this.fail();
    this.position = s.time;
    if (this.seeking) {
      this.seeking = false;
      this.onseeked?.();
    }
    this.ontimeupdate?.();
  }
  get currentTime() {
    return this.position;
  }
  set currentTime(seconds: number) {
    this.position = seconds;
    this.starting = false;
    this.revision++;
    this.seeking = true;
    this.lastMove = Date.now();
    this.command("seek", { seconds });
  }
  async play() {
    if (!this.paused || this.ended) return;
    this.paused = false;
    this.lastMove = Date.now();
    this.command("play", {}, () => this.onplaying?.());
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.command("pause");
    this.onpause?.();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unwatch?.();
    window.clearTimeout(this.timer);
    this.detach();
    if (this.active) this.command("stop");
  }
}
