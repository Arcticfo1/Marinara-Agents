// Pure state logic for Modern Character Tracker. No Engine imports, so it can be tested with plain Node.
//
// One document per chat holds the people of each reply: the key is "<messageId>:<swipeIndex>" of an assistant message,
// or "base" before the first reply, as in Modern Persona Tracker. A new swipe starts from the reply before it.
// Each card character has a wardrobe shared by every chat with that card. Each story (a chat group, or a lone chat)
// remembers the NPCs it met, so a minor character who comes back keeps the same face.
//
// The clothing slots, pieces and wardrobe are the persona tracker's, so both trackers describe clothes the same way.

import { normalizeBars, readReport, reportedText, tellBars, withoutRest } from "./bars.mjs";

export const PACKAGE_ID = "modern-character-tracker";
export const STATE_DOCUMENT_KIND = "modern-character-tracker-state";
export const WARDROBE_DOCUMENT_KIND = "modern-character-tracker-wardrobe";
export const MEMORY_DOCUMENT_KIND = "modern-character-tracker-memory";
export const NEEDS_DOCUMENT_KIND = "modern-character-tracker-needs";
export const STATE_SCHEMA_VERSION = 1;
export const BASE_ANCHOR = "base";

export const AGENT_ROWS = Object.freeze([
  Object.freeze({ id: "outfit", label: "Outfit" }),
  Object.freeze({ id: "condition", label: "Condition" }),
  Object.freeze({ id: "rest", label: "Sleep & food" }),
  Object.freeze({ id: "activity", label: "Doing right now" }),
  Object.freeze({ id: "carrying", label: "Carrying" }),
  Object.freeze({ id: "thoughts", label: "Thoughts" }),
  Object.freeze({ id: "messages", label: "Unanswered messages" }),
]);
const AGENT_ROW_IDS = new Set(AGENT_ROWS.map((row) => row.id));
const AGENT_LABELS = new Map(AGENT_ROWS.map((row) => [row.id, row.label]));

/** Rows turned off in a new chat. Card characters and NPCs each have their own set; the author can change both. */
export const DEFAULT_OFF = Object.freeze({
  card: Object.freeze(["messages"]),
  npc: Object.freeze(["rest", "carrying", "messages"]),
});

export const SLOTS = Object.freeze([
  Object.freeze({ id: "outerwear", label: "Outerwear" }),
  Object.freeze({ id: "top", label: "Top" }),
  Object.freeze({ id: "bottom", label: "Bottom" }),
  Object.freeze({ id: "underwear", label: "Underwear" }),
  Object.freeze({ id: "legwear", label: "Legwear" }),
  Object.freeze({ id: "footwear", label: "Footwear" }),
  Object.freeze({ id: "accessories", label: "Accessories" }),
]);
const SLOT_IDS = new Set(SLOTS.map((slot) => slot.id));
export const PIECE_STATES = Object.freeze(["on", "off", "open", "pushed aside", "half off"]);

export const LIMITS = Object.freeze({
  people: 40,
  rows: 16,
  label: 60,
  value: 600,
  thoughts: 300,
  anchors: 400,
  pieces: 6,
  item: 160,
  outfit: 1200,
  where: 60,
  outfits: 24,
  savedPieces: 60,
  outfitName: 40,
  outfitLine: 120,
  name: 60,
  looks: 300,
  remembered: 200,
  rememberedForAgent: 15,
  cardText: 700,
});
const USER_ROW_ID = /^u-[a-z0-9]{4,24}$/u;
const PERSON_KEY = /^(?:char:[A-Za-z0-9_-]{1,128}|npc:[a-z0-9-]{1,60})$/u;
const NOT_ESTABLISHED = /^not established\.?$/iu;

export class CharacterStateError extends Error {
  constructor(message, { code = "invalid_character_state", statusCode = 400 } = {}) {
    super(message);
    this.name = "CharacterStateError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function fail(message, options) {
  throw new CharacterStateError(message, options);
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "");
const known = (value) => {
  const text = clean(value);
  return text && !NOT_ESTABLISHED.test(text) ? text : "";
};

export const cardKey = (characterId) => `char:${characterId}`;
export const isPersonKey = (value) => typeof value === "string" && PERSON_KEY.test(value);

/** A stable key for someone with no card. The same rule as Modern Intimacy Tracker's, so both find the same NPC. */
export function npcKey(name) {
  const slug = clean(name)
    .slice(0, LIMITS.name)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 60);
  return `npc:${slug || "someone"}`;
}

/** A same-origin picture path, or "". */
export function safePath(value) {
  const path = typeof value === "string" ? value.trim() : "";
  return path.startsWith("/") && !path.startsWith("//") && path.length <= 300 ? path : "";
}

// ── Anchors ──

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

/** The newest saved people on the visible path, with the anchor they came from. */
export function resolveState(document, messages) {
  const states = isRecord(document?.states) ? document.states : {};
  const read = (key) => ({ anchor: key, people: normalizePeople(states[key].people) });
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant") continue;
    const key = anchorKey(message.id, message.activeSwipeIndex);
    if (Array.isArray(states[key]?.people)) return read(key);
  }
  if (Array.isArray(states[BASE_ANCHOR]?.people)) return read(BASE_ANCHOR);
  return { anchor: null, people: [] };
}

/** Store people at an anchor, dropping anchors whose message is gone and the oldest past the limit. */
export function writeState(document, anchor, people, messages, now = new Date().toISOString()) {
  const states = isRecord(document?.states) ? { ...document.states } : {};
  states[anchor] = { people: normalizePeople(people), updatedAt: now };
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
  const cardPicks = normalizeCardPicks(document?.cardPicks);
  const formPicks = normalizeFormPicks(document?.formPicks);
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    settings: normalizeSettings(document?.settings),
    states,
    ...(Object.keys(cardPicks).length ? { cardPicks } : {}),
    ...(Object.keys(formPicks).length ? { formPicks } : {}),
  };
}

/** Which card outfit this tracker last put on each card in this chat, by character id. */
export function normalizeCardPicks(raw) {
  if (!isRecord(raw)) return {};
  const picks = {};
  for (const [characterId, itemId] of Object.entries(raw).slice(0, LIMITS.people)) {
    if (/^[A-Za-z0-9_-]{1,128}$/u.test(characterId) && typeof itemId === "string" && CARD_ITEM_ID.test(itemId)) picks[characterId] = itemId;
  }
  return picks;
}

/** Which form this tracker last changed each card to in this chat, by character id: "" is the usual self. */
export function normalizeFormPicks(raw) {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw)
      .slice(0, LIMITS.people)
      .filter(([characterId, formId]) => /^[A-Za-z0-9_-]{1,128}$/u.test(characterId) && formOf(formId) !== undefined),
  );
}

// ── Settings: which tracker rows are off, for card characters and for NPCs ──

export function normalizeSettings(raw) {
  const pick = (list, fallback) => {
    if (!Array.isArray(list)) return [...fallback];
    return AGENT_ROWS.map(({ id }) => id).filter((id) => list.includes(id));
  };
  // Minor NPCs have no sleep and food bars, so that row is always off for them.
  const npc = pick(raw?.off?.npc, DEFAULT_OFF.npc);
  return { off: { card: pick(raw?.off?.card, DEFAULT_OFF.card), npc: npc.includes("rest") ? npc : pick([...npc, "rest"], []) }, followCardOutfit: raw?.followCardOutfit !== false };
}

export const offRowsFor = (settings, kind) => new Set(normalizeSettings(settings).off[kind === "npc" ? "npc" : "card"]);

// ── Clothing pieces and slots (the persona tracker's shape) ──

/**
 * One piece from the agent, the panel or storage. Accepts the object shape or the compact text the agent reads and
 * writes: "White shirt", "White shirt [open]", "Navy coat [off: on the hall peg]". Returns null for nothing usable.
 */
export function parsePiece(raw) {
  let item = "";
  let state = "on";
  let where = "";
  if (typeof raw === "string") {
    const text = clean(raw);
    const match = /^(.*?)\s*\[([a-z ]+?)(?::\s*(.*))?\]$/iu.exec(text);
    if (match && PIECE_STATES.includes(match[2].toLowerCase())) {
      item = clean(match[1]);
      state = match[2].toLowerCase();
      where = clean(match[3]);
    } else item = text;
  } else if (isRecord(raw)) {
    item = clean(raw.item);
    const wanted = clean(raw.state).toLowerCase();
    if (wanted) state = PIECE_STATES.includes(wanted) ? wanted : "on";
    where = clean(raw.where);
  }
  if (!item || NOT_ESTABLISHED.test(item)) return null;
  return { item: item.slice(0, LIMITS.item), state, where: state === "on" ? "" : where.slice(0, LIMITS.where) };
}

