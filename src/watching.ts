import {
  Item,
  Session,
  list,
  demoAll,
  demoResume,
  demoNext,
  position,
} from "./client";

export const expiryOptions = [
  [1, "1 month"],
  [3, "3 months"],
  [6, "6 months"],
  [12, "1 year"],
  [24, "2 years"],
  [0, "Never"],
] as const;
export function expiryMonths() {
  const value = Number(localStorage.getItem("watchingMonths") ?? 12);
  return expiryOptions.some(([months]) => months === value) ? value : 12;
}
function cutoff(months: number) {
  if (!months) return 0;
  const date = new Date(),
    day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() - months);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return date.getTime();
}
const playedAt = (i: Item) => Date.parse(i.UserData?.LastPlayedDate ?? "") || 0;

// Read both queues independently. Their page boundaries and sort keys differ.
async function* pages(
  s: Session,
  path: string,
  params: Parameters<typeof list>[2],
  alive: () => boolean,
) {
  let startIndex = 0;
  while (alive()) {
    const { items, total } = await list(s, path, {
      ...params,
      startIndex,
      limit: 200,
    });
    if (!alive() || !items.length) return;
    yield items;
    startIndex += items.length;
    if (startIndex >= total) return;
  }
}
async function collect(...args: Parameters<typeof pages>) {
  const result: Item[] = [];
  for await (const batch of pages(...args)) result.push(...batch);
  return result;
}

export async function watching(
  s: Session,
  alive: () => boolean,
  warn: (error: unknown) => void,
  preview?: (rows: Item[]) => void,
) {
  const since = cutoff(expiryMonths());
  const resume = s.demo
    ? [...new Set([...demoResume, ...demoAll])].filter(
        (i) => position(i) && !i.UserData?.Played,
      )
    : collect(s, "/UserItems/Resume", { mediaTypes: "Video" }, alive);
  const next = s.demo
    ? demoNext.filter((i) => !i.UserData?.Played)
    : collect(
        s,
        "/Shows/NextUp",
        { nextUpDateCutoff: since ? new Date(since).toISOString() : undefined },
        alive,
      );
  const results = await Promise.allSettled([resume, next]);
  const entries = new Map<string, Item>();
  const seriesDates = new Map<string, number>();
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      if (results.every((r) => r.status === "rejected")) throw result.reason;
      if (alive()) warn(result.reason);
      continue;
    }
    for (const item of result.value) {
      const existing = entries.get(item.Id);
      const surface = index === 0 ? "continue-watching" : "next-up";
      if (existing) {
        if (!existing.watchSources!.includes(surface))
          existing.watchSources!.push(surface);
        continue;
      }
      entries.set(item.Id, { ...item, watchSources: [surface] });
      if (item.SeriesId && playedAt(item))
        seriesDates.set(
          item.SeriesId,
          Math.max(playedAt(item), seriesDates.get(item.SeriesId) ?? 0),
        );
    }
  }
  const items = [...entries.values()];
  // Unstarted episodes have no play date. Read recent history in batches,
  // stopping once every needed series is dated or we cross the cutoff.
  // Show already dated entries without waiting for historical lookups.
  if (!s.demo && alive() && preview) {
    const dated = items.filter((i) => playedAt(i) > 0 && playedAt(i) >= since);
    if (dated.length) preview(dated.sort((a, b) => playedAt(b) - playedAt(a)));
  }
  const missing = new Set(
    items.flatMap((i) =>
      i.SeriesId && !playedAt(i) && !seriesDates.has(i.SeriesId)
        ? [i.SeriesId]
        : [],
    ),
  );
  if (!s.demo && missing.size) {
    try {
      for await (const batch of pages(
        s,
        "/Items",
        {
          includeItemTypes: "Episode",
          recursive: true,
          isPlayed: true,
          sortBy: "DatePlayed",
          sortOrder: "Descending",
          fields: undefined,
          enableImages: false,
        },
        alive,
      )) {
        for (const i of batch) {
          if (i.SeriesId && playedAt(i) && missing.delete(i.SeriesId))
            seriesDates.set(i.SeriesId, playedAt(i));
        }
        if (
          !missing.size ||
          batch.some((i) => playedAt(i) > 0 && playedAt(i) < since)
        )
          break;
      }
    } catch (e) {
      if (alive()) warn(e);
    }
  }
  const date = (i: Item) =>
    playedAt(i) || (i.SeriesId && seriesDates.get(i.SeriesId)) || 0;
  return items
    .filter((i) => !date(i) || date(i) >= since)
    .sort((a, b) => date(b) - date(a));
}
