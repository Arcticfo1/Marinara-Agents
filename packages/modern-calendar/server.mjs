import {
  CalendarError,
  DOCUMENT_KIND,
  PACKAGE_ID,
  SCHEMA_VERSION,
  agentContext,
  applyAgentChanges,
  openingScene,
  withoutCurrentReply,
  applyUserAction,
  clockIsEmpty,
  emptyDocument,
  promptBlock,
  resolveCalendar,
  routinesFromSchedule,
  yearlyInfo,
} from "./core.mjs";

export { PACKAGE_ID, SCHEMA_VERSION };

let active = false;
const WRITE_ATTEMPTS = 4;

function assertActivationContext(context) {
  if (context?.package?.id !== PACKAGE_ID) {
    throw new Error(`Modern Calendar received the wrong package identity: ${String(context?.package?.id)}.`);
  }
  const api = context?.api;
  const persistence = api?.runtime?.persistence;
  const resources = api?.runtime?.resources;
  if (
    typeof api?.registerService !== "function" ||
    typeof api?.registerPromptContext !== "function" ||
    typeof api?.registerPrivilegedRoutes !== "function"
  ) {
    throw new Error("Modern Calendar needs the package service, prompt-context and route APIs.");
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
    throw new Error("Modern Calendar needs Marinara's package storage, chat, character and persona APIs.");
  }
}

function requireChatId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
    throw new CalendarError("Chat id is not valid.", { code: "invalid_chat_id" });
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

const WORLD_STATE_ID = "world-state";

/** True when World State still runs in the chat. The calendar keeps the same fields, so the panel offers to drop it. */
export function worldStateActive(chatMeta) {
  const meta = chatMeta && typeof chatMeta === "object" ? chatMeta : {};
  return meta.enableAgents === true && Array.isArray(meta.activeAgentIds) && meta.activeAgentIds.includes(WORLD_STATE_ID);
}

/** Related chats and branches share Marinara's group id, so they share one calendar. A lone chat has its own. */
export function calendarScope(chat) {
  const groupId = typeof chat?.groupId === "string" && chat.groupId ? chat.groupId : null;
  return groupId ? { key: `group:${groupId}`, scope: "group" } : { key: `chat:${chat.id}`, scope: "chat" };
}

const documentId = (scopeKey) => `${PACKAGE_ID}:${scopeKey}`;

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

