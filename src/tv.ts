import { invoke } from "@tauri-apps/api/core";

// Directional navigation for the TV build. Leave native form controls in
// charge of text entry, picker dialogs and horizontal range adjustments.
const targets =
  'button:enabled,input:enabled,select:enabled,textarea:enabled,summary,a[href],[tabindex="0"]';
const one = (selector: string) => document.querySelector<HTMLElement>(selector);
const overlay = () =>
  one("dialog[open],:popover-open") ??
  one(".updatePrompt") ??
  one(".player .options,.player .failure,.player .nextCard") ??
  one(".player,.musicQueue,.musicArt");
function available(el: HTMLElement) {
  return (
    el.getClientRects().length &&
    !el.closest(
      "[inert],.card .caption,.picture .round,.player:not(.show) .bottom,.player:not(.show) .top",
    ) &&
    getComputedStyle(el).visibility === "visible"
  );
}
const textField =
  "input:not([type]),input[type=text],input[type=search],input[type=password],input[type=url],input[type=email],textarea";
function focus(el?: HTMLElement | null) {
  if (!el || !available(el)) return;
  // Browsing through fields must not hand the D-pad to the TV keyboard.
  if (el.matches(textField)) el.inputMode = "none";
  el.focus({ preventScroll: true });
  // Include the caption when deciding whether the poster is visible.
  const hero = el.closest(".hero");
  const box = el.matches(".imageButton")
    ? el.closest(".card")
    : hero && hero.clientHeight <= (one("main")?.clientHeight ?? 0)
      ? hero
      : null;
  (box ?? el).scrollIntoView({
    block: "nearest",
    inline: "nearest",
    behavior: "instant",
  });
}
function first(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(targets)).find(
    available,
  );
}
type Place = { index: number; id?: string; shelf?: string; query: string };
const history = new WeakMap<object, Place>();
const searches = new WeakMap<object, Place>();
export function rememberTVFocus(page: object, query: string) {
  const main = one("main");
  const el =
    document.activeElement
      ?.closest(".videoMenu")
      ?.closest(".card")
      ?.querySelector(".imageButton") ?? document.activeElement;
  if (main && el instanceof HTMLElement && main.contains(el))
    (query ? searches : history).set(page, {
      index: Array.from(main.querySelectorAll(targets)).indexOf(el),
      id: el.dataset.itemId,
      shelf: el.closest<HTMLElement>(".shelf")?.dataset.shelf,
      query,
    });
}
let pending: Place | "start" | undefined;
export function restoreTVFocus(page: object, query: string) {
  sidebarOrigin = null;
  const old = (query ? searches : history).get(page);
  // Typing a new query must not move focus into results as they arrive.
  pending =
    query && document.activeElement?.closest(".search")
      ? undefined
      : old?.query === query
        ? old
        : "start";
  requestAnimationFrame(sync);
}
let current: HTMLElement | null = null;
const previous = new WeakMap<HTMLElement, HTMLElement>();
function sync() {
  const layer = overlay();
  const active = document.activeElement as HTMLElement;
  if (layer !== current) {
    const last = current && previous.get(current);
    if (layer?.matches(".videoMenu")) {
      const poster = layer
        .closest(".card")
        ?.querySelector<HTMLElement>(".imageButton");
      if (poster) previous.set(layer, poster);
    }
    if (
      layer &&
      !previous.has(layer) &&
      !layer.contains(active) &&
      active !== document.body
    )
      previous.set(layer, active);
    current = layer;
    if (
      last?.isConnected &&
      (!layer || layer.contains(last)) &&
      available(last)
    ) {
      focus(last);
      return;
    }
  }
  if (layer) {
    if (!layer.contains(active) || !available(active)) {
      if (layer.matches(".player")) {
        // Keep the seek bar as the landing point, including after auto-hide.
        if (layer.classList.contains("show"))
          focus(one(".player .timeline input"));
      } else
        focus(
          layer.querySelector<HTMLElement>(
            '.chapterList [aria-current="true"],.queueEntry.current .queueTitle',
          ) ?? first(layer),
        );
    }
    return;
  }
  const main = one("main");
  if (main && pending) {
    const old = pending === "start" ? undefined : pending;
    const choices = Array.from(main.querySelectorAll<HTMLElement>(targets));
    // A returning library can render its sort controls before the posters.
    if (old?.id && main.querySelector('.grid[aria-busy="true"]')) return;
    const row = Array.from(main.querySelectorAll<HTMLElement>(".shelf")).find(
      (r) => r.dataset.shelf === old?.shelf,
    );
    const saved = old?.id
      ? (choices.find(
          (c) => c.dataset.itemId === old.id && (!row || row.contains(c)),
        ) ??
        (row && row.querySelector<HTMLElement>(".imageButton")))
      : old && choices[old.index];
    const dest =
      saved && available(saved)
        ? saved
        : (main.querySelector<HTMLElement>(
            ".hero .primary,.rail .imageButton",
          ) ?? first(main));
    if (dest) {
      pending = undefined;
      focus(dest);
      return;
    }
  }
  if (active === document.body || !available(active))
    focus(one(".welcome input,nav .selected") ?? first(document.body));
}
const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
let sidebarOrigin: HTMLElement | null = null;
const lastCard = new WeakMap<Element, HTMLElement>();
const homeRows = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>("main .spotlight, main .shelf"),
  ).filter(available);
