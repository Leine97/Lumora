import { invoke } from "@tauri-apps/api/core";
export type Session = {
  server: string;
  user: string;
  name: string;
  media: string;
  vlc?: boolean;
  device: string;
  demo?: boolean;
};
export type UserData = {
  LastPlayedDate?: string;
  PlayCount?: number;
  Played?: boolean;
  IsFavorite?: boolean;
  PlaybackPositionTicks?: number;
  PlayedPercentage?: number;
};
export type Track = {
  Index: number;
  Type: string;
  DisplayTitle?: string;
  Language?: string;
  BitRate?: number;
  SampleRate?: number;
  BitDepth?: number;
  Channels?: number;
  Codec?: string;
  IsTextSubtitleStream?: boolean;
  IsForced?: boolean;
  IsHearingImpaired?: boolean;
  IsDefault?: boolean;
};
export type TileInfo = {
  Width: number;
  Height: number;
  TileWidth: number;
  TileHeight: number;
  Interval: number;
  ThumbnailCount: number;
};
export type Item = {
  watchSources?: ("continue-watching" | "next-up")[];
  musicLibraryId?: string;
  Album?: string;
  AlbumId?: string;
  AlbumArtist?: string;
  AlbumArtists?: { Id: string; Name: string }[];
  PlaylistItemId?: string;
  AlbumReleaseDate?: string;
  NormalizationGain?: number;
  Container?: string;
  MusicAlbumType?: string;
  offlineCover?: boolean;
  autoMusic?: boolean;
  Artists?: string[];
  ArtistItems?: { Id: string; Name: string }[];
  MediaType?: string;
  ChildCount?: number;

  DateCreated?: string;
  Id: string;
  Name: string;
  Type: string;
  CollectionType?: string;
  Overview?: string;
  ProductionYear?: number;
  OfficialRating?: string;
  CommunityRating?: number;
  Genres?: string[];
  AlbumPrimaryImageTag?: string;
  ImageTags?: Record<string, string>;
  BackdropImageTags?: string[];
  ParentBackdropItemId?: string;
  SeasonId?: string;
  SeriesId?: string;
  SeriesName?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  RunTimeTicks?: number;
  UserData?: UserData;
  Chapters?: { Name?: string; StartPositionTicks: number; ImageTag?: string }[];
  Trickplay?: Record<string, Record<string, TileInfo>>;
  smartDownload?: boolean;
  People?: {
    Name: string;
    Role?: string;
    Id: string;
    PrimaryImageTag?: string;
    Type: string;
  }[];
  MediaStreams?: Track[];
  art?: number;
  clip?: number;
};
export const demo: Session = {
  name: "Alex",
  server: "Sample library",
  user: "demo",
  media: "",
  device: "sample",
  demo: true,
};
export const ticks = 10000000;
export const seconds = (item: Item) => (item.RunTimeTicks || 0) / ticks;
export const position = (item: Item) =>
  (item.UserData?.PlaybackPositionTicks || 0) / ticks;
export const progress = (item: Item) =>
  Math.min(
    100,
    item.UserData?.PlayedPercentage ||
      (position(item) / seconds(item)) * 100 ||
      0,
  );
export const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec) || 0);
  return [Math.floor(s / 3600) || null, Math.floor(s / 60) % 60, s % 60]
    .filter((n) => n !== null)
    .map((n, i) => (i ? String(n).padStart(2, "0") : n))
    .join(":");
};
export function length(sec: number) {
  const m = Math.round(sec / 60);
  return sec < 60
    ? clock(sec)
    : [m >= 60 ? Math.floor(m / 60) + "h" : "", m % 60 ? (m % 60) + "m" : ""]
        .filter(Boolean)
        .join(" ");
}
export const episode = (i: Item) =>
  i.Type === "Episode"
    ? "S" + (i.ParentIndexNumber ?? 1) + " · E" + i.IndexNumber + "  " + i.Name
    : "";
