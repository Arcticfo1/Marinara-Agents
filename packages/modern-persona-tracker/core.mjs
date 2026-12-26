// Pure state logic for Modern Persona Tracker. No Engine imports, so it can be tested with plain Node.
//
// One document per chat holds a row set per reply (and one wardrobe document per persona, shared across chats): the key is "<messageId>:<swipeIndex>" of an assistant
// message, or "base" before the first reply. The current rows are the newest reply on the visible path
// that has a saved set, so a new swipe starts from the reply before it, as the Engine's own trackers do.

import { normalizeBars, readReport, reportedText, tellBars, withoutRest } from "./bars.mjs";

export const PACKAGE_ID = "modern-persona-tracker";
export const STATE_DOCUMENT_KIND = "modern-persona-tracker-state";
export const WARDROBE_DOCUMENT_KIND = "modern-persona-tracker-wardrobe";
export const NEEDS_DOCUMENT_KIND = "modern-persona-tracker-needs";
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
  item: 160,
  outfit: 1200,
  where: 60,
  outfits: 24,
  savedPieces: 60,
  outfitName: 40,
  outfitLine: 120,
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

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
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
    if (Array.isArray(states[key]?.rows)) return { anchor: key, rows: normalizeRows(states[key].rows), worn: wornOf(states[key]), form: formOf(states[key].form) };
  }
  if (Array.isArray(states[BASE_ANCHOR]?.rows)) {
    return { anchor: BASE_ANCHOR, rows: normalizeRows(states[BASE_ANCHOR].rows), worn: wornOf(states[BASE_ANCHOR]), form: formOf(states[BASE_ANCHOR].form) };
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
  return text.slice(0, LIMITS.outfit);
}

/** Whether the outfit has been sorted: a piece in a locked slot alone doesn't say what the rest is. */
const isSorted = (slots) => SLOTS.some(({ id }) => !slots[id].locked && slots[id].pieces.length > 0);

