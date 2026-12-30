import { invoke, isTauri } from "@tauri-apps/api/core";
export const android = isTauri() && /Android/i.test(navigator.userAgent);
export const tv = android && /\bLumoraTV\b/.test(navigator.userAgent);
export const compact = () =>
  !tv && (android || matchMedia("(max-width:899px), (pointer:coarse)").matches);
export const startFullscreen = () =>
  tv || localStorage.full === "true" || (android && localStorage.full == null);
export const screenMode = (full: boolean, awake: boolean) =>
  invoke<void>("video_screen", { full, awake });
declare global {
  interface Window {
    lumoraBack?: () => boolean;
  }
}

// Serialize commands across track changes. A delayed callback from an old
// Media3 item must never update the current song or advance the queue.
let generation = 0,
  commands = Promise.resolve();
export class AndroidAudio {
  private id = 0;
  private time = 0;
  private gain = 1;
  private closed = false;
  src = "";
  duration = 0;
  paused = true;
  ended = false;
  readyState = 0;
  onplaying: (() => void) | null = null;
  onloadedmetadata: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onwaiting: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onseeked: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    private meta: { title: string; author: string; cover: string },
    private next: () => void,
    private previous: () => void,
  ) {
    window.addEventListener("lumora-audio", this.receive);
  }
  private receive = (event: Event) => {
    const d = (event as CustomEvent).detail;
    if (!this.id || d.generation !== this.id || this.closed) return;
    this.time = d.time;
    if (d.duration > 0 && this.duration !== d.duration) {
      this.duration = d.duration;
      this.onloadedmetadata?.();
    }
    switch (d.event) {
      case "playing":
        this.readyState = 4;
        this.paused = this.ended = false;
        this.onplaying?.();
        break;
      case "pause":
        this.paused = true;
        this.onpause?.();
        break;
      case "ended":
        this.paused = this.ended = true;
        this.onended?.();
        break;
      case "time":
        this.ontimeupdate?.();
        break;
      case "seek":
        this.ontimeupdate?.();
        this.onseeked?.();
        break;
      case "error":
        this.paused = true;
        this.onerror?.();
        break;
      case "next":
        this.next();
        break;
      case "previous":
        this.previous();
        break;
    }
  };
  private send(action: string) {
    const id = this.id;
    const payload = {
      ...this.meta,
      action,
      generation: id,
      url: this.src,
      time: this.time,
      speed: 1,
      volume: this.gain,
      play: true,
    };
    commands = commands
      .then(() => invoke<void>("phone_audio", { payload }))
      .catch(() => {
        if (!this.closed && id === this.id && ["play", "load"].includes(action))
          this.onerror?.();
      });
    return commands;
  }
  private loaded = "";
  play() {
    if (!this.id || this.loaded !== this.src || this.ended) {
      this.id = ++generation;
      this.loaded = this.src;
      this.ended = false;
      this.time = 0;
      this.readyState = 0;
      return this.send("load");
    }
    return this.send("play");
  }
  pause() {
    if (this.id) void this.send("pause");
  }
  get currentTime() {
    return this.time;
  }
  set currentTime(t: number) {
    this.time = t;
    if (this.id) void this.send("seek");
  }
  get volume() {
    return this.gain;
  }
  set volume(n: number) {
    this.gain = n;
    if (this.id) void this.send("settings");
  }
  dispose() {
    this.closed = true;
    window.removeEventListener("lumora-audio", this.receive);
    if (this.id) void this.send("stop");
  }
}
