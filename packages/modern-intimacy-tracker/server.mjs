import {
  AGENT_MODES,
  AROUSAL_STAGES,
  CHAT_KIND,
  FATIGUE_STAGES,
  IntimacyError,
  PACKAGE_ID,
  SCHEMA_VERSION,
  SHARED_KIND,
  advanceState,
  anchorEdits,
  agentContext,
  agoLabel,
  minutesSince,
  applyAgentResult,
  applyChatAction,
  applyGlobalSettings,
  applySharedChanges,
  calendarClock,
  chatIntimate,
  chatSettings,
  clockFrom,
  currentAnchor,
  currentSource,
  durationLabel,
  emptyChatDocument,
  emptySharedDocument,
  isSeparate,
  npcKey,
  peopleRefs,
  personaRows,
  characterTrackerPeople,
  profileOf,
  promptBlock,
  replayEdits,
  hasSource,
  resolveChatState,
  resolveTurnBase,
  resolveShared,
  storyScope,
  writeChatState,
} from "./core.mjs";

export { PACKAGE_ID, SCHEMA_VERSION };

let active = false;
const WRITE_ATTEMPTS = 4;
const PERSONA_TRACKER_ID = "modern-persona-tracker";
const CHARACTER_TRACKER_ID = "modern-character-tracker";
const CALENDAR_ID = "modern-calendar";

function assertActivationContext(context) {
  if (context?.package?.id !== PACKAGE_ID) {
    throw new Error(`Modern Intimacy Tracker received the wrong package identity: ${String(context?.package?.id)}.`);
  }
  const api = context?.api;
  const persistence = api?.runtime?.persistence;
  const resources = api?.runtime?.resources;
  if (
    typeof api?.registerService !== "function" ||
    typeof api?.registerPromptContext !== "function" ||
    typeof api?.registerPrivilegedRoutes !== "function"
  ) {
    throw new Error("Modern Intimacy Tracker needs the package service, prompt-context and route APIs.");
  }
  if (
    typeof persistence?.getChat !== "function" ||
    typeof persistence?.listMessages !== "function" ||
    typeof persistence?.withChatLock !== "function" ||
    typeof persistence?.documents?.getById !== "function" ||
    typeof persistence?.documents?.create !== "function" ||
    typeof persistence?.documents?.update !== "function" ||
    typeof resources?.listPersonas !== "function" ||
    typeof resources?.listCharacters !== "function" ||
    typeof api?.runtime?.json?.parseJsonish !== "function"
  ) {
    throw new Error("Modern Intimacy Tracker needs Marinara's package storage, chat, character and persona APIs.");
  }
}

function requireChatId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
    throw new IntimacyError("Chat id is not valid.", { code: "invalid_chat_id" });
  }
  return value;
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

function isActiveFor(chatMeta) {
  return (
    chatMeta?.enableAgents === true &&
    Array.isArray(chatMeta.activeAgentIds) &&
    chatMeta.activeAgentIds.includes(PACKAGE_ID)
  );
}

/** A character card is stored as JSON, flat or in the V2 `data` wrapper. */
function cardFields(raw) {
  const card = parseJsonObject(raw);
  return card.data && typeof card.data === "object" && !Array.isArray(card.data) && !card.name ? card.data : card;
}

/** A picture as Marinara shows it: a same-origin path, plus the crop set in the editor. */
function avatarOf(path, crop) {
  const url = typeof path === "string" ? path.trim() : "";
  if (!url.startsWith("/") || url.startsWith("//")) return null;
  let value = crop;
  if (typeof value === "string") value = parseJsonObject(value);
  const numbers = (keys) => keys.every((key) => typeof value?.[key] === "number" && Number.isFinite(value[key]));
  let safeCrop = null;
  if (numbers(["srcX", "srcY", "srcWidth", "srcHeight"])) {
    safeCrop = { srcX: value.srcX, srcY: value.srcY, srcWidth: value.srcWidth, srcHeight: value.srcHeight };
  } else if (numbers(["zoom", "offsetX", "offsetY"])) {
    safeCrop = { zoom: value.zoom, offsetX: value.offsetX, offsetY: value.offsetY, fullImage: value.fullImage === true };
  }
  return { url, crop: safeCrop };
}

