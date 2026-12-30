import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Users, RefreshCw, LogOut } from "lucide-react";
import { Session, Item, api, list, ticks, position } from "./client";
import { tr } from "./i18n";
import type { VlcVideo } from "./VlcVideo";

type Group = {
  GroupId: string;
  GroupName: string;
  Participants: string[];
  State: string;
};
type Slot = { ItemId: string; PlaylistItemId: string };
type Queue = {
  Playlist: Slot[];
  PlayingItemIndex: number;
  LastUpdate: string;
  StartPositionTicks: number;
  Reason: string;
};
type Command = {
  GroupId: string;
  PlaylistItemId: string;
  Command: "Pause" | "Unpause" | "Seek" | "Stop";
  When: string;
  PositionTicks?: number;
  EmittedAt: string;
};
type Update = { GroupId: string; Type: string; Data: Queue | Group | string };
type Packet =
  | { MessageType: "SyncPlayCommand"; Data: Command }
  | { MessageType: "SyncPlayGroupUpdate"; Data: Update }
  | { MessageType: "Disconnected" };
type Player = VlcVideo | HTMLVideoElement;
const id = (s: string) => s?.replaceAll("-", "").toLowerCase();
export class Room {
  group?: Group;
  slot?: Slot;
  delayed = false;
  private reminder = 0;
  get waitingForGroup() {
    return this.group?.State === "Waiting";
  }
  private state(State: string, reset = false) {
    if (!this.group || (!reset && this.group.State === State)) return;
    clearTimeout(this.reminder);
    this.delayed = false;
    if (State === "Waiting") {
      this.reminder = window.setTimeout(() => {
        if (this.waitingForGroup && this.group) {
          this.delayed = true;
          this.display((this.group = { ...this.group }));
        }
      }, 5000);
    }
    this.display((this.group = { ...this.group, State }));
  }
  // Jellyfin also sends Pause to ready clients while another is loading.
  // A late join can trigger this without a StateUpdate for existing players.
  private async checkPause(command: Command) {
    const groups = await api<Group[]>(this.s, "/SyncPlay/List");
    if (this.pending !== command || !this.group) return;
    const current = groups.find((g) => id(g.GroupId) === id(command.GroupId));
    if (current && ["Waiting", "Paused"].includes(current.State))
      this.state(current.State);
  }
  retryQueue() {
    if (!this.queue || !this.player || !this.waitingForGroup) return;
    this.state("Waiting", true);
    this.send("SetNewQueue", {
      PlayingQueue: this.queue.Playlist.map((v) => v.ItemId),
      PlayingItemPosition: this.queue.PlayingItemIndex,
      StartPositionTicks: Math.round(this.player.currentTime * ticks),
    });
  }
  private channel?: Channel<Packet>;
  private queue?: Queue;
  private clock = 0;
  private pulse = 0;
  private timer = 0;
  private player?: Player;
  private pending?: Command;
  private buffering = false;
  private correcting = 0;
  private prepared = false;
  private latest = 0;
  private closed?: () => void;
  private generation = 0;
  private request = 0;
  private browsing = false;
  private waitChange = Promise.resolve();
  start = 0;
  constructor(
    private s: Session,
    private display: (g?: Group) => void,
    private open: (i: Item, slot: string) => void,
    private warn: (e: unknown) => void,
  ) {}
  private post = (name: string, body?: object) =>
    api<Group>(this.s, "/SyncPlay/" + name, {}, "POST", body);
  send(name: string, body?: object) {
    if (this.group) void this.post(name, body).catch(this.warn);
  }
  private async measure() {
    const t = Date.now();
    const r = await api<{
      RequestReceptionTime: string;
      ResponseTransmissionTime: string;
    }>(this.s, "/GetUtcTime");
    const end = Date.now();
    const diff =
      (Date.parse(r.RequestReceptionTime) +
        Date.parse(r.ResponseTransmissionTime) -
        t -
        end) /
      2;
    if (Number.isFinite(diff) && end - t < 3000) this.clock = diff;
    return end - t;
  }
  async enter(group?: Group, name?: string) {
    if (this.channel) return;
    const channel = (this.channel = new Channel<Packet>());
    channel.onmessage = (p) => {
      if (this.channel === channel) this.packet(p);
    };
    try {
      const [, ping] = await Promise.all([
        invoke("sync_socket", { device: this.s.device, channel }),
        this.measure().catch(() => 0),
      ]);
      if (this.channel !== channel) return;
      const result = group
        ? await this.post("Join", { GroupId: group.GroupId })
        : await this.post("New", { GroupName: name });
      if (this.channel !== channel) return;
      if (!this.group && (group || result)?.GroupId)
        this.display((this.group = group || result));
      this.send("Ping", { Ping: ping });
      this.pulse = window.setInterval(() => {
        void this.measure()
          .then((Ping) => {
            if (channel === this.channel) this.send("Ping", { Ping });
          })
          .catch(() => {});
      }, 20000);
    } catch (e) {
      this.leave(false);
      throw e;
    }
  }
  leave(notify = true) {
    if (!this.channel) return;
    if (notify && this.group) void this.post("Leave").catch(() => {});
    this.channel = undefined;
    this.browsing = false;
    clearInterval(this.pulse);
    this.stop();
    this.group = undefined;
    this.display(undefined);
    void invoke("sync_close").catch(() => {});
  }
  // Close only our player. Other group members can keep watching and
  // Jellyfin won't wait for this device until the next shared video.
  browse() {
    if (!this.slot || this.browsing) return;
    this.setBrowsing(true);
    this.stop();
  }
  private setBrowsing(value: boolean) {
    if (this.browsing === value) return this.waitChange;
    this.browsing = value;
    const channel = this.channel;
    this.waitChange = this.waitChange
      .then(async () => {
        if (channel && channel === this.channel)
          await this.post("SetIgnoreWait", { IgnoreWait: value });
      })
      .catch(this.warn);
    return this.waitChange;
  }
  private stop() {
    clearTimeout(this.reminder);
    this.request++;
    this.generation++;
    clearTimeout(this.timer);
    this.slot = undefined;
    this.queue = undefined;
    this.pending = undefined;
    this.latest = 0;
    this.player?.pause();
    this.closed?.();
    this.player = undefined;
    this.closed = undefined;
  }
  async play(i: Item, restart = false, items?: Item[]) {
    const request = ++this.request;
    let queue = items?.length ? items : [i];
    // Jellyfin Web expands a lone episode when autoplay is on, then maps
    // every expanded item to a server slot. Supply those slots up front.
    if (queue.length === 1 && i.Type === "Episode" && i.SeriesId) {
      try {
        const { items: episodes } = await list(
          this.s,
          "/Shows/" + i.SeriesId + "/Episodes",
          {
            isMissing: false,
            isVirtualUnaired: false,
            fields: "",
            enableUserData: false,
          },
        );
        if (request !== this.request) return;
        const index = episodes.findIndex((e) => id(e.Id) === id(i.Id));
        // Bound the IDs query made by web clients for very long series.
        if (index >= 0) queue = episodes.slice(index, index + 100);
      } catch (e) {
        if (request === this.request) this.warn(e);
        return;
      }
    }
    if (this.browsing) {
      await this.setBrowsing(false);
      if (request !== this.request) return;
    }
    this.send("SetNewQueue", {
      PlayingQueue: queue.map((v) => v.Id),
      PlayingItemPosition: Math.max(
        0,
        queue.indexOf(i) >= 0
          ? queue.indexOf(i)
          : queue.findIndex((x) => x.Id === i.Id),
      ),
      StartPositionTicks: restart ? 0 : Math.round(position(i) * ticks),
    });
  }
  next() {
    if (!this.slot || !this.queue) return;
    if (
      localStorage.auto !== "off" &&
      this.queue.PlayingItemIndex + 1 < this.queue.Playlist.length
    )
      this.send("NextItem", { PlaylistItemId: this.slot.PlaylistItemId });
    else this.send("Stop");
  }
  private packet(packet: Packet) {
    if (packet.MessageType === "Disconnected") {
      this.leave();
      this.warn(tr("Watch together disconnected."));
      return;
    }
    const event = packet.Data;
    if (
      this.group &&
      event.GroupId &&
      id(event.GroupId) !== id(this.group.GroupId)
    )
      return;
    if (packet.MessageType === "SyncPlayCommand") {
      const c = packet.Data;
      if (c.Command === "Stop") {
        this.state("Idle");
        this.stop();
        return;
      }
      if (id(c.PlaylistItemId) !== id(this.slot?.PlaylistItemId || "")) return;
      const stamp = Date.parse(c.EmittedAt) || 0;
      if (stamp && stamp < this.latest) return;
      this.latest = stamp;
      if (c.Command === "Unpause") this.state("Playing");
      else if (c.Command === "Pause" && !this.waitingForGroup)
        this.state("Paused");
      this.pending = c;
      if (c.Command === "Pause") void this.checkPause(c).catch(() => {});
      this.schedule();
      return;
    }
    const { Type, Data } = packet.Data;
    if (Type === "GroupJoined" || Type === "GroupUpdate") {
      this.display((this.group = Data as Group));
      return;
    }
    if (Type === "StateUpdate" && typeof Data === "object" && "State" in Data) {
      this.state(Data.State);
      return;
    }
    if (Type === "UserJoined" || Type === "UserLeft") {
      if (this.group && typeof Data === "string") {
        const users = this.group.Participants || [];
        // Jellyfin snapshots list distinct accounts. Join/leave events are
        // per session, including another browser on the same account.
        const index = users.lastIndexOf(Data);
        this.display(
          (this.group = {
            ...this.group,
            Participants:
              Type === "UserJoined"
                ? [...users, Data]
                : users.filter(
                    (n, i) =>
                      i !== index ||
                      (n === this.s.name && index === users.indexOf(n)),
                  ),
          }),
        );
      }
      return;
    }
    if (Type === "GroupLeft" || Type === "NotInGroup") {
      this.leave(false);
      return;
    }
    if (
      [
        "GroupDoesNotExist",
        "CreateGroupDenied",
        "JoinGroupDenied",
        "LibraryAccessDenied",
        "SyncPlayIsDisabled",
      ].includes(Type)
    ) {
      this.leave();
      this.warn(tr("Jellyfin denied access to this group or video."));
      return;
    }
    if (Type !== "PlayQueue") return;
    const q = Data as Queue;
    if (this.browsing && q.Reason !== "NewPlaylist") return;
    if (
      this.queue &&
      Date.parse(q.LastUpdate) <= Date.parse(this.queue.LastUpdate)
    )
      return;
    const slot = q.Playlist?.[q.PlayingItemIndex];
    if (!slot) {
      this.stop();
      return;
    }
    this.queue = q;
    if (this.slot?.PlaylistItemId === slot.PlaylistItemId) return;
    this.request++;
    const version = ++this.generation;
    this.state("Waiting", true);
    this.slot = slot;
    this.pending = undefined;
    this.latest = 0;
    this.start = (q.StartPositionTicks || 0) / ticks;
    clearTimeout(this.timer);
    this.player?.pause();
    this.player = undefined;
    void Promise.all([
      this.setBrowsing(false),
      api<Item>(this.s, "/Items/" + slot.ItemId),
    ])
      .then(([, i]) => {
        if (version !== this.generation) return;
        if (
          !i ||
          !["Movie", "Episode", "Video", "MusicVideo", "Trailer"].includes(
            i.Type,
          )
        )
          throw tr("This group is not playing a supported video.");
        this.open(i, slot.PlaylistItemId);
      })
      .catch((e) => {
        if (version === this.generation) {
          this.leave();
          this.warn(e);
        }
      });
  }
  bind(p: Player, close: () => void) {
    this.player = p;
    this.prepared = false;
    this.closed = close;
    this.buffering = false;
    this.correcting = 0;
    return () => {
      if (this.player === p) {
        this.player = undefined;
        this.closed = undefined;
        clearTimeout(this.timer);
      }
    };
  }
  ready(p: Player) {
    if (this.player !== p) return;
    this.buffering = false;
    this.prepared = true;
    this.signal("Ready");
    this.schedule();
  }
  private signal(kind: string) {
    if (this.slot && this.player)
      this.send(kind, {
        PlaylistItemId: this.slot.PlaylistItemId,
        When: new Date(Date.now() + this.clock).toISOString(),
        IsPlaying: !this.player.paused,
        PositionTicks: Math.round(this.player.currentTime * ticks),
      });
  }
  waiting(p: Player) {
    if (this.player !== p || this.buffering || !p.readyState || p.paused)
      return;
    this.buffering = true;
    this.signal("Buffering");
  }
  resume(p: Player) {
    if (this.player === p && (!this.prepared || this.buffering)) this.ready(p);
  }
  private schedule() {
    clearTimeout(this.timer);
    const p = this.player,
      c = this.pending;
    if (!this.prepared || !p?.readyState || !c) return;
    const at = Date.parse(c.When) - this.clock;
    this.timer = window.setTimeout(
      () => {
        if (p !== this.player || this.pending !== c) return;
        const play = c.Command === "Unpause";
        if (!play) p.pause();
        const target =
          c.PositionTicks == null
            ? p.currentTime
            : c.PositionTicks / ticks +
              (play ? Math.max(0, Date.now() - at) / 1000 : 0);
        if (Math.abs(p.currentTime - target) > 0.18) p.currentTime = target;
        if (play) void p.play().catch(this.warn);
        else if (c.Command === "Seek" || this.buffering) {
          this.buffering = false;
          this.signal("Ready");
        }
      },
      Math.max(0, at - Date.now()),
    );
  }
  check(p: Player) {
    const c = this.pending;
    if (
      this.player !== p ||
      p.paused ||
      p.seeking ||
      this.buffering ||
      c?.Command !== "Unpause" ||
      c.PositionTicks == null ||
      Date.now() < this.correcting
    )
      return;
    const elapsed = (Date.now() + this.clock - Date.parse(c.When)) / 1000;
    if (elapsed < 1) return;
    this.correcting = Date.now() + 3000;
    const target = c.PositionTicks / ticks + elapsed;
    if (Math.abs(target - p.currentTime) > 1 && target < p.duration)
      p.currentTime = target;
  }
}

