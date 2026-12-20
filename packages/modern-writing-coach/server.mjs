import { randomUUID } from "node:crypto";
import {
  CoachError,
  DOCUMENT_KIND,
  LIMITS,
  PACKAGE_ID,
  SCHEMA_VERSION,
  addCheck,
  fitPrompt,
  trackerText,
  matchLore,
  categoryLabels,
  checkItems,
  emptyRecord,
  normalizeRecord,
  normalizeSettings,
  parseAnswer,
  recurring,
  removeCheck,
  sentMessages,
  wordCount,
} from "./core.mjs";

export { PACKAGE_ID, SCHEMA_VERSION };

const ANSWER_TOKENS = 2500;
const MODEL_TIMEOUT_MS = 180_000;

let active = false;

function assertActivationContext(context) {
  if (context?.package?.id !== PACKAGE_ID) {
    throw new Error(`Modern Writing Coach received the wrong package identity: ${String(context?.package?.id)}.`);
  }
  const api = context?.api;
  const runtime = api?.runtime;
  const persistence = runtime?.persistence;
  if (typeof api?.registerPrivilegedRoutes !== "function") {
    throw new Error("Modern Writing Coach needs the package route API.");
  }
  if (
    typeof persistence?.getChat !== "function" ||
    typeof persistence?.listMessages !== "function" ||
    typeof persistence?.withChatLock !== "function" ||
    typeof persistence?.documents?.getById !== "function" ||
    typeof persistence?.documents?.create !== "function" ||
    typeof persistence?.documents?.update !== "function" ||
    typeof runtime?.resources?.listPersonas !== "function" ||
    typeof runtime?.resources?.listCharacters !== "function" ||
    typeof runtime?.languageModels?.resolveForRequest !== "function" ||
    typeof runtime?.json?.parseJsonish !== "function"
  ) {
    throw new Error("Modern Writing Coach needs Marinara's package storage, chat, character and language model APIs.");
  }
}

const documentId = (chatId) => `${PACKAGE_ID}:chat:${chatId}`;

function requireId(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
    throw new CoachError(`${label} is not valid.`, { code: "invalid_id" });
  }
  return value;
}

function parseJsonField(value, fallback) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function nameOf(record) {
  const data = parseJsonField(record?.data, {});
  return typeof data?.name === "string" && data.name.trim() ? data.name.trim() : null;
}

/** A card's text for the coach: the fields that say who someone is and where the story stands. */
export function cardText(data, fields) {
  const record = parseJsonField(data, {});
  return fields
    .map(([key, label]) => [label, typeof record?.[key] === "string" ? record[key].trim() : ""])
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
}

const CHARACTER_FIELDS = [
  ["description", "Description"],
  ["personality", "Personality"],
  ["scenario", "Scenario"],
];
const PERSONA_FIELDS = [
  ["description", "Description"],
  ["appearance", "Appearance"],
];

// The Modern trackers' saved state, read as they resolve it: the rows of the newest reply that has some. Private
// thoughts are left out, because the author's character can't know them.
const TRACKERS = {
  characters: { packageId: "modern-character-tracker", kind: "modern-character-tracker-state" },
  persona: { packageId: "modern-persona-tracker", kind: "modern-persona-tracker-state" },
};

export function trackerState(document, messages, field) {
  const states = parseJsonField(document?.states, {});
  if (!states || typeof states !== "object") return null;
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant" || typeof message.id !== "string") continue;
    const swipe = Number.isInteger(message.activeSwipeIndex) && message.activeSwipeIndex >= 0 ? message.activeSwipeIndex : 0;
    const state = states[`${message.id}:${swipe}`];
    if (Array.isArray(state?.[field])) return state[field];
  }
  return Array.isArray(states.base?.[field]) ? states.base[field] : null;
}

export const rowPairs = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row === "object" && row.id !== "thoughts" && typeof row.value === "string" && row.value.trim())
    .map((row) => [typeof row.label === "string" && row.label.trim() ? row.label.trim() : "Note", row.value.trim()]);

