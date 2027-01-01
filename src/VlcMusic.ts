import { invoke } from "@tauri-apps/api/core";
import { outputName, watchOutput } from "./OutputSetting";

type Status = { state: number; time: number; duration: number };
type Handler = (() => void) | null;
type Tone = { bands: number[]; preamp: number };

// Each deck has its own command order. A preloaded deck is primed silently,
// paused and rewound before the crossfade controller can use it.
export class VlcMusic {
  private id = crypto.randomUUID();
  private queue = Promise.resolve();
  private generation = 0;
  private timer = 0;
  private position = 0;
  private level = 1;
  private url = "";
  private disposed = false;
  private lastMove = 0;
  private unwatch = watchOutput(() => {
    if (this.url) this.send("output", { output: outputName() });
  });
  preload = "auto";
  readyState = 0;
  paused = true;
  ended = false;
  error = false;
  duration = 0;
  onplaying: Handler = null;
  onpause: Handler = null;
  onwaiting: Handler = null;
  ontimeupdate: Handler = null;
  onloadedmetadata: Handler = null;
  onseeked: Handler = null;
  onerror: Handler = null;
  onended: Handler = null;

  constructor(private tone: () => Tone) {}

  private send(action: string, args: object = {}, done?: (s: Status) => void) {
    const generation = this.generation;
    this.queue = this.queue
      .then(async () => {
        if (generation !== this.generation && action !== "stop") return;
        // play() normally follows src in the same tick. Only preload decks start muted.
        if (action === "open")
          args = {
            ...args,
            paused: this.paused,
            volume: this.paused ? 0 : Math.round(this.level * 100),
          };
        const status = await invoke<Status>("vlc_video", {
          payload: { action, id: this.id, music: true, ...args },
        });
        if (generation === this.generation) done?.(status);
      })
      .catch(() => {
        if (generation === this.generation && action !== "stop") this.fail();
      });
  }
  private fail() {
    if (this.disposed || this.error) return;
    this.error = this.paused = true;
    this.generation++;
    clearTimeout(this.timer);
    this.send("stop");
    this.onerror?.();
  }
  get src() {
    return this.url;
  }
  set src(url: string) {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.generation++;
    this.url = url;
    this.error = this.ended = false;
    this.paused = true;
    this.readyState = this.position = this.duration = 0;
    this.lastMove = Date.now();
    this.send("open", { url, output: outputName(), ...this.tone() }, () =>
      this.poll(),
    );
  }
  private poll() {
    if (this.disposed || this.error || this.ended) return;
    this.send("status", {}, (s) => {
      if (s.state === 7 || s.state === 5) return this.fail();
      if (s.duration > 0) this.duration = s.duration;
      if (s.state === 6) {
        if (!this.readyState) return this.fail();
        this.ended = this.paused = true;
        this.position = this.duration || s.time;
        this.ontimeupdate?.();
        this.onended?.();
        return;
      }
      if (!this.readyState && (s.state === 3 || s.state === 4)) {
        this.readyState = 4;
        this.lastMove = Date.now();
        if (this.paused) {
          this.send("pause");
          this.send("seek", { seconds: 0 });
        }
        this.onloadedmetadata?.();
        if (!this.paused) {
          this.volume = this.level;
          this.onplaying?.();
        }
      } else if (this.readyState && !this.paused) {
        if (s.time !== this.position) this.lastMove = Date.now();
        this.position = s.time;
        this.ontimeupdate?.();
      }
      if (
        (!this.readyState || !this.paused) &&
        Date.now() - this.lastMove > 20000
      )
        return this.fail();
      this.timer = window.setTimeout(
        () => this.poll(),
        this.paused && this.readyState ? 500 : 150,
      );
    });
  }
  get volume() {
    return this.level;
  }
  set volume(value: number) {
    this.level = value;
    if (this.readyState && !this.paused)
      this.send("settings", { volume: Math.round(value * 100) });
  }
  get currentTime() {
    return this.position;
  }
  set currentTime(seconds: number) {
    this.position = seconds;
    this.lastMove = Date.now();
    if (this.ended) {
      this.src = this.url;
    }
    this.send("seek", { seconds }, () => this.onseeked?.());
  }
  async play() {
    if (this.disposed || !this.paused) return;
    if (this.ended) this.src = this.url;
    this.paused = false;
    this.lastMove = Date.now();
    if (!this.readyState) {
      this.onwaiting?.();
      return;
    }
    this.volume = this.level;
    this.send("play", {}, () => {
      if (!this.paused) this.onplaying?.();
    });
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    if (this.readyState) this.send("pause");
    this.onpause?.();
  }
  equalize = () => {
    if (this.url) this.send("equalize", this.tone());
  };
  dispose() {
    this.disposed = true;
    this.generation++;
    this.unwatch();
    clearTimeout(this.timer);
    this.send("stop");
  }
}
