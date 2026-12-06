import {
  BASE_ANCHOR,
  PACKAGE_ID,
  PersonaStateError,
  STATE_DOCUMENT_KIND,
  STATE_SCHEMA_VERSION,
  agentContext,
  applyAgentUpdates,
  currentAnchor,
  normalizeRows,
  promptBlock,
  resolveRows,
  withAgentRows,
  writeRows,
} from "./core.mjs";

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

  async function readDocument(chatId) {
    const document = await documents.getById(PACKAGE_ID, documentId(chatId));
    if (!document) return { data: { schemaVersion: STATE_SCHEMA_VERSION, states: {} }, revision: null };
    if (document.kind !== STATE_DOCUMENT_KIND) {
      throw new PersonaStateError("Stored persona state has the wrong kind.", {
        code: "corrupt_persona_state",
        statusCode: 500,
      });
    }
    return { data: document.data ?? { states: {} }, revision: document.revision };
  }

  async function saveDocument(chatId, data, revision) {
    const timestamp = new Date().toISOString();
    const write = {
      id: documentId(chatId),
      packageId: PACKAGE_ID,
      name: chatId,
      description: "Modern Persona Tracker rows for one chat",
      data,
      updatedAt: timestamp,
    };
    const saved =
      revision === null
        ? await documents.create({ ...write, kind: STATE_DOCUMENT_KIND, createdAt: timestamp })
        : await documents.update({ ...write, expectedRevision: revision });
    if (!saved) {
      throw new PersonaStateError("The persona rows changed at the same time. Try again.", {
        code: "persona_state_conflict",
        statusCode: 409,
      });
    }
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
    const resolved = resolveRows(stored.data, messages);
    return { chat, messages, stored, resolved, anchor: currentAnchor(messages) };
  }

  async function panel(chatId) {
    const { chat, resolved, anchor } = await snapshot(chatId);
    return {
      chatId,
      anchor,
      rows: withAgentRows(resolved.rows),
      inherited: resolved.anchor !== null && resolved.anchor !== anchor,
      ...(await personaInfo(chat.personaId).then(({ name, avatar }) => ({ persona: name, avatar }))),
    };
  }

  /** Replace the rows the panel shows, on the current reply. */
  async function replaceRows(chatId, input) {
    const validChatId = requireChatId(chatId);
    const rows = normalizeRows(input?.rows);
    return persistence.withChatLock(validChatId, async () => {
      const { messages, stored, anchor } = await snapshot(validChatId);
      await saveDocument(validChatId, writeRows(stored.data, anchor, rows, messages), stored.revision);
      return panel(validChatId);
    });
  }

  /** Apply an agent result on top of the rows the reply inherited. */
  async function applyAgentResult(chatId, updates) {
    return persistence.withChatLock(chatId, async () => {
      const { messages, stored, resolved, anchor } = await snapshot(chatId);
      const applied = applyAgentUpdates(resolved.rows, updates);
      if (applied.changed > 0 || resolved.anchor !== anchor) {
        // Saving on the new reply even without changes pins this swipe to the rows it was written with.
        await saveDocument(chatId, writeRows(stored.data, anchor, applied.rows, messages), stored.revision);
      }
      return { changed: applied.changed, skippedLocked: applied.skippedLocked, anchor };
    });
  }

  return { snapshot, panel, replaceRows, applyAgentResult, personaName };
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
      const name = context.persona?.name || (await repository.personaName(chat.personaId));
      return agentContext(resolved.rows, name);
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
    const { chat, resolved } = await repository.snapshot(request.chatId);
    if (resolved.rows.length === 0) return null;
    const name = await repository.personaName(request.personaId || chat.personaId);
    return promptBlock(resolved.rows, { personaName: name, wrapFormat: request.wrapFormat });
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
