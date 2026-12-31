import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  X,
  Settings2,
  ListPlus,
  Radio,
  Download,
  CircleCheck,
  LoaderCircle,
  Undo2,
  Music2,
  AudioLines,
  SlidersHorizontal,
} from "lucide-react";
import { api, Item, ticks } from "./client";
import { MusicProps, Like, art, Sleeve } from "./MusicPlayer";
import { Artists } from "./MusicLinks";
import { matches, quality, read, save } from "./musicData";
import { bands, presets } from "./musicAudio";
import { tr } from "./i18n";
import { android } from "./android";
type Panel = Pick<MusicProps, "s" | "m" | "warn"> & {
  openAlbum: (i: Item) => void;
};
type Line = { Text: string; Start?: number };
export function TrackActions({
  i,
  m,
  downloads,
}: Pick<MusicProps, "m" | "downloads"> & { i: Item }) {
  const saved = downloads.catalog.list.some(
    (r) => r.item.Id === i.Id && r.available,
  );
  const job = downloads.jobs.find((r) => r.item.Id === i.Id);
  return (
    <>
      <button
        className="icon"
        title={tr("Start radio")}
        onClick={() => m.startRadio(i)}
      >
        <Radio />
      </button>
      <button
        className="icon"
        title={tr("Add to playlist")}
        onClick={() => m.addToList([i])}
      >
        <ListPlus />
      </button>
      <button
        className={saved ? "icon on" : "icon"}
        title={tr(
          saved
            ? "Downloaded"
            : job?.error
              ? "Retry"
              : job
                ? "Downloading…"
                : "Download",
        )}
        disabled={saved || (!!job && !job.error)}
        onClick={() => {
          if (job?.error) downloads.cancel(i.Id);
          downloads.add([i]);
        }}
      >
        {saved ? (
          <CircleCheck />
        ) : job && !job.error ? (
          <LoaderCircle className="spin" />
        ) : (
          <Download />
        )}
      </button>
    </>
  );
}
export function SoundButton({ m }: Pick<MusicProps, "m">) {
  return (
    <button
      className="icon"
      title={tr("Music settings")}
      onClick={() => m.show("settings")}
    >
      <Settings2 />
    </button>
  );
}
export function NowPlaying({
  s,
  m,
  i,
  openAlbum,
  warn,
  time,
  seek,
  change,
  downloads,
}: Panel &
  Pick<MusicProps, "downloads" | "change"> & {
    i: Item;
    time: number;
    seek: (n: number) => void;
  }) {
  const [lines, set] = useState<Line[]>([]);
  const lyrics = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void api<{ Lyrics: Line[] }>(s, "/Audio/" + i.Id + "/Lyrics")
      .then((x) => {
        if (alive) set(x?.Lyrics?.filter((v) => v.Text?.trim()) || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [i.Id]);
  const current = lines.reduce(
    (k, l, n) => (l.Start != null && l.Start <= time * ticks ? n : k),
    -1,
  );
  useEffect(() => {
    const box = lyrics.current,
      el = box?.children[current] as HTMLElement;
    if (box && el)
      box.scrollTo({
        top: el.offsetTop - box.clientHeight * 0.42,
        behavior: "smooth",
      });
  }, [current]);
  return (
    <section className="musicArt nowMusic">
      <img className="musicWash" src={art(s, i, 400)} alt="" />
      <button
        className="icon"
        title={tr("Collapse artwork")}
        onClick={() => m.show(null)}
      >
        <X />
      </button>
      <div className="nowCover">
        <Sleeve s={s} i={i} size={1200} />
        <h2>{i.Name}</h2>
        <Artists s={s} item={i} open={openAlbum} warn={warn} />
        <button
          className="trackTitle"
          disabled={!i.AlbumId}
          onClick={() => openAlbum(i)}
        >
          {i.Album}
        </button>
        <p>{quality(i, true)}</p>
        <div className="musicActions">
          <Like i={i} change={change} />
          <TrackActions {...{ m, i, downloads }} />
          <SoundButton m={m} />
        </div>
      </div>
      {!!lines.length && (
        <div className="musicLyrics" ref={lyrics} aria-label={tr("Lyrics")}>
          {lines.map((l, n) => (
            <button
              disabled={l.Start == null}
              aria-current={current === n}
              onClick={() => seek(l.Start! / ticks)}
              key={n}
            >
              {l.Text}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
export function Queue({ s, m, openAlbum, warn }: Panel) {
  const [filter, type] = useState("");
  const drag = useRef(-1);
  useEffect(() => {
    document
      .querySelector(".musicQueue .on")
      ?.scrollIntoView({ block: "nearest" });
  }, [m.index]);
  return (
    <aside className="musicQueue editQueue">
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
      <section className="musicActions">
        <button
          className="secondary"
          onClick={() => m.addToList(m.queue.map((e) => e.item))}
        >
          {tr("Save to playlist")}
        </button>
        <button
          className="secondary"
          disabled={m.index === m.queue.length - 1}
          onClick={m.clearUpcoming}
        >
          {tr("Clear next")}
        </button>
        {m.undo && (
          <button className="icon" title={tr("Undo")} onClick={m.restore}>
            <Undo2 />
          </button>
        )}
        <button
          className="icon"
          title={tr("Music settings")}
          onClick={() => m.show("settings")}
        >
          <Settings2 />
        </button>
      </section>
      <label>
        <input
          type="checkbox"
          checked={m.auto}
          onChange={(e) => m.setAuto(e.target.checked)}
        />
        {tr("Continue with similar songs")}
      </label>
      <input
        type="search"
        placeholder={tr("Filter this view")}
        value={filter}
        onChange={(e) => type(e.target.value)}
      />
      {m.queue.map(
        ({ item, order }, n) =>
          matches(item, filter) && (
            <div
              key={order}
              draggable
              onDragStart={() => (drag.current = n)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                m.move(drag.current, n);
                drag.current = -1;
              }}
              className={n === m.index ? "on" : ""}
            >
              <button onClick={() => m.select(n)}>
                <Sleeve i={item} s={s} size={92} />
              </button>
              <span className="songText">
                <button className="trackTitle" onClick={() => m.select(n)}>
                  <b>{item.Name}</b>
                </button>
                <Artists item={item} s={s} open={openAlbum} warn={warn} />
              </span>
              {n === m.index ? (
                <Music2 />
              ) : (
                <>
                  {[-1, 1].map((k) => (
                    <button
                      key={k}
                      className="icon"
                      title={tr(k < 0 ? "Move up" : "Move down")}
                      disabled={!m.queue[n + k]}
                      onClick={() => m.move(n, n + k)}
                    >
                      {k < 0 ? <ArrowUp /> : <ArrowDown />}
                    </button>
                  ))}
                  <button
                    className="icon"
                    title={tr("Remove from queue")}
                    onClick={() => m.remove(n)}
                  >
                    <X />
                  </button>
                </>
              )}
            </div>
          ),
      )}
    </aside>
  );
}
export function MusicSettings({ s, m }: Pick<MusicProps, "s" | "m">) {
  const [, update] = useState(0);
  function set(key: string, value: unknown) {
    save(s, key, value);
    update((v) => v + 1);
    window.dispatchEvent(new Event("musicEQ"));
  }
  const eq = read(s, "eq", presets.Flat);
  const fade = read<number>(s, "fade", 0);
  const toggle = (key: string, label: string, def = false) => (
    <label className="prefRow">
      {tr(label)}
      <input
        type="checkbox"
        role="switch"
        checked={read(s, key, def)}
        onChange={(e) => set(key, e.target.checked)}
      />
    </label>
  );
  return (
    <dialog
      className="playlistDialog musicPreferences"
      aria-labelledby="musicPrefsTitle"
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={() => m.show(null)}
    >
      <h2 id="musicPrefsTitle">
        {tr("Music settings")}
        <button
          className="icon"
          title={tr("Close")}
          onClick={() => m.show(null)}
        >
          <X />
        </button>
      </h2>
      <div className="preferenceColumns">
        <div>
          <section>
            <h3>
              <AudioLines />
              {tr("Playback")}
            </h3>
            <label className="prefRow">
              {tr("Streaming quality")}
              <select
                value={read(s, "rate", 0)}
                onChange={(e) => set("rate", +e.target.value)}
              >
                {[0, 320, 256, 128].map((n) => (
                  <option key={n} value={n}>
                    {n ? n + " kbps" : tr("Original")}
                  </option>
                ))}
              </select>
            </label>
            {m.current && (
              <label className="prefRow">
                {tr("Sleep timer")}
                <select
                  value={m.sleep > 0 ? 1 : m.sleep}
                  onChange={(e) => {
                    const n = +e.target.value;
                    m.setSleep(n > 0 ? Date.now() + 60000 * n : n);
                  }}
                >
                  <option value={0}>{tr("Off")}</option>
                  {m.sleep > 0 && (
                    <option value={1} disabled>
                      {new Date(m.sleep).toLocaleTimeString()}
                    </option>
                  )}
                  <option value={-1}>{tr("End of track")}</option>
                  <option value={-2}>{tr("End of album")}</option>
                  {[15, 30, 45, 60, 90].map((n) => (
                    <option key={n} value={n}>
                      {n} min
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!android && (
              <label className="prefRow">
                {tr("Crossfade")}
                <span className="fadeSlider">
                  <input
                    type="range"
                    min="0"
                    max="10"
                    value={fade}
                    aria-valuetext={fade + " s"}
                    onChange={(e) => set("fade", +e.target.value)}
                  />
                  <output>{fade} s</output>
                </span>
              </label>
            )}
          </section>
          <section>
            <h3>
              <Download />
              {tr("Downloads")}
            </h3>
            {toggle("wifi", "Pause auto-downloads on mobile data", true)}
            {toggle(
              "cleanupSongs",
              "Remove auto-downloads when songs leave the list",
            )}
          </section>
        </div>
        {!android && (
          <section className="eqPanel">
            <label className="prefRow">
              <span>
                <SlidersHorizontal />
                {tr("Equalizer")}
              </span>
              <select
                value={
                  Object.keys(presets).find(
                    (p) => String(presets[p]) === String(eq),
                  ) || ""
                }
                onChange={(e) => set("eq", presets[e.target.value])}
              >
                <option disabled value="">
                  {tr("Custom")}
                </option>
                {Object.keys(presets).map((p) => (
                  <option key={p} value={p}>
                    {tr(p)}
                  </option>
                ))}
              </select>
            </label>
            <section className="musicBands">
              {bands.map((hz, k) => (
                <label key={hz}>
                  <output>
                    {eq[k] > 0 ? "+" : ""}
                    {eq[k]}
                  </output>
                  <input
                    aria-label={hz + " Hz"}
                    aria-valuetext={eq[k] + " dB"}
                    type="range"
                    min="-10"
                    max="10"
                    value={eq[k]}
                    onChange={(e) =>
                      set(
                        "eq",
                        eq.map((v, n) => (n === k ? +e.target.value : v)),
                      )
                    }
                  />
                  {hz < 1000 ? hz : hz / 1000 + "k"}
                </label>
              ))}
            </section>

            <div className="eqLegend">
              <span>{tr("Frequency")} (Hz)</span>
              <span>{tr("Gain")} (dB)</span>
            </div>
            {toggle("normalize", "Use track ReplayGain when available")}
          </section>
        )}
      </div>
    </dialog>
  );
}
