import { useEffect, useState, useRef } from "react";
import { api, Item, Session } from "./client";
import { german, tr } from "./i18n";
import { Download, Film, Ticket, Check } from "lucide-react";
import "./extras.css";

const base = "/JellyfinEnhanced/jellyseerr/";
export function useSeerr(s: Session, refresh: number) {
  const [active, set] = useState(s.demo ? "Demo" : "Checking…");
  useEffect(() => {
    let alive = true;
    if (!s.demo)
      void api<{ active: boolean; userFound: boolean }>(s, base + "user-status")
        .then((x) => {
          if (alive)
            set(
              x?.active === true && x.userFound === true
                ? "Connected"
                : x?.active === false
                  ? "Seerr disabled"
                  : x?.userFound === false
                    ? "Account not linked"
                    : "Unavailable",
            );
        })
        .catch(() => {
          if (alive) set("Unavailable");
        });
    return () => {
      alive = false;
    };
  }, [s.device, refresh]);
  return active;
}
export type Result = {
  id: number;
  mediaType: "movie" | "tv";
  title?: string;
  name?: string;
  posterPath?: string;
  releaseDate?: string;
  firstAirDate?: string;
  overview?: string;
  mediaInfo?: {
    status: number;
    seasons?: { seasonNumber: number; status: number }[];
  };
  seasons?: { seasonNumber: number; episodeCount: number; airDate?: string }[];
  externalIds?: { tvdbId?: number };
};
function status(n?: number) {
  return tr(
    (
      {
        2: "Pending",
        3: "Requested",
        4: "Partially available",
        5: "Available",
        6: "Deleted",
      } as Record<number, string>
    )[n || 0] || "Request",
  );
}
export function RequestRow({
  s,
  item,
  requested,
}: {
  s: Session;
  item: Result;
  requested?: string;
}) {
  const [open, setOpen] = useState(false),
    [busy, wait] = useState(false),
    [message, msg] = useState(""),
    [sent, done] = useState(false),
    [selected, pick] = useState<number[]>([]),
    [submitted, remember] = useState<number[]>([]),
    dialog = useRef<HTMLDialogElement>(null),
    [info, set] = useState<Result>();
  const tv = item.mediaType === "tv",
    title = item.name || item.title;
  const state = (info || item).mediaInfo?.status;
  const blocked = !tv && [2, 3, 5].includes(state || 0);
  const seasons = (info?.seasons || [])
    .filter((x) => x.seasonNumber > 0)
    .map((x) => {
      const code = submitted.includes(x.seasonNumber)
        ? 3
        : (info?.mediaInfo?.seasons?.find(
            (y) => y.seasonNumber === x.seasonNumber,
          )?.status ?? (state === 5 ? 5 : 1));
      const enabled = x.episodeCount > 0 && ![2, 3, 5].includes(code);
      return { ...x, code, enabled };
    });
  const available = seasons.filter((x) => x.enabled).map((x) => x.seasonNumber);
  useEffect(() => {
    if (!tv || !open) return;
    const d = dialog.current!;
    d.showModal();
    d.querySelector<HTMLButtonElement>(".seasonOption:enabled")?.focus({
      preventScroll: true,
    });
    return () => d.close();
  }, [tv, open]);
  async function review() {
    if (open) {
      setOpen(false);
      return;
    }
    wait(true);
    msg("");
    try {
      const data = await api<Result>(s, base + item.mediaType + "/" + item.id);
      if (!data?.id) throw Error();
      set(data);
      setOpen(true);
      pick([]);
    } catch {
      msg(tr("Could not load request details."));
    } finally {
      wait(false);
    }
  }
  async function request() {
    if (
      busy ||
      blocked ||
      (sent && !tv) ||
      !info ||
      (tv && (!selected.length || selected.some((n) => !available.includes(n))))
    )
      return;
    wait(true);
    msg("");
    try {
      const result = await api<{ id?: number; message?: string }>(
        s,
        base + "request",
        {},
        "POST",
        {
          mediaType: item.mediaType,
          mediaId: item.id,
          ...(tv
            ? {
                seasons: [...selected].sort((a, b) => a - b),
                tvdbId: info.externalIds?.tvdbId,
              }
            : {}),
        },
      );
      if (!result?.id) throw Error();
      if (tv) remember((prev) => [...prev, ...selected]);
      done(true);
      setOpen(false);
    } catch {
      msg(
        tr(
          "Request not confirmed. Refresh to check availability and permissions.",
        ),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <article className="requestRow">
      {item.posterPath && /^\/[\w-]+\.jpg$/.test(item.posterPath) ? (
        <img
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          src={"https://image.tmdb.org/t/p/w185" + item.posterPath}
        />
      ) : (
        <Film />
      )}
      <div>
        <small>
          {tr(tv ? "Series" : "Movie")} ·{" "}
          {(item.firstAirDate || item.releaseDate || "").slice(0, 4)}{" "}
          {!requested && !blocked && state && state > 1
            ? " · " + status(state)
            : ""}
        </small>
        <h3>{title}</h3>
        <p className={open && !tv ? "" : "brief"}>{item.overview}</p>
        <div className="requestActions">
          {sent && (
            <strong role="status">
              <Check />
              {tr("Request submitted")}
            </strong>
          )}
          {requested ? (
            <strong>{requested}</strong>
          ) : blocked ? (
            <strong>{status(state)}</strong>
          ) : (
            (!sent || tv) && (
              <>
                {!tv && open && (
                  <button className="primary" disabled={busy} onClick={request}>
                    {tr("Confirm request")}
                  </button>
                )}
                <button className="secondary" disabled={busy} onClick={review}>
                  {(!open || tv) && <Ticket />}
                  {tr(tv ? "View seasons" : open ? "Cancel" : "Request")}
                </button>
              </>
            )
          )}
        </div>
        {message && !(tv && open) && <p role="alert">{message}</p>}
      </div>
      {tv && open && (
        <dialog
          className="seasonPicker"
          aria-label={title}
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) setOpen(false);
          }}
        >
          <div className="seasonHead">
            <small>{tr("Requests")}</small>
            <h2>{title}</h2>
            {available.length > 1 && (
              <button
                disabled={busy}
                onClick={() =>
                  pick(selected.length === available.length ? [] : available)
                }
              >
                {tr(
                  selected.length === available.length
                    ? "Clear selection"
                    : "Select all missing",
                )}
              </button>
            )}
          </div>
          <div className="seasonRows">
            {!seasons.length && <p>{tr("No season information available.")}</p>}
            {seasons.map((x) => {
              const n = x.seasonNumber,
                checked = selected.includes(n);
              return (
                <button
                  key={n}
                  className="seasonOption"
                  disabled={!x.enabled || busy}
                  aria-pressed={checked}
                  onClick={() =>
                    pick(
                      checked
                        ? selected.filter((y) => y !== n)
                        : [...selected, n],
                    )
                  }
                >
                  <span>
                    <b>
                      {tr("Season ")}
                      {n}
                    </b>
                    <small>
                      {x.airDate ? x.airDate.slice(0, 4) + " · " : ""}
                      {x.episodeCount}{" "}
                      {tr(x.episodeCount === 1 ? "episode" : "episodes")}
                    </small>
                  </span>
                  <span className="seasonState">
                    {x.code === 4 || (!x.enabled && [2, 3, 5].includes(x.code))
                      ? status(x.code)
                      : tr(x.enabled ? "Missing" : "Not yet listed")}
                  </span>
                  {x.enabled && <i>{checked && <Check />}</i>}
                </button>
              );
            })}
          </div>
          {message && <p role="alert">{message}</p>}
          <div className="seasonFoot">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {tr(selected.length ? "Cancel" : "Close")}
            </button>
            {!!available.length && (
              <button
                className="primary"
                disabled={busy || !selected.length}
                onClick={request}
              >
                {tr("Confirm request")}
                {selected.length ? " (" + selected.length + ")" : ""}
              </button>
            )}
          </div>
        </dialog>
      )}
    </article>
  );
}
export function Requests({ s, query }: { s: Session; query: string }) {
  const [page, show] = useState(1),
    [rows, set] = useState<Result[]>([]),
    [more, next] = useState(false),
    [busy, wait] = useState(true),
    [error, fail] = useState(false);
  useEffect(() => {
    let alive = true;
    wait(true);
    fail(false);
    const t = setTimeout(
      () => {
        void api<{ results: Result[]; totalPages: number }>(
          s,
          base + (query ? "search" : "discover/trending"),
          { page, query: query || undefined, language: german() ? "de" : "en" },
        )
          .then((x) => {
            if (alive) {
              set(
                x.results.filter((i) => ["tv", "movie"].includes(i.mediaType)),
              );
              next(page < x.totalPages);
            }
          })
          .catch(() => {
            if (alive) fail(true);
          })
          .finally(() => {
            if (alive) wait(false);
          });
      },
      query ? 330 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, page]);
  return (
    <>
      <h1>{tr("Requests")}</h1>
      <h2>{query ? tr("Search results") : tr("Trending on Seerr")}</h2>
      {busy ? (
        <p>{tr("Loading…")}</p>
      ) : error ? (
        <p role="alert">{tr("Seerr is unavailable.")}</p>
      ) : (
        <>
          {rows.length === 0 && <p>{tr("No results")}</p>}
          <div className="requestGrid">
            {rows.map((item) => (
              <RequestRow s={s} item={item} key={item.mediaType + item.id} />
            ))}
          </div>
          <div className="requestActions">
            {page > 1 && (
              <button className="secondary" onClick={() => show(page - 1)}>
                {tr("Previous")}
              </button>
            )}
            {more && (
              <button className="secondary" onClick={() => show(page + 1)}>
                {tr("Next")}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

type Subtitle = {
  Id: string;
  Name: string;
  ProviderName: string;
  Format: string;
  IsHashMatch?: boolean;
  DownloadCount?: number;
};
// Keep the most recent lookup per sign-in across the details and player panels.
const subtitleQueries = new WeakMap<
  Session,
  {
    key: string;
    result: Promise<Subtitle[]>;
    expires: number;
  }
>();
export function SubtitleSearch({
  s,
  item,
  done,
}: {
  s: Session;
  item: Item;
  done: () => void;
}) {
  const [lang, change] = useState(
      localStorage.subtitleSearch || (german() ? "ger" : "eng"),
    ),
    [busy, wait] = useState(false),
    [slow, showSlow] = useState(false),
    [searching, searchingNow] = useState(false),
    [rows, set] = useState<Subtitle[]>([]),
    [message, msg] = useState("");
  const path = "/Items/" + item.Id + "/RemoteSearch/Subtitles/";
  const key = path + lang;
  useEffect(() => {
    if (!searching) return;
    const timer = window.setTimeout(() => showSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [searching]);
  useEffect(() => {
    const cached = subtitleQueries.get(s);
    if (cached?.key === key && cached.expires > Date.now())
      void run(undefined, cached.result);
  }, [s, key]);
  async function run(sub?: Subtitle, previous?: Promise<Subtitle[]>) {
    wait(true);
    msg("");
    try {
      if (sub) {
        await api(s, path + sub.Id, {}, "POST");
        if (subtitleQueries.get(s)?.key === key) subtitleQueries.delete(s);
        msg(tr("Subtitle added to Jellyfin."));
        set([]);
        done();
      } else {
        set([]);
        localStorage.subtitleSearch = lang;
        searchingNow(true);
        const result = previous ?? api<Subtitle[]>(s, key);
        if (!previous) {
          const entry = { key, result, expires: Infinity };
          subtitleQueries.set(s, entry);
          result.then(
            (rows) => {
              entry.expires = rows?.length ? Date.now() + 120000 : 0;
            },
            () => {
              entry.expires = 0;
            },
          );
        }
        const list = (await result) || [];
        set(list);
        if (!list.length) msg(tr("No subtitles found. Try another language."));
      }
    } catch (e) {
      msg(tr(String(e)));
    } finally {
      wait(false);
      searchingNow(false);
      showSlow(false);
    }
  }
  return (
    <section className="remoteSubs">
      <div className="requestActions">
        <select
          aria-label={tr("Subtitle language")}
          disabled={busy}
          value={lang}
          onChange={(e) => {
            change(e.target.value);
            set([]);
            msg("");
          }}
        >
          {Object.entries({
            eng: "en",
            ger: "de",
            fre: "fr",
            spa: "es",
            ita: "it",
            jpn: "ja",
            kor: "ko",
            por: "pt",
            dut: "nl",
            pol: "pl",
            chi: "zh",
            ara: "ar",
            rus: "ru",
            tur: "tr",
            swe: "sv",
            dan: "da",
            nor: "no",
            fin: "fi",
            hin: "hi",
          }).map(([id, code]) => (
            <option key={id} value={id}>
              {new Intl.DisplayNames([german() ? "de" : "en"], {
                type: "language",
              }).of(code)}
            </option>
          ))}
        </select>
        <button className="secondary" disabled={busy} onClick={() => run()}>
          {tr(searching ? "Searching…" : busy ? "Loading…" : "Search")}
        </button>
      </div>
      {slow && (
        <p role="status">
          {tr(
            "Still waiting for subtitle providers. You can close this panel and come back.",
          )}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {rows.map((x) => (
        <button
          className="subResult"
          key={x.Id}
          disabled={busy}
          onClick={() => run(x)}
        >
          <span>
            <b>{x.Name || x.ProviderName}</b>
            <small>
              {x.ProviderName} · {x.Format}{" "}
              {x.IsHashMatch ? " · " + tr("Exact match") : ""}
            </small>
          </span>
          <Download />
        </button>
      ))}
    </section>
  );
}