function enterRow(row: HTMLElement) {
  const last = lastCard.get(row);
  focus(
    last && row.contains(last) && available(last)
      ? last
      : row.querySelector<HTMLElement>(".primary,.imageButton"),
  );
}
function sidebar(from: HTMLElement) {
  sidebarOrigin = from;
  focus(one("nav .selected") ?? one("nav button"));
}
function loginStep(from: HTMLElement, sign: number) {
  const fields = Array.from(
    document.querySelectorAll<HTMLElement>(
      ".welcome form input,.welcome form button:not(.icon)",
    ),
  ).filter(available);
  const field = from.closest(".password")?.querySelector("input") ?? from;
  const pos = fields.indexOf(field);
  if (pos >= 0) focus(fields[pos + sign]);
}
function browse(
  from: HTMLElement,
  horizontal: boolean,
  sign: number,
  repeat: boolean,
) {
  if (from.closest(".welcome")) {
    if (!horizontal) loginStep(from, sign);
    else if (from.closest(".password"))
      focus(one(sign > 0 ? ".password button" : ".password input"));
    return true;
  }
  const nav = from.closest("nav");
  if (nav) {
    if (!horizontal) {
      const links = Array.from(
        nav.querySelectorAll<HTMLElement>(targets),
      ).filter(available);
      focus(links[links.indexOf(from) + sign]);
    } else if (sign > 0) {
      const main = one("main");
      if (sidebarOrigin?.isConnected && available(sidebarOrigin))
        focus(sidebarOrigin);
      else if (main)
        focus(
          main.querySelector<HTMLElement>(".hero .primary,.imageButton") ??
            first(main),
        );
    }
    return true;
  }
  const home = from.closest<HTMLElement>(".shelf,.spotlight");
  const rail = from.closest(".rail,.musicRail");
  if (horizontal && (home || rail || from.closest("header"))) {
    const row = rail ?? home ?? from.closest("header")!;
    const items = Array.from(
      row.querySelectorAll<HTMLElement>(
        rail ? ".imageButton,:scope > button" : targets,
      ),
    ).filter(available);
    const index = items.indexOf(from);
    if (home && from.closest("h2")) {
      if (sign < 0) enterRow(home);
    } else if (index >= 0 && items[index + sign]) focus(items[index + sign]);
    else if (sign < 0 && !repeat) sidebar(from);
    else if (sign > 0 && rail && home && !repeat) {
      lastCard.set(home, from);
      focus(home.querySelector<HTMLElement>("h2 button"));
    }
    return true;
  }
  if (horizontal) return false;
  if (from.closest(".musicBar") && !from.matches(".musicSeek")) {
    if (sign < 0) focus(one(".musicSeek"));
    return true;
  }
  if (home) {
    const rows = homeRows();
    const index = rows.indexOf(home);
    if (index < 0) return true;
    if (!from.closest("h2")) lastCard.set(home, from);
    const next = rows[index + sign];
    if (next) enterRow(next);
    // Holding Up scrolls to the top. Require a fresh press to leave content.
    else if (!repeat && index === 0 && sign < 0)
      focus(one("header .search input"));
    else if (!repeat && sign > 0)
      focus(one(".withMusic .musicBar .musicToggle"));
    return true;
  }
  if (from.closest("header")) {
    if (sign > 0) {
      const row = homeRows()[0];
      const main = one("main");
      if (row) enterRow(row);
      else if (main) focus(first(main));
    }
    return true;
  }
  if (from.matches(".musicSeek") && sign < 0) {
    const main = one("main");
    const row = homeRows().at(-1);
    if (row) enterRow(row);
    else if (main)
      focus(
        Array.from(main.querySelectorAll<HTMLElement>(targets))
          .filter(available)
          .at(-1),
      );
    return true;
  }
  return false;
}
function move(
  from: HTMLElement,
  root: HTMLElement,
  key: string,
  repeat: boolean,
) {
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  if (root === document.body && browse(from, horizontal, sign, repeat)) return;
  // Fixed chrome must not compete with scrolled content. Only cross a
  // boundary after the current section has run out of candidates.
  const scope =
    root === document.body ? (from.closest("main,.musicBar") ?? root) : root;
  const a = from.getBoundingClientRect();
  const grid = from.closest(".grid,.albumGrid");
  const section = from.closest(".settings > section");
  const sectionBounds = section?.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let score = Infinity;
  for (const el of scope.querySelectorAll<HTMLElement>(targets)) {
    if (el === from || !available(el)) continue;
    if (horizontal && from.closest(".controls") && !el.closest(".controls"))
      continue;
    const b = el.getBoundingClientRect();
    if (
      horizontal &&
      grid &&
      (!grid.contains(el) || Math.abs(a.top - b.top) > 1)
    )
      continue;
    const dx = (b.left + b.right - a.left - a.right) / 2;
    const dy = (b.top + b.bottom - a.top - a.bottom) / 2;
    const along = (horizontal ? dx : dy) * sign;
    if (along < 2) continue;
    const across = Math.abs(horizontal ? dy : dx);
    const verticalOverlap =
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    const horizontalOverlap =
      Math.min(a.right, b.right) - Math.max(a.left, b.left);
    if (horizontal && verticalOverlap <= 0) continue;
    if (!horizontal && verticalOverlap > 0) continue;
    // The playback and skip cards sit side by side but their inputs are
    // different heights. Up/Down must not switch settings columns.
    if (
      !horizontal &&
      sectionBounds &&
      !section?.contains(el) &&
      b.top < sectionBounds.bottom &&
      b.bottom > sectionBounds.top
    )
      continue;
    const cost = horizontal
      ? along + across * 0.1
      : along +
        (horizontalOverlap > 0 ? across * 0.1 : Math.min(110, across * 0.25));
    if (cost < score) {
      score = cost;
      best = el;
    }
  }
  if (best) focus(best);
  else if (!repeat && scope.matches("main")) {
    if (horizontal && sign < 0) sidebar(from);
    else if (!horizontal)
      focus(
        one(
          sign < 0
            ? "header .search input"
            : ".withMusic .musicBar .musicToggle",
        ),
      );
  }
}
let editing = false;
async function editField(field: HTMLInputElement | HTMLTextAreaElement) {
  if (editing) return;
  editing = true;
  const login = !!field.closest(".welcome");
  let direction = 0;
  try {
    const result = await invoke<{ value: string; direction?: number } | null>(
      "tv_keyboard",
      {
        payload: {
          login,
          label:
            field.placeholder ||
            field.getAttribute("aria-label") ||
            field.labels?.[0]?.textContent?.trim() ||
            field.name,
          value: field.value,
          secret:
            field.type === "password" ||
            field.autocomplete.includes("password"),
        },
      },
    );
    if (result?.value != null && field.isConnected) {
      if (login) direction = Math.sign(result.direction || 0);
      // Use the browser setter so React receives the change on controlled fields too.
      const proto =
        field instanceof HTMLInputElement
          ? HTMLInputElement.prototype
          : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(
        field,
        result.value,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  } finally {
    editing = false;
    if (field.isConnected) {
      focus(field);
      if (direction) loginStep(field, direction);
    }
  }
}
// Android WebView can deliver multiple downs without setting repeat.
// Track the physical press across changes of focused element.
const held = new Set<string>();
function remote(e: KeyboardEvent) {
  const active = document.activeElement as HTMLElement;
  const layer = overlay();
  const player = layer?.matches(".player");
  if (e.key === "ContextMenu" && active.matches(".imageButton") && !layer) {
    e.preventDefault();
    const box = active.getBoundingClientRect();
    active.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: box.left,
        clientY: box.top,
      }),
    );
    return;
  }
  const ok = e.key === "Enter" || e.key === "Accept";
  const arrow = arrows.includes(e.key);
  if (!ok && !arrow) return;
  const repeat = e.repeat || held.has(e.key);
  if (arrow) held.add(e.key);
  const consume = () => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  if (player) {
    const hidden = !layer!.classList.contains("show");
    const timeline = one(".player .timeline input");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "TVWake" }));
    if (hidden || active === timeline || !layer!.contains(active)) {
      consume();
      let dest = timeline;
      if (ok && !e.repeat) one(".player .mainPlay")?.click();
      if (e.key === "ArrowLeft" || e.key === "ArrowRight")
        one(
          e.key === "ArrowLeft" ? ".player .rewind" : ".player .forward",
        )?.click();
      if (e.key === "ArrowDown") dest = one(".player .mainPlay");
      if (e.key === "ArrowUp")
        dest = one(".player .skipPrompt") ?? one(".player .top button");
      if (hidden)
        requestAnimationFrame(() => {
          if (layer === overlay()) focus(dest);
        });
      else focus(dest);
      return;
    }
    if (
      active.closest(".controls") &&
      (e.key === "ArrowUp" || e.key === "ArrowDown")
    ) {
      consume();
      if (e.key === "ArrowUp") focus(timeline);
      return;
    }
    if (active.closest(".top,.skipPrompt") && e.key === "ArrowDown") {
      consume();
      focus(timeline);
      return;
    }
  }
  if (
    !active ||
    active === document.body ||
    (layer && !layer.contains(active))
  ) {
    consume();
    sync();
    return;
  }
  if (ok) {
    if (active.matches(textField)) {
      consume();
      if (!e.repeat)
        void editField(active as HTMLInputElement | HTMLTextAreaElement);
      return;
    }
    if (active.matches("button,summary,input[type=checkbox],a")) {
      consume();
      if (!e.repeat) active.click();
    }
    return;
  }
  if (
    (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
    active.matches("input[type=range],input[type=number]")
  )
    return;
  if (
    active.matches("pre") &&
    (e.key === "ArrowDown"
      ? active.scrollTop + active.clientHeight < active.scrollHeight - 1
      : e.key === "ArrowUp" && active.scrollTop > 0)
  )
    return;
  consume();
  pending = undefined;
  move(active, layer ?? document.body, e.key, repeat);
}
export function setupTV() {
  document.documentElement.classList.add("tv");
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.target instanceof HTMLElement && e.target.matches(textField))
        e.target.removeAttribute("inputmode");
    },
    true,
  );
  window.addEventListener("keydown", remote, true);
  window.addEventListener("keyup", (e) => held.delete(e.key), true);
  window.addEventListener("blur", () => held.clear());
  let frame = 0;
  const schedule = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
  };
  new MutationObserver(schedule).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "disabled", "open", "aria-busy"],
  });
  document.addEventListener("toggle", schedule, true);
  schedule();
}
