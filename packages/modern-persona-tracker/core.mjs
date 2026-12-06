// Pure state logic for Modern Persona Tracker. No Engine imports, so it can be tested with plain Node.
//
// One document per chat holds a row set per reply: the key is "<messageId>:<swipeIndex>" of an assistant
// message, or "base" before the first reply. The current rows are the newest reply on the visible path
// that has a saved set, so a new swipe starts from the reply before it, as the Engine's own trackers do.

export const PACKAGE_ID = "modern-persona-tracker";
export const STATE_DOCUMENT_KIND = "modern-persona-tracker-state";
export const STATE_SCHEMA_VERSION = 1;
export const BASE_ANCHOR = "base";

// The persona fields from the original brief. Location stays with World State; work and plans belong in an agenda.
export const AGENT_ROWS = Object.freeze([
  Object.freeze({ id: "outfit", label: "Outfit" }),
  Object.freeze({ id: "condition", label: "Condition" }),
  Object.freeze({ id: "rest", label: "Sleep & food" }),
  Object.freeze({ id: "activity", label: "Doing right now" }),
  Object.freeze({ id: "carrying", label: "Carrying" }),
  Object.freeze({ id: "language", label: "Speaking" }),
  Object.freeze({ id: "messages", label: "Unanswered messages" }),
]);
const AGENT_ROW_IDS = new Set(AGENT_ROWS.map((row) => row.id));
const AGENT_LABELS = new Map(AGENT_ROWS.map((row) => [row.id, row.label]));

export const LIMITS = Object.freeze({
  rows: 24,
  label: 60,
  value: 600,
  anchors: 400,
});
const USER_ROW_ID = /^u-[a-z0-9]{4,24}$/u;
const NOT_ESTABLISHED = /^not established\.?$/iu;

export class PersonaStateError extends Error {
  constructor(message, { code = "invalid_persona_state", statusCode = 400 } = {}) {
    super(message);
    this.name = "PersonaStateError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function fail(message, options) {
  throw new PersonaStateError(message, options);
}

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "");

export function anchorKey(messageId, swipeIndex) {
  if (typeof messageId !== "string" || !messageId) return BASE_ANCHOR;
  const swipe = Number.isInteger(swipeIndex) && swipeIndex >= 0 ? swipeIndex : 0;
  return `${messageId}:${swipe}`;
}

/** The anchor a write lands on now: the newest assistant message's active swipe, or "base". */
export function currentAnchor(messages) {
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "assistant") return anchorKey(message.id, message.activeSwipeIndex);
  }
  return BASE_ANCHOR;
}

/** The newest saved row set on the visible path, with the anchor it came from. */
export function resolveRows(document, messages) {
  const states = isRecord(document?.states) ? document.states : {};
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant") continue;
    const key = anchorKey(message.id, message.activeSwipeIndex);
    if (Array.isArray(states[key]?.rows)) return { anchor: key, rows: normalizeRows(states[key].rows) };
  }
  if (Array.isArray(states[BASE_ANCHOR]?.rows)) {
    return { anchor: BASE_ANCHOR, rows: normalizeRows(states[BASE_ANCHOR].rows) };
  }
  return { anchor: null, rows: [] };
}

/** Repair a row list to the stored shape. Agent rows keep their fixed label; unknown rows are dropped. */
export function normalizeRows(input) {
  if (!Array.isArray(input)) fail("Rows must be a list.");
  const rows = [];
  const seen = new Set();
  for (const raw of input) {
    if (!isRecord(raw)) fail("Each row must be an object.");
    const id = typeof raw.id === "string" ? raw.id : "";
    const agentRow = AGENT_ROW_IDS.has(id);
    if (!agentRow && !USER_ROW_ID.test(id)) fail(`Row id ${JSON.stringify(id)} is not valid.`);
    if (seen.has(id)) fail(`Row ${id} appears twice.`);
    seen.add(id);
    const label = agentRow ? AGENT_LABELS.get(id) : clean(raw.label);
    if (!label) fail("A row needs a name.");
    if (label.length > LIMITS.label) fail(`Row name "${label.slice(0, 20)}…" is longer than ${LIMITS.label} characters.`);
    const value = typeof raw.value === "string" ? raw.value.trim() : "";
    if (value.length > LIMITS.value) fail(`The value of ${label} is longer than ${LIMITS.value} characters.`);
    // A tracker row the author turned off stays in the list so it can be turned on again; it is never filled or sent.
    const off = agentRow && raw.off === true;
    rows.push({ id, label, value: off ? "" : value, owner: agentRow ? "agent" : "user", locked: raw.locked === true, off });
  }
  if (rows.length > LIMITS.rows) fail(`A chat can keep at most ${LIMITS.rows} rows.`);
  return rows;
}

/**
 * Apply an agent result to the current rows. Only the tracker's own keys are accepted; locked and turned-off rows are
 * skipped.
 * Returns the new rows and a count of what changed, without mutating the input.
 */
