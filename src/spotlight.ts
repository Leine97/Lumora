import { useEffect, useState } from "react";
import { api, list, Item, Session, sample } from "./client";

type Config = Record<string, unknown>;
type Entry = {
  Name: string;
  MediaIds: string;
  StartMonth: number;
  StartDay: number;
  EndMonth: number;
  EndDay: number;
};
function entries(value: unknown): Entry[] {
  try {
    const a = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(a)
      ? a.filter((e) => typeof e?.MediaIds === "string")
      : [];
  } catch {
    return [];
  }
}
function normalize(obj: Config) {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]),
  );
}
export function content(config: Config, choice: string, now = new Date()) {
  const c = normalize(config);
  const playlists = entries(c.customplaylists);
  const date = (now.getMonth() + 1) * 100 + now.getDate();
  const season =
    Boolean(c.enableseasonalcontent) &&
    entries(c.seasonalsections).find((v) => {
      const a = +v.StartMonth * 100 + +v.StartDay,
        b = +v.EndMonth * 100 + +v.EndDay;
      return a <= b ? date >= a && date <= b : date >= a || date <= b;
    });
  const current = playlists.find((v) => "list:" + v.Name === choice);
  const defaults =
    choice === "auto" && season
      ? season.MediaIds
      : c.enablecustommediaids !== false
        ? c.custommediaids
        : "";
  const selected = choice.startsWith("list:") ? current?.MediaIds : defaults;
  return {
    text: typeof selected === "string" ? selected : "",
    names: playlists.map((v) => v.Name).filter(Boolean),
    ms: Math.min(120000, Math.max(2000, Number(c.shuffleinterval) || 7000)),
    enabled: c.isenabled !== false,
  };
}
const key = (id: string) => id.replaceAll("-", "").toLowerCase();
const containers = [
  "BoxSet",
  "Playlist",
  "UserView",
  "CollectionFolder",
  "Folder",
];
const allowed = ["Movie", "Series", "Episode", "Video"];
export function parse(text: string) {
  const inputs: string[] = [],
    params: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/\[[^\]]*\]/g, "").trim();
    if (!clean || clean.startsWith("#")) continue;
    const filter = clean.match(/^(genres?|tags?|years?|studios?):\s*(.+)$/i);
    if (filter) {
      const name = filter[1].toLowerCase().replace(/s$/, "") + "s";
      params[name] = filter[2]
        .split(/[,|]/)
        .map((s) => s.trim())
        .join(name === "years" ? "," : "|");
      continue;
    }
    for (const v of clean.split(",")) {
      const t = v.split("|")[0].trim();
      const guid = t.match(
        /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?![a-f0-9])/i,
      );
      if (guid) inputs.push(key(guid[0]));
      else if (t && !t.includes("://")) inputs.push(t);
    }
  }
  return { inputs: [...new Set(inputs)], params };
}
export async function resolve(
  s: Session,
  text: string,
  cancelled: () => boolean,
) {
  const { inputs, params } = parse(text);
  if (!inputs.length && Object.keys(params).length)
    return (
      await list(s, "/Items", {
        ...params,
        includeItemTypes: "Movie,Series",
        recursive: true,
        limit: 40,
      })
    ).items;
  const resolved = new Map<string, Item>();
  const ids = inputs.filter((n) => /^[a-f0-9]{32}$/.test(n));
  // IDs are batched because Jellyfin may return them in library order.
  for (let start = 0; start < ids.length && !cancelled(); start += 48) {
    const batch = ids.slice(start, start + 48);
    const found = await list(s, "/Items", {
      ids: batch.join(","),
      recursive: true,
      limit: batch.length,
    });
    for (const i of found.items) resolved.set(key(i.Id), i);
  }
  const titles: Item[] = [];
  for (const token of inputs) {
    if (cancelled()) return [];
    try {
      let i = resolved.get(token);
      if (!i && !ids.includes(token)) {
        const { items } = await list(s, "/Items", {
          includeItemTypes: "BoxSet,Playlist,Movie,Series",
          recursive: true,
          searchTerm: token,
          limit: 25,
        });
        const exact = items.filter(
          (v) => v.Name.toLowerCase() === token.toLowerCase(),
        );
        i = exact.find((v) => containers.includes(v.Type)) || exact[0];
      }
      if (!i) continue;
      if (containers.includes(i.Type)) {
        const recursive = !["BoxSet", "Playlist"].includes(i.Type);
        const r = await list(s, "/Items", {
          parentId: i.Id,
          includeItemTypes: "Movie,Series,Episode,Video",
          recursive,
          limit: 250,
        });
        titles.push(...r.items.filter((v) => allowed.includes(v.Type)));
      } else if (allowed.includes(i.Type)) titles.push(i);
    } catch {
      /* Skip entries the signed-in user cannot see. */
    }
  }
  return [...new Map(titles.map((i) => [i.Id, i])).values()];
}
export function useSpotlight(s: Session, refresh: number) {
  const storage = "spotlight." + s.server + "/" + s.user;
  const [visible, setVisible] = useState(
    () => localStorage.getItem(storage + ".visible") !== "off",
  );
  const [choice, select] = useState(localStorage.getItem(storage) || "auto");
  const [fallback, setFallback] = useState(
    localStorage.getItem(storage + ".fallback") || "both",
  );
  const [result, set] = useState({
    items: [] as Item[],
    names: [] as string[],
    ms: 7000,
    status: "",
  });
  const [paused, pause] = useState(localStorage.getItem("rotation") === "off");
  useEffect(() => {
    if (!visible) return;
    let stopped = false;
    async function read() {
      if (s.demo) {
        set({
          items: [sample[0], sample[2], sample[8], sample[4], sample[3]],
          names: [],
          ms: 7000,
          status: "Sample titles",
        });
        return;
      }
      let config: Config = {};
      try {
        config = await api<Config>(s, "/MediaBarEnhanced/Config");
      } catch {
        /* Optional server plugin. */
      }
      if (stopped) return;
      const { text, ms, names, enabled } = content(config || {}, choice);
      let items: Item[] = [],
        status = "Recently added";
      if (choice !== "recent" && enabled && text.trim()) {
        try {
          items = await resolve(s, text, () => stopped);
        } catch {}
        status = items.length
          ? "Media Bar Enhanced · " + items.length + " titles"
          : "No matching custom titles.";
      } else if (choice !== "recent") status = "No active custom list.";
      if (!stopped) set({ items, ms, names, status });
    }
    void read();
    return () => {
      stopped = true;
    };
  }, [s, choice, refresh, visible]);
  return {
    ...result,
    visible,
    show: (value: boolean) => {
      localStorage.setItem(storage + ".visible", value ? "on" : "off");
      setVisible(value);
    },
    choice,
    fallback,
    changeFallback: (v: string) => {
      localStorage.setItem(storage + ".fallback", v);
      setFallback(v);
    },
    paused,
    select: (value: string) => {
      localStorage.setItem(storage, value);
      select(value);
    },
    pause: (value: boolean) => {
      localStorage.setItem("rotation", value ? "off" : "on");
      pause(value);
    },
  };
}