function createRepository(runtime) {
  const { persistence, resources } = runtime;
  const { documents } = persistence;

  async function readDocument(scopeKey) {
    const document = await documents.getById(PACKAGE_ID, documentId(scopeKey));
    if (!document) return { data: emptyDocument(), revision: null };
    if (document.kind !== DOCUMENT_KIND) {
      throw new CalendarError("Stored calendar has the wrong kind.", { code: "corrupt_calendar", statusCode: 500 });
    }
    return { data: document.data ?? emptyDocument(), revision: document.revision };
  }

  async function saveDocument(scopeKey, data, revision) {
    const timestamp = new Date().toISOString();
    const write = {
      id: documentId(scopeKey),
      packageId: PACKAGE_ID,
      name: scopeKey,
      description: "Modern Calendar for one chat group",
      data: { ...data, schemaVersion: SCHEMA_VERSION },
      updatedAt: timestamp,
    };
    try {
      const saved =
        revision === null
          ? await documents.create({ ...write, kind: DOCUMENT_KIND, createdAt: timestamp })
          : await documents.update({ ...write, expectedRevision: revision });
      return Boolean(saved);
    } catch (error) {
      // Another chat of the group may have created the document first; the caller reads again and retries.
      if (revision === null) return false;
      throw error;
    }
  }

  async function loadChat(chatId) {
    const validChatId = requireChatId(chatId);
    const chat = await persistence.getChat(validChatId);
    if (!chat) throw new CalendarError("Chat not found.", { code: "chat_not_found", statusCode: 404 });
    return chat;
  }

  async function worldStateOf(chatId) {
    if (typeof persistence.getGameState !== "function") return null;
    const state = await persistence.getGameState(chatId).catch(() => null);
    if (!state) return null;
    const pick = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : undefined);
    return {
      date: pick(state.date),
      time: pick(state.time),
      location: pick(state.location),
      weather: pick(state.weather),
      temperature: pick(state.temperature),
      presentCharacterIds: Array.isArray(state.presentCharacterIds) ? state.presentCharacterIds : [],
    };
  }

  /** The persona and the chat's characters, with names, pictures and any Conversation schedule. */
  async function peopleOf(chat) {
    const people = [];
    if (typeof chat.personaId === "string" && chat.personaId) {
      const [record] = await resources.listPersonas([chat.personaId]).catch(() => []);
      const data = record?.data ?? {};
      const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Your persona";
      people.push({ key: `persona:${chat.personaId}`, name, avatar: avatarOf(data.avatarPath, data.avatarCrop), schedule: null });
    }
    const characterIds = Array.isArray(chat.characterIds) ? chat.characterIds.filter((id) => typeof id === "string") : [];
    if (characterIds.length > 0) {
      const [rows, summaries] = await Promise.all([
        typeof resources.getCharacters === "function"
          ? resources.getCharacters(characterIds).catch(() => null)
          : Promise.resolve(null),
        typeof resources.listCharacterSummaries === "function"
          ? resources.listCharacterSummaries(characterIds).catch(() => [])
          : Promise.resolve([]),
      ]);
      const records = rows ?? (await resources.listCharacters(characterIds).catch(() => []));
      const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));
      for (const id of characterIds) {
        const record = records.find((entry) => entry.id === id);
        const card = cardFields(record?.data);
        const summary = summaryById.get(id);
        const name = summary?.name || (typeof card.name === "string" && card.name.trim()) || "Character";
        const extensions = card.extensions && typeof card.extensions === "object" ? card.extensions : {};
        people.push({
          key: `char:${id}`,
          name,
          avatar: avatarOf(summary?.avatarUrl ?? record?.avatarPath, summary?.avatarCrop ?? extensions.avatarCrop),
          schedule: extensions.conversationSchedule ?? null,
        });
      }
    }
    return people;
  }

  async function snapshot(chatId) {
    const chat = await loadChat(chatId);
    const scope = calendarScope(chat);
    const [messages, stored] = await Promise.all([persistence.listMessages(chat.id), readDocument(scope.key)]);
    return { chat, scope, messages, stored, resolved: resolveCalendar(stored.data, chat.id, messages) };
  }

  /** Read, change and save the group's calendar, reading again if another chat saved first. */
  async function mutate(chatId, change) {
    const chat = await loadChat(chatId);
    const scope = calendarScope(chat);
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const [messages, stored] = await Promise.all([persistence.listMessages(chat.id), readDocument(scope.key)]);
      const outcome = await change({ chat, scope, messages, stored });
      if (!outcome?.document) return outcome;
      if (await saveDocument(scope.key, outcome.document, stored.revision)) return outcome;
    }
    throw new CalendarError("The calendar changed at the same time. Try again.", { code: "calendar_conflict", statusCode: 409 });
  }

  async function panel(chatId) {
    const { chat, scope, resolved } = await snapshot(chatId);
    const people = await peopleOf(chat);
    return {
      chatId: chat.id,
      scope: scope.scope,
      clock: resolved.clock,
      locks: resolved.locks,
      worldStateActive: worldStateActive(parseJsonObject(chat.metadata)),
      people: people.map(({ key, name, avatar, schedule }) => ({
        key,
        name,
        avatar,
        hasSchedule: Boolean(schedule && typeof schedule === "object" && schedule.days),
      })),
      entries: resolved.entries.map((entry) => (entry.kind === "yearly" ? { ...entry, next: yearlyInfo(entry, resolved.clock.date) } : entry)),
    };
  }

  async function userAction(chatId, action) {
    await mutate(chatId, async ({ chat, messages, stored }) => {
      if (action?.type === "importRoutines") {
        const people = await peopleOf(chat);
        const wanted = Array.isArray(action.people) ? new Set(action.people) : null;
        const routines = people
          .filter((person) => person.schedule && (!wanted || wanted.has(person.key)))
          .flatMap((person) => routinesFromSchedule(person.schedule, person.key));
        if (routines.length === 0) {
          throw new CalendarError("None of this chat's characters has a Conversation schedule to import.", {
            code: "nothing_to_import",
          });
        }
        return applyUserAction(stored.data, chat.id, messages, { type: "importRoutines", routines });
      }
      return applyUserAction(stored.data, chat.id, messages, action);
    });
    return panel(chatId);
  }

  async function agentInput(chatId) {
    // The agent sees the calendar from before the newest reply, so a rerun judges that reply afresh.
    const { chat, messages, stored } = await snapshot(chatId);
    const resolved = resolveCalendar(withoutCurrentReply(stored.data, chat.id, messages), chat.id, messages);
    const [people, worldState] = await Promise.all([peopleOf(chat), worldStateOf(chat.id)]);
    return agentContext(resolved, { people, worldState, opening: openingScene(messages) });
  }

  async function applyAgentResult(chatId, changes) {
    const validChatId = requireChatId(chatId);
    return persistence.withChatLock(validChatId, async () => {
      const { aliases } = await agentInput(validChatId);
      let summary = null;
      await mutate(validChatId, async ({ chat, messages, stored }) => {
        const result = applyAgentChanges(stored.data, chat.id, messages, changes, { aliases });
        summary = result.summary;
        const changed = summary.added + summary.updated + summary.removed > 0 || summary.clock;
        return changed ? result : { document: null };
      });
      return summary;
    });
  }

  async function promptFor(request) {
    const { chat, resolved } = await snapshot(request.chatId);
    if (resolved.entries.length === 0 && clockIsEmpty(resolved.clock)) return null;
    const [people, worldState] = await Promise.all([peopleOf(chat), worldStateOf(chat.id)]);
    const names = Object.fromEntries(people.map((person) => [person.key, person.name]));
    const present = new Set(people.filter((person) => person.key.startsWith("persona:")).map((person) => person.key));
    const presentIds = worldState?.presentCharacterIds?.length ? worldState.presentCharacterIds : chat.characterIds ?? [];
    for (const id of presentIds) present.add(`char:${id}`);
    return promptBlock(resolved, { names, presentKeys: [...present], wrapFormat: request.wrapFormat });
  }

  return { snapshot, panel, userAction, agentInput, applyAgentResult, promptFor };
}