export function pieceText(piece) {
  if (piece.state === "on") return piece.item;
  return `${piece.item} [${piece.state}${piece.where ? `: ${piece.where}` : ""}]`;
}

function parsePieces(raw) {
  const list = Array.isArray(raw) ? raw : known(raw) ? [raw] : [];
  return list.map(parsePiece).filter(Boolean).slice(0, LIMITS.pieces);
}

function emptySlots() {
  return Object.fromEntries(SLOTS.map(({ id }) => [id, { pieces: [], locked: false, off: false }]));
}

function normalizeSlots(raw) {
  const slots = emptySlots();
  if (!isRecord(raw)) return slots;
  for (const { id } of SLOTS) {
    const slot = raw[id];
    if (!isRecord(slot)) continue;
    const off = slot.off === true;
    slots[id] = { pieces: off ? [] : parsePieces(slot.pieces), locked: !off && slot.locked === true, off };
  }
  return slots;
}

export const hasPieces = (slots) => SLOTS.some(({ id }) => slots[id].pieces.length > 0);

/** The outfit as one line: worn pieces, then taken-off ones with where they were left. */
export function composeOutfit(slots, previous = "") {
  const worn = [];
  const removed = [];
  for (const { id } of SLOTS) {
    const slot = slots[id];
    if (slot.off) continue;
    for (const piece of slot.pieces) {
      if (piece.state === "off") removed.push(piece.where ? `${piece.item} (${piece.where})` : piece.item);
      else worn.push(piece.state === "on" ? piece.item : `${piece.item} (${piece.state})`);
    }
  }
  if (worn.length === 0 && removed.length === 0) return previous;
  const text = [worn.join("; "), removed.length ? `Off: ${removed.join("; ")}` : ""].filter(Boolean).join(". ");
  return text.slice(0, LIMITS.outfit);
}

/** Whether the outfit has been sorted: a piece in a locked slot alone doesn't say what the rest is. */
const isSorted = (slots) => SLOTS.some(({ id }) => !slots[id].locked && slots[id].pieces.length > 0);

function outfitRow(slots, previous) {
  const prior = isSorted(slots) ? "" : clean(previous).slice(0, LIMITS.outfit);
  return { id: "outfit", label: AGENT_LABELS.get("outfit"), value: [composeOutfit(slots), prior].filter(Boolean).join("; "), owner: "agent", locked: false, slots, previous: prior };
}

/** Repair one person's rows to the stored shape. Tracker rows keep their fixed label. */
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
    if (id === "outfit") {
      if (typeof raw.previous === "string" && raw.previous.trim().length > LIMITS.outfit) {
        fail(`The earlier outfit text is longer than ${LIMITS.outfit} characters.`);
      }
      rows.push(outfitRow(normalizeSlots(raw.slots), raw.previous));
      continue;
    }
    if (id === "rest") {
      // Versions before 0.3.0 kept text here. It isn't carried over: the bars start at what is normal for the time of day.
      const bars = normalizeBars(raw.bars);
      rows.push({ id, label: AGENT_LABELS.get(id), value: bars ? clean(raw.value).slice(0, LIMITS.label) : "", owner: "agent", locked: false, bars });
      continue;
    }
    const label = agentRow ? AGENT_LABELS.get(id) : clean(raw.label);
    if (!label) fail("A row needs a name.");
    if (label.length > LIMITS.label) fail(`Row name "${label.slice(0, 20)}…" is longer than ${LIMITS.label} characters.`);
    const value = typeof raw.value === "string" ? raw.value.trim() : "";
    const max = id === "thoughts" ? LIMITS.thoughts : LIMITS.value;
    if (value.length > max) fail(`The value of ${label} is longer than ${max} characters.`);
    rows.push({ id, label, value, owner: agentRow ? "agent" : "user", locked: raw.locked === true });
  }
  if (rows.length > LIMITS.rows) fail(`A character can keep at most ${LIMITS.rows} rows.`);
  return rows.sort((left, right) => rowOrder(left) - rowOrder(right));
}

function rowOrder(row) {
  const index = AGENT_ROWS.findIndex((agentRow) => agentRow.id === row.id);
  return index === -1 ? AGENT_ROWS.length : index;
}

/** The rows as the panel shows them: every tracker row that's on, empty where nothing is known, then the author's. */
export function withAgentRows(rows, off = new Set()) {
  const present = new Set(rows.map((row) => row.id));
  const missing = AGENT_ROWS.filter(({ id }) => !present.has(id)).map(({ id, label }) =>
    id === "outfit" ? outfitRow(emptySlots(), "") : { id, label, value: "", owner: "agent", locked: false, ...(id === "rest" ? { bars: null } : {}) },
  );
  return [...rows, ...missing].filter((row) => row.owner !== "agent" || !off.has(row.id)).sort((left, right) => rowOrder(left) - rowOrder(right));
}

export const outfitOf = (rows) => rows.find((row) => row.id === "outfit") ?? null;

/**
 * Rows whose Sleep & food row holds its bars. `next` turns the stored bars, or null, into this reply's, and `textOf` gives
 * the row's text for other packages. The first time, tiredness and hunger leave Condition: the bars cover them now.
 */
export function withBars(rows, next, textOf) {
  const all = withAgentRows(rows);
  const rest = all.find((row) => row.id === "rest");
  if ((rows.length >= LIMITS.rows && !restOf(rows))) return rows;
  const bars = next(rest.bars);
  const filled = { ...rest, bars, value: textOf(bars) };
  const settled = rows.map((row) => {
    if (row.id === "rest") return filled;
    return row.id === "condition" && !rest.bars && !row.locked ? { ...row, value: withoutRest(row.value) } : row;
  });
  return (settled.includes(filled) ? settled : [...settled, filled]).sort((left, right) => rowOrder(left) - rowOrder(right));
}

export const restOf = (rows) => rows.find((row) => row.id === "rest") ?? null;

// ── People ──

/** One person as stored: a card character or an NPC, whether they were in the scene, and their rows. */
export function normalizePerson(raw) {
  if (!isRecord(raw)) fail("Each character must be an object.");
  const key = typeof raw.key === "string" ? raw.key : "";
  if (!isPersonKey(key)) fail(`Character key ${JSON.stringify(key)} is not valid.`);
  const kind = key.startsWith("char:") ? "card" : "npc";
  const name = clean(raw.name).slice(0, LIMITS.name) || (kind === "npc" ? "Someone" : "Character");
  return {
    key,
    kind,
    ...(kind === "card" ? { characterId: key.slice(5) } : {}),
    name,
    here: raw.here !== false,
    nativeId: typeof raw.nativeId === "string" && raw.nativeId.length <= 128 ? raw.nativeId : "",
    ...(kind === "npc" && safePath(raw.avatarPath) ? { avatarPath: safePath(raw.avatarPath) } : {}),
    ...(kind === "card" && typeof raw.worn === "string" && CARD_ITEM_ID.test(raw.worn) ? { worn: raw.worn } : {}),
    ...(kind === "card" && formOf(raw.form) !== undefined ? { form: raw.form } : {}),
    rows: normalizeRows(Array.isArray(raw.rows) ? raw.rows : []),
  };
}

export function normalizePeople(input) {
  if (!Array.isArray(input)) return [];
  const people = [];
  const seen = new Set();
  for (const raw of input) {
    const person = normalizePerson(raw);
    if (seen.has(person.key)) continue;
    seen.add(person.key);
    people.push(person);
  }
  if (people.length > LIMITS.people) fail(`A chat can keep at most ${LIMITS.people} characters.`);
  return people;
}

// ── Wardrobe: saved outfits and pieces for one card character, shared by every chat with that card ──

export function emptyWardrobe() {
  return { schemaVersion: 1, outfits: [], pieces: [] };
}

const WARDROBE_ID = /^w-[a-z0-9]{4,24}$/u;
/** A card wardrobe item id, as Marinara stores it. */
const CARD_ITEM_ID = /^[A-Za-z0-9_:.-]{1,128}$/u;

