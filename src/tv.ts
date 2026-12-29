import { invoke } from "@tauri-apps/api/core";

// Directional navigation for the TV build. Leave native form controls in
// charge of text entry, picker dialogs and horizontal range adjustments.
const targets =
  'button:enabled,input:enabled,select:enabled,textarea:enabled,summary,a[href],[tabindex="0"]';
const one = (selector: string) => document.querySelector<HTMLElement>(selector);
const overlay = () =>
  one("dialog[open],:popover-open") ??
  one(".updatePrompt") ??
  one(".player .options,.player .failure") ??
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
  el.scrollIntoView({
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
const history = new WeakMap<object, { index: number; label: string | null }>();
export function rememberTVFocus(page: object) {
  const main = one("main"),
    el = document.activeElement;
  if (main && el instanceof HTMLElement && main.contains(el))
    history.set(page, {
      index: Array.from(main.querySelectorAll(targets)).indexOf(el),
      label: el.getAttribute("aria-label"),
    });
}
let pending: object | undefined;
export function restoreTVFocus(page: object) {
  pending = page;
  requestAnimationFrame(sync);
}
let current: HTMLElement | null = null;
const previous = new WeakMap<HTMLElement, HTMLElement>();
function sync() {
  const layer = overlay();
  const active = document.activeElement as HTMLElement;
  if (layer !== current) {
    const last = current && previous.get(current);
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
      focus(layer.querySelector<HTMLElement>(".mainPlay") ?? first(layer));
    }
    return;
  }
  const main = one("main");
  if (main && pending) {
    const old = history.get(pending);
    const choices = Array.from(main.querySelectorAll<HTMLElement>(targets));
    const saved =
      old &&
      ((old.label &&
        choices.find((c) => c.getAttribute("aria-label") === old.label)) ||
        choices[old.index]);
    const dest =
      saved || main.querySelector<HTMLElement>(".hero .primary") || first(main);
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
function move(from: HTMLElement, root: HTMLElement, key: string) {
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  const a = from.getBoundingClientRect();
  const rail = from.closest(".rail,.musicRail");
  let best: HTMLElement | undefined,
    score = Infinity;
  for (const el of root.querySelectorAll<HTMLElement>(targets)) {
    if (el === from || !available(el)) continue;
    if (horizontal && from.closest(".controls") && !el.closest(".controls"))
      continue;
    if (horizontal && from.closest("nav") && el.closest("nav")) continue;
    if (
      horizontal &&
      from.closest(".grid") &&
      el.closest(".grid") &&
      Math.abs(a.top - el.getBoundingClientRect().top) > 1
    )
      continue;
    const b = el.getBoundingClientRect();
    const dx = (b.left + b.right - a.left - a.right) / 2,
      dy = (b.top + b.bottom - a.top - a.bottom) / 2;
    const along = (horizontal ? dx : dy) * sign;
    if (along < 2) continue;
    const across = Math.abs(horizontal ? dy : dx);
    const overlap = horizontal
      ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      : Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const section = el.closest("nav,main,header,.musicBar");
    const same = section === from.closest("nav,main,header,.musicBar");
    if (!horizontal && el.closest("nav") !== from.closest("nav")) continue;
    if (horizontal && rail && !rail.contains(el) && !el.closest("nav"))
      continue;
    if (
      !horizontal &&
      el.closest(".rail,.musicRail") &&
      (b.left >= innerWidth ||
        b.right <= (one("nav")?.getBoundingClientRect().right ?? 0))
    )
      continue;
    if (
      horizontal &&
      el.closest("nav") &&
      key !== "ArrowLeft" &&
      !from.closest("nav")
    )
      continue;
    if (
      horizontal &&
      !from.closest("nav") &&
      el.closest("nav") &&
      !el.matches(".selected") &&
      one("nav .selected")
    )
      continue;
    const cost =
      along +
      (overlap > 0 ? across * 0.1 : across * 1.6 + 260) +
      (same ? 0 : 60);
    if (cost < score) {
      score = cost;
      best = el;
    }
  }
  focus(best);
}
let editing = false;
async function editField(field: HTMLInputElement | HTMLTextAreaElement) {
  if (editing) return;
  editing = true;
  try {
    const result = await invoke<{ value: string } | null>("tv_keyboard", {
      payload: {
        label:
          field.placeholder ||
          field.getAttribute("aria-label") ||
          field.labels?.[0]?.textContent?.trim() ||
          field.name,
        value: field.value,
        secret:
          field.type === "password" || field.autocomplete.includes("password"),
      },
    });
    if (result?.value != null && field.isConnected) {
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
    if (field.isConnected) focus(field);
  }
}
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
  const consume = () => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  if (
    player &&
    active.closest(".timeline") &&
    (e.key === "ArrowLeft" || e.key === "ArrowRight")
  ) {
    consume();
    one(e.key === "ArrowLeft" ? ".rewind" : ".forward")?.click();
    return;
  }
  if (player) {
    const hidden = !layer!.classList.contains("show");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "TVWake" }));
    if (hidden) {
      consume();
      if (ok && !e.repeat) one(".mainPlay")?.click();
      if (e.key === "ArrowLeft" || e.key === "ArrowRight")
        one(e.key === "ArrowLeft" ? ".rewind" : ".forward")?.click();
      requestAnimationFrame(() => focus(one(".mainPlay")));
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
    active.matches("input:not([type=checkbox]),textarea")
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
  move(active, layer ?? document.body, e.key);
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
    attributeFilter: ["class", "disabled", "open"],
  });
  document.addEventListener("toggle", schedule, true);
  schedule();
}
