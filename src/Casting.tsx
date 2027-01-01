import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import {
  Cast,
  MonitorPlay,
  Pause,
  Play,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import { api, clock, fullName, Item, seconds, Session, ticks } from "./client";
import { tv } from "./android";
import { tr } from "./i18n";
import "./casting.css";

type Target = {
  id: string;
  name: string;
  kind: "jellyfin" | "google";
  client?: string;
  types?: string[];
  current?: string;
  session?: string;
  source?: string;
  paused?: boolean;
  time?: number;
  ended?: boolean;
  finished?: boolean;
  failed?: boolean;
};
type Transfer = {
  item: Item;
  position: () => number;
  release: () => void | Promise<void>;
};
type Remote = {
  target: Target;
  item: Item;
  time: number;
  paused: boolean;
  started: number;
  session?: string;
  source?: string;
};
const failure = "The TV stopped responding.";
const unavailable = "This device can't play that media type.";
function supports(target: Target, item: Item) {
  return (
    !target.types?.length ||
    target.types.includes(item.Type === "Audio" ? "Audio" : "Video")
  );
}
export function useCasting(s: Session, warn: (error: unknown) => void) {
  const [open, show] = useState(false),
    [scan, rescan] = useState(0),
    [list, devices] = useState<Target[]>([]),
    [loading, load] = useState(false);
  const [selected, select] = useState<Target>(),
    [remote, setRemote] = useState<Remote>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const modal = useRef<HTMLDialogElement>(null),
    transfer = useRef<Transfer | undefined>(undefined),
    pending = useRef(false);
  const reporting = useRef(Promise.resolve());
  const live = useRef<Remote | undefined>(undefined);
  const listSessions = () =>
    invoke<Target[]>("cast_jellyfin", { device: s.device, action: "List" });
  function present(media?: Transfer) {
    transfer.current = media;
    fail("");
    show(true);
    rescan((n) => n + 1);
  }
  function close() {
    show(false);
    transfer.current = undefined;
  }
  useEffect(() => {
    if (!open) return;
    const node = modal.current!;
    node.showModal();
    return () => node.close();
  }, [open]);
  useEffect(() => {
    if (!open || selected) return;
    let active = true;
    load(true);
    devices([]);
    fail("");
    const add = (rows: Target[]) => {
      if (active && Array.isArray(rows)) devices((old) => old.concat(rows));
    };
    void Promise.allSettled([
      listSessions().then(add),
      invoke<Target[]>("cast_scan", { device: s.device }).then(add),
    ]).then((results) => {
      if (active) {
        load(false);
        if (
          results[1].status === "rejected" &&
          String(results[1].reason).startsWith("Allow local")
        )
          fail(String(results[1].reason));
        else if (results.every((r) => r.status === "rejected"))
          fail("Couldn't search for devices.");
      }
    });
    return () => {
      active = false;
    };
  }, [open, selected, scan]);
  function request(target: Target, action: string, item: Item, time = 0) {
    return invoke<Target | null>("cast_" + target.kind, {
      action,
      device: s.device,
      target: target.id,
      item: item.Id,
      time,
    });
  }
  function report(r: Remote, action: string) {
    if (r.target.kind !== "google") return;
    const body = {
      ItemId: r.item.Id,
      MediaSourceId: r.source,
      PlaySessionId: r.session,
      CanSeek: true,
      IsPaused: r.paused,
      PositionTicks: Math.round(r.time * ticks),
      PlayMethod: "Transcode",
      PlaybackRate: 1,
    };
    reporting.current = reporting.current
      .then(async () => {
        await api(s, "/Sessions/Playing" + action, {}, "POST", body);
      })
      .catch(() => {});
    if (action === "/Stopped" && r.session && r.item.Type !== "Audio")
      void api(
        s,
        "/Videos/ActiveEncodings",
        { deviceId: s.device, playSessionId: r.session },
        "DELETE",
      ).catch(() => {});
  }
  function clear() {
    if (live.current) report(live.current, "/Stopped");
    live.current = undefined;
    select(undefined);
    setRemote(undefined);
  }
  async function start(
    target: Target,
    item: Item,
    time: number,
    release: () => void | Promise<void>,
  ) {
    if (pending.current) return;
    if (!supports(target, item)) throw unavailable;
    pending.current = true;
    wait(true);
    fail("");
    try {
      const receipt = await request(target, "Play", item, time);
      const r = {
        target,
        item,
        time,
        paused: false,
        started: Date.now(),
        session: receipt?.session,
        source: receipt?.source,
      };
      if (live.current) report(live.current, "/Stopped");
      await release();
      select(target);
      live.current = r;
      setRemote(r);
      report(r, "");
      show(true);
      transfer.current = undefined;
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  async function choose(target: Target) {
    const media = transfer.current;
    if (!media) {
      select(target);
      close();
      warn(tr("Casting to") + " " + target.name);
      return;
    }
    try {
      await start(target, media.item, media.position(), media.release);
    } catch (e) {
      fail(String(e));
    }
  }
  async function control(action: string, time = 0) {
    const r = live.current;
    if (!r || pending.current) return;
    pending.current = true;
    wait(true);
    fail("");
    try {
      await request(r.target, action, r.item, time);
      if (action === "Stop") {
        clear();
        close();
        return;
      }
      if (live.current !== r) return;
      if (action === "Seek") r.time = time;
      else r.paused = action === "Pause";
      setRemote({ ...r });
      report(r, "/Progress");
    } catch (e) {
      fail(String(e));
      if (action === "Stop") clear();
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    if (!remote) return;
    const r = live.current!;
    let checking = false,
      misses = 0,
      lastReport = Date.now();
    const timer = setInterval(async () => {
      if (checking || pending.current || live.current !== r) return;
      checking = true;
      try {
        const row =
          r.target.kind === "google"
            ? await request(r.target, "Status", r.item)
            : (await listSessions()).find((d) => d.id === r.target.id);
        if (live.current !== r || pending.current) return;
        if (row?.ended) {
          if (row.finished) r.time = seconds(r.item);
          clear();
          close();
          if (row.failed) warn(tr("The TV could not play this item."));
          return;
        }
        if (
          !row ||
          (r.target.kind === "jellyfin" && row.current !== r.item.Id)
        ) {
          if (Date.now() - r.started < 15000) return;
          if (row && !row.current && r.time > 0) {
            clear();
            close();
            return;
          }
          throw failure;
        }
        misses = 0;
        r.paused = !!row.paused;
        r.time = row.time ?? r.time;
        setRemote({ ...r });
        if (Date.now() - lastReport > 10000) {
          report(r, "/Progress");
          lastReport = Date.now();
        }
      } catch {
        if (++misses >= 3 && live.current === r) {
          clear();
          close();
          warn(tr(failure));
        }
      } finally {
        checking = false;
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [remote?.started]);
  const button = (media?: Transfer) => (
    <button
      type="button"
      className={"icon castTrigger" + (selected ? " on" : "")}
      aria-label={tr("Cast")}
      title={selected ? tr("Casting to") + " " + selected.name : tr("Cast")}
      onClick={() => present(media)}
    >
      <Cast />
    </button>
  );
  const dialog = open && (
    <dialog
      className="castDialog"
      aria-labelledby="cast-title"
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <section>
        <div className="castHead">
          <Cast />
          <h2 id="cast-title">
            {tr(selected ? "Casting to" : "Cast to a device")}
          </h2>
          {!selected && (
            <button
              className="icon"
              title={tr("Refresh")}
              disabled={loading}
              onClick={() => rescan((n) => n + 1)}
            >
              <RefreshCw className={loading ? "spin" : ""} />
            </button>
          )}
          <button
            className="icon"
            disabled={busy}
            title={tr("Close")}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {selected ? (
          <div className="castRemote">
            <h3>{selected.name}</h3>
            {remote ? (
              <>
                <p>
                  {fullName(remote.item)}
                  {remote.item.SeriesName ? " · " + remote.item.Name : ""}
                </p>
                {seconds(remote.item) > 0 && (
                  <label>
                    {clock(remote.time)}
                    <input
                      key={remote.started}
                      aria-label={tr("Seek")}
                      type="range"
                      min="0"
                      max={seconds(remote.item)}
                      value={remote.time}
                      disabled={busy}
                      onChange={(e) =>
                        setRemote({ ...remote, time: Number(e.target.value) })
                      }
                      onPointerUp={(e) =>
                        void control("Seek", Number(e.currentTarget.value))
                      }
                      onKeyUp={(e) => {
                        if (e.key.startsWith("Arrow"))
                          void control("Seek", Number(e.currentTarget.value));
                      }}
                    />
                    {clock(seconds(remote.item))}
                  </label>
                )}
                <div>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void control(remote.paused ? "Unpause" : "Pause")
                    }
                  >
                    {remote.paused ? <Play /> : <Pause />}
                    {tr(remote.paused ? "Play" : "Pause")}
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void control("Stop")}
                  >
                    <Square />
                    {tr("Stop casting")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>{tr("Choose a video or song to start casting.")}</p>
                <button
                  className="secondary"
                  onClick={() => {
                    clear();
                    close();
                  }}
                >
                  {tr("Disconnect")}
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {list.map((d) => (
              <button
                key={d.kind + d.id}
                className="castRow"
                disabled={
                  busy ||
                  !!(transfer.current && !supports(d, transfer.current.item))
                }
                onClick={() => void choose(d)}
              >
                <MonitorPlay />
                <span>
                  <strong>{d.name}</strong>
                  <small>
                    {d.kind === "google"
                      ? "Google Cast"
                      : d.client || "Jellyfin"}
                  </small>
                </span>
              </button>
            ))}
            {!list.length && !busy && (
              <p role="status">
                {tr(loading ? "Looking for devices…" : "No devices found")}
              </p>
            )}
            <p>
              {tr(
                "Open Jellyfin or Lumora TV on your TV, or connect to the same Wi-Fi as your Chromecast.",
              )}
            </p>
            {list.some((d) => d.kind === "google") && (
              <p>
                {tr(
                  "Google Cast streams through this device. Keep Lumora open and use a trusted network.",
                )}
              </p>
            )}
          </>
        )}
        {busy && <p role="status">{tr("Connecting…")}</p>}
        {error && <p role="alert">{tr(error)}</p>}
      </section>
    </dialog>
  );
  return { selected, button, dialog, open, close, busy, start };
}

type Packet = {
  MessageType: string;
  Data?: {
    ItemIds?: string[];
    StartIndex?: number;
    StartPositionTicks?: number;
    Command?: string;
    SeekPositionTicks?: number;
  };
};
export function useTVReceiver(
  s: Session,
  enabled: boolean,
  play: (i: Item, time: number) => void,
  command: (command: string, time: number) => void,
) {
  const latest = useRef({ play, command });
  latest.current = { play, command };
  useEffect(() => {
    if (!tv || !enabled || s.demo) return;
    let active = true,
      timer = 0,
      sequence = 0;
    function connect() {
      const channel = new Channel<Packet>();
      function retry() {
        if (active) {
          clearTimeout(timer);
          timer = window.setTimeout(connect, 6000);
        }
      }
      channel.onmessage = ({ MessageType, Data }) => {
        if (!active) return;
        if (MessageType === "Disconnected") {
          retry();
          return;
        }
        if (MessageType === "Playstate" && Data?.Command) {
          if (Data.Command === "Stop") sequence++;
          latest.current.command(
            Data.Command,
            (Data.SeekPositionTicks || 0) / ticks,
          );
        }
        if (MessageType !== "Play" || !Data?.ItemIds) return;
        const id = Data.ItemIds[Data.StartIndex || 0];
        if (!id || !/^[-a-f0-9]+$/i.test(id)) return;
        const n = ++sequence;
        void api<Item>(s, "/Items/" + id)
          .then((i) => {
            if (active && n === sequence)
              latest.current.play(i, (Data.StartPositionTicks || 0) / ticks);
          })
          .catch(() => {});
      };
      void invoke("sync_socket", {
        device: s.device,
        receiver: true,
        channel,
      }).catch(retry);
    }
    connect();
    return () => {
      active = false;
      clearTimeout(timer);
      void invoke("sync_close", { receiver: true }).catch(() => {});
    };
  }, [enabled, s.device]);
}