/** The names of the cards and lorebook entries a check read, and its tracker text, kept with the check. */
export function usedSources(used, personaName) {
  const name = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
  const lore = (Array.isArray(used?.lore) ? used.lore : [])
    .map((entry) => ({ name: name(entry?.name, 120) || "Untitled entry", book: name(entry?.book, 120) }));
  const cards = (Array.isArray(used?.cards) ? used.cards : []).map((card) => name(card?.name, 120)).filter(Boolean);
  const trackers = trackerText(used?.trackers ?? null, personaName ?? "");
  return { lore, cards, trackers };
}

const contentOf = (message) =>
  typeof message?.content === "string" ? message.content.trim() : "";

/**
 * What the coach reads besides the draft. The partner's reply is every assistant message since the author's last
 * message (all the replies in a group chat); with none yet, the replies the author's last message answered, and that
 * message goes in `afterReply`. `earlier` is up to `count` story messages before the reply, both sides, oldest first.
 */
export function sceneOf(messages, names, count = 6) {
  const story = (Array.isArray(messages) ? messages : []).filter(
    (message) => (message?.role === "user" || message?.role === "assistant") && contentOf(message),
  );
  let lastUser = -1;
  for (let index = story.length - 1; index >= 0; index -= 1) {
    if (story[index].role === "user") {
      lastUser = index;
      break;
    }
  }
  let start = lastUser + 1;
  let end = story.length;
  if (start === end && lastUser > 0 && story[lastUser - 1].role === "assistant") {
    end = lastUser;
    start = lastUser;
    while (start > 0 && story[start - 1].role === "assistant") start -= 1;
  }
  const replies = story.slice(start, end);
  const speakers = new Set(replies.map((message) => message.characterId ?? ""));
  const partnerReply = replies
    .map((message) => {
      const name = speakers.size > 1 ? names.get(message.characterId) : null;
      return name ? `${name}: ${contentOf(message)}` : contentOf(message);
    })
    .join("\n\n");
  const wanted = Math.max(0, Math.trunc(Number(count) || 0));
  const earlier = (wanted > 0 ? story.slice(Math.max(0, start - wanted), start) : []).map((message) =>
    message.role === "user"
      ? { author: true, name: null, text: contentOf(message) }
      : { author: false, name: names.get(message.characterId) ?? null, text: contentOf(message) },
  );
  const afterReply = story.slice(end).map(contentOf);
  return { partnerReply, earlier, afterReply, speakerIds: [...speakers].filter(Boolean) };
}

