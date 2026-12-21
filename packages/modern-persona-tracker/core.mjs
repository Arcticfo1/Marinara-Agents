// Pure state logic for Modern Persona Tracker. No Engine imports, so it can be tested with plain Node.
//
// One document per chat holds a row set per reply (and one wardrobe document per persona, shared across chats): the key is "<messageId>:<swipeIndex>" of an assistant
// message, or "base" before the first reply. The current rows are the newest reply on the visible path
// that has a saved set, so a new swipe starts from the reply before it, as the Engine's own trackers do.

export const PACKAGE_ID = "modern-persona-tracker";
export const STATE_DOCUMENT_KIND = "modern-persona-tracker-state";
export const WARDROBE_DOCUMENT_KIND = "modern-persona-tracker-wardrobe";
export const STATE_SCHEMA_VERSION = 2;
export const BASE_ANCHOR = "base";

// The persona fields from the original brief. Location stays with World State; work and plans belong in an agenda.
export const AGENT_ROWS = Object.freeze([
  Object.freeze({ id: "outfit", label: "Outfit" }),
  Object.freeze({ id: "condition", label: "Condition" }),
  Object.freeze({ id: "rest", label: "Sleep & food" }),
  Object.freeze({ id: "activity", label: "Doing right now" }),
  Object.freeze({ id: "carrying", label: "Carrying" }),
  Object.freeze({ id: "messages", label: "Unanswered messages" }),
]);
const AGENT_ROW_IDS = new Set(AGENT_ROWS.map((row) => row.id));
// Rows earlier versions wrote. Stored ones are dropped on read instead of failing validation.
const RETIRED_ROW_IDS = new Set(["language"]);

// The outfit row holds clothing slots. Each piece uses Modern Intimacy Tracker's clothing shape (item, state, where),
// so both trackers describe clothes the same way. The row's `value` is the composed text, which other packages read.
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
const AGENT_LABELS = new Map(AGENT_ROWS.map((row) => [row.id, row.label]));

export const LIMITS = Object.freeze({
  rows: 24,
  label: 60,
  value: 600,
  anchors: 400,
  pieces: 6,
  item: 80,
  where: 60,
  outfits: 24,
  savedPieces: 60,
  outfitName: 40,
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
    if (Array.isArray(states[key]?.rows)) return { anchor: key, rows: normalizeRows(states[key].rows), worn: wornOf(states[key]) };
  }
  if (Array.isArray(states[BASE_ANCHOR]?.rows)) {
    return { anchor: BASE_ANCHOR, rows: normalizeRows(states[BASE_ANCHOR].rows), worn: wornOf(states[BASE_ANCHOR]) };
  }
  return { anchor: null, rows: [], worn: "" };
}

// ── Clothing pieces and slots ──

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
  return {
    item: item.slice(0, LIMITS.item),
    state,
    where: state === "on" ? "" : where.slice(0, LIMITS.where),
  };
}

/** The compact text of a piece, as the agent reads it. */
export function pieceText(piece) {
  if (piece.state === "on") return piece.item;
  return `${piece.item} [${piece.state}${piece.where ? `: ${piece.where}` : ""}]`;
}

function parsePieces(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" && !NOT_ESTABLISHED.test(clean(raw)) && clean(raw) ? [raw] : [];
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

const hasPieces = (slots) => SLOTS.some(({ id }) => slots[id].pieces.length > 0);

/**
 * The outfit as one line: worn pieces, then taken-off ones with where they were left. Before the agent has split an
 * outfit from an older version into slots, that older text stands in.
 */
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
  return text.slice(0, LIMITS.value);
}

function outfitRow(slots, previous, off) {
  const prior = off || hasPieces(slots) ? "" : clean(previous).slice(0, LIMITS.value);
  return {
    id: "outfit",
    label: AGENT_LABELS.get("outfit"),
    value: off ? "" : composeOutfit(slots, prior),
    owner: "agent",
    locked: false,
    off,
    slots: off ? emptySlots() : slots,
    previous: prior,
  };
}