export function normalizeWardrobe(input) {
  if (input === undefined || input === null) return emptyWardrobe();
  if (!isRecord(input)) fail("The wardrobe must be an object.");
  const outfits = [];
  const ids = new Set();
  const names = new Set();
  const checkId = (id) => {
    if (typeof id !== "string" || !WARDROBE_ID.test(id)) fail(`Wardrobe id ${JSON.stringify(id)} is not valid.`);
    if (ids.has(id)) fail(`Wardrobe id ${id} appears twice.`);
    ids.add(id);
  };
  let hasDefault = false;
  for (const raw of Array.isArray(input.outfits) ? input.outfits : []) {
    if (!isRecord(raw)) fail("Each saved outfit must be an object.");
    checkId(raw.id);
    const name = clean(raw.name);
    if (!name) fail("A saved outfit needs a name.");
    if (name.length > LIMITS.outfitName) fail(`Outfit name "${name.slice(0, 20)}…" is longer than ${LIMITS.outfitName} characters.`);
    if (names.has(name.toLowerCase())) fail(`Two saved outfits are called "${name}".`);
    names.add(name.toLowerCase());
    const slots = {};
    for (const { id } of SLOTS) {
      const pieces = parsePieces(raw.slots?.[id]).map((piece) => ({ ...piece, state: "on", where: "" }));
      if (pieces.length) slots[id] = pieces;
    }
    const isDefault = raw.isDefault === true && !hasDefault;
    hasDefault ||= isDefault;
    const cardItemId = typeof raw.cardItemId === "string" && CARD_ITEM_ID.test(raw.cardItemId) ? raw.cardItemId : "";
    const from = cardItemId && typeof raw.from === "string" && /^[a-z0-9-]{1,24}$/u.test(raw.from) ? raw.from : "";
    // The options taken when it was last put on, while it still offers them.
    const offered = Object.values(slots).flat().flatMap((piece) => choicesOf(piece.item));
    const picked = offered.filter((option) => (Array.isArray(raw.picked) ? raw.picked : []).some((item) => typeof item === "string" && sameItem(item, option)));
    outfits.push({ id: raw.id, name, slots, isDefault, ...(cardItemId ? { cardItemId } : {}), ...(from ? { from } : {}), ...(picked.length ? { picked } : {}) });
  }
  if (outfits.length > LIMITS.outfits) fail(`A wardrobe can keep at most ${LIMITS.outfits} outfits.`);
  const pieces = [];
  for (const raw of Array.isArray(input.pieces) ? input.pieces : []) {
    if (!isRecord(raw)) fail("Each saved piece must be an object.");
    checkId(raw.id);
    if (!SLOT_IDS.has(raw.slot)) fail(`Slot ${JSON.stringify(raw.slot)} is not valid.`);
    const piece = parsePiece(raw.item);
    if (!piece) fail("A saved piece needs a name.");
    pieces.push({ id: raw.id, slot: raw.slot, item: piece.item });
  }
  if (pieces.length > LIMITS.savedPieces) fail(`A wardrobe can keep at most ${LIMITS.savedPieces} pieces.`);
  return { schemaVersion: 1, outfits, pieces };
}

export function findOutfit(wardrobe, key) {
  const wanted = clean(key).toLowerCase();
  if (!wanted) return null;
  return wardrobe?.outfits?.find((outfit) => outfit.id === key || outfit.name.toLowerCase() === wanted) ?? null;
}

/** A stored form: a card item id, or "" for the usual self. Undefined when none was ever stored. */
const formOf = (raw) => (raw === "" || (typeof raw === "string" && CARD_ITEM_ID.test(raw)) ? raw : undefined);

/** The form an agent change names: a form's id, "" for the usual self, or undefined when it names nothing on the card. */
export function readFormChange(wardrobe, value) {
  const forms = Array.isArray(wardrobe?.forms) ? wardrobe.forms : [];
  if (!forms.length || value === undefined) return undefined;
  if (value === null) return "";
  const wanted = clean(value).toLowerCase();
  if (!wanted) return undefined;
  return forms.find((form) => form.name.toLowerCase() === wanted)?.id ?? (wanted === "none" ? "" : undefined);
}

/** The wardrobe as the agent reads it, or null when there is nothing saved. */
export function wardrobeContext(wardrobe) {
  const forms = Array.isArray(wardrobe?.forms) ? wardrobe.forms : [];
  if (!wardrobe || (wardrobe.outfits.length === 0 && wardrobe.pieces.length === 0 && forms.length === 0)) return null;
  const outfits = {};
  // One line each, so a full wardrobe stays cheap. The worn outfit's whole text goes in as "previousOutfit" to be sorted.
  for (const outfit of wardrobe.outfits) outfits[outfit.name] = clip(clean(outfit.summary) || recipeText(outfit) || clean(outfit.text), LIMITS.outfitLine) || "No description";
  const pieces = {};
  for (const piece of wardrobe.pieces) (pieces[piece.slot] ??= []).push(piece.item);
  const context = {};
  if (wardrobe.outfits.length) context.outfits = outfits;
  const fallback = wardrobe.outfits.find((outfit) => outfit.isDefault);
  if (fallback) context.default = fallback.name;
  const worn = wardrobe.outfits.find((outfit) => outfit.worn);
  if (worn) context.cardWears = worn.name;
  if (wardrobe.pieces.length) context.pieces = pieces;
  if (forms.length) context.forms = Object.fromEntries(forms.map((form) => [form.name, clean(form.summary) || "No description"]));
  if (forms.length) context.currentForm = wardrobe.form || "none";
  return context;
}

/** Whether a saved outfit lists its pieces by slot. A card outfit nobody has sorted yet has only its text. */
export const hasRecipe = (outfit) => SLOTS.some(({ id }) => outfit?.slots?.[id]?.length);

/** A saved outfit's pieces as one line, by slot: "top: White shirt; footwear: Boots". */
export function recipeText(outfit) {
  return SLOTS.filter(({ id }) => outfit.slots[id]?.length)
    .map(({ id }) => `${id}: ${outfit.slots[id].map((piece) => piece.item).join(", ")}`)
    .join("; ");
}

// ── The card's own wardrobe (Marinara 2.5.4): its outfits are the saved outfits; this tracker keeps their slots ──

