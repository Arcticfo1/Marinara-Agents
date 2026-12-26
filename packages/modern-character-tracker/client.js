"use strict";

// Modern Character Tracker: the package's section inside Marinara's tracker window (`tracker-panel` slot).
// People are read and written through the package's own routes; styling uses the host theme variables.
(() => {
  const TAG_NAME = "marinara-capability-modern-character-tracker";
  const API_ROOT = "/api/modern-character-tracker/v1/chats";
  const POLL_MS = 4000;
  const PACKAGE_ID = "modern-character-tracker";
  const COLLAPSE_KEY = "modern-character-tracker:collapsed";
  const LIMITS = { rows: 16, label: 60, value: 600, thoughts: 300, pieces: 6, item: 160, where: 60, outfits: 24, savedPieces: 60, outfitName: 40, looks: 300 };
  const SLOTS = [
    ["outerwear", "Outerwear"],
    ["top", "Top"],
    ["bottom", "Bottom"],
    ["underwear", "Underwear"],
    ["legwear", "Legwear"],
    ["footwear", "Footwear"],
    ["accessories", "Accessories"],
  ];
  const AGENT_ROWS = [
    ["outfit", "Outfit"],
    ["condition", "Condition"],
    ["rest", "Sleep & food"],
    ["activity", "Doing right now"],
    ["carrying", "Carrying"],
    ["thoughts", "Thoughts"],
    ["messages", "Unanswered messages"],
  ];
  const ROW_LABELS = new Map(AGENT_ROWS);
  const PIECE_STATES = ["on", "open", "pushed aside", "half off", "off"];
  const icon = (paths) =>
    `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
  const ICONS = {
    locked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    unlocked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
    remove: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    add: icon('<path d="M5 12h14"/><path d="M12 5v14"/>'),
    person: icon('<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5"/>'),
    save: icon('<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>'),
    star: icon('<path d="M12 2 15.1 8.3 22 9.3l-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>'),
    refresh: icon('<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/>'),
    rerun: icon('<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>'),
    pencil: icon('<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>'),
    chevron: icon('<path d="m6 9 6 6 6-6"/>'),
    people: icon('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  };
  const SECTION_TITLE = "Modern Character Tracker";
  // Mirrors Marinara's getAvatarCropStyle, so a picture is framed as in the character editor.
  const avatarCropStyle = (crop) => {
    if (!crop || typeof crop !== "object") return {};
    if ("zoom" in crop) {
      const transform = `scale(${crop.zoom}) translate(${crop.offsetX}%, ${crop.offsetY}%)`;
      if (crop.fullImage) return { objectFit: "contain", transform };
      return crop.zoom <= 1 ? {} : { transform };
    }
    const { srcX, srcY, srcWidth, srcHeight } = crop;
    if (!(srcWidth > 0 && srcHeight > 0)) return {};
    return {
      position: "absolute",
      width: `${100 / srcWidth}%`,
      height: `${100 / srcHeight}%`,
      left: `${(-srcX / srcWidth) * 100}%`,
      top: `${(-srcY / srcHeight) * 100}%`,
      maxWidth: "none",
      maxHeight: "none",
    };
  };
  const escapeHtml = (value) => String(value).replace(/[&<>"']/gu, (character) => `&#${character.charCodeAt(0)};`);

  // Redrawing a section empties it before rebuilding it. Safari scrolls the tracker window back to the top
  // when that happens, so remember where every scrolled container above the section was and put it back:
  // once right after the rebuild, and once more on the next frame, after text boxes have sized themselves.
  function keepScroll(host) {
    const kept = [];
    for (let node = host.parentElement || host.getRootNode()?.host; node; node = node.parentElement || node.getRootNode()?.host) {
      if (node.scrollTop > 0) kept.push([node, node.scrollTop]);
    }
    const restore = () => {
      for (const [node, top] of kept) if (node.isConnected && node.scrollTop !== top) node.scrollTop = top;
    };
    return () => {
      if (kept.length === 0) return;
      restore();
      requestAnimationFrame(restore);
    };
  }

  function storedAdminSecret() {
    try {
      return globalThis.localStorage?.getItem("marinara_admin_secret")?.trim() || "";
    } catch {
      return "";
    }
  }

  function apiFetch(url, { method = "GET", body } = {}) {
    const headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    // Engine 2.5.4 keeps admin access in a cookie that counts only on requests with this header, reads included.
    headers["x-marinara-csrf"] = "1";
    const secret = storedAdminSecret();
    if (secret) headers["X-Admin-Secret"] = secret;
    return fetch(url, { method, credentials: "same-origin", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }

  async function readError(response, fallback) {
    const body = await response.json().catch(() => null);
    const message = typeof body?.error === "string" ? body.error : "";
    if (response.status === 403 && /admin.secret|authenticated/iu.test(message)) {
      return "This device needs Admin Access to edit tracker rows. Enter the Engine's Admin Secret under Settings → Advanced → Admin Access.";
    }
    return message || `${fallback} (${response.status}).`;
  }

  const newRowId = () => `u-${Math.random().toString(36).slice(2, 10)}`;
  const newWardrobeId = () => `w-${Math.random().toString(36).slice(2, 10)}`;
  const kindName = (kind) => (kind === "npc" ? "NPCs" : "characters");

  const STYLE = `
    :host { display: block; min-width: 0; }
    * { box-sizing: border-box; }
    .body { display: grid; gap: 0.375rem; padding: 0.5rem; font: inherit; color: var(--foreground, #f4f4f5); }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 0.25rem 0.375rem; align-items: start;
      border-radius: var(--radius-sm, 0.5rem); padding: 0.375rem 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .row.locked { box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary, #a78bfa) 40%, transparent); }
    .label, .label-input { grid-column: 1 / -1; min-width: 0; margin: 0; padding: 0; border: 0; background: transparent;
      color: var(--muted-foreground, #a1a1aa); font: inherit; font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1));
      font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
    .label-input { border-bottom: 1px dashed color-mix(in oklab, var(--border, #3f3f46) 80%, transparent); }
    .label-input:focus { outline: none; border-bottom-color: var(--primary, #a78bfa); color: var(--foreground, #f4f4f5); }
    textarea { grid-column: 1; width: 100%; min-height: 1.6rem; resize: none; overflow: hidden; margin: 0;
      padding: 0.125rem 0.25rem; border: 1px solid transparent; border-radius: var(--radius-sm, 0.375rem);
      background: transparent; color: var(--foreground, #f4f4f5); font: inherit;
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    textarea::placeholder { color: color-mix(in oklab, var(--muted-foreground, #a1a1aa) 70%, transparent); }
    textarea:hover { border-color: color-mix(in oklab, var(--border, #3f3f46) 60%, transparent); }
    textarea:focus { outline: none; border-color: var(--primary, #a78bfa); background: color-mix(in oklab, var(--background, #09090b) 40%, transparent); }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 0.25rem; margin: 0;
      border: 0; border-radius: var(--radius-sm, 0.375rem); background: transparent; color: var(--muted-foreground, #a1a1aa);
      font: inherit; cursor: pointer; }
    .icon-button { width: 1.75rem; height: 1.75rem; }
    .icon-button:hover, .add:hover { color: var(--foreground, #f4f4f5); background: color-mix(in oklab, var(--accent, #27272a) 35%, transparent); }
    .icon-button[aria-pressed="true"] { color: var(--primary, #a78bfa); }
    .star[aria-pressed="true"] svg { fill: currentColor; }
    button:focus-visible, textarea:focus-visible, .label-input:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    button:disabled { opacity: 0.45; cursor: default; }
    .add { justify-self: start; padding: 0.3rem 0.5rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .persona { display: flex; align-items: center; gap: 0.5rem; padding: 0.125rem 0.25rem 0.25rem; min-width: 0; }
    .avatar { position: relative; display: inline-flex; flex: none; align-items: center; justify-content: center;
      width: 2rem; height: 2rem; overflow: hidden; border-radius: 9999px; box-shadow: 0 0 0 1px var(--border, #3f3f46); }
    .avatar img { width: 100%; height: 100%; object-fit: cover; }
    .avatar.empty { background: color-mix(in oklab, var(--muted, #27272a) 30%, transparent);
      color: color-mix(in oklab, var(--muted-foreground, #a1a1aa) 60%, transparent); }
    .persona-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500;
      font-size: calc(0.875rem * var(--tracker-panel-font-scale, 1)); }
    .off-rows { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; padding: 0 0.125rem; }
    .off-title { color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); }
    .chip { padding: 0.2rem 0.45rem; border: 1px dashed color-mix(in oklab, var(--border, #3f3f46) 90%, transparent);
      border-radius: 9999px; font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); }
    .chip:hover { color: var(--foreground, #f4f4f5); border-style: solid; }
    @media (pointer: coarse) { .chip { min-height: 2.25rem; padding: 0.3rem 0.65rem; } }
    .note, .error { margin: 0; padding: 0.25rem 0.125rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    .note { color: var(--muted-foreground, #a1a1aa); }
    .error { color: var(--destructive, #f87171); }
    @media (pointer: coarse) { .icon-button { width: 2.25rem; height: 2.25rem; } }
    .section-bar { display: flex; align-items: center; gap: 0.25rem; }
    .section-bar .rerun svg { width: 13px; height: 13px; }
    .section-bar .rerun.spinning svg { animation: spin 0.9s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .section-head { display: flex; align-items: center; gap: 0.25rem; flex: 1; min-width: 0; min-height: 1.75rem; margin: 0; padding: 0 0.125rem;
      border: 0; border-radius: var(--radius-sm, 0.25rem); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; user-select: none; }
    .section-head:hover { background: color-mix(in oklab, var(--accent, #3f3f46) 18%, transparent); }
    .section-head .chevron, .section-head .section-icon { display: inline-flex; flex: none; color: var(--tracker-profile-icon, var(--muted-foreground, #a1a1aa)); }
    .section-head .chevron { opacity: 0.6; transition: transform 0.15s cubic-bezier(0.16, 1, 0.3, 1); }
    .section-head .chevron svg { width: 11px; height: 11px; }
    .section-head .chevron.collapsed { transform: rotate(-90deg); }
    .section-head .section-icon { opacity: 0.75; }
    .section-head .section-icon svg { width: 13px; height: 13px; }
    .section-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; text-transform: uppercase;
      letter-spacing: 0.08em; font-size: calc(0.625rem * var(--tracker-panel-font-scale, 1)); color: color-mix(in oklab, var(--foreground, #f4f4f5) 62%, transparent); }
    @media (prefers-reduced-motion: reduce) { .section-head .chevron { transition: none; } .section-bar .rerun.spinning svg { animation: none; } }
    .outfit { display: grid; gap: 0.25rem; border-radius: var(--radius-sm, 0.5rem); padding: 0.375rem 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .outfit-head { display: flex; align-items: center; gap: 0.125rem; }
    .outfit-head .label { flex: 1; }
    .worn { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.125rem 0.5rem; align-items: baseline;
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    .worn .slot-name { display: inline-flex; align-items: center; gap: 0.25rem; }
    .worn .slot-name svg { width: 10px; height: 10px; color: var(--primary, #a78bfa); }
    .worn .pieces { min-width: 0; overflow-wrap: anywhere; }
    .worn .piece-off { color: var(--muted-foreground, #a1a1aa); }
    .worn .piece-state { color: var(--muted-foreground, #a1a1aa); }
    .slot { display: grid; gap: 0.125rem; padding: 0.25rem 0 0.25rem 0.375rem;
      border-left: 2px solid color-mix(in oklab, var(--border, #3f3f46) 70%, transparent); }
    .slot.locked { border-left-color: color-mix(in oklab, var(--primary, #a78bfa) 60%, transparent); }
    .slot-head { display: flex; align-items: center; gap: 0.125rem; min-width: 0; }
    .slot-name { flex: 1; min-width: 0; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .piece { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 0.125rem 0.25rem; align-items: center; }
    .piece input, .piece select, .wardrobe input { min-width: 0; margin: 0; padding: 0.125rem 0.25rem; border: 1px solid transparent;
      border-radius: var(--radius-sm, 0.375rem); background: transparent; color: var(--foreground, #f4f4f5); font: inherit;
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    .piece select { color: var(--muted-foreground, #a1a1aa); font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .piece select option { background: var(--card, #27272a); color: var(--foreground, #f4f4f5); }
    .piece .where { grid-column: 1 / -1; padding-left: 1rem; color: var(--muted-foreground, #a1a1aa); }
    .piece.state-off .item { color: var(--muted-foreground, #a1a1aa); text-decoration: line-through; }
    .piece input:hover, .piece select:hover, .wardrobe input:hover { border-color: color-mix(in oklab, var(--border, #3f3f46) 60%, transparent); }
    .piece input:focus, .piece select:focus, .wardrobe input:focus { outline: none; border-color: var(--primary, #a78bfa);
      background: color-mix(in oklab, var(--background, #09090b) 40%, transparent); }
    .empty-slot { margin-left: 0.5rem; color: color-mix(in oklab, var(--muted-foreground, #a1a1aa) 70%, transparent); font-weight: 400; }
    .previous { margin: 0; padding: 0.25rem 0.375rem; border-radius: var(--radius-sm, 0.375rem);
      background: color-mix(in oklab, var(--muted, #27272a) 35%, transparent); font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    .small { padding: 0.2rem 0.4rem; font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .small:hover { color: var(--foreground, #f4f4f5); background: color-mix(in oklab, var(--accent, #27272a) 35%, transparent); }
    .wardrobe { border-radius: var(--radius-sm, 0.5rem); padding: 0.375rem 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .wardrobe summary { cursor: pointer; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1));
      font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
    .wardrobe summary:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    .wardrobe-body { display: grid; gap: 0.375rem; padding-top: 0.375rem; }
    .saved-outfit { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto auto; gap: 0.125rem; align-items: center; }
    .saved-outfit .summary { grid-column: 1 / -1; padding: 0 0.25rem; color: var(--muted-foreground, #a1a1aa);
      font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); line-height: 1.35; }
    .outfit-picture { grid-column: 1 / -1; max-width: 6rem; max-height: 6rem; border-radius: var(--radius-sm, 0.375rem); object-fit: cover; }
    .follow { display: flex; gap: 0.375rem; align-items: center; color: var(--muted-foreground, #a1a1aa);
      font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); }
    .saved-form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.125rem 0.25rem; align-items: center; padding: 0 0.25rem;
      font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .saved-form .summary { grid-column: 1 / -1; color: var(--muted-foreground, #a1a1aa);
      font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); line-height: 1.35; }
    .save-outfit { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.25rem; align-items: center; }
    .group-title { color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .saved-pieces { display: flex; flex-wrap: wrap; gap: 0.25rem; align-items: center; }
    .saved-piece { display: inline-flex; align-items: center; border: 1px solid color-mix(in oklab, var(--border, #3f3f46) 90%, transparent); border-radius: 9999px; }
    .saved-piece .chip { border: 0; }
    .saved-piece .icon-button { width: 1.5rem; height: 1.5rem; }
    @media (pointer: coarse) { .saved-piece .icon-button { width: 2.25rem; height: 2.25rem; } }
    .card { display: grid; gap: 0.375rem; padding: 0.25rem; border-radius: var(--radius-sm, 0.5rem);
      border: 1px solid color-mix(in oklab, var(--border, #3f3f46) 55%, transparent); }
    .card-body { display: grid; gap: 0.375rem; }
    .card-head { display: flex; align-items: center; gap: 0.25rem; min-width: 0; }
    .card-toggle { display: flex; align-items: center; justify-content: flex-start; gap: 0.5rem; flex: 1; min-width: 0; min-height: 2.25rem; padding: 0.125rem 0.25rem;
      border: 0; border-radius: var(--radius-sm, 0.375rem); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .card-toggle:hover { background: color-mix(in oklab, var(--accent, #3f3f46) 18%, transparent); }
    .card-toggle .chevron { display: inline-flex; flex: none; opacity: 0.6; color: var(--muted-foreground, #a1a1aa); transition: transform 0.15s cubic-bezier(0.16, 1, 0.3, 1); }
    .card-toggle .chevron svg { width: 11px; height: 11px; }
    .card-toggle .chevron.collapsed { transform: rotate(-90deg); }
    .tag { flex: none; padding: 0.05rem 0.4rem; border-radius: 9999px; color: var(--muted-foreground, #a1a1aa);
      background: color-mix(in oklab, var(--muted, #27272a) 45%, transparent); font-size: calc(0.625rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .away { border-radius: var(--radius-sm, 0.5rem); padding: 0.25rem 0.375rem; }
    .away > summary, .remembered > summary { cursor: pointer; padding: 0.25rem 0.125rem; color: var(--muted-foreground, #a1a1aa);
      font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
    .away > summary:focus-visible, .remembered > summary:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    .away-body, .remembered-body { display: grid; gap: 0.375rem; padding-top: 0.25rem; }
    .remembered { border-radius: var(--radius-sm, 0.5rem); padding: 0.25rem 0.375rem; }
    .memory { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.125rem 0.25rem; align-items: start; padding: 0.25rem 0.375rem;
      border-radius: var(--radius-sm, 0.5rem); background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .memory .memory-name { font-weight: 500; font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); }
    .memory textarea, .memory .note { grid-column: 1 / -1; }
    .off-group { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; }
    .bars { container-type: inline-size; display: grid; gap: 0.25rem; border-radius: var(--radius-sm, 0.5rem); padding: 0.375rem 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .bar { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr) 5.25rem auto; gap: 0.375rem; align-items: center;
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); }
    .bar input[type="range"] { min-width: 0; }
    .bar label { color: var(--muted-foreground, #a1a1aa); }
    .bar input[type="range"] { width: 100%; height: 1.75rem; margin: 0; accent-color: var(--primary, #a78bfa); cursor: pointer; }
    .bar input[type="range"]:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; border-radius: var(--radius-sm, 0.375rem); }
    @media (pointer: coarse) { .bar input[type="range"] { height: 2.25rem; } }
    .bars .note { padding: 0; font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); overflow-wrap: anywhere; }
    .needs summary { cursor: pointer; padding: 0.25rem 0; color: var(--muted-foreground, #a1a1aa);
      font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .needs summary:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    .needs-body { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.375rem 0.5rem; align-items: center; padding-top: 0.25rem;
      font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .needs-body > .note, .needs-body > .wide { grid-column: 1 / -1; }
    .needs-body .wide { display: flex; gap: 0.375rem; align-items: center; }
    .needs-body .unit { display: flex; gap: 0.25rem; align-items: center; color: var(--muted-foreground, #a1a1aa); }
    .needs-body input:not([type="checkbox"]), .needs-body select { min-width: 0; margin: 0; padding: 0.2rem 0.3rem; font: inherit; color: var(--foreground, #f4f4f5);
      border: 1px solid color-mix(in oklab, var(--border, #3f3f46) 80%, transparent); border-radius: var(--radius-sm, 0.375rem);
      background: color-mix(in oklab, var(--background, #09090b) 40%, transparent); }
    .needs-body input[type="number"] { width: 4rem; }
    .needs-body input[type="time"] { justify-self: start; }
    .needs-body input[type="time"] { max-width: 100%; }
    .needs-body input[type="text"], .needs-body select { width: 100%; }
    @container (max-width: 17rem) {
      .bar { grid-template-columns: auto minmax(0, 1fr) auto; row-gap: 0; }
      .bar > span { grid-area: 1 / 2; }
      .bar > button { grid-area: 1 / 3; }
      .bar input[type="range"] { grid-area: 2 / 1 / 3 / 4; }
      .needs-body { grid-template-columns: minmax(0, 1fr); gap: 0.125rem; }
      .needs-body > label { margin-top: 0.25rem; }
    }
    .needs-body select option { background: var(--card, #27272a); color: var(--foreground, #f4f4f5); }
    .needs-body input:focus-visible, .needs-body select:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
  `;

  // ── Sleep and food bars. This part is the same in Modern Persona Tracker and Modern Character Tracker. ──

  const BARS = [
    ["sleep", "Sleep", [["Rested", 76], ["Fine", 41], ["Tired", 21], ["Worn out", 6], ["Exhausted", 0]]],
    ["food", "Food", [["Full", 81], ["Fine", 41], ["Hungry", 21], ["Very hungry", 6], ["Starving", 0]]],
  ];
  const HEARS = [
    ["never", "Nothing, ever"],
    ["bad", "Only when it's bad"],
    ["shows", "When it starts to show"],
  ];

  /**
   * The bars, what the model hears about them and the person's own settings. `bars` is the server's view; `on` holds
   * the callbacks: bar(id, value), lock(id, locked), needs(needs), dirty(isDirty), toggle(open).
   */
  function barsSection({ bars, key, name, shared, head, open, on, iconButton }) {
    const make = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const wrap = make("div", "bars");
    wrap.setAttribute("data-row", "rest");
    wrap.append(head);
    if (!bars) return wrap;
    const idFor = (part) => `bars-${key.replace(/[^a-z0-9-]/giu, "-")}-${part}`;

    for (const [id, label, stages] of BARS) {
      const { value, stage, locked } = bars[id];
      const line = make("div", "bar");
      const title = make("label", "", label);
      title.htmlFor = idFor(id);
      const word = make("span", "", stage);
      const range = make("input");
      Object.assign(range, { type: "range", id: idFor(id), min: "0", max: "100", step: "1", value: String(value) });
      range.setAttribute("data-live", `${key}:${id}`);
      range.setAttribute("aria-label", `${name}: ${label.toLowerCase()}`);
      range.setAttribute("aria-valuetext", `${stage}, ${value} of 100`);
      range.addEventListener("input", () => {
        const now = Number(range.value);
        word.textContent = stages.find(([, from]) => now >= from)[0];
        range.setAttribute("aria-valuetext", `${word.textContent}, ${now} of 100`);
        on.dirty(true);
      });
      range.addEventListener("change", () => on.bar(id, Number(range.value)));
      // Dragged and put back where it was: nothing is saved, so the panel may refresh again.
      range.addEventListener("pointerup", () => setTimeout(() => Number(range.value) === value && on.dirty(false)));
      const lock = iconButton(
        locked ? ICONS.locked : ICONS.unlocked,
        `${locked ? "Unlock" : "Lock"} ${label.toLowerCase()} for ${name}`,
        locked ? "Locked: time and the story don't move this bar" : "Lock so time and the story stop moving this bar",
        () => on.lock(id, !locked),
        locked,
      );
      line.append(title, range, word, lock);
      wrap.append(line);
    }

    const times = [bars.slept && `Slept ${bars.slept}`, bars.ate && `Ate ${bars.ate}`].filter(Boolean).join(" · ");
    if (times) wrap.append(make("p", "note", times));
    else if (!bars.clock) wrap.append(make("p", "note", "No story clock in this chat, so the bars move only when the story shows sleep or food, or when you drag them."));
    const { needs } = bars;
    wrap.append(make("p", "note", bars.heard ? `The model reads: ${name} is ${bars.heard}.` : needs.hears === "never" ? "The model never reads anything about this." : "The model reads nothing about this now."));
    if (!shared) return wrap;

    const details = make("details", "needs");
    details.open = open;
    details.addEventListener("toggle", () => on.toggle(details.open));
    details.append(make("summary", "", "Sleep and food settings"));
    const body = make("div", "needs-body");
    const field = (part, text, control, unit) => {
      const label = make("label", "", text);
      label.htmlFor = control.id = idFor(part);
      const holder = unit ? make("span", "unit") : control;
      if (unit) holder.append(control, document.createTextNode(unit));
      body.append(label, holder);
    };
    const save = (change) => on.needs({ ...needs, ...change });
    const input = (part, props, live) => {
      const control = Object.assign(make("input"), props);
      if (live) control.setAttribute("data-live", `${key}:${part}`);
      else control.addEventListener("input", () => on.dirty(true));
      return control;
    };
    const hours = (part, min, max) => {
      const control = input(part, { type: "number", min: String(min), max: String(max), step: "0.5", value: String(needs[part]) });
      control.addEventListener("change", () => {
        const next = Number(control.value);
        if (control.value === "" || !Number.isFinite(next)) control.value = String(needs[part]);
        else save({ [part]: Math.min(max, Math.max(min, next)) });
      });
      return control;
    };
    field("need-sleep", "Sleep needed", hours("sleep", 2, 14), "hours");
    const bedtime = input("bedtime", { type: "time", value: needs.bedtime });
    bedtime.addEventListener("change", () => bedtime.value && save({ bedtime: bedtime.value }));
    field("bedtime", "Usual bedtime", bedtime);
    field("need-meals", "Hungry after", hours("meals", 2, 24), "hours");
    const shows = input("shows", { type: "text", value: needs.shows, maxLength: 120, placeholder: "goes quiet, denies it" });
    shows.title = "Added to what the model reads when they are tired or hungry";
    shows.addEventListener("change", () => save({ shows: shows.value }));
    field("shows", "How it shows", shows);
    const hears = make("select");
    hears.setAttribute("data-live", `${key}:hears`);
    for (const [value, text] of HEARS) hears.append(Object.assign(make("option", "", text), { value, selected: needs.hears === value }));
    hears.addEventListener("change", () => save({ hears: hears.value }));
    field("hears", "The model reads", hears);
    const normal = make("label", "wide");
    const box = input("offscreen", { type: "checkbox", checked: needs.offScreen }, true);
    box.addEventListener("change", () => save({ offScreen: box.checked }));
    normal.append(box, document.createTextNode("Eats and sleeps normally in time skips"));
    normal.title = "Covers jumps of 4 story hours or more, unless the chat says otherwise, and time spent out of the scene";
    body.append(normal, make("p", "note", shared));
    details.append(body);
    wrap.append(details);
    return wrap;
  }

  class ModernCharacterTrackerElement extends HTMLElement {
    static get observedAttributes() {
      return ["view"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._props = null;
      this._chatId = null;
      this._people = [];
      this._remembered = [];
      this._settings = { off: { card: [], npc: [] } };
      this._presence = "tracker";
      this._queued = [];
      this._rerunning = false;
      this._outfitEdit = null; // key of the person whose outfit is in edit mode
      this._toggled = new Set(); // keys whose card is opened or closed against its default
      this._wardrobeOpen = new Set();
      this._needsOpen = new Set();
      this._barChanges = new Map(); // person key -> bar changes not sent yet
      this._pictures = new Map(); // "characterId:itemId" -> data URL, or a pending promise
      this._collapsed = (() => {
        try {
          return globalThis.localStorage?.getItem(COLLAPSE_KEY) === "1";
        } catch {
          return false;
        }
      })();
      this._status = "idle"; // idle | loading | ready | error
      this._error = "";
      this._saving = false;
      this._dirty = false;
      this._token = 0;
      this._timer = null;
      this._dialog = null;
      this.onCapabilityProps = () => this.syncProps();
      this.onVisibility = () => this.schedulePoll();
    }

    set capabilityProps(value) {
      this._props = value;
      if (this.isConnected) this.syncProps();
    }

    get capabilityProps() {
      return this._props;
    }

    connectedCallback() {
      this.addEventListener("marinara-capability-props", this.onCapabilityProps);
      document.addEventListener("visibilitychange", this.onVisibility);
      this.syncProps();
    }

    disconnectedCallback() {
      this.removeEventListener("marinara-capability-props", this.onCapabilityProps);
      document.removeEventListener("visibilitychange", this.onVisibility);
      this._token += 1;
      clearTimeout(this._timer);
      this.closeDialog(false);
    }

    attributeChangedCallback() {
      if (this.isConnected) this.syncProps();
    }

    syncProps() {
      const chatId = typeof this._props?.chatId === "string" && this._props.chatId ? this._props.chatId : null;
      if (chatId !== this._chatId) {
        this._chatId = chatId;
        this._people = [];
        this._remembered = [];
        this._error = "";
        this._dirty = false;
        this._outfitEdit = null;
        this._toggled.clear();
        this._status = chatId ? "loading" : "idle";
        this.render();
        if (chatId && this.isTrackerView()) void this.load();
      } else {
        this.render();
        if (chatId && this.isTrackerView() && this._status === "loading") void this.load();
      }
    }

    isTrackerView() {
      return this.getAttribute("view") === "tracker";
    }

    schedulePoll() {
      clearTimeout(this._timer);
      if (!this.isConnected || !this._chatId || !this.isTrackerView() || document.hidden) return;
      this._timer = setTimeout(() => void this.load({ quiet: true }), POLL_MS);
    }

    editing() {
      const active = this.shadowRoot.activeElement;
      return Boolean(active && ["TEXTAREA", "INPUT", "SELECT"].includes(active.tagName) && !active.hasAttribute("data-live"));
    }

    applyBody(body) {
      this._people = Array.isArray(body?.people) ? body.people : this._people;
      this._remembered = Array.isArray(body?.remembered) ? body.remembered : this._remembered;
      if (body?.settings?.off) this._settings = body.settings;
      if (typeof body?.presence === "string") this._presence = body.presence;
    }

    async load({ quiet = false } = {}) {
      const chatId = this._chatId;
      if (!chatId) return;
      // Never replace what the user is typing; try again on the next tick.
      if (quiet && (this._saving || this._dirty || this.editing())) return this.schedulePoll();
      const token = ++this._token;
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/state`);
        if (token !== this._token || chatId !== this._chatId) return;
        if (!response.ok) throw new Error(await readError(response, "Could not load the characters"));
        const body = await response.json();
        if (quiet && (this._dirty || this.editing())) return this.schedulePoll();
        const changed =
          JSON.stringify([body?.people, body?.remembered, body?.settings, body?.presence]) !==
            JSON.stringify([this._people, this._remembered, this._settings, this._presence]) || this._status !== "ready";
        this._error = "";
        // Keep the same objects when nothing changed: the controls on screen edit them in place.
        if (!changed) return;
        this.applyBody(body);
        this._status = "ready";
        this.render();
      } catch (error) {
        if (token !== this._token) return;
        if (!quiet || this._status !== "ready") {
          this._status = "error";
          this._error = error instanceof Error ? error.message : String(error);
          this.render();
        }
      } finally {
        if (token === this._token) this.schedulePoll();
      }
    }

    person(key) {
      return this._people.find((entry) => entry.key === key) || null;
    }

    savePerson(person) {
      return this.send(`person:${person.key}`, "person", "PUT", () => ({
        key: person.key,
        name: person.name,
        rows: person.rows.map(({ id, label, value, locked, slots, previous }) =>
          id === "outfit" ? { id, slots, previous } : { id, label, value, locked },
        ),
      }), `Could not save ${person.name}`);
    }

    removePerson(person) {
      return this.send(`person:${person.key}`, "person", "PUT", () => ({ key: person.key, remove: true }), `Could not remove ${person.name}`);
    }

    /** Changes made while a save is on its way add up and go in one request. */
    changeBars(person, change) {
      const waiting = this._barChanges.get(person.key);
      this._barChanges.set(person.key, { ...waiting, ...change, locks: { ...waiting?.locks, ...change.locks } });
      return this.send(`bars:${person.key}`, "bars", "PUT", () => {
        const pending = this._barChanges.get(person.key) ?? {};
        this._barChanges.delete(person.key);
        return { key: person.key, name: person.name, ...pending };
      }, `Could not change the bars of ${person.name}`);
    }

    saveNeeds(person, needs) {
      if (person.bars) person.bars = { ...person.bars, needs };
      return this.send(`needs:${person.key}`, "needs", "PUT", () => ({ key: person.key, needs: person.bars?.needs ?? needs }), "Could not save the sleep and food settings");
    }

    renderBars(person, row) {
      const head = document.createElement("div");
      head.className = "outfit-head";
      const title = document.createElement("span");
      title.className = "label";
      title.textContent = row.label;
      head.append(
        title,
        this.iconButton(ICONS.remove, `Turn off ${row.label} for all characters`, "Turn this row off for every card character in this chat. The bars stop and the model stops reading about them.", () => this.turnOff("card", "rest")),
      );
      return barsSection({
        bars: person.bars,
        key: person.key,
        name: person.name,
        shared: "These settings are shared by every chat with this card.",
        head,
        open: this._needsOpen.has(person.key),
        iconButton: this.iconButton.bind(this),
        on: {
          bar: (id, value) => void this.changeBars(person, { [id]: value }),
          lock: (id, locked) => void this.changeBars(person, { locks: { [id]: locked } }),
          needs: (needs) => void this.saveNeeds(person, needs),
          dirty: (dirty) => (this._dirty = dirty),
          toggle: (open) => (open ? this._needsOpen.add(person.key) : this._needsOpen.delete(person.key)),
        },
      });
    }

    saveSettings() {
      return this.send("settings", "settings", "PUT", () => ({ off: this._settings.off, followCardOutfit: this._settings.followCardOutfit !== false }), "Could not save the settings");
    }

    saveWardrobe(person) {
      return this.send(`wardrobe:${person.key}`, "wardrobe", "PUT", () => ({ characterId: person.characterId, wardrobe: person.wardrobe }), "Could not save the wardrobe");
    }

    wear(person, outfitId) {
      return this.send(`wear:${person.key}`, "wear", "POST", () => ({ key: person.key, outfitId }), "Could not put the outfit on");
    }

    changeForm(person, formId) {
      return this.send(`form:${person.key}`, "form", "POST", () => ({ key: person.key, formId }), "Could not change the form");
    }

    saveMemory(key, change) {
      return this.send(`memory:${key}`, "memory", "PUT", () => ({ key, ...change }), "Could not save the remembered NPC");
    }

    /**
     * Every write returns the whole panel state. A write asked for while another is in flight waits for it; one for
     * the same target replaces the waiting one, and its payload is built when it is sent, so it carries every edit.
     */
    async send(id, path, method, buildPayload, failure) {
      const chatId = this._chatId;
      if (!chatId) return;
      if (this._saving) {
        this._queued = this._queued.filter((entry) => entry.id !== id);
        this._queued.push({ id, path, method, buildPayload, failure });
        return;
      }
      const payload = buildPayload();
      this._saving = true;
      this._token += 1; // Drop any poll already in flight.
      this.renderMessages();
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/${path}`, { method, body: payload });
        if (!response.ok) throw new Error(await readError(response, failure));
        const body = await response.json();
        if (chatId !== this._chatId) return;
        this._error = "";
        // While a field has focus its controls still edit the objects on screen, so keep them; the field's own
        // change event saves again, and that reply replaces them.
        if (!this._queued.length) {
          if (!this.editing()) this.applyBody(body);
          this._dirty = false;
        }
      } catch (error) {
        this._error = error instanceof Error ? error.message : String(error);
      } finally {
        this._saving = false;
        const next = this._queued.shift();
        if (next) void this.send(next.id, next.path, next.method, next.buildPayload, next.failure);
        else if (!this.editing()) this.render();
        else this.renderMessages();
        this.schedulePoll();
      }
    }

    render() {
      const restoreScroll = keepScroll(this);
      // Sliders and switches save at once, so the panel is redrawn under them: keep the keyboard where it was.
      const live = this.shadowRoot.activeElement?.getAttribute("data-live");
      try {
        this.renderNow();
        if (live) this.shadowRoot.querySelector(`[data-live="${CSS.escape(live)}"]`)?.focus({ preventScroll: true });
      } finally {
        restoreScroll();
      }
    }

    renderNow() {
      const view = this.getAttribute("view");
      if (view === "toolbar") {
        this.renderToolbar();
        return;
      }
      this.closeDialog(false);
      this.replaceChildren();
      const root = this.shadowRoot;
      root.innerHTML = "";
      const style = document.createElement("style");
      style.textContent = STYLE;
      const body = document.createElement("div");
      body.className = "body";
      root.append(style, body);

      if (view !== "tracker" || !this._chatId) return;
      body.append(this.renderSectionHead());
      if (this._collapsed) {
        if (this._rerunning) body.append(this.note("Rerunning the character tracker…"));
        else if (this._error) body.append(this.message("error", this._error));
        return;
      }
      if (this._status === "loading") {
        body.append(this.note("Loading…"));
        return;
      }
      if (this._status === "error" && this._people.length === 0) {
        body.append(this.message("error", this._error));
        return;
      }

      const here = this._people.filter((person) => person.here);
      const away = this._people.filter((person) => !person.here);
      if (this._people.length === 0) body.append(this.note("No characters yet. Card characters of this chat and NPCs appear once the story brings them in."));
      else if (here.length === 0) body.append(this.note("Nobody is in the scene right now."));
      for (const person of here) body.append(this.renderPerson(person));
      if (away.length) {
        const details = document.createElement("details");
        details.className = "away";
        details.open = this._toggled.has("away");
        details.addEventListener("toggle", () => {
          if (details.open) this._toggled.add("away");
          else this._toggled.delete("away");
        });
        const summary = document.createElement("summary");
        summary.textContent = `Not here (${away.length})`;
        const list = document.createElement("div");
        list.className = "away-body";
        for (const person of away) list.append(this.renderPerson(person));
        details.append(summary, list);
        body.append(details);
      }
      if (this._remembered.length) body.append(this.renderRemembered());
      const off = this.renderOffRows();
      if (off) body.append(off);
      const messages = document.createElement("div");
      messages.className = "messages";
      body.append(messages);
      this.renderMessages();
    }

    renderMessages() {
      const slot = this.shadowRoot.querySelector(".messages");
      if (!slot) return;
      slot.innerHTML = "";
      if (this._error) slot.append(this.message("error", this._error));
      else if (this._rerunning) slot.append(this.note("Rerunning the character tracker…"));
      else if (this._saving) slot.append(this.note("Saving…"));
    }

    /** A card is open by default when the person is in the scene; the user's choice flips that. */
    isOpen(person) {
      return person.here !== this._toggled.has(person.key);
    }

    renderPerson(person) {
      const card = document.createElement("div");
      card.className = "card";
      card.setAttribute("data-person", person.key);
      const open = this.isOpen(person);
      const head = document.createElement("div");
      head.className = "card-head";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "card-toggle";
      toggle.setAttribute("aria-expanded", String(open));
      toggle.innerHTML = `<span class="chevron${open ? "" : " collapsed"}">${ICONS.chevron}</span>`;
      toggle.append(this.renderAvatar(person.avatar));
      const name = document.createElement("span");
      name.className = "persona-name";
      name.textContent = person.name;
      toggle.append(name);
      if (person.kind === "npc") {
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = "NPC";
        toggle.append(tag);
      }
      toggle.addEventListener("click", () => {
        if (this._toggled.has(person.key)) this._toggled.delete(person.key);
        else this._toggled.add(person.key);
        this.render();
        this.shadowRoot.querySelector(`[data-person="${CSS.escape(person.key)}"] .card-toggle`)?.focus();
      });
      head.append(toggle);
      if (person.kind === "npc") {
        head.append(
          this.iconButton(ICONS.remove, `Stop tracking ${person.name} in this chat`, "Stop tracking this NPC in this chat. The story still remembers their looks.", () => {
            if (!globalThis.confirm?.(`Stop tracking ${person.name} in this chat? Their rows are cleared; the story still remembers their looks.`)) return;
            this._people = this._people.filter((entry) => entry !== person);
            this.render();
            void this.removePerson(person);
          }),
        );
      }
      card.append(head);
      if (!open) return card;

      const body = document.createElement("div");
      body.className = "card-body";
      if (person.kind === "npc") body.append(this.renderLooks(person));
      for (const row of person.rows) body.append(row.id === "outfit" ? this.renderOutfit(person, row) : row.id === "rest" ? this.renderBars(person, row) : this.renderRow(person, row));
      const add = document.createElement("button");
      add.type = "button";
      add.className = "add";
      add.innerHTML = `${ICONS.add}<span>Add row</span>`;
      add.disabled = person.rows.length >= LIMITS.rows;
      add.addEventListener("click", () => {
        const row = { id: newRowId(), label: "New row", value: "", owner: "user", locked: false };
        person.rows = [...person.rows, row];
        this._dirty = true;
        this.render();
        const input = this.shadowRoot.querySelector(`[data-person="${CSS.escape(person.key)}"] [data-row="${row.id}"] .label-input`);
        input?.focus();
        input?.select();
      });
      body.append(add);
      if (person.kind === "card" && person.wardrobe) body.append(this.renderWardrobe(person));
      card.append(body);
      return card;
    }

    renderAvatar(avatar) {
      const frame = document.createElement("span");
      frame.className = "avatar";
      if (avatar?.url) {
        const img = document.createElement("img");
        img.alt = "";
        img.decoding = "async";
        img.src = avatar.url;
        Object.assign(img.style, avatarCropStyle(avatar.crop));
        img.addEventListener("error", () => {
          img.remove();
          frame.classList.add("empty");
          frame.innerHTML = ICONS.person;
        });
        frame.append(img);
      } else {
        frame.classList.add("empty");
        frame.innerHTML = ICONS.person;
      }
      return frame;
    }

    /** An NPC's lasting looks, remembered by the story so they stay the same if the NPC comes back. */
    renderLooks(person) {
      const wrap = document.createElement("div");
      wrap.className = "row";
      const id = `looks-${person.key.replace(/[^a-z0-9-]/giu, "-")}`;
      const label = document.createElement("label");
      label.className = "label";
      label.htmlFor = id;
      label.textContent = "Looks (remembered)";
      const value = this.textArea(person.looks || "", LIMITS.looks, "Not established", `${person.name} looks`, (text) => {
        person.looks = text;
      });
      value.id = id;
      value.style.gridColumn = "1 / -1";
      value.title = "Face, hair, build and the like. The story remembers it, so the NPC looks the same if they come back.";
      value.addEventListener("change", () => void this.saveMemory(person.key, { looks: person.looks, name: person.name }));
      wrap.append(label, value);
      return wrap;
    }

    textArea(text, maxLength, placeholder, ariaLabel, onInput) {
      const value = document.createElement("textarea");
      value.rows = 1;
      value.value = text;
      value.maxLength = maxLength;
      value.placeholder = placeholder;
      value.setAttribute("aria-label", ariaLabel);
      const grow = () => {
        value.style.height = "auto";
        value.style.height = `${value.scrollHeight}px`;
      };
      value.addEventListener("input", () => {
        onInput(value.value);
        this._dirty = true;
        grow();
      });
      value.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          value.blur();
        }
      });
      requestAnimationFrame(grow);
      return value;
    }

    renderRow(person, row) {
      const wrap = document.createElement("div");
      wrap.className = `row${row.locked ? " locked" : ""}`;
      wrap.setAttribute("data-row", row.id);
      const valueId = `value-${person.key.replace(/[^a-z0-9-]/giu, "-")}-${row.id}`;

      if (row.owner === "agent") {
        const label = document.createElement("label");
        label.className = "label";
        label.htmlFor = valueId;
        label.textContent = row.id === "thoughts" ? "Thoughts (private)" : row.label;
        wrap.append(label);
      } else {
        const label = document.createElement("input");
        label.className = "label-input";
        label.type = "text";
        label.value = row.label;
        label.maxLength = LIMITS.label;
        label.setAttribute("aria-label", "Row name");
        label.addEventListener("input", () => {
          row.label = label.value;
          this._dirty = true;
        });
        label.addEventListener("change", () => {
          row.label = label.value.trim() || "Untitled";
          void this.savePerson(person);
        });
        wrap.append(label);
      }

      const value = this.textArea(
        row.value,
        row.id === "thoughts" ? LIMITS.thoughts : LIMITS.value,
        row.owner === "agent" ? "Not established" : "Value",
        `${person.name} ${row.label}`,
        (text) => {
          row.value = text;
        },
      );
      value.id = valueId;
      value.addEventListener("change", () => void this.savePerson(person));

      const lock = this.iconButton(
        row.locked ? ICONS.locked : ICONS.unlocked,
        row.locked ? `Unlock ${row.label}` : `Lock ${row.label}`,
        row.locked ? "Locked: the tracker won't change this row" : row.owner === "agent" ? "Lock so the tracker stops changing this row" : "Lock this row",
        () => {
          row.locked = !row.locked;
          this._dirty = true;
          this.render();
          void this.savePerson(person);
        },
        row.locked,
      );

      const remove = this.iconButton(
        ICONS.remove,
        row.owner === "agent" ? `Turn off ${row.label} for all ${kindName(person.kind)}` : `Delete ${row.label}`,
        row.owner === "agent"
          ? `Turn this row off for every ${person.kind === "npc" ? "NPC" : "card character"} in this chat. The tracker stops filling it and the model stops seeing it.`
          : "Delete this row",
        () => {
          if (row.owner === "agent") return this.turnOff(person.kind, row.id);
          person.rows = person.rows.filter((entry) => entry !== row);
          this._dirty = true;
          this.render();
          void this.savePerson(person);
        },
      );
      wrap.append(value, lock, remove);
      return wrap;
    }

    turnOff(kind, rowId) {
      const label = ROW_LABELS.get(rowId);
      if (!globalThis.confirm?.(`Turn ${label} off for every ${kind === "npc" ? "NPC" : "card character"} in this chat? Turn it back on below.`)) return;
      const off = this._settings.off[kind] ?? [];
      if (!off.includes(rowId)) this._settings.off[kind] = [...off, rowId];
      for (const person of this._people) if (person.kind === kind) person.rows = person.rows.filter((row) => row.owner !== "agent" || row.id !== rowId);
      if (rowId === "outfit") this._outfitEdit = null;
      this.render();
      void this.saveSettings();
    }

    /** The rows turned off, for card characters and for NPCs, ready to turn back on. */
    renderOffRows() {
      // Minor NPCs have no sleep and food bars, so there is nothing to turn on for them.
      const offFor = (kind) => (this._settings.off[kind] ?? []).filter((id) => kind === "card" || id !== "rest");
      const groups = [
        ["card", "Off for characters:"],
        ["npc", "Off for NPCs:"],
      ].filter(([kind]) => offFor(kind).length);
      if (groups.length === 0) return null;
      const tray = document.createElement("div");
      tray.className = "off-rows";
      tray.setAttribute("role", "group");
      tray.setAttribute("aria-label", "Rows turned off");
      for (const [kind, text] of groups) {
        const group = document.createElement("div");
        group.className = "off-group";
        const title = document.createElement("span");
        title.className = "off-title";
        title.textContent = text;
        group.append(title);
        for (const rowId of offFor(kind)) {
          const label = ROW_LABELS.get(rowId) || rowId;
          const on = document.createElement("button");
          on.type = "button";
          on.className = "chip";
          on.innerHTML = `${ICONS.add}<span></span>`;
          on.querySelector("span").textContent = label;
          on.setAttribute("aria-label", `Turn ${label} back on for ${kindName(kind)}`);
          on.title = "Turn this row back on. The tracker fills it when the story gives evidence.";
          on.addEventListener("click", () => {
            this._settings.off[kind] = this._settings.off[kind].filter((id) => id !== rowId);
            this.render();
            void this.saveSettings();
          });
          group.append(on);
        }
        tray.append(group);
      }
      return tray;
    }

    /** NPCs this story met who aren't tracked in this chat. */
    renderRemembered() {
      const details = document.createElement("details");
      details.className = "remembered";
      details.open = this._toggled.has("remembered");
      details.addEventListener("toggle", () => {
        if (details.open) this._toggled.add("remembered");
        else this._toggled.delete("remembered");
      });
      const summary = document.createElement("summary");
      summary.textContent = `Remembered NPCs (${this._remembered.length})`;
      const list = document.createElement("div");
      list.className = "remembered-body";
      list.append(this.note("NPCs met earlier in this story. When one is named again, the model gets their looks, so they come back the same."));
      for (const entry of this._remembered) {
        const line = document.createElement("div");
        line.className = "memory";
        const name = document.createElement("span");
        name.className = "memory-name";
        name.textContent = entry.name;
        const forget = this.iconButton(ICONS.remove, `Forget ${entry.name}`, "Forget this NPC in every chat of this story", () => {
          if (!globalThis.confirm?.(`Forget ${entry.name}? Every chat of this story loses what it remembered about them.`)) return;
          this._remembered = this._remembered.filter((other) => other !== entry);
          this.render();
          void this.saveMemory(entry.key, { forget: true });
        });
        const looks = this.textArea(entry.looks || "", LIMITS.looks, "Looks not established", `${entry.name} looks`, (text) => {
          entry.looks = text;
        });
        looks.addEventListener("change", () => void this.saveMemory(entry.key, { looks: entry.looks, name: entry.name }));
        line.append(name, forget, looks);
        if (entry.outfit) line.append(this.note(`Last seen wearing: ${entry.outfit}`));
        list.append(line);
      }
      details.append(summary, list);
      return details;
    }

    /** Header like the built-in tracker sections: the chevron, icon and title toggle collapse; the rerun sits beside it. */
    renderSectionHead() {
      const collapsed = this._collapsed;
      const head = document.createElement("button");
      head.type = "button";
      head.className = "section-head";
      head.setAttribute("aria-expanded", String(!collapsed));
      head.title = `${collapsed ? "Expand" : "Collapse"} Characters`;
      head.innerHTML = `<span class="chevron${collapsed ? " collapsed" : ""}">${ICONS.chevron}</span><span class="section-icon">${ICONS.people}</span><span class="section-title">Characters (Modern)</span>`;
      head.addEventListener("click", () => {
        this._collapsed = !collapsed;
        try {
          globalThis.localStorage?.setItem(COLLAPSE_KEY, this._collapsed ? "1" : "0");
        } catch {
          // Storage can be blocked; the section still toggles for this session.
        }
        this.render();
        this.shadowRoot.querySelector(".section-head")?.focus();
      });
      const rerun = this.iconButton(
        ICONS.rerun,
        this._rerunning ? "Rerunning the character tracker" : "Rerun the character tracker",
        this._rerunning ? "Rerunning…" : "Rerun only the Modern Character Tracker on the latest message",
        () => void this.rerun(),
      );
      rerun.classList.add("rerun");
      if (this._rerunning) rerun.classList.add("spinning");
      rerun.disabled = this._rerunning || !this._chatId;
      const bar = document.createElement("div");
      bar.className = "section-bar";
      bar.append(head, rerun);
      return bar;
    }

    /** Ask the Engine to run this package's agent again on the latest message, the same request as its own tracker rerun. */
    async rerun() {
      const chatId = this._chatId;
      if (!chatId || this._rerunning) return;
      this._rerunning = true;
      this._error = "";
      this.render();
      try {
        const response = await apiFetch("/api/generate/retry-agents", { method: "POST", body: { chatId, agentTypes: [PACKAGE_ID] } });
        if (!response.ok) throw new Error(await readError(response, "The rerun failed"));
        const text = await response.text();
        let failure = "";
        for (const line of text.split("\n")) {
          if (!line.startsWith("data:")) continue;
          let event;
          try {
            event = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (event?.type === "error") failure = typeof event.data === "string" ? event.data : "The rerun failed.";
          else if (event?.type === "agent_error") failure = event.data?.error || "The character tracker's run failed.";
        }
        if (failure) throw new Error(failure);
      } catch (error) {
        this._error = error instanceof Error ? error.message : String(error);
      } finally {
        this._rerunning = false;
        if (chatId === this._chatId) {
          const message = this._error;
          await this.load({ quiet: true });
          if (message && !this._error) this._error = message;
          this.render();
        }
      }
    }

    iconButton(iconHtml, label, title, onClick, pressed = null) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "icon-button";
      button.innerHTML = iconHtml;
      button.setAttribute("aria-label", label);
      button.title = title;
      if (pressed !== null) button.setAttribute("aria-pressed", String(pressed));
      button.addEventListener("click", onClick);
      return button;
    }

    textButton(text, title, onClick) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "small";
      button.textContent = text;
      button.title = title;
      button.addEventListener("click", onClick);
      return button;
    }

    showError(text) {
      this._error = text;
      this.renderMessages();
    }

    /** The outfit row: a short list by slot, with editing behind the pencil. */
    renderOutfit(person, row) {
      const wrap = document.createElement("div");
      wrap.className = "outfit";
      wrap.setAttribute("data-row", row.id);
      const head = document.createElement("div");
      head.className = "outfit-head";
      const title = document.createElement("span");
      title.className = "label";
      title.textContent = row.label;
      const editing = this._outfitEdit === person.key;
      const pencil = this.iconButton(
        ICONS.pencil,
        editing ? `Done editing ${person.name}'s outfit` : `Edit ${person.name}'s outfit`,
        editing ? "Done" : "Edit the outfit",
        () => {
          this._outfitEdit = editing ? null : person.key;
          this.render();
          this.shadowRoot.querySelector(`[data-person="${CSS.escape(person.key)}"] [data-row="outfit"] .outfit-head .icon-button:last-child`)?.focus();
        },
        editing,
      );
      head.append(title);
      // The turn-off button sits left of the pencil, so the pencil never moves.
      if (editing) {
        head.append(
          this.iconButton(ICONS.remove, `Turn off Outfit for all ${kindName(person.kind)}`, "Turn the outfit off for everyone of this kind in this chat.", () =>
            this.turnOff(person.kind, "outfit"),
          ),
        );
      }
      head.append(pencil);
      wrap.append(head);

      if (row.previous) {
        const previous = document.createElement("p");
        previous.className = "previous";
        previous.textContent = `Not sorted into slots yet: ${row.previous.replace(/[.\s]+$/u, "")}. The tracker sorts it into slots on its next turn, or fill them in yourself. `;
        if (editing) {
          previous.append(
            this.textButton("Dismiss", "Forget this text and keep only the slots", () => {
              row.previous = "";
              this._dirty = true;
              this.render();
              void this.savePerson(person);
            }),
          );
        }
        wrap.append(previous);
      }
      if (!editing) {
        wrap.append(this.renderWorn(row));
        return wrap;
      }
      const offSlots = [];
      for (const [id, label] of SLOTS) {
        const slot = row.slots?.[id];
        if (!slot) continue;
        if (slot.off) offSlots.push([label, slot]);
        else wrap.append(this.renderSlot(person, id, label, slot));
      }
      if (offSlots.length > 0) {
        const tray = document.createElement("div");
        tray.className = "off-rows";
        tray.setAttribute("role", "group");
        tray.setAttribute("aria-label", "Clothing slots turned off");
        const trayTitle = document.createElement("span");
        trayTitle.className = "off-title";
        trayTitle.textContent = "Slots off:";
        tray.append(trayTitle);
        for (const [label, slot] of offSlots) {
          const on = document.createElement("button");
          on.type = "button";
          on.className = "chip";
          on.innerHTML = `${ICONS.add}<span></span>`;
          on.querySelector("span").textContent = label;
          on.setAttribute("aria-label", `Turn ${label} back on`);
          on.title = "Turn this slot back on. The tracker fills it when the story gives evidence.";
          on.addEventListener("click", () => {
            slot.off = false;
            this._dirty = true;
            this.render();
            void this.savePerson(person);
          });
          tray.append(on);
        }
        wrap.append(tray);
      }
      return wrap;
    }

    renderWorn(row) {
      const list = document.createElement("div");
      list.className = "worn";
      for (const [id, label] of SLOTS) {
        const slot = row.slots?.[id];
        if (!slot || slot.off || slot.pieces.length === 0) continue;
        const name = document.createElement("span");
        name.className = "slot-name";
        name.textContent = label;
        if (slot.locked) {
          const lock = document.createElement("span");
          lock.innerHTML = ICONS.locked;
          lock.title = "Locked: the tracker won't change this slot";
          lock.setAttribute("role", "img");
          lock.setAttribute("aria-label", "locked");
          name.append(lock);
        }
        const pieces = document.createElement("span");
        pieces.className = "pieces";
        slot.pieces.forEach((piece, index) => {
          if (index) pieces.append(", ");
          const text = document.createElement("span");
          text.textContent = piece.item;
          if (piece.state !== "on") {
            text.className = piece.state === "off" ? "piece-off" : "";
            const detail = document.createElement("span");
            detail.className = "piece-state";
            detail.textContent = ` · ${piece.state}${piece.where ? ` (${piece.where})` : ""}`;
            text.append(detail);
          }
          pieces.append(text);
        });
        list.append(name, pieces);
      }
      if (!list.childElementCount) {
        if (row.previous) return document.createElement("span");
        return this.note("Not established. The tracker fills it once the story shows clothes, or select the pencil.");
      }
      return list;
    }

    renderSlot(person, id, label, slot) {
      const block = document.createElement("div");
      block.className = `slot${slot.locked ? " locked" : ""}`;
      block.setAttribute("data-slot", id);
      const head = document.createElement("div");
      head.className = "slot-head";
      const name = document.createElement("span");
      name.className = "slot-name";
      name.textContent = label;
      const add = this.iconButton(ICONS.add, `Add a piece to ${label}`, `Add a piece to ${label}`, () => {
        slot.pieces.push({ item: "", state: "on", where: "" });
        this._dirty = true;
        this.render();
        const inputs = this.shadowRoot.querySelectorAll(`[data-person="${CSS.escape(person.key)}"] [data-slot="${id}"] .item`);
        inputs[inputs.length - 1]?.focus();
      });
      add.disabled = slot.pieces.length >= LIMITS.pieces;
      const lock = this.iconButton(
        slot.locked ? ICONS.locked : ICONS.unlocked,
        slot.locked ? `Unlock ${label}` : `Lock ${label}`,
        slot.locked ? "Locked: the tracker won't change this slot" : "Lock so the tracker stops changing this slot",
        () => {
          slot.locked = !slot.locked;
          this._dirty = true;
          this.render();
          void this.savePerson(person);
        },
        slot.locked,
      );
      const off = this.iconButton(ICONS.remove, `Turn off ${label}`, `Turn this slot off for ${person.name}. The tracker stops filling it.`, () => {
        if (slot.pieces.length && !globalThis.confirm?.(`Turn ${label} off for ${person.name}? Its pieces are cleared.`)) return;
        slot.off = true;
        slot.locked = false;
        slot.pieces = [];
        this._dirty = true;
        this.render();
        void this.savePerson(person);
      });
      head.append(name, add, lock, off);
      block.append(head);
      if (slot.pieces.length === 0) {
        const empty = document.createElement("span");
        empty.className = "empty-slot";
        empty.textContent = "Not established";
        name.append(empty);
      }
      slot.pieces.forEach((piece, index) => block.append(this.renderPiece(person, slot, id, label, piece, index)));
      return block;
    }

    renderPiece(person, slot, slotId, slotLabel, piece, index) {
      const line = document.createElement("div");
      line.className = `piece state-${piece.state.replace(/\s+/gu, "-")}`;
      const item = document.createElement("input");
      item.type = "text";
      item.className = "item";
      item.value = piece.item;
      item.maxLength = LIMITS.item;
      item.placeholder = "Piece, e.g. White shirt";
      item.title = 'For a choice, write "White shirt / Light blue shirt" and save the outfit. The tracker picks one each time it goes on.';
      item.setAttribute("aria-label", `${slotLabel} piece ${index + 1}`);
      item.addEventListener("input", () => {
        piece.item = item.value;
        this._dirty = true;
      });
      item.addEventListener("change", () => void this.savePerson(person));
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          item.blur();
        }
      });

      const state = document.createElement("select");
      state.setAttribute("aria-label", `State of ${piece.item || "piece"}`);
      for (const value of PIECE_STATES) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        option.selected = value === piece.state;
        state.append(option);
      }
      state.addEventListener("change", () => {
        piece.state = state.value;
        if (piece.state === "on") piece.where = "";
        this._dirty = true;
        this.render();
        void this.savePerson(person);
        if (piece.state !== "on") this.shadowRoot.querySelectorAll(`[data-person="${CSS.escape(person.key)}"] [data-slot="${slotId}"] .where`)[index]?.focus();
      });

      line.append(item, state);
      if (person.kind === "card") {
        const keep = this.iconButton(ICONS.save, `Save ${piece.item || "piece"} to ${person.name}'s wardrobe`, "Save this piece to the wardrobe, to put on again in any chat", () =>
          this.savePiece(person, slotId, piece.item),
        );
        keep.disabled = !person.wardrobe || !piece.item.trim();
        line.append(keep);
      }
      const remove = this.iconButton(ICONS.remove, `Remove ${piece.item || "piece"}`, "Remove this piece", () => {
        slot.pieces.splice(index, 1);
        this._dirty = true;
        this.render();
        void this.savePerson(person);
      });
      line.append(remove);
      if (person.kind !== "card") line.style.gridTemplateColumns = "minmax(0, 1fr) auto auto";

      if (piece.state !== "on") {
        const where = document.createElement("input");
        where.type = "text";
        where.className = "where";
        where.value = piece.where;
        where.maxLength = LIMITS.where;
        where.placeholder = piece.state === "off" ? "Left where? e.g. on the hall peg" : "Detail (optional)";
        where.setAttribute("aria-label", `Where ${piece.item || "the piece"} is`);
        where.addEventListener("input", () => {
          piece.where = where.value;
          this._dirty = true;
        });
        where.addEventListener("change", () => void this.savePerson(person));
        where.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            where.blur();
          }
        });
        line.append(where);
      }
      return line;
    }

    outfitRow(person) {
      return person.rows.find((row) => row.id === "outfit") || null;
    }

    savePiece(person, slotId, text) {
      const item = text.trim();
      if (!person.wardrobe || !item) return;
      const pieces = person.wardrobe.pieces;
      if (pieces.some((piece) => piece.slot === slotId && piece.item.toLowerCase() === item.toLowerCase())) {
        this.showError(`${item} is already in ${person.name}'s wardrobe.`);
        return;
      }
      if (pieces.length >= LIMITS.savedPieces) {
        this.showError(`A wardrobe can keep at most ${LIMITS.savedPieces} pieces.`);
        return;
      }
      person.wardrobe = { ...person.wardrobe, pieces: [...pieces, { id: newWardrobeId(), slot: slotId, item }] };
      this._wardrobeOpen.add(person.key);
      this.render();
      void this.saveWardrobe(person);
    }

    /** Saved outfits and pieces for one card character, shared by every chat with that card. */
    /** The chat-wide switch: does the story change the card's worn outfit? */
    followToggle(person) {
      const label = document.createElement("label");
      label.className = "follow";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = this._settings.followCardOutfit !== false;
      box.addEventListener("change", () => {
        this._settings = { ...this._settings, followCardOutfit: box.checked };
        void this.saveSettings();
      });
      label.append(box, document.createTextNode(` Change the card's outfit or form when the story does (all characters in this chat)`));
      label.title = `Pictures, the avatar and sprites follow ${person.name}'s card outfit and form`;
      return label;
    }

    /** An outfit's first card picture, read once per panel. */
    picture(person, saved) {
      const image = document.createElement("img");
      image.className = "outfit-picture";
      image.alt = `${saved.name}`;
      const key = `${person.characterId}:${saved.cardItemId}`;
      const show = (url) => {
        if (typeof url === "string" && url) image.src = url;
        else image.remove();
      };
      const cached = this._pictures.get(key);
      if (typeof cached === "string") show(cached);
      else {
        const pending =
          cached ??
          apiFetch(`${API_ROOT}/${encodeURIComponent(this._chatId)}/wardrobe-picture?characterId=${encodeURIComponent(person.characterId)}&itemId=${encodeURIComponent(saved.cardItemId)}&index=0`)
            .then((response) => (response.ok ? response.json() : null))
            .then((body) => {
              const url = typeof body?.dataUrl === "string" && body.dataUrl.startsWith("data:image/") ? body.dataUrl : "";
              this._pictures.set(key, url);
              return url;
            })
            .catch(() => "");
        this._pictures.set(key, pending);
        pending.then(show);
      }
      return image;
    }

    renderWardrobe(person) {
      const wardrobe = person.wardrobe;
      const details = document.createElement("details");
      details.className = "wardrobe";
      details.open = this._wardrobeOpen.has(person.key);
      details.addEventListener("toggle", () => {
        if (details.open) this._wardrobeOpen.add(person.key);
        else this._wardrobeOpen.delete(person.key);
      });
      const summary = document.createElement("summary");
      const count = wardrobe.outfits.length + wardrobe.pieces.length;
      summary.textContent = count ? `Wardrobe (${count})` : "Wardrobe";
      details.append(summary);
      const body = document.createElement("div");
      body.className = "wardrobe-body";
      details.append(body);
      const outfit = this.outfitRow(person);
      const canDress = Boolean(outfit);
      const onCard = wardrobe.card === true;

      if (onCard) {
        body.append(this.note(`Saved outfits are ${person.name}'s card Wardrobe. Add pictures, descriptions and sprite folders in the card editor; delete outfits there too.`));
        body.append(this.followToggle(person));
      } else if (count === 0) {
        body.append(
          this.note(`Save what ${person.name} wears now as a named outfit, or save single pieces with the bookmark button. The tracker puts saved outfits on when the story says so, in every chat with ${person.name}.`),
        );
      }

      for (const saved of wardrobe.outfits) {
        const line = document.createElement("div");
        line.className = "saved-outfit";
        const name = document.createElement("input");
        name.type = "text";
        name.value = saved.name;
        name.maxLength = LIMITS.outfitName;
        name.setAttribute("aria-label", "Outfit name");
        name.addEventListener("input", () => {
          this._dirty = true;
        });
        name.addEventListener("change", () => {
          const next = name.value.trim();
          const taken = wardrobe.outfits.some((other) => other !== saved && other.name.toLowerCase() === next.toLowerCase());
          if (!next || taken) {
            name.value = saved.name;
            this._dirty = false;
            if (taken) this.showError(`Another outfit is already called ${next}.`);
            return;
          }
          saved.name = next;
          void this.saveWardrobe(person);
        });
        name.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            name.blur();
          }
        });
        const wear = this.textButton("Wear", "Put this outfit on now. Pieces left somewhere stay where they are. If it offers a choice, press again for another pick.", () => void this.wear(person, saved.id));
        wear.disabled = !canDress;
        const star = this.iconButton(
          ICONS.star,
          saved.isDefault ? `${saved.name} is the default outfit` : `Make ${saved.name} the default outfit`,
          "Default outfit: worn when a chat starts and the story hasn't shown any clothes",
          () => {
            const make = !saved.isDefault;
            for (const other of wardrobe.outfits) other.isDefault = false;
            saved.isDefault = make;
            this.render();
            void this.saveWardrobe(person);
          },
          saved.isDefault,
        );
        star.classList.add("star");
        const replace = this.iconButton(ICONS.refresh, `Replace ${saved.name} with the current outfit`, `Replace this saved outfit with what ${person.name} wears now`, () => {
          const slots = this.currentWornSlots(person);
          if (!slots) return this.showError("Nothing is worn right now, so there is nothing to save.");
          if (!globalThis.confirm?.(`Replace the saved outfit "${saved.name}" with what ${person.name} wears now?`)) return;
          saved.slots = slots;
          this.render();
          void this.saveWardrobe(person);
        });
        replace.disabled = !canDress;
        const remove = saved.cardItemId
          ? document.createElement("span")
          : this.iconButton(ICONS.remove, `Delete ${saved.name}`, "Delete this saved outfit", () => {
              if (!globalThis.confirm?.(`Delete the saved outfit "${saved.name}"? Every chat with ${person.name} loses it.`)) return;
              wardrobe.outfits = wardrobe.outfits.filter((other) => other !== saved);
              this.render();
              void this.saveWardrobe(person);
            });
        const pieces = document.createElement("div");
        pieces.className = "summary";
        const sorted = SLOTS.filter(([id]) => saved.slots?.[id]?.length)
          .map(([id, label]) => `${label}: ${saved.slots[id].map((piece) => piece.item).join(", ")}`)
          .join(" · ");
        pieces.textContent = [saved.worn ? "Worn in this chat" : "", sorted || (saved.text ? `${saved.text} (sorted into slots after it's first worn)` : "No pieces")].filter(Boolean).join(" · ");
        line.append(name, wear, star, replace, remove, pieces);
        if (saved.cardItemId && saved.pictures > 0) line.append(this.picture(person, saved));
        body.append(line);
      }

      if (onCard && wardrobe.forms?.length) {
        const title = document.createElement("span");
        title.className = "group-title";
        title.textContent = "Forms";
        body.append(title);
        for (const saved of wardrobe.forms) {
          const current = saved.id === wardrobe.formId;
          const line = document.createElement("div");
          line.className = "saved-form";
          const name = document.createElement("span");
          name.textContent = saved.name;
          const change = this.textButton(
            current ? "Change back" : "Change",
            current ? "Back to the usual self in this chat" : `Change ${person.name} into this form in this chat`,
            () => void this.changeForm(person, current ? null : saved.id),
          );
          const about = document.createElement("div");
          about.className = "summary";
          about.textContent = [current ? "Current form in this chat" : "", saved.summary].filter(Boolean).join(" · ");
          line.append(name, change, about);
          if (saved.pictures > 0) line.append(this.picture(person, { name: saved.name, cardItemId: saved.id }));
          body.append(line);
        }
      }

      const form = document.createElement("form");
      form.className = "save-outfit";
      const newName = document.createElement("input");
      newName.type = "text";
      newName.maxLength = LIMITS.outfitName;
      newName.placeholder = "Name, e.g. Work";
      newName.setAttribute("aria-label", `Name for ${person.name}'s current outfit`);
      newName.addEventListener("input", () => {
        this._dirty = Boolean(newName.value);
      });
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.className = "small";
      submit.textContent = "Save current outfit";
      submit.disabled = !canDress || wardrobe.outfits.length >= LIMITS.outfits;
      form.append(newName, submit);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const name = newName.value.trim();
        if (!name) return newName.focus();
        if (wardrobe.outfits.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
          return this.showError(`An outfit is already called ${name}. Use its replace button to update it.`);
        }
        const slots = this.currentWornSlots(person);
        if (!slots) return this.showError("Nothing is worn right now, so there is nothing to save.");
        wardrobe.outfits = [...wardrobe.outfits, { id: newWardrobeId(), name, slots, isDefault: false }];
        this._dirty = false;
        this.render();
        void this.saveWardrobe(person);
      });
      body.append(form);

      if (wardrobe.pieces.length > 0) {
        const title = document.createElement("span");
        title.className = "group-title";
        title.textContent = "Pieces: select one to put it on";
        body.append(title);
        for (const [id, label] of SLOTS) {
          const saved = wardrobe.pieces.filter((piece) => piece.slot === id);
          if (saved.length === 0) continue;
          const group = document.createElement("div");
          group.className = "saved-pieces";
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", `Saved ${label}`);
          const groupTitle = document.createElement("span");
          groupTitle.className = "off-title";
          groupTitle.textContent = `${label}:`;
          group.append(groupTitle);
          for (const piece of saved) {
            const chip = document.createElement("span");
            chip.className = "saved-piece";
            const putOn = document.createElement("button");
            putOn.type = "button";
            putOn.className = "chip";
            putOn.textContent = piece.item;
            putOn.title = `Put on: adds it to ${label}`;
            const slot = outfit?.slots?.[id];
            putOn.disabled = !canDress || !slot || slot.off || slot.locked || slot.pieces.length >= LIMITS.pieces;
            putOn.addEventListener("click", () => {
              slot.pieces.push({ item: piece.item, state: "on", where: "" });
              this.render();
              void this.savePerson(person);
            });
            const remove = this.iconButton(ICONS.remove, `Delete ${piece.item} from the wardrobe`, "Delete this saved piece", () => {
              wardrobe.pieces = wardrobe.pieces.filter((other) => other !== piece);
              this.render();
              void this.saveWardrobe(person);
            });
            chip.append(putOn, remove);
            group.append(chip);
          }
          body.append(group);
        }
      }
      return details;
    }

    /** What the character wears now (pieces that are off are left out), as a saved outfit's slots, or null. */
    currentWornSlots(person) {
      const outfit = this.outfitRow(person);
      if (!outfit) return null;
      const slots = {};
      for (const [id] of SLOTS) {
        const slot = outfit.slots?.[id];
        if (!slot || slot.off) continue;
        const worn = slot.pieces.filter((piece) => piece.state !== "off" && piece.item.trim()).map((piece) => ({ item: piece.item.trim() }));
        if (worn.length) slots[id] = worn;
      }
      return Object.keys(slots).length ? slots : null;
    }

    // The `roleplay-tracker` slot: a small control in the chat's tracker bar, also used as this section's icon in
    // the tracker window. Marinara only draws a package's tracker-window section when the package has this slot.
    renderToolbar() {
      const hostClass = typeof this._props?.toolbarButtonClass === "string" ? this._props.toolbarButtonClass.trim() : "";
      if (this._props?.mobileCompact) {
        // On phones there is no tracker window, so the button opens the characters in a dialog.
        if (!this.querySelector("[data-character-launcher]")) {
          this.shadowRoot.innerHTML = `<style>
            :host { display: contents; }
            dialog { box-sizing: border-box; width: min(32rem, calc(100vw - 1rem)); max-height: calc(100dvh - 1rem); margin: auto auto 0.5rem;
              padding: 0; border: 1px solid var(--border, #52525b); border-radius: 1rem; background: var(--card, #27272a);
              color: var(--foreground, #f5f5f5); font: inherit; }
            dialog::backdrop { background: rgb(15 12 24 / 65%); }
            .dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.5rem 0.5rem 0.5rem 1rem;
              border-bottom: 1px solid var(--border, #52525b); }
            h2 { margin: 0; font-size: 1rem; }
            .dialog-close { min-width: 44px; min-height: 44px; border: 0; border-radius: 0.5rem; background: transparent; color: inherit; font: inherit; font-size: 1.25rem; }
            .dialog-close:focus-visible { outline: 2px solid var(--primary, #a78bfa); }
            .dialog-body { max-height: calc(100dvh - 6rem); overflow: auto; overscroll-behavior: contain; }
          </style><slot></slot>`;
          this.innerHTML = `<button type="button" class="${escapeHtml(hostClass)}" data-character-launcher aria-label="Open ${SECTION_TITLE}" aria-haspopup="dialog" aria-expanded="false" style="min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center">${ICONS.people}</button>`;
          this.querySelector("[data-character-launcher]").addEventListener("click", () => this.openDialog());
        }
        const child = this._dialog?.querySelector(TAG_NAME);
        if (child) child.capabilityProps = this._props;
        return;
      }
      this.closeDialog(false);
      if (hostClass) {
        // Host classes only style light DOM, so the tile is slotted. Presses pass through to the host, which opens
        // the section in the tracker window, as a built-in tracker's icon does.
        this.shadowRoot.innerHTML = "<style>:host { display: contents; }</style><slot></slot>";
        this.innerHTML = `<span class="${escapeHtml(hostClass)}" role="img" aria-label="${SECTION_TITLE}" title="${SECTION_TITLE}" style="pointer-events:none">${ICONS.people}</span>`;
        return;
      }
      this.replaceChildren();
      this.shadowRoot.innerHTML = `<style>:host { display: contents; } span { display: inline-flex; align-items: center; justify-content: center; min-width: 1.5rem; min-height: 1.5rem; opacity: 0.75; }</style><span role="img" aria-label="${SECTION_TITLE}">${ICONS.people}</span>`;
    }

    openDialog() {
      if (this._dialog || !this.isConnected) return;
      const dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") return;
      dialog.setAttribute("aria-labelledby", "character-dialog-title");
      dialog.innerHTML = `<div class="dialog-header"><h2 id="character-dialog-title">${SECTION_TITLE}</h2><button type="button" class="dialog-close" aria-label="Close" autofocus>×</button></div><div class="dialog-body"></div>`;
      dialog.querySelector(".dialog-close").addEventListener("click", () => this.closeDialog());
      dialog.addEventListener("close", () => {
        if (this._dialog === dialog) this.closeDialog();
      });
      this.shadowRoot.append(dialog);
      try {
        dialog.showModal();
      } catch {
        dialog.remove();
        return;
      }
      this._dialog = dialog;
      const tracker = document.createElement(TAG_NAME);
      tracker.setAttribute("view", "tracker");
      tracker.capabilityProps = this._props;
      dialog.querySelector(".dialog-body").append(tracker);
      this.querySelector("[data-character-launcher]")?.setAttribute("aria-expanded", "true");
    }

    closeDialog(restoreFocus = true) {
      const dialog = this._dialog;
      if (!dialog) return;
      this._dialog = null;
      try {
        if (dialog.open) dialog.close();
      } catch {
        // Removing it below still disconnects the view and its polling.
      }
      dialog.remove();
      const launcher = this.querySelector("[data-character-launcher]");
      launcher?.setAttribute("aria-expanded", "false");
      if (restoreFocus && this.isConnected) launcher?.focus();
    }

    note(text) {
      return this.message("note", text);
    }

    message(kind, text) {
      const element = document.createElement("p");
      element.className = kind;
      element.textContent = text;
      if (kind === "error") element.setAttribute("role", "alert");
      return element;
    }
  }

  ModernCharacterTrackerElement.contract = Object.freeze({ packageId: PACKAGE_ID, stateSchemaVersion: 1 });

  if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, ModernCharacterTrackerElement);
})();