const samples: [string, number, number, string, string, boolean?][] = [
  [
    "The Last Orbit",
    0,
    0,
    "Science Fiction",
    "A lone flight engineer has one orbit left to find the source of a transmission from a station that went dark twelve years ago.",
  ],
  [
    "Neon District",
    5,
    1,
    "Crime",
    "A night courier in a city of closed doors discovers a secret hidden in the last delivery of her shift.",
    true,
  ],
  [
    "Red Meridian",
    2,
    2,
    "Adventure",
    "Two estranged sisters set off across the desert with an old map and one last promise to keep.",
  ],
  [
    "North of Home",
    7,
    3,
    "Drama",
    "After a decade away, a photographer returns to the lakeside village where her father vanished.",
    true,
  ],
  [
    "The Hollow Keep",
    23,
    4,
    "Mystery",
    "A forgotten letter draws an archivist to a castle sealed since the last winter storm.",
  ],
  [
    "Undertow",
    16,
    5,
    "Thriller",
    "A rescue diver follows a trail of lights into the deep.",
  ],
  [
    "After Hours",
    3,
    1,
    "Drama",
    "Three strangers cross paths on the last train out of the city.",
  ],
  [
    "Wildwood",
    4,
    4,
    "Nature",
    "A year among the oldest trees of the northern forests.",
    true,
  ],
  [
    "Beyond the Blue",
    21,
    0,
    "Science Fiction",
    "A radio astronomer maps a route through a newly opened window in space.",
  ],
  [
    "Far From Here",
    19,
    2,
    "Drama",
    "On a road with no signs, a young traveler retraces a journey from an old journal.",
  ],
  [
    "Nightfall",
    10,
    0,
    "Mystery",
    "The lights above a remote mountain town only appear when someone goes missing.",
    true,
  ],
  [
    "The Crossing",
    20,
    1,
    "Thriller",
    "A detective uncovers a secret crossing at the edge of the city.",
  ],
  [
    "The Heights",
    8,
    3,
    "Adventure",
    "A climbing expedition turns into an unexpected rescue.",
  ],
  [
    "Still Water",
    22,
    5,
    "Fantasy",
    "Two friends discover a second sky beneath the lake.",
  ],
  [
    "Under One Sky",
    6,
    2,
    "Nature",
    "A walk through valleys shaped by centuries of rain.",
    true,
  ],
  [
    "Island Days",
    9,
    5,
    "Comedy",
    "A missed flight becomes an island adventure.",
  ],
  [
    "The Clearing",
    18,
    4,
    "Mystery",
    "An old trail leads to a clearing that appears on no map.",
  ],
  [
    "Blue Hour",
    17,
    0,
    "Science Fiction",
    "Earth's last observatory waits for a signal.",
  ],
  [
    "Into the Wild",
    11,
    3,
    "Nature",
    "Life on the edge of a remote alpine wilderness.",
    true,
  ],
  [
    "Dark Matter",
    13,
    0,
    "Science Fiction",
    "One missing star changes everything.",
  ],
  ["Echo Valley", 15, 2, "Adventure", "A lost team searches for a way home."],
  ["Riverside", 12, 4, "Drama", "A new beginning along an ancient river."],
  [
    "First Light",
    1,
    0,
    "Science Fiction",
    "An aspiring pilot takes her first flight beyond the atmosphere.",
  ],
];
export const sample: Item[] = samples.map(
  ([Name, art, clip, genre, Overview, series], n) => ({
    Id: "film" + n,
    Name,
    art,
    clip,
    Overview,
    Type: series ? "Series" : "Movie",
    Genres: [genre],
    ProductionYear: 2026 - ((n * 3) % 7),
    OfficialRating: n % 3 ? "PG" : "PG-13",
    CommunityRating: +(8.6 - ((n * 7) % 22) / 10).toFixed(1),
    RunTimeTicks: series ? undefined : 15 * ticks,
    UserData: { IsFavorite: [0, 3, 7].includes(n) },
  }),
);
const episodes: Item[] = sample
  .filter((i) => i.Type === "Series")
  .flatMap((i) =>
    [
      "Arrival",
      "A different path",
      "The quiet hours",
      "Out of time",
      "One last chance",
      "Daybreak",
    ].map((Name, n) => ({
      ...i,
      Name,
      Id: i.Id + "e" + n,
      Type: "Episode",
      SeriesId: i.Id,
      SeriesName: i.Name,
      ParentIndexNumber: 1,
      IndexNumber: n + 1,
      RunTimeTicks: 15 * ticks,
      UserData: {},
    })),
  );