/** Our name for a card item: clipped to the outfit-name limit and unique, ignoring case. */
function uniqueName(name, taken, fallback = "Outfit") {
  const base = clean(name).slice(0, LIMITS.outfitName) || fallback;
  let candidate = base;
  for (let number = 2; taken.has(candidate.toLowerCase()); number += 1) {
    const suffix = ` (${number})`;
    candidate = `${base.slice(0, LIMITS.outfitName - suffix.length)}${suffix}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** A card item's text: its description, else its summary. */
const itemText = (item) => clean(item?.description) || clean(item?.summary);

/** A short mark of a text, to notice when a card outfit's description has changed since it was sorted. */
function textMark(text) {
  let mark = 5381;
  for (const character of text) mark = ((mark * 33) ^ character.codePointAt(0)) >>> 0;
  return `${mark.toString(36)}-${text.length.toString(36)}`;
}

/**
 * The pieces kept for a card outfit, while they still go with its text. Text written in the card editor since makes
 * them out of date, and so does a long one sorted before 0.2.2, which only read its first 300 characters: the outfit
 * then counts as not sorted yet. Text this tracker wrote from the pieces always matches.
 */
function keptPieces(outfit, item) {
  if (!hasRecipe(outfit)) return { slots: {} };
  const text = itemText(item);
  const from = textMark(text);
  const current = outfit.from ? outfit.from === from : !outfit.cardItemId || text.length <= 300;
  return current || text === clean(cardItemFields(outfit).description) ? { slots: outfit.slots, from } : { slots: {} };
}

/**
 * Line our wardrobe up with the card's items: the card decides which outfits exist, their names and the default; our
 * record keeps each one's slots. Our outfits the card doesn't have yet come back in "toAdd" (and stay in the list so
 * nothing is lost before they are added). A card outfit with the same name as one of ours is linked to it.
 */
export function syncCardWardrobe(wardrobe, items, newId) {
  const ours = normalizeWardrobe(wardrobe);
  const cardOutfits = (Array.isArray(items) ? items : []).filter((item) => item?.kind === "outfit" && typeof item.id === "string" && CARD_ITEM_ID.test(item.id));
  const byItem = new Map(ours.outfits.filter((outfit) => outfit.cardItemId).map((outfit) => [outfit.cardItemId, outfit]));
  const unlinked = ours.outfits.filter((outfit) => !outfit.cardItemId);
  const taken = new Set();
  const outfits = [];
  const usedIds = new Set();
  for (const item of cardOutfits.slice(0, LIMITS.outfits)) {
    let mine = byItem.get(item.id);
    if (!mine) {
      const index = unlinked.findIndex((outfit) => outfit.name.toLowerCase() === clean(item.name).toLowerCase());
      if (index >= 0) [mine] = unlinked.splice(index, 1);
    }
    let id = mine?.id;
    if (!id || usedIds.has(id)) id = newId();
    usedIds.add(id);
    outfits.push({ id, name: uniqueName(item.name, taken), ...keptPieces(mine, item), ...(mine?.picked ? { picked: mine.picked } : {}), isDefault: item.default === true, cardItemId: item.id });
  }
  const toAdd = [];
  for (const outfit of unlinked) {
    if (outfits.length >= LIMITS.outfits) break;
    const kept = { ...outfit, name: uniqueName(outfit.name, taken), isDefault: outfit.isDefault && !outfits.some((other) => other.isDefault) };
    outfits.push(kept);
    toAdd.push(kept);
  }
  const next = normalizeWardrobe({ ...ours, outfits });
  return { wardrobe: next, toAdd, changed: JSON.stringify(next) !== JSON.stringify(ours) };
}

/** The card item fields for one of our outfits: its pieces as the description, its composed outfit as the summary. */
export function cardItemFields(outfit) {
  const slots = normalizeSlots(Object.fromEntries(SLOTS.map(({ id }) => [id, { pieces: outfit.slots?.[id] ?? [] }])));
  const description = SLOTS.filter(({ id }) => slots[id].pieces.length)
    .map(({ id, label }) => `${label}: ${slots[id].pieces.map((piece) => piece.item).join(", ")}.`)
    .join(" ");
  return { name: outfit.name, description: description || outfit.name, summary: composeOutfit(slots).slice(0, 120) };
}

/**
 * Our wardrobe with what the card adds for display and for the agent: each outfit's card text and picture count,
 * which one this chat wears, and the card's Forms. Nothing here is stored.
 */
export function cardWardrobeView(wardrobe, items, active) {
  const byId = new Map((Array.isArray(items) ? items : []).map((item) => [item?.id, item]));
  const text = (item) => clip(itemText(item), LIMITS.outfit);
  const wornId = active?.outfit?.id ?? null;
  const outfits = wardrobe.outfits.map((outfit) => {
    const item = outfit.cardItemId ? byId.get(outfit.cardItemId) : null;
    if (!item) return outfit;
    return { ...outfit, from: textMark(itemText(item)), text: text(item), summary: clean(item.summary).slice(0, 120), pictures: Array.isArray(item.pictures) ? item.pictures.length : 0, worn: item.id === wornId };
  });
  const formNames = new Set();
  const forms = (Array.isArray(items) ? items : [])
    .filter((item) => item?.kind === "form" && typeof item.id === "string" && CARD_ITEM_ID.test(item.id))
    .map((item) => ({ id: item.id, name: uniqueName(item.name, formNames, "Form"), summary: clean(item.summary) || clip(text(item), 120), pictures: Array.isArray(item.pictures) ? item.pictures.length : 0 }));
  const form = forms.find((entry) => entry.id === active?.form?.id);
  const wornItem = wornId ? byId.get(wornId) : null;
  return {
    ...wardrobe,
    outfits,
    card: true,
    forms,
    form: form?.name ?? "",
    formId: active ? form?.id ?? "" : undefined,
    wornText: wornItem ? text(wornItem) : "",
    wornIsDefault: active?.outfitIsDefault === true,
  };
}

/** A card outfit's own text, or its name when the card says nothing about it. */
const outfitText = (outfit) => clean(outfit?.text) || outfit?.name || "";

/** The outfit text the agent was given to sort: the line kept on the row, else the card's worn outfit when nothing is on. */
const textToSort = (row, wardrobe) => row.previous || (hasPieces(row.slots) ? "" : clean(wardrobe?.wornText));

/** Whether a text names this piece: most of the piece's words are in it. */
function names(text, item) {
  const within = text.toLowerCase();
  const words = (item.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 || /[^\u0000-\u024f]/u.test(word));
  return words.filter((word) => within.includes(word)).length * 2 > words.length;
}

const wordsIn = (text) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => word.replace(/(?<=[^s])s$/u, ""));

/** The garment a piece is: the last word before its details. "Black leather gloves, lined" is a glove. */
const garmentOf = (item) => wordsIn(item.split(/[,(;]|\s(?:with|in|of|and|that|under|over|tucked)\s/iu).find((part) => part.trim()) ?? "").at(-1) ?? "";

/** Whether two names are for the same kind of garment, so a black leather belt is never taken for black leather gloves. */
const sameGarment = (left, right) => wordsIn(right).includes(garmentOf(left)) || wordsIn(left).includes(garmentOf(right));
const alike = (left, right) => left.toLowerCase() === right.toLowerCase() || (sameGarment(left, right) && (names(left, right) || names(right, left)));

/**
 * A slot written along with "wear" for an outfit whose pieces are known. The agent sees one line per saved outfit, so
 * clothes left somewhere join the outfit's own pieces, and a vaguer name for one of those pieces is ignored. Another
 * piece of the same kind takes that one's place. A different kind replaces the slot, but joins the accessories.
 */
function writtenWithWear(put, written, slotId) {
  const has = (list, item) => list.some((piece) => piece.item.toLowerCase() === item.toLowerCase());
  const extra = written.filter((piece) => piece.state === "off" || has(put, piece.item) || !put.some((own) => alike(own.item, piece.item)));
  const fresh = extra.filter((piece) => piece.state !== "off" && !has(put, piece.item));
  const swapped = put.filter((own) => fresh.some((piece) => sameGarment(own.item, piece.item)));
  if (fresh.length && !swapped.length && slotId !== "accessories") return extra;
  return [...put.filter((piece) => !has(extra, piece.item) && !swapped.includes(piece)), ...extra].slice(0, LIMITS.pieces);
}

/**
 * Whether a reply that filled "count" slots left out most of a text that names several clothes, because the newest
 * messages touched only one of them. The text is then kept for another turn, once.
 */
const keptTooLittle = (text, count) => count === 1 && !text.includes(" Now: ") && text.split(/[.;,]\s+|\sand\s/u).filter(Boolean).length > 2;

/** Text that offers a choice: "white or blue shirt", "one of five ties". Not "a slit on either side" or "an inch or so". */
const OFFERS_CHOICE = /\s\/\s|\bor\b(?!\s+(?:so|two)\b)|\b(?:one|any) of (?:two|three|four|five|six|seven|eight|nine|ten|several|\d+)\b/iu;

/**
 * The pieces to save with a card outfit when its text was sorted into slots on this turn, or null. Only pieces the text
 * names are saved. When something else is worn as well, the story changed the clothes on the same turn, so nothing is.
 */
function learnedSlots(shown, wardrobe, wore, slots) {
  if (!shown || !isSorted(slots)) return null;
  const outfit = (wardrobe?.outfits ?? [])
    .filter((entry) => entry.cardItemId && !hasRecipe(entry) && clean(entry.text) && shown.startsWith(clean(entry.text)) && (!wore || wore.id === entry.id))
    .sort((left, right) => right.text.length - left.text.length)[0];
  if (!outfit) return null;
  const recipe = {};
  for (const { id } of SLOTS) {
    if (slots[id].off) continue;
    if (slots[id].locked && slots[id].pieces.length) return null;
    const options = slots[id].pieces.flatMap((piece) => choicesOf(piece.item));
    // A piece written next to the choice only says which option is on.
    const own = slots[id].pieces.filter((piece) => names(outfit.text, piece.item) && (choicesOf(piece.item).length || !optionNamed(options, [piece.item])));
    if (id !== "accessories" && slots[id].pieces.some((piece) => !names(shown, piece.item))) return null;
    if (own.length) recipe[id] = own.map((piece) => ({ item: piece.item, state: "on", where: "" }));
  }
  // The text offers a choice the slots don't show: saving them would fix the option picked today.
  if (OFFERS_CHOICE.test(outfit.text) && !Object.values(recipe).some(hasChoice)) return null;
  return Object.keys(recipe).length ? { outfitId: outfit.id, from: outfit.from, slots: recipe } : null;
}

// ── Choices: one saved piece that stands for several, such as "White shirt / Light blue shirt" ──

/** The options of a piece that offers a choice, or an empty list for an ordinary piece. "black/white scarf" is one piece. */
function choicesOf(item) {
  const options = item.split(/\s+\/\s+/u).map(clean).filter(Boolean);
  return options.length > 1 ? options : [];
}

const hasChoice = (pieces) => pieces.some((piece) => choicesOf(piece.item).length > 0);
/** An option that means wearing none of them, such as "No tie". "No-show socks" are socks. */
const NO_PIECE = /^(?:none$|nothing$|no\s)/iu;
const sameItem = (left, right) => left.toLowerCase() === right.toLowerCase();
const itemsOn = (pieces) => pieces.filter((piece) => piece.state !== "off").map((piece) => piece.item);

/** The option that one of these items names, or null when none does or it isn't clear which. */
function optionNamed(options, items) {
  const exact = options.find((option) => items.some((item) => sameItem(option, item)));
  if (exact) return exact;
  const near = options.filter((option) => items.some((item) => alike(option, item)));
  return near.length === 1 ? near[0] : null;
}

/**
 * Pieces with every choice settled to one option: the one another piece in the slot or a list in "shown" names, else
 * one at random that isn't in "avoid". Returns the pieces and the options taken.
 */
function settlePieces(pieces, { shown = [], avoid = [], random = Math.random } = {}) {
  const plain = pieces.filter((piece) => !choicesOf(piece.item).length).map((piece) => piece.item);
  const settled = [];
  const picked = [];
  for (const piece of pieces) {
    const options = choicesOf(piece.item);
    if (!options.length) {
      settled.push(piece);
      continue;
    }
    let option = null;
    for (const items of [plain, ...shown]) option ??= optionNamed(options, items);
    if (!option) {
      const fresh = options.filter((entry) => !avoid.some((item) => sameItem(entry, item)));
      const pool = fresh.length ? fresh : options;
      option = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
    }
    picked.push(option);
    if (!NO_PIECE.test(option) && !plain.some((item) => alike(item, option))) settled.push({ ...piece, item: option });
  }
  return { pieces: settled, picked };
}

/** Whether most of an outfit is on now, so putting it on again isn't a fresh start. */
function isOn(outfit, slots) {
  let total = 0;
  let on = 0;
  for (const { id } of SLOTS) {
    if (slots[id].off) continue;
    const items = itemsOn(slots[id].pieces);
    for (const piece of outfit.slots?.[id] ?? []) {
      const options = choicesOf(piece.item);
      const wears = options.length ? optionNamed(options, items) !== null : items.some((item) => alike(item, piece.item));
      // "No tie" leaves nothing to see, so it says nothing either way.
      if (!wears && options.some((option) => NO_PIECE.test(option))) continue;
      total += 1;
      if (wears) on += 1;
    }
  }
  return on * 2 > total;
}

/**
 * A saved outfit ready to put on: each choice settled to what "written" names, else to what is on (or was picked) when
 * the outfit is already worn, else to a random option other than last time's. "again" is the author asking for another pick.
 */
export function settleOutfit(outfit, slots, { written = null, again = false, random = Math.random } = {}) {
  const worn = !again && isOn(outfit, slots);
  const chosen = {};
  const picked = [];
  for (const { id } of SLOTS) {
    const said = isRecord(written) ? itemsOn(parsePieces(written[id])) : [];
    const now = itemsOn(slots[id].pieces);
    const result = settlePieces(outfit.slots?.[id] ?? [], { shown: worn ? [said, now, outfit.picked ?? []] : [said], avoid: [...(outfit.picked ?? []), ...(again ? now : [])], random });
    if (result.pieces.length) chosen[id] = result.pieces;
    picked.push(...result.picked);
  }
  return picked.length ? { outfit: { ...outfit, slots: chosen }, picked } : { outfit, picked };
}

/** Slots with any choice settled. Returns the same object when there is none. */
function settleSlots(slots, { locked = false, random = Math.random } = {}) {
  const picked = [];
  let next = slots;
  for (const { id } of SLOTS) {
    if (!hasChoice(slots[id].pieces) || (slots[id].locked && !locked)) continue;
    const result = settlePieces(slots[id].pieces, { random });
    next = { ...next, [id]: { ...slots[id], pieces: result.pieces } };
    picked.push(...result.picked);
  }
  return { slots: next, picked };
}

/** Rows with a choice the author typed into the outfit settled, for the main model. The same rows when there is none. */
export function settleRows(rows, random = Math.random) {
  const row = rows.find((entry) => entry.id === "outfit");
  if (!row) return rows;
  const { slots } = settleSlots(row.slots, { locked: true, random });
  return slots === row.slots ? rows : rows.map((entry) => (entry === row ? outfitRow(slots, row.previous) : entry));
}

/**
 * Slots saved over an outfit that offers choices: a piece that is one of the options keeps the whole choice, so saving
 * what is worn now doesn't fix the shirt that happened to be picked.
 */
export function keepChoices(outfit, slots) {
  const next = { ...slots };
  for (const { id } of SLOTS) {
    for (const choice of (outfit?.slots?.[id] ?? []).filter((piece) => choicesOf(piece.item).length)) {
      const pieces = next[id] ?? [];
      const options = choicesOf(choice.item);
      // The author wrote this choice anew: theirs stands.
      if (pieces.some((piece) => choicesOf(piece.item).some((entry) => options.some((other) => sameItem(entry, other))))) continue;
      const option = optionNamed(options, pieces.filter((piece) => !choicesOf(piece.item).length).map((piece) => piece.item));
      const skipped = !option && options.some((entry) => NO_PIECE.test(entry) && (outfit.picked ?? []).some((item) => sameItem(item, entry)));
      if (option) {
        const index = pieces.findIndex((piece) => !choicesOf(piece.item).length && optionNamed([option], [piece.item]));
        next[id] = pieces.map((piece, position) => (position === index ? { ...piece, item: choice.item } : piece));
      } else if (skipped) next[id] = [...pieces, choice].slice(0, LIMITS.pieces);
    }
  }
  return next;
}

/** The saved outfits as edited in the panel, with the choices of each outfit kept (see keepChoices). */
export function withChoices(stored, outfits) {
  const before = new Map((stored?.outfits ?? []).map((outfit) => [outfit.id, outfit]));
  return outfits.map((outfit) => ({ ...outfit, slots: keepChoices(before.get(outfit.id), outfit.slots) }));
}

/**
 * Put on a saved outfit: in every open slot its pieces replace what is worn. Pieces left somewhere stay, and
 * accessories the outfit doesn't name are kept. Locked and turned-off slots don't change.
 */
export function wearOutfit(slots, outfit, wardrobe = null) {
  const next = structuredClone(slots);
  // Two saved suits may differ only in their tie, so every outfit that could be the one coming off counts.
  const leaving = (wardrobe?.outfits ?? []).filter((entry) => entry.id !== outfit?.id && hasRecipe(entry) && isOn(entry, slots));
  const offered = (wardrobe?.outfits ?? []).find((entry) => entry.id === outfit?.id);
  const goesWith = [...leaving, outfit, offered].flatMap((entry) => entry?.slots?.accessories ?? []).flatMap((piece) => [piece.item, ...choicesOf(piece.item)]);
  for (const { id } of SLOTS) {
    const slot = next[id];
    if (slot.locked || slot.off) continue;
    const pieces = (outfit?.slots?.[id] ?? []).map((piece) => ({ ...piece, state: "on", where: "" }));
    // A watch or glasses stay on through a change of clothes. What came with the outfit taken off, such as its tie, goes.
    const kept = (piece) => id === "accessories" && piece.state !== "off" && !goesWith.some((item) => alike(item, piece.item));
    const leftBehind = slot.pieces.filter((piece) => (piece.state === "off" && piece.where) || kept(piece));
    slot.pieces = [...pieces, ...leftBehind].slice(0, LIMITS.pieces);
  }
  return next;
}

/**
 * Put on a card outfit that has only its text. Every slot that may change is emptied, so the text waits as the one-line
 * outfit; accessories still on and pieces left somewhere join the text, so they are there when it is sorted. "written" is
 * what the agent wrote along with it: the agent hasn't seen the text yet, so only clothes the text doesn't name count.
 */
function wearUnsorted(slots, outfit, { written = null, wardrobe = null } = {}) {
  const next = wearOutfit(slots, outfit, wardrobe);
  const rest = emptySlots();
  for (const { id } of SLOTS) {
    if (next[id].locked || next[id].off) continue;
    const extra = isRecord(written) ? parsePieces(written[id]).filter((piece) => (piece.state === "off" ? piece.where : !(names(outfitText(outfit), piece.item) && wordsIn(outfitText(outfit)).includes(garmentOf(piece.item))))) : [];
    rest[id].pieces = [...next[id].pieces.filter((piece) => !extra.some((other) => other.item.toLowerCase() === piece.item.toLowerCase())), ...extra];
    next[id].pieces = [];
  }
  const kept = composeOutfit(rest);
  return { slots: next, previous: [outfitText(outfit), kept ? `Also: ${kept}` : ""].filter(Boolean).join(" ") };
}

/** Put a saved outfit on in a person's rows. Returns new rows. A card outfit not sorted into slots yet goes in as one line. */
export function wearInRows(rows, outfit, wardrobe = null) {
  const put = (row) => {
    if (hasRecipe(outfit)) return outfitRow(wearOutfit(row.slots, outfit, wardrobe), row.previous);
    const { slots, previous } = wearUnsorted(row.slots, outfit, { wardrobe });
    return outfitRow(slots, previous);
  };
  return withAgentRows(rows)
    .map((row) => (row.id === "outfit" ? put(row) : row))
    .filter(keepRow);
}

/** Empty tracker rows aren't stored, so a person's record stays small. */
const keepRow = (row) => row.owner === "user" || row.locked || Boolean(row.value) || Boolean(row.bars) || (row.id === "outfit" && (hasPieces(row.slots) || Boolean(row.previous) || SLOTS.some(({ id }) => row.slots[id].off || row.slots[id].locked)));

/**
 * Apply one person's agent changes to their rows. Only tracker keys are accepted; locked rows and slots, and rows the
 * author turned off, are skipped. "wear" names a wardrobe outfit and is applied before "outfit" changes.
 */
export function applyPersonUpdates(rows, updates, { wardrobe = null, off = new Set(), random = Math.random } = {}) {
  const next = withAgentRows(rows).map((row) => ({ ...row }));
  let changed = 0;
  let skippedLocked = 0;
  let wore = null;
  let learned = null;
  if (!isRecord(updates)) return { rows: next.filter(keepRow), changed, skippedLocked, wore, learned };
  for (const [key, raw] of Object.entries(updates)) {
    if (!AGENT_ROW_IDS.has(key) || key === "outfit" || off.has(key)) continue;
    if (key === "rest") {
      const row = restOf(next);
      const bars = row.bars ? tellBars(row.bars, readReport(raw)) : null;
      if (bars && JSON.stringify(bars) !== JSON.stringify(row.bars)) {
        row.bars = bars;
        changed += 1;
      }
      continue;
    }
    if (typeof raw !== "string") continue;
    let value = (key === "condition" ? withoutRest(raw) : raw).trim().slice(0, key === "thoughts" ? LIMITS.thoughts : LIMITS.value);
    if (NOT_ESTABLISHED.test(value)) value = "";
    const existing = next.find((row) => row.id === key);
    if (existing.locked) {
      skippedLocked += 1;
      continue;
    }
    if (existing.value === value) continue;
    existing.value = value;
    changed += 1;
  }
  if (!off.has("outfit")) {
    const index = next.findIndex((row) => row.id === "outfit");
    const current = next[index];
    let slots = structuredClone(current.slots);
    let previous = current.previous;
    let written = updates.outfit;
    let picked = [];
    const shown = textToSort(current, wardrobe);
    const outfit = typeof updates.wear === "string" ? findOutfit(wardrobe, updates.wear) : null;
    if (outfit) {
      if (hasRecipe(outfit)) {
        const settled = settleOutfit(outfit, slots, { written, random });
        slots = wearOutfit(slots, settled.outfit, wardrobe);
        picked = settled.picked;
      } else if (shown.startsWith(outfitText(outfit))) slots = wearOutfit(slots, outfit, wardrobe); // The agent had its text, so its slots sort it now.
      else {
        // The agent has only seen one line of it: the whole text goes on now and is sorted into slots on the next turn.
        ({ slots, previous } = wearUnsorted(slots, outfit, { written, wardrobe }));
        written = null;
      }
      wore = outfit;
    }
    const before = slots;
    slots = structuredClone(slots);
    const filled = [];
    if (isRecord(written)) {
      for (const [slotId, raw] of Object.entries(written)) {
        if (!SLOT_IDS.has(slotId) || slots[slotId].off) continue;
        if (slots[slotId].locked) {
          skippedLocked += 1;
          continue;
        }
        const pieces = parsePieces(raw);
        // Clothes don't vanish: a piece taken off stays in its slot as off. An empty list for a slot that has pieces is
        // a model dropping what the newest messages didn't mention, so it is ignored. The author can still clear one.
        if (pieces.length === 0 && slots[slotId].pieces.length > 0) continue;
        slots[slotId].pieces = wore && hasRecipe(wore) ? writtenWithWear(slots[slotId].pieces, pieces, slotId) : pieces;
        if (pieces.length) filled.push(slotId);
      }
    }
    if (shown && !(wore && hasRecipe(wore)) && keptTooLittle(shown, filled.length)) {
      const only = emptySlots();
      for (const slotId of filled) only[slotId].pieces = slots[slotId].pieces;
      previous = `${shown}${/[.!?…]$/u.test(shown) ? "" : "."} Now: ${composeOutfit(only)}`;
      slots = before;
    }
    learned = learnedSlots(shown, wardrobe, wore, slots);
    const settled = settleSlots(slots, { random });
    slots = settled.slots;
    picked.push(...settled.picked);
    // Next time the outfit goes on, another option is picked.
    if (picked.length && (learned || wore)) learned = { outfitId: wore?.id, ...learned, picked };
    if (JSON.stringify(slots) !== JSON.stringify(current.slots) || previous !== current.previous) {
      next[index] = outfitRow(slots, previous);
      changed += 1;
    }
  }
  return { rows: next.filter(keepRow), changed, skippedLocked, wore, learned };
}

/** Rows with "text" kept as the outfit's one-line previous value, when the outfit has no pieces and none kept yet. */
export function seedPreviousOutfit(rows, text) {
  const value = clean(text).slice(0, LIMITS.outfit);
  if (!value) return rows;
  const current = outfitOf(rows);
  if (current && (current.locked || hasPieces(current.slots) || current.previous)) return rows;
  const slots = current ? current.slots : emptySlots();
  const next = rows.filter((row) => row.id !== "outfit");
  next.push(outfitRow(slots, value));
  return next.sort((left, right) => rowOrder(left) - rowOrder(right));
}

// ── Remembered NPCs, one list per story ──

export function emptyMemory() {
  return { schemaVersion: 1, people: [] };
}

export function normalizeMemory(input) {
  if (!isRecord(input)) return emptyMemory();
  const people = [];
  const seen = new Set();
  for (const raw of Array.isArray(input.people) ? input.people : []) {
    if (!isRecord(raw) || typeof raw.key !== "string" || !raw.key.startsWith("npc:") || !isPersonKey(raw.key)) continue;
    if (seen.has(raw.key)) continue;
    seen.add(raw.key);
    people.push({
      key: raw.key,
      name: clean(raw.name).slice(0, LIMITS.name) || "Someone",
      looks: known(raw.looks).slice(0, LIMITS.looks),
      outfit: known(raw.outfit).slice(0, LIMITS.value),
      nativeIds: (Array.isArray(raw.nativeIds) ? raw.nativeIds : []).filter((id) => typeof id === "string" && id && id.length <= 128).slice(0, 5),
      ...(safePath(raw.avatarPath) ? { avatarPath: safePath(raw.avatarPath) } : {}),
      lastSeen: typeof raw.lastSeen === "string" ? raw.lastSeen.slice(0, 40) : "",
    });
  }
  people.sort((left, right) => right.lastSeen.localeCompare(left.lastSeen));
  return { schemaVersion: 1, people: people.slice(0, LIMITS.remembered) };
}

/** Merge what a turn learned about NPCs. Looks change only when given; an empty value never erases them. */
export function mergeMemory(memory, changes, now = new Date().toISOString()) {
  const people = normalizeMemory(memory).people.map((entry) => ({ ...entry }));
  for (const change of changes) {
    if (!change?.key?.startsWith("npc:")) continue;
    let entry = people.find((person) => person.key === change.key);
    if (!entry) {
      entry = { key: change.key, name: clean(change.name).slice(0, LIMITS.name) || "Someone", looks: "", outfit: "", nativeIds: [], lastSeen: "" };
      people.push(entry);
    }
    if (clean(change.name)) entry.name = clean(change.name).slice(0, LIMITS.name);
    if (known(change.looks)) entry.looks = known(change.looks).slice(0, LIMITS.looks);
    if (known(change.outfit)) entry.outfit = known(change.outfit).slice(0, LIMITS.value);
    if (change.nativeId && !entry.nativeIds.includes(change.nativeId)) entry.nativeIds = [change.nativeId, ...entry.nativeIds].slice(0, 5);
    if (safePath(change.avatarPath)) entry.avatarPath = safePath(change.avatarPath);
    if (change.seen !== false) entry.lastSeen = now;
  }
  return normalizeMemory({ people });
}

// ── The roster of a turn ──

/**
 * Everyone the agent may write this turn, in a fixed order: the chat's card characters, then NPCs the chat already
 * tracks, then NPCs the built-in tracker lists, then NPCs the story remembers. Each gets a short ref ("c1", "n1"), so
 * the agent never has to spell names. Prepare and finalize build it from the same inputs, so the refs match.
 *
 * `native` is the built-in Character Tracker's present list from the turn before (empty when it isn't in the chat).
 * When it has anyone, it decides who is here; otherwise card characters count as here unless the tracker saw them
 * leave, and NPCs are here as last saved.
 */
export function buildRoster({ people = [], cards = [], native = [], memory = emptyMemory() } = {}) {
  const roster = [];
  const byKey = new Map();
  const nativeList = (Array.isArray(native) ? native : []).filter((entry) => isRecord(entry) && clean(entry.name));
  const nativeKnown = nativeList.length > 0;
  const nativeByCard = new Map(nativeList.filter((entry) => typeof entry.characterId === "string").map((entry) => [entry.characterId.trim().toLowerCase(), entry]));
  const cardIdSet = new Set(cards.map((card) => (typeof card?.id === "string" ? card.id.trim().toLowerCase() : "")).filter(Boolean));
  // The built-in tracker keys card rows by card id; a row it hasn't handed over yet may only carry the card's name.
  const nativeForCard = (card) =>
    nativeByCard.get(card.id.trim().toLowerCase()) ??
    nativeList.find((entry) => !cardIdSet.has(String(entry.characterId ?? "").trim().toLowerCase()) && clean(entry.name).toLowerCase() === clean(card.name).toLowerCase());
  const claimedNative = new Set();
  const remembered = normalizeMemory(memory).people;
  const add = (entry) => {
    if (byKey.has(entry.key) || roster.length >= LIMITS.people + LIMITS.rememberedForAgent) return;
    byKey.set(entry.key, entry);
    roster.push(entry);
  };
  const saved = new Map(people.map((person) => [person.key, person]));
  const nativeFor = (person) =>
    nativeList.find((entry) => (person.nativeId && entry.characterId === person.nativeId) || npcKey(entry.name) === person.key);

  for (const card of cards) {
    if (typeof card?.id !== "string" || !card.id) continue;
    const key = cardKey(card.id);
    const person = saved.get(key);
    const nativeEntry = nativeForCard(card);
    if (nativeEntry) claimedNative.add(nativeEntry);
    add({
      key,
      kind: "card",
      characterId: card.id,
      name: clean(card.name) || person?.name || clean(nativeEntry?.name) || "Character",
      here: nativeKnown ? Boolean(nativeEntry) : person ? person.here : true,
      nativeId: card.id,
      rows: person?.rows ?? [],
      ...(person?.worn ? { worn: person.worn } : {}),
      ...(person?.form !== undefined ? { form: person.form } : {}),
      native: nativeEntry ?? null,
      saved: Boolean(person),
    });
  }
  for (const person of people) {
    if (person.kind !== "npc") continue;
    const nativeEntry = nativeFor(person);
    add({
      ...person,
      here: nativeKnown ? Boolean(nativeEntry) : person.here,
      nativeId: nativeEntry?.characterId || person.nativeId,
      native: nativeEntry ?? null,
      saved: true,
    });
  }
  for (const entry of nativeList) {
    if (claimedNative.has(entry) || cardIdSet.has(String(entry.characterId ?? "").trim().toLowerCase())) continue;
    const memoryEntry = remembered.find((person) => (entry.characterId && person.nativeIds.includes(entry.characterId)) || person.key === npcKey(entry.name));
    const key = memoryEntry?.key ?? npcKey(entry.name);
    if (byKey.has(key)) continue;
    add({ key, kind: "npc", name: clean(entry.name).slice(0, LIMITS.name), here: true, nativeId: entry.characterId || "", rows: [], native: entry, saved: false });
  }
  for (const entry of remembered.slice(0, LIMITS.rememberedForAgent)) {
    if (byKey.has(entry.key)) continue;
    add({ key: entry.key, kind: "npc", name: entry.name, here: false, nativeId: entry.nativeIds[0] || "", rows: [], native: null, saved: false });
  }
  let cardRef = 0;
  let npcRef = 0;
  for (const entry of roster) entry.ref = entry.kind === "card" ? `c${(cardRef += 1)}` : `n${(npcRef += 1)}`;
  for (const entry of roster) {
    if (entry.kind !== "npc") continue;
    const memoryEntry = remembered.find((person) => person.key === entry.key);
    entry.looks = memoryEntry?.looks || "";
    entry.lastOutfit = memoryEntry?.outfit || "";
    entry.avatarPath = entry.avatarPath || safePath(entry.native?.avatarPath) || memoryEntry?.avatarPath || "";
  }
  return roster;
}

/**
 * The JSON the agent reads. People in the scene get their rows, locks, author rows and wardrobe; people who aren't
 * get only a name, so the agent can bring them back by ref. Rows the author turned off are left out.
 */
export function agentContext(roster, { settings, wardrobes = new Map(), cardText = new Map() } = {}) {
  const here = {};
  const away = {};
  for (const entry of roster) {
    if (!entry.here) {
      away[entry.ref] = entry.kind === "npc" ? `${entry.name} (NPC)` : entry.name;
      continue;
    }
    const off = offRowsFor(settings, entry.kind);
    const own = {};
    const locked = [];
    const authorRows = [];
    let previousOutfit = "";
    for (const row of withAgentRows(entry.rows, off)) {
      if (row.id === "outfit") {
        own.outfit = {};
        for (const { id } of SLOTS) {
          const slot = row.slots[id];
          if (slot.off) continue;
          own.outfit[id] = slot.pieces.map(pieceText);
          if (slot.locked) locked.push(id);
        }
        previousOutfit = row.previous;
        if (!hasPieces(row.slots) && !previousOutfit) previousOutfit = (entry.kind === "card" && clean(wardrobes.get(entry.characterId)?.wornText)) || known(entry.native?.outfit);
      } else if (row.id === "rest") {
        own.rest = { counted: reportedText(row.bars) };
      } else if (row.owner === "agent") {
        own[row.id] = row.value || "Not established";
        if (row.locked) locked.push(row.id);
      } else if (row.value) authorRows.push({ label: row.label, value: row.value });
    }
    const person = { name: entry.name, kind: entry.kind === "npc" ? "NPC" : "character", rows: own };
    if (locked.length) person.locked = locked;
    if (authorRows.length) person.authorRows = authorRows;
    if (previousOutfit) person.previousOutfit = previousOutfit;
    if (entry.kind === "npc") {
      person.looks = entry.looks || known(entry.native?.appearance) || "Not established";
      if (!entry.saved && entry.lastOutfit && !previousOutfit) person.lastSeenWearing = entry.lastOutfit;
    }
    if (entry.kind === "card") {
      const closet = wardrobeContext(wardrobes.get(entry.characterId));
      if (closet) person.wardrobe = closet;
      const outfitRowNow = outfitOf(entry.rows);
      const bare = !outfitRowNow || (!hasPieces(outfitRowNow.slots) && !outfitRowNow.previous);
      if (bare && !previousOutfit && !closet?.default && own.outfit && cardText.get(entry.characterId)) {
        person.card = cardText.get(entry.characterId);
      }
    }
    here[entry.ref] = person;
  }
  return { here, ...(Object.keys(away).length ? { notHere: away } : {}) };
}

/**
 * Apply an agent result to a roster. Returns the people to store on this reply, what the story learned about NPCs,
 * and counts. Keys of "people" are refs, or "+Name" for someone new. "left" lists refs who left.
 */
export function applyAgentResult(roster, result, { settings, wardrobes = new Map(), random = Math.random } = {}) {
  if (!isRecord(result)) fail("The tracker result must be a JSON object.", { code: "invalid_agent_result", statusCode: 502 });
  // The card's form in this chat is what the reply starts from, a change made by hand in Chat Settings included.
  const entries = roster.map((entry) => {
    const closet = entry.kind === "card" ? wardrobes.get(entry.characterId) : null;
    return closet?.forms?.length && closet.formId !== undefined ? { ...entry, form: closet.formId } : { ...entry };
  });
  const followCard = normalizeSettings(settings).followCardOutfit;
  const byRef = new Map(entries.map((entry) => [entry.ref, entry]));
  let changed = 0;
  let skippedLocked = 0;
  const looks = new Map();
  const learned = [];
  const updates = isRecord(result.people) ? result.people : {};
  for (const [ref, raw] of Object.entries(updates)) {
    let entry = byRef.get(ref);
    if (!entry && ref.startsWith("+")) {
      const name = clean(ref.slice(1)).slice(0, LIMITS.name);
      if (!name) continue;
      const key = npcKey(name);
      entry = entries.find((candidate) => candidate.key === key || (candidate.kind === "card" && candidate.name.toLowerCase() === name.toLowerCase()));
      if (!entry) {
        if (entries.filter((candidate) => candidate.here || candidate.saved).length >= LIMITS.people) continue;
        entry = { key, kind: "npc", name, here: true, nativeId: "", rows: [], native: null, saved: false, ref };
        entries.push(entry);
      }
    }
    if (!entry || !isRecord(raw)) continue;
    if (!entry.here) {
      entry.here = true;
      changed += 1;
    }
    const closet = entry.kind === "card" ? wardrobes.get(entry.characterId) ?? null : null;
    const applied = applyPersonUpdates(entry.rows, raw, { wardrobe: closet, off: offRowsFor(settings, entry.kind), random });
    entry.rows = applied.rows;
    const form = followCard ? readFormChange(closet, raw.form) : undefined;
    if (form !== undefined && form !== entry.form) {
      entry.form = form;
      changed += 1;
    }
    entry.touched = true;
    if (applied.wore?.cardItemId) entry.worn = applied.wore.cardItemId;
    if (applied.learned) learned.push({ characterId: entry.characterId, ...applied.learned });
    changed += applied.changed;
    skippedLocked += applied.skippedLocked;
    if (entry.kind === "npc" && typeof raw.looks === "string" && known(raw.looks)) looks.set(entry.key, known(raw.looks));
  }
  for (const ref of Array.isArray(result.left) ? result.left : []) {
    const entry = byRef.get(ref);
    if (entry?.here) {
      entry.here = false;
      changed += 1;
    }
  }

  // The built-in tracker's outfit, kept as one line until it is sorted into slots, so it outlasts the built-in
  // tracker clearing its own outfit field.
  for (const entry of entries) {
    if (!entry.here || offRowsFor(settings, entry.kind).has("outfit")) continue;
    const cardWears = entry.kind === "card" ? clean(wardrobes.get(entry.characterId)?.wornText) : "";
    const seeded = seedPreviousOutfit(entry.rows, cardWears || known(entry.native?.outfit));
    if (seeded !== entry.rows) {
      entry.rows = seeded;
      changed += 1;
    }
  }

  const people = entries
    .filter((entry) => entry.kind === "card" || entry.saved || entry.here || entry.touched)
    .slice(0, LIMITS.people)
    .map((entry) =>
      normalizePerson({ key: entry.key, name: entry.name, here: entry.here, nativeId: entry.nativeId, avatarPath: entry.avatarPath, worn: entry.worn, form: entry.form, rows: entry.rows }),
    );
  const memory = entries
    .filter((entry) => entry.kind === "npc" && entry.here)
    .map((entry) => ({
      key: entry.key,
      name: entry.name,
      looks: looks.get(entry.key) || (entry.looks ? "" : known(entry.native?.appearance)),
      outfit: outfitOf(entry.rows)?.value || "",
      nativeId: entry.nativeId,
      avatarPath: entry.avatarPath,
    }));
  return { people, memory, changed, skippedLocked, learned };
}

// ── What the main model reads ──

/** Remembered NPCs named in the given texts (whole words, any case), leaving out the keys given. */
export function mentionedPeople(memory, texts, exclude = new Set()) {
  const text = texts.filter((value) => typeof value === "string").join("\n");
  if (!text) return [];
  return normalizeMemory(memory).people.filter((entry) => {
    if (exclude.has(entry.key) || !(entry.looks || entry.outfit)) return false;
    const escaped = entry.name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(text);
  });
}

const sentence = (value) => clean(value).replace(/[.;\s]+$/u, "");

/**
 * The block the main model reads each turn, or null. `present` is the set of keys in the scene. Thoughts go only to
 * the character who speaks when one card character answers in a chat with several; otherwise everyone's are sent. The
 * same goes for `rest`, what the model hears about sleep and food by person key, such as "worn out: goes quiet".
 */
export function promptBlock({ people = [], rest = new Map(), present, memory = emptyMemory(), mentioned = [], targetIds = [], cardCount = 0, settings, wrapFormat } = {}) {
  const remembered = new Map(normalizeMemory(memory).people.map((entry) => [entry.key, entry]));
  const privateTo = Array.isArray(targetIds) && targetIds.length === 1 && cardCount > 1 ? targetIds[0] : null;
  const blocks = [];
  for (const person of people) {
    if (!present.has(person.key)) continue;
    const off = offRowsFor(settings, person.kind);
    const lines = [];
    if (person.kind === "npc" && remembered.get(person.key)?.looks) lines.push(`Looks: ${sentence(remembered.get(person.key).looks)}`);
    for (const row of person.rows) {
      if (row.owner === "agent" && off.has(row.id)) continue;
      if (row.id === "rest") {
        const text = rest.get(person.key);
        if (text && !(privateTo && person.characterId !== privateTo)) lines.push(`${text[0].toUpperCase()}${text.slice(1)}`);
        continue;
      }
      const value = known(row.value);
      if (!value) continue;
      if (row.id === "thoughts") {
        if (privateTo && person.characterId !== privateTo) continue;
        lines.push(`Thoughts (unspoken): ${value}`);
      } else lines.push(`${row.label}: ${value}`);
    }
    if (lines.length === 0) continue;
    const title = person.kind === "npc" ? `${person.name} (minor character)` : person.name;
    blocks.push(`${title}\n${lines.map((line) => `- ${line}`).join("\n")}`);
  }
  const recall = mentioned
    .filter((entry) => !present.has(entry.key))
    .map((entry) => `- ${entry.name}: ${[entry.looks ? `looks: ${sentence(entry.looks)}` : "", entry.outfit ? `last seen wearing: ${sentence(entry.outfit)}` : ""].filter(Boolean).join("; ")}`);
  if (recall.length) blocks.push(`Remembered from earlier, named just now:\n${recall.join("\n")}`);
  if (blocks.length === 0) return null;
  const heading = "Current physical state of the characters in the scene (keep it consistent). Where it differs from an outfit in a character's description or in the current wardrobe, this is newer and wins:";
  const body = `${heading}\n${blocks.join("\n")}`;
  if (wrapFormat === "markdown") return `## Character state\n${body}`;
  if (wrapFormat === "none") return body;
  return `<character_state>\n${body}\n</character_state>`;
}

/** The text of a card the agent may read for a first outfit: the description, trimmed. */
export function cardExcerpt(card) {
  const description = clean(card?.description);
  if (!description) return "";
  return description.length > LIMITS.cardText ? `${description.slice(0, LIMITS.cardText)}…` : description;
}