const chatDocumentId = (chatId) => `${PACKAGE_ID}:chat:${chatId}`;
const GLOBAL_DOCUMENT_ID = `${PACKAGE_ID}:shared`;
const scopeDocumentId = (scope) => `${PACKAGE_ID}:shared:${scope}`;

function createRepository(runtime) {
  const { persistence, resources } = runtime;
  const { documents } = persistence;

  async function readDocument(id, kind, empty) {
    const document = await documents.getById(PACKAGE_ID, id);
    if (!document) return { data: empty(), revision: null };
    if (document.kind !== kind) {
      throw new IntimacyError("Stored intimacy tracker data has the wrong kind.", { code: "corrupt_state", statusCode: 500 });
    }
    return { data: document.data ?? empty(), revision: document.revision };
  }

  /** Save a document; false when another write got there first, so the caller reads again and retries. */
  async function saveDocument(id, kind, data, revision, description) {
    const timestamp = new Date().toISOString();
    const write = {
      id,
      packageId: PACKAGE_ID,
      name: id,
      description,
      data: { ...data, schemaVersion: SCHEMA_VERSION },
      updatedAt: timestamp,
    };
    try {
      const saved =
        revision === null
          ? await documents.create({ ...write, kind, createdAt: timestamp })
          : await documents.update({ ...write, expectedRevision: revision });
      return Boolean(saved);
    } catch (error) {
      if (revision === null) return false;
      throw error;
    }
  }

  /** Read another Modern package's document. Missing, or any error, means "not installed": the tracker goes on without it. */
  async function readForeign(packageId, id) {
    try {
      const document = await documents.getById(packageId, id);
      return document?.data ?? null;
    } catch {
      return null;
    }
  }

  async function loadChat(chatId) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new IntimacyError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    return chat;
  }

  async function sharedFor(chat, messages, { exclude = null } = {}) {
    const scope = storyScope(chat);
    const global = await readDocument(GLOBAL_DOCUMENT_ID, SHARED_KIND, emptySharedDocument);
    const separate = isSeparate(global.data, scope);
    const scoped = separate ? await readDocument(scopeDocumentId(scope), SHARED_KIND, emptySharedDocument) : null;
    return {
      scope,
      separate,
      global,
      resolved: resolveShared(global.data, scoped?.data ?? null, chat.id, messages, { exclude }),
    };
  }

  async function snapshot(chatId) {
    const chat = await loadChat(chatId);
    const [messages, stored] = await Promise.all([
      persistence.listMessages(chat.id),
      readDocument(chatDocumentId(chat.id), CHAT_KIND, emptyChatDocument),
    ]);
    const { anchor: stateAnchor, state } = resolveChatState(stored.data, messages);
    const shared = await sharedFor(chat, messages);
    return { chat, messages, stored, state, stateAnchor, anchor: currentAnchor(messages), shared, settings: chatSettings(stored.data) };
  }

  /** The story time now: Modern Calendar's clock first, then World State's date and time. */
  async function storyClock(chat, messages) {
    const scope = typeof chat.groupId === "string" && chat.groupId ? `group:${chat.groupId}` : `chat:${chat.id}`;
    const calendar = await readForeign(CALENDAR_ID, `${CALENDAR_ID}:${scope}`);
    const fromCalendar = calendarClock(calendar, chat.id, messages);
    if (fromCalendar) return clockFrom(fromCalendar);
    if (typeof persistence.getGameState !== "function") return null;
    const world = await persistence.getGameState(chat.id).catch(() => null);
    if (!world) return null;
    return clockFrom({ date: world.date ?? "", time: world.time ?? "" });
  }

  async function personaTrackerRows(chatId, messages) {
    const data = await readForeign(PERSONA_TRACKER_ID, `${PERSONA_TRACKER_ID}:chat:${chatId}`);
    return data ? personaRows(data, messages) : {};
  }

  /**
   * Modern Character Tracker's people, when it is installed and has saved any for this chat. `scene` is who was in the
   * scene before the newest reply: both trackers run after a reply, so it doesn't change between prepare and finalize
   * and the agent's refs stay put. `latest` is the newest saved state, including the newest reply when it's there, and
   * gives the outfits, so the intimacy tracker doesn't lag a reply behind.
   */
  async function characterTrackerOutfits(chatId, messages) {
    const data = await readForeign(CHARACTER_TRACKER_ID, `${CHARACTER_TRACKER_ID}:chat:${chatId}`);
    if (!data) return { scene: new Map(), latest: new Map() };
    return { scene: characterTrackerPeople(data, messages, { beforeNewestReply: true }), latest: characterTrackerPeople(data, messages) };
  }

  /** The built-in Character Tracker's outfits for the chat right now, by person key. Empty when it has none. */
  async function builtInOutfits(chatId, characterIds) {
    if (typeof persistence.getGameState !== "function") return new Map();
    const world = await persistence.getGameState(chatId).catch(() => null);
    const out = new Map();
    for (const entry of Array.isArray(world?.presentCharacters) ? world.presentCharacters : []) {
      if (typeof entry?.outfit !== "string" || !entry.outfit.trim()) continue;
      const key = characterIds.includes(entry.characterId) ? `char:${entry.characterId}` : typeof entry.name === "string" && entry.name.trim() ? npcKey(entry.name) : null;
      if (key) out.set(key, entry.outfit.trim());
    }
    return out;
  }

  async function personaInfo(personaId) {
    if (typeof personaId !== "string" || !personaId) return null;
    const [record] = await resources.listPersonas([personaId]).catch(() => []);
    const data = record?.data ?? {};
    const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Your persona";
    return { name, avatar: avatarOf(data.avatarPath, data.avatarCrop) };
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
      info.set(id, { name, avatar: avatarOf(summary?.avatarUrl ?? record?.avatarPath, summary?.avatarCrop ?? extensions.avatarCrop) });
    }
    return info;
  }

  /**
   * The people of a turn, in a fixed order (persona, the chat's characters, then NPCs in the scene), with the outfits
   * the other trackers keep. The order gives the agent's refs, so prepare and finalize must build it the same way.
   */
  async function turnRoster(chat, messages, agentContextInput) {
    const roster = [];
    const persona = agentContextInput?.persona?.name ? { name: agentContextInput.persona.name } : await personaInfo(chat.personaId);
    const rows = await personaTrackerRows(chat.id, messages);
    if (typeof chat.personaId === "string" && chat.personaId) {
      roster.push({
        key: `persona:${chat.personaId}`,
        name: persona?.name ?? "Your persona",
        role: "persona",
        present: true,
        ...(rows.outfit ? { outfit: rows.outfit, outfitSource: "Persona Tracker" } : {}),
      });
    }
    const gameState = agentContextInput?.gameState ?? null;
    const present = Array.isArray(gameState?.presentCharacters) ? gameState.presentCharacters : [];
    const characterIds = Array.isArray(chat.characterIds) ? chat.characterIds.filter((id) => typeof id === "string") : [];
    const contextNames = new Map((agentContextInput?.characters ?? []).map((character) => [character?.id, character?.name]));
    const info = await characterInfo(characterIds.filter((id) => !contextNames.has(id)));
    // Modern Character Tracker keeps clothes piece by piece and comes first; the built-in tracker's outfit is the fallback.
    const { scene: tracked, latest } = await characterTrackerOutfits(chat.id, messages);
    const outfitFor = (key, entry) => {
      const modern = latest.get(key)?.outfit || tracked.get(key)?.outfit;
      if (modern) return { outfit: modern, outfitSource: "Modern Character Tracker" };
      return typeof entry?.outfit === "string" && entry.outfit.trim() ? { outfit: entry.outfit, outfitSource: "Character Tracker" } : {};
    };
    for (const id of characterIds) {
      const entry = present.find((character) => character?.characterId === id);
      const modern = tracked.get(`char:${id}`);
      roster.push({
        key: `char:${id}`,
        name: contextNames.get(id) || info.get(id)?.name || entry?.name || "Character",
        role: "character",
        present: present.length === 0 ? modern?.here ?? true : Boolean(entry),
        ...outfitFor(`char:${id}`, entry),
      });
    }
    for (const entry of present) {
      if (!entry || characterIds.includes(entry.characterId) || typeof entry.name !== "string" || !entry.name.trim()) continue;
      const key = npcKey(entry.name);
      if (roster.some((person) => person.key === key)) continue;
      roster.push({ key, name: entry.name.trim(), role: "npc", present: true, ...outfitFor(key, entry) });
    }
    // NPCs only Modern Character Tracker has in the scene, such as one it added before the built-in tracker saw them.
    for (const [key, person] of tracked) {
      if (!key.startsWith("npc:") || !person.here || roster.some((entry) => entry.key === key)) continue;
      roster.push({ key, name: person.name || "Someone", role: "npc", present: true, ...outfitFor(key, null) });
    }
    return { roster, personaCondition: [rows.condition, rows.rest].filter(Boolean).join("; ") };
  }

  /**
   * An agent turn on the newest reply. It starts from the state before that reply, and from the shared records
   * without what that reply wrote, so a rerun replaces the reply's changes instead of adding them again.
   */
  async function prepareTurn(chatId, agentContextInput) {
    const snap = await snapshot(chatId);
    const source = currentSource(snap.chat.id, snap.messages);
    const [{ roster, personaCondition }, clock, shared] = await Promise.all([
      turnRoster(snap.chat, snap.messages, agentContextInput),
      storyClock(snap.chat, snap.messages),
      sharedFor(snap.chat, snap.messages, { exclude: source }),
    ]);
    const base = resolveTurnBase(snap.stored.data, snap.messages).state;
    const { state } = advanceState(base, { roster, clock, profiles: shared.resolved.profiles });
    return { ...snap, shared, source, roster, personaCondition, advanced: state };
  }

  async function agentInput(chatId, agentContextInput) {
    const turn = await prepareTurn(chatId, agentContextInput);
    return agentContext(turn.advanced, {
      roster: turn.roster,
      profiles: turn.shared.resolved.profiles,
      fields: turn.shared.resolved.fields,
      supplies: turn.shared.resolved.supplies,
      agentMode: turn.settings.agentMode,
      extra: { personaCondition: turn.personaCondition },
    });
  }

  /** Change the shared document of a chat's story (supplies, last intimate), reading again if another chat saved first. */
  async function writeShared(chat, messages, changes, options) {
    const empty = !(changes.supplies?.add?.length || changes.supplies?.update?.length || changes.supplies?.remove?.length ||
      changes.supplies?.lock?.length || changes.intimate?.set?.length || changes.intimate?.remove?.length);
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const scope = storyScope(chat);
      const global = await readDocument(GLOBAL_DOCUMENT_ID, SHARED_KIND, emptySharedDocument);
      const separate = isSeparate(global.data, scope);
      const target = separate ? await readDocument(scopeDocumentId(scope), SHARED_KIND, emptySharedDocument) : global;
      // With no changes, write only to take back what an earlier run of this reply wrote.
      if (empty && !hasSource(target.data, options?.source)) return;
      const data = applySharedChanges(target.data, chat.id, messages, changes, { ...options, scope });
      const id = separate ? scopeDocumentId(scope) : GLOBAL_DOCUMENT_ID;
      if (await saveDocument(id, SHARED_KIND, data, target.revision, separate ? "Modern Intimacy Tracker records for one story" : "Modern Intimacy Tracker shared records")) return;
    }
    throw new IntimacyError("The shared records changed at the same time. Try again.", { code: "shared_conflict", statusCode: 409 });
  }

  async function writeGlobal(change) {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const global = await readDocument(GLOBAL_DOCUMENT_ID, SHARED_KIND, emptySharedDocument);
      const data = applyGlobalSettings(global.data, change);
      if (await saveDocument(GLOBAL_DOCUMENT_ID, SHARED_KIND, data, global.revision, "Modern Intimacy Tracker shared records")) return;
    }
    throw new IntimacyError("The settings changed at the same time. Try again.", { code: "shared_conflict", statusCode: 409 });
  }

  async function saveChat(chat, stored, data) {
    if (!(await saveDocument(chatDocumentId(chat.id), CHAT_KIND, data, stored.revision, "Modern Intimacy Tracker state for one chat"))) {
      throw new IntimacyError("The tracker changed at the same time. Try again.", { code: "state_conflict", statusCode: 409 });
    }
  }

  async function applyAgent(chatId, result, agentContextInput) {
    const validChatId = requireChatId(chatId);
    return persistence.withChatLock(validChatId, async () => {
      const turn = await prepareTurn(validChatId, agentContextInput);
      const { resolve } = peopleRefs(turn.roster);
      const applied = applyAgentResult(turn.advanced, result, {
        profiles: turn.shared.resolved.profiles,
        fields: turn.shared.resolved.fields,
        agentMode: turn.settings.agentMode,
        resolve,
        supplyIds: turn.shared.resolved.supplies.map((supply) => supply.id),
      });
      // A correction made on the panel for this message holds when the tracker runs on it again.
      const state = replayEdits(applied.state, anchorEdits(turn.stored.data, turn.anchor), {
        profiles: turn.shared.resolved.profiles,
        fields: turn.shared.resolved.fields,
      });
      // Saving every turn, changes or not, pins this swipe to the state it was written with and lets time pass.
      await saveChat(turn.chat, turn.stored, writeChatState(turn.stored.data, turn.anchor, state, turn.messages));
      await writeShared(turn.chat, turn.messages, applied.shared, { source: turn.source });
      return { anchor: turn.anchor, ...applied.summary };
    });
  }

  async function panel(chatId) {
    const snap = await snapshot(chatId);
    const { chat, state, shared, settings } = snap;
    const characterIds = Array.isArray(chat.characterIds) ? chat.characterIds.filter((id) => typeof id === "string") : [];
    const [persona, characters, rows, clock, modern, builtIn] = await Promise.all([
      personaInfo(chat.personaId),
      characterInfo(characterIds),
      personaTrackerRows(chat.id, snap.messages),
      storyClock(chat, snap.messages),
      characterTrackerOutfits(chat.id, snap.messages),
      builtInOutfits(chat.id, characterIds),
    ]);
    const roster = [];
    if (persona) roster.push({ key: `persona:${chat.personaId}`, name: persona.name, avatar: persona.avatar, role: "persona" });
    for (const id of characterIds) {
      const info = characters.get(id);
      roster.push({ key: `char:${id}`, name: info?.name ?? "Character", avatar: info?.avatar ?? null, role: "character" });
    }
    for (const [key, person] of Object.entries(state.people)) {
      if (!roster.some((entry) => entry.key === key)) roster.push({ key, name: person.name || "Someone", avatar: null, role: "npc" });
    }
    // NPCs Modern Character Tracker has in the scene now, before the intimacy tracker's next turn picks them up.
    for (const [key, person] of modern.latest) {
      if (key.startsWith("npc:") && person.here && !roster.some((entry) => entry.key === key)) roster.push({ key, name: person.name || "Someone", avatar: null, role: "npc" });
    }
    const names = Object.fromEntries(roster.map((entry) => [entry.key, entry.name]));
    const people = roster.map((entry) => {
      const profile = profileOf(shared.resolved.profiles, entry.key);
      const person = state.people[entry.key];
      const bar = person?.bar ?? profile.baseline;
      // The outfit as the other trackers have it now: Modern Character Tracker first, then the built-in tracker, then
      // the outfit the intimacy tracker last saw.
      const modernOutfit = entry.role === "persona" ? "" : modern.latest.get(entry.key)?.outfit;
      const builtInOutfit = entry.role === "persona" ? "" : builtIn.get(entry.key);
      const outfit = entry.role === "persona"
        ? rows.outfit ? { text: rows.outfit, source: "Persona Tracker" } : null
        : modernOutfit
          ? { text: modernOutfit, source: "Modern Character Tracker" }
          : builtInOutfit
            ? { text: builtInOutfit, source: "Character Tracker" }
            : person?.outfitSeen
              ? { text: person.outfitSeen, source: person.outfitSource || "Character Tracker" }
              : null;
      return {
        key: entry.key,
        name: entry.name,
        avatar: entry.avatar,
        role: entry.role,
        present: person?.present ?? true,
        profile,
        customProfile: Boolean(shared.global.data?.profiles?.[entry.key]),
        bar,
        stage: AROUSAL_STAGES[person?.stage ?? 0],
        fatigue: person?.fatigue ?? 0,
        fatigueStage: FATIGUE_STAGES[person?.fatigueStage ?? 0],
        refractoryLeft: person?.refractoryLeft ?? 0,
        refractoryLabel: durationLabel(person?.refractoryLeft ?? 0),
        unfinished: person?.unfinished ?? false,
        sceneReleases: person?.sceneReleases ?? 0,
        strain: person?.strain ?? 0,
        lastChange: snap.stateAnchor === snap.anchor ? person?.lastChange ?? null : null,
        overlay: person?.overlay ?? [],
        dropped: person?.dropped ?? [],
        outfit,
        locks: person?.locks ?? { bar: false, overlay: false, custom: false },
        custom: person?.custom ?? {},
      };
    });
    const now = clock ?? state.clock;
    return {
      chatId: chat.id,
      anchor: snap.anchor,
      inherited: snap.stateAnchor !== null && snap.stateAnchor !== snap.anchor,
      mode: state.mode,
      modeRequest: state.modeRequest,
      askDeclined: state.askDeclined,
      notes: state.notes,
      position: state.position,
      positionLocked: state.positionLocked,
      participants: state.participants,
      sceneCustom: state.custom,
      clock: now,
      settings: { ...settings, separate: shared.separate, scope: shared.scope, agentModes: AGENT_MODES },
      people,
      fields: shared.resolved.fields,
      supplies: shared.resolved.supplies,
      intimate: chatIntimate(shared.resolved.intimate, people.map((person) => person.key)).map((entry) => ({
        ...entry,
        names: entry.people.map((key) => names[key] ?? state.people[key]?.name ?? entry.names[key] ?? shared.resolved.profiles[key]?.name ?? "Someone from another chat"),
        ago: entry.scope === shared.scope && minutesSince(entry.clock, now) !== null ? agoLabel(minutesSince(entry.clock, now)) : "",
      })),
    };
  }

  const CHAT_ACTIONS = new Set(["setMode", "answerAsk", "setPerson", "setPosition", "setSceneCustom", "clearNotes"]);
  const GLOBAL_ACTIONS = new Set(["profile", "resetProfile", "fields", "separate"]);

  async function userAction(chatId, action) {
    const validChatId = requireChatId(chatId);
    const type = action?.type;
    if (CHAT_ACTIONS.has(type)) {
      await persistence.withChatLock(validChatId, async () => {
        const snap = await snapshot(validChatId);
        const { state, intimate } = applyChatAction(snap.state, action, {
          profiles: snap.shared.resolved.profiles,
          fields: snap.shared.resolved.fields,
        });
        await saveChat(snap.chat, snap.stored, writeChatState(snap.stored.data, snap.anchor, state, snap.messages, undefined, { edit: action }));
        await writeShared(snap.chat, snap.messages, { intimate: { set: intimate } }, { source: null });
      });
    } else if (type === "settings") {
      await persistence.withChatLock(validChatId, async () => {
        const snap = await snapshot(validChatId);
        const settings = { ...snap.settings };
        if (action.agentMode !== undefined) {
          if (!AGENT_MODES.includes(action.agentMode)) throw new IntimacyError("Choose Ask, Auto or Manual.");
          settings.agentMode = action.agentMode;
        }
        if (typeof action.promptIntimateWhenOff === "boolean") settings.promptIntimateWhenOff = action.promptIntimateWhenOff;
        await saveChat(snap.chat, snap.stored, { ...snap.stored.data, schemaVersion: SCHEMA_VERSION, settings });
      });
    } else if (GLOBAL_ACTIONS.has(type)) {
      const chat = await loadChat(validChatId);
      await writeGlobal(type === "separate" ? { ...action, scope: storyScope(chat) } : action);
    } else if (type === "supplies" || type === "intimate") {
      const chat = await loadChat(validChatId);
      const messages = await persistence.listMessages(chat.id);
      const changes = type === "supplies"
        ? { supplies: { add: action.add ?? [], update: action.update ?? [], remove: action.remove ?? [], lock: action.lock ?? [] } }
        : { intimate: { set: action.set ?? [], remove: action.remove ?? [] } };
      // A typed "3 days ago" is counted back from the story time now.
      const clock = type === "intimate" ? await storyClock(chat, messages) : null;
      await writeShared(chat, messages, changes, { source: null, clock });
    } else {
      throw new IntimacyError("Unknown change.", { code: "unknown_action" });
    }
    return panel(validChatId);
  }

  async function promptFor(request) {
    const snap = await snapshot(request.chatId);
    return promptBlock(snap.state, {
      profiles: snap.shared.resolved.profiles,
      fields: snap.shared.resolved.fields,
      supplies: snap.shared.resolved.supplies,
      intimate: snap.shared.resolved.intimate,
      scope: snap.shared.scope,
      includeIntimate: snap.settings.promptIntimateWhenOff || snap.state.mode,
      wrapFormat: request.wrapFormat,
    });
  }

  return { agentInput, applyAgent, panel, userAction, promptFor };
}

