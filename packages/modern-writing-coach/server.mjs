import { randomUUID } from "node:crypto";
import {
  CoachError,
  DOCUMENT_KIND,
  LIMITS,
  PACKAGE_ID,
  SCHEMA_VERSION,
  addCheck,
  fitPrompt,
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
  return { partnerReply, earlier, afterReply };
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
    return { names, personaName: nameOf(personas?.[0]) };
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
      limits: { draftChars: LIMITS.draftChars, styleChars: LIMITS.styleChars, focus: LIMITS.focus, minWords: LIMITS.minWords, history: LIMITS.history },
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
    const [{ record }, messages, { names, personaName }] = await Promise.all([read(valid), persistence.listMessages(valid), people(chat)]);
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
    const model = await resolveModel(chat, settings);
    // As many earlier messages as the model's context holds, oldest dropped first, so the Engine never has to trim.
    const { messages: prompt, earlierRead } = fitPrompt(draft, { ...scene, personaName, characterNames }, settings, {
      maxContext: Number(model.maxContext) || null,
      answerTokens: ANSWER_TOKENS,
    });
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
      context: { earlier: earlierRead, available: scene.earlier.length, asked: settings.history },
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
