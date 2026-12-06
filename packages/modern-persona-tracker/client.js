"use strict";

// Modern Persona Tracker: the package's section inside Marinara's tracker window (`tracker-panel` slot).
// Rows are read and written through the package's own routes; styling uses the host theme variables.
(() => {
  const TAG_NAME = "marinara-capability-modern-persona-tracker";
  const API_ROOT = "/api/modern-persona-tracker/v1/chats";
  const POLL_MS = 4000;
  const LIMITS = { rows: 24, label: 60, value: 600 };
  const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
  const icon = (paths) =>
    `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
  const ICONS = {
    locked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    unlocked: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
    remove: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    add: icon('<path d="M5 12h14"/><path d="M12 5v14"/>'),
    person: icon('<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5"/>'),
    hanger: icon('<path d="M12 4.5a2 2 0 1 1 2 2c-.9 0-2 .55-2 1.6"/><path d="M12 8.1 3.4 14.3c-1 .7-.5 2.2.7 2.2h15.8c1.2 0 1.7-1.5.7-2.2L12 8.1Z"/><path d="M7.5 19.5h9"/>'),
  };
  const SECTION_TITLE = "Modern Persona Tracker";
  // Mirrors Marinara's getAvatarCropStyle, so the picture is framed as in the persona editor.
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
  const escapeHtml = (value) =>
    String(value).replace(/[&<>"']/gu, (character) => `&#${character.charCodeAt(0)};`);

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
    if (UNSAFE_METHODS.has(method)) headers["x-marinara-csrf"] = "1";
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
      return "This device needs Admin Access to edit tracker rows. Enter the Engine's Admin Secret under Settings → Advanced → Admin Access.";
    }
    return message || `${fallback} (${response.status}).`;
  }

  const newRowId = () => `u-${Math.random().toString(36).slice(2, 10)}`;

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
  `;

  class ModernPersonaTrackerElement extends HTMLElement {
    static get observedAttributes() {
      return ["view"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._props = null;
      this._chatId = null;
      this._rows = [];
      this._persona = null;
      this._avatar = null;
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
        this._rows = [];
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

    editing() {
      const active = this.shadowRoot.activeElement;
      return Boolean(active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT"));
    }

    async load({ quiet = false } = {}) {
      const chatId = this._chatId;
      if (!chatId) return;
      // Never replace what the user is typing; try again on the next tick.
      if (quiet && (this._saving || this._dirty || this.editing())) return this.schedulePoll();
      const token = ++this._token;
      try {
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/rows`);
        if (token !== this._token || chatId !== this._chatId) return;
        if (!response.ok) throw new Error(await readError(response, "Could not load the persona rows"));
        const body = await response.json();
        if (quiet && (this._dirty || this.editing())) return this.schedulePoll();
        const next = Array.isArray(body?.rows) ? body.rows : [];
        const persona = typeof body?.persona === "string" ? body.persona : null;
        const avatar = body?.avatar && typeof body.avatar.url === "string" ? body.avatar : null;
        const changed =
          JSON.stringify([next, persona, avatar]) !== JSON.stringify([this._rows, this._persona, this._avatar]) ||
          this._status !== "ready";
        this._rows = next;
        this._persona = persona;
        this._avatar = avatar;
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

    async save() {
      const chatId = this._chatId;
      if (!chatId || this._saving) return;
      this._saving = true;
      this._token += 1; // Drop any poll already in flight.
      this.renderMessages();
      try {
        const rows = this._rows.map(({ id, label, value, locked, off }) => ({ id, label, value, locked, off: off === true }));
        const response = await apiFetch(`${API_ROOT}/${encodeURIComponent(chatId)}/rows`, {
          method: "PUT",
          body: { rows },
        });
        if (!response.ok) throw new Error(await readError(response, "Could not save the persona rows"));
        const body = await response.json();
        if (chatId !== this._chatId) return;
        this._rows = Array.isArray(body?.rows) ? body.rows : this._rows;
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

    rowAt(target) {
      const id = target?.closest?.("[data-row]")?.getAttribute("data-row");
      return this._rows.find((row) => row.id === id) || null;
    }

    render() {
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
      if (this._status === "loading") {
        body.append(this.note("Loading…"));
        return;
      }
      if (this._status === "error" && this._rows.length === 0) {
        body.append(this.message("error", this._error));
        return;
      }

      body.append(this.renderPersona());
      if (this._rows.length === 0) {
        body.append(this.note("Nothing tracked yet. Rows appear once the story establishes them, or add your own."));
      }
      for (const row of this._rows) if (!row.off) body.append(this.renderRow(row));

      const add = document.createElement("button");
      add.type = "button";
      add.className = "add";
      add.innerHTML = `${ICONS.add}<span>Add row</span>`;
      add.disabled = this._rows.length >= LIMITS.rows;
      add.addEventListener("click", () => {
        const row = { id: newRowId(), label: "New row", value: "", owner: "user", locked: false };
        this._rows = [...this._rows, row];
        this._dirty = true;
        this.render();
        const input = this.shadowRoot.querySelector(`[data-row="${row.id}"] .label-input`);
        input?.focus();
        input?.select();
      });
      body.append(add);
      const offRows = this._rows.filter((row) => row.off);
      if (offRows.length > 0) {
        const tray = document.createElement("div");
        tray.className = "off-rows";
        tray.setAttribute("role", "group");
        tray.setAttribute("aria-label", "Rows turned off");
        const title = document.createElement("span");
        title.className = "off-title";
        title.textContent = "Turned off:";
        tray.append(title);
        for (const row of offRows) {
          const on = document.createElement("button");
          on.type = "button";
          on.className = "chip";
          on.innerHTML = `${ICONS.add}<span></span>`;
          on.querySelector("span").textContent = row.label;
          on.setAttribute("aria-label", `Turn ${row.label} back on`);
          on.title = "Turn this row back on. The tracker fills it when the story gives evidence.";
          on.addEventListener("click", () => {
            row.off = false;
            this._dirty = true;
            this.render();
            this.shadowRoot.querySelector(`[data-row="${row.id}"] textarea`)?.focus();
            void this.save();
          });
          tray.append(on);
        }
        body.append(tray);
      }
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
      else if (this._saving) slot.append(this.note("Saving…"));
    }

    renderRow(row) {
      const wrap = document.createElement("div");
      wrap.className = `row${row.locked ? " locked" : ""}`;
      wrap.setAttribute("data-row", row.id);
      const valueId = `value-${row.id}`;

      if (row.owner === "agent") {
        const label = document.createElement("label");
        label.className = "label";
        label.htmlFor = valueId;
        label.textContent = row.label;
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
          void this.save();
        });
        wrap.append(label);
      }

      const value = document.createElement("textarea");
      value.id = valueId;
      value.rows = 1;
      value.value = row.value;
      value.maxLength = LIMITS.value;
      value.placeholder = row.owner === "agent" ? "Not established" : "Value";
      value.setAttribute("aria-label", `${row.label} value`);
      const grow = () => {
        value.style.height = "auto";
        value.style.height = `${value.scrollHeight}px`;
      };
      value.addEventListener("input", () => {
        row.value = value.value;
        this._dirty = true;
        grow();
      });
      value.addEventListener("change", () => void this.save());
      value.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          value.blur();
        }
      });
      requestAnimationFrame(grow);

      const lock = document.createElement("button");
      lock.type = "button";
      lock.className = "icon-button";
      lock.innerHTML = row.locked ? ICONS.locked : ICONS.unlocked;
      lock.setAttribute("aria-pressed", String(row.locked));
      lock.setAttribute("aria-label", row.locked ? `Unlock ${row.label}` : `Lock ${row.label}`);
      lock.title = row.locked
        ? "Locked: the tracker won't change this row"
        : row.owner === "agent"
          ? "Lock so the tracker stops changing this row"
          : "Lock this row";
      lock.addEventListener("click", () => {
        row.locked = !row.locked;
        this._dirty = true;
        this.render();
        void this.save();
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button";
      remove.innerHTML = ICONS.remove;
      const removeLabel = row.owner === "agent" ? `Turn off ${row.label}` : `Delete ${row.label}`;
      remove.setAttribute("aria-label", removeLabel);
      remove.title =
        row.owner === "agent"
          ? "Turn this row off. The tracker stops filling it and the model stops seeing it. Turn it back on below."
          : "Delete this row";
      remove.addEventListener("click", () => {
        if (row.owner === "agent") {
          row.off = true;
          row.value = "";
          row.locked = false;
        } else this._rows = this._rows.filter((entry) => entry.id !== row.id);
        this._dirty = true;
        this.render();
        void this.save();
      });

      wrap.append(value, lock, remove);
      return wrap;
    }

    // The `roleplay-tracker` slot: a small control in the chat's tracker bar, also used as this section's icon in
    // the tracker window. Marinara only draws a package's tracker-window section when the package has this slot.
    renderToolbar() {
      const hostClass = typeof this._props?.toolbarButtonClass === "string" ? this._props.toolbarButtonClass.trim() : "";
      if (this._props?.mobileCompact) {
        // On phones there is no tracker window, so the button opens the rows in a dialog.
        if (!this.querySelector("[data-persona-launcher]")) {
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
          this.innerHTML = `<button type="button" class="${escapeHtml(hostClass)}" data-persona-launcher aria-label="Open ${SECTION_TITLE}" aria-haspopup="dialog" aria-expanded="false" style="min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center">${ICONS.hanger}</button>`;
          this.querySelector("[data-persona-launcher]").addEventListener("click", () => this.openDialog());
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
        this.innerHTML = `<span class="${escapeHtml(hostClass)}" role="img" aria-label="${SECTION_TITLE}" title="${SECTION_TITLE}" style="pointer-events:none">${ICONS.hanger}</span>`;
        return;
      }
      this.replaceChildren();
      this.shadowRoot.innerHTML = `<style>:host { display: contents; } span { display: inline-flex; align-items: center; justify-content: center; min-width: 1.5rem; min-height: 1.5rem; opacity: 0.75; }</style><span role="img" aria-label="${SECTION_TITLE}">${ICONS.hanger}</span>`;
    }

    openDialog() {
      if (this._dialog || !this.isConnected) return;
      const dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") return;
      dialog.setAttribute("aria-labelledby", "persona-dialog-title");
      dialog.innerHTML = `<div class="dialog-header"><h2 id="persona-dialog-title">${SECTION_TITLE}</h2><button type="button" class="dialog-close" aria-label="Close" autofocus>×</button></div><div class="dialog-body"></div>`;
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
      this.querySelector("[data-persona-launcher]")?.setAttribute("aria-expanded", "true");
    }

    closeDialog(restoreFocus = true) {
      const dialog = this._dialog;
      if (!dialog) return;
      this._dialog = null;
      try {
        if (dialog.open) dialog.close();
      } catch {
        // Removing it below still disconnects the rows view and its polling.
      }
      dialog.remove();
      const launcher = this.querySelector("[data-persona-launcher]");
      launcher?.setAttribute("aria-expanded", "false");
      if (restoreFocus && this.isConnected) launcher?.focus();
    }

    // The persona's picture and name, laid out like a card in Marinara's character tracker.
    renderPersona() {
      const head = document.createElement("div");
      head.className = "persona";
      const frame = document.createElement("span");
      frame.className = "avatar";
      if (this._avatar?.url) {
        const img = document.createElement("img");
        img.alt = "";
        img.decoding = "async";
        img.src = this._avatar.url;
        Object.assign(img.style, avatarCropStyle(this._avatar.crop));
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
      const name = document.createElement("span");
      name.className = "persona-name";
      name.textContent = this._persona || "Your persona";
      head.append(frame, name);
      return head;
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

  ModernPersonaTrackerElement.contract = Object.freeze({ packageId: "modern-persona-tracker", stateSchemaVersion: 1 });

  if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, ModernPersonaTrackerElement);
})();
