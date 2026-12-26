import { barsText, barsView, calendarClock, carryBars, heard, normalizeNeeds, setBars, settleBars, startBars, worldClock } from "./bars.mjs";
import {
  BASE_ANCHOR,
  CharacterStateError,
  MEMORY_DOCUMENT_KIND,
  NEEDS_DOCUMENT_KIND,
  PACKAGE_ID,
  STATE_DOCUMENT_KIND,
  STATE_SCHEMA_VERSION,
  WARDROBE_DOCUMENT_KIND,
  agentContext,
  anchorKey,
  applyAgentResult,
  buildRoster,
  cardExcerpt,
  cardItemFields,
  cardWardrobeView,
  cardKey,
  currentAnchor,
  emptyMemory,
  emptyWardrobe,
  findOutfit,
  hasRecipe,
  isPersonKey,
  mentionedPeople,
  mergeMemory,
  normalizeMemory,
  normalizePerson,
  normalizeRows,
  normalizeSettings,
  normalizeCardPicks,
  normalizeFormPicks,
  normalizeWardrobe,
  offRowsFor,
  promptBlock,
  resolveState,
  restOf,
  safePath,
  syncCardWardrobe,
  settleOutfit,
  settleRows,
  wearInRows,
  withBars,
  withChoices,
  withAgentRows,
  writeState,
} from "./core.mjs";

export { PACKAGE_ID, STATE_SCHEMA_VERSION };

let active = false;

function assertActivationContext(context) {
  if (context?.package?.id !== PACKAGE_ID) {
    throw new Error(`Modern Character Tracker received the wrong package identity: ${String(context?.package?.id)}.`);
  }
  const api = context?.api;
  const persistence = api?.runtime?.persistence;
  const resources = api?.runtime?.resources;
  if (
    typeof api?.registerService !== "function" ||
    typeof api?.registerPromptContext !== "function" ||
    typeof api?.registerPrivilegedRoutes !== "function"
  ) {
    throw new Error("Modern Character Tracker needs the package service, prompt-context and route APIs.");
  }
  if (
    typeof persistence?.getChat !== "function" ||
    typeof persistence?.listMessages !== "function" ||
    typeof persistence?.withChatLock !== "function" ||
    typeof persistence?.documents?.getById !== "function" ||
    typeof persistence?.documents?.create !== "function" ||
    typeof persistence?.documents?.update !== "function" ||
    typeof resources?.listCharacters !== "function" ||
    typeof api?.runtime?.json?.parseJsonish !== "function"
  ) {
    throw new Error("Modern Character Tracker needs Marinara's package storage, chat and character APIs.");
  }
}

function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** A character card is stored as JSON, flat or in the V2 `data` wrapper. */
function cardFields(raw) {
  const card = parseJsonObject(raw);
  return card.data && typeof card.data === "object" && !Array.isArray(card.data) && !card.name ? card.data : card;
}

/** A picture as Marinara shows it: a same-origin path, plus the crop set in the editor. */
function avatarOf(path, crop) {
  const url = safePath(path);
  if (!url) return null;
  const value = typeof crop === "string" ? parseJsonObject(crop) : crop;
  const numbers = (keys) => keys.every((key) => typeof value?.[key] === "number" && Number.isFinite(value[key]));
  let safeCrop = null;
  if (numbers(["srcX", "srcY", "srcWidth", "srcHeight"])) {
    safeCrop = { srcX: value.srcX, srcY: value.srcY, srcWidth: value.srcWidth, srcHeight: value.srcHeight };
  } else if (numbers(["zoom", "offsetX", "offsetY"])) {
    safeCrop = { zoom: value.zoom, offsetX: value.offsetX, offsetY: value.offsetY, fullImage: value.fullImage === true };
  }
  return { url, crop: safeCrop };
}

function isActiveFor(chatMeta) {
  return chatMeta?.enableAgents === true && Array.isArray(chatMeta.activeAgentIds) && chatMeta.activeAgentIds.includes(PACKAGE_ID);
}

function requireChatId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
    throw new CharacterStateError("Chat id is not valid.", { code: "invalid_chat_id" });
  }
  return value;
}

const documentId = (chatId) => `${PACKAGE_ID}:chat:${chatId}`;
const needsDocumentId = (characterId) => `${PACKAGE_ID}:needs:${characterId}`;
const wardrobeDocumentId = (characterId) => `${PACKAGE_ID}:wardrobe:${characterId}`;
const memoryDocumentId = (scope) => `${PACKAGE_ID}:memory:${scope}`;
const chatCards = (chat) => (Array.isArray(chat?.characterIds) ? chat.characterIds.filter((id) => typeof id === "string" && id) : []);
/** Related chats and branches of one story share a group id; a lone chat is its own story. */
const storyScope = (chat) => (typeof chat?.groupId === "string" && chat.groupId ? `group:${chat.groupId}` : `chat:${chat.id}`);