export function applyAgentUpdates(rows, updates) {
  if (!isRecord(updates)) fail("The tracker result must be a JSON object.", { code: "invalid_agent_result", statusCode: 502 });
  const next = rows.map((row) => ({ ...row }));
  let changed = 0;
  let skippedLocked = 0;
  for (const [key, raw] of Object.entries(updates)) {
    if (!AGENT_ROW_IDS.has(key)) continue; // A model's extra key is ignored, never stored.
    if (typeof raw !== "string") continue;
    let value = raw.trim().slice(0, LIMITS.value);
    if (NOT_ESTABLISHED.test(value)) value = ""; // Stored empty; the panel shows "Not established" as a hint.
    const existing = next.find((row) => row.id === key);
    if (existing?.off) continue;
    if (existing?.locked) {
      skippedLocked += 1;
      continue;
    }
    if (existing) {
      if (existing.value === value) continue;
      existing.value = value;
    } else {
      if (!value) continue; // Don't create a row just to say nothing is known.
      if (next.length >= LIMITS.rows) continue;
      next.push({ id: key, label: AGENT_LABELS.get(key), value, owner: "agent", locked: false, off: false });
    }
    changed += 1;
  }
  // Keep agent rows in their canonical order ahead of the author's rows, as the panel shows them.
  next.sort((left, right) => rowOrder(left) - rowOrder(right));
  return { rows: next, changed, skippedLocked };
}

/** The rows as the panel shows them: all four tracker rows, empty where nothing is known, then the author's. */
export function withAgentRows(rows) {
  const present = new Set(rows.map((row) => row.id));
  const missing = AGENT_ROWS.filter(({ id }) => !present.has(id)).map(({ id, label }) => ({
    id,
    label,
    value: "",
    owner: "agent",
    locked: false,
    off: false,
  }));
  return [...rows, ...missing].sort((left, right) => rowOrder(left) - rowOrder(right));
}

function rowOrder(row) {
  const index = AGENT_ROWS.findIndex((agentRow) => agentRow.id === row.id);
  return index === -1 ? AGENT_ROWS.length : index;
}

/** Store rows at an anchor, dropping anchors whose message is gone and the oldest past the limit. */
export function writeRows(document, anchor, rows, messages, now = new Date().toISOString()) {
  const states = isRecord(document?.states) ? { ...document.states } : {};
  states[anchor] = { rows: normalizeRows(rows), updatedAt: now };
  const liveIds = new Set((messages ?? []).map((message) => message?.id).filter(Boolean));
  for (const key of Object.keys(states)) {
    if (key === BASE_ANCHOR || key === anchor) continue;
    const messageId = key.slice(0, key.lastIndexOf(":"));
    if (!liveIds.has(messageId)) delete states[key];
  }
  const keys = Object.keys(states).filter((key) => key !== BASE_ANCHOR && key !== anchor);
  if (keys.length + 1 > LIMITS.anchors) {
    keys.sort((left, right) => String(states[left].updatedAt).localeCompare(String(states[right].updatedAt)));
    for (const key of keys.slice(0, keys.length + 1 - LIMITS.anchors)) delete states[key];
  }
  return { schemaVersion: STATE_SCHEMA_VERSION, states };
}

/**
 * The compact context the agent reads: its own rows, which of them are locked, and the author's rows. A row the
 * author turned off is left out entirely, and the prompt tells the agent to write only keys present in "rows".
 */
export function agentContext(rows, personaName) {
  const own = {};
  const locked = [];
  const authorRows = [];
  const off = new Set(rows.filter((row) => row.off).map((row) => row.id));
  for (const row of rows) {
    if (row.off) continue;
    if (row.owner === "agent") {
      own[row.id] = row.value || "Not established";
      if (row.locked) locked.push(row.id);
    } else if (row.value) {
      authorRows.push({ label: row.label, value: row.value });
    }
  }
  for (const { id } of AGENT_ROWS) if (!(id in own) && !off.has(id)) own[id] = "Not established";
  return { persona: personaName || null, rows: own, locked, authorRows };
}

/** The block the main model reads each turn, or null when there is nothing worth sending. */
export function promptBlock(rows, { personaName, wrapFormat } = {}) {
  const lines = rows
    .filter((row) => !row.off && row.value && !NOT_ESTABLISHED.test(row.value))
    .map((row) => `${row.label}: ${clean(row.value)}`);
  if (lines.length === 0) return null;
  const who = clean(personaName) || "the player's persona";
  const heading = `Current physical state of ${who}, the player's character:`;
  if (wrapFormat === "markdown") return `## Persona state\n${heading}\n${lines.join("\n")}`;
  if (wrapFormat === "none") return `${heading}\n${lines.join("\n")}`;
  return `<persona_state>\n${heading}\n${lines.join("\n")}\n</persona_state>`;
}