export function participants(group: Group) {
  const names = group.Participants || [];
  return [...new Set(names)]
    .map((name) => {
      const count = names.filter((n) => n === name).length;
      return count > 1 ? name + " ×" + count : name;
    })
    .join(" · ");
}

export function Together({
  s,
  room,
  group,
  access,
}: {
  s: Session;
  room: Room;
  group?: Group;
  access: string;
}) {
  const [groups, set] = useState<Group[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [name, type] = useState("");
  async function run(task: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  function refresh() {
    return run(async () =>
      set((await api<Group[]>(s, "/SyncPlay/List")) || []),
    );
  }
  useEffect(() => {
    if (!group) void refresh();
  }, [group?.GroupId]);
  return (
    <div className="together">
      <h1>{tr("Watch together")}</h1>
      {group ? (
        <section>
          <h2>
            <Users />
            {group.GroupName}
          </h2>
          <p>{participants(group)}</p>
          <p>
            {tr(
              "Choose a video from your library to play it for everyone in this group.",
            )}
          </p>
          <button className="secondary" onClick={() => room.leave()}>
            <LogOut />
            {tr("Leave group")}
          </button>
        </section>
      ) : (
        <>
          {access === "CreateAndJoinGroups" && (
            <section>
              <h2>{tr("Create a group")}</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!busy && name.trim())
                    void run(() => room.enter(undefined, name.trim()));
                }}
              >
                <input
                  aria-label={tr("Group name")}
                  placeholder={tr("Group name")}
                  maxLength={60}
                  value={name}
                  onChange={(e) => type(e.target.value)}
                />
                <button className="primary" disabled={!name.trim() || busy}>
                  {tr("Create group")}
                </button>
              </form>
            </section>
          )}
          <section>
            <h2>
              {tr("Join a group")}
              <button
                className="icon"
                title={tr("Refresh")}
                disabled={busy}
                onClick={refresh}
              >
                <RefreshCw />
              </button>
            </h2>
            {!busy && !groups.length && !error && (
              <p>{tr("No groups are open on this server.")}</p>
            )}
            {groups.map((g) => (
              <button
                className="groupRow"
                key={g.GroupId}
                disabled={busy}
                onClick={() => run(() => room.enter(g))}
              >
                <Users />
                <span>
                  {g.GroupName}
                  <small>{g.Participants?.join(" · ")}</small>
                </span>
                <b>{tr("Join")}</b>
              </button>
            ))}
          </section>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