function outfitRow(slots, previous, off) {
  const prior = off || isSorted(slots) ? "" : clean(previous).slice(0, LIMITS.outfit);
  return {
    id: "outfit",
    label: AGENT_LABELS.get("outfit"),
    value: off ? "" : [composeOutfit(slots), prior].filter(Boolean).join("; "),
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
      if (typeof previous === "string" && previous.trim().length > LIMITS.outfit) {
        fail(`The value of Outfit is longer than ${LIMITS.outfit} characters.`);
      }
      rows.push(outfitRow(normalizeSlots(raw.slots), previous, raw.off === true));
      continue;
    }
    if (id === "rest") {
      // Versions before 0.4.0 kept text here. It isn't carried over: the bars start at what is normal for the time of day.
      const bars = raw.off === true ? null : normalizeBars(raw.bars);
      rows.push({ id, label: AGENT_LABELS.get(id), value: bars ? clean(raw.value).slice(0, LIMITS.label) : "", owner: "agent", locked: false, off: raw.off === true, bars });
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
  return slots === row.slots ? rows : rows.map((entry) => (entry === row ? outfitRow(slots, row.previous, row.off) : entry));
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
 * Put on a saved outfit: in every open slot the outfit's pieces replace what is worn. Pieces taken off and left
 * somewhere stay, since changing clothes doesn't move a coat off its peg. Accessories the outfit doesn't name are
 * kept, so a watch or glasses carry over. Locked and turned-off slots stay as they are. Returns the new slots.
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

const sameSlots = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Apply an agent result to the current rows. Only the tracker's own keys are accepted; locked and turned-off rows and
 * slots are skipped. "wear" names a wardrobe outfit and is applied before "outfit" changes.
 * Returns the new rows and a count of what changed, without mutating the input.
 */
export function applyAgentUpdates(rows, updates, wardrobe = null, random = Math.random) {
  if (!isRecord(updates)) fail("The tracker result must be a JSON object.", { code: "invalid_agent_result", statusCode: 502 });
  const next = rows.map((row) => ({ ...row }));
  let changed = 0;
  let skippedLocked = 0;
  let wore = null;
  let learned = null;
  for (const [key, raw] of Object.entries(updates)) {
    if (!AGENT_ROW_IDS.has(key) || key === "outfit") continue; // A model's extra key is ignored, never stored.
    if (key === "rest") {
      const row = restOf(next);
      const bars = row?.bars ? tellBars(row.bars, readReport(raw)) : null;
      if (bars && bars !== row.bars && JSON.stringify(bars) !== JSON.stringify(row.bars)) {
        row.bars = bars;
        changed += 1;
      }
      continue;
    }
    if (typeof raw !== "string") continue;
    let value = (key === "condition" ? withoutRest(raw) : raw).trim().slice(0, LIMITS.value);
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
        slots[slotId].pieces = wore && hasRecipe(wore) && pieces.length ? writtenWithWear(slots[slotId].pieces, pieces, slotId) : pieces;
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
  return { rows: next, changed, skippedLocked, wore, form: readFormChange(wardrobe, updates.form), learned };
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

/** Put a saved outfit on in the rows. A card outfit not sorted into slots yet goes in as one line. */
export function wearInRows(rows, outfit, wardrobe = null) {
  return withAgentRows(rows).map((row) => {
    if (row.id !== "outfit" || row.off) return row;
    if (hasRecipe(outfit)) return outfitRow(wearOutfit(row.slots, outfit, wardrobe), row.previous, false);
    const { slots, previous } = wearUnsorted(row.slots, outfit, { wardrobe });
    return outfitRow(slots, previous, false);
  });
}

/** Rows with "text" kept as the outfit's one-line previous value, when the outfit is empty and nothing is kept yet. */
export function seedPreviousOutfit(rows, text) {
  const value = clean(text).slice(0, LIMITS.outfit);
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
      : { id, label, value: "", owner: "agent", locked: false, off: false, ...(id === "rest" ? { bars: null } : {}) },
  );
  return [...rows, ...missing].sort((left, right) => rowOrder(left) - rowOrder(right));
}

/**
 * Rows whose Sleep & food row holds its bars. `next` turns the stored bars, or null, into this reply's, and `textOf` gives
 * the row's text for other packages. The first time, tiredness and hunger leave Condition: the bars cover them now.
 */
export function withBars(rows, next, textOf) {
  const all = withAgentRows(rows);
  const rest = all.find((row) => row.id === "rest");
  if (rest.off || (rows.length >= LIMITS.rows && !restOf(rows))) return rows;
  const bars = next(rest.bars);
  const filled = { ...rest, bars, value: textOf(bars) };
  const settled = rows.map((row) => {
    if (row.id === "rest") return filled;
    return row.id === "condition" && !rest.bars && !row.locked ? { ...row, value: withoutRest(row.value) } : row;
  });
  return (settled.includes(filled) ? settled : [...settled, filled]).sort((left, right) => rowOrder(left) - rowOrder(right));
}

export const restOf = (rows) => rows.find((row) => row.id === "rest") ?? null;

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

/** A saved outfit by id or by name (the agent uses names; case and spacing are ignored). */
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
 * them out of date, and so does a long one sorted before 0.3.2, which only read its first 300 characters: the outfit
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

function rowOrder(row) {
  const index = AGENT_ROWS.findIndex((agentRow) => agentRow.id === row.id);
  return index === -1 ? AGENT_ROWS.length : index;
}

/**
 * Store rows at an anchor, dropping anchors whose message is gone and the oldest past the limit. `worn` and `form` are
 * the card outfit and form that go with this reply.
 */
export function writeRows(document, anchor, rows, messages, now = new Date().toISOString(), { worn = "", form } = {}) {
  const states = isRecord(document?.states) ? { ...document.states } : {};
  states[anchor] = { rows: normalizeRows(rows), updatedAt: now, ...(typeof worn === "string" && CARD_ITEM_ID.test(worn) ? { worn } : {}), ...(formOf(form) !== undefined ? { form } : {}) };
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

/** The card outfit and form this tracker last gave the persona in this chat. A form of "" is the usual self. */
export function cardPickOf(raw) {
  if (!isRecord(raw) || typeof raw.personaId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(raw.personaId)) return null;
  const itemId = typeof raw.itemId === "string" && CARD_ITEM_ID.test(raw.itemId) ? raw.itemId : "";
  const formId = formOf(raw.formId);
  if (!itemId && formId === undefined) return null;
  return { personaId: raw.personaId, ...(itemId ? { itemId } : {}), ...(formId !== undefined ? { formId } : {}) };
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
    } else if (row.id === "rest") {
      own.rest = { counted: reportedText(row.bars) };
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

/**
 * The block the main model reads each turn, or null when there is nothing worth sending. `rest` is what it hears about
 * sleep and food, such as "worn out: goes quiet"; most replies it is empty, so nobody has anything to worry about.
 */
export function promptBlock(rows, { personaName, wrapFormat, rest = "" } = {}) {
  const who = clean(personaName) || "the player's persona";
  const lines = rows
    .filter((row) => !row.off && (row.id === "rest" ? rest : row.value && !NOT_ESTABLISHED.test(row.value)))
    .map((row) => (row.id === "rest" ? `${who[0].toUpperCase()}${who.slice(1)} is ${rest}.` : `${row.label}: ${clean(row.value)}`));
  if (lines.length === 0) return null;
  const heading = `Current physical state of ${who}, the player's character. Where it differs from an outfit in the persona's description or in the current wardrobe, this is newer and wins:`;
  if (wrapFormat === "markdown") return `## Persona state\n${heading}\n${lines.join("\n")}`;
  if (wrapFormat === "none") return `${heading}\n${lines.join("\n")}`;
  return `<persona_state>\n${heading}\n${lines.join("\n")}\n</persona_state>`;
}