/** Repair a row list to the stored shape. Agent rows keep their fixed label; retired rows are dropped. */
export function normalizeRows(input) {
  if (!Array.isArray(input)) fail("Rows must be a list.");
  const rows = [];
  const seen = new Set();
  for (const raw of input) {
    if (!isRecord(raw)) fail("Each row must be an object.");
    const id = typeof raw.id === "string" ? raw.id : "";
    if (RETIRED_ROW_IDS.has(id)) continue;
    const agentRow = AGENT_ROW_IDS.has(id);
    if (!agentRow && !USER_ROW_ID.test(id)) fail(`Row id ${JSON.stringify(id)} is not valid.`);
    if (seen.has(id)) fail(`Row ${id} appears twice.`);
    seen.add(id);
    if (id === "outfit") {
      // A row from 0.1.x has only text: it waits as `previous` until the agent or the author fills the slots.
      const slotted = isRecord(raw.slots);
      const previous = slotted ? raw.previous : raw.value;
      if (typeof previous === "string" && previous.trim().length > LIMITS.value) {
        fail(`The value of Outfit is longer than ${LIMITS.value} characters.`);
      }
      rows.push(outfitRow(normalizeSlots(raw.slots), previous, raw.off === true));
      continue;
    }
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
 * Put on a saved outfit: in every open slot the outfit's pieces replace what is worn. Pieces taken off and left
 * somewhere stay, since changing clothes doesn't move a coat off its peg. Accessories the outfit doesn't name are
 * kept, so a watch or glasses carry over. Locked and turned-off slots stay as they are. Returns the new slots.
 */
export function wearOutfit(slots, outfit) {
  const next = structuredClone(slots);
  for (const { id } of SLOTS) {
    const slot = next[id];
    if (slot.locked || slot.off) continue;
    const pieces = (outfit?.slots?.[id] ?? []).map((piece) => ({ ...piece, state: "on", where: "" }));
    if (id === "accessories" && pieces.length === 0) continue;
    const leftBehind = slot.pieces.filter((piece) => piece.state === "off" && piece.where);
    slot.pieces = [...pieces, ...leftBehind].slice(0, LIMITS.pieces);
  }
  return next;
}

const sameSlots = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Apply an agent result to the current rows. Only the tracker's own keys are accepted; locked and turned-off rows and
 * slots are skipped. "wear" names a wardrobe outfit and is applied before "outfit" changes.
 * Returns the new rows and a count of what changed, without mutating the input.
 */
export function applyAgentUpdates(rows, updates, wardrobe = null) {
  if (!isRecord(updates)) fail("The tracker result must be a JSON object.", { code: "invalid_agent_result", statusCode: 502 });
  const next = rows.map((row) => ({ ...row }));
  let changed = 0;
  let skippedLocked = 0;
  let wore = null;
  for (const [key, raw] of Object.entries(updates)) {
    if (!AGENT_ROW_IDS.has(key) || key === "outfit") continue; // A model's extra key is ignored, never stored.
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

  const outfitIndex = next.findIndex((row) => row.id === "outfit");
  const current = outfitIndex === -1 ? outfitRow(emptySlots(), "", false) : next[outfitIndex];
  if (!current.off) {
    let slots = structuredClone(current.slots);
    let previous = current.previous;
    const outfit = typeof updates.wear === "string" ? findOutfit(wardrobe, updates.wear) : null;
    if (outfit) {
      slots = wearOutfit(slots, outfit);
      if (!hasRecipe(outfit)) previous = clean(outfit.text) || outfit.name;
      wore = outfit;
    }
    if (isRecord(updates.outfit)) {
      for (const [slotId, raw] of Object.entries(updates.outfit)) {
        if (!SLOT_IDS.has(slotId) || slots[slotId].off) continue;
        if (slots[slotId].locked) {
          skippedLocked += 1;
          continue;
        }
        slots[slotId].pieces = parsePieces(raw);
      }
    }
    const fits = outfitIndex !== -1 || ((hasPieces(slots) || Boolean(previous)) && next.length < LIMITS.rows);
    if (fits && (!sameSlots(slots, current.slots) || previous !== current.previous)) {
      const row = outfitRow(slots, previous, false);
      if (outfitIndex === -1) next.push(row);
      else next[outfitIndex] = row;
      changed += 1;
    }
  }
  // Keep agent rows in their canonical order ahead of the author's rows, as the panel shows them.
  next.sort((left, right) => rowOrder(left) - rowOrder(right));
  return { rows: next, changed, skippedLocked, wore, learned: learnedSlots(wore, next) };
}

/** A card outfit worn before anyone sorted it: the slots it was sorted into become its saved pieces. */
function learnedSlots(outfit, rows) {
  if (!outfit?.cardItemId || hasRecipe(outfit)) return null;
  const slots = rows.find((row) => row.id === "outfit")?.slots;
  if (!slots || !hasPieces(slots)) return null;
  const recipe = {};
  for (const { id } of SLOTS) {
    const on = slots[id].pieces.filter((piece) => piece.state !== "off").map((piece) => ({ item: piece.item, state: "on", where: "" }));
    if (on.length) recipe[id] = on;
  }
  return Object.keys(recipe).length ? { outfitId: outfit.id, slots: recipe } : null;
}

/** Put a saved outfit on in the rows. A card outfit not sorted into slots yet goes in as one line. */
export function wearInRows(rows, outfit) {
  return withAgentRows(rows).map((row) =>
    row.id === "outfit" && !row.off ? outfitRow(wearOutfit(row.slots, outfit), hasRecipe(outfit) ? row.previous : clean(outfit?.text) || outfit?.name || "", false) : row,
  );
}

/** Rows with "text" kept as the outfit's one-line previous value, when the outfit is empty and nothing is kept yet. */
export function seedPreviousOutfit(rows, text) {
  const value = clean(text).slice(0, LIMITS.value);
  if (!value) return rows;
  const index = rows.findIndex((row) => row.id === "outfit");
  const current = index === -1 ? null : rows[index];
  if (current && (current.off || current.locked || hasPieces(current.slots) || current.previous)) return rows;
  if (!current && rows.length >= LIMITS.rows) return rows;
  const row = outfitRow(current ? current.slots : emptySlots(), value, false);
  const next = index === -1 ? [...rows, row] : rows.map((entry, at) => (at === index ? row : entry));
  return next.sort((left, right) => rowOrder(left) - rowOrder(right));
}

/** The rows as the panel shows them: every tracker row, empty where nothing is known, then the author's. */
export function withAgentRows(rows) {
  const present = new Set(rows.map((row) => row.id));
  const missing = AGENT_ROWS.filter(({ id }) => !present.has(id)).map(({ id, label }) =>
    id === "outfit"
      ? outfitRow(emptySlots(), "", false)
      : { id, label, value: "", owner: "agent", locked: false, off: false },
  );
  return [...rows, ...missing].sort((left, right) => rowOrder(left) - rowOrder(right));
}

// ── Wardrobe: saved outfits and pieces, one set per persona, shared by every chat. Only the author changes it. ──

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
    outfits.push({ id: raw.id, name, slots, isDefault, ...(cardItemId ? { cardItemId } : {}) });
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

/** A saved outfit by id or by name (the agent uses names; case and spacing are ignored). */
export function findOutfit(wardrobe, key) {
  const wanted = clean(key).toLowerCase();
  if (!wanted) return null;
  return wardrobe?.outfits?.find((outfit) => outfit.id === key || outfit.name.toLowerCase() === wanted) ?? null;
}

/** The wardrobe as the agent reads it, or null when there is nothing saved. */
export function wardrobeContext(wardrobe) {
  const forms = Array.isArray(wardrobe?.forms) ? wardrobe.forms : [];
  if (!wardrobe || (wardrobe.outfits.length === 0 && wardrobe.pieces.length === 0 && forms.length === 0)) return null;
  const outfits = {};
  for (const outfit of wardrobe.outfits) outfits[outfit.name] = hasRecipe(outfit) ? recipeText(outfit) : `${clean(outfit.text) || "No description"} (not sorted into slots yet)`;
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
  if (wardrobe.form) context.currentForm = wardrobe.form;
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
function uniqueName(name, taken) {
  const base = clean(name).slice(0, LIMITS.outfitName) || "Outfit";
  let candidate = base;
  for (let number = 2; taken.has(candidate.toLowerCase()); number += 1) {
    const suffix = ` (${number})`;
    candidate = `${base.slice(0, LIMITS.outfitName - suffix.length)}${suffix}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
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
    outfits.push({ id, name: uniqueName(item.name, taken), slots: mine?.slots ?? {}, isDefault: item.default === true, cardItemId: item.id });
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
  const text = (item) => {
    const value = clean(item?.description) || clean(item?.summary);
    return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  };
  const wornId = active?.outfit?.id ?? null;
  const outfits = wardrobe.outfits.map((outfit) => {
    const item = outfit.cardItemId ? byId.get(outfit.cardItemId) : null;
    if (!item) return outfit;
    return { ...outfit, text: text(item), summary: clean(item.summary).slice(0, 120), pictures: Array.isArray(item.pictures) ? item.pictures.length : 0, worn: item.id === wornId };
  });
  const forms = (Array.isArray(items) ? items : [])
    .filter((item) => item?.kind === "form")
    .map((item) => ({ id: item.id, name: clean(item.name).slice(0, LIMITS.outfitName) || "Form", summary: clean(item.summary) || text(item).slice(0, 120), pictures: Array.isArray(item.pictures) ? item.pictures.length : 0 }));
  const wornItem = wornId ? byId.get(wornId) : null;
  return {
    ...wardrobe,
    outfits,
    card: true,
    forms,
    form: active?.form ? clean(active.form.name) : "",
    wornText: wornItem ? text(wornItem) : "",
    wornIsDefault: active?.outfitIsDefault === true,
  };
}

function rowOrder(row) {
  const index = AGENT_ROWS.findIndex((agentRow) => agentRow.id === row.id);
  return index === -1 ? AGENT_ROWS.length : index;
}

/** Store rows at an anchor, dropping anchors whose message is gone and the oldest past the limit. */
export function writeRows(document, anchor, rows, messages, now = new Date().toISOString(), worn = "") {
  const states = isRecord(document?.states) ? { ...document.states } : {};
  states[anchor] = { rows: normalizeRows(rows), updatedAt: now, ...(typeof worn === "string" && CARD_ITEM_ID.test(worn) ? { worn } : {}) };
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
  return { schemaVersion: STATE_SCHEMA_VERSION, states, settings: normalizeSettings(document?.settings), ...(cardPickOf(document?.cardPick) ? { cardPick: cardPickOf(document.cardPick) } : {}) };
}

const wornOf = (state) => (typeof state?.worn === "string" && CARD_ITEM_ID.test(state.worn) ? state.worn : "");

/** Chat settings: whether the story changes the card's worn outfit (on unless turned off). */
export function normalizeSettings(raw) {
  return { followCardOutfit: raw?.followCardOutfit !== false };
}

/** The card outfit this tracker last put on the persona in this chat. */
export function cardPickOf(raw) {
  return isRecord(raw) && typeof raw.personaId === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(raw.personaId) && typeof raw.itemId === "string" && CARD_ITEM_ID.test(raw.itemId)
    ? { personaId: raw.personaId, itemId: raw.itemId }
    : null;
}

/**
 * The compact context the agent reads: its own rows, which rows and clothing slots are locked, the author's rows and
 * the wardrobe. A row or slot the author turned off is left out entirely, and the prompt tells the agent to write
 * only keys present in "rows" and "rows.outfit".
 */
export function agentContext(rows, personaName, wardrobe = null) {
  const own = {};
  const locked = [];
  const authorRows = [];
  let previousOutfit = "";
  for (const row of withAgentRows(rows)) {
    if (row.off) continue;
    if (row.id === "outfit") {
      own.outfit = {};
      for (const { id } of SLOTS) {
        const slot = row.slots[id];
        if (slot.off) continue;
        own.outfit[id] = slot.pieces.map(pieceText);
        if (slot.locked) locked.push(id);
      }
      previousOutfit = row.previous || (hasPieces(row.slots) ? "" : clean(wardrobe?.wornText));
    } else if (row.owner === "agent") {
      own[row.id] = row.value || "Not established";
      if (row.locked) locked.push(row.id);
    } else if (row.value) {
      authorRows.push({ label: row.label, value: row.value });
    }
  }
  const closet = wardrobeContext(wardrobe);
  return {
    persona: personaName || null,
    rows: own,
    locked,
    authorRows,
    ...(previousOutfit ? { previousOutfit } : {}),
    ...(closet ? { wardrobe: closet } : {}),
  };
}

/** The block the main model reads each turn, or null when there is nothing worth sending. */
export function promptBlock(rows, { personaName, wrapFormat } = {}) {
  const lines = rows
    .filter((row) => !row.off && row.value && !NOT_ESTABLISHED.test(row.value))
    .map((row) => `${row.label}: ${clean(row.value)}`);
  if (lines.length === 0) return null;
  const who = clean(personaName) || "the player's persona";
  const heading = `Current physical state of ${who}, the player's character. Where it differs from an outfit in the persona's description or in the current wardrobe, this is newer and wins:`;
  if (wrapFormat === "markdown") return `## Persona state\n${heading}\n${lines.join("\n")}`;
  if (wrapFormat === "none") return `${heading}\n${lines.join("\n")}`;
  return `<persona_state>\n${heading}\n${lines.join("\n")}\n</persona_state>`;
}