const newWardrobeId = () => `w-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;

/** Marinara 2.5.4's card wardrobes, when this Engine has them. */
function cardWardrobeHost(runtime) {
  const host = runtime?.wardrobe;
  return host && typeof host.list === "function" && typeof host.active === "function" ? host : null;
}

function newestOf(messages, role) {
  for (let index = messages.length - 1; index >= 0; index -= 1) if (messages[index]?.role === role) return messages[index];
  return null;
}

function createRepository(runtime) {
  const { persistence, resources } = runtime;
  const { documents } = persistence;

  async function readKind(id, kind, empty) {
    const document = await documents.getById(PACKAGE_ID, id);
    if (!document) return { data: empty, revision: null };
    if (document.kind !== kind) {
      throw new CharacterStateError("Stored character state has the wrong kind.", { code: "corrupt_character_state", statusCode: 500 });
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
      throw new CharacterStateError("The character tracker changed at the same time. Try again.", {
        code: "character_state_conflict",
        statusCode: 409,
      });
    }
  }

  const readDocument = (chatId) =>
    readKind(documentId(chatId), STATE_DOCUMENT_KIND, { schemaVersion: STATE_SCHEMA_VERSION, settings: normalizeSettings(), states: {} });
  const saveDocument = (chatId, data, revision) =>
    saveKind({ id: documentId(chatId), kind: STATE_DOCUMENT_KIND, name: chatId, description: "Modern Character Tracker people for one chat" }, data, revision);

  /** A card's wardrobe. A stored one that no longer validates is shown empty rather than breaking the panel. */
  async function readWardrobe(characterId) {
    const stored = await readKind(wardrobeDocumentId(characterId), WARDROBE_DOCUMENT_KIND, emptyWardrobe());
    try {
      return { wardrobe: normalizeWardrobe(stored.data), revision: stored.revision };
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Character Tracker wardrobe for %s is invalid", characterId);
      return { wardrobe: emptyWardrobe(), revision: stored.revision };
    }
  }

  const saveWardrobeDocument = (characterId, wardrobe, revision) =>
    saveKind(
      { id: wardrobeDocumentId(characterId), kind: WARDROBE_DOCUMENT_KIND, name: characterId, description: "Modern Character Tracker wardrobe for one character" },
      wardrobe,
      revision,
    );

  /** How a character sleeps and eats, shared by every chat with the card. */
  async function readNeeds(characterId) {
    const stored = await readKind(needsDocumentId(characterId), NEEDS_DOCUMENT_KIND, null);
    return { needs: normalizeNeeds(stored.data), revision: stored.revision };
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

  /** Rows with a card character's sleep and food bars for the current reply. NPCs, and a row turned off, have none. */
  function barRows(rows, characterId, { clocks, needs, settings }, { replies = 0, away = false } = {}) {
    const own = needs.get(characterId);
    if (!own || offRowsFor(settings, "card").has("rest")) return rows;
    return withBars(
      rows,
      (bars) => {
        if (!bars) return startBars(clocks.before ?? clocks.now, own);
        return replies > 0 ? carryBars(bars, clocks.before, own, { replies, away }) : bars;
      },
      (bars) => barsText(settleBars(bars, clocks.now, own)),
    );
  }

  const personBars = (person, snap) => (person.kind === "card" ? { ...person, rows: barRows(person.rows, person.characterId, snap) } : person);

  /** A card character's bars as they stand now, or null when they have none. */
  function barsNow(rows, characterId, { clocks, needs, settings }) {
    const bars = restOf(rows)?.bars;
    return bars && needs.has(characterId) && !offRowsFor(settings, "card").has("rest") ? settleBars(bars, clocks.now, needs.get(characterId)) : null;
  }

  const host = cardWardrobeHost(runtime);
  const syncing = new Map();
  const warnedAdd = new Set();

  /**
   * A card's wardrobe lined up with the card's own items: the card holds the saved outfits, ours their slots and the
   * saved pieces. Outfits saved here before the card had a wardrobe are copied onto the card the first time.
   */
  async function syncNow(characterId) {
    const { wardrobe, revision } = await readWardrobe(characterId);
    if (!host) return { wardrobe, revision, items: null };
    let items = await host.list(characterId).catch((error) => {
      runtime.logger?.warn?.(error, "Modern Character Tracker could not read the card wardrobe of %s", characterId);
      return null;
    });
    if (!items) return { wardrobe, revision, items: null };
    let synced = syncCardWardrobe(wardrobe, items, newWardrobeId);
    if (synced.toAdd.length && typeof host.addItem === "function") {
      const hasDefault = items.some((item) => item?.kind === "outfit" && item.default === true);
      for (const outfit of synced.toAdd) {
        try {
          await host.addItem(characterId, { ...cardItemFields(outfit), kind: "outfit", ...(outfit.isDefault && !hasDefault ? { default: true } : {}) });
        } catch (error) {
          if (!warnedAdd.has(characterId)) runtime.logger?.warn?.(error, "Modern Character Tracker could not copy saved outfits onto the card of %s", characterId);
          warnedAdd.add(characterId);
          break;
        }
      }
      items = await host.list(characterId).catch(() => items);
      synced = syncCardWardrobe(synced.wardrobe, items, newWardrobeId);
    }
    let currentRevision = revision;
    if (JSON.stringify(synced.wardrobe) !== JSON.stringify(wardrobe)) {
      try {
        await saveWardrobeDocument(characterId, synced.wardrobe, revision);
        currentRevision = (await readWardrobe(characterId)).revision;
      } catch (error) {
        runtime.logger?.warn?.(error, "Modern Character Tracker could not save the wardrobe of %s", characterId);
      }
    }
    return { wardrobe: synced.wardrobe, revision: currentRevision, items };
  }

  /** One sync per card at a time, so two readers never copy the same outfit onto the card twice. */
  function syncWardrobe(characterId) {
    const next = (syncing.get(characterId) ?? Promise.resolve()).catch(() => {}).then(() => syncNow(characterId));
    syncing.set(characterId, next);
    next.finally(() => {
      if (syncing.get(characterId) === next) syncing.delete(characterId);
    }).catch(() => {});
    return next;
  }

  /** Each card's wardrobe as the panel and the agent read it, with what this chat has on from the card. */
  async function readWardrobes(characterIds, chatId) {
    const entries = await Promise.all(
      characterIds.map(async (id) => {
        const { wardrobe, items } = await syncWardrobe(id);
        if (!items) return [id, wardrobe];
        const active = chatId ? await host.active(id, { chatId }).catch(() => null) : null;
        return [id, { ...cardWardrobeView(wardrobe, items, active), wornItemId: active?.outfit?.id ?? null }];
      }),
    );
    return new Map(entries);
  }

  /** Change what a card has on in this chat: "outfitId" is an outfit, "formId" a form or null for the usual self. */
  async function changeCard(chatId, characterId, change) {
    if (!host || typeof host.setActive !== "function") return false;
    try {
      await host.setActive(characterId, { chatId, ...change });
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Character Tracker could not change the card wardrobe of %s", characterId);
      return false;
    }
    return true;
  }

  /** The chat document with this tracker's changes to cards noted, so a swipe can put them back. */
  function withCardPicks(data, changes) {
    const cardPicks = { ...data?.cardPicks };
    const formPicks = { ...data?.formPicks };
    for (const [characterId, change] of Object.entries(changes)) {
      if (change.outfitId) cardPicks[characterId] = change.outfitId;
      if (change.formId !== undefined) formPicks[characterId] = change.formId ?? "";
    }
    return { ...data, cardPicks: normalizeCardPicks(cardPicks), formPicks: normalizeFormPicks(formPicks) };
  }

  async function rememberCardPicks(chatId, changes) {
    if (Object.keys(changes).length === 0) return;
    await persistence.withChatLock(chatId, async () => {
      const stored = await readDocument(chatId);
      await saveDocument(chatId, withCardPicks(stored.data, changes), stored.revision);
    });
  }

  /**
   * What a turn learned about saved outfits: the slots a card outfit's text was sorted into become its saved pieces, and
   * the options just taken are noted, so the next time it's put on picks others.
   */
  async function learnRecipes(learned) {
    for (const { characterId, outfitId, from, slots, picked } of learned) {
      const { wardrobe, revision } = await readWardrobe(characterId);
      const outfit = wardrobe.outfits.find((entry) => entry.id === outfitId);
      if (!outfit) continue;
      const change = { ...(slots && !hasRecipe(outfit) ? { from, slots } : {}), ...(picked ? { picked } : {}) };
      const next = normalizeWardrobe({ ...wardrobe, outfits: wardrobe.outfits.map((entry) => (entry.id === outfitId ? { ...entry, ...change } : entry)) });
      if (JSON.stringify(next) === JSON.stringify(wardrobe)) continue;
      await saveWardrobeDocument(characterId, next, revision).catch((error) => {
        runtime.logger?.warn?.(error, "Modern Character Tracker could not save the pieces of %s", outfit.name);
      });
    }
  }

  async function readMemory(chat) {
    const stored = await readKind(memoryDocumentId(storyScope(chat)), MEMORY_DOCUMENT_KIND, emptyMemory());
    return { memory: normalizeMemory(stored.data), revision: stored.revision };
  }

  /** Change a story's remembered NPCs, reading again if another chat of the story saved first. */
  async function changeMemory(chat, change) {
    for (let attempt = 0; ; attempt += 1) {
      const { memory, revision } = await readMemory(chat);
      const next = change(memory);
      if (!next) return memory;
      try {
        await saveKind(
          { id: memoryDocumentId(storyScope(chat)), kind: MEMORY_DOCUMENT_KIND, name: storyScope(chat), description: "Modern Character Tracker remembered NPCs for one story" },
          next,
          revision,
        );
        return next;
      } catch (error) {
        if (!(error instanceof CharacterStateError) || error.statusCode !== 409 || attempt >= 2) throw error;
      }
    }
  }

  async function characterInfo(characterIds) {
    const ids = characterIds.filter((id) => typeof id === "string" && id);
    if (ids.length === 0) return new Map();
    const [records, summaries] = await Promise.all([
      resources.listCharacters(ids).catch(() => []),
      typeof resources.listCharacterSummaries === "function" ? resources.listCharacterSummaries(ids).catch(() => []) : Promise.resolve([]),
    ]);
    const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));
    const info = new Map();
    for (const id of ids) {
      const record = records.find((entry) => entry.id === id);
      const card = cardFields(record?.data);
      const summary = summaryById.get(id);
      const name = summary?.name || (typeof card.name === "string" && card.name.trim()) || "Character";
      const extensions = card.extensions && typeof card.extensions === "object" ? card.extensions : {};
      info.set(id, {
        name,
        avatar: avatarOf(summary?.avatarUrl ?? record?.avatarPath ?? card.avatar, summary?.avatarCrop ?? extensions.avatarCrop),
        excerpt: cardExcerpt(card),
      });
    }
    return info;
  }

  async function snapshot(chatId) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new CharacterStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    const [messages, stored] = await Promise.all([persistence.listMessages(validChatId), readDocument(validChatId)]);
    let resolved;
    try {
      resolved = resolveState(stored.data, messages);
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Character Tracker state for %s is invalid", validChatId);
      resolved = { anchor: null, people: [] };
    }
    const cards = chatCards(chat);
    const [clocks, needs] = await Promise.all([storyClocks(chat, messages), Promise.all(cards.map(async (id) => [id, (await readNeeds(id)).needs]))]);
    const anchor = currentAnchor(messages);
    const snap = { chat, messages, stored, resolved, anchor, clocks, needs: new Map(needs), settings: normalizeSettings(stored.data?.settings) };
    // People from an earlier reply: their bars move on to this one.
    const replies = resolved.anchor === anchor || resolved.anchor === null ? 0 : repliesSince(resolved.anchor, messages);
    const people = resolved.people.map((person) => (person.kind === "card" ? { ...person, rows: barRows(person.rows, person.characterId, snap, { replies, away: !person.here }) } : person));
    return { ...snap, resolved: { ...resolved, people } };
  }

  /**
   * Who is in the scene now. The built-in Character Tracker's list on the newest reply wins when it ran on that reply;
   * people this tracker brought in that it doesn't know yet are added. Without it, this tracker's own flags count.
   */
  async function presence(chat, messages, people) {
    const cards = chatCards(chat);
    const fallback = () => {
      const keys = new Set(people.filter((person) => person.here).map((person) => person.key));
      for (const id of cards) if (!people.some((person) => person.key === cardKey(id))) keys.add(cardKey(id));
      return { keys, source: "tracker" };
    };
    const reply = newestOf(messages, "assistant");
    if (!reply || typeof persistence.listGameStates !== "function") return fallback();
    const states = await persistence.listGameStates(chat.id).catch(() => []);
    const state = states.find((entry) => entry?.messageId === reply.id && (entry.swipeIndex ?? 0) === (reply.activeSwipeIndex ?? 0));
    const ids = Array.isArray(state?.presentCharacterIds) ? state.presentCharacterIds : [];
    if (ids.length === 0) return fallback();
    const keys = new Set();
    for (const id of ids) {
      if (cards.includes(id)) keys.add(cardKey(id));
      else {
        const person = people.find((entry) => entry.kind === "npc" && entry.nativeId === id);
        if (person) keys.add(person.key);
      }
    }
    for (const person of people) if (person.here && person.kind === "npc" && !person.nativeId) keys.add(person.key);
    return { keys, source: "built-in" };
  }

  /** The roster of an agent turn. Prepare and finalize build it the same way, so the refs match. */
  async function agentTurn(snap, context) {
    const ids = chatCards(snap.chat);
    const contextNames = new Map((Array.isArray(context?.characters) ? context.characters : []).map((entry) => [entry?.id, entry?.name]));
    const [info, { memory }, wardrobes] = await Promise.all([characterInfo(ids), readMemory(snap.chat), readWardrobes(ids, snap.chat.id)]);
    const cards = ids.map((id) => ({ id, name: contextNames.get(id) || info.get(id)?.name }));
    const native = Array.isArray(context?.gameState?.presentCharacters) ? context.gameState.presentCharacters : [];
    const roster = buildRoster({ people: snap.resolved.people, cards, native, memory }).map((entry) => personBars(entry, snap));
    const cardText = new Map(ids.map((id) => [id, info.get(id)?.excerpt || ""]));
    return { roster, memory, wardrobes, cardText };
  }

  async function prepareAgent(chatId, context) {
    const snap = await snapshot(chatId);
    const turn = await agentTurn(snap, context);
    return agentContext(turn.roster, { settings: snap.settings, wardrobes: turn.wardrobes, cardText: turn.cardText });
  }

  async function applyAgent(chatId, result, context) {
    const outcome = await persistence.withChatLock(chatId, async () => {
      const snap = await snapshot(chatId);
      const turn = await agentTurn(snap, context);
      const applied = applyAgentResult(turn.roster, result, { settings: snap.settings, wardrobes: turn.wardrobes });
      applied.people = applied.people.map((person) => personBars(person, snap));
      const before = JSON.stringify(snap.resolved.people);
      if (JSON.stringify(applied.people) !== before || snap.resolved.anchor !== snap.anchor) {
        // Saving on the new reply even without changes pins this swipe to the people it was written with.
        await saveDocument(chatId, writeState(snap.stored.data, snap.anchor, applied.people, snap.messages), snap.stored.revision);
      }
      return { snap, applied, turn };
    });
    if (outcome.snap.settings.followCardOutfit) {
      // The story put a saved outfit on or changed their form: the card follows, and with it pictures and sprites.
      const before = new Map(outcome.snap.resolved.people.map((person) => [person.key, person.worn]));
      const changes = {};
      for (const person of outcome.applied.people) {
        if (person.kind !== "card") continue;
        const closet = outcome.turn.wardrobes.get(person.characterId);
        const change = {};
        if (person.worn && person.worn !== before.get(person.key) && closet?.wornItemId !== person.worn) change.outfitId = person.worn;
        if (closet?.forms?.length && closet.formId !== undefined && person.form !== undefined && person.form !== closet.formId) change.formId = person.form || null;
        if (Object.keys(change).length && (await changeCard(chatId, person.characterId, change))) changes[person.characterId] = change;
      }
      await rememberCardPicks(chatId, changes).catch((error) => runtime.logger?.warn?.(error, "Modern Character Tracker could not note the card changes"));
    }
    if (outcome.applied.learned?.length) await learnRecipes(outcome.applied.learned);
    if (outcome.applied.memory.length) {
      await changeMemory(outcome.snap.chat, (memory) => mergeMemory(memory, outcome.applied.memory)).catch((error) => {
        runtime.logger?.warn?.(error, "Modern Character Tracker could not update remembered NPCs");
      });
    }
    return { changed: outcome.applied.changed, skippedLocked: outcome.applied.skippedLocked, anchor: outcome.snap.anchor };
  }

  async function panel(chatId) {
    const snap = await snapshot(chatId);
    const ids = chatCards(snap.chat);
    const [info, { memory }, wardrobes, present] = await Promise.all([
      characterInfo(ids),
      readMemory(snap.chat),
      readWardrobes(ids, snap.chat.id),
      presence(snap.chat, snap.messages, snap.resolved.people),
    ]);
    const saved = new Map(snap.resolved.people.map((person) => [person.key, person]));
    const remembered = new Map(memory.people.map((entry) => [entry.key, entry]));
    const people = [];
    for (const id of ids) {
      const person = saved.get(cardKey(id));
      const rows = barRows(person?.rows ?? [], id, snap);
      const bars = barsNow(rows, id, snap);
      people.push({
        key: cardKey(id),
        kind: "card",
        characterId: id,
        name: info.get(id)?.name || person?.name || "Character",
        here: present.keys.has(cardKey(id)),
        avatar: info.get(id)?.avatar ?? null,
        rows: withAgentRows(rows, offRowsFor(snap.settings, "card")).map(({ bars: _stored, ...row }) => row),
        bars: bars && barsView(bars, snap.needs.get(id)),
        wardrobe: wardrobes.get(id) ?? emptyWardrobe(),
      });
    }
    for (const person of snap.resolved.people) {
      if (person.kind !== "npc") continue;
      const entry = remembered.get(person.key);
      people.push({
        key: person.key,
        kind: "npc",
        name: person.name,
        here: present.keys.has(person.key),
        avatar: avatarOf(person.avatarPath || entry?.avatarPath),
        rows: withAgentRows(person.rows, offRowsFor(snap.settings, "npc")),
        looks: entry?.looks ?? "",
      });
    }
    const inChat = new Set(people.map((person) => person.key));
    return {
      chatId: snap.chat.id,
      anchor: snap.anchor,
      inherited: snap.resolved.anchor !== null && snap.resolved.anchor !== snap.anchor,
      presence: present.source,
      settings: snap.settings,
      cardWardrobes: Boolean(host),
      people,
      remembered: memory.people.filter((entry) => !inChat.has(entry.key)).map(({ key, name, looks, outfit, lastSeen }) => ({ key, name, looks, outfit, lastSeen })),
    };
  }

  /** The bars have their own route: rows sent by a panel can't put older ones back. */
  function keepBars(rows, stored) {
    const rest = restOf(stored);
    return [...rows.filter((row) => row.id !== "rest"), ...(rest?.bars ? [rest] : [])];
  }

  /** The card character a panel change is for, checked against the chat. */
  async function cardOf(chatId, input) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new CharacterStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    const characterId = typeof input?.key === "string" && input.key.startsWith("char:") ? input.key.slice(5) : "";
    if (!chatCards(chat).includes(characterId)) throw new CharacterStateError("That character isn't in this chat.", { code: "not_in_chat", statusCode: 404 });
    return { validChatId, characterId };
  }

  /** Set or lock a card character's bar from the panel, on the current reply. */
  async function changeBars(chatId, input) {
    const { validChatId, characterId } = await cardOf(chatId, input);
    await persistence.withChatLock(validChatId, async () => {
      const snap = await snapshot(validChatId);
      const key = cardKey(characterId);
      const existing = snap.resolved.people.find((person) => person.key === key);
      const person = personBars(existing ?? normalizePerson({ key, name: typeof input?.name === "string" ? input.name : "", here: true, rows: [] }), snap);
      const bars = restOf(person.rows)?.bars;
      if (!bars || !barsNow(person.rows, characterId, snap)) throw new CharacterStateError("Sleep & food is turned off in this chat.", { code: "bars_off" });
      const next = setBars(bars, input, snap.clocks.now, snap.needs.get(characterId));
      const changed = personBars({ ...person, rows: person.rows.map((row) => (row.id === "rest" ? { ...row, bars: next } : row)) }, snap);
      const people = existing ? snap.resolved.people.map((entry) => (entry.key === key ? changed : entry)) : [...snap.resolved.people, changed];
      await saveDocument(validChatId, writeState(snap.stored.data, snap.anchor, people, snap.messages), snap.stored.revision);
    });
    return panel(validChatId);
  }

  /** Change how a card character sleeps and eats. It is shared by every chat with that card. */
  async function replaceNeeds(chatId, input) {
    const { validChatId, characterId } = await cardOf(chatId, input);
    const { revision } = await readNeeds(characterId);
    await saveKind(
      { id: needsDocumentId(characterId), kind: NEEDS_DOCUMENT_KIND, name: characterId, description: "Modern Character Tracker sleep and food settings for one character" },
      normalizeNeeds(input?.needs),
      revision,
    );
    return panel(validChatId);
  }

  /** Change one person's rows on the current reply, or take an NPC out of this chat. */
  async function replacePerson(chatId, input) {
    const validChatId = requireChatId(chatId);
    const key = input?.key;
    if (!isPersonKey(key)) throw new CharacterStateError("Character key is not valid.", { code: "invalid_key" });
    const remove = input?.remove === true;
    const rows = remove ? [] : normalizeRows(input?.rows);
    await persistence.withChatLock(validChatId, async () => {
      const snap = await snapshot(validChatId);
      const cards = chatCards(snap.chat);
      if (key.startsWith("char:") && !cards.includes(key.slice(5))) {
        throw new CharacterStateError("That character isn't in this chat.", { code: "not_in_chat", statusCode: 404 });
      }
      let people = snap.resolved.people;
      const existing = people.find((person) => person.key === key);
      if (remove) {
        if (key.startsWith("char:")) throw new CharacterStateError("Card characters can't be removed from their chat here.", { code: "not_removable" });
        people = people.filter((person) => person.key !== key);
      } else if (existing) {
        people = people.map((person) => (person.key === key ? personBars(normalizePerson({ ...person, rows: keepBars(rows, person.rows) }), snap) : person));
      } else if (key.startsWith("char:")) {
        people = [...people, personBars(normalizePerson({ key, name: typeof input?.name === "string" ? input.name : "", here: true, rows: keepBars(rows, []) }), snap)];
      } else throw new CharacterStateError("That character is no longer tracked here.", { code: "not_found", statusCode: 404 });
      await saveDocument(validChatId, writeState(snap.stored.data, snap.anchor, people, snap.messages), snap.stored.revision);
    });
    return panel(validChatId);
  }

  async function replaceSettings(chatId, input) {
    const validChatId = requireChatId(chatId);
    const settings = normalizeSettings({ off: input?.off, followCardOutfit: input?.followCardOutfit });
    await persistence.withChatLock(validChatId, async () => {
      const { stored } = await snapshot(validChatId);
      await saveDocument(validChatId, { ...stored.data, schemaVersion: STATE_SCHEMA_VERSION, settings, states: stored.data?.states ?? {} }, stored.revision);
    });
    return panel(validChatId);
  }

  /** Replace a card character's wardrobe. It is shared by every chat with that card. */
  async function replaceWardrobe(chatId, input) {
    const validChatId = requireChatId(chatId);
    const wardrobe = normalizeWardrobe(input?.wardrobe);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new CharacterStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    const characterId = input?.characterId;
    if (typeof characterId !== "string" || !chatCards(chat).includes(characterId)) {
      throw new CharacterStateError("That character isn't in this chat.", { code: "not_in_chat", statusCode: 404 });
    }
    const synced = await syncWardrobe(characterId);
    wardrobe.outfits = withChoices(synced.wardrobe, wardrobe.outfits);
    let next = wardrobe;
    if (synced.items) next = await writeCardOutfits(characterId, synced.wardrobe, wardrobe);
    await saveWardrobeDocument(characterId, next, synced.revision);
    await syncWardrobe(characterId);
    return panel(validChatId);
  }

  /**
   * Panel changes to saved outfits go to the card: new outfits are added to it, renames, the default and new pieces
   * update its items. Outfits on the card can't be deleted here; they stay until removed in the card's Wardrobe.
   */
  async function writeCardOutfits(characterId, stored, incoming) {
    const before = new Map(stored.outfits.map((outfit) => [outfit.id, outfit]));
    const failed = (error) => {
      runtime.logger?.warn?.(error, "Modern Character Tracker could not write the card wardrobe of %s", characterId);
      return new CharacterStateError("Marinara didn't let the tracker change this card's wardrobe. Check that the package may edit characters.", {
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
        writes.push(() => host.addItem(characterId, { ...cardItemFields(outfit), kind: "outfit", ...(outfit.isDefault ? { default: true } : {}) }));
        continue;
      }
      const changes = {};
      if (old.name !== outfit.name) changes.name = outfit.name;
      if (old.isDefault && !outfit.isDefault) unset.push(() => host.updateItem(characterId, old.cardItemId, { default: false }));
      if (!old.isDefault && outfit.isDefault) changes.default = true;
      if (hasRecipe(outfit) && JSON.stringify(old.slots) !== JSON.stringify(outfit.slots)) {
        const { description, summary } = cardItemFields(outfit);
        Object.assign(changes, { description, summary });
      }
      if (Object.keys(changes).length) writes.push(() => host.updateItem(characterId, old.cardItemId, changes));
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

  /** One picture of a card wardrobe item, for the panel. */
  async function picture(chatId, query) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    const characterId = query?.characterId;
    if (!chat || typeof characterId !== "string" || !chatCards(chat).includes(characterId)) {
      throw new CharacterStateError("That character isn't in this chat.", { code: "not_in_chat", statusCode: 404 });
    }
    const index = Number.parseInt(String(query?.index ?? "0"), 10);
    const found = host && typeof host.readPicture === "function" && typeof query?.itemId === "string" ? await host.readPicture(characterId, query.itemId, index) : null;
    if (!found || !/^image\/[a-z0-9.+-]+$/iu.test(found.mimeType)) throw new CharacterStateError("No picture.", { code: "no_picture", statusCode: 404 });
    return { dataUrl: `data:${found.mimeType};base64,${found.base64}` };
  }

  /** Put a saved outfit on a card character, on the current reply. */
  async function wear(chatId, input) {
    const validChatId = requireChatId(chatId);
    const key = input?.key;
    if (typeof key !== "string" || !key.startsWith("char:") || !isPersonKey(key)) {
      throw new CharacterStateError("Only card characters have a wardrobe.", { code: "invalid_key" });
    }
    await persistence.withChatLock(validChatId, async () => {
      const snap = await snapshot(validChatId);
      if (!chatCards(snap.chat).includes(key.slice(5))) throw new CharacterStateError("That character isn't in this chat.", { code: "not_in_chat", statusCode: 404 });
      const wardrobe = (await readWardrobes([key.slice(5)], validChatId)).get(key.slice(5));
      const outfit = findOutfit(wardrobe, typeof input?.outfitId === "string" ? input.outfitId : "");
      if (!outfit) throw new CharacterStateError("That saved outfit no longer exists.", { code: "outfit_not_found", statusCode: 404 });
      const existing = snap.resolved.people.find((person) => person.key === key);
      const slots = withAgentRows(existing?.rows ?? []).find((row) => row.id === "outfit").slots;
      const settled = settleOutfit(outfit, slots, { again: true });
      const person = normalizePerson({ ...(existing ?? { key, here: true }), worn: outfit.cardItemId, rows: wearInRows(existing?.rows ?? [], settled.outfit, wardrobe) });
      const people = existing ? snap.resolved.people.map((entry) => (entry.key === key ? person : entry)) : [...snap.resolved.people, person];
      let data = writeState(snap.stored.data, snap.anchor, people, snap.messages);
      const change = { outfitId: outfit.cardItemId };
      if (outfit.cardItemId && (await changeCard(validChatId, key.slice(5), change))) data = withCardPicks(data, { [key.slice(5)]: change });
      await saveDocument(validChatId, data, snap.stored.revision);
      if (settled.picked.length) await learnRecipes([{ characterId: key.slice(5), outfitId: outfit.id, picked: settled.picked }]);
    });
    return panel(validChatId);
  }

  /** Change a card character into one of their card's forms, or back to their usual self, on the current reply. */
  async function changeForm(chatId, input) {
    const validChatId = requireChatId(chatId);
    const key = input?.key;
    if (typeof key !== "string" || !key.startsWith("char:") || !isPersonKey(key)) {
      throw new CharacterStateError("Only card characters have forms.", { code: "invalid_key" });
    }
    const characterId = key.slice(5);
    const formId = input?.formId || null;
    await persistence.withChatLock(validChatId, async () => {
      const snap = await snapshot(validChatId);
      if (!chatCards(snap.chat).includes(characterId)) throw new CharacterStateError("That character isn't in this chat.", { code: "not_in_chat", statusCode: 404 });
      const closet = (await readWardrobes([characterId], validChatId)).get(characterId);
      if (formId !== null && !closet?.forms?.some((form) => form.id === formId)) {
        throw new CharacterStateError("That form is no longer on the card.", { code: "form_not_found", statusCode: 404 });
      }
      if (!(await changeCard(validChatId, characterId, { formId }))) {
        throw new CharacterStateError("Marinara didn't let the tracker change the form. Check that the package may change chats.", { code: "card_wardrobe_denied", statusCode: 403 });
      }
      const existing = snap.resolved.people.find((person) => person.key === key);
      const person = normalizePerson({ ...(existing ?? { key, here: true, rows: [] }), form: formId ?? "" });
      const people = existing ? snap.resolved.people.map((entry) => (entry.key === key ? person : entry)) : [...snap.resolved.people, person];
      const data = withCardPicks(writeState(snap.stored.data, snap.anchor, people, snap.messages), { [characterId]: { formId } });
      await saveDocument(validChatId, data, snap.stored.revision);
    });
    return panel(validChatId);
  }

  /**
   * After a swipe or an edit the newest reply may go with another card outfit or form than the one this tracker last
   * set. Put that reply's back, unless someone changed the card by hand since.
   */
  async function followSwipes(snap) {
    if (!host || typeof host.setActive !== "function" || !snap.settings.followCardOutfit) return;
    const outfits = normalizeCardPicks(snap.stored.data?.cardPicks);
    const forms = normalizeFormPicks(snap.stored.data?.formPicks);
    const changes = {};
    for (const person of snap.resolved.people) {
      if (person.kind !== "card") continue;
      const outfit = outfits[person.characterId];
      const form = forms[person.characterId];
      const outfitMoved = person.worn && outfit && person.worn !== outfit;
      const formMoved = person.form !== undefined && form !== undefined && person.form !== form;
      if (!outfitMoved && !formMoved) continue;
      const active = await host.active(person.characterId, { chatId: snap.chat.id }).catch(() => null);
      if (!active) continue;
      const change = {};
      if (outfitMoved && active.outfit?.id === outfit) change.outfitId = person.worn;
      if (formMoved && (active.form?.id ?? "") === form) change.formId = person.form || null;
      if (Object.keys(change).length && (await changeCard(snap.chat.id, person.characterId, change))) changes[person.characterId] = change;
    }
    await rememberCardPicks(snap.chat.id, changes);
  }

  /** Edit or forget a remembered NPC of this chat's story. */
  async function updateMemory(chatId, input) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new CharacterStateError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    const key = input?.key;
    if (typeof key !== "string" || !key.startsWith("npc:") || !isPersonKey(key)) {
      throw new CharacterStateError("Only NPCs are remembered.", { code: "invalid_key" });
    }
    await changeMemory(chat, (memory) => {
      if (input?.forget === true) return { ...memory, people: memory.people.filter((entry) => entry.key !== key) };
      const looks = typeof input?.looks === "string" ? input.looks.trim() : null;
      if (looks === null) return null;
      const people = memory.people.map((entry) => ({ ...entry }));
      let entry = people.find((person) => person.key === key);
      if (!entry) {
        entry = { key, name: typeof input?.name === "string" ? input.name : "Someone", looks: "", outfit: "", nativeIds: [], lastSeen: new Date().toISOString() };
        people.push(entry);
      }
      entry.looks = looks;
      return normalizeMemory({ people });
    });
    return panel(validChatId);
  }

  /** A choice the author typed into what someone wears is settled before the main model reads it, and stays settled. */
  async function settleTyped(snap) {
    const settle = (people) => people.map((person) => {
      const rows = settleRows(person.rows);
      return rows === person.rows ? person : { ...person, rows };
    });
    const changed = (people, next) => next.some((person, index) => person !== people[index]);
    const settled = settle(snap.resolved.people);
    if (!changed(snap.resolved.people, settled)) return snap;
    return persistence.withChatLock(snap.chat.id, async () => {
      const fresh = await snapshot(snap.chat.id);
      const people = settle(fresh.resolved.people);
      if (changed(fresh.resolved.people, people)) await saveDocument(snap.chat.id, writeState(fresh.stored.data, fresh.resolved.anchor ?? fresh.anchor, people, fresh.messages), fresh.stored.revision);
      return { ...fresh, resolved: { ...fresh.resolved, people } };
    }).catch((error) => {
      runtime.logger?.warn?.(error, "Modern Character Tracker could not save a choice of clothes");
      return { ...snap, resolved: { ...snap.resolved, people: settled } };
    });
  }

  async function promptFor(request) {
    const snap = await settleTyped(await snapshot(request.chatId));
    const people = snap.resolved.people;
    await followSwipes(snap).catch((error) => runtime.logger?.warn?.(error, "Modern Character Tracker could not put the card outfit back"));
    const [{ memory }, present] = await Promise.all([readMemory(snap.chat), presence(snap.chat, snap.messages, people)]);
    const texts = [newestOf(snap.messages, "user")?.content, newestOf(snap.messages, "assistant")?.content];
    const mentioned = mentionedPeople(memory, texts, present.keys);
    const rest = new Map();
    for (const person of people) {
      const bars = person.kind === "card" ? barsNow(person.rows, person.characterId, snap) : null;
      if (bars) rest.set(person.key, heard(bars, snap.needs.get(person.characterId)));
    }
    return promptBlock({
      people,
      rest,
      present: present.keys,
      memory,
      mentioned,
      targetIds: request.targetCharacterIds,
      cardCount: chatCards(snap.chat).length,
      settings: snap.settings,
      wrapFormat: request.wrapFormat,
    });
  }

  return { snapshot, panel, prepareAgent, applyAgent, replacePerson, changeBars, replaceNeeds, replaceSettings, replaceWardrobe, wear, changeForm, updateMemory, promptFor, picture, followSwipes };
}

function consumedResult(result, diagnostics) {
  // The package saves the people itself; the Engine gets an empty injection so it applies nothing.
  return { ...result, type: "context_injection", data: { text: "", diagnostics }, success: true, error: null };
}

function parseAgentText(result, parseJsonish) {
  const text = typeof result?.data?.text === "string" ? result.data.text.trim() : "";
  if (!text) return {};
  try {
    const parsed = parseJsonish(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new CharacterStateError("The tracker reply was not valid JSON.", { code: "invalid_agent_result", statusCode: 502 });
  }
}

function createAgentRuntime(repository, runtime) {
  return Object.freeze({
    async prepareContext({ agent, context }) {
      if (agent?.type !== PACKAGE_ID || context?.chatMode !== "roleplay") return null;
      return repository.prepareAgent(requireChatId(context.chatId), context);
    },

    async finalizeResult({ agent, context, result }) {
      if (agent?.type !== PACKAGE_ID || !result?.success) return result;
      if (context?.chatMode !== "roleplay") return consumedResult(result, { outcome: "wrong_mode" });
      const parsed = parseAgentText(result, runtime.json.parseJsonish);
      const applied = await repository.applyAgent(requireChatId(context.chatId), parsed, context);
      return consumedResult(result, { outcome: "saved", ...applied });
    },
  });
}

function createPromptContributor(repository) {
  return async (request) => {
    if (request?.mode !== "roleplay" || !isActiveFor(parseJsonObject(request.chatMeta))) return null;
    return repository.promptFor(request);
  };
}

function sendFailure(context, reply, label, error) {
  if (error instanceof CharacterStateError) {
    if (error.statusCode >= 500) context.api.runtime.logger?.error?.(error, "Modern Character Tracker %s failed", label);
    return reply.status(error.statusCode).send({ error: error.message, code: error.code });
  }
  context.api.runtime.logger?.error?.(error, "Modern Character Tracker %s failed", label);
  return reply.status(500).send({ error: "Modern Character Tracker request failed.", code: "internal_error" });
}

export async function activate(context) {
  assertActivationContext(context);
  const runtime = context.api.runtime;
  const repository = createRepository(runtime);
  const releases = [];
  const route = (label, handler) => async (request, reply) => {
    try {
      return reply.send(await handler(request?.params?.chatId, request?.body));
    } catch (error) {
      return sendFailure(context, reply, label, error);
    }
  };
  try {
    releases.push(context.api.registerService(`agent-runtime:${PACKAGE_ID}`, createAgentRuntime(repository, runtime)));
    releases.push(context.api.registerPromptContext(createPromptContributor(repository)));
    releases.push(
      await context.api.registerPrivilegedRoutes(
        async (routes) => {
          routes.get("/chats/:chatId/state", route("read", (chatId) => repository.panel(chatId)));
          routes.put("/chats/:chatId/person", route("row update", repository.replacePerson));
          routes.put("/chats/:chatId/settings", route("settings update", repository.replaceSettings));
          routes.put("/chats/:chatId/bars", route("bar change", repository.changeBars));
          routes.put("/chats/:chatId/needs", route("sleep and food settings", repository.replaceNeeds));
          routes.put("/chats/:chatId/wardrobe", route("wardrobe update", repository.replaceWardrobe));
          routes.post("/chats/:chatId/wear", route("outfit change", repository.wear));
          routes.post("/chats/:chatId/form", route("form change", repository.changeForm));
          routes.get("/chats/:chatId/wardrobe-picture", async (request, reply) => {
            try {
              return reply.send(await repository.picture(request?.params?.chatId, request?.query));
            } catch (error) {
              return sendFailure(context, reply, "wardrobe picture", error);
            }
          });
          routes.put("/chats/:chatId/memory", route("memory update", repository.updateMemory));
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
  if (!active) throw new Error("Modern Character Tracker did not activate.");
}

export { BASE_ANCHOR };