function consumedResult(result, diagnostics) {
  // The state is saved by the package; the Engine gets an empty injection so it applies nothing itself.
  return { ...result, type: "context_injection", data: { text: "", diagnostics }, success: true, error: null };
}

function parseAgentText(result, parseJsonish) {
  const text = typeof result?.data?.text === "string" ? result.data.text.trim() : "";
  if (!text) return {};
  try {
    const parsed = parseJsonish(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new IntimacyError("The tracker reply was not valid JSON.", { code: "invalid_agent_result", statusCode: 502 });
  }
}

function createAgentRuntime(repository, runtime) {
  return Object.freeze({
    async prepareContext({ agent, context }) {
      if (agent?.type !== PACKAGE_ID || context?.chatMode !== "roleplay") return null;
      return repository.agentInput(context.chatId, context);
    },

    async finalizeResult({ agent, context, result }) {
      if (agent?.type !== PACKAGE_ID || !result?.success) return result;
      if (context?.chatMode !== "roleplay") return consumedResult(result, { outcome: "wrong_mode" });
      const parsed = parseAgentText(result, runtime.json.parseJsonish);
      const summary = await repository.applyAgent(requireChatId(context.chatId), parsed, context);
      return consumedResult(result, { outcome: "saved", ...summary });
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
  if (error instanceof IntimacyError) {
    if (error.statusCode >= 500) context.api.runtime.logger?.error?.(error, "Modern Intimacy Tracker %s failed", label);
    return reply.status(error.statusCode).send({ error: error.message, code: error.code });
  }
  context.api.runtime.logger?.error?.(error, "Modern Intimacy Tracker %s failed", label);
  return reply.status(500).send({ error: "Modern Intimacy Tracker request failed.", code: "internal_error" });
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
          routes.get("/chats/:chatId/state", async (request, reply) => {
            try {
              return reply.send(await repository.panel(request?.params?.chatId));
            } catch (error) {
              return sendFailure(context, reply, "state read", error);
            }
          });
          routes.post("/chats/:chatId/actions", async (request, reply) => {
            try {
              return reply.send(await repository.userAction(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "change", error);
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
  if (!active) throw new Error("Modern Intimacy Tracker did not activate.");
}
