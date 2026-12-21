"use strict";

// Modern Writing Coach in the page. One element, three places:
// - `conversation-toolbar`: the coach's small chat window, with Check draft and a summary of the last check.
// - `roleplay-tracker`: its icon on the chat's tracker bar (Marinara only draws the tracker-window section when a
//   package has this slot). On phones it opens the notes in a dialog.
// - `tracker-panel`: the coach's section in the tracker window, with every note, earlier checks and settings.
// Both toolbar places get view="toolbar"; the chat window's props carry the chat's characters and persona, the tracker
// bar's carry the tracker lock state, which tells them apart. Everything goes through the package's own routes, and
// styling uses the host theme variables.
(() => {
  const TAG_NAME = "marinara-capability-modern-writing-coach";
  const API_ROOT = "/api/modern-writing-coach/v1/chats";
  const PACKAGE_ID = "modern-writing-coach";
  const SECTION_TITLE = "Writing Coach";
  const POLL_MS = 8000;
  const COLLAPSE_KEY = "modern-writing-coach:collapsed";
  const CHANGED_EVENT = "modern-writing-coach:changed";
  const COMPOSER_SELECTOR = "textarea.mari-chat-input-textarea";
  const NON_TEXT_PROVIDERS = new Set(["image_generation", "video_generation", "audio", "decision"]);

  const icon = (paths, size = 14) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
  const ICONS = {
    coach: icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/><path d="m15 5 3 3"/>'),
    chevron: icon('<path d="m6 9 6 6 6-6"/>'),
    copy: icon('<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
    check: icon('<path d="M20 6 9 17l-5-5"/>'),
    remove: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    open: icon('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  };

  const escapeHtml = (value) => String(value).replace(/[&<>"']/gu, (character) => `&#${character.charCodeAt(0)};`);

  // ── The message box ──
  // The Engine's own end-to-end tests find the composer by this class. The call window's box shares it, so the one
  // focused last wins, then a visible one outside a dialog.
  let lastComposer = null;
  document.addEventListener(
    "focusin",
    (event) => {
      const target = event.composedPath?.()[0] ?? event.target;
      if (target instanceof HTMLTextAreaElement && target.matches(COMPOSER_SELECTOR)) lastComposer = target;
    },
    true,
  );
  const isVisible = (element) => element.getClientRects().length > 0;
  function findComposer() {
    if (lastComposer?.isConnected && isVisible(lastComposer)) return lastComposer;
    const boxes = [...document.querySelectorAll(COMPOSER_SELECTOR)].filter(isVisible);
    return boxes.find((box) => !box.closest('dialog, [role="dialog"]')) ?? boxes[0] ?? null;
  }

  /** Select a note's words in the message box. Returns false when the draft no longer contains them. */
  function selectInComposer(quote) {
    const box = findComposer();
    if (!box) return false;
    let at = box.value.indexOf(quote);
    if (at < 0) at = box.value.toLowerCase().indexOf(quote.toLowerCase());
    if (at < 0) return false;
    box.focus();
    box.setSelectionRange(at, at + quote.length);
    // Moving the selection doesn't scroll a text area; blurring and refocusing does in every engine.
    box.blur();
    box.focus();
    return true;
  }

  // ── Requests ──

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
      return "This device needs Admin Access to use the coach. Enter the Engine's Admin Secret under Settings → Advanced → Admin Access.";
    }
    return message || `${fallback} (${response.status}).`;
  }

  let connectionsRequest = null;
  function loadConnections() {
    connectionsRequest ??= apiFetch("/api/connections")
      .then((response) => (response.ok ? response.json() : []))
      .then((list) =>
        (Array.isArray(list) ? list : [])
          .filter((connection) => typeof connection?.id === "string" && !NON_TEXT_PROVIDERS.has(connection.provider))
          .map((connection) => {
            const name = connection.name || connection.provider || connection.id;
            return { id: connection.id, label: connection.model ? `${name} · ${connection.model}` : name };
          }),
      )
      .catch(() => {
        connectionsRequest = null;
        return [];
      });
    return connectionsRequest;
  }

  // ── Drawing helpers ──

  // Redrawing a section empties it before rebuilding it. Safari scrolls the tracker window back to the top when that
  // happens, so remember where every scrolled container above the section was and put it back (Modern trackers' fix).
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
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      element.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return element;
  }

  const iconButton = (svg, label, onclick, extra = {}) =>
    h("button", { type: "button", class: "icon-button", "aria-label": label, title: label, html: svg, onclick, ...extra });

  function whenText(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const today = new Date();
    if (date.toDateString() === today.toDateString()) return time;
    return `${date.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
  }

  const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

  /** What a check read besides the draft, or null for checks saved before 2.1.0. */
  const contextText = (context) => {
    if (!context || typeof context !== "object" || !Number.isFinite(context.earlier)) return null;
    const parts = ["the last reply"];
    if (context.earlier > 0) parts.push(plural(context.earlier, "earlier message"));
    if (context.cards?.read > 0) parts.push(plural(context.cards.read, "character card"));
    if (context.trackers === true) parts.push("the trackers");
    if (context.lore?.read > 0) parts.push(plural(context.lore.read, "lorebook entry", "lorebook entries"));
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
    const notes = [];
    const left = (context.available ?? 0) - context.earlier + Math.max(0, (context.cards?.available ?? 0) - (context.cards?.read ?? 0)) + Math.max(0, (context.lore?.available ?? 0) - (context.lore?.read ?? 0));
    if (left > 0) notes.push(`the model's context had no room for ${left} more`);
    if (context.lore && context.lore.found > context.lore.available) notes.push(`${context.lore.found - context.lore.available} more lorebook ${context.lore.found - context.lore.available === 1 ? "entry" : "entries"} matched past your limit`);
    if (context.asked > 0 && context.earlier === context.available && context.earlier < context.asked) notes.push("that's all the earlier messages the chat has");
    return `Read ${list}${notes.length > 0 ? `; ${notes.join("; ")}` : ""}.`;
  };

  function firstWords(value, count = 8) {
    const words = String(value).trim().split(/\s+/u);
    return words.length <= count ? words.join(" ") : `${words.slice(0, count).join(" ")}…`;
  }

  const DROP_REASONS = {
    quote: "quote not in the draft",
    dialogue: "about speech, not narration",
    category: "unknown or turned-off category",
    duplicate: "repeated",
    empty: "incomplete",
    options: "a reworded option added new content",
  };

  const STYLE = `
    :host { display: block; }
    * { box-sizing: border-box; }
    .body { display: grid; gap: 0.5rem; padding: 0.5rem; font: inherit; color: var(--foreground, #f4f4f5);
      font-size: calc(0.8125rem * var(--tracker-panel-font-scale, 1)); }
    .muted { color: var(--muted-foreground, #a1a1aa); }
    .small { font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); }
    .card { display: grid; gap: 0.3rem; border-radius: var(--radius-sm, 0.5rem); padding: 0.4rem 0.5rem;
      background: color-mix(in oklab, var(--muted, #27272a) 22%, transparent); }
    .section-bar { display: flex; align-items: center; gap: 0.25rem; }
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
    @media (prefers-reduced-motion: reduce) { .section-head .chevron { transition: none; } }
    .label { margin: 0; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1));
      font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
    .check-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0 0.125rem; }
    .badge { display: inline-block; margin-left: 0.25rem; padding: 0 0.35rem; border-radius: 9999px; font-size: calc(0.625rem * var(--tracker-panel-font-scale, 1));
      color: var(--muted-foreground, #a1a1aa); border: 1px solid var(--border, #3f3f46); vertical-align: 1px; font-weight: 600; letter-spacing: 0.02em; }
    .notes { display: grid; gap: 0.375rem; margin: 0; padding: 0; list-style: none; }
    .note-head { display: flex; align-items: baseline; gap: 0.375rem; flex-wrap: wrap; }
    .category { flex: none; padding: 0.05rem 0.4rem; border-radius: 9999px; font-weight: 600; font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1));
      color: var(--foreground, #f4f4f5); background: color-mix(in oklab, var(--primary, #a78bfa) 24%, transparent); }
    .quote { min-width: 0; margin: 0; padding: 0; border: 0; background: transparent; color: var(--foreground, #f4f4f5); font: inherit; font-style: italic;
      text-align: left; line-height: 1.4; overflow-wrap: anywhere; cursor: pointer; text-decoration: underline dotted color-mix(in oklab, var(--foreground, #f4f4f5) 35%, transparent);
      text-underline-offset: 3px; }
    .quote:hover { text-decoration-color: var(--primary, #a78bfa); }
    .reason { margin: 0; line-height: 1.45; }
    .used { display: grid; gap: 0.25rem; margin-top: 0.15rem; }
    .used-list { margin: 0; padding-left: 1.1rem; line-height: 1.45; }
    .used-text { margin: 0; line-height: 1.45; overflow-wrap: anywhere; }
    .tracker-text { white-space: pre-wrap; }
    .why { margin: 0.15rem 0 0; line-height: 1.45; color: var(--muted-foreground, #a1a1aa); }
    .options { display: grid; gap: 0.25rem; margin: 0; padding: 0; list-style: none; }
    .option { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.25rem; align-items: start; padding: 0.25rem 0.375rem;
      border-left: 2px solid color-mix(in oklab, var(--primary, #a78bfa) 55%, transparent); line-height: 1.4; overflow-wrap: anywhere; }
    .inline-note { margin: 0; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 0.25rem; margin: 0; border: 0;
      border-radius: var(--radius-sm, 0.375rem); background: transparent; color: var(--muted-foreground, #a1a1aa); font: inherit; cursor: pointer; }
    .icon-button { width: 1.75rem; height: 1.75rem; flex: none; }
    .icon-button:hover, .text-button:hover { color: var(--foreground, #f4f4f5); background: color-mix(in oklab, var(--accent, #27272a) 35%, transparent); }
    .text-button { padding: 0.3rem 0.5rem; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .button-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; }
    .primary { color: var(--primary-foreground, #18181b); background: var(--primary, #a78bfa); }
    .primary:hover { color: var(--primary-foreground, #18181b); background: color-mix(in oklab, var(--primary, #a78bfa) 85%, white); }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible { outline: 2px solid var(--primary, #a78bfa); outline-offset: 1px; }
    button:disabled { opacity: 0.45; cursor: default; }
    form { display: grid; gap: 0.5rem; }
    .field { display: grid; gap: 0.15rem; }
    .sources { border: 0; padding: 0; margin: 0; display: grid; gap: 0.375rem; }
    .check { display: flex; gap: 0.5rem; align-items: flex-start; }
    .check input { flex: none; width: 1rem; height: 1rem; min-height: 0; margin: 0.15rem 0 0; padding: 0; accent-color: var(--primary, #a78bfa); }
    .check label { cursor: pointer; }
    .check label { display: grid; gap: 0.125rem; }
    .field-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.375rem; }
    .hint { margin: 0; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); line-height: 1.35; }
    input, select, textarea { width: 100%; min-height: 1.9rem; margin: 0; padding: 0.2rem 0.4rem; border: 1px solid var(--border, #3f3f46);
      border-radius: var(--radius-sm, 0.375rem); background: color-mix(in oklab, var(--background, #09090b) 40%, transparent);
      color: var(--foreground, #f4f4f5); font: inherit; color-scheme: dark light; }
    textarea { min-height: 4.5rem; resize: vertical; line-height: 1.4; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--primary, #a78bfa); }
    .chips { display: flex; flex-wrap: wrap; gap: 0.25rem; }
    .chip { min-height: 1.75rem; padding: 0.15rem 0.5rem; border: 1px solid var(--border, #3f3f46); border-radius: 9999px;
      font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .chip[aria-pressed="true"] { color: var(--foreground, #f4f4f5); border-color: var(--primary, #a78bfa);
      background: color-mix(in oklab, var(--primary, #a78bfa) 22%, transparent); }
    details { display: grid; gap: 0.375rem; }
    details > summary { cursor: pointer; list-style: none; display: flex; align-items: center; gap: 0.375rem; min-height: 1.75rem; padding: 0 0.125rem; }
    details > summary::-webkit-details-marker { display: none; }
    details > summary .label::before { content: "▸ "; }
    details[open] > summary .label::before { content: "▾ "; }
    .why-toggle > summary { min-height: 1.25rem; color: var(--muted-foreground, #a1a1aa); font-size: calc(0.6875rem * var(--tracker-panel-font-scale, 1)); font-weight: 600; }
    .why-toggle > summary::before { content: "▸ "; }
    .why-toggle[open] > summary::before { content: "▾ "; }
    .earlier-summary { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .note, .error { margin: 0; padding: 0.25rem 0.125rem; line-height: 1.4; font-size: calc(0.75rem * var(--tracker-panel-font-scale, 1)); }
    .note { color: var(--muted-foreground, #a1a1aa); }
    .error { color: var(--destructive, #f87171); }
    .clean { margin: 0; padding: 0.25rem 0.125rem; line-height: 1.4; }
    .window { display: grid; gap: 0.375rem; padding: 0.125rem; font: inherit; color: var(--foreground, #f4f4f5); font-size: 0.8125rem; width: 100%; }
    .window .status { margin: 0; line-height: 1.35; color: var(--muted-foreground, #a1a1aa); font-size: 0.75rem; overflow-wrap: anywhere; }
    .window .status.error { color: var(--destructive, #f87171); padding: 0; }
    dialog { box-sizing: border-box; width: min(34rem, calc(100vw - 1rem)); max-height: calc(100dvh - 1rem); margin: auto;
      padding: 0; border: 1px solid var(--border, #52525b); border-radius: 1rem; background: var(--card, #27272a);
      color: var(--foreground, #f5f5f5); font: inherit; }
    dialog::backdrop { background: rgb(15 12 24 / 65%); }
    .dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.5rem 0.5rem 0.5rem 1rem;
      border-bottom: 1px solid var(--border, #52525b); }
    .dialog-header h2 { margin: 0; font-size: 1rem; }
    .dialog-close { min-width: 44px; min-height: 44px; font-size: 1.25rem; color: inherit; }
    .dialog-body { max-height: calc(100dvh - 6rem); overflow: auto; overscroll-behavior: contain; }
    @media (pointer: coarse) { .icon-button { width: 2.25rem; height: 2.25rem; } .chip { min-height: 2.25rem; } .text-button { min-height: 2.25rem; } }
  `;

  class ModernWritingCoachElement extends HTMLElement {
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
      this._message = ""; // A passing notice, such as "Copied".
      this._checking = false;
      this._busy = false;
      this._collapsed = (() => {
        try {
          return globalThis.localStorage?.getItem(COLLAPSE_KEY) === "1";
        } catch {
          return false;
        }
      })();
      this._open = new Set(); // Keys of <details> the author opened, kept across redraws.
      this._settingsDraft = null; // The settings form while it has unsaved changes.
      this._connections = null;
      this._token = 0;
      this._timer = null;
      this._dialog = null;
      this._body = null;
      this.onCapabilityProps = () => this.syncProps();
      this.onVisibility = () => this.schedulePoll();
      this.onChanged = (event) => {
        const detail = event?.detail;
        if (!detail || detail.source === this || detail.chatId !== this._chatId || !detail.data) return;
        this._data = detail.data;
        this._status = "ready";
        if (!this._settingsDraft) this.render();
      };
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
      window.addEventListener(CHANGED_EVENT, this.onChanged);
      this.syncProps();
    }

    disconnectedCallback() {
      this.removeEventListener("marinara-capability-props", this.onCapabilityProps);
      document.removeEventListener("visibilitychange", this.onVisibility);
      window.removeEventListener(CHANGED_EVENT, this.onChanged);
      this._token += 1;
      clearTimeout(this._timer);
      this.closeDialog(false);
    }

    attributeChangedCallback() {
      if (this.isConnected) this.syncProps();
    }

    /** "tracker", "window" (the chat window from `conversation-toolbar`) or "bar" (the icon from `roleplay-tracker`). */
    place() {
      if (this.getAttribute("view") === "tracker") return "tracker";
      const props = this._props ?? {};
      return "personaInfo" in props || "chatCharIds" in props || "characterMap" in props ? "window" : "bar";
    }

    syncProps() {
      const chatId = typeof this._props?.chatId === "string" && this._props.chatId ? this._props.chatId : null;
      if (chatId !== this._chatId) {
        this._chatId = chatId;
        this._data = null;
        this._error = "";
        this._message = "";
        this._settingsDraft = null;
        this._status = chatId ? "loading" : "idle";
        this.closeDialog(false);
        this.render();
        if (chatId && this.place() !== "bar") void this.load();
        return;
      }
      if (!this._settingsDraft) this.render();
      if (chatId && this.place() !== "bar" && this._status === "loading") void this.load();
    }

    schedulePoll() {
      clearTimeout(this._timer);
      if (!this.isConnected || !this._chatId || this.place() !== "tracker" || document.hidden) return;
      this._timer = setTimeout(() => void this.load({ quiet: true }), POLL_MS);
    }

    async load({ quiet = false } = {}) {
      const chatId = this._chatId;
      if (!chatId) return;
      if (quiet && (this._busy || this._checking || this._settingsDraft)) return this.schedulePoll();
      const token = ++this._token;
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}`);
        if (token !== this._token || chatId !== this._chatId) return;
        if (!response.ok) throw new Error(await readError(response, "Could not load the coach's notes"));
        const body = await response.json();
        if (quiet && (this._busy || this._checking || this._settingsDraft)) return this.schedulePoll();
        const changed = JSON.stringify(body) !== JSON.stringify(this._data) || this._status !== "ready";
        this._data = body;
        this._status = "ready";
        if (!quiet) this._error = "";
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

    /** Send a request that returns the whole panel, and share the result with the coach's other places. */
    async request(path, { method = "POST", body, fallback }) {
      const chatId = this._chatId;
      if (!chatId) return null;
      this._token += 1; // A poll already in flight must not overwrite the result.
      const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}${path}`, { method, body });
      if (!response.ok) throw new Error(await readError(response, fallback));
      const data = await response.json();
      if (chatId !== this._chatId) return null;
      this._data = data;
      this._status = "ready";
      window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { chatId, data, source: this } }));
      return data;
    }

    async checkDraft() {
      if (!this._chatId || this._checking) return;
      const box = findComposer();
      const draft = box?.value ?? "";
      this._error = "";
      this._message = "";
      if (!box) {
        this._error = "Couldn't find the message box. Open the chat and try again.";
        return this.render();
      }
      if (!draft.trim()) {
        this._error = "The message box is empty. Write your draft first.";
        return this.render();
      }
      const minimum = this._data?.settings?.minWords ?? 0;
      const words = (draft.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
      if (words < minimum) {
        this._error = `The draft has ${plural(words, "word")}. The coach checks drafts of ${minimum} words or more; change that under Settings.`;
        return this.render();
      }
      this._checking = true;
      this.render();
      try {
        const data = await this.request("/check", { body: { draft }, fallback: "The check failed" });
        if (data?.checkId) this._open.add(`check:${data.checkId}`);
      } catch (error) {
        this._error = error instanceof Error ? error.message : String(error);
      } finally {
        this._checking = false;
        this.render();
        this.schedulePoll();
      }
    }

    async act(path, method, fallback, body) {
      if (this._busy) return false;
      this._busy = true;
      this._error = "";
      this.render();
      try {
        await this.request(path, { method, body, fallback });
        return true;
      } catch (error) {
        this._error = error instanceof Error ? error.message : String(error);
        return false;
      } finally {
        this._busy = false;
        this.render();
        this.schedulePoll();
      }
    }

    flash(message) {
      this._message = message;
      this.renderStatus();
      clearTimeout(this._flashTimer);
      this._flashTimer = setTimeout(() => {
        if (this._message === message) {
          this._message = "";
          this.renderStatus();
        }
      }, 2500);
    }

    labelOf(categoryId) {
      return this._data?.categories?.find((category) => category.id === categoryId)?.label ?? categoryId;
    }

    // ── Drawing ──

    render() {
      const restoreScroll = keepScroll(this);
      // A redraw replaces the form's controls; give focus and the caret back to the one the author was using.
      const focused = this.shadowRoot.activeElement;
      const focusedId = focused?.id || "";
      const caret = focusedId && typeof focused.selectionStart === "number" ? [focused.selectionStart, focused.selectionEnd] : null;
      try {
        this.renderNow();
      } finally {
        restoreScroll();
        if (focusedId) {
          const again = this.shadowRoot.getElementById(focusedId);
          if (again && again !== this.shadowRoot.activeElement) {
            again.focus({ preventScroll: true });
            if (caret && typeof again.setSelectionRange === "function") {
              try {
                again.setSelectionRange(caret[0], caret[1]);
              } catch {
                // Number inputs refuse a selection range.
              }
            }
          }
        }
      }
    }

    renderNow() {
      const place = this.place();
      if (place === "bar") return this.renderBar();
      if (place === "window") return this.renderWindow();
      // The section is drawn into one lasting container, so an open dialog beside it stays open.
      if (!this._body || this._body.getRootNode() !== this.shadowRoot) {
        this.closeDialog(false);
        this.replaceChildren();
        this._body = h("div", { class: "body" });
        this.shadowRoot.replaceChildren(h("style", {}, STYLE), this._body);
      }
      const body = this._body;
      body.replaceChildren();
      if (!this._chatId) return;
      // Inside the notes dialog the dialog's own title stands in for the section header, and the section can't fold.
      const inDialog = this._props?.inDialog === true;
      if (!inDialog) body.append(this.renderSectionHead());
      if (this._collapsed && !inDialog) return;
      if (this._status === "loading") {
        body.append(h("p", { class: "note" }, "Loading…"));
        return;
      }
      if (this._status === "error" && !this._data) {
        body.append(h("p", { class: "error", role: "alert" }, this._error));
        return;
      }
      const checks = Array.isArray(this._data?.checks) ? this._data.checks : [];
      body.append(
        h(
          "div",
          { class: "button-row" },
          h(
            "button",
            { type: "button", class: "text-button primary", onclick: () => void this.checkDraft(), disabled: this._checking || this._busy },
            this._checking ? "Checking…" : "Check draft",
          ),
          h("span", { class: "hint" }, "Reads your draft and the recent story."),
        ),
        h("div", { class: "status", "aria-live": "polite" }),
      );
      const repeated = this.renderRecurring();
      if (repeated) body.append(repeated);
      if (checks.length === 0) {
        body.append(h("p", { class: "note" }, "No checks yet. Write a draft, then select Check draft."));
      } else {
        body.append(this.renderCheck(checks[0], { latest: true }));
        if (checks.length > 1) body.append(this.renderEarlier(checks.slice(1)));
      }
      body.append(this.renderSettings());
      this.renderStatus();
    }

    renderStatus() {
      const root = this.place() === "window" ? this.shadowRoot : this._body;
      const slot = root?.querySelector(".status");
      if (!slot) return;
      slot.replaceChildren();
      if (this.place() === "window") {
        slot.className = "status";
        if (this._error) {
          slot.classList.add("error");
          slot.setAttribute("role", "alert");
          slot.textContent = this._error;
        } else {
          slot.removeAttribute("role");
          slot.textContent = this._message || this.windowSummary();
        }
        return;
      }
      if (this._error) slot.append(h("p", { class: "error", role: "alert" }, this._error));
      else if (this._message) slot.append(h("p", { class: "note" }, this._message));
      else if (this._busy) slot.append(h("p", { class: "note" }, "Saving…"));
    }

    detailsOpen(key, element) {
      if (this._open.has(key)) element.open = true;
      element.addEventListener("toggle", () => {
        if (element.open) this._open.add(key);
        else this._open.delete(key);
      });
      return element;
    }

    renderSectionHead() {
      const collapsed = this._collapsed;
      const head = h("button", {
        type: "button",
        class: "section-head",
        "aria-expanded": String(!collapsed),
        title: `${collapsed ? "Expand" : "Collapse"} ${SECTION_TITLE}`,
        html: `<span class="chevron${collapsed ? " collapsed" : ""}">${ICONS.chevron}</span><span class="section-icon">${ICONS.coach}</span><span class="section-title">${SECTION_TITLE}</span>`,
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
      return h("div", { class: "section-bar" }, head);
    }

    renderRecurring() {
      const list = Array.isArray(this._data?.recurring) ? this._data.recurring : [];
      if (list.length === 0) return null;
      return h(
        "div",
        { class: "card" },
        h("p", { class: "label" }, "Keeps coming up"),
        h(
          "p",
          { class: "reason" },
          list.map((entry, index) => [index > 0 ? ", " : "", h("strong", {}, this.labelOf(entry.category)), ` in ${entry.count} of your last ${entry.of} checks`]),
        ),
      );
    }

    renderCheck(check, { latest = false } = {}) {
      const notes = Array.isArray(check.notes) ? check.notes : [];
      const facts = [whenText(check.createdAt), plural(check.words ?? 0, "word"), check.mode === "light" ? "Light" : null].filter(Boolean).join(" · ");
      const head = h(
        "div",
        { class: "check-head" },
        h(
          "p",
          { class: "label" },
          latest ? "Latest check" : "Check",
          h("span", { class: "badge", title: check.sentMessageId ? "You sent this draft as checked." : "Not sent as checked: edited afterwards, or not sent yet." }, check.sentMessageId ? "Sent" : "Not sent"),
        ),
        h("span", { class: "small muted" }, facts),
      );
      const wrap = h("div", { class: "card" }, head);
      if (notes.length === 0) {
        wrap.append(h("p", { class: "clean" }, "Nothing to flag. The draft reads clearly and answers the scene."));
      } else {
        wrap.append(h("ol", { class: "notes", "aria-label": `${plural(notes.length, "note")}` }, notes.map((note, index) => this.renderNote(check, note, index))));
      }
      const dropped = Object.entries(check.dropped ?? {}).filter(([, count]) => count > 0);
      if (dropped.length > 0) {
        const total = dropped.reduce((sum, [, count]) => sum + count, 0);
        wrap.append(
          h(
            "p",
            { class: "inline-note", title: "The coach's checks leave out notes they can't verify." },
            `Left out ${total}: ${dropped.map(([reason, count]) => `${count} ${DROP_REASONS[reason] ?? reason}`).join(", ")}.`,
          ),
        );
      }
      const read = contextText(check.context);
      if (read) wrap.append(h("p", { class: "inline-note" }, read));
      const used = this.renderUsed(check);
      if (used) wrap.append(used);
      return wrap;
    }

    /** "What it read": the cards and lorebook entries by name, and the tracker text as the model saw it (2.3.0 on). */
    renderUsed(check) {
      const used = check.context?.used;
      if (!used || typeof used !== "object") return null;
      const lore = Array.isArray(used.lore) ? used.lore : [];
      const cards = Array.isArray(used.cards) ? used.cards.filter((name) => typeof name === "string" && name) : [];
      const trackers = typeof used.trackers === "string" ? used.trackers.trim() : "";
      if (lore.length === 0 && cards.length === 0 && !trackers) return null;
      const body = h("div", { class: "used" });
      if (lore.length > 0) {
        body.append(
          h("p", { class: "label" }, "Lorebook entries"),
          h("ul", { class: "used-list" }, lore.map((entry) => h("li", {}, entry.name, entry.book ? h("span", { class: "muted" }, ` · ${entry.book}`) : null))),
        );
      }
      if (cards.length > 0) body.append(h("p", { class: "label" }, "Character cards"), h("p", { class: "used-text" }, cards.join(", ")));
      if (trackers) body.append(h("p", { class: "label" }, "Trackers"), h("p", { class: "used-text tracker-text" }, trackers));
      return this.detailsOpen(`used:${check.id}`, h("details", { class: "why-toggle" }, h("summary", {}, "What it read"), body));
    }

    renderNote(check, note, index) {
      const quote = h(
        "button",
        {
          type: "button",
          class: "quote",
          title: "Select these words in the message box",
          onclick: () => {
            if (!selectInComposer(note.quote)) this.flash("Those words are no longer in the message box.");
          },
        },
        `“${note.quote}”`,
      );
      const item = h(
        "li",
        { class: "card" },
        h("div", { class: "note-head" }, h("span", { class: "category" }, this.labelOf(note.category)), quote),
        h("p", { class: "reason" }, note.reason),
      );
      if (note.why) {
        item.append(this.detailsOpen(`why:${check.id}:${index}`, h("details", { class: "why-toggle" }, h("summary", {}, "Why"), h("p", { class: "why" }, note.why))));
      }
      const options = Array.isArray(note.options) ? note.options : [];
      if (options.length > 0) {
        item.append(
          h("p", { class: "label" }, options.length === 1 ? "An option" : "Options"),
          h(
            "ul",
            { class: "options" },
            options.map((option) =>
              h(
                "li",
                { class: "option" },
                h("span", {}, option),
                iconButton(ICONS.copy, "Copy this option", () => void this.copy(option)),
              ),
            ),
          ),
        );
      }
      return item;
    }

    async copy(value) {
      try {
        await navigator.clipboard.writeText(value);
        this.flash("Copied. Paste it over the selected words if you want it.");
      } catch {
        this.flash("Couldn't copy here. Select the option's text and copy it instead.");
      }
    }

    renderEarlier(checks) {
      const list = h("div", { class: "notes" });
      for (const check of checks) {
        const count = Array.isArray(check.notes) ? check.notes.length : 0;
        const details = this.detailsOpen(
          `check:${check.id}`,
          h(
            "details",
            {},
            h(
              "summary",
              {},
              h("span", { class: "earlier-summary" }, h("span", { class: "muted small" }, `${whenText(check.createdAt)} · ${count === 0 ? "nothing to flag" : plural(count, "note")} · `), firstWords(check.draft)),
              iconButton(ICONS.remove, "Remove this check", (event) => {
                event.preventDefault();
                void this.act(`/checks/${encodeURIComponent(check.id)}`, "DELETE", "Could not remove the check");
              }),
            ),
            this.renderCheck(check),
          ),
        );
        list.append(details);
      }
      return this.detailsOpen(
        "earlier",
        h(
          "details",
          {},
          h("summary", {}, h("span", { class: "label" }, `Earlier checks (${checks.length})`)),
          list,
          h(
            "div",
            { class: "button-row" },
            h(
              "button",
              {
                type: "button",
                class: "text-button",
                disabled: this._busy,
                onclick: () => {
                  if (globalThis.confirm?.("Remove every check in this chat? Your settings stay.") === false) return;
                  void this.act("/checks", "DELETE", "Could not clear the checks");
                },
              },
              "Clear all checks",
            ),
          ),
        ),
      );
    }

    renderSettings() {
      const saved = this._data?.settings ?? {};
      const draft = this._settingsDraft ?? { ...saved, focus: [...(saved.focus ?? [])] };
      const categories = Array.isArray(this._data?.categories) ? this._data.categories : [];
      const limits = this._data?.limits ?? { styleChars: 2000, focus: 3, minWords: [0, 400], history: [0, 40], loreEntries: [1, 30] };
      const edit = (key, value) => {
        const wasClean = !this._settingsDraft;
        this._settingsDraft = { ...draft, ...this._settingsDraft, [key]: value };
        if (wasClean || key === "focus" || key === "mode" || key === "lorebook") this.render();
      };

      const connection = h("select", { id: "coach-connection", onchange: (event) => edit("connectionId", event.target.value || null) });
      connection.append(h("option", { value: "" }, "The chat's own connection"));
      for (const entry of this._connections ?? []) connection.append(h("option", { value: entry.id }, entry.label));
      if (draft.connectionId && !(this._connections ?? []).some((entry) => entry.id === draft.connectionId)) {
        connection.append(h("option", { value: draft.connectionId }, this._connections ? "A connection that no longer exists" : "Loading connections…"));
      }
      connection.value = draft.connectionId ?? "";
      if (!this._connections) {
        void loadConnections().then((list) => {
          this._connections = list;
          // The form was drawn before the list arrived; draw it again so the picker has the connections.
          if (this.isConnected) this.render();
        });
      }

      const select = (id, key, choices) => {
        const element = h("select", { id, onchange: (event) => edit(key, event.target.value) }, choices.map(([value, label]) => h("option", { value }, label)));
        element.value = draft[key];
        return element;
      };
      const toggle = (id, key, label, hint) => {
        const box = h("input", { id, type: "checkbox", onchange: (event) => edit(key, event.target.checked) });
        box.checked = draft[key] !== false;
        return h("div", { class: "check" }, box, h("label", { for: id }, h("span", {}, label), h("span", { class: "hint" }, hint)));
      };
      const field = (id, label, control, hint) => h("div", { class: "field" }, h("label", { class: "label", for: id }, label), control, hint ? h("p", { class: "hint" }, hint) : null);

      const available = categories.filter((category) => draft.mode !== "light" || category.light);
      const focus = (draft.focus ?? []).filter((id) => available.some((category) => category.id === id));
      const chips = h(
        "div",
        { class: "chips", role: "group", "aria-label": "Working on" },
        available.map((category) => {
          const pressed = focus.includes(category.id);
          return h(
            "button",
            {
              type: "button",
              class: "chip",
              "aria-pressed": String(pressed),
              disabled: !pressed && focus.length >= limits.focus,
              onclick: () => edit("focus", pressed ? focus.filter((id) => id !== category.id) : [...focus, category.id]),
            },
            category.label,
          );
        }),
      );

      const form = h(
        "form",
        {
          onsubmit: async (event) => {
            event.preventDefault();
            const settings = this._settingsDraft;
            if (!settings) return;
            const ok = await this.act("/settings", "PATCH", "Could not save the settings", { settings });
            if (ok) {
              this._settingsDraft = null;
              this.flash("Settings saved.");
              this.render();
            }
          },
        },
        field("coach-connection", "Connection", connection, "The model that writes the notes."),
        h(
          "div",
          { class: "field-row" },
          field("coach-mode", "Mode", select("coach-mode", "mode", [["standard", "Standard"], ["light", "Light"]])),
          field(
            "coach-min-words",
            "Minimum words",
            h("input", {
              id: "coach-min-words",
              type: "number",
              inputmode: "numeric",
              min: limits.minWords[0],
              max: limits.minWords[1],
              value: String(draft.minWords ?? 40),
              oninput: (event) => edit("minWords", Number(event.target.value)),
            }),
          ),
        ),
        field(
          "coach-history",
          "Earlier messages",
          h("input", {
            id: "coach-history",
            type: "number",
            inputmode: "numeric",
            min: limits.history[0],
            max: limits.history[1],
            value: String(draft.history ?? 6),
            oninput: (event) => edit("history", Number(event.target.value)),
          }),
          "Story messages before the last reply, yours and your partner's, for continuity, tense and POV. More catches more but makes each check slower and costlier. If the model's context is full, the oldest are left out.",
        ),
        h(
          "fieldset",
          { class: "field sources" },
          h("legend", { class: "label" }, "Also read"),
          toggle("coach-cards", "cards", "Character cards", "Your persona's and the characters' descriptions."),
          toggle("coach-trackers", "trackers", "Trackers", "The scene (time, place, weather) and the Modern Character and Persona Tracker rows, such as outfits. Private thoughts are left out."),
          toggle("coach-lorebook", "lorebook", "Lorebook entries", "Only entries whose keys match the draft or the messages it reads, by the same keyword and regex rules as the chat."),
          draft.lorebook === false
            ? null
            : field(
                "coach-lore-entries",
                "Lorebook entries, at most",
                h("input", {
                  id: "coach-lore-entries",
                  type: "number",
                  inputmode: "numeric",
                  min: limits.loreEntries[0],
                  max: limits.loreEntries[1],
                  value: String(draft.loreEntries ?? 8),
                  oninput: (event) => edit("loreEntries", Number(event.target.value)),
                }),
              ),
        ),
        h("p", { class: "hint" }, draft.mode === "light" ? "Light checks agency, POV, tense and continuity only." : "Standard checks all eight categories."),
        h(
          "div",
          { class: "field-row" },
          field("coach-tense", "Narration tense", select("coach-tense", "tense", [["auto", "Auto"], ["past", "Past"], ["present", "Present"]])),
          field("coach-person", "Person", select("coach-person", "person", [["auto", "Auto"], ["first", "First"], ["second", "Second"], ["third", "Third"]])),
        ),
        field(
          "coach-style",
          "Your style",
          h("textarea", {
            id: "coach-style",
            maxlength: limits.styleChars,
            rows: 4,
            placeholder: "e.g. Close third person, British spelling. Short paragraphs on purpose. I use ‘single quotes’ for speech.",
            value: draft.style ?? "",
            oninput: (event) => edit("style", event.target.value),
          }),
          "The coach treats this as your voice, never as a mistake.",
        ),
        h("div", { class: "field" }, h("p", { class: "label" }, `Working on (up to ${limits.focus})`), chips, h("p", { class: "hint" }, "Checked first, every time.")),
        h(
          "div",
          { class: "button-row" },
          h("button", { type: "submit", class: "text-button primary", disabled: !this._settingsDraft || this._busy }, "Save settings"),
          this._settingsDraft
            ? h(
                "button",
                {
                  type: "button",
                  class: "text-button",
                  onclick: () => {
                    this._settingsDraft = null;
                    this.render();
                  },
                },
                "Discard changes",
              )
            : null,
        ),
      );
      return this.detailsOpen("settings", h("details", {}, h("summary", {}, h("span", { class: "label" }, "Settings")), form));
    }

    // ── The chat window (`conversation-toolbar`) ──

    windowSummary() {
      if (this._checking) return "Checking your draft…";
      if (this._status === "loading") return "Loading…";
      const latest = this._data?.checks?.[0];
      if (!latest) return "Checks the draft in the message box before you send it.";
      const notes = Array.isArray(latest.notes) ? latest.notes : [];
      if (notes.length === 0) return `Last check, ${whenText(latest.createdAt)}: nothing to flag.`;
      const kinds = [...new Set(notes.map((note) => this.labelOf(note.category)))];
      return `Last check, ${whenText(latest.createdAt)}: ${plural(notes.length, "note")} (${kinds.join(", ")}).`;
    }

    renderWindow() {
      this._body = null;
      if (!this.shadowRoot.querySelector(".window")) {
        this.closeDialog(false);
        this.replaceChildren();
        this.shadowRoot.replaceChildren(h("style", {}, `${STYLE} :host { display: block; width: 100%; }`), h("div", { class: "window" }));
      }
      const root = this.shadowRoot.querySelector(".window");
      const count = this._data?.checks?.[0]?.notes?.length ?? 0;
      root.replaceChildren(
        h(
          "div",
          { class: "button-row" },
          h(
            "button",
            { type: "button", class: "text-button primary", onclick: () => void this.checkDraft(), disabled: !this._chatId || this._checking },
            this._checking ? "Checking…" : "Check draft",
          ),
          h(
            "button",
            {
              type: "button",
              class: "text-button",
              "aria-haspopup": "dialog",
              disabled: !this._data?.checks?.length,
              onclick: () => this.openDialog(),
              html: `${ICONS.open}<span>${count > 0 ? `Notes (${count})` : "Notes"}</span>`,
            },
          ),
        ),
        h("p", { class: "status", "aria-live": "polite" }),
      );
      this.renderStatus();
      const child = this._dialog?.querySelector(TAG_NAME);
      if (child) child.capabilityProps = this._props;
    }

    // ── The tracker bar icon (`roleplay-tracker`) ──

    renderBar() {
      this._body = null;
      const hostClass = typeof this._props?.toolbarButtonClass === "string" ? this._props.toolbarButtonClass.trim() : "";
      if (this._props?.mobileCompact) {
        // On phones there is no tracker window, so the button opens the notes in a dialog.
        if (!this.querySelector("[data-coach-launcher]")) {
          this.shadowRoot.innerHTML = `<style>:host { display: contents; } ${STYLE.slice(STYLE.indexOf("dialog {"), STYLE.indexOf("@media (pointer"))}
            dialog { margin: auto auto 0.5rem; } button { border: 0; background: transparent; }</style><slot></slot>`;
          this.innerHTML = `<button type="button" class="${escapeHtml(hostClass)}" data-coach-launcher aria-label="Open ${SECTION_TITLE}" aria-haspopup="dialog" aria-expanded="false" style="min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center">${ICONS.coach}</button>`;
          this.querySelector("[data-coach-launcher]").addEventListener("click", () => this.openDialog());
        }
        const child = this._dialog?.querySelector(TAG_NAME);
        if (child) child.capabilityProps = this._props;
        return;
      }
      this.closeDialog(false);
      if (hostClass) {
        // Host classes only style light DOM, so the tile is slotted. Presses pass through to the host, which opens the
        // section in the tracker window, as a built-in tracker's icon does.
        this.shadowRoot.innerHTML = "<style>:host { display: contents; }</style><slot></slot>";
        this.innerHTML = `<span class="${escapeHtml(hostClass)}" role="img" aria-label="${SECTION_TITLE}" title="${SECTION_TITLE}" style="pointer-events:none">${ICONS.coach}</span>`;
        return;
      }
      this.replaceChildren();
      this.shadowRoot.innerHTML = `<style>:host { display: contents; } span { display: inline-flex; align-items: center; justify-content: center; min-width: 1.5rem; min-height: 1.5rem; opacity: 0.75; }</style><span role="img" aria-label="${SECTION_TITLE}">${ICONS.coach}</span>`;
    }

    // ── The notes in a dialog, from the chat window or the phone tracker bar ──

    openDialog() {
      if (this._dialog || !this.isConnected) return;
      const dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") return;
      dialog.setAttribute("aria-labelledby", "coach-dialog-title");
      dialog.innerHTML = `<style>${STYLE.slice(STYLE.indexOf("dialog {"), STYLE.indexOf("@media (pointer"))}</style><div class="dialog-header"><h2 id="coach-dialog-title">${SECTION_TITLE}</h2><button type="button" class="dialog-close" aria-label="Close" autofocus>×</button></div><div class="dialog-body"></div>`;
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
      const notes = document.createElement(TAG_NAME);
      notes.setAttribute("view", "tracker");
      notes.capabilityProps = { chatId: this._chatId, inDialog: true };
      dialog.querySelector(".dialog-body").append(notes);
      this.querySelector("[data-coach-launcher]")?.setAttribute("aria-expanded", "true");
    }

    closeDialog(restoreFocus = true) {
      const dialog = this._dialog;
      if (!dialog) return;
      this._dialog = null;
      if (dialog.open) {
        try {
          dialog.close();
        } catch {
          // Already closed.
        }
      }
      dialog.remove();
      const launcher = this.querySelector("[data-coach-launcher]");
      launcher?.setAttribute("aria-expanded", "false");
      if (!restoreFocus) return;
      if (launcher) launcher.focus();
      else this.shadowRoot.querySelector('button[aria-haspopup="dialog"]')?.focus();
    }
  }

  ModernWritingCoachElement.contract = Object.freeze({ packageId: PACKAGE_ID, schemaVersion: 1 });
  if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, ModernWritingCoachElement);
})();
