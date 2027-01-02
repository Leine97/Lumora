import { tr, german } from "./i18n";
import { useState } from "react";
import { AudioLines } from "lucide-react";
import { api, Item, Session, Track } from "./client";

type Preferences = { language: string; libraries: Record<string, string> };
const storage = (s: Session) => "audio." + s.server + "/" + s.user;
function read(s: Session): Preferences {
  try {
    const v = JSON.parse(localStorage.getItem(storage(s)) || "null");
    if (typeof v?.language === "string" && v.libraries) return v;
  } catch {}
  return { language: "", libraries: {} };
}

const display = new Intl.DisplayNames(["en"], {
  type: "language",
  fallback: "none",
});
const languages =
  "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu yue"
    .split(" ")
    .map((code) => ({ code, name: display.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));

function normalize(raw: string) {
  const key = raw.trim().toLowerCase().replaceAll("_", "-");
  const named = languages.find((l) => l.name.toLowerCase() === key);
  if (named) return named.code;
  try {
    return new Intl.Locale(key).language;
  } catch {
    return key;
  }
}

export function subtitleMatch(tracks: Track[], wanted: Track) {
  function language(track: Track) {
    const code = normalize(track.Language || "");
    if (code && code !== "und") return code;
    const label = track.DisplayTitle?.split(/\s+[-(·]/)[0].trim();
    return label ? languages.find((l) => l.name.toLowerCase() === label.toLowerCase())?.code : undefined;
  }
  const code = language(wanted);
  const forced = (t: Track) => t.IsForced ?? /\bforced\b/i.test(t.DisplayTitle || "");
  const sdh = (t: Track) => t.IsHearingImpaired ?? /\b(SDH|CC)\b/i.test(t.DisplayTitle || "");
  let best: Track | undefined;
  let score = -1;
  for (const track of tracks) {
    if (track.Type !== "Subtitle") continue;
    const sameTitle = !!wanted.DisplayTitle && wanted.DisplayTitle === track.DisplayTitle;
    if (code ? language(track) !== code : !sameTitle) continue;
    const rank = 16 * Number(forced(track) === forced(wanted))
      + 8 * Number(sdh(track) === sdh(wanted))
      + 4 * Number(sameTitle)
      + 2 * Number(wanted.Language === track.Language)
      + Number(wanted.IsTextSubtitleStream === track.IsTextSubtitleStream);
    if (rank > score) {
      best = track;
      score = rank;
    }
  }
  return best;
}

export async function preferredLanguages(s: Session, i: Item) {
  const { language, libraries } = read(s);
  const base = language ? [language] : [];
  if (s.demo || !Object.keys(libraries).length) return base;
  try {
    const parents = await api<Item[]>(s, "/Items/" + i.Id + "/Ancestors");
    for (const parent of parents) {
      const override = libraries[parent.Id.replaceAll("-", "").toLowerCase()];
      if (override) return override === "server" ? [] : [override, ...base];
    }
  } catch {
    /* An unavailable parent lookup should not block playback. */
  }
  return base;
}
export function audioMatch(
  tracks: Track[],
  languages: string[],
  current?: number,
) {
  const audio = tracks.filter((t) => t.Type === "Audio");
  for (const code of languages) {
    const matches = audio.filter(
      (t) => t.Language && normalize(t.Language) === code,
    );
    if (matches.length)
      return (
        matches.find((t) => t.Index === current) ??
        matches.find((t) => t.IsDefault) ??
        matches[0]
      );
  }
}
export function AudioPreferences({
  s,
  folders,
}: {
  s: Session;
  folders: Item[];
}) {
  const [prefs, set] = useState(() => read(s));
  function save(v: Preferences) {
    localStorage.setItem(storage(s), JSON.stringify(v));
    set(v);
  }
  const lookup = new Intl.DisplayNames([german() ? "de" : "en"], {
    type: "language",
  });
  const choices = languages
    .map((l) => ({ ...l, name: lookup.of(l.code) ?? l.name }))
    .sort((a, b) => a.name.localeCompare(b.name, document.documentElement.lang))
    .map((l) => (
      <option key={l.code} value={l.code}>
        {l.name}
      </option>
    ));
  return (
    <section className="audioPrefs">
      <div>
        <h2>
          <AudioLines />
          {tr("Audio language")}
        </h2>
        <label>
          {tr("Default language")}
          <select
            aria-label={tr("Default audio language")}
            value={prefs.language}
            onChange={(e) => save({ ...prefs, language: e.target.value })}
          >
            <option value="">{tr("Jellyfin default")}</option>
            {choices}
          </select>
        </label>
        <p>
          {tr(
            "If a library’s preferred track is missing, Lumora tries your default language, then Jellyfin’s choice.",
          )}
        </p>
      </div>
      <div>
        <h3>{tr("Library overrides")}</h3>
        {folders.length === 0 && <p>{tr("No video libraries available.")}</p>}
        {folders.map((f) => {
          const key = f.Id.replaceAll("-", "").toLowerCase();
          return (
            <label key={key}>
              <span>{f.Name}</span>
              <select
                aria-label={f.Name + tr(" audio language")}
                value={prefs.libraries[key] || ""}
                onChange={(e) => {
                  const libraries = { ...prefs.libraries };
                  if (e.target.value) libraries[key] = e.target.value;
                  else delete libraries[key];
                  save({ ...prefs, libraries });
                }}
              >
                <option value="">{tr("Use default")}</option>
                <option value="server">{tr("Jellyfin default")}</option>
                {choices}
              </select>
            </label>
          );
        })}
      </div>
    </section>
  );
}