export const demoAll = [...sample, ...episodes];
export const demoResume = ["film1e2", "film2", "film3e1", "film5", "film0"].map(
  (id, n) => {
    let i = demoAll.find((x) => x.Id === id)!;
    i.UserData = {
      ...i.UserData,
      PlaybackPositionTicks: [6, 10, 3, 8, 2][n] * ticks,
    };
    return i;
  },
);
export const demoNext = sample
  .filter((i) => i.Type === "Series")
  .map((i) => episodes.find((e) => e.SeriesId === i.Id)!);
for (const i of demoAll) {
  const data = localStorage.getItem("demo." + i.Id);
  if (data) i.UserData = JSON.parse(data);
}
export function art(s: Session, i: Item, wide = false, large = false) {
  if (i.art != null) return "/art/" + i.art + ".jpg";
  let key = i.Id,
    type = "Primary",
    tag = i.ImageTags?.Primary;
  if (wide && i.BackdropImageTags?.length && i.Type !== "Episode") {
    type = "Backdrop/0";
    tag = i.BackdropImageTags[0];
  } else if (!tag && i.ParentBackdropItemId) {
    key = i.ParentBackdropItemId;
    type = "Backdrop/0";
  }
  return (
    s.media +
    "/Items/" +
    key +
    "/Images/" +
    type +
    "?maxWidth=" +
    (large ? 1920 : wide ? 720 : 440) +
    "&quality=90" +
    (tag ? "&tag=" + encodeURIComponent(tag) : "")
  );
}
export const fields = "DateCreated,Overview,Genres,PrimaryImageAspectRatio";
export const query = (
  args: Record<string, string | number | boolean | undefined>,
) =>
  new URLSearchParams(
    Object.entries(args)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
export async function api<T>(
  s: Session,
  path: string,
  params: Record<string, string | number | boolean | undefined> = {},
  method = "GET",
  body: unknown = null,
): Promise<T> {
  const q = query(
    path.startsWith("/SyncPlay/") ||
      path === "/GetUtcTime" ||
      path.startsWith("/JellyfinEnhanced/jellyseerr/") ||
      path === "/Users" ||
      path.startsWith("/Users/") ||
      path === "/Sessions" ||
      params.controllingUserId !== undefined
      ? params
      : { ...params, userId: s.user },
  );
  return invoke<T>("api", {
    path: path + "?" + q,
    device: s.device,
    method,
    body,
  });
}
export async function list(
  s: Session,
  path: string,
  params: Record<string, string | number | boolean | undefined> = {},
) {
  const x = await api<{ Items: Item[]; TotalRecordCount?: number } | Item[]>(
    s,
    path,
    { fields, enableUserData: true, ...params },
  );
  return Array.isArray(x)
    ? { items: x, total: x.length }
    : {
        items: x.Items || [],
        total: x.TotalRecordCount ?? x.Items?.length ?? 0,
      };
}
export const videos = (s: Session, params: Parameters<typeof list>[2]) =>
  list(s, "/Items", {
    recursive: true,
    includeItemTypes: "Movie,Series",
    sortBy: "SortName",
    sortOrder: "Ascending",
    ...params,
  });
export const seriesEpisodes = async (s: Session, id: string) =>
  s.demo
    ? episodes.filter((i) => i.SeriesId === id)
    : (await list(s, "/Shows/" + id + "/Episodes", { isMissing: false })).items;
export const item = async (s: Session, i: Item) =>
  s.demo ? i : api<Item>(s, "/Items/" + i.Id);
export const fullName = (i: Item) => i.SeriesName || i.Name;
export function saveLocal(i: Item, patch: UserData) {
  const original = demoAll.find((x) => x.Id === i.Id)!;
  original.UserData = { ...original.UserData, ...patch };
  localStorage.setItem("demo." + i.Id, JSON.stringify(original.UserData));
}