function consumedResult(result, diagnostics) {
  // The calendar is saved by the package; the Engine gets an empty injection so it applies nothing itself.
  return { ...result, type: "context_injection", data: { text: "", diagnostics }, success: true, error: null };
}

function parseAgentText(result, parseJsonish) {
  const text = typeof result?.data?.text === "string" ? result.data.text.trim() : "";
  if (!text) return {};
  try {
    const parsed = parseJsonish(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new CalendarError("The calendar reply was not valid JSON.", { code: "invalid_agent_result", statusCode: 502 });
  }
}

function createAgentRuntime(repository, runtime) {
  return Object.freeze({
    async prepareContext({ agent, context }) {
      if (agent?.type !== PACKAGE_ID || context?.chatMode !== "roleplay") return null;
      return (await repository.agentInput(context.chatId)).context;
    },

    async finalizeResult({ agent, context, result }) {
      if (agent?.type !== PACKAGE_ID || !result?.success) return result;
      if (context?.chatMode !== "roleplay") return consumedResult(result, { outcome: "wrong_mode" });
      const changes = parseAgentText(result, runtime.json.parseJsonish);
      const summary = await repository.applyAgentResult(requireChatId(context.chatId), changes);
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
  if (error instanceof CalendarError) {
    if (error.statusCode >= 500) context.api.runtime.logger?.error?.(error, "Modern Calendar %s failed", label);
    return reply.status(error.statusCode).send({ error: error.message, code: error.code });
  }
  context.api.runtime.logger?.error?.(error, "Modern Calendar %s failed", label);
  return reply.status(500).send({ error: "Modern Calendar request failed.", code: "internal_error" });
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
          routes.get("/chats/:chatId/calendar", async (request, reply) => {
            try {
              return reply.send(await repository.panel(request?.params?.chatId));
            } catch (error) {
              return sendFailure(context, reply, "calendar read", error);
            }
          });
          routes.post("/chats/:chatId/calendar/actions", async (request, reply) => {
            try {
              return reply.send(await repository.userAction(request?.params?.chatId, request?.body));
            } catch (error) {
              return sendFailure(context, reply, "calendar change", error);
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
  if (!active) throw new Error("Modern Calendar did not activate.");
}
