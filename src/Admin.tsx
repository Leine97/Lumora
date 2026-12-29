import { Activity, Users } from "./ServerPeople";
import { tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { api, Session, Item } from "./client";
import {
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
  LoaderCircle,
} from "lucide-react";
import "./admin.css";
type Library = {
  Name: string;
  ItemId: string;
  Locations?: string[];
  CollectionType?: string;
  RefreshStatus?: string;
  RefreshProgress?: number;
};
type Task = {
  Id: string;
  Name: string;
  State: string;
  Description: string;
  CurrentProgressPercentage?: number;
  LastExecutionResult?: { Status: string; EndTimeUtc: string };
};
type Action = {
  label: string;
  name: string;
  path: string;
  params?: Record<string, string | boolean>;
  method?: "POST" | "DELETE";
  form?: "create" | "rename" | "path";
  info?: string;
};
type Common = { s: Session; warn: (e: unknown) => void; refresh: () => void };
const folders = "/Library/VirtualFolders";
function scan(id: string, name: string, metadata: boolean): Action {
  return {
    label: metadata ? "Refresh metadata" : "Scan library",
    name,
    path: "/Items/" + id + "/Refresh",
    params: metadata
      ? {
          metadataRefreshMode: "Default",
          imageRefreshMode: "Default",
          replaceAllMetadata: false,
          replaceAllImages: false,
        }
      : { metadataRefreshMode: "None", imageRefreshMode: "None" },
    info: metadata
      ? "Ask Jellyfin to refresh missing metadata and artwork. Existing metadata and images won’t be forcibly replaced."
      : "Check the server folders for new or changed files.",
  };
}
function Confirm({
  action: a,
  close,
  s,
  warn,
  refresh,
}: Common & { action: Action; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = new FormData(e.currentTarget);
    const name = String(fields.get("name") || "").trim(),
      path = String(fields.get("path") || "").trim();
    const params = { ...a.params };
    let body: unknown = null;
    if (a.form === "create") {
      params.name = name;
      params.collectionType = String(fields.get("type"));
      body = { LibraryOptions: { PathInfos: [{ Path: path }] } };
    } else if (a.form === "rename") {
      params.name = a.name;
      params.newName = name;
    } else if (a.form === "path")
      body = { Name: a.name, Path: path, PathInfo: { Path: path } };
    wait(true);
    try {
      await api(s, a.path, params, a.method || "POST", body);
      close();
      warn(a.form ? "Library updated" : tr("Request accepted · ") + a.name);
      refresh();
    } catch (e) {
      fail(String(e));
      wait(false);
    }
  }
  return (
    <dialog ref={ref} className="adminDialog" onCancel={close}>
      <form onSubmit={submit}>
        <h2>
          {tr(a.label)}
          <button
            type="button"
            className="icon"
            title={tr("Close")}
            onClick={close}
          >
            <X />
          </button>
        </h2>
        <b>{a.name}</b>
        <p>{a.info && tr(a.info)}</p>
        {(a.form === "create" || a.form === "rename") && (
          <label>
            {tr("Library name")}
            <input
              name="name"
              required
              pattern=".*\S.*"
              defaultValue={a.form === "rename" ? a.name : ""}
            />
          </label>
        )}
        {a.form === "create" && (
          <label>
            {tr("Content type")}
            <select name="type">
              <option value="movies">{tr("Movies")}</option>
              <option value="tvshows">{tr("TV shows")}</option>
              <option value="music">{tr("Music")}</option>
              <option value="homevideos">{tr("Home videos")}</option>
            </select>
          </label>
        )}
        {(a.form === "create" || a.form === "path") && (
          <label>
            {tr("Folder on the Jellyfin server")}
            <input
              name="path"
              required
              pattern=".*\S.*"
              placeholder="/media/library"
            />
          </label>
        )}
        {error && <p role="alert">{tr(error)}</p>}
        <div>
          <button className="secondary" type="button" onClick={close}>
            {tr("Cancel")}
          </button>
          <button className="primary" disabled={busy}>
            {busy ? <LoaderCircle className="spin" /> : a.label}
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function RefreshMedia({ i, ...props }: Common & { i: Item }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        className="round refreshMedia"
        title={tr("Refresh metadata")}
        onClick={() => show(true)}
      >
        <RefreshCw />
      </button>
      {open && (
        <Confirm
          {...props}
          action={scan(i.Id, i.Name, true)}
          close={() => show(false)}
        />
      )}
    </>
  );
}
export function Admin(props: Common & { revision: number }) {
  const [libs, set] = useState<Library[]>([]),
    [tasks, list] = useState<Task[]>([]),
    [error, fail] = useState(""),
    [action, ask] = useState<Action>(),
    [view, tab] = useState("Currently watching"),
    jobs = view === "Scheduled tasks",
    [busy, wait] = useState(true);
  useEffect(() => {
    if (view !== "Libraries" && !jobs) return;
    let alive = true,
      timer = 0;
    async function load() {
      try {
        if (jobs) {
          const r = await api<Task[]>(props.s, "/ScheduledTasks", {
            isHidden: false,
          });
          if (alive) list(r);
        } else {
          const r = await api<Library[]>(props.s, folders);
          if (alive) set(r);
        }
        if (alive) {
          fail("");
          timer = window.setTimeout(load, 8000);
        }
      } catch (e) {
        if (alive) fail(String(e));
      } finally {
        if (alive) wait(false);
      }
    }
    wait(true);
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [props.revision, jobs, view]);
  return (
    <div className="serverPage">
      <small>
        <ShieldCheck />
        Administrator · {props.s.name}
      </small>
      <h1>{tr("Server management")}</h1>
      <div className="musicTabs">
        {["Currently watching", "Users", "Libraries", "Scheduled tasks"].map(
          (v) => (
            <button key={v} aria-pressed={view === v} onClick={() => tab(v)}>
              {tr(v)}
            </button>
          ),
        )}
        {view === "Libraries" && (
          <>
            <span className="spacer" />
            <button
              onClick={() =>
                ask({
                  label: "Add library",
                  name: "New library",
                  path: folders,
                  form: "create",
                  params: { refreshLibrary: true },
                })
              }
            >
              <Plus />
              {tr("Add library")}
            </button>
            <button
              onClick={() =>
                ask({
                  label: "Scan all libraries",
                  name: props.s.server,
                  path: "/Library/Refresh",
                  info: "Start a server-wide media scan.",
                })
              }
            >
              <RefreshCw />
              {tr("Scan all")}
            </button>
          </>
        )}
      </div>
      {view === "Currently watching" ? (
        <Activity {...props} />
      ) : view === "Users" ? (
        <Users {...props} />
      ) : error ? (
        <p role="alert">{tr(error)}</p>
      ) : busy ? (
        <LoaderCircle className="spin" />
      ) : jobs ? (
        tasks.map((t) => {
          const running = t.State === "Running",
            label = running ? tr("Stop task") : tr("Run task");
          return (
            <article key={t.Id}>
              <div>
                <b>{t.Name}</b>
                <p>{t.Description}</p>
                <p>
                  {tr(t.State)}{" "}
                  {running && t.CurrentProgressPercentage != null
                    ? Math.round(t.CurrentProgressPercentage) + "%"
                    : t.LastExecutionResult &&
                      tr(" · Last run ") +
                        t.LastExecutionResult.Status +
                        " · " +
                        new Date(
                          t.LastExecutionResult.EndTimeUtc,
                        ).toLocaleString()}
                </p>
              </div>
              <button
                className="secondary"
                disabled={!running && t.State !== "Idle"}
                onClick={() =>
                  ask({
                    label,
                    name: t.Name,
                    info: t.Description,
                    path: "/ScheduledTasks/Running/" + t.Id,
                    method: running ? "DELETE" : "POST",
                  })
                }
              >
                {tr(label)}
              </button>
            </article>
          );
        })
      ) : (
        libs.map((l) => (
          <article key={l.ItemId || l.Name}>
            <div>
              <b>{l.Name}</b>
              <p>
                {l.CollectionType || tr("Mixed")}{" "}
                {l.RefreshStatus && " · " + l.RefreshStatus}{" "}
                {l.RefreshProgress != null &&
                  Math.round(l.RefreshProgress) + "%"}
              </p>
              {l.Locations?.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
            <div className="adminActions">
              <button
                className="icon"
                title={tr("Rename library")}
                onClick={() =>
                  ask({
                    label: "Rename library",
                    name: l.Name,
                    path: folders + "/Name",
                    form: "rename",
                  })
                }
              >
                <Pencil />
              </button>
              <button
                className="icon"
                title={tr("Add folder")}
                onClick={() =>
                  ask({
                    label: "Add folder",
                    name: l.Name,
                    path: folders + "/Paths",
                    form: "path",
                    params: { refreshLibrary: true },
                  })
                }
              >
                <FolderPlus />
              </button>
              <button
                className="secondary"
                disabled={!l.ItemId}
                onClick={() => ask(scan(l.ItemId, l.Name, false))}
              >
                {tr("Scan library")}
              </button>
              <button
                className="secondary"
                disabled={!l.ItemId}
                onClick={() => ask(scan(l.ItemId, l.Name, true))}
              >
                {tr("Refresh metadata")}
              </button>
            </div>
          </article>
        ))
      )}
      {action && (
        <Confirm {...props} action={action} close={() => ask(undefined)} />
      )}
    </div>
  );
}