function createRepository(runtime) {
  const { persistence, resources } = runtime;
  const { documents } = persistence;

  async function read(chatId) {
    const document = await documents.getById(PACKAGE_ID, documentId(chatId));
    if (!document) return { record: emptyRecord(), revision: null };
    if (document.kind !== DOCUMENT_KIND) {
      throw new CoachError("Stored coach notes have the wrong kind.", { code: "corrupt_coach_record", statusCode: 500 });
    }
    return { record: normalizeRecord(document.data), revision: document.revision };
  }

  async function save(chatId, record, revision) {
    const timestamp = new Date().toISOString();
    const write = {
      id: documentId(chatId),
      packageId: PACKAGE_ID,
      name: chatId,
      description: "Modern Writing Coach settings and checks for one chat",
      data: { ...record, schemaVersion: SCHEMA_VERSION },
      updatedAt: timestamp,
    };
    const saved =
      revision === null
        ? await documents.create({ ...write, kind: DOCUMENT_KIND, createdAt: timestamp })
        : await documents.update({ ...write, expectedRevision: revision });
    if (!saved) {
      throw new CoachError("The coach's notes changed at the same time. Try again.", { code: "coach_conflict", statusCode: 409 });
    }
  }

  /** Change the record under the chat lock, reading it fresh, so a check and a settings edit can't overwrite each other. */
  async function change(chatId, update) {
    return persistence.withChatLock(chatId, async () => {
      const { record, revision } = await read(chatId);
      await save(chatId, update(record), revision);
    });
  }

  async function loadChat(chatId) {
    const valid = requireId(chatId, "Chat id");
    const chat = await persistence.getChat(valid);
    if (!chat) throw new CoachError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    return { chatId: valid, chat };
  }

  async function people(chat) {
    const characterIds = parseJsonField(chat.characterIds, []);
    const ids = Array.isArray(characterIds) ? characterIds.filter((id) => typeof id === "string").slice(0, 40) : [];
    const [characters, personas] = await Promise.all([
      ids.length > 0 ? resources.listCharacters(ids).catch(() => []) : [],
      typeof chat.personaId === "string" && chat.personaId ? resources.listPersonas([chat.personaId]).catch(() => []) : [],
    ]);
    const names = new Map();
    for (const record of characters ?? []) {
      const name = nameOf(record);
      if (name && typeof record?.id === "string") names.set(record.id, name);
    }
    return { names, personaName: nameOf(personas?.[0]), characters: characters ?? [], persona: personas?.[0] ?? null, characterIds: ids };
  }

  /** Cards for the check: the persona's, then the characters who spoke last, then the rest of the chat's. */
  function cardsFor({ characters, persona, personaName }, scene) {
    const cards = [];
    const personaText = persona ? cardText(persona.data, PERSONA_FIELDS) : "";
    if (personaText) cards.push({ persona: true, name: personaName, text: personaText });
    const speakers = new Set(scene.speakerIds ?? []);
    const ordered = [...characters].sort((left, right) => Number(speakers.has(right?.id)) - Number(speakers.has(left?.id)));
    for (const record of ordered.slice(0, 12)) {
      const textValue = cardText(record?.data, CHARACTER_FIELDS);
      if (textValue) cards.push({ persona: false, name: nameOf(record), text: textValue });
    }
    return cards;
  }

  async function readTrackers(chatId, messages) {
    const read = async ({ packageId, kind }) => {
      const document = await persistence.documents.getById(packageId, `${packageId}:chat:${chatId}`).catch(() => null);
      return document?.kind === kind ? document.data : null;
    };
    const [scene, characters, persona] = await Promise.all([
      typeof persistence.getGameState === "function" ? persistence.getGameState(chatId).catch(() => null) : null,
      read(TRACKERS.characters),
      read(TRACKERS.persona),
    ]);
    const people = (trackerState(characters, messages, "people") ?? [])
      .filter((person) => person && typeof person === "object" && person.here !== false)
      .map((person) => ({ name: typeof person.name === "string" ? person.name : "", rows: rowPairs(person.rows) }));
    return { scene: scene ?? null, people, persona: rowPairs(trackerState(persona, messages, "rows")) };
  }

  async function readLore(chat, characterIds, subject, limit) {
    if (typeof resources.listLorebooks !== "function") return { entries: [], found: 0 };
    const metadata = parseJsonField(chat.metadata, {});
    const list = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
    const books = await resources.listLorebooks().catch(() => []);
    return matchLore(books, subject, {
      id: chat.id,
      characterIds,
      personaId: typeof chat.personaId === "string" ? chat.personaId : null,
      activeLorebookIds: list(metadata?.activeLorebookIds),
      excludedLorebookIds: list(metadata?.excludedLorebookIds),
      entryOverrides: parseJsonField(metadata?.entryStateOverrides ?? metadata?.lorebookEntryStateOverrides, {}),
    }, { limit });
  }

  async function panel(chatId) {
    const { chatId: valid, chat } = await loadChat(chatId);
    const [{ record }, messages, { personaName }] = await Promise.all([read(valid), persistence.listMessages(valid), people(chat)]);
    const sent = sentMessages(record.checks, messages);
    return {
      chatId: valid,
      persona: personaName,
      settings: record.settings,
      categories: categoryLabels(),
      checks: record.checks.map((check) => ({ ...check, sentMessageId: sent.get(check.id) ?? null })),
      recurring: recurring(record.checks),
      limits: { draftChars: LIMITS.draftChars, styleChars: LIMITS.styleChars, focus: LIMITS.focus, minWords: LIMITS.minWords, history: LIMITS.history, loreEntries: LIMITS.loreEntries },
    };
  }

  async function updateSettings(chatId, input) {
    const { chatId: valid } = await loadChat(chatId);
    await change(valid, (record) => ({ ...record, settings: normalizeSettings(input?.settings ?? input, record.settings) }));
    return panel(valid);
  }

  async function deleteCheck(chatId, checkId) {
    const { chatId: valid } = await loadChat(chatId);
    const id = requireId(checkId, "Check id");
    await change(valid, (record) => removeCheck(record, id));
    return panel(valid);
  }

  async function clearChecks(chatId) {
    const { chatId: valid } = await loadChat(chatId);
    await change(valid, (record) => ({ ...record, checks: [] }));
    return panel(valid);
  }

  async function resolveModel(chat, settings) {
    let config = null;
    if (typeof runtime.getAgentConfig === "function") config = await Promise.resolve(runtime.getAgentConfig()).catch(() => null);
    try {
      return await runtime.languageModels.resolveForRequest({
        connectionId: settings.connectionId ?? config?.connectionId ?? null,
        chatConnectionId: typeof chat.connectionId === "string" ? chat.connectionId : null,
      });
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Writing Coach could not resolve a connection");
      throw new CoachError(
        "The coach has no text connection to use. Choose one under the coach's settings, or give this chat a connection.",
        { code: "no_connection", statusCode: 400 },
      );
    }
  }

  /** Check a draft: one model call, the answer checked in code, the result saved as the chat's newest check. */
  async function check(chatId, input) {
    const { chatId: valid, chat } = await loadChat(chatId);
    const draft = typeof input?.draft === "string" ? input.draft.normalize("NFC").trim() : "";
    if (!draft) throw new CoachError("The message box is empty. Write your draft first.", { code: "empty_draft" });
    if (draft.length > LIMITS.draftChars) {
      throw new CoachError(`The draft is longer than ${LIMITS.draftChars.toLocaleString("en")} characters. Check it in parts.`, {
        code: "draft_too_long",
      });
    }
    const [{ record }, messages, cast] = await Promise.all([read(valid), persistence.listMessages(valid), people(chat)]);
    const { names, personaName } = cast;
    const settings = record.settings;
    const words = wordCount(draft);
    if (words < settings.minWords) {
      throw new CoachError(
        `The draft has ${words} ${words === 1 ? "word" : "words"}. The coach checks drafts of ${settings.minWords} words or more; change that under Settings.`,
        { code: "draft_too_short" },
      );
    }

    const scene = sceneOf(messages, names, settings.history);
    const characterNames = [...new Set(names.values())].filter((name) => name !== personaName);
    // The lorebook keys are matched against what the coach reads: the draft, the partner's reply, the earlier messages.
    const subject = [draft, scene.partnerReply, ...scene.earlier.map((entry) => entry.text), ...scene.afterReply].join("\n\n");
    const [trackers, lore] = await Promise.all([
      settings.trackers ? readTrackers(valid, messages) : null,
      settings.lorebook ? readLore(chat, cast.characterIds, subject, settings.loreEntries) : { entries: [], found: 0 },
    ]);
    const cards = settings.cards ? cardsFor(cast, scene) : [];
    const model = await resolveModel(chat, settings);
    // Fitted to the model's context, so the Engine never has to trim: the oldest earlier messages go first.
    const plan = fitPrompt(draft, { ...scene, personaName, characterNames, cards, trackers, lore: lore.entries }, settings, {
      maxContext: Number(model.maxContext) || null,
      answerTokens: ANSWER_TOKENS,
    });
    const { messages: prompt, earlierRead } = plan;
    const debugMode = typeof runtime.isDebugAgentsEnabled === "function" && runtime.isDebugAgentsEnabled() === true;
    const fitted = typeof model.fitContext === "function" ? model.fitContext(prompt, { maxTokens: ANSWER_TOKENS }) : { messages: prompt };
    runtime.logger?.debugOverride?.(debugMode, "[modern-writing-coach] Prompt for chat %s: %s", valid, JSON.stringify(fitted.messages));
    let answer;
    try {
      answer = await model.chatComplete(fitted.messages, {
        maxTokens: fitted.maxTokens ?? ANSWER_TOKENS,
        temperature: 0.2,
        reasoningEffort: "none",
        debugMode,
        responseFormat: { type: "json_object" },
        signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      });
    } catch (error) {
      runtime.logger?.warn?.(error, "Modern Writing Coach model call failed for chat %s", valid);
      const reason = error instanceof Error && error.message ? ` ${error.message}` : "";
      throw new CoachError(`The coach's model call failed.${reason}`, { code: "model_failed", statusCode: 502 });
    }
    runtime.logger?.debugOverride?.(debugMode, "[modern-writing-coach] Answer for chat %s: %s", valid, answer?.content ?? "");

    const items = parseAnswer(answer?.content ?? "", runtime.json.parseJsonish);
    const { notes, dropped } = checkItems(items, draft, { settings, names: [personaName ?? "", ...characterNames] });
    const entry = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      draft,
      words,
      mode: settings.mode,
      outcome: notes.length > 0 ? "notes" : "clean",
      // What the check read: earlier messages read, and how many the setting asked for and the chat had.
      context: {
        earlier: earlierRead,
        available: scene.earlier.length,
        asked: settings.history,
        cards: settings.cards ? { read: plan.cardsRead, available: cards.length } : null,
        trackers: settings.trackers ? plan.trackersRead : null,
        lore: settings.lorebook ? { read: plan.loreRead, available: lore.entries.length, found: lore.found } : null,
        // The sources by name, and the tracker text as the model saw it, so the author can see what the check used.
        used: usedSources(plan.used, personaName),
      },
      notes,
      dropped,
    };
    await change(valid, (fresh) => addCheck(fresh, entry));
    return { checkId: entry.id, ...(await panel(valid)) };
  }

  return { panel, updateSettings, deleteCheck, clearChecks, check };
}

