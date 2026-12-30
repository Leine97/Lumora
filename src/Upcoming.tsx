import { useEffect, useState } from "react";
import { api, Item, Session, art, list, episode } from "./client";
import { tr, german } from "./i18n";
import { RequestRow, Result } from "./Discovery";
import { CalendarDays, ChevronRight } from "lucide-react";
import "./social.css";

type Episode = Item & {
  PremiereDate?: string;
  LocationType?: string;
  ProviderIds?: { Tmdb?: string };
};
type Event = {
  tab: string;
  requested?: string;
  day: string;
  key: string;
  episode?: Episode;
  result?: Result;
};
type Show = Result & {
  nextEpisodeToAir?: {
    airDate?: string;
    name?: string;
    seasonNumber: number;
    episodeNumber: number;
  };
};
function dateKey(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
const seerr = "/JellyfinEnhanced/jellyseerr/";
type Request = {
  type: "movie" | "tv";
  status: number;
  media: { tmdbId: number; status: number };
  seasons?: { seasonNumber: number; status: number }[];
};
type Title = {
  type: Request["type"];
  id: number;
  status: number;
  seasons: Map<number, number>;
};
async function requestedTitles(s: Session, alive: () => boolean) {
  const titles = new Map<string, Title>();
  let skip = 0;
  while (alive()) {
    const { results, pageInfo } = await api<{
      results: Request[];
      pageInfo: { results: number };
    }>(s, seerr + "request", { take: 100, skip });
    for (const r of results) {
      // Request states differ from library availability. Only pending and approved requests count.
      const id = r.media?.tmdbId;
      if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !["movie", "tv"].includes(r.type) ||
        ![1, 2].includes(r.status) ||
        [6, 7].includes(r.media.status)
      )
        continue;
      if (r.type === "movie" && r.media.status === 5) continue;
      const key = r.type + id;
      const title = titles.get(key) ?? {
        type: r.type,
        id,
        status: r.status,
        seasons: new Map<number, number>(),
      };
      title.status = Math.max(title.status, r.status);
      for (const season of r.seasons || []) {
        const n = season.seasonNumber;
        if (Number.isInteger(n) && [1, 2].includes(season.status))
          title.seasons.set(
            n,
            Math.max(title.seasons.get(n) || 0, season.status),
          );
      }
      if (r.type === "movie" || title.seasons.size) titles.set(key, title);
    }
    skip += results.length;
    if (!results.length || skip >= pageInfo.results) break;
  }
  return titles;
}
export function Upcoming({
  s,
  connected,
  details,
  search,
}: {
  s: Session;
  connected: boolean;
  details: (i: Item) => void;
  search: string;
}) {
  const [tab, choose] = useState("Episodes"),
    [events, set] = useState<Event[]>([]),
    [busy, wait] = useState(true),
    [error, fail] = useState(false);
  const today = dateKey(new Date()),
    lang = german() ? "de" : "en";
  useEffect(() => {
    let alive = true;
    wait(true);
    fail(false);
    set([]);
    if (!connected) return;
    const rows = new Map<string, Event>();
    const publish = () => {
      if (alive)
        set(
          [...rows.values()]
            .filter((r) => r.day >= today)
            .sort((a, b) => a.day.localeCompare(b.day)),
        );
    };
    async function fetchDates() {
      const titles = await requestedTitles(s, () => alive);
      if (!alive || !titles.size) return;
      const work = [...titles.values()];
      const label = (status: number) =>
        tr(status === 1 ? "Pending" : "Requested");
      async function library() {
        if (!work.some((t) => t.type === "tv")) return;
        const { items } = await list(s, "/Shows/Upcoming", {
          limit: 300,
          startDate: today,
        });
        const ids = [
          ...new Set(items.flatMap((i) => (i.SeriesId ? [i.SeriesId] : []))),
        ];
        if (!alive || !ids.length) return;
        // An episode's own TMDB ID is not the ID of its parent show.
        const shows = await list(s, "/Items", {
          ids: ids.join(","),
          fields: "ProviderIds",
          limit: ids.length,
        });
        const tmdb = new Map(
          (shows.items as Episode[]).map((i) => [
            i.Id,
            Number(i.ProviderIds?.Tmdb),
          ]),
        );
        for (const i of items as Episode[]) {
          const id = tmdb.get(i.SeriesId || "");
          const season = i.ParentIndexNumber;
          if (
            !i.PremiereDate ||
            season == null ||
            !titles.get("tv" + id)?.seasons.has(season)
          )
            continue;
          const key = [id, season, i.IndexNumber].join("/");
          rows.set(key, {
            tab: "Episodes",
            day: i.PremiereDate.slice(0, 10),
            key,
            episode: i,
          });
        }
        publish();
      }
      async function load() {
        while (alive && work.length) {
          const t = work.shift()!;
          const data = await api<Show>(s, seerr + t.type + "/" + t.id, {
            language: lang,
          }).catch(() => null);
          if (!alive) return;
          if (!data || data.id !== t.id) {
            fail(true);
            continue;
          }
          const result = { ...data, mediaType: t.type };
          const movie = t.type === "movie";
          const day = (movie ? data.releaseDate : data.firstAirDate)?.slice(
            0,
            10,
          );
          const status = movie ? t.status : t.seasons.get(1);
          if (day && status && day >= today) {
            const key = t.type + t.id;
            rows.set(key, {
              day,
              key,
              tab: movie ? "Movies" : "New series",
              requested: label(status),
              result,
            });
          }
          const n = data.nextEpisodeToAir;
          const requested = n && t.seasons.get(n.seasonNumber);
          if (n?.airDate && requested && n.airDate >= today) {
            const key = [t.id, n.seasonNumber, n.episodeNumber].join("/");
            if (!rows.has(key))
              rows.set(key, {
                tab: "Episodes",
                key,
                day: n.airDate.slice(0, 10),
                requested: label(requested),
                result: {
                  ...result,
                  overview:
                    "S" +
                    n.seasonNumber +
                    " · E" +
                    n.episodeNumber +
                    "  " +
                    (n.name || ""),
                },
              });
          }
          publish();
        }
      }
      await Promise.all([
        library().catch(() => {
          if (alive) fail(true);
        }),
        load(),
        load(),
      ]);
    }
    void fetchDates()
      .catch(() => {
        if (alive) fail(true);
      })
      .finally(() => {
        if (alive) wait(false);
      });
    return () => {
      alive = false;
    };
  }, [connected, s, today, lang]);
  if (!connected)
    return <p>{tr("Upcoming requires a linked Seerr account.")}</p>;
  const shown = events.filter(
    (r) =>
      r.tab === tab &&
      [r.episode?.Name, r.episode?.SeriesName, r.result?.title, r.result?.name]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <div className="calendar">
      <h1>{tr("Upcoming")}</h1>
      {connected && (
        <div className="musicTabs">
          {["Episodes", "Movies", "New series"].map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                choose(t);
              }}
            >
              {tr(t)}
            </button>
          ))}
        </div>
      )}
      {busy && <p>{tr("Loading…")}</p>}
      {error && <p role="alert">{tr("Could not load all upcoming dates.")}</p>}
      {!busy && !error && !shown.length && (
        <p>{tr("No upcoming requests found.")}</p>
      )}
      {[...new Set(shown.map((x) => x.day))].map((day) => (
        <section key={day}>
          <h2>
            <CalendarDays />
            {day === today
              ? tr("Today")
              : new Date(day + "T12:00:00").toLocaleDateString(lang, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })}
          </h2>
          <div className="requestGrid">
            {shown
              .filter((x) => x.day === day)
              .map(({ key, episode: i, result, requested }) =>
                i ? (
                  <button
                    className="airing"
                    key={key}
                    onClick={() =>
                      details(
                        i.LocationType === "Virtual" && i.SeriesId
                          ? {
                              Id: i.SeriesId,
                              Name: i.SeriesName || i.Name,
                              Type: "Series",
                            }
                          : i,
                      )
                    }
                  >
                    <img alt="" loading="lazy" src={art(s, i, true)} />
                    <span>
                      <b>{i.SeriesName || i.Name}</b>
                      <span>{episode(i)}</span>
                      <small>
                        {tr(
                          i.LocationType === "Virtual"
                            ? "Not in library"
                            : "In library",
                        )}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ) : (
                  <RequestRow
                    key={key}
                    s={s}
                    item={result!}
                    requested={requested}
                  />
                ),
              )}
          </div>
        </section>
      ))}
    </div>
  );
}
