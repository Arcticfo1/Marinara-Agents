"use strict";

// Modern Calendar: the package's section inside Marinara's tracker window (`tracker-panel` slot), its icon on the
// chat's tracker bar (`roleplay-tracker` slot) and a week view. Everything goes through the package's own routes;
// styling uses the host theme variables.
(() => {
  const TAG_NAME = "marinara-capability-modern-calendar";
  const API_ROOT = "/api/modern-calendar/v1/chats";
  const POLL_MS = 5000;
  const SECTION_TITLE = "Modern Calendar";
  const PACKAGE_ID = "modern-calendar";
  const COLLAPSE_KEY = "modern-calendar:collapsed";
  const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December"];
  const LIMITS = { title: 120, time: 40, note: 200, name: 60, who: 8, world: 80, yearlyDays: 14 };
  const WORLD_ROWS = [
    ["date", "Date"],
    ["time", "Time"],
    ["location", "Location"],
    ["weather", "Weather"],
    ["temperature", "Temperature"],
  ];
  const PLACE_FIELDS = ["location", "weather", "temperature"];
  const OCCASIONS = [["birthday", "Birthday"], ["anniversary", "Anniversary"], ["other", "Other yearly date"]];
  const KIND_NAMES = { event: "event", routine: "routine", yearly: "yearly date" };

  const icon = (paths, size = 14) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
  const ICONS = {
    calendar: icon('<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/>'),
    locked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    unlocked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
    remove: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    add: icon('<path d="M5 12h14"/><path d="M12 5v14"/>'),
    edit: icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
    check: icon('<path d="M20 6 9 17l-5-5"/>'),
    undo: icon('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>'),
    week: icon('<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="M9 10v11"/><path d="M15 10v11"/>'),
    chevron: icon('<path d="m6 9 6 6 6-6"/>'),
    rerun: icon('<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>'),
    download: icon('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
  };

  const escapeHtml = (value) => String(value).replace(/[&<>"']/gu, (character) => `&#${character.charCodeAt(0)};`);

  // ── Dates (the same rules as core.mjs) ──
  const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
  const isIsoDate = (value) => {
    const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
    if (!match) return false;
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };
  const utc = (iso) => {
    const [year, month, day] = iso.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day));
  };
  const addDays = (iso, days) => {
    const date = utc(iso);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 86_400_000);
  // Stories never name a year: dates show as a weekday and day/month ("Friday 11/12"). The stored year only keeps
  // the weekdays right.
  /** "12/3" for a yearly entry's MM-DD. */
  const monthDayText = (monthDay) => {
    const [month, day] = String(monthDay ?? "").split("-").map(Number);
    return month && day ? `${day}/${month}` : "";
  };
  const weekdayOf = (iso) => WEEKDAYS[(utc(iso).getUTCDay() + 6) % 7];
  const formatDate = (iso, { short = false } = {}) => {
    const date = utc(iso);
    const weekday = short ? weekdayOf(iso).slice(0, 3) : weekdayOf(iso);
    return `${weekday} ${date.getUTCDate()}/${date.getUTCMonth() + 1}`;
  };
  const dayLabel = (iso, today) => {
    if (today) {
      const offset = daysBetween(today, iso);
      if (offset === 0) return "Today";
      if (offset === 1) return "Tomorrow";
      if (offset === -1) return "Yesterday";
    }
    return formatDate(iso);
  };
  const timeSortKey = (time) => {
    const text = String(time ?? "").trim().toLowerCase();
    if (!text) return 1440;
    const clock = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/u.exec(text);
    if (clock && (clock[2] !== undefined || clock[3])) {
      let hours = Number(clock[1]);
      if (clock[3] === "pm" && hours < 12) hours += 12;
      if (clock[3] === "am" && hours === 12) hours = 0;
      return hours * 60 + Number(clock[2] ?? 0);
    }
    const words = [["early morning", 360], ["morning", 480], ["noon", 720], ["midday", 720], ["lunch", 750],
      ["afternoon", 870], ["evening", 1080], ["dinner", 1140], ["night", 1260]];
    for (const [word, minutes] of words) if (text.includes(word)) return minutes;
    return 1440;
  };
  /** "Mon–Fri", "Sat, Sun", "Every day". */
  const daysText = (days) => {
    const indexes = WEEKDAYS.map((day, index) => (days.includes(day) ? index : -1)).filter((index) => index >= 0);
    if (indexes.length === 7) return "Every day";
    const runs = [];
    for (const index of indexes) {
      const last = runs[runs.length - 1];
      if (last && index === last[1] + 1) last[1] = index;
      else runs.push([index, index]);
    }
    return runs
      .map(([start, end]) => {
        const first = WEEKDAYS[start].slice(0, 3);
        if (start === end) return first;
        if (end === start + 1) return `${first}, ${WEEKDAYS[end].slice(0, 3)}`;
        return `${first}–${WEEKDAYS[end].slice(0, 3)}`;
      })
      .join(", ");
  };

  // Mirrors Marinara's getAvatarCropStyle, so pictures are framed as in the editors.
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
      return "This device needs Admin Access to edit the calendar. Enter the Engine's Admin Secret under Settings → Advanced → Admin Access.";
    }
    return message || `${fallback} (${response.status}).`;
  }

  /** A small element builder: h("button", { class: "x", onclick }, "Text"). */
  function h(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined || value === null || value === false) continue;
      if (key.startsWith("on") && typeof value === "function") element.addEventListener(key.slice(2), value);
      else if (key === "html") element.innerHTML = value;
      else if (key === "value") element.value = value;
      else if (value === true) element.setAttribute(key, "");
      else element.setAttribute(key, String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      element.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return element;
  }

  const iconButton = (svg, label, onclick, extra = {}) =>
    h("button", { type: "button", class: "icon-button", "aria-label": label, title: label, html: svg, onclick, ...extra });

  const STYLE = `
    :host { display: block; }
    * { box-sizing: border-box; }
    .body { display: grid; gap: 0.5rem; padding: 0.5rem; font: inherit; color: var(--foreground, #f4f4f5);
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); }
    .muted { color: var(--muted-foreground, #a1a1aa); }
    .small { font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); }
    .card { border-radius: var(--radius-sm, 0.5rem); padding: 0.375rem 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .clock { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.125rem 0.5rem; align-items: center; }
    .clock-value { font-weight: 600; font-size: calc(0.875rem * var(--tracker-panel-font-scale, 1)); }
    .list-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0 0.125rem; }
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
    .label { margin: 0; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1));
      font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
    .day { display: grid; gap: 0.25rem; }
    .day-label { margin: 0.25rem 0 0; padding: 0 0.125rem; font-weight: 600; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .item { display: grid; grid-template-columns: 3.4rem minmax(0, 1fr) auto; gap: 0.25rem 0.5rem; align-items: start; }
    .item.locked { box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary, #a78bfa) 40%, transparent); }
    .item.finished .title { text-decoration: line-through; color: var(--muted-foreground, #a1a1aa); }
    .when { padding-top: 0.1rem; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1));
      overflow-wrap: anywhere; }
    .title { overflow-wrap: anywhere; line-height: 1.35; }
    .who { color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); overflow-wrap: anywhere; }
    .badge { display: inline-block; margin-left: 0.25rem; padding: 0 0.3rem; border-radius: 9999px; font-size: calc(0.625rem * var(--tracker-panel-font-scale, 1));
      color: var(--muted-foreground, #a1a1aa); border: 1px solid var(--border, #3f3f46); vertical-align: 1px; }
    .actions { display: flex; gap: 0.125rem; }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 0.25rem; margin: 0; border: 0;
      border-radius: var(--radius-sm, 0.375rem); background: transparent; color: var(--muted-foreground, #a1a1aa); font: inherit; cursor: pointer; }
    .icon-button { width: 1.75rem; height: 1.75rem; }
    .icon-button:hover, .text-button:hover { color: var(--foreground, #f4f4f5); background: color-mix(in oklab, var(--accent, #27272a) 35%, transparent); }
    .icon-button[aria-pressed="true"] { color: var(--primary, #a78bfa); }
    .text-button { padding: 0.3rem 0.5rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .button-row { display: flex; flex-wrap: wrap; gap: 0.25rem; }
    .primary { color: var(--primary-foreground, #18181b); background: var(--primary, #a78bfa); }
    .primary:hover { color: var(--primary-foreground, #18181b); background: color-mix(in oklab, var(--primary, #a78bfa) 85%, white); }
    button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    button:disabled { opacity: 0.45; cursor: default; }
    form { display: grid; gap: 0.375rem; }
    .field { display: grid; gap: 0.125rem; }
    .field-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.375rem; }
    input, select { width: 100%; min-height: 1.9rem; margin: 0; padding: 0.2rem 0.4rem; border: 1px solid var(--border, #3f3f46);
      border-radius: var(--radius-sm, 0.375rem); background: color-mix(in oklab, var(--background, #09090b) 40%, transparent);
      color: var(--foreground, #f4f4f5); font: inherit; color-scheme: dark light; }
    input:focus, select:focus { outline: none; border-color: var(--primary, #a78bfa); }
    .chips { display: flex; flex-wrap: wrap; gap: 0.25rem; }
    .chip { min-height: 1.75rem; padding: 0.15rem 0.5rem; border: 1px solid var(--border, #3f3f46); border-radius: 9999px;
      font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .chip[aria-pressed="true"] { color: var(--foreground, #f4f4f5); border-color: var(--primary, #a78bfa);
      background: color-mix(in oklab, var(--primary, #a78bfa) 22%, transparent); }
    .chip img, .chip .dot { width: 1rem; height: 1rem; border-radius: 9999px; object-fit: cover; }
    details > summary { cursor: pointer; list-style: none; }
    details > summary::-webkit-details-marker { display: none; }
    details > summary .label::before { content: "▸ "; }
    details[open] > summary .label::before { content: "▾ "; }
    .person-label { margin: 0.25rem 0 0; padding: 0 0.125rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .note, .error { margin: 0; padding: 0.25rem 0.125rem; line-height: 1.4; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .note { color: var(--muted-foreground, #a1a1aa); }
    .error { color: var(--destructive, #f87171); }
    dialog { box-sizing: border-box; width: min(64rem, calc(100vw - 1rem)); max-height: calc(100dvh - 1rem); margin: auto;
      padding: 0; border: 1px solid var(--border, #52525b); border-radius: 1rem; background: var(--card, #27272a);
      color: var(--foreground, #f5f5f5); font: inherit; }
    dialog::backdrop { background: rgb(15 12 24 / 65%); }
    .dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.5rem 0.5rem 0.5rem 1rem;
      border-bottom: 1px solid var(--border, #52525b); }
    .dialog-header h2 { margin: 0; font-size: 1rem; }
    .dialog-close { min-width: 44px; min-height: 44px; font-size: 1.25rem; color: inherit; }
    .week { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.5rem; padding: 0.75rem;
      max-height: calc(100dvh - 6rem); overflow: auto; overscroll-behavior: contain; }
    .week-day { display: grid; align-content: start; gap: 0.25rem; min-height: 6rem; }
    .week-day.today { box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary, #a78bfa) 50%, transparent); }
    .week-item { padding: 0.25rem 0.375rem; border-radius: var(--radius-sm, 0.375rem); line-height: 1.3;
      background: color-mix(in oklab, var(--primary, #a78bfa) 16%, transparent); overflow-wrap: anywhere; }
    .week-item.routine { background: transparent; border: 1px dashed color-mix(in oklab, var(--border, #3f3f46) 90%, transparent); }
    .week-item.yearly { box-shadow: inset 3px 0 0 var(--primary, #a78bfa); }
    .world { display: grid; gap: 0.125rem; }
    .world-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
    .world-row { display: grid; grid-template-columns: 5.75rem minmax(0, 1fr) auto; gap: 0.5rem; align-items: center; min-height: 1.75rem; }
    .world-row .field-name { color: var(--muted-foreground, #a1a1aa); font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .world-row .field-value { overflow-wrap: anywhere; line-height: 1.35; }
    .world-row.locked .field-value { color: var(--primary, #a78bfa); }
    @media (pointer: coarse) { .icon-button { width: 2.25rem; height: 2.25rem; } .chip { min-height: 2.25rem; } }
  `;

  class ModernCalendarElement extends HTMLElement {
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
      this._busy = false;
      this._rerunning = false;
      this._collapsed = (() => {
        try {
          return globalThis.localStorage?.getItem(COLLAPSE_KEY) === "1";
        } catch {
          return false;
        }
      })();
      this._form = null; // { mode: "add" | "edit" | "clock", kind, id, draft }
      this._token = 0;
      this._timer = null;
      this._dialog = null;
      this._body = null;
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

    isTrackerView() {
      return this.getAttribute("view") === "tracker";
    }

    syncProps() {
      const chatId = typeof this._props?.chatId === "string" && this._props.chatId ? this._props.chatId : null;
      if (chatId !== this._chatId) {
        this._chatId = chatId;
        this._data = null;
        this._error = "";
        this._form = null;
        this._status = chatId ? "loading" : "idle";
        this.closeDialog(false);
        this.render();
        if (chatId && this.isTrackerView()) void this.load();
        return;
      }
      // Re-drawing while a form is open would throw away what the user is typing.
      if (!this._form) this.render();
      if (chatId && this.isTrackerView() && this._status === "loading") void this.load();
    }

    schedulePoll() {
      clearTimeout(this._timer);
      if (!this.isConnected || !this._chatId || !this.isTrackerView() || document.hidden) return;
      this._timer = setTimeout(() => void this.load({ quiet: true }), POLL_MS);
    }

    async load({ quiet = false } = {}) {
      const chatId = this._chatId;
      if (!chatId) return;
      if (quiet && (this._busy || this._form)) return this.schedulePoll();
      const token = ++this._token;
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/calendar`);
        if (token !== this._token || chatId !== this._chatId) return;
        if (!response.ok) throw new Error(await readError(response, "Could not load the calendar"));
        const body = await response.json();
        if (quiet && (this._busy || this._form)) return this.schedulePoll();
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

    async act(action, { keepForm = false } = {}) {
      const chatId = this._chatId;
      if (!chatId || this._busy) return false;
      this._busy = true;
      this._error = "";
      this.renderStatus();
      this._token += 1; // A poll already in flight must not overwrite the result.
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/calendar/actions`, {
          method: "POST",
          body: action,
        });
        if (chatId !== this._chatId) return false;
        if (!response.ok) throw new Error(await readError(response, "Could not save the calendar"));
        this._data = await response.json();
        this._status = "ready";
        if (!keepForm) this._form = null;
        return true;
      } catch (error) {
        this._error = error instanceof Error ? error.message : String(error);
        return false;
      } finally {
        this._busy = false;
        this.render();
        this.refreshWeek();
        this.schedulePoll();
      }
    }

    // ── Helpers over the loaded calendar ──

    people() {
      return Array.isArray(this._data?.people) ? this._data.people : [];
    }

    nameOf(key) {
      return this.people().find((person) => person.key === key)?.name ?? key;
    }

    today() {
      const date = this._data?.clock?.date;
      return isIsoDate(date) ? date : null;
    }

    entries(kind) {
      return (Array.isArray(this._data?.entries) ? this._data.entries : []).filter((entry) => entry.kind === kind);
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
      // The section is drawn into one lasting container, so an open week view beside it stays open and modal.
      if (!this._body || this._body.getRootNode() !== this.shadowRoot) {
        this.closeDialog(false);
        this.replaceChildren();
        this._body = h("div", { class: "body" });
        this.shadowRoot.replaceChildren(h("style", {}, STYLE), this._body);
      }
      const body = this._body;
      body.replaceChildren();
      if (view !== "tracker" || !this._chatId) return;
      body.append(this.renderSectionHead());
      if (this._collapsed) {
        if (this._rerunning) body.append(h("p", { class: "note" }, "Rerunning the calendar…"));
        else if (this._error) body.append(h("p", { class: "error", role: "alert" }, this._error));
        return;
      }
      if (this._status === "loading") {
        body.append(h("p", { class: "note" }, "Loading…"));
        return;
      }
      if (this._status === "error" && !this._data) {
        body.append(h("p", { class: "error", role: "alert" }, this._error));
        return;
      }
      body.append(this.renderClock(), this.renderEvents(), this.renderYearlyList(), this.renderRoutines(), h("div", { class: "status", "aria-live": "polite" }));
      this.renderStatus();
    }

    renderStatus() {
      const slot = this.shadowRoot.querySelector(".status");
      if (!slot) return;
      slot.replaceChildren();
      if (this._error) slot.append(h("p", { class: "error", role: "alert" }, this._error));
      else if (this._rerunning) slot.append(h("p", { class: "note" }, "Rerunning the calendar…"));
      else if (this._busy) slot.append(h("p", { class: "note" }, "Saving…"));
    }

    /** Header like the built-in tracker sections: the chevron, icon and title toggle collapse; the rerun sits beside it. */
    renderSectionHead() {
      const collapsed = this._collapsed;
      const head = h("button", {
        type: "button",
        class: "section-head",
        "aria-expanded": String(!collapsed),
        title: `${collapsed ? "Expand" : "Collapse"} Calendar`,
        html: `<span class="chevron${collapsed ? " collapsed" : ""}">${ICONS.chevron}</span><span class="section-icon">${ICONS.calendar}</span><span class="section-title">Calendar</span>`,
        onclick: () => {
          this._collapsed = !collapsed;
          try {
            globalThis.localStorage?.setItem(COLLAPSE_KEY, this._collapsed ? "1" : "0");
          } catch {
            // Storage can be blocked; the section still toggles for this session.
          }
          this.render();
          this.shadowRoot.querySelector(".section-head")?.focus();
        },
      });
      const rerun = iconButton(
        ICONS.rerun,
        this._rerunning ? "Rerunning the calendar" : "Rerun the calendar",
        () => void this.rerun(),
        { class: `icon-button rerun${this._rerunning ? " spinning" : ""}`, title: this._rerunning ? "Rerunning…" : "Rerun only the calendar on the latest message", disabled: this._rerunning || !this._chatId },
      );
      return h("div", { class: "section-bar" }, head, rerun);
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
          else if (event?.type === "agent_error") failure = event.data?.error || "The calendar's run failed.";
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

    worldValue(field) {
      const clock = this._data?.clock ?? {};
      if (field === "date") return clock.date ? formatDate(clock.date) : clock.day ?? "";
      return clock[field] ?? "";
    }

    renderClock() {
      if (this._form?.mode === "clock") return h("div", { class: "card" }, this.renderClockForm());
      const locks = new Set(Array.isArray(this._data?.locks) ? this._data.locks : []);
      const card = h("section", { class: "card world", "aria-label": "Story time and place" },
        h("div", { class: "world-head" },
          h("p", { class: "label" }, "Story time and place"),
          iconButton(ICONS.edit, "Set the story time and place", () => this.openForm({ mode: "clock" }))));
      for (const [field, label] of WORLD_ROWS) {
        const value = this.worldValue(field);
        const locked = locks.has(field);
        card.append(h("div", { class: `world-row${locked ? " locked" : ""}` },
          h("span", { class: "field-name" }, label),
          h("span", { class: value ? "field-value" : "field-value muted" }, value || "Not set"),
          iconButton(locked ? ICONS.locked : ICONS.unlocked, locked ? `Unlock ${label.toLowerCase()}` : `Lock ${label.toLowerCase()}`,
            () => void this.act({ type: "lockField", field, locked: !locked }),
            { "aria-pressed": locked ? "true" : "false", title: locked ? `Locked: the calendar won't change the ${label.toLowerCase()}` : `Lock to keep the ${label.toLowerCase()} as it is` })));
      }
      if (this._data?.worldStateActive) {
        card.append(h("div", { class: "small muted" }, "World State is also on in this chat and keeps the same fields with a call of its own. Remove it under Chat Settings → Agents to save that call."));
      }
      if (this._data?.scope === "group") card.append(h("div", { class: "small muted" }, "Plans are shared by the chats of this story; each chat keeps its own time and place."));
      return card;
    }

    renderEvents() {
      const today = this.today();
      const events = this.entries("event").filter((entry) => {
        if (!entry.date || !today) return true;
        const offset = daysBetween(today, entry.date);
        if (offset >= -1) return true;
        return entry.status === "planned" && offset >= -7; // Recent plans nobody marked done stay in view.
      });
      const section = h("section", { class: "day", "aria-label": "Coming up" });
      section.append(
        h("div", { class: "list-head" },
          h("p", { class: "label" }, "Coming up"),
          h("button", { type: "button", class: "text-button", onclick: () => this.openWeek(), "aria-haspopup": "dialog", html: `${ICONS.week}<span>Week</span>` })),
      );
      const groups = new Map();
      const soonYearly = this.entries("yearly").filter((entry) => entry.next && entry.next.inDays <= LIMITS.yearlyDays);
      for (const entry of [...events, ...soonYearly]) {
        const key = entry.kind === "yearly" ? entry.next.date : entry.date ?? `~${entry.day ?? ""}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(entry);
      }
      const keys = [...groups.keys()].sort((left, right) => {
        if (left.startsWith("~") !== right.startsWith("~")) return left.startsWith("~") ? 1 : -1;
        if (left.startsWith("~")) return WEEKDAYS.indexOf(left.slice(1)) - WEEKDAYS.indexOf(right.slice(1));
        return left < right ? -1 : 1;
      });
      if (keys.length === 0 && !(this._form?.mode === "add" && this._form.kind === "event")) {
        section.append(h("p", { class: "note" }, "No plans yet. The calendar adds them when the story sets them, or add one yourself."));
      }
      for (const key of keys) {
        const label = key.startsWith("~") ? (key.length > 1 ? `${key.slice(1)} (date not set)` : "Date not set") : dayLabel(key, today);
        section.append(h("p", { class: "day-label" }, label));
        const sortKey = (entry) => (entry.kind === "yearly" ? -1 : timeSortKey(entry.time));
        for (const entry of groups.get(key).sort((a, b) => sortKey(a) - sortKey(b))) {
          // A yearly date shown here is edited in its own list, so it never opens a second form.
          if (entry.kind === "yearly") section.append(this.renderYearly(entry, { compact: true }));
          else section.append(this._form?.mode === "edit" && this._form.id === entry.id ? h("div", { class: "card" }, this.renderEntryForm()) : this.renderEvent(entry));
        }
      }
      if (this._form?.mode === "add" && this._form.kind === "event") section.append(h("div", { class: "card" }, this.renderEntryForm()));
      else section.append(h("div", { class: "button-row" },
        h("button", { type: "button", class: "text-button", onclick: () => this.openForm({ mode: "add", kind: "event" }), html: `${ICONS.add}<span>Add event</span>` })));
      return section;
    }

    /** A toggle chip for one person, adding them to or taking them out of `draft[field]`. */
    personChip(person, draft, field) {
      const on = () => (draft[field].includes(person.key) ? "true" : "false");
      const chip = h("button", { type: "button", class: "chip", "aria-pressed": on() });
      if (person.avatar?.url) {
        const frame = h("span", { style: "position:relative;display:inline-flex;width:1rem;height:1rem;overflow:hidden;border-radius:9999px" });
        const img = h("img", { src: person.avatar.url, alt: "" });
        Object.assign(img.style, avatarCropStyle(person.avatar.crop));
        img.addEventListener("error", () => frame.remove());
        frame.append(img);
        chip.append(frame);
      }
      chip.append(person.name);
      chip.addEventListener("click", () => {
        draft[field] = draft[field].includes(person.key) ? draft[field].filter((key) => key !== person.key) : [...draft[field], person.key];
        chip.setAttribute("aria-pressed", on());
      });
      return chip;
    }

    whoLine(entry) {
      const names = (entry.who ?? []).map((key) => this.nameOf(key));
      const knows = entry.public ? "Everyone knows" : entry.knownBy?.length ? `Also knows: ${entry.knownBy.map((key) => this.nameOf(key)).join(", ")}` : "";
      const text = [names.join(", "), knows].filter(Boolean).join(" · ");
      return text ? h("div", { class: "who" }, text) : null;
    }

    renderEvent(entry) {
      const finished = entry.status !== "planned";
      const done = entry.status === "done";
      return h(
        "div",
        { class: `card item${entry.locked ? " locked" : ""}${finished ? " finished" : ""}`, "data-entry": entry.id },
        h("div", { class: "when" }, entry.time || "—"),
        h("div", {},
          h("div", { class: "title" }, entry.title,
            finished ? h("span", { class: "badge" }, done ? "done" : "cancelled") : null),
          this.whoLine(entry),
          entry.note ? h("div", { class: "who" }, entry.note) : null),
        h("div", { class: "actions" },
          iconButton(finished ? ICONS.undo : ICONS.check, finished ? `Mark ${entry.title} as planned again` : `Mark ${entry.title} as done`,
            () => void this.act({ type: "setStatus", id: entry.id, status: finished ? "planned" : "done" })),
          this.lockButton(entry),
          iconButton(ICONS.edit, `Edit ${entry.title}`, () => this.openForm({ mode: "edit", id: entry.id })),
          iconButton(ICONS.remove, `Delete ${entry.title}`, () => this.confirmDelete(entry))),
      );
    }

    lockButton(entry) {
      return iconButton(entry.locked ? ICONS.locked : ICONS.unlocked,
        entry.locked ? `Unlock ${entry.title}` : `Lock ${entry.title}`,
        () => void this.act({ type: "lock", id: entry.id, locked: !entry.locked }),
        { "aria-pressed": entry.locked ? "true" : "false", title: entry.locked ? "Locked: the calendar won't change it" : "Lock to stop the calendar changing it" });
    }

    confirmDelete(entry) {
      if (globalThis.confirm && !globalThis.confirm(`Delete "${entry.title}" from the calendar? This can't be undone.`)) return;
      void this.act({ type: "delete", id: entry.id });
    }

    renderRoutines() {
      const routines = this.entries("routine");
      const details = h("details", { class: "day" });
      if (this._routinesOpen ?? routines.length <= 6) details.open = true;
      details.addEventListener("toggle", () => {
        this._routinesOpen = details.open;
      });
      details.append(h("summary", {}, h("span", { class: "label" }, `Routines (${routines.length})`)));
      const byPerson = new Map();
      for (const routine of routines) {
        const key = routine.who?.[0] ?? "";
        if (!byPerson.has(key)) byPerson.set(key, []);
        byPerson.get(key).push(routine);
      }
      if (routines.length === 0 && !(this._form?.mode === "add" && this._form.kind === "routine")) {
        details.append(h("p", { class: "note" }, "Weekly habits, such as work shifts or classes. Add them, or import the characters' Conversation schedules."));
      }
      for (const [key, list] of byPerson) {
        details.append(h("p", { class: "person-label" }, key ? this.nameOf(key) : "Nobody named"));
        for (const routine of list) {
          details.append(this._form?.mode === "edit" && this._form.id === routine.id ? h("div", { class: "card" }, this.renderEntryForm()) : this.renderRoutine(routine));
        }
      }
      if (this._form?.mode === "add" && this._form.kind === "routine") {
        details.append(h("div", { class: "card" }, this.renderEntryForm()));
      } else {
        const importable = this.people().filter((person) => person.hasSchedule);
        details.append(h("div", { class: "button-row" },
          h("button", { type: "button", class: "text-button", onclick: () => this.openForm({ mode: "add", kind: "routine" }), html: `${ICONS.add}<span>Add routine</span>` }),
          importable.length
            ? h("button", {
              type: "button",
              class: "text-button",
              title: `Copies the weekly schedules of ${importable.map((person) => person.name).join(", ")}. Importing again replaces the copy.`,
              onclick: () => void this.act({ type: "importRoutines" }),
              html: `${ICONS.download}<span>Import Conversation schedules</span>`,
            })
            : null));
      }
      return details;
    }

    renderRoutine(routine) {
      return h(
        "div",
        { class: `card item${routine.locked ? " locked" : ""}`, "data-entry": routine.id },
        h("div", { class: "when" }, daysText(routine.days)),
        h("div", {},
          h("div", { class: "title" }, routine.title),
          h("div", { class: "who" }, [routine.time, routine.who.length > 1 ? routine.who.map((key) => this.nameOf(key)).join(", ") : ""].filter(Boolean).join(" · "))),
        h("div", { class: "actions" },
          this.lockButton(routine),
          iconButton(ICONS.edit, `Edit ${routine.title}`, () => this.openForm({ mode: "edit", id: routine.id })),
          iconButton(ICONS.remove, `Delete ${routine.title}`, () => this.confirmDelete(routine))),
      );
    }

    renderYearlyList() {
      const list = this.entries("yearly").sort((left, right) => {
        const leftDays = left.next?.inDays ?? 400;
        const rightDays = right.next?.inDays ?? 400;
        return leftDays - rightDays || String(left.monthDay).localeCompare(String(right.monthDay));
      });
      const details = h("details", { class: "day" });
      if (this._yearlyOpen ?? list.length <= 4) details.open = true;
      details.addEventListener("toggle", () => {
        this._yearlyOpen = details.open;
      });
      details.append(h("summary", {}, h("span", { class: "label" }, `Birthdays and anniversaries (${list.length})`)));
      if (list.length === 0 && !(this._form?.mode === "add" && this._form.kind === "yearly")) {
        details.append(h("p", { class: "note" }, "Dates that come back every year. The calendar adds them when the story mentions one, or add one yourself."));
      }
      for (const entry of list) {
        details.append(this._form?.mode === "edit" && this._form.id === entry.id ? h("div", { class: "card" }, this.renderEntryForm()) : this.renderYearly(entry));
      }
      if (this._form?.mode === "add" && this._form.kind === "yearly") details.append(h("div", { class: "card" }, this.renderEntryForm()));
      else details.append(h("div", { class: "button-row" },
        h("button", { type: "button", class: "text-button", onclick: () => this.openForm({ mode: "add", kind: "yearly" }), html: `${ICONS.add}<span>Add birthday or anniversary</span>` })));
      return details;
    }

    renderYearly(entry, { compact = false } = {}) {
      const next = entry.next;
      const away = next ? (next.inDays === 0 ? "today" : next.inDays === 1 ? "tomorrow" : `in ${next.inDays} days`) : "";
      const detail = [compact ? "" : away, entry.who?.length ? entry.who.map((key) => this.nameOf(key)).join(", ") : ""]
        .filter(Boolean).join(" · ");
      const occasion = OCCASIONS.find(([value]) => value === entry.occasion)?.[0] ?? "other";
      return h(
        "div",
        { class: `card item${entry.locked ? " locked" : ""}`, "data-entry": compact ? undefined : entry.id },
        h("div", { class: "when" }, compact ? "Yearly" : monthDayText(entry.monthDay)),
        h("div", {},
          h("div", { class: "title" }, entry.title, occasion !== "other" ? h("span", { class: "badge" }, occasion) : null),
          detail ? h("div", { class: "who" }, detail) : null,
          entry.note && !compact ? h("div", { class: "who" }, entry.note) : null),
        compact ? h("div", {}) : h("div", { class: "actions" },
          this.lockButton(entry),
          iconButton(ICONS.edit, `Edit ${entry.title}`, () => this.openForm({ mode: "edit", id: entry.id })),
          iconButton(ICONS.remove, `Delete ${entry.title}`, () => this.confirmDelete(entry))),
      );
    }

    // ── Forms ──

    openForm(form) {
      if (this._busy) return;
      const entry = form.id ? (this._data?.entries ?? []).find((item) => item.id === form.id) : null;
      const personaKey = this.people().find((person) => person.key.startsWith("persona:"))?.key;
      let draft;
      if (form.mode === "clock") {
        const clock = this._data?.clock ?? {};
        draft = { date: clock.date ?? "", day: clock.date ? "" : clock.day ?? "", time: clock.time ?? "" };
        for (const field of PLACE_FIELDS) draft[field] = clock[field] ?? "";
      } else if (entry) {
        draft = { ...entry, who: [...(entry.who ?? [])], knownBy: [...(entry.knownBy ?? [])], days: [...(entry.days ?? [])] };
        if (entry.kind === "yearly") {
          const [month, day] = String(entry.monthDay ?? "").split("-");
          Object.assign(draft, { month: String(Number(month) || ""), dayOfMonth: String(Number(day) || "") });
        }
      } else if (form.kind === "yearly") {
        draft = { kind: "yearly", title: "", month: "", dayOfMonth: "", occasion: "birthday", who: [], note: "" };
      } else {
        draft = form.kind === "routine"
          ? { kind: "routine", title: "", time: "", days: [], who: personaKey ? [personaKey] : [], note: "" }
          : { kind: "event", title: "", date: this.today() ?? "", day: "", time: "", who: personaKey ? [personaKey] : [], note: "" };
      }
      this._form = { ...form, kind: entry?.kind ?? form.kind, draft };
      this._error = "";
      this.render();
      this.shadowRoot.querySelector("form input, form select")?.focus();
    }

    closeForm() {
      const id = this._form?.id;
      this._form = null;
      this._error = "";
      this.render();
      if (id) this.shadowRoot.querySelector(`[data-entry="${id}"] button`)?.focus();
    }

    renderClockForm() {
      const draft = this._form.draft;
      const form = h("form", { "aria-label": "Story date and time" });
      // A date only. An older clock that knows just a weekday keeps it until a date is picked.
      const date = h("input", { type: "date", value: draft.date, "aria-label": "Story date" });
      date.addEventListener("input", () => {
        draft.date = date.value;
      });
      const time = h("input", { type: "text", value: draft.time, maxlength: LIMITS.time, placeholder: "18:40, evening…", "aria-label": "Story time of day" });
      time.addEventListener("input", () => {
        draft.time = time.value;
      });
      const placeInputs = [["location", "Location", "Luca's flat, Old Town, Zurich"], ["weather", "Weather", "Light rain"], ["temperature", "Temperature", "9°C"]]
        .map(([field, label, placeholder]) => {
          const input = h("input", { type: "text", value: draft[field], maxlength: LIMITS.world, placeholder, "aria-label": label });
          input.addEventListener("input", () => {
            draft[field] = input.value;
          });
          return h("label", { class: "field" }, h("span", { class: "small muted" }, label), input);
        });
      form.append(
        h("p", { class: "label" }, "Story time and place"),
        h("label", { class: "field" }, h("span", { class: "small muted" }, "Date"), date),
        h("p", { class: "small muted", style: "margin:0" }, "The year only fixes the weekday. The calendar and the model never see it."),
        h("label", { class: "field" }, h("span", { class: "small muted" }, "Time"), time),
        ...placeInputs,
        this.formButtons(),
      );
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const action = { type: "clock", date: draft.date || null, day: draft.date ? null : draft.day || null, time: draft.time };
        for (const field of PLACE_FIELDS) action[field] = draft[field];
        void this.act(action);
      });
      form.addEventListener("keydown", (event) => this.escapeCloses(event));
      return form;
    }

    renderEntryForm() {
      const { draft, mode } = this._form;
      const isRoutine = draft.kind === "routine";
      const isYearly = draft.kind === "yearly";
      const heading = `${mode === "add" ? "New" : "Edit"} ${KIND_NAMES[draft.kind] ?? "event"}`;
      const form = h("form", { "aria-label": heading });
      const placeholder = isRoutine ? "Clinic shift" : isYearly ? "Mara's birthday" : "Dinner at Luca's";
      const title = h("input", { type: "text", value: draft.title, maxlength: LIMITS.title, required: true, placeholder, "aria-label": "Title" });
      title.addEventListener("input", () => {
        draft.title = title.value;
      });
      const time = h("input", { type: "text", value: draft.time ?? "", maxlength: LIMITS.time, placeholder: isRoutine ? "09:00-17:00" : "19:00, evening…", "aria-label": "Time" });
      time.addEventListener("input", () => {
        draft.time = time.value;
      });
      form.append(h("p", { class: "label" }, heading),
        h("label", { class: "field" }, h("span", { class: "small muted" }, "Title"), title));

      if (isYearly) {
        const month = h("select", { "aria-label": "Month", required: true },
          h("option", { value: "" }, "—"), MONTHS.map((name, index) => h("option", { value: String(index + 1) }, name)));
        month.value = draft.month;
        month.addEventListener("change", () => {
          draft.month = month.value;
        });
        const dayOfMonth = h("input", { type: "number", min: 1, max: 31, value: draft.dayOfMonth, required: true, "aria-label": "Day of the month" });
        dayOfMonth.addEventListener("input", () => {
          draft.dayOfMonth = dayOfMonth.value;
        });
        const occasion = h("select", { "aria-label": "Kind of date" }, OCCASIONS.map(([value, label]) => h("option", { value }, label)));
        occasion.value = draft.occasion ?? "other";
        occasion.addEventListener("change", () => {
          draft.occasion = occasion.value;
        });
        form.append(h("div", { class: "field-row" },
          h("label", { class: "field" }, h("span", { class: "small muted" }, "Month"), month),
          h("label", { class: "field" }, h("span", { class: "small muted" }, "Day"), dayOfMonth)),
        h("label", { class: "field" }, h("span", { class: "small muted" }, "Kind"), occasion));
      } else if (isRoutine) {
        const days = h("div", { class: "chips", role: "group", "aria-label": "Weekdays" });
        for (const name of WEEKDAYS) {
          const chip = h("button", { type: "button", class: "chip", "aria-pressed": draft.days.includes(name) ? "true" : "false", "aria-label": name }, name.slice(0, 3));
          chip.addEventListener("click", () => {
            draft.days = draft.days.includes(name) ? draft.days.filter((day) => day !== name) : [...draft.days, name];
            chip.setAttribute("aria-pressed", draft.days.includes(name) ? "true" : "false");
          });
          days.append(chip);
        }
        form.append(h("div", { class: "field" }, h("span", { class: "small muted" }, "Days"), days),
          h("label", { class: "field" }, h("span", { class: "small muted" }, "Time"), time));
      } else {
        // A date only. An event the agent saved with just a weekday keeps it until a date is picked.
        const date = h("input", { type: "date", value: draft.date ?? "", "aria-label": "Date" });
        date.addEventListener("input", () => {
          draft.date = date.value;
        });
        form.append(h("label", { class: "field" }, h("span", { class: "small muted" }, "Date"), date),
        h("label", { class: "field" }, h("span", { class: "small muted" }, "Time"), time));
      }

      const known = new Set(this.people().map((person) => person.key));
      const chipsFor = (field, label) => {
        draft[field] = Array.isArray(draft[field]) ? draft[field] : [];
        const group = h("div", { class: "chips", role: "group", "aria-label": label });
        for (const person of this.people()) group.append(this.personChip(person, draft, field));
        return group;
      };
      const people = chipsFor("who", "Who");
      const others = h("input", {
        type: "text",
        value: draft.who.filter((key) => !known.has(key)).join(", "),
        placeholder: "Anyone else, separated by commas",
        "aria-label": "Other people",
      });
      const isEvent = !isYearly && !isRoutine;
      // Events only: who knows about it without taking part, or everyone.
      const knowers = isEvent ? chipsFor("knownBy", "Also knows") : null;
      const otherKnowers = h("input", {
        type: "text",
        value: (draft.knownBy ?? []).filter((key) => !known.has(key)).join(", "),
        placeholder: "Anyone else, separated by commas",
        "aria-label": "Others who know",
      });
      const everyone = h("input", { type: "checkbox", "aria-label": "Everyone knows" });
      everyone.checked = draft.public === true;
      everyone.addEventListener("change", () => {
        draft.public = everyone.checked;
        if (knowers) knowers.hidden = otherKnowers.hidden = everyone.checked;
      });
      if (knowers) knowers.hidden = otherKnowers.hidden = everyone.checked;
      const note = h("input", { type: "text", value: draft.note ?? "", maxlength: LIMITS.note, placeholder: "Optional", "aria-label": "Note" });
      note.addEventListener("input", () => {
        draft.note = note.value;
      });
      form.append(h("div", { class: "field" }, h("span", { class: "small muted" }, "Who"), people, others),
        isEvent
          ? h("div", { class: "field" }, h("span", { class: "small muted" }, "Also knows about it"), knowers, otherKnowers,
            h("label", { class: "small", style: "display:flex;gap:0.375rem;align-items:center" }, everyone, "Everyone knows"))
          : null,
        h("label", { class: "field" }, h("span", { class: "small muted" }, "Note"), note),
        this.formButtons());
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const extra = others.value.split(",").map((name) => name.trim().slice(0, LIMITS.name)).filter(Boolean);
        const who = [...draft.who.filter((key) => known.has(key)), ...extra].filter((key, index, all) => all.indexOf(key) === index).slice(0, LIMITS.who);
        const extraKnowers = otherKnowers.value.split(",").map((name) => name.trim().slice(0, LIMITS.name)).filter(Boolean);
        const knownBy = [...(draft.knownBy ?? []).filter((key) => known.has(key)), ...extraKnowers]
          .filter((key, index, all) => all.indexOf(key) === index && !who.includes(key)).slice(0, LIMITS.who);
        const pad = (value) => String(value).padStart(2, "0");
        const entry = isYearly
          ? { kind: "yearly", title: draft.title, monthDay: `${pad(draft.month)}-${pad(draft.dayOfMonth)}`, occasion: draft.occasion, who, note: draft.note }
          : isRoutine
            ? { kind: "routine", title: draft.title, time: draft.time, days: draft.days, who, note: draft.note }
            : { kind: "event", title: draft.title, date: draft.date || null, day: draft.date ? null : draft.day || null, time: draft.time, who, knownBy, public: draft.public === true, note: draft.note, status: draft.status ?? "planned" };
        if (isRoutine && entry.days.length === 0) {
          this._error = "Pick at least one weekday.";
          this.renderStatus();
          return;
        }
        void this.act(mode === "add" ? { type: "add", entry } : { type: "edit", id: this._form.id, entry }, { keepForm: false });
      });
      form.addEventListener("keydown", (event) => this.escapeCloses(event));
      return form;
    }

    formButtons() {
      return h("div", { class: "button-row" },
        h("button", { type: "submit", class: "text-button primary" }, "Save"),
        h("button", { type: "button", class: "text-button", onclick: () => this.closeForm() }, "Cancel"));
    }

    escapeCloses(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.closeForm();
      }
    }

    // ── Week view ──

    openWeek() {
      if (this._dialog || !this.isConnected) return;
      const dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") return;
      dialog.setAttribute("aria-labelledby", "calendar-week-title");
      dialog.innerHTML = `<div class="dialog-header"><h2 id="calendar-week-title">This week</h2><button type="button" class="dialog-close" aria-label="Close" autofocus>×</button></div><div class="week"></div>`;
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
      this._weekOpener = this.shadowRoot.activeElement;
      this.refreshWeek();
    }

    refreshWeek() {
      const grid = this._dialog?.querySelector(".week");
      if (!grid) return;
      const today = this.today();
      const startDay = today ? weekdayOf(today) : this._data?.clock?.day ?? "Monday";
      const start = WEEKDAYS.indexOf(startDay);
      const days = Array.from({ length: 7 }, (_, offset) => {
        const name = WEEKDAYS[(start + offset) % 7];
        return { name, date: today ? addDays(today, offset) : null };
      });
      this._dialog.querySelector("h2").textContent = today ? `Week from ${formatDate(today)}` : "Week";
      grid.replaceChildren();
      for (const day of days) {
        const items = [
          ...this.entries("routine").filter((entry) => entry.days.includes(day.name)).map((entry) => ({ entry, routine: true })),
          ...this.entries("event").filter((entry) => entry.status !== "cancelled" && (entry.date ? entry.date === day.date : entry.day === day.name))
            .map((entry) => ({ entry, routine: false })),
          ...this.entries("yearly").filter((entry) => day.date && entry.next?.date === day.date).map((entry) => ({ entry, yearly: true })),
        ].sort((left, right) => (left.yearly ? -1 : timeSortKey(left.entry.time)) - (right.yearly ? -1 : timeSortKey(right.entry.time)));
        const column = h("section", { class: `card week-day${day.date && day.date === today ? " today" : ""}`, "aria-label": day.date ? formatDate(day.date) : day.name },
          h("p", { class: "day-label", style: "margin:0" }, day.date ? formatDate(day.date, { short: true }) : day.name));
        if (items.length === 0) column.append(h("p", { class: "small muted", style: "margin:0" }, "Nothing planned"));
        for (const { entry, routine, yearly } of items) {
          const names = (entry.who ?? []).map((key) => this.nameOf(key)).join(", ");
          const extra = names;
          column.append(h("div", { class: `week-item small${routine ? " routine" : ""}${yearly ? " yearly" : ""}` },
            h("div", {}, h("strong", {}, !yearly && entry.time ? `${entry.time} ` : ""), entry.title, entry.status === "done" ? " ✓" : ""),
            extra ? h("div", { class: "muted" }, extra) : null));
        }
        grid.append(column);
      }
      const undated = this.entries("event").filter((entry) => entry.status === "planned" && !entry.date && !entry.day);
      if (undated.length > 0) {
        const column = h("section", { class: "card week-day", "aria-label": "No date yet" }, h("p", { class: "day-label", style: "margin:0" }, "No date yet"));
        for (const entry of undated) column.append(h("div", { class: "week-item small" }, entry.title));
        grid.append(column);
      }
    }

    closeDialog(restoreFocus = true) {
      const dialog = this._dialog;
      if (!dialog) return;
      this._dialog = null;
      try {
        if (dialog.open) dialog.close();
      } catch {
        // Removing it below is enough.
      }
      dialog.remove();
      const launcher = this.querySelector("[data-calendar-launcher]");
      launcher?.setAttribute("aria-expanded", "false");
      if (!restoreFocus || !this.isConnected) return;
      if (launcher) launcher.focus();
      else this.shadowRoot.querySelector('button[aria-haspopup="dialog"]')?.focus();
    }

    // ── The `roleplay-tracker` slot ──
    // A small control in the chat's tracker bar, also used as this section's icon in the tracker window. Marinara only
    // draws a package's tracker-window section when the package has this slot.
    renderToolbar() {
      this._body = null;
      const hostClass = typeof this._props?.toolbarButtonClass === "string" ? this._props.toolbarButtonClass.trim() : "";
      if (this._props?.mobileCompact) {
        // On phones there is no tracker window, so the button opens the calendar in a dialog.
        if (!this.querySelector("[data-calendar-launcher]")) {
          this.shadowRoot.innerHTML = `<style>:host { display: contents; } ${STYLE.slice(STYLE.indexOf("dialog {"), STYLE.indexOf(".week {"))}
            dialog { width: min(32rem, calc(100vw - 1rem)); margin: auto auto 0.5rem; }
            .dialog-body { max-height: calc(100dvh - 6rem); overflow: auto; overscroll-behavior: contain; }
            button { border: 0; background: transparent; }</style><slot></slot>`;
          this.innerHTML = `<button type="button" class="${escapeHtml(hostClass)}" data-calendar-launcher aria-label="Open ${SECTION_TITLE}" aria-haspopup="dialog" aria-expanded="false" style="min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center">${ICONS.calendar}</button>`;
          this.querySelector("[data-calendar-launcher]").addEventListener("click", () => this.openMobileDialog());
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
        this.innerHTML = `<span class="${escapeHtml(hostClass)}" role="img" aria-label="${SECTION_TITLE}" title="${SECTION_TITLE}" style="pointer-events:none">${ICONS.calendar}</span>`;
        return;
      }
      this.replaceChildren();
      this.shadowRoot.innerHTML = `<style>:host { display: contents; } span { display: inline-flex; align-items: center; justify-content: center; min-width: 1.5rem; min-height: 1.5rem; opacity: 0.75; }</style><span role="img" aria-label="${SECTION_TITLE}">${ICONS.calendar}</span>`;
    }

    openMobileDialog() {
      if (this._dialog || !this.isConnected) return;
      const dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") return;
      dialog.setAttribute("aria-labelledby", "calendar-dialog-title");
      dialog.innerHTML = `<div class="dialog-header"><h2 id="calendar-dialog-title">${SECTION_TITLE}</h2><button type="button" class="dialog-close" aria-label="Close" autofocus>×</button></div><div class="dialog-body"></div>`;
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
      const calendar = document.createElement(TAG_NAME);
      calendar.setAttribute("view", "tracker");
      calendar.capabilityProps = this._props;
      dialog.querySelector(".dialog-body").append(calendar);
      this.querySelector("[data-calendar-launcher]")?.setAttribute("aria-expanded", "true");
    }
  }

  ModernCalendarElement.contract = Object.freeze({ packageId: "modern-calendar", schemaVersion: 1 });
  if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, ModernCalendarElement);
})();