function sendFailure(context, reply, label, error) {
  if (error instanceof CoachError) {
    if (error.statusCode >= 500) context.api.runtime.logger?.error?.(error, "Modern Writing Coach %s failed", label);
    return reply.status(error.statusCode).send({ error: error.message, code: error.code });
  }
  context.api.runtime.logger?.error?.(error, "Modern Writing Coach %s failed", label);
  return reply.status(500).send({ error: "Modern Writing Coach request failed.", code: "internal_error" });
}

export async function activate(context) {
  assertActivationContext(context);
  const repository = createRepository(context.api.runtime);
  const releases = [];
  const route = (label, run) => async (request, reply) => {
    try {
      return reply.send(await run(request));
    } catch (error) {
      return sendFailure(context, reply, label, error);
    }
  };
  try {
    releases.push(
      await context.api.registerPrivilegedRoutes(
        async (routes) => {
          routes.get("/chats/:chatId", route("read", (request) => repository.panel(request?.params?.chatId)));
          routes.patch(
            "/chats/:chatId/settings",
            route("settings update", (request) => repository.updateSettings(request?.params?.chatId, request?.body)),
          );
          routes.post("/chats/:chatId/check", route("check", (request) => repository.check(request?.params?.chatId, request?.body)));
          routes.delete(
            "/chats/:chatId/checks/:checkId",
            route("check removal", (request) => repository.deleteCheck(request?.params?.chatId, request?.params?.checkId)),
          );
          routes.delete("/chats/:chatId/checks", route("history removal", (request) => repository.clearChecks(request?.params?.chatId)));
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
  if (!active) throw new Error("Modern Writing Coach did not activate.");
}
