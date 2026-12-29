import { tr, useLanguage } from "./i18n";
import { android } from "./android";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { RefreshCw, X } from "lucide-react";
import { version } from "../package.json";
import "./updates.css";
function useUpdates() {
  const [blocked, block] = useState(false);
  const [automatic, setAutomatic] = useState(
    localStorage.getItem("checkUpdates") !== "off",
  );
  const [latest, setLatest] = useState("");
  const [status, setStatus] = useState("");
  const [visible, show] = useState(false);
  const busy = useRef(false);
  const [progress, setProgress] = useState<number | null>(null);

  const updating = progress !== null;

  async function check(manual: boolean) {
    if (busy.current) return;
    busy.current = true;
    setStatus("Checking…");
    try {
      const result = await invoke<string | null>("check_update");

      setLatest(result || "");
      setStatus(result ? "" : "Lumora is up to date.");
      show(
        !!result && (manual || localStorage.getItem("checkUpdates") !== "off"),
      );
    } catch (e) {
      setLatest("");
      show(false);
      setStatus(
        e === "Unavailable"
          ? "No public release available."
          : "Could not check for updates.",
      );
    } finally {
      busy.current = false;
    }
  }

  useEffect(() => {
    if (isTauri() && localStorage.getItem("checkUpdates") !== "off")
      void check(false);
  }, []);

  function toggle(enabled: boolean) {
    localStorage.setItem("checkUpdates", enabled ? "on" : "off");
    setAutomatic(enabled);
  }
  async function download() {
    if (busy.current || blocked || !latest) return;
    busy.current = true;
    setProgress(0);
    setStatus("Downloading update…");
    let installing = false;
    try {
      const channel = new Channel<number>();
      channel.onmessage = (n) => {
        if (!installing) setProgress(n);
      };
      await invoke("download_update", { version: latest, progress: channel });
      installing = true;

      setProgress(100);
      setStatus(android ? "Opening Android installer…" : "Restarting Lumora…");
      await invoke("install_update", { version: latest });
      show(false);
      setStatus("");
    } catch (e) {
      if (e === "Verification failed") {
        setStatus("Update verification failed. Nothing was installed.");
      } else if (e === "Busy")
        setStatus("Finish your downloads before updating.");
      else if (e === "Restart failed")
        setStatus("Update installed. Please reopen Lumora.");
      else if (e === "Cannot replace" || e === "Update storage unavailable")
        setStatus("Check free space and folder permissions, then try again.");
      else
        setStatus(
          installing
            ? "Could not start the installer."
            : "Download failed. Please try again.",
        );
    } finally {
      installing = true;
      setProgress(null);
      busy.current = false;
    }
  }
  return {
    blocked,
    block,
    automatic,
    toggle,
    check,
    status,
    latest,
    visible,
    show,
    download,
    updating,
    progress,
  };
}

const Updates = createContext<ReturnType<typeof useUpdates> | null>(null);

export function useUpdateBlock(blocked: boolean) {
  const { block } = useContext(Updates)!;
  useEffect(() => {
    block(blocked);
    return () => block(false);
  }, [blocked, block]);
}
export function UpdateProvider({ children }: { children: ReactNode }) {
  useLanguage();
  const u = useUpdates();
  return (
    <Updates.Provider value={u}>
      <div className="updateHost" inert={u.updating}>
        {children}
      </div>
      {u.visible && (!u.blocked || u.updating) && (
        <aside className="updatePrompt" role="status">
          {!u.updating && (
            <button
              className="dismiss icon"
              aria-label={tr("Dismiss update")}
              onClick={() => u.show(false)}
            >
              <X />
            </button>
          )}
          <strong>Lumora v{u.latest}</strong>
          <p>
            {tr(u.status) ||
              (android
                ? tr("Download the update and confirm installation in Android.")
                : tr(
                    "A new version is available. Lumora will update and restart.",
                  ))}
          </p>
          {u.progress !== null ? (
            <div>
              <progress max={100} value={u.progress} />
              {u.progress}%
            </div>
          ) : (
            <div>
              <button className="primary" onClick={u.download}>
                {android ? tr("Download update") : tr("Update and restart")}
              </button>
              <button className="secondary" onClick={() => u.show(false)}>
                {tr("Later")}
              </button>
            </div>
          )}
        </aside>
      )}
    </Updates.Provider>
  );
}
export function UpdateSettings() {
  const u = useContext(Updates)!;
  if (!isTauri()) return null;
  return (
    <section className="updates">
      <div>
        <h2>
          <RefreshCw /> Updates <small>v{version}</small>
        </h2>
        <label className="check">
          <input
            type="checkbox"
            checked={u.automatic}
            onChange={(e) => u.toggle(e.target.checked)}
          />
          {tr("Check GitHub at startup")}
        </label>
      </div>
      <div>
        <button
          className="secondary"
          disabled={u.updating || u.status === "Checking…"}
          onClick={() => u.check(true)}
        >
          {tr("Check now")}
        </button>
        {u.latest && (
          <button
            className="secondary"
            disabled={u.blocked}
            onClick={() => u.show(true)}
          >
            v{u.latest} · Update
          </button>
        )}
      </div>
      <p role="status">
        {u.blocked && u.latest
          ? tr("Finish your downloads before updating.")
          : tr(u.status)}
      </p>
    </section>
  );
}
