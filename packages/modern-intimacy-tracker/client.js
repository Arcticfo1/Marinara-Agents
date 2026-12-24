"use strict";

// Modern Intimacy Tracker: the package's section inside Marinara's tracker window (`tracker-panel` slot) and its
// button on the chat's tracker bar (`roleplay-tracker`). Everything is read and written through the package's own
// routes; styling uses the host theme variables. The bar shows numbers to the author; the model only gets stages.
(() => {
  const TAG_NAME = "marinara-capability-modern-intimacy-tracker";
  const API_ROOT = "/api/modern-intimacy-tracker/v1/chats";
  const PACKAGE_ID = "modern-intimacy-tracker";
  const POLL_MS = 4000;
  const BAR_MAX = 150;
  const SECTION_TITLE = "Modern Intimacy Tracker";
  const COLLAPSE_KEY = "modern-intimacy-tracker:collapsed";
  const OVERLAY_STATES = ["off", "open", "pushed aside", "half off"];
  const AGENT_MODE_LABELS = { ask: "Ask me", auto: "Switch on its own", manual: "Only I switch it" };
  const icon = (paths) =>
    `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
  const ICONS = {
    locked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    unlocked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
    remove: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    add: icon('<path d="M5 12h14"/><path d="M12 5v14"/>'),
    person: icon('<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5"/>'),
    rerun: icon('<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>'),
    eyeOff: icon('<path d="M10.73 5.08A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.39-1.61"/><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="m2 2 20 20"/>'),
    pencil: icon('<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>'),
    chevron: icon('<path d="m6 9 6 6 6-6"/>'),
    heart: icon('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>'),
  };
  const CLOTHING_STATES = ["on", ...OVERLAY_STATES];
  const REMOVED_LABEL = /^(removed|taken off|off)\s*:\s*/iu;
  const LEAD_LABEL = /^(wearing|outfit|clothes|clothing|on)\s*:\s*/iu;
  const wordsOf = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);

  /**
   * The garments in an outfit written by the persona or character tracker, such as "White shirt (open); trousers.
   * Off: tie (on the floor); jacket" or the older "Silver watch. Removed: white dress shirt (on nightstand)". Each comes
   * back with the state the text gives it (on, off, open, pushed aside, half off) and, for a piece that's off, where.
   * An "Off:" or "Removed:" label covers the rest of its sentence. Commas part the pieces only in a text without
   * semicolons: "Ivory blouse, tucked in at the waist; black skirt" is two pieces.
   */
  function outfitGarments(text) {
    const garments = [];
    const between = String(text ?? "").includes(";") ? /;(?![^()]*\))/u : /,(?![^()]*\))/u;
    for (const sentence of String(text ?? "").split(/\n|\.\s+/u)) {
      let rest = sentence.trim();
      const removedSentence = REMOVED_LABEL.test(rest);
      rest = rest.replace(REMOVED_LABEL, "").replace(LEAD_LABEL, "");
      for (const part of rest.split(between)) {
        const note = (/\(([^)]*)\)/u.exec(part)?.[1] ?? "").trim();
        const removed = removedSentence || /\bremoved\b/iu.test(note);
        const worn = removed ? null : OVERLAY_STATES.find((state) => state !== "off" && new RegExp(`\\b${state}\\b`, "iu").test(note.replace(/-/gu, " ")));
        const name = part.replace(/\([^)]*\)/gu, "").replace(/[.\s]+$/u, "").trim().slice(0, 160);
        if (!name || !wordsOf(name).length || garments.some((garment) => garment.name.toLowerCase() === name.toLowerCase())) continue;
        const where = removed ? note.replace(/^removed\b[,;:]?\s*/iu, "").trim().slice(0, 60) : "";
        garments.push({ name, state: removed ? "off" : worn ?? "on", where, removed });
        if (garments.length >= 16) return garments;
      }
    }
    return garments;
  }

  /** Which garment an overlay entry belongs to: its last word must be in the garment, then the most shared words win. */
  function matchGarment(entry, garments, taken) {
    const words = wordsOf(entry.item);
    const head = words.at(-1);
    let best = -1;
    let score = 0;
    garments.forEach((garment, index) => {
      if (taken.has(index)) return;
      const other = wordsOf(garment.name);
      if (!head || !other.includes(head)) return;
      const shared = words.filter((word) => other.includes(word)).length;
      if (shared > score) {
        best = index;
        score = shared;
      }
    });
    return best;
  }

  /**
   * One list for a person's clothing: every garment of their outfit with its state, plus pieces the tracker or the
   * author added that the outfit doesn't name. `overlayItem` is the name the overlay uses, when it has one.
   */
  function clothingRows(person) {
    const dropped = new Set((person.dropped ?? []).map((item) => item.toLowerCase()));
    const garments = person.outfit ? outfitGarments(person.outfit.text).filter((garment) => !dropped.has(garment.name.toLowerCase())) : [];
    // `base` is what the outfit itself says; a change is saved only where the list differs from it.
    const rows = garments.map((garment) => ({ name: garment.name, base: garment.state, baseWhere: garment.where, state: garment.state, where: garment.where, overlayItem: null, fromOutfit: true }));
    const taken = new Set();
    for (const entry of person.overlay) {
      const index = matchGarment(entry, garments, taken);
      if (index >= 0) {
        taken.add(index);
        Object.assign(rows[index], { state: entry.state, where: entry.where, overlayItem: entry.item });
      } else rows.push({ name: entry.item, base: "on", state: entry.state, where: entry.where, overlayItem: entry.item, fromOutfit: false, added: entry.added === true });
    }
    return rows;
  }

  /**
   * The overlay a clothing list stands for: pieces the author added, in any state, and every piece that differs from
   * what the outfit says, including one put back on that the outfit still lists as removed.
   */
  const overlayFrom = (rows) =>
    rows
      .filter(
        (row) =>
          row.name.trim() &&
          (row.added || row.state !== (row.base ?? "on") || row.overlayItem || (row.state !== "on" && row.where.trim() !== (row.baseWhere ?? "").trim())),
      )
      .map((row) => ({
        item: (row.overlayItem ?? row.name).trim(),
        state: row.state,
        where: row.state === "on" ? "" : row.where.trim(),
        ...(row.added ? { added: true } : {}),
      }));

  const PROFILE_INPUTS = [
    { key: "baseline", label: "Baseline", min: 0, max: 100, step: 1, help: "Where the bar rests. Higher means more often interested unprompted." },
    { key: "responsiveness", label: "Warm-up speed", min: 0.1, max: 3, step: 0.05, help: "How fast arousal builds from calm to interested (×). Applies all the time." },
    { key: "responsivenessHigh", label: "Build-up speed", min: 0.1, max: 3, step: 0.05, help: "How fast it builds once heated (×). Blends in between interested and heated." },
    { key: "everydayCeiling", label: "Everyday ceiling", min: 0, max: BAR_MAX, step: 1, help: "Hard cap while intimate mode is off." },
    { key: "releaseThreshold", label: "Release threshold", min: 1, max: BAR_MAX, step: 1, help: "From here release is possible, never automatic." },
    { key: "cantHold", label: "Can't-hold point", min: 1, max: BAR_MAX, step: 1, help: "Past this, the next reply practically requires release." },
    { key: "releaseDrop", label: "Post-release drop (%)", min: 0, max: 100, step: 1, help: "Share of the bar lost at release." },
    { key: "fatiguePerRelease", label: "Fatigue per release", min: 0, max: 100, step: 1, help: "Fatigue a normal release adds." },
    { key: "fatigueRecovery", label: "Fatigue recovery", min: 0, max: 100, step: 1, help: "Fatigue lost per story hour." },
    { key: "fatigueRamp", label: "Fatigue ramp (%)", min: 0, max: 200, step: 5, help: "How much more each release tires them for every recent one, compounding. 50: the 2nd tires 1.5×, the 3rd 2.25×." },
    { key: "roundSlowdown", label: "Slowdown per round (%)", min: 0, max: 90, step: 5, help: "How much slower arousal builds for every recent release. 25: three-quarters speed after one, about half after two." },
    { key: "roundRecoveryHours", label: "Round recovery (hours)", min: 0.1, max: 72, step: 0.25, help: "Story hours for one recent release to wear off. Sleep clears them all." },
  ];
  /** What the tracker reported for this person on the message on screen, for the author only. */
  const changeText = ({ word, points }) => {
    const amount = points > 0 ? `+${points}` : points < 0 ? `\u2212${Math.abs(points)}` : "no change";
    if (word === "quiet") return `This message: nothing charged, ${amount}`;
    if (word === "release") return `This message: release, ${amount}`;
    if (word === "close") return `This message: on the verge, caught up to the edge, ${amount}`;
    return `This message: \u201c${word}\u201d, ${amount}`;
  };
  const EXPRESSION_OPTIONS = [
    ["", "Not set: left to the story"],
    ["bold", "Bold: may make the first move"],
    ["hints", "Hints: subtle, waits for them"],
    ["hidden", "Hidden: acts normal until asked"],
    ["flustered", "Flustered: tries to hide it"],
  ];
  const REFRACTORY_UNITS = [
    ["seconds", 1 / 60],
    ["minutes", 1],
    ["hours", 60],
  ];

  // Mirrors Marinara's getAvatarCropStyle, so the picture is framed as in the editor.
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
  const newFieldId = () => `f-${Math.random().toString(36).slice(2, 10)}`;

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
    return fetch(url, {
      method,
      credentials: "same-origin",
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function readError(response, fallback) {
    const body = await response.json().catch(() => null);
    const message = typeof body?.error === "string" ? body.error : "";
    if (response.status === 403 && /admin.secret|authenticated/iu.test(message)) {
      return "This device needs Admin Access to edit the tracker. Enter the Engine's Admin Secret under Settings → Advanced → Admin Access.";
    }
    return message || `${fallback} (${response.status}).`;
  }

  /** Build an element: el("div", {class: "x", text: "y", on: {click}}, ...children). */
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "html") node.innerHTML = value;
      else if (key === "on") for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
      else if (key === "style") Object.assign(node.style, value);
      else if (key in node && typeof value !== "string") node[key] = value;
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }

  const STYLE = `
    :host { display: block; min-width: 0; }
    * { box-sizing: border-box; }
    .body { display: grid; gap: 0.5rem; padding: 0.5rem; font: inherit; color: var(--foreground, #f4f4f5);
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); }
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
    .section-badge { flex: none; border-radius: 999px; padding: 0 0.375rem; font-size: calc(0.625rem * var(--tracker-panel-font-scale, 1));
      background: color-mix(in oklab, var(--primary, #a78bfa) 22%, transparent); color: var(--foreground, #f4f4f5); }
    @media (prefers-reduced-motion: reduce) { .section-head .chevron { transition: none; } .section-bar .rerun.spinning svg { animation: none; } }
    .bar-row, .mode-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem 0.5rem; }
    .card, .box { display: grid; gap: 0.375rem; border-radius: var(--radius-sm, 0.5rem); padding: 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .card.away { opacity: 0.7; }
    .head { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600;
      font-size: calc(0.875rem * var(--tracker-panel-font-scale, 1)); }
    .avatar { position: relative; display: inline-flex; flex: none; align-items: center; justify-content: center;
      width: 2rem; height: 2rem; overflow: hidden; border-radius: 9999px; box-shadow: 0 0 0 1px var(--border, #3f3f46); }
    .avatar img { width: 100%; height: 100%; object-fit: cover; }
    .avatar.empty { background: color-mix(in oklab, var(--muted, #27272a) 30%, transparent);
      color: color-mix(in oklab, var(--muted-foreground, #a1a1aa) 60%, transparent); }
    .stage { padding: 0.125rem 0.5rem; border-radius: 9999px; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1));
      font-weight: 600; background: color-mix(in oklab, var(--primary, #a78bfa) 22%, transparent); color: var(--foreground, #f4f4f5); white-space: nowrap; }
    .label { color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1));
      font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
    .muted { color: var(--muted-foreground, #a1a1aa); }
    .small { font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    .meter { position: relative; flex: 1; min-width: 0; padding-bottom: 0.5rem; }
    .meter input[type="range"] { width: 100%; margin: 0; }
    input[type="range"] { accent-color: var(--primary, #a78bfa); }
    .tick { position: absolute; bottom: 0; width: 2px; height: 0.5rem; transform: translateX(-1px); border-radius: 1px; }
    .tick.ceiling { background: var(--muted-foreground, #a1a1aa); }
    .tick.release { background: var(--primary, #a78bfa); }
    .tick.canthold { background: var(--destructive, #f87171); }
    .value { min-width: 2.25rem; text-align: right; font-variant-numeric: tabular-nums; }
    .chips { display: flex; flex-wrap: wrap; gap: 0.25rem; }
    .chip { display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.15rem 0.2rem 0.15rem 0.5rem; border-radius: 9999px;
      border: 1px solid color-mix(in oklab, var(--border, #3f3f46) 90%, transparent); font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .chip.toggle { padding: 0.2rem 0.55rem; cursor: pointer; }
    .chip.toggle[aria-pressed="true"] { border-color: var(--primary, #a78bfa); background: color-mix(in oklab, var(--primary, #a78bfa) 18%, transparent); }
    .grid { display: grid; gap: 0.25rem 0.375rem; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; }
    .grid.pairs { grid-template-columns: max-content minmax(0, 1fr); }
    .clothing-list { display: grid; gap: 0.375rem; }
    .clothing-row { display: grid; gap: 0.25rem 0.375rem; grid-template-columns: minmax(0, 1fr) 6.5rem 1.75rem; align-items: center;
      padding-top: 0.375rem; border-top: 1px solid color-mix(in oklab, var(--border, #3f3f46) 50%, transparent); }
    .clothing-row .wide { grid-column: 1 / -1; }
    .clothing-row input:disabled { display: none; }
    .contacts { margin: 0; padding-left: 1rem; display: grid; gap: 0.125rem; }
    .chip.plain { color: var(--muted-foreground, #a1a1aa); padding-right: 0.5rem; }
    .grid.contact, .grid.supply { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto; padding: 0.25rem 0;
      border-top: 1px solid color-mix(in oklab, var(--border, #3f3f46) 50%, transparent); }
    .grid.supply { grid-template-columns: minmax(0, 1fr) 6.5rem auto auto; }
    .grid.supply .wide { grid-column: 1 / 3; }
    .check { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.5rem; align-items: start; }
    .with { display: flex; align-items: center; gap: 0.25rem; }
    .grid.fields { grid-template-columns: auto auto auto auto; justify-content: start; }
    .grid.fields .wide { grid-column: 1 / -1; }
    input[type="text"], input[type="number"], select, textarea { width: 100%; min-width: 0; margin: 0; padding: 0.2rem 0.35rem;
      border: 1px solid color-mix(in oklab, var(--border, #3f3f46) 70%, transparent); border-radius: var(--radius-sm, 0.375rem);
      background: color-mix(in oklab, var(--background, #09090b) 40%, transparent); color: var(--foreground, #f4f4f5); font: inherit; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--primary, #a78bfa); }
    input[type="checkbox"] { accent-color: var(--primary, #a78bfa); width: 1rem; height: 1rem; margin: 0; }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 0.25rem; margin: 0;
      border: 0; border-radius: var(--radius-sm, 0.375rem); background: transparent; color: var(--muted-foreground, #a1a1aa);
      font: inherit; cursor: pointer; }
    .icon-button { width: 1.75rem; height: 1.75rem; flex: none; }
    .icon-button:hover, .text-button:hover { color: var(--foreground, #f4f4f5); background: color-mix(in oklab, var(--accent, #27272a) 35%, transparent); }
    .icon-button[aria-pressed="true"] { color: var(--primary, #a78bfa); }
    .text-button { padding: 0.3rem 0.55rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .primary { background: var(--primary, #a78bfa); color: var(--primary-foreground, #18181b); }
    .primary:hover { background: color-mix(in oklab, var(--primary, #a78bfa) 85%, white); color: var(--primary-foreground, #18181b); }
    .switch { gap: 0.5rem; padding: 0.3rem 0.6rem 0.3rem 0.3rem; border-radius: 9999px; color: var(--foreground, #f4f4f5); font-weight: 600;
      background: color-mix(in oklab, var(--muted, #27272a) 40%, transparent); }
    .switch .knob { position: relative; width: 2rem; height: 1.1rem; border-radius: 9999px; background: var(--border, #3f3f46); transition: background 0.15s; }
    .switch .knob::after { content: ""; position: absolute; top: 0.15rem; left: 0.15rem; width: 0.8rem; height: 0.8rem; border-radius: 9999px;
      background: var(--foreground, #f4f4f5); transition: transform 0.15s; }
    .switch[aria-checked="true"] .knob { background: var(--primary, #a78bfa); }
    .switch[aria-checked="true"] .knob::after { transform: translateX(0.9rem); }
    .banner { display: grid; gap: 0.375rem; padding: 0.5rem; border-radius: var(--radius-sm, 0.5rem);
      border: 1px solid color-mix(in oklab, var(--primary, #a78bfa) 55%, transparent); background: color-mix(in oklab, var(--primary, #a78bfa) 12%, transparent); }
    details > summary { cursor: pointer; list-style: none; display: flex; align-items: center; gap: 0.375rem; }
    details > summary::-webkit-details-marker { display: none; }
    details > summary::before { content: "▸"; color: var(--muted-foreground, #a1a1aa); font-size: 0.7rem; transition: transform 0.15s; }
    details[open] > summary::before { transform: rotate(90deg); }
    details > .inner { display: grid; gap: 0.375rem; padding-top: 0.375rem; }
    .profile-grid { display: grid; gap: 0.25rem 0.5rem; grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
    .profile-grid input[type="number"] { width: 5.5rem; }
    .profile-grid .help { grid-column: 1 / -1; margin-top: -0.2rem; }
    button:focus-visible, .section-head:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    button:disabled { opacity: 0.45; cursor: default; }
    .note, .error { margin: 0; padding: 0.125rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); line-height: 1.4; }
    .note { color: var(--muted-foreground, #a1a1aa); }
    .error { color: var(--destructive, #f87171); }
    @media (pointer: coarse) { .icon-button { width: 2.25rem; height: 2.25rem; } .chip.toggle, .text-button { min-height: 2.25rem; } }
  `;

  class ModernIntimacyTrackerElement extends HTMLElement {
    static get observedAttributes() {
      return ["view"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._props = null;
      this._chatId = null;
      this._data = null;
      this._status = "idle"; // idle | loading | ready | error
      this._error = "";
      this._saving = false;
      this._dirty = false;
      this._token = 0;
      this._timer = null;
      this._dialog = null;
      this._open = new Set(["supplies"]);
      this._collapsed = (() => {
        try {
          return globalThis.localStorage?.getItem(COLLAPSE_KEY) === "1";
        } catch {
          return false;
        }
      })();
      this._drafts = { overlay: {}, supply: { item: "", quantity: "", holder: "" }, intimate: { people: [], when: null } };
      this._intimateEdit = null;
      this._adding = new Set();
      this._clothingEdit = new Set();
      this._positionEdit = false;
      this._rerunning = false;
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
        this._data = null;
        this._error = "";
        this._dirty = false;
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

    /** True while the author is typing in a text field; a re-render then would lose what they typed. */
    editing() {
      const active = this.shadowRoot.activeElement;
      if (!active) return false;
      if (active.tagName === "TEXTAREA") return true;
      return active.tagName === "INPUT" && (active.type === "text" || active.type === "number");
    }

    async load({ quiet = false } = {}) {
      const chatId = this._chatId;
      if (!chatId) return;
      if (quiet && (this._saving || this._dirty || this.editing())) return this.schedulePoll();
      const token = ++this._token;
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/state`);
        if (token !== this._token || chatId !== this._chatId) return;
        if (!response.ok) throw new Error(await readError(response, "Could not load the intimacy tracker"));
        const body = await response.json();
        if (quiet && (this._dirty || this.editing())) return this.schedulePoll();
        const changed = JSON.stringify(body) !== JSON.stringify(this._data) || this._status !== "ready";
        this._data = body;
        this._status = "ready";
        this._error = "";
        if (changed) this.render();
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

    async act(action) {
      const chatId = this._chatId;
      if (!chatId) return;
      this._saving = true;
      this._token += 1; // Drop any poll already in flight.
      this.renderMessages();
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/actions`, { method: "POST", body: action });
        if (!response.ok) throw new Error(await readError(response, "Could not save the change"));
        const body = await response.json();
        if (chatId !== this._chatId) return;
        this._data = body;
        this._dirty = false;
        this._error = "";
      } catch (error) {
        this._error = error instanceof Error ? error.message : String(error);
      } finally {
        this._saving = false;
        if (!this.editing()) this.render();
        else this.renderMessages();
        this.schedulePoll();
      }
    }

    markDirty() {
      this._dirty = true;
    }

    // ── Rendering ──

    render() {
      const restoreScroll = keepScroll(this);
      try {
        this.renderNow();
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
      const body = el("div", { class: "body" });
      root.append(el("style", { text: STYLE }), body);
      if (view !== "tracker" || !this._chatId) return;
      body.append(this.renderSectionHead(this._data));
      if (this._collapsed) {
        // A pending question still shows, so collapsing never hides a decision waiting on the author.
        if (this._data?.modeRequest === "on") body.append(this.renderAsk());
        if (this._rerunning) body.append(this.message("note", "Rerunning…"));
        else if (this._error) body.append(this.message("error", this._error));
        return;
      }
      if (this._status === "loading") {
        body.append(this.message("note", "Loading…"));
        return;
      }
      if (this._status === "error" && !this._data) {
        body.append(this.message("error", this._error));
        return;
      }
      const data = this._data;
      body.append(this.renderModeRow(data));
      if (data.modeRequest === "on") body.append(this.renderAsk());
      if (data.notes?.length) body.append(this.renderNotes(data.notes));
      body.append(el("div", { class: "messages", "aria-live": "polite" }));

      const people = data.people ?? [];
      const here = people.filter((person) => person.present && person.profile.tracked);
      const away = people.filter((person) => !person.present || !person.profile.tracked);
      if (people.length === 0) body.append(this.message("note", "No one to track yet. Add a persona or characters to the chat."));
      for (const person of here) body.append(this.renderPerson(person, data));
      if (away.length) {
        body.append(this.details("away", `Not in the scene or not tracked (${away.length})`, away.map((person) => this.renderPerson(person, data))));
      }
      if (data.mode) body.append(this.renderPosition(data));
      const sceneFields = (data.fields ?? []).filter((field) => field.scope === "scene");
      if (sceneFields.length) body.append(this.renderSceneFields(data, sceneFields));
      body.append(this.renderSupplies(data));
      body.append(this.renderIntimate(data));
      body.append(this.renderFieldSetup(data));
      body.append(this.renderStorySettings(data));
      this.renderMessages();
    }

    /** Header like the built-in tracker sections: chevron, icon and title, and the whole row toggles collapse. */
    renderSectionHead(data) {
      const collapsed = this._collapsed;
      const rerun = el("button", {
        type: "button",
        class: `icon-button rerun${this._rerunning ? " spinning" : ""}`,
        html: ICONS.rerun,
        disabled: this._rerunning || !this._chatId,
        "aria-label": this._rerunning ? "Rerunning the intimacy tracker" : "Rerun the intimacy tracker",
        title: this._rerunning ? "Rerunning…" : "Rerun only the intimacy tracker on the latest message",
        on: { click: () => void this.rerun() },
      });
      return el("div", { class: "section-bar" }, this.renderCollapseButton(data, collapsed), rerun);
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
          else if (event?.type === "agent_error") failure = event.data?.error || "The intimacy tracker's run failed.";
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

    renderCollapseButton(data, collapsed) {
      return el(
        "button",
        {
          type: "button",
          class: "section-head",
          "aria-expanded": String(!collapsed),
          title: `${collapsed ? "Expand" : "Collapse"} Intimacy`,
          on: {
            click: () => {
              this._collapsed = !collapsed;
              try {
                globalThis.localStorage?.setItem(COLLAPSE_KEY, this._collapsed ? "1" : "0");
              } catch {
                // Storage can be blocked; the section still toggles for this session.
              }
              this.render();
              this.shadowRoot.querySelector(".section-head")?.focus();
            },
          },
        },
        el("span", { class: `chevron${collapsed ? " collapsed" : ""}`, html: ICONS.chevron }),
        el("span", { class: "section-icon", html: ICONS.heart }),
        el("span", { class: "section-title", text: "Intimacy" }),
        data?.mode ? el("span", { class: "section-badge", text: "Scene" }) : null,
      );
    }

    renderMessages() {
      const slot = this.shadowRoot.querySelector(".messages");
      if (!slot) return;
      slot.innerHTML = "";
      if (this._error) slot.append(this.message("error", this._error));
      else if (this._rerunning) slot.append(this.message("note", "Rerunning the intimacy tracker…"));
      else if (this._saving) slot.append(this.message("note", "Saving…"));
    }

    renderModeRow(data) {
      const toggle = el(
        "button",
        {
          type: "button",
          class: "switch",
          role: "switch",
          "aria-checked": String(Boolean(data.mode)),
          title: data.mode
            ? "Intimate mode is on: position, clothing and supplies are tracked and sent."
            : "Intimate mode is off: only arousal and last intimate are sent, and release can't happen.",
          on: { click: () => void this.act({ type: "setMode", on: !data.mode }) },
        },
        el("span", { class: "knob", "aria-hidden": "true" }),
        el("span", { text: "Intimate mode" }),
      );
      const select = el("select", {
        "aria-label": "How the tracker may switch intimate mode on",
        on: { change: (event) => void this.act({ type: "settings", agentMode: event.target.value }) },
      });
      for (const mode of data.settings?.agentModes ?? ["ask", "auto", "manual"]) {
        select.append(el("option", { value: mode, text: AGENT_MODE_LABELS[mode] ?? mode, selected: data.settings?.agentMode === mode }));
      }
      const when = data.clock?.label ? el("span", { class: "muted small", text: data.clock.label }) : null;
      return el("div", { class: "mode-row" }, toggle, el("label", { class: "muted small", style: { display: "flex", alignItems: "center", gap: "0.375rem" } }, "Tracker:", select), when);
    }

    renderAsk() {
      return el(
        "div",
        { class: "banner", role: "status" },
        el("span", { text: "The tracker thinks an intimate scene is starting. Start intimate mode?" }),
        el(
          "div",
          { class: "bar-row" },
          el("button", { type: "button", class: "text-button primary", text: "Start intimate mode", on: { click: () => void this.act({ type: "answerAsk", yes: true }) } }),
          el("button", { type: "button", class: "text-button", text: "Not now", on: { click: () => void this.act({ type: "answerAsk", yes: false }) } }),
        ),
      );
    }

    renderNotes(notes) {
      return el(
        "div",
        { class: "box" },
        ...notes.map((note) => el("p", { class: "note", text: note })),
        el("button", { type: "button", class: "text-button", style: { justifySelf: "start" }, text: "Dismiss", on: { click: () => void this.act({ type: "clearNotes" }) } }),
      );
    }

    details(id, title, children, { label = false } = {}) {
      const node = el("details", { open: this._open.has(id) });
      node.addEventListener("toggle", () => {
        if (node.open) this._open.add(id);
        else this._open.delete(id);
      });
      node.append(el("summary", { class: label ? "label" : "small muted" }, el("span", { text: title })));
      node.append(el("div", { class: "inner" }, ...children));
      return node;
    }

    avatar(person) {
      const frame = el("span", { class: "avatar" });
      if (person.avatar?.url) {
        const img = el("img", { alt: "", decoding: "async", src: person.avatar.url });
        Object.assign(img.style, avatarCropStyle(person.avatar.crop));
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

    lockButton(locked, what, onToggle) {
      return el("button", {
        type: "button",
        class: "icon-button",
        html: locked ? ICONS.locked : ICONS.unlocked,
        "aria-pressed": String(locked),
        "aria-label": locked ? `Unlock ${what}` : `Lock ${what}`,
        title: locked ? `Locked: the tracker won't change ${what}` : `Lock so the tracker stops changing ${what}`,
        on: { click: onToggle },
      });
    }

    setPerson(person, change) {
      void this.act({ type: "setPerson", key: person.key, name: person.name, ...change });
    }

    renderPerson(person, data) {
      const card = el("section", { class: `card${person.present ? "" : " away"}`, "data-person": person.key, "aria-label": person.name });
      const tags = [];
      if (person.refractoryLeft > 0) tags.push("afterglow");
      if (person.unfinished) tags.push("unfinished");
      const stage = person.profile.tracked
        ? el("span", { class: "stage", title: "What the model sees", text: tags.length ? `${person.stage} · ${tags.join(", ")}` : person.stage })
        : el("span", { class: "muted small", text: "Not tracked" });
      card.append(el("div", { class: "head" }, this.avatar(person), el("span", { class: "name", text: person.name }), stage));

      if (person.profile.tracked) {
        card.append(this.renderArousal(person, data));
        card.append(this.renderStatusChips(person));
        card.append(this.renderClothing(person, data));
        const fields = (data.fields ?? []).filter((field) => field.scope === "person");
        if (fields.length) card.append(this.renderCustomValues(fields, person.custom, (custom) => this.setPerson(person, { custom }), person.locks.custom, () => this.setPerson(person, { locks: { custom: !person.locks.custom } })));
      }
      card.append(this.details(`profile:${person.key}`, "Profile", [this.renderProfile(person)]));
      return card;
    }

    renderArousal(person, data) {
      const { profile } = person;
      const value = el("output", { class: "value small", text: String(Math.round(person.bar)) });
      const range = el("input", {
        type: "range",
        min: "0",
        max: String(BAR_MAX),
        step: "1",
        value: String(Math.round(person.bar)),
        "aria-label": `${person.name}'s arousal`,
        "aria-valuetext": `${Math.round(person.bar)} of ${BAR_MAX}, ${person.stage}`,
        on: {
          input: (event) => {
            value.textContent = event.target.value;
            this.markDirty();
          },
          change: (event) => this.setPerson(person, { bar: Number(event.target.value) }),
        },
      });
      const meter = el("div", { class: "meter" }, range);
      const tick = (at, kind, title) => meter.append(el("span", { class: `tick ${kind}`, title, style: { left: `${(at / BAR_MAX) * 100}%` } }));
      if (!data.mode) tick(profile.everydayCeiling, "ceiling", `Everyday ceiling (${profile.everydayCeiling}): the cap while intimate mode is off`);
      tick(profile.releaseThreshold, "release", `Release threshold (${profile.releaseThreshold})`);
      tick(profile.cantHold, "canthold", `Can't-hold point (${profile.cantHold})`);
      const fatigue = el("input", {
        type: "range",
        min: "0",
        max: "100",
        step: "1",
        value: String(Math.round(person.fatigue)),
        "aria-label": `${person.name}'s fatigue`,
        "aria-valuetext": `${Math.round(person.fatigue)} of 100, ${person.fatigueStage}`,
        style: { maxWidth: "7rem" },
        on: { input: () => this.markDirty(), change: (event) => this.setPerson(person, { fatigue: Number(event.target.value) }) },
      });
      return el(
        "div",
        { style: { display: "grid", gap: "0.25rem" } },
        el("div", { class: "bar-row" }, el("span", { class: "label", text: "Arousal" }), meter, value, this.lockButton(person.locks.bar, `${person.name}'s arousal`, () => this.setPerson(person, { locks: { bar: !person.locks.bar } }))),
        el("div", { class: "bar-row small" }, el("span", { class: "label", text: "Fatigue" }), fatigue, el("span", { class: "muted", text: person.fatigueStage })),
        ...(person.lastChange ? [el("span", { class: "note", text: changeText(person.lastChange) })] : []),
      );
    }

    renderStatusChips(person) {
      const chips = el("div", { class: "chips" });
      if (person.refractoryLeft > 0) {
        chips.append(
          el(
            "span",
            { class: "chip" },
            el("span", { text: `Afterglow: ${person.refractoryLabel} left` }),
            el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": "End refractory now", title: "End refractory now", on: { click: () => this.setPerson(person, { refractoryLeft: 0 }) } }),
          ),
        );
      }
      if (person.sceneReleases > 0) {
        const times = person.sceneReleases === 1 ? "once" : person.sceneReleases === 2 ? "twice" : `${person.sceneReleases}×`;
        chips.append(el("span", { class: "chip plain", text: `Released ${times} this scene` }));
      }
      if (person.strain >= 0.1) {
        const rounds = Math.round(person.strain * 10) / 10;
        chips.append(
          el(
            "span",
            { class: "chip", title: "Recent releases that haven't worn off yet. Each one makes the next release more tiring and slows the build-up toward it." },
            el("span", { text: `Recent rounds: ${rounds}` }),
            el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": "Clear recent rounds", title: "Clear recent rounds", on: { click: () => this.setPerson(person, { strain: 0 }) } }),
          ),
        );
      }
      chips.append(
        el("button", {
          type: "button",
          class: "chip toggle",
          "aria-pressed": String(person.unfinished),
          text: "Unfinished",
          title: "Left on the edge without release. The bar falls back more slowly while this is on.",
          on: { click: () => this.setPerson(person, { unfinished: !person.unfinished }) },
        }),
      );
      return chips;
    }

    renderClothing(person, data) {
      const wrap = el("div", { style: { display: "grid", gap: "0.25rem" } });
      const editing = this._clothingEdit.has(person.key);
      const rows = clothingRows(person);
      const save = () => this.setPerson(person, { overlay: overlayFrom(rows) });
      const pencil = el("button", {
        type: "button",
        class: "icon-button",
        html: ICONS.pencil,
        "aria-pressed": String(editing),
        "aria-label": editing ? `Done editing ${person.name}'s clothing` : `Edit ${person.name}'s clothing`,
        title: editing ? "Done" : "Edit clothing",
        on: {
          click: () => {
            if (editing) this._clothingEdit.delete(person.key);
            else this._clothingEdit.add(person.key);
            this._adding.delete(`clothing:${person.key}`);
            this.render();
          },
        },
      });
      wrap.append(
        el(
          "div",
          { class: "bar-row" },
          el("span", { class: "label", text: "Clothing" }),
          el("span", { style: { flex: "1" } }),
          pencil,
          this.lockButton(person.locks.overlay, `${person.name}'s clothing`, () => this.setPerson(person, { locks: { overlay: !person.locks.overlay } })),
        ),
      );
      if (!editing) {
        const chips = el("div", { class: "chips" });
        for (const row of rows) {
          const changed = row.state !== "on";
          chips.append(
            el(
              "span",
              { class: `chip${changed ? "" : " plain"}` },
              el("span", { text: changed ? `${row.name} · ${row.state}${row.where ? ` (${row.where})` : ""}` : row.name }),
              changed
                ? el("button", {
                    type: "button",
                    class: "icon-button",
                    html: ICONS.remove,
                    "aria-label": `${row.name} is back on`,
                    title: "Back on",
                    on: { click: () => { row.state = "on"; save(); } },
                  })
                : null,
            ),
          );
        }
        if (!rows.length) chips.append(el("span", { class: "note", text: person.outfit ? "Nothing to show." : "Outfit unknown. It comes from the Persona Tracker or the Character Tracker." }));
        wrap.append(chips);
        return wrap;
      }

      const list = el("div", { class: "clothing-list" });
      rows.forEach((row, index) => {
        const state = el("select", { "aria-label": `${row.name}: state`, on: { change: (event) => { row.state = event.target.value; save(); } } });
        for (const option of CLOTHING_STATES) state.append(el("option", { value: option, text: option, selected: row.state === option }));
        list.append(el("div", { class: "clothing-row" },
          row.fromOutfit
            ? el("span", { class: "small", text: row.name })
            : el("input", { type: "text", maxLength: 160, value: row.name, "aria-label": "Clothing item", on: { input: () => this.markDirty(), change: (event) => { row.name = event.target.value; row.overlayItem = null; save(); } } }),
          state,
          row.fromOutfit
            ? el("button", {
                type: "button",
                class: "icon-button",
                html: ICONS.eyeOff,
                "aria-label": `${row.name} isn't worn`,
                title: "Not worn: hide this piece. Use it when the outfit names something by mistake.",
                on: { click: () => this.setPerson(person, { dropped: [...(person.dropped ?? []), row.name] }) },
              })
            : el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": `Remove ${row.name}`, on: { click: () => { rows.splice(index, 1); save(); } } }),
          el("input", { type: "text", class: "wide", maxLength: 60, value: row.where, placeholder: "Where it is (optional)", "aria-label": `Where ${row.name} is`, disabled: row.state === "on", on: { input: () => this.markDirty(), change: (event) => { row.where = event.target.value; save(); } } }),
        ));
      });
      wrap.append(list);
      const dropped = person.dropped ?? [];
      if (dropped.length) {
        const hidden = el("div", { class: "chips" }, el("span", { class: "muted small", text: "Not worn:" }));
        for (const item of dropped) {
          hidden.append(
            el(
              "span",
              { class: "chip plain" },
              el("span", { text: item }),
              el("button", {
                type: "button",
                class: "text-button",
                text: "Show",
                "aria-label": `Show ${item} again`,
                title: "Put this piece back in the list",
                on: { click: () => this.setPerson(person, { dropped: dropped.filter((other) => other !== item) }) },
              }),
            ),
          );
        }
        wrap.append(hidden);
      }
      const addId = `clothing:${person.key}`;
      const draft = (this._drafts.overlay[person.key] ??= { item: "", state: "off", where: "" });
      const item = el("input", { type: "text", placeholder: "Item", maxLength: 160, value: draft.item, "aria-label": "New clothing item", on: { input: (event) => { draft.item = event.target.value; this.markDirty(); } } });
      const stateSelect = el("select", { "aria-label": "New item's state", on: { change: (event) => { draft.state = event.target.value; } } });
      for (const option of CLOTHING_STATES) stateSelect.append(el("option", { value: option, text: option, selected: draft.state === option }));
      const where = el("input", { type: "text", placeholder: "Where it is (optional)", maxLength: 60, value: draft.where, "aria-label": "Where the new item is", on: { input: (event) => { draft.where = event.target.value; this.markDirty(); } } });
      const addItem = () => {
        const name = draft.item.trim();
        if (!name) return item.focus();
        const next = rows.filter((row) => row.fromOutfit || row.name.toLowerCase() !== name.toLowerCase());
        next.push({ name, base: "on", state: draft.state, where: draft.where.trim(), overlayItem: null, fromOutfit: false, added: true });
        this._drafts.overlay[person.key] = { item: "", state: "off", where: "" };
        this._adding.delete(addId);
        this.setPerson(person, { overlay: overlayFrom(next) });
      };
      wrap.append(
        this.addToggle(addId, "Add item", el("div", { class: "box", "data-add": addId }, item, stateSelect, where, this.formButtons("Add", addItem, () => this.closeAdd(addId)))),
      );
      if (person.outfit) wrap.append(el("p", { class: "note", text: `Outfit from the ${person.outfit.source}: ${person.outfit.text}` }));
      wrap.append(el("p", { class: "note", text: "The list comes from the outfit in the Persona or Character Tracker. Changes here sit on top of it; to change the outfit itself, edit it there. A piece you add stays until you remove it, on or off. Setting a piece to on holds even if the outfit still lists it as removed. The crossed-out eye hides a piece the outfit names by mistake; it stays hidden until that tracker drops it." }));
      return wrap;
    }

    renderCustomValues(fields, values, save, locked, onLock) {
      const wrap = el("div", { style: { display: "grid", gap: "0.25rem" } });
      const head = el("div", { class: "bar-row" }, el("span", { class: "label", text: "Fields" }), el("span", { style: { flex: "1" } }));
      if (onLock) head.append(this.lockButton(locked, "these fields", onLock));
      wrap.append(head);
      const grid = el("div", { class: "grid" });
      for (const field of fields) {
        const value = values?.[field.id];
        let input;
        if (field.type === "bool") {
          input = el("input", { type: "checkbox", checked: value === true, "aria-label": field.name, on: { change: (event) => save({ [field.id]: event.target.checked }) } });
        } else {
          input = el("input", {
            type: field.type === "number" ? "number" : "text",
            min: field.type === "number" ? "0" : undefined,
            max: field.type === "number" ? "100" : undefined,
            maxLength: field.type === "text" ? 200 : undefined,
            value: value === undefined || value === null ? "" : String(value),
            placeholder: field.hint || "",
            "aria-label": field.name,
            on: { input: () => this.markDirty(), change: (event) => save({ [field.id]: event.target.value === "" ? null : event.target.value }) },
          });
        }
        grid.append(el("span", { class: "small", title: field.hint || "", text: `${field.name}${field.show === "always" ? "" : " (in a scene)"}` }), input);
      }
      wrap.append(grid);
      return wrap;
    }

    renderProfile(person) {
      const profile = { ...person.profile };
      const grid = el("div", { class: "profile-grid" });
      const tracked = el("input", { type: "checkbox", checked: profile.tracked, id: `tracked-${person.key}`, on: { change: (event) => { profile.tracked = event.target.checked; } } });
      grid.append(el("label", { class: "small", htmlFor: `tracked-${person.key}`, text: "Track this person" }), tracked);
      const expression = el("select", {
        id: `expression-${person.key}`,
        style: { gridColumn: "1 / -1" },
        on: { change: (event) => { profile.expression = event.target.value; this.markDirty(); } },
      });
      for (const [value, text] of EXPRESSION_OPTIONS) expression.append(el("option", { value, text, selected: (profile.expression ?? "") === value }));
      grid.append(
        el("label", { class: "small", htmlFor: `expression-${person.key}`, style: { gridColumn: "1 / -1" }, text: "How they show it" }),
        expression,
        el("input", {
          type: "text",
          id: `expression-note-${person.key}`,
          maxLength: 160,
          value: profile.expressionNote ?? "",
          placeholder: "Your own words, e.g. gets clingy",
          "aria-label": "How they show it, in your words",
          style: { gridColumn: "1 / -1" },
          on: { input: (event) => { profile.expressionNote = event.target.value; this.markDirty(); } },
        }),
        el("span", { class: "note help", text: "How they act on their own arousal outside a scene. The model reads this with their stage." }),
      );
      for (const spec of PROFILE_INPUTS) {
        const id = `${spec.key}-${person.key}`;
        grid.append(
          el("label", { class: "small", htmlFor: id, text: spec.label }),
          el("input", {
            type: "number",
            id,
            min: String(spec.min),
            max: String(spec.max),
            step: String(spec.step),
            value: String(profile[spec.key]),
            on: { input: (event) => { profile[spec.key] = event.target.value; this.markDirty(); } },
          }),
          el("span", { class: "note help", text: spec.help }),
        );
      }
      const minutes = profile.refractoryMinutes;
      const unit = minutes > 0 && minutes < 1 ? "seconds" : minutes >= 60 ? "hours" : "minutes";
      const factor = REFRACTORY_UNITS.find(([name]) => name === unit)[1];
      let refractoryUnit = factor;
      let refractoryValue = Math.round((profile.refractoryMinutes / factor) * 100) / 100;
      const refractoryInput = el("input", {
        type: "number",
        id: `refractory-${person.key}`,
        min: "0",
        step: "any",
        value: String(refractoryValue),
        on: { input: (event) => { refractoryValue = Number(event.target.value); this.markDirty(); } },
      });
      const unitSelect = el("select", { "aria-label": "Refractory unit", on: { change: (event) => { refractoryUnit = Number(event.target.value); } } });
      for (const [name, size] of REFRACTORY_UNITS) unitSelect.append(el("option", { value: String(size), text: name, selected: name === unit }));
      grid.append(
        el("label", { class: "small", htmlFor: `refractory-${person.key}`, text: "Refractory" }),
        el("div", { style: { display: "grid", gridTemplateColumns: "5.5rem 7rem", gap: "0.25rem", gridColumn: "1 / -1" } }, refractoryInput, unitSelect),
        el("span", { class: "note help", text: "Story-time cooldown after release: another isn't expected yet and arousal builds slowly. Near zero for someone who can go again at once." }),
      );
      const save = el("button", {
        type: "button",
        class: "text-button primary",
        text: "Save profile",
        on: {
          click: () => {
            const next = { ...profile, refractoryMinutes: Math.round(refractoryValue * refractoryUnit * 1000) / 1000 };
            for (const spec of PROFILE_INPUTS) next[spec.key] = Number(next[spec.key]);
            void this.act({ type: "profile", key: person.key, profile: { ...next, name: person.name } });
          },
        },
      });
      const reset = el("button", {
        type: "button",
        class: "text-button",
        text: "Back to defaults",
        disabled: !person.customProfile,
        on: { click: () => void this.act({ type: "resetProfile", key: person.key }) },
      });
      return el("div", { style: { display: "grid", gap: "0.375rem" } }, el("p", { class: "note", text: "Shared by every chat this person is in. The tracker never changes it." }), grid, el("div", { class: "bar-row" }, save, reset));
    }

    renderPosition(data) {
      const position = data.position ? JSON.parse(JSON.stringify(data.position)) : { label: "", placement: {}, contacts: [] };
      const people = (data.people ?? []).filter((person) => person.present && person.profile.tracked);
      const save = () => void this.act({ type: "setPosition", position });
      const box = el("section", { class: "box", "aria-label": "Position" });
      const editing = this._positionEdit;
      const pencil = el("button", {
        type: "button",
        class: "icon-button",
        html: ICONS.pencil,
        "aria-pressed": String(editing),
        "aria-label": editing ? "Done editing the position" : "Edit the position",
        title: editing ? "Done" : "Edit position",
        on: { click: () => { this._positionEdit = !editing; this.render(); } },
      });
      box.append(el("div", { class: "bar-row" }, el("span", { class: "label", text: "Position" }), el("span", { style: { flex: "1" } }), pencil, this.lockButton(data.positionLocked, "the position", () => void this.act({ type: "setPosition", locked: !data.positionLocked }))));
      if (!editing) {
        const nameOf = (key) => people.find((person) => person.key === key)?.name ?? (data.people ?? []).find((person) => person.key === key)?.name ?? "Someone";
        const placed = Object.entries(position.placement).filter(([, text]) => text);
        if (!position.label && !placed.length && !position.contacts.length) {
          box.append(el("p", { class: "note", text: "No position yet. The tracker sets it during the scene, or click the pencil to set it." }));
          return box;
        }
        if (position.label) box.append(el("strong", { class: "small", text: position.label }));
        if (placed.length) box.append(el("div", { class: "grid pairs small" }, ...placed.flatMap(([key, text]) => [el("span", { class: "muted", text: nameOf(key) }), el("span", { text })])));
        if (position.contacts.length) {
          box.append(el("span", { class: "label", text: "Contact" }));
          box.append(el("ul", { class: "contacts small" }, ...position.contacts.map((contact) => el("li", { text: `${nameOf(contact.a)}'s ${contact.partA} with ${nameOf(contact.b)}'s ${contact.partB}` }))));
        }
        return box;
      }
      box.append(el("input", { type: "text", maxLength: 80, value: position.label, placeholder: "Short name, such as spooning on the sofa", "aria-label": "Position name", on: { input: (event) => { position.label = event.target.value; this.markDirty(); }, change: save } }));
      const placement = el("div", { class: "grid pairs" });
      for (const person of people) {
        placement.append(
          el("span", { class: "small", text: person.name }),
          el("input", { type: "text", maxLength: 160, value: position.placement[person.key] ?? "", placeholder: "Where and how they are", "aria-label": `${person.name}'s placement`, on: { input: (event) => { position.placement[person.key] = event.target.value; this.markDirty(); }, change: save } }),
        );
      }
      box.append(placement);
      box.append(el("span", { class: "label", text: "Contact" }));
      const personSelect = (value, onChange, label) => {
        const select = el("select", { "aria-label": label, on: { change: (event) => onChange(event.target.value) } });
        for (const person of people) select.append(el("option", { value: person.key, text: person.name, selected: person.key === value }));
        return select;
      };
      position.contacts.forEach((contact, index) => {
        box.append(
          el(
            "div",
            { class: "grid contact" },
            personSelect(contact.a, (value) => { contact.a = value; save(); }, "Who"),
            el("input", { type: "text", maxLength: 40, value: contact.partA, "aria-label": "Their body part", on: { input: (event) => { contact.partA = event.target.value; this.markDirty(); }, change: save } }),
            el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": "Remove contact", on: { click: () => { position.contacts.splice(index, 1); save(); } } }),
            el("span", { class: "with small muted" }, "with", personSelect(contact.b, (value) => { contact.b = value; save(); }, "With whom")),
            el("input", { type: "text", maxLength: 40, value: contact.partB, "aria-label": "The other's body part", on: { input: (event) => { contact.partB = event.target.value; this.markDirty(); }, change: save } }),
            el("span"),
          ),
        );
      });
      if (people.length >= 1) {
        box.append(
          el("button", {
            type: "button",
            class: "text-button",
            style: { justifySelf: "start" },
            html: `${ICONS.add}<span>Add contact</span>`,
            disabled: position.contacts.length >= 8,
            on: {
              click: () => {
                position.contacts.push({ a: people[0].key, partA: "hand", b: (people[1] ?? people[0]).key, partB: "hand" });
                save();
              },
            },
          }),
        );
      }
      return box;
    }

    renderSceneFields(data, fields) {
      const box = el("section", { class: "box", "aria-label": "Scene fields" });
      box.append(this.renderCustomValues(fields, data.sceneCustom, (custom) => void this.act({ type: "setSceneCustom", custom })));
      return box;
    }

    renderSupplies(data) {
      const rows = [];
      for (const supply of data.supplies ?? []) {
        const update = (field) => (event) => void this.act({ type: "supplies", update: [{ id: supply.id, [field]: event.target.value }] });
        rows.push(
          el(
            "div",
            { class: "grid supply" },
            el("input", { type: "text", maxLength: 60, value: supply.item, "aria-label": "Supply", on: { input: () => this.markDirty(), change: update("item") } }),
            el("input", { type: "text", maxLength: 24, value: supply.quantity, placeholder: "How many", "aria-label": `${supply.item} quantity`, on: { input: () => this.markDirty(), change: update("quantity") } }),
            this.lockButton(supply.locked, supply.item, () => void this.act({ type: "supplies", lock: [{ id: supply.id, locked: !supply.locked }] })),
            el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": `Delete ${supply.item}`, on: { click: () => void this.act({ type: "supplies", remove: [supply.id] }) } }),
            el("input", { type: "text", class: "wide", maxLength: 60, value: supply.holder, placeholder: "Who has it, or where", "aria-label": `Where ${supply.item} is`, on: { input: () => this.markDirty(), change: update("holder") } }),
          ),
        );
      }
      if (!(data.supplies ?? []).length) rows.push(el("p", { class: "note", text: "No supplies on record. The tracker adds them during scenes, or add them here." }));
      const draft = this._drafts.supply;
      const addSupply = () => {
        if (!draft.item.trim()) return;
        const supply = { ...draft };
        this._drafts.supply = { item: "", quantity: "", holder: "" };
        this._adding.delete("supply");
        void this.act({ type: "supplies", add: [supply] });
      };
      const addForm = el(
        "div",
        { class: "box", "data-add": "supply" },
        el("input", { type: "text", maxLength: 60, value: draft.item, placeholder: "New supply", "aria-label": "New supply", on: { input: (event) => { draft.item = event.target.value; this.markDirty(); } } }),
        el("input", { type: "text", maxLength: 24, value: draft.quantity, placeholder: "How many", "aria-label": "New supply quantity", on: { input: (event) => { draft.quantity = event.target.value; this.markDirty(); } } }),
        el("input", { type: "text", maxLength: 60, value: draft.holder, placeholder: "Who has it, or where", "aria-label": "Where the new supply is", on: { input: (event) => { draft.holder = event.target.value; this.markDirty(); } } }),
        this.formButtons("Add", addSupply, () => this.closeAdd("supply")),
      );
      rows.push(this.addToggle("supply", "Add supply", addForm));
      const where = data.settings?.separate ? "Kept for this story only." : "Shared by every chat.";
      rows.push(el("p", { class: "note", text: `${where} A swipe takes away what that reply changed.` }));
      return this.details("supplies", `Supplies (${(data.supplies ?? []).length})`, rows, { label: true });
    }

    renderIntimate(data) {
      const list = data.intimate ?? [];
      const now = data.clock?.label ?? "";
      const nameMap = (entry) => Object.fromEntries(entry.people.map((key, index) => [key, entry.names[index] ?? ""]));
      const rows = list.map((entry) => {
        const label = entry.names.join(" & ");
        const keys = [entry.key, ...(entry.absorbed ?? [])];
        if (this._intimateEdit === entry.key) {
          const input = el("input", { type: "text", maxLength: 80, value: entry.clock?.label ?? "", placeholder: "Friday, 11 pm, or 3 days ago", "aria-label": `When ${label} were last intimate`, on: { input: () => this.markDirty() } });
          const save = () => {
            const when = input.value.trim();
            if (!when) return;
            const names = nameMap(entry);
            this._intimateEdit = null;
            void this.act({
              type: "intimate",
              set: keys.map((key) => ({ key, when, names: key.startsWith("person:") ? { [key.slice(7)]: names[key.slice(7)] ?? "" } : names })),
            });
          };
          input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") save();
            if (event.key === "Escape") {
              this._intimateEdit = null;
              this.render();
            }
          });
          queueMicrotask(() => input.focus());
          return el(
            "div",
            { class: "box" },
            el("strong", { class: "small", text: label }),
            input,
            el(
              "div",
              { class: "bar-row" },
              el("button", { type: "button", class: "text-button primary", text: "Save", on: { click: save } }),
              el("button", { type: "button", class: "text-button", text: "Cancel", on: { click: () => { this._intimateEdit = null; this.render(); } } }),
            ),
          );
        }
        return el(
          "div",
          { class: "bar-row small" },
          el("span", { style: { flex: "1", minWidth: "0" } }, el("strong", { text: label }), el("span", { class: "muted", text: ` · ${entry.clock?.label || "date unknown"}${entry.ago ? ` (${entry.ago})` : ""}` })),
          el("button", { type: "button", class: "text-button", text: "Edit", "aria-label": `Edit last intimate for ${entry.names.join(" and ")}`, on: { click: () => { this._intimateEdit = entry.key; this.render(); } } }),
          el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": `Forget last intimate for ${entry.names.join(" and ")}`, on: { click: () => void this.act({ type: "intimate", remove: keys }) } }),
        );
      });
      if (!list.length) rows.push(el("p", { class: "note", text: "Nothing yet. Written when a scene ends or someone reaches release." }));
      rows.push(this.addToggle("intimate", "Add last intimate", this.renderIntimateAdd(data, now)));
      return this.details("intimate", `Last intimate (${list.length})`, rows, { label: true });
    }

    /** An "Add …" button that opens its form; the form shows only after it is pressed. */
    addToggle(id, label, form) {
      if (!this._adding.has(id)) {
        return el("button", {
          type: "button",
          class: "text-button",
          style: { justifySelf: "start" },
          html: `${ICONS.add}<span>${label}</span>`,
          on: { click: () => { this._adding.add(id); this.render(); this.shadowRoot.querySelector(`[data-add="${id}"] input, [data-add="${id}"] button`)?.focus(); } },
        });
      }
      return form;
    }

    formButtons(label, confirm, cancel) {
      return el(
        "div",
        { class: "bar-row" },
        el("button", { type: "button", class: "text-button primary", text: label, on: { click: confirm } }),
        el("button", { type: "button", class: "text-button", text: "Cancel", on: { click: cancel } }),
      );
    }

    closeAdd(id) {
      this._adding.delete(id);
      this.render();
    }

    /** Add a last-intimate entry by hand, such as for a couple who were together before the chat began. */
    renderIntimateAdd(data, now) {
      const people = (data.people ?? []).filter((person) => person.profile?.tracked !== false);
      const draft = this._drafts.intimate;
      if (draft.when === null) draft.when = now;
      const picks = el(
        "div",
        { class: "chips", role: "group", "aria-label": "Who" },
        ...people.map((person) =>
          el("button", {
            type: "button",
            class: "chip toggle",
            text: person.name,
            "aria-pressed": String(draft.people.includes(person.key)),
            on: {
              click: () => {
                draft.people = draft.people.includes(person.key) ? draft.people.filter((key) => key !== person.key) : [...draft.people, person.key];
                this.render();
              },
            },
          }),
        ),
      );
      const when = el("input", { type: "text", maxLength: 80, value: draft.when, placeholder: "Friday, 11 pm, or 3 days ago", "aria-label": "When they were last intimate", on: { input: (event) => { draft.when = event.target.value; this.markDirty(); } } });
      const add = () => {
        const chosen = draft.people.filter((key) => people.some((person) => person.key === key));
        const text = draft.when.trim();
        if (!chosen.length || !text) return;
        const names = Object.fromEntries(people.filter((person) => chosen.includes(person.key)).map((person) => [person.key, person.name]));
        const keys = chosen.length === 1 ? [`person:${chosen[0]}`] : [];
        for (let left = 0; left < chosen.length; left += 1) {
          for (let right = left + 1; right < chosen.length; right += 1) keys.push(`pair:${[chosen[left], chosen[right]].sort().join("|")}`);
        }
        this._drafts.intimate = { people: [], when: null };
        this._adding.delete("intimate");
        void this.act({ type: "intimate", set: keys.map((key) => ({ key, when: text, names })) });
      };
      return el(
        "div",
        { class: "box", "data-add": "intimate" },
        el("span", { class: "small muted", text: "Pick one person, or two or more for each pair among them." }),
        picks,
        when,
        this.formButtons("Add", add, () => this.closeAdd("intimate")),
      );
    }

    renderFieldSetup(data) {
      const fields = JSON.parse(JSON.stringify(data.fields ?? []));
      const save = () => void this.act({ type: "fields", fields });
      const rows = [el("p", { class: "note", text: "Your own fields, for the whole scene or for each person. Shared by every chat." })];
      const select = (value, options, label, onChange) => {
        const node = el("select", { "aria-label": label, on: { change: (event) => onChange(event.target.value) } });
        for (const [option, text] of options) node.append(el("option", { value: option, text, selected: option === value }));
        return node;
      };
      for (const field of fields) {
        rows.push(
          el(
            "div",
            { class: "box" },
            el(
              "div",
              { class: "grid fields" },
              el("input", { type: "text", class: "wide", maxLength: 40, value: field.name, "aria-label": "Field name", on: { input: (event) => { field.name = event.target.value; this.markDirty(); }, change: save } }),
              select(field.scope, [["person", "Person"], ["scene", "Scene"]], "Field scope", (value) => { field.scope = value; save(); }),
              select(field.type, [["text", "Text"], ["number", "0–100"], ["bool", "Yes/no"]], "Field type", (value) => { field.type = value; save(); }),
              select(field.show, [["mode", "In scene"], ["always", "Always"]], "When the model sees it", (value) => { field.show = value; save(); }),
              el("button", { type: "button", class: "icon-button", html: ICONS.remove, "aria-label": `Delete ${field.name}`, on: { click: () => { fields.splice(fields.indexOf(field), 1); save(); } } }),
            ),
            el(
              "div",
              { class: "bar-row small" },
              el("label", { style: { display: "flex", alignItems: "center", gap: "0.375rem" } }, el("input", { type: "checkbox", checked: field.agent, on: { change: (event) => { field.agent = event.target.checked; save(); } } }), "The tracker may update it"),
            ),
            el("input", { type: "text", maxLength: 160, value: field.hint, placeholder: "Hint for the tracker: what this field means", "aria-label": "Hint", on: { input: (event) => { field.hint = event.target.value; this.markDirty(); }, change: save } }),
          ),
        );
      }
      rows.push(
        el("button", {
          type: "button",
          class: "text-button",
          style: { justifySelf: "start" },
          html: `${ICONS.add}<span>Add field</span>`,
          disabled: fields.length >= 12,
          on: {
            click: () => {
              fields.push({ id: newFieldId(), name: "New field", scope: "person", type: "text", agent: true, show: "mode", hint: "" });
              this._open.add("fields");
              save();
            },
          },
        }),
      );
      return this.details("fields", `Custom fields (${fields.length})`, rows, { label: true });
    }

    renderStorySettings(data) {
      const share = el("input", { type: "checkbox", id: "share", checked: data.settings?.separate === false, on: { change: (event) => void this.act({ type: "separate", on: !event.target.checked }) } });
      const intimate = el("input", { type: "checkbox", id: "intimate-off", checked: data.settings?.promptIntimateWhenOff !== false, on: { change: (event) => void this.act({ type: "settings", promptIntimateWhenOff: event.target.checked }) } });
      return this.details("settings", "Settings", [
        el("label", { class: "check small", htmlFor: "share" }, share, "Share this story's supplies and last-intimate records with other stories"),
        el("p", { class: "note", text: "Off: this story keeps its own lists. On: it uses one list with every other story that shares. Switching changes which list is shown; nothing is copied. Profiles and custom fields are always shared, by card and persona." }),
        el("label", { class: "check small", htmlFor: "intimate-off" }, intimate, "Tell the model when they were last intimate while intimate mode is off"),
      ], { label: true });
    }

    message(kind, text) {
      const element = el("p", { class: kind, text });
      if (kind === "error") element.setAttribute("role", "alert");
      return element;
    }

    // ── The tracker-bar button ──

    // The `roleplay-tracker` slot: a small control in the chat's tracker bar, also used as this section's icon in the
    // tracker window. Marinara only draws a package's tracker-window section when the package has this slot.
    renderToolbar() {
      const hostClass = typeof this._props?.toolbarButtonClass === "string" ? this._props.toolbarButtonClass.trim() : "";
      if (this._props?.mobileCompact) {
        // On phones there is no tracker window, so the button opens the tracker in a dialog.
        if (!this.querySelector("[data-intimacy-launcher]")) {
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
          this.innerHTML = `<button type="button" class="${escapeHtml(hostClass)}" data-intimacy-launcher aria-label="Open ${SECTION_TITLE}" aria-haspopup="dialog" aria-expanded="false" style="min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center">${ICONS.heart}</button>`;
          this.querySelector("[data-intimacy-launcher]").addEventListener("click", () => this.openDialog());
        }
        const child = this._dialog?.querySelector(TAG_NAME);
        if (child) child.capabilityProps = this._props;
        return;
      }
      this.closeDialog(false);
      if (hostClass) {
        this.shadowRoot.innerHTML = "<style>:host { display: contents; }</style><slot></slot>";
        this.innerHTML = `<span class="${escapeHtml(hostClass)}" role="img" aria-label="${SECTION_TITLE}" title="${SECTION_TITLE}" style="pointer-events:none">${ICONS.heart}</span>`;
        return;
      }
      this.replaceChildren();
      this.shadowRoot.innerHTML = `<style>:host { display: contents; } span { display: inline-flex; align-items: center; justify-content: center; min-width: 1.5rem; min-height: 1.5rem; opacity: 0.75; }</style><span role="img" aria-label="${SECTION_TITLE}">${ICONS.heart}</span>`;
    }

    openDialog() {
      if (this._dialog || !this.isConnected) return;
      const dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") return;
      dialog.setAttribute("aria-labelledby", "intimacy-dialog-title");
      dialog.innerHTML = `<div class="dialog-header"><h2 id="intimacy-dialog-title">${SECTION_TITLE}</h2><button type="button" class="dialog-close" aria-label="Close" autofocus>×</button></div><div class="dialog-body"></div>`;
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
      this.querySelector("[data-intimacy-launcher]")?.setAttribute("aria-expanded", "true");
    }

    closeDialog(restoreFocus = true) {
      const dialog = this._dialog;
      if (!dialog) return;
      this._dialog = null;
      try {
        if (dialog.open) dialog.close();
      } catch {
        // Removing it below still disconnects the tracker view and its polling.
      }
      dialog.remove();
      const launcher = this.querySelector("[data-intimacy-launcher]");
      launcher?.setAttribute("aria-expanded", "false");
      if (restoreFocus && this.isConnected) launcher?.focus();
    }
  }

  ModernIntimacyTrackerElement.contract = Object.freeze({ packageId: "modern-intimacy-tracker", stateSchemaVersion: 1 });

  if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, ModernIntimacyTrackerElement);
})();
