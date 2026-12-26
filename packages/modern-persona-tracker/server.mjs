import { barsText, barsView, calendarClock, carryBars, heard, normalizeNeeds, setBars, settleBars, startBars, worldClock } from "./bars.mjs";
import {
  BASE_ANCHOR,
  NEEDS_DOCUMENT_KIND,
  PACKAGE_ID,
  PersonaStateError,
  STATE_DOCUMENT_KIND,
  STATE_SCHEMA_VERSION,
  WARDROBE_DOCUMENT_KIND,
  agentContext,
  anchorKey,
  applyAgentUpdates,
  cardItemFields,
  cardPickOf,
  cardWardrobeView,
  currentAnchor,
  emptyWardrobe,
  findOutfit,
  hasRecipe,
  normalizeRows,
  normalizeSettings,
  normalizeWardrobe,
  promptBlock,
  resolveRows,
  restOf,
  seedPreviousOutfit,
  syncCardWardrobe,
  settleOutfit,
  settleRows,
  wearInRows,
  withBars,
  withChoices,
  withAgentRows,
  writeRows,
} from "./core.mjs";

const newWardrobeId = () => `w-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;

/** Marinara 2.5.4's card wardrobes, when this Engine has them. */
function cardWardrobeHost(runtime) {
  const host = runtime?.wardrobe;
  return host && typeof host.list === "function" && typeof host.active === "function" ? host : null;
}

/** The persona's picture as the tracker window shows it: a same-origin path, plus the crop set in the persona editor. */
function avatarOf(data) {
  const path = typeof data?.avatarPath === "string" ? data.avatarPath.trim() : "";
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  let crop = data?.avatarCrop;
  if (typeof crop === "string") {
    try {
      crop = crop ? JSON.parse(crop) : null;
    } catch {
      crop = null;
    }
  }
  return { url: path, crop: cropOf(crop) };
}

function cropOf(crop) {
  if (!crop || typeof crop !== "object") return null;
  const numbers = (keys) => keys.every((key) => typeof crop[key] === "number" && Number.isFinite(crop[key]));
  if (numbers(["srcX", "srcY", "srcWidth", "srcHeight"])) {
    return { srcX: crop.srcX, srcY: crop.srcY, srcWidth: crop.srcWidth, srcHeight: crop.srcHeight };
  }
  if (numbers(["zoom", "offsetX", "offsetY"])) {
    return { zoom: crop.zoom, offsetX: crop.offsetX, offsetY: crop.offsetY, fullImage: crop.fullImage === true };
  }
  return null;
}

export { PACKAGE_ID, STATE_SCHEMA_VERSION };

let active = false;

function assertActivationContext(context) {
  if (context?.package?.id !== PACKAGE_ID) {
    throw new Error(`Modern Persona Tracker received the wrong package identity: ${String(context?.package?.id)}.`);
  }
  const api = context?.api;
  const persistence = api?.runtime?.persistence;
  if (
    typeof api?.registerService !== "function" ||
    typeof api?.registerPromptContext !== "function" ||
    typeof api?.registerPrivilegedRoutes !== "function"
  ) {
    throw new Error("Modern Persona Tracker needs the package service, prompt-context and route APIs.");
  }
  if (
    typeof persistence?.getChat !== "function" ||
    typeof persistence?.listMessages !== "function" ||
    typeof persistence?.withChatLock !== "function" ||
    typeof persistence?.documents?.getById !== "function" ||
    typeof persistence?.documents?.create !== "function" ||
    typeof persistence?.documents?.update !== "function" ||
    typeof api?.runtime?.resources?.listPersonas !== "function" ||
    typeof api?.runtime?.json?.parseJsonish !== "function"
  ) {
    throw new Error("Modern Persona Tracker needs Marinara's package storage, chat and persona APIs.");
  }
}

const documentId = (chatId) => `${PACKAGE_ID}:chat:${chatId}`;
const needsDocumentId = (personaId) => `${PACKAGE_ID}:needs:${personaId}`;
const wardrobeDocumentId = (personaId) => `${PACKAGE_ID}:wardrobe:${personaId}`;

function requireChatId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
    throw new PersonaStateError("Chat id is not valid.", { code: "invalid_chat_id" });
  }
  return value;
}

function parseMetadata(metadata) {
  if (metadata && typeof metadata === "object") return metadata;
  if (typeof metadata !== "string") return {};
  try {
    const parsed = JSON.parse(metadata);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isActiveFor(chatMeta) {
  return (
    chatMeta?.enableAgents === true &&
    Array.isArray(chatMeta.activeAgentIds) &&
    chatMeta.activeAgentIds.includes(PACKAGE_ID)
  );
}

function createRepository(runtime) {
  const { persistence, resources } = runtime;
  const { documents } = persistence;

  async function readKind(id, kind, empty) {
    const document = await documents.getById(PACKAGE_ID, id);
    if (!document) return { data: empty, revision: null };
    if (document.kind !== kind) {
      throw new PersonaStateError("Stored persona state has the wrong kind.", {
        code: "corrupt_persona_state",
        statusCode: 500,
      });
    }
    return { data: document.data ?? empty, revision: document.revision };
  }

  async function saveKind({ id, kind, name, description }, data, revision) {
    const timestamp = new Date().toISOString();
    const write = { id, packageId: PACKAGE_ID, name, description, data, updatedAt: timestamp };
    const saved =
      revision === null
        ? await documents.create({ ...write, kind, createdAt: timestamp })
        : await documents.update({ ...write, expectedRevision: revision });
    if (!saved) {
      throw new PersonaStateError("The persona rows changed at the same time. Try again.", {
        code: "persona_state_conflict",
        statusCode: 409,
      });
    }
  }

  const readDocument = (chatId) =>
    readKind(documentId(chatId), STATE_DOCUMENT_KIND, { schemaVersion: STATE_SCHEMA_VERSION, states: {} });
  const saveDocument = (chatId, data, revision) =>
    saveKind(
      { id: documentId(chatId), kind: STATE_DOCUMENT_KIND, name: chatId, description: "Modern Persona Tracker rows for one chat" },
      data,
      revision,
    );

  /** The persona's wardrobe. A stored one that no longer validates is shown empty rather than breaking the panel. */
  async function readWardrobe(personaId) {
    if (typeof personaId !== "string" || !personaId) return { wardrobe: null, revision: null };
    const stored = await readKind(wardrobeDocumentId(personaId), WARDROBE_DOCUMENT_KIND, emptyWardrobe());
    let wardrobe;
    try {
      wardrobe = normalizeWardrobe(stored.data);
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Persona Tracker wardrobe for %s is invalid", personaId);
      wardrobe = emptyWardrobe();
    }
    return { wardrobe, revision: stored.revision };
  }

  const saveWardrobeDocument = (personaId, wardrobe, revision) =>
    saveKind(
      { id: wardrobeDocumentId(personaId), kind: WARDROBE_DOCUMENT_KIND, name: personaId, description: "Modern Persona Tracker wardrobe for one persona" },
      wardrobe,
      revision,
    );

  /** How the persona sleeps and eats, shared by every chat with them. By default the model hears only when it's bad. */
  async function readNeeds(personaId) {
    const none = normalizeNeeds(null, { hears: "bad" });
    if (typeof personaId !== "string" || !personaId) return { needs: none, revision: null };
    const stored = await readKind(needsDocumentId(personaId), NEEDS_DOCUMENT_KIND, null);
    return { needs: normalizeNeeds(stored.data, { hears: "bad" }), revision: stored.revision };
  }

  async function readForeign(packageId, id) {
    try {
      return (await documents.getById(packageId, id))?.data ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The story clock now, and as it stood before the newest reply: Modern Calendar's first, then World State's. Null when
   * the chat has neither.
   */
  async function storyClocks(chat, messages) {
    const scope = typeof chat.groupId === "string" && chat.groupId ? `group:${chat.groupId}` : `chat:${chat.id}`;
    const [calendar, states] = await Promise.all([
      readForeign("modern-calendar", `modern-calendar:${scope}`),
      typeof persistence.listGameStates === "function" ? persistence.listGameStates(chat.id).catch(() => []) : [],
    ]);
    const read = (upTo) => calendarClock(calendar, chat.id, upTo) ?? worldClock(states, upTo);
    const newest = messages.findLastIndex((message) => message?.role === "assistant");
    return { now: read(messages), before: newest === -1 ? read(messages) : read(messages.slice(0, newest)) };
  }

  /** How many replies on the visible path came after the one these rows were saved on. */
  function repliesSince(anchor, messages) {
    const replies = messages.filter((message) => message?.role === "assistant");
    const at = replies.findIndex((message) => anchorKey(message.id, message.activeSwipeIndex) === anchor);
    return replies.length - 1 - at;
  }

  const host = cardWardrobeHost(runtime);
  const syncing = new Map();
  const warnedAdd = new Set();

  /**
   * The persona's wardrobe lined up with the persona card's own items: the card holds the saved outfits, ours their
   * slots and the saved pieces. Outfits saved here before the card had a wardrobe are copied onto it the first time.
   */
  async function syncNow(personaId) {
    const { wardrobe, revision } = await readWardrobe(personaId);
    if (!host || !wardrobe) return { wardrobe, revision, items: null };
    let items = await host.list(personaId).catch((error) => {
      runtime.logger?.warn?.(error, "Modern Persona Tracker could not read the card wardrobe of %s", personaId);
      return null;
    });
    if (!items) return { wardrobe, revision, items: null };
    let synced = syncCardWardrobe(wardrobe, items, newWardrobeId);
    if (synced.toAdd.length && typeof host.addItem === "function") {
      const hasDefault = items.some((item) => item?.kind === "outfit" && item.default === true);
      for (const outfit of synced.toAdd) {
        try {
          await host.addItem(personaId, { ...cardItemFields(outfit), kind: "outfit", ...(outfit.isDefault && !hasDefault ? { default: true } : {}) });
        } catch (error) {
          if (!warnedAdd.has(personaId)) runtime.logger?.warn?.(error, "Modern Persona Tracker could not copy saved outfits onto the persona card %s", personaId);
          warnedAdd.add(personaId);
          break;
        }
      }
      items = await host.list(personaId).catch(() => items);
      synced = syncCardWardrobe(synced.wardrobe, items, newWardrobeId);
    }
    let currentRevision = revision;
    if (JSON.stringify(synced.wardrobe) !== JSON.stringify(wardrobe)) {
      try {
        await saveWardrobeDocument(personaId, synced.wardrobe, revision);
        currentRevision = (await readWardrobe(personaId)).revision;
      } catch (error) {
        runtime.logger?.warn?.(error, "Modern Persona Tracker could not save the wardrobe of %s", personaId);
      }
    }
    return { wardrobe: synced.wardrobe, revision: currentRevision, items };
  }

  /** One sync per persona at a time, so two readers never copy the same outfit onto the card twice. */
  function syncWardrobe(personaId) {
    const next = (syncing.get(personaId) ?? Promise.resolve()).catch(() => {}).then(() => syncNow(personaId));
    syncing.set(personaId, next);
    next.finally(() => {
      if (syncing.get(personaId) === next) syncing.delete(personaId);
    }).catch(() => {});
    return next;
  }

  /** The persona's wardrobe as the panel and the agent read it, with what this chat has on from the card. */
  async function viewWardrobe(personaId, chatId) {
    if (typeof personaId !== "string" || !personaId) return null;
    const { wardrobe, items } = await syncWardrobe(personaId);
    if (!items) return wardrobe;
    const active = await host.active(personaId, { chatId }).catch(() => null);
    return { ...cardWardrobeView(wardrobe, items, active), wornItemId: active?.outfit?.id ?? null };
  }

  /** Change what the persona card has on in this chat: "outfitId" is an outfit, "formId" a form or null for the usual self. */
  async function changeCard(chatId, personaId, change) {
    if (!host || typeof host.setActive !== "function") return false;
    try {
      await host.setActive(personaId, { chatId, ...change });
      return true;
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Persona Tracker could not change the card wardrobe of %s", personaId);
      return false;
    }
  }

  async function learnRecipe(personaId, learned) {
    if (!learned) return;
    const { wardrobe, revision } = await readWardrobe(personaId);
    const outfit = wardrobe?.outfits.find((entry) => entry.id === learned.outfitId);
    if (!outfit) return;
    const { from, slots, picked } = learned;
    const change = { ...(slots && !hasRecipe(outfit) ? { from, slots } : {}), ...(picked ? { picked } : {}) };
    const next = normalizeWardrobe({ ...wardrobe, outfits: wardrobe.outfits.map((entry) => (entry.id === learned.outfitId ? { ...entry, ...change } : entry)) });
    if (JSON.stringify(next) === JSON.stringify(wardrobe)) return;
    await saveWardrobeDocument(personaId, next, revision).catch((error) => {
      runtime.logger?.warn?.(error, "Modern Persona Tracker could not save the pieces of %s", outfit.name);
    });
  }

  async function personaInfo(personaId) {
    if (typeof personaId !== "string" || !personaId) return { name: null, avatar: null };
    const [record] = await resources.listPersonas([personaId]).catch(() => []);
    const data = record?.data;
    const name = typeof data?.name === "string" && data.name.trim() ? data.name.trim() : null;
    return { name, avatar: avatarOf(data) };
  }

  async function personaName(personaId) {
    return (await personaInfo(personaId)).name;
  }

  async function snapshot(chatId) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new PersonaStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    const [messages, stored] = await Promise.all([persistence.listMessages(validChatId), readDocument(validChatId)]);
    const saved = resolveRows(stored.data, messages);
    const [clocks, { needs }] = await Promise.all([storyClocks(chat, messages), readNeeds(chat.personaId)]);
    const anchor = currentAnchor(messages);
    const snap = { chat, messages, stored, resolved: saved, anchor, clocks, needs, settings: normalizeSettings(stored.data?.settings) };
    // Rows from an earlier reply: the bars move on to this one.
    const replies = saved.anchor === anchor || saved.anchor === null ? 0 : repliesSince(saved.anchor, messages);
    return { ...snap, resolved: { ...saved, rows: barRows(saved.rows, snap, replies) } };
  }

  /** Rows with their sleep and food bars for the current reply. */
  function barRows(rows, { clocks, needs }, replies = 0) {
    return withBars(
      rows,
      (bars) => {
        if (!bars) return startBars(clocks.before ?? clocks.now, needs);
        return replies > 0 ? carryBars(bars, clocks.before, needs, { replies }) : bars;
      },
      (bars) => barsText(settleBars(bars, clocks.now, needs)),
    );
  }

  /** The bars as they stand now, or null when the row is off. */
  function barsNow(rows, { clocks, needs }) {
    const bars = restOf(rows)?.bars;
    return bars ? settleBars(bars, clocks.now, needs) : null;
  }

  async function panel(chatId) {
    const snap = await snapshot(chatId);
    const { chat, resolved, anchor, settings } = snap;
    const bars = barsNow(resolved.rows, snap);
    const [{ name, avatar }, wardrobe] = await Promise.all([personaInfo(chat.personaId), viewWardrobe(chat.personaId, chat.id)]);
    return {
      chatId,
      anchor,
      settings,
      cardWardrobes: Boolean(host),
      rows: withAgentRows(resolved.rows).map(({ bars: _stored, ...row }) => row),
      bars: bars && barsView(bars, snap.needs),
      inherited: resolved.anchor !== null && resolved.anchor !== anchor,
      persona: name,
      avatar,
      // null when the chat has no persona: there is nobody to keep a wardrobe for.
      wardrobe,
    };
  }

  /** Replace the wardrobe of the chat's persona. It is shared by every chat with that persona. */
  async function replaceWardrobe(chatId, input) {
    const validChatId = requireChatId(chatId);
    const wardrobe = normalizeWardrobe(input?.wardrobe);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new PersonaStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    const personaId = chat.personaId;
    if (typeof personaId !== "string" || !personaId) {
      throw new PersonaStateError("This chat has no persona, so there is no wardrobe to save.", { code: "no_persona" });
    }
    const synced = await syncWardrobe(personaId);
    wardrobe.outfits = withChoices(synced.wardrobe, wardrobe.outfits);
    const next = synced.items ? await writeCardOutfits(personaId, synced.wardrobe, wardrobe) : wardrobe;
    await saveWardrobeDocument(personaId, next, synced.revision);
    await syncWardrobe(personaId);
    return panel(validChatId);
  }

  /**
   * Panel changes to saved outfits go to the persona card: new outfits are added to it, renames, the default and new
   * pieces update its items. Outfits on the card can't be deleted here; they stay until removed in its Wardrobe.
   */
  async function writeCardOutfits(personaId, stored, incoming) {
    const before = new Map(stored.outfits.map((outfit) => [outfit.id, outfit]));
    const failed = (error) => {
      runtime.logger?.warn?.(error, "Modern Persona Tracker could not write the card wardrobe of %s", personaId);
      return new PersonaStateError("Marinara didn't let the tracker change this persona's wardrobe. Check that the package may edit characters.", {
        code: "card_wardrobe_denied",
        statusCode: 403,
      });
    };
    if (typeof host.addItem !== "function" || typeof host.updateItem !== "function") {
      if (incoming.outfits.some((outfit) => JSON.stringify(outfit) !== JSON.stringify(before.get(outfit.id)))) throw failed(null);
    }
    const unset = [];
    const writes = [];
    for (const outfit of incoming.outfits) {
      const old = before.get(outfit.id);
      if (!old?.cardItemId) {
        writes.push(() => host.addItem(personaId, { ...cardItemFields(outfit), kind: "outfit", ...(outfit.isDefault ? { default: true } : {}) }));
        continue;
      }
      const changes = {};
      if (old.name !== outfit.name) changes.name = outfit.name;
      if (old.isDefault && !outfit.isDefault) unset.push(() => host.updateItem(personaId, old.cardItemId, { default: false }));
      if (!old.isDefault && outfit.isDefault) changes.default = true;
      if (hasRecipe(outfit) && JSON.stringify(old.slots) !== JSON.stringify(outfit.slots)) {
        const { description, summary } = cardItemFields(outfit);
        Object.assign(changes, { description, summary });
      }
      if (Object.keys(changes).length) writes.push(() => host.updateItem(personaId, old.cardItemId, changes));
    }
    try {
      for (const write of [...unset, ...writes]) await write();
    } catch (error) {
      throw failed(error);
    }
    const kept = new Set(incoming.outfits.map((outfit) => outfit.id));
    const outfits = [
      ...incoming.outfits.map((outfit) => ({ ...outfit, cardItemId: before.get(outfit.id)?.cardItemId })),
      ...stored.outfits.filter((outfit) => outfit.cardItemId && !kept.has(outfit.id)),
    ];
    return normalizeWardrobe({ ...incoming, outfits });
  }

  /** One picture of a persona card wardrobe item, for the panel. */
  async function picture(chatId, query) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat?.personaId) throw new PersonaStateError("This chat has no persona.", { code: "no_persona", statusCode: 404 });
    const index = Number.parseInt(String(query?.index ?? "0"), 10);
    const found = host && typeof host.readPicture === "function" && typeof query?.itemId === "string" ? await host.readPicture(chat.personaId, query.itemId, index) : null;
    if (!found || !/^image\/[a-z0-9.+-]+$/iu.test(found.mimeType)) throw new PersonaStateError("No picture.", { code: "no_picture", statusCode: 404 });
    return { dataUrl: `data:${found.mimeType};base64,${found.base64}` };
  }

  async function replaceSettings(chatId, input) {
    const validChatId = requireChatId(chatId);
    return persistence.withChatLock(validChatId, async () => {
      const { stored } = await snapshot(validChatId);
      await saveDocument(validChatId, { ...stored.data, settings: normalizeSettings({ followCardOutfit: input?.followCardOutfit }) }, stored.revision);
      return panel(validChatId);
    });
  }

  /**
   * After a swipe or an edit the newest reply may go with another card outfit or form than the one this tracker last
   * set. Put that reply's back, unless someone changed the card by hand since.
   */
  async function followSwipes(snap) {
    if (!host || typeof host.setActive !== "function" || !snap.settings.followCardOutfit) return;
    const last = cardPickOf(snap.stored.data?.cardPick);
    const personaId = snap.chat.personaId;
    if (!last || last.personaId !== personaId) return;
    const { worn, form } = snap.resolved;
    const outfitMoved = worn && last.itemId && worn !== last.itemId;
    const formMoved = form !== undefined && last.formId !== undefined && form !== last.formId;
    if (!outfitMoved && !formMoved) return;
    const active = await host.active(personaId, { chatId: snap.chat.id }).catch(() => null);
    if (!active) return;
    const change = {};
    if (outfitMoved && active.outfit?.id === last.itemId) change.outfitId = worn;
    if (formMoved && (active.form?.id ?? "") === last.formId) change.formId = form || null;
    if (Object.keys(change).length && (await changeCard(snap.chat.id, personaId, change))) await rememberCardPick(snap.chat.id, personaId, change);
  }

  /** The chat document with this tracker's change to the persona card noted, so a swipe can put it back. */
  function withCardPick(data, personaId, change) {
    const last = cardPickOf(data?.cardPick);
    return {
      ...data,
      cardPick: {
        ...(last?.personaId === personaId ? last : {}),
        personaId,
        ...(change.outfitId ? { itemId: change.outfitId } : {}),
        ...(change.formId !== undefined ? { formId: change.formId ?? "" } : {}),
      },
    };
  }

  async function rememberCardPick(chatId, personaId, change) {
    await persistence.withChatLock(chatId, async () => {
      const stored = await readDocument(chatId);
      await saveDocument(chatId, withCardPick(stored.data, personaId, change), stored.revision);
    });
  }

  /** Put a saved outfit on, on the current reply. */
  async function wear(chatId, input) {
    const validChatId = requireChatId(chatId);
    return persistence.withChatLock(validChatId, async () => {
      const { chat, messages, stored, resolved, anchor } = await snapshot(validChatId);
      const wardrobe = await viewWardrobe(chat.personaId, chat.id);
      const outfit = findOutfit(wardrobe, typeof input?.outfitId === "string" ? input.outfitId : "");
      if (!outfit) throw new PersonaStateError("That saved outfit no longer exists.", { code: "outfit_not_found", statusCode: 404 });
      const slots = withAgentRows(resolved.rows).find((row) => row.id === "outfit").slots;
      const settled = settleOutfit(outfit, slots, { again: true });
      const rows = wearInRows(resolved.rows, settled.outfit, wardrobe);
      let data = writeRows(stored.data, anchor, rows, messages, undefined, { worn: outfit.cardItemId || resolved.worn, form: resolved.form });
      const change = { outfitId: outfit.cardItemId };
      if (outfit.cardItemId && (await changeCard(validChatId, chat.personaId, change))) data = withCardPick(data, chat.personaId, change);
      await saveDocument(validChatId, data, stored.revision);
      if (settled.picked.length) await learnRecipe(chat.personaId, { outfitId: outfit.id, picked: settled.picked });
      return panel(validChatId);
    });
  }

  /** Change the persona into one of the card's forms, or back to their usual self, on the current reply. */
  async function changeForm(chatId, input) {
    const validChatId = requireChatId(chatId);
    const formId = input?.formId || null;
    return persistence.withChatLock(validChatId, async () => {
      const { chat, messages, stored, resolved, anchor } = await snapshot(validChatId);
      const wardrobe = await viewWardrobe(chat.personaId, chat.id);
      if (formId !== null && !wardrobe?.forms?.some((form) => form.id === formId)) {
        throw new PersonaStateError("That form is no longer on the card.", { code: "form_not_found", statusCode: 404 });
      }
      if (!wardrobe || !(await changeCard(validChatId, chat.personaId, { formId }))) {
        throw new PersonaStateError("Marinara didn't let the tracker change the form. Check that the package may change chats.", { code: "card_wardrobe_denied", statusCode: 403 });
      }
      const data = writeRows(stored.data, anchor, resolved.rows, messages, undefined, { worn: resolved.worn, form: formId ?? "" });
      await saveDocument(validChatId, withCardPick(data, chat.personaId, { formId }), stored.revision);
      return panel(validChatId);
    });
  }

  /** Replace the rows the panel shows, on the current reply. */
  async function replaceRows(chatId, input) {
    const validChatId = requireChatId(chatId);
    const rows = normalizeRows(input?.rows);
    return persistence.withChatLock(validChatId, async () => {
      const snap = await snapshot(validChatId);
      const { messages, stored, anchor, resolved } = snap;
      // The bars have their own route: rows sent by a panel can't put older ones back.
      const kept = rows.map((row) => (row.id === "rest" && !row.off ? { ...row, bars: restOf(resolved.rows)?.bars ?? null } : row));
      await saveDocument(validChatId, writeRows(stored.data, anchor, barRows(kept, snap), messages, undefined, { worn: resolved.worn, form: resolved.form }), stored.revision);
      return panel(validChatId);
    });
  }

  /** Set or lock a bar from the panel, on the current reply. */
  async function changeBars(chatId, input) {
    const validChatId = requireChatId(chatId);
    return persistence.withChatLock(validChatId, async () => {
      const snap = await snapshot(validChatId);
      const { messages, stored, anchor, resolved, clocks, needs } = snap;
      const bars = restOf(resolved.rows)?.bars;
      if (!bars) throw new PersonaStateError("Sleep & food is turned off in this chat.", { code: "bars_off" });
      const next = setBars(bars, input, clocks.now, needs);
      const rows = barRows(resolved.rows.map((row) => (row.id === "rest" ? { ...row, bars: next } : row)), snap);
      await saveDocument(validChatId, writeRows(stored.data, anchor, rows, messages, undefined, { worn: resolved.worn, form: resolved.form }), stored.revision);
      return panel(validChatId);
    });
  }

  /** Change how the persona sleeps and eats. It is shared by every chat with them. */
  async function replaceNeeds(chatId, input) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new PersonaStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    if (typeof chat.personaId !== "string" || !chat.personaId) {
      throw new PersonaStateError("This chat has no persona, so there is nowhere to save these settings.", { code: "no_persona" });
    }
    const { revision } = await readNeeds(chat.personaId);
    await saveKind(
      { id: needsDocumentId(chat.personaId), kind: NEEDS_DOCUMENT_KIND, name: chat.personaId, description: "Modern Persona Tracker sleep and food settings for one persona" },
      normalizeNeeds(input?.needs, { hears: "bad" }),
      revision,
    );
    return panel(validChatId);
  }

  /** Apply an agent result on top of the rows the reply inherited. */
  async function applyAgentResult(chatId, updates) {
    const outcome = await persistence.withChatLock(chatId, async () => {
      const snap = await snapshot(chatId);
      const { chat, messages, stored, resolved, anchor, settings } = snap;
      const wardrobe = await viewWardrobe(chat.personaId, chat.id);
      const applied = applyAgentUpdates(resolved.rows, updates, wardrobe);
      // The card's worn outfit, kept as one line until it is sorted into slots.
      const seeded = seedPreviousOutfit(applied.rows, wardrobe?.wornText);
      const rows = barRows(seeded, snap);
      const changed = applied.changed + (seeded === applied.rows ? 0 : 1);
      const worn = applied.wore?.cardItemId || resolved.worn;
      // The card's form in this chat is what the reply starts from, a change made by hand in Chat Settings included.
      const onCard = wardrobe?.forms?.length && wardrobe.formId !== undefined ? wardrobe.formId : resolved.form;
      const form = settings.followCardOutfit ? applied.form ?? onCard : onCard;
      if (changed > 0 || resolved.anchor !== anchor || worn !== resolved.worn || form !== resolved.form) {
        // Saving on the new reply even without changes pins this swipe to the rows it was written with.
        await saveDocument(chatId, writeRows(stored.data, anchor, rows, messages, undefined, { worn, form }), stored.revision);
      }
      return { chat, settings, wardrobe, applied, worn, form, before: resolved.worn, result: { changed: changed + (form === onCard ? 0 : 1), skippedLocked: applied.skippedLocked, anchor } };
    });
    const { chat, settings, wardrobe, applied, worn, form, before } = outcome;
    // The story put a saved outfit on or changed their form: the persona card follows, and with it pictures.
    const change = {};
    if (worn && worn !== before && wardrobe?.wornItemId !== worn) change.outfitId = worn;
    if (wardrobe?.forms?.length && wardrobe.formId !== undefined && form !== undefined && form !== wardrobe.formId) change.formId = form || null;
    if (settings.followCardOutfit && Object.keys(change).length && (await changeCard(chatId, chat.personaId, change))) {
      await rememberCardPick(chatId, chat.personaId, change).catch((error) => runtime.logger?.warn?.(error, "Modern Persona Tracker could not note the card change"));
    }
    if (applied.learned) await learnRecipe(chat.personaId, applied.learned);
    return outcome.result;
  }

  /** A choice the author typed into the outfit is settled before the main model reads it, and stays settled. */
  async function settleTyped(snap) {
    const settled = settleRows(snap.resolved.rows);
    if (settled === snap.resolved.rows) return snap;
    return persistence.withChatLock(snap.chat.id, async () => {
      const fresh = await snapshot(snap.chat.id);
      const { resolved } = fresh;
      const rows = settleRows(resolved.rows);
      if (rows !== resolved.rows) await saveDocument(snap.chat.id, writeRows(fresh.stored.data, resolved.anchor ?? fresh.anchor, rows, fresh.messages, undefined, { worn: resolved.worn, form: resolved.form }), fresh.stored.revision);
      return { ...fresh, resolved: { ...resolved, rows } };
    }).catch((error) => {
      runtime.logger?.warn?.(error, "Modern Persona Tracker could not save a choice of clothes");
      return { ...snap, resolved: { ...snap.resolved, rows: settled } };
    });
  }

  /** What the main model hears about the persona's sleep and food now; "" most of the time. */
  function heardNow(snap) {
    const bars = barsNow(snap.resolved.rows, snap);
    return bars ? heard(bars, snap.needs) : "";
  }

  return { snapshot, settleTyped, heardNow, changeBars, replaceNeeds, panel, replaceRows, replaceWardrobe, replaceSettings, wear, changeForm, readWardrobe, viewWardrobe, applyAgentResult, personaName, picture, followSwipes };
}

function consumedResult(result, diagnostics) {
  // The rows are saved by the package; the Engine gets an empty injection so it applies nothing itself.
  return { ...result, type: "context_injection", data: { text: "", diagnostics }, success: true, error: null };
}

function parseAgentText(result, parseJsonish) {
  const text = typeof result?.data?.text === "string" ? result.data.text.trim() : "";
  if (!text) return {};
  try {
    const parsed = parseJsonish(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new PersonaStateError("The tracker reply was not valid JSON.", {
      code: "invalid_agent_result",
      statusCode: 502,
    });
  }
}

function createAgentRuntime(repository, runtime) {
  return Object.freeze({
    async prepareContext({ agent, context }) {
      if (agent?.type !== PACKAGE_ID || context?.chatMode !== "roleplay") return null;
      const { chat, resolved } = await repository.snapshot(context.chatId);
      const [name, wardrobe] = await Promise.all([
        context.persona?.name || repository.personaName(chat.personaId),
        repository.viewWardrobe(chat.personaId, chat.id),
      ]);
      return agentContext(resolved.rows, name, wardrobe);
    },

    async finalizeResult({ agent, context, result }) {
      if (agent?.type !== PACKAGE_ID || !result?.success) return result;
      if (context?.chatMode !== "roleplay") return consumedResult(result, { outcome: "wrong_mode" });
      const updates = parseAgentText(result, runtime.json.parseJsonish);
      const applied = await repository.applyAgentResult(requireChatId(context.chatId), updates);
      return consumedResult(result, { outcome: "saved", ...applied });
    },
  });
}

function createPromptContributor(repository) {
  return async (request) => {
    if (request?.mode !== "roleplay" || !isActiveFor(parseMetadata(request.chatMeta))) return null;
    const snap = await repository.settleTyped(await repository.snapshot(request.chatId));
    const { chat, resolved } = snap;
    await repository.followSwipes(snap).catch(() => {});
    if (resolved.rows.length === 0) return null;
    const name = await repository.personaName(request.personaId || chat.personaId);
    return promptBlock(resolved.rows, { personaName: name, wrapFormat: request.wrapFormat, rest: repository.heardNow(snap) });
  };
}

function sendFailure(context, reply, label, error) {
  if (error instanceof PersonaStateError) {
    if (error.statusCode >= 500) context.api.runtime.logger?.error?.(error, "Modern Persona Tracker %s failed", label);
    return reply.status(error.statusCode).send({ error: error.message, code: error.code });
  }
  context.api.runtime.logger?.error?.(error, "Modern Persona Tracker %s failed", label);
  return reply.status(500).send({ error: "Modern Persona Tracker request failed.", code: "internal_error" });
}

export async function activate(context) {
  assertActivationContext(context);
  const runtime = context.api.runtime;
  const repository = createRepository(runtime);
  const releases = [];
  try {
    releases.push(context.api.registerService(`agent-runtime:${PACKAGE_ID}`, createAgentRuntime(repository, runtime)));
    releases.push(context.api.registerPromptContext(createPromptContributor(repository)));
    releases.push(
      await context.api.registerPrivilegedRoutes(
        async (routes) => {
          routes.get("/chats/:chatId/rows", async (request, reply) => {
            try {
              return reply.send(await repository.panel(request?.params?.chatId));
            } catch (error) {
              return sendFailure(context, reply, "row read", error);
            }
          });
          routes.put("/chats/:chatId/rows", async (request, reply) => {
            try {
              return reply.send(await repository.replaceRows(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "row update", error);
            }
          });
          routes.put("/chats/:chatId/bars", async (request, reply) => {
            try {
              return reply.send(await repository.changeBars(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "bar change", error);
            }
          });
          routes.put("/chats/:chatId/needs", async (request, reply) => {
            try {
              return reply.send(await repository.replaceNeeds(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "sleep and food settings", error);
            }
          });
          routes.put("/chats/:chatId/wardrobe", async (request, reply) => {
            try {
              return reply.send(await repository.replaceWardrobe(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "wardrobe update", error);
            }
          });
          routes.put("/chats/:chatId/settings", async (request, reply) => {
            try {
              return reply.send(await repository.replaceSettings(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "settings update", error);
            }
          });
          routes.get("/chats/:chatId/wardrobe-picture", async (request, reply) => {
            try {
              return reply.send(await repository.picture(request?.params?.chatId, request?.query));
            } catch (error) {
              return sendFailure(context, reply, "wardrobe picture", error);
            }
          });
          routes.post("/chats/:chatId/form", async (request, reply) => {
            try {
              return reply.send(await repository.changeForm(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "form change", error);
            }
          });
          routes.post("/chats/:chatId/wear", async (request, reply) => {
            try {
              return reply.send(await repository.wear(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "outfit change", error);
            }
          });
        },
        { prefix: `/api/${PACKAGE_ID}/v1` },
      ),
    );
    active = true;
  } catch (error) {
    for (const release of releases.reverse()) await release();
    throw error;
  }
  return async () => {
    active = false;
    for (const release of releases.reverse()) await release();
  };
}

export async function selfCheck(context) {
  assertActivationContext(context);
  if (!active) throw new Error("Modern Persona Tracker did not activate.");
}

export { BASE_ANCHOR };
