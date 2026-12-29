import { useCallback, useEffect, useRef, useState } from "react";
import { api, clock, ticks, Session } from "./client";
import { Avatar } from "./Avatar";
import { tr } from "./i18n";
import { LoaderCircle, Plus, X, Play, Pause } from "lucide-react";

type Props = { s: Session; revision: number; warn: (error: unknown) => void };
type Live = {
  Id: string;
  SupportsRemoteControl?: boolean;
  UserName?: string;
  UserId?: string;
  UserPrimaryImageTag?: string;
  Client: string;
  DeviceName: string;
  PlayState?: { IsPaused: boolean; PositionTicks: number; PlayMethod?: string };
  NowPlayingItem?: {
    Id?: string;
    Name: string;
    SeriesName?: string;
    Artists?: string[];
    RunTimeTicks?: number;
    ParentIndexNumber?: number;
    IndexNumber?: number;
  };
};
type Account = {
  Id: string;
  Name: string;
  LastActivityDate?: string;
  PrimaryImageTag?: string;
  Policy: Record<string, unknown> & {
    IsAdministrator: boolean;
    IsDisabled: boolean;
    EnableAllFolders: boolean;
    EnabledFolders?: string[];
  };
};
function useList<T>(s: Session, path: string, revision: number, period = 0) {
  const [rows, set] = useState<T[]>(),
    [error, fail] = useState(""),
    [retry, refresh] = useState(0);
  useEffect(() => {
    let alive = true,
      timer = 0;
    async function load() {
      try {
        const result = await api<T[]>(
          s,
          path,
          period ? { activeWithinSeconds: 300 } : {},
        );
        if (alive) {
          set(result);
          fail("");
        }
      } catch (e) {
        if (alive) fail(String(e));
      } finally {
        if (alive && period) timer = window.setTimeout(load, period);
      }
    }
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [s, path, revision, period, retry]);
  return {
    rows,
    refresh: useCallback(() => refresh((n) => n + 1), []),
    status: error ? (
      <p role="alert">
        {tr(error)}{" "}
        <button className="secondary" onClick={() => refresh((n) => n + 1)}>
          {tr("Retry")}
        </button>
      </p>
    ) : !rows ? (
      <LoaderCircle className="spin" />
    ) : null,
  };
}
function RemoteButton({
  s,
  id,
  paused,
  refresh,
  warn,
}: {
  s: Session;
  id: string;
  paused: boolean;
  refresh: () => void;
  warn: Props["warn"];
}) {
  const [pending, setPending] = useState<boolean | null>(null);
  const [sent, setSent] = useState(false);
  const busy = pending !== null;
  useEffect(() => {
    if (pending === null || !sent) return;
    if (paused === pending) {
      setPending(null);
      setSent(false);
      return;
    }
    const polls = [350, 1600, 4000].map((ms) => window.setTimeout(refresh, ms));
    const timer = window.setTimeout(() => {
      setPending(null);
      setSent(false);
      warn(tr("No response from the player."));
    }, 6500);
    return () => {
      polls.forEach(clearTimeout);
      clearTimeout(timer);
    };
  }, [pending, paused, sent, refresh, warn]);
  async function send() {
    if (busy) return;
    setPending(!paused);
    try {
      await api(
        s,
        "/Sessions/" +
          encodeURIComponent(id) +
          "/Playing/" +
          (paused ? "Unpause" : "Pause"),
        { controllingUserId: s.user },
        "POST",
      );
      setSent(true);
    } catch (e) {
      setPending(null);
      warn(e);
    }
  }
  return (
    <button
      className="remotePlay primary"
      disabled={busy}
      aria-busy={busy}
      title={tr(paused ? "Play" : "Pause")}
      onClick={send}
    >
      {busy ? (
        <LoaderCircle className="spin" />
      ) : paused ? (
        <Play fill="currentColor" />
      ) : (
        <Pause fill="currentColor" />
      )}
    </button>
  );
}
export function Activity({ s, revision, warn }: Props) {
  const { rows, status, refresh } = useList<Live>(
    s,
    "/Sessions",
    revision,
    8000,
  );
  if (status || !rows) return status;
  const playing = rows.filter((v) => v.NowPlayingItem);
  return (
    <>
      <h2>
        {tr("Now playing")} · {playing.length}
      </h2>
      {!playing.length && <p>{tr("No one is playing anything.")}</p>}
      {playing.map((v) => {
        const i = v.NowPlayingItem!,
          p = v.PlayState,
          pos = (p?.PositionTicks || 0) / ticks,
          duration = (i.RunTimeTicks || 0) / ticks;
        return (
          <article className="liveCard" key={v.Id}>
            <div>
              <div className="liveHead">
                <small>
                  <Avatar
                    s={s}
                    name={v.UserName}
                    id={v.UserId}
                    tag={v.UserPrimaryImageTag}
                  />
                  {v.UserName} · {tr(p?.IsPaused ? "Paused" : "Playing")}
                </small>
                {v.SupportsRemoteControl &&
                  typeof p?.IsPaused === "boolean" && (
                    <RemoteButton
                      key={i.Id ?? i.Name}
                      s={s}
                      id={v.Id}
                      paused={p.IsPaused}
                      refresh={refresh}
                      warn={warn}
                    />
                  )}
              </div>
              <b>
                {[
                  i.SeriesName,
                  i.IndexNumber != null
                    ? "S" + (i.ParentIndexNumber ?? 0) + " E" + i.IndexNumber
                    : null,
                  i.Artists?.join(", "),
                  i.Name,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </b>
              <p>
                {[v.Client, v.DeviceName, tr(p?.PlayMethod || "")]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {duration > 0 && (
                <progress
                  value={pos}
                  max={duration}
                  aria-label={tr("Progress")}
                />
              )}
              <span>
                {clock(pos)}
                {duration > 0 && " / " + clock(duration)}
              </span>
            </div>
          </article>
        );
      })}
      <h2>
        {tr("Active sessions")} · {rows.length}
      </h2>
      {!rows.length && <p>{tr("No active sessions.")}</p>}
      {rows.map((v) => (
        <article key={v.Id}>
          <div>
            <b className="userName">
              <Avatar
                s={s}
                name={v.UserName}
                id={v.UserId}
                tag={v.UserPrimaryImageTag}
              />
              {v.UserName || tr("Unknown")}
            </b>
            <p>
              {v.DeviceName} · {v.Client}
            </p>
          </div>
          <span>
            {tr(
              !v.NowPlayingItem
                ? "Idle"
                : v.PlayState?.IsPaused
                  ? "Paused"
                  : "Playing",
            )}
          </span>
        </article>
      ))}
    </>
  );
}
const rights = {
  EnableMediaPlayback: "Allow playback",
  EnableContentDownloading: "Allow downloads",
  EnableRemoteAccess: "Allow remote access",
  EnableVideoPlaybackTranscoding: "Allow video transcoding",
  EnableAudioPlaybackTranscoding: "Allow audio transcoding",
  IsDisabled: "Disable account",
};
function Edit({
  s,
  user,
  close,
  done,
}: {
  s: Session;
  user?: Account;
  close: () => void;
  done: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [changed, set] = useState<Record<string, boolean | string[]>>({}),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [folders, libraries] = useState<{ ItemId: string; Name: string }[]>([]);
  useEffect(() => {
    if (user)
      void api<{ ItemId: string; Name: string }[]>(s, "/Library/VirtualFolders")
        .then((list) => libraries(list.filter((x) => x.ItemId)))
        .catch((e) => fail(String(e)));
  }, [s, user]);
  const enabled = (changed.EnabledFolders ??
    user?.Policy.EnabledFolders ??
    []) as string[];
  const all = changed.EnableAllFolders ?? user?.Policy.EnableAllFolders;
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    wait(true);
    try {
      if (user) {
        const path = "/Users/" + user.Id;
        const fresh = await api<Account>(s, path);
        if (
          !fresh.Policy ||
          fresh.Policy.IsAdministrator ||
          Object.keys(changed).some(
            (k) =>
              JSON.stringify(fresh.Policy[k]) !==
              JSON.stringify(user.Policy[k]),
          )
        )
          throw "User permissions changed. Reopen this account.";
        await api(s, path + "/Policy", {}, "POST", {
          ...fresh.Policy,
          ...changed,
        });
      } else
        await api(s, "/Users/New", {}, "POST", {
          Name: String(data.get("name")).trim(),
          Password: data.get("password"),
        });
      done();
    } catch (e) {
      fail(String(e));
      wait(false);
    }
  }
  return (
    <dialog
      className="adminDialog userEditor"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={save}>
        <h2>
          {user ? (
            <span className="userName">
              <Avatar
                s={s}
                name={user.Name}
                id={user.Id}
                tag={user.PrimaryImageTag}
              />
              {user.Name}
            </span>
          ) : (
            tr("New user")
          )}
          <button
            className="icon"
            type="button"
            disabled={busy}
            onClick={close}
            title={tr("Close")}
          >
            <X />
          </button>
        </h2>
        {user ? (
          Object.entries(rights).map(
            ([k, label]) =>
              typeof user.Policy[k] === "boolean" && (
                <label className="permission" key={k}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={!!(changed[k] ?? user.Policy[k])}
                    onChange={(e) => set({ ...changed, [k]: e.target.checked })}
                  />
                  {tr(label)}
                </label>
              ),
          )
        ) : (
          <>
            <label>
              {tr("Username")}
              <input name="name" required pattern=".*\S.*" autoComplete="off" />
            </label>
            <label>
              {tr("Password")}
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                required
              />
            </label>
          </>
        )}
        {user && folders.length > 0 && (
          <fieldset disabled={busy}>
            <legend>{tr("Library access")}</legend>
            <label className="permission">
              <input
                type="checkbox"
                checked={!!all}
                onChange={(e) =>
                  set({
                    ...changed,
                    EnableAllFolders: e.target.checked,
                    EnabledFolders: enabled,
                  })
                }
              />
              {tr("All libraries")}
            </label>
            {!all &&
              folders.map((f) => {
                const same = (id: string) =>
                  id.replaceAll("-", "").toLowerCase() ===
                  f.ItemId.replaceAll("-", "").toLowerCase();
                return (
                  <label className="permission" key={f.ItemId}>
                    <input
                      type="checkbox"
                      checked={enabled.some(same)}
                      onChange={(e) =>
                        set({
                          ...changed,
                          EnabledFolders: e.target.checked
                            ? [...enabled, f.ItemId]
                            : enabled.filter((id) => !same(id)),
                        })
                      }
                    />
                    {f.Name}
                  </label>
                );
              })}
          </fieldset>
        )}
        {error && <p role="alert">{tr(error)}</p>}
        <div>
          <button
            type="button"
            disabled={busy}
            className="secondary"
            onClick={close}
          >
            {tr("Cancel")}
          </button>
          <button
            className="primary"
            disabled={busy || (!!user && !Object.keys(changed).length)}
          >
            {tr(user ? "Save changes" : "Create")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function Users({ s, revision, warn }: Props) {
  const { rows, status, refresh } = useList<Account>(s, "/Users", revision);
  const [editor, edit] = useState<Account | null>();
  if (status || !rows) return status;
  return (
    <>
      <h2>
        {tr("Users")} · {rows.length}
        <button className="secondary" onClick={() => edit(null)}>
          <Plus />
          {tr("Add user")}
        </button>
      </h2>
      {rows.map((u) => {
        const me =
          u.Id.replaceAll("-", "").toLowerCase() ===
          s.user.replaceAll("-", "").toLowerCase();
        const p = u.Policy;
        return (
          <article key={u.Id}>
            <div>
              <b className="userName">
                <Avatar s={s} name={u.Name} id={u.Id} tag={u.PrimaryImageTag} />
                {u.Name}
                {me && " · " + tr("You")}
              </b>
              <p>
                {p && tr(p.IsAdministrator ? "Administrator" : "User")}
                {p?.IsDisabled && " · " + tr("Disabled")}
              </p>
              <p>
                {u.LastActivityDate
                  ? tr("Last active") +
                    " · " +
                    new Date(u.LastActivityDate).toLocaleString(
                      document.documentElement.lang,
                    )
                  : tr("Never signed in")}
              </p>
              {p && (
                <p>
                  {tr("Library access")} ·{" "}
                  {tr(
                    p.EnableAllFolders
                      ? "All libraries"
                      : p.EnabledFolders?.length
                        ? "Selected libraries"
                        : "No libraries",
                  )}
                </p>
              )}
            </div>
            {!me && p && !p.IsAdministrator && (
              <button className="secondary" onClick={() => edit(u)}>
                {tr("Manage")}
              </button>
            )}
          </article>
        );
      })}
      {editor !== undefined && (
        <Edit
          s={s}
          user={editor ?? undefined}
          close={() => edit(undefined)}
          done={() => {
            warn(tr(editor ? "User updated" : "User created"));
            edit(undefined);
            refresh();
          }}
        />
      )}
    </>
  );
}
