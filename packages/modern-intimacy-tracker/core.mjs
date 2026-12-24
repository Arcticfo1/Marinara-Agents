// Pure logic for Modern Intimacy Tracker. No Engine imports, so it can be tested with plain Node.
//
// Two layers:
// - Per chat: one document per chat holds a scene state per reply, keyed "<messageId>:<swipeIndex>" of an assistant
//   message, or "base" before the first reply. The current state is the newest reply on the visible path that has a
//   saved state, so a new swipe starts from the reply before it, as Marinara's own trackers do. Intimate mode,
//   position, clothing overlay, arousal bar, refractory, fatigue and the unfinished flag live here.
// - Shared: one document for every chat holds the character profiles, the custom field definitions, supplies and
//   last-intimate entries. A chat group can keep its supplies and last-intimate entries apart in a document of its own.
//   Each supply or last-intimate change made by the agent keeps the reply it came from, and counts only while that
//   reply's swipe is on screen in its chat, so a swipe takes it away like everything else.
//
// The model never sees numbers. The agent reports changes from a fixed list of words, the package turns them into
// points, and the main prompt gets named stages. Stage changes use hysteresis so a value hovering at a boundary
// doesn't flip the stage every turn.

export const PACKAGE_ID = "modern-intimacy-tracker";
export const CHAT_KIND = "modern-intimacy-tracker-chat";
export const SHARED_KIND = "modern-intimacy-tracker-shared";
export const SCHEMA_VERSION = 1;
export const BASE_ANCHOR = "base";

export const BAR_MAX = 150;
export const FATIGUE_MAX = 100;
export const HYSTERESIS = 4;
/** Points per story hour the bar drifts back toward baseline while intimate mode is off. */
export const DRIFT_PER_HOUR = 10;
/** Story minutes counted for a reply when the clock didn't move. */
export const REPLY_MINUTES = 2;
/** Story minutes counted for a reply when there is no clock at all. */
export const NO_CLOCK_MINUTES = 5;
const MAX_ELAPSED = 60 * 24 * 30;

export const LIMITS = Object.freeze({
  anchors: 400,
  edits: 20,
  name: 60,
  overlay: 12,
  item: 60,
  piece: 160,
  outfit: 1200,
  where: 60,
  positionLabel: 80,
  placement: 160,
  contacts: 8,
  part: 40,
  notes: 4,
  note: 200,
  supplies: 60,
  quantity: 24,
  holder: 60,
  intimate: 200,
  versions: 6,
  fields: 12,
  fieldName: 40,
  fieldHint: 160,
  fieldText: 200,
  clockLabel: 80,
  promptIntimate: 4,
  promptSupplies: 8,
  expressionNote: 160,
});

export const AROUSAL_STAGES = Object.freeze(["Calm", "Interested", "Aroused", "Heated", "On the edge", "Can't hold back"]);
/** What each stage means, for the main model. The inner state only: how it shows is the profile's expression. */
export const STAGE_MEANINGS = Object.freeze([
  "no particular desire",
  "a pleasant pull of attraction",
  "wants intimacy; it keeps coming to mind",
  "wants it badly; hard to think of much else",
  "close to release",
  "past holding back; release is moments away",
]);
/** How someone acts on their own arousal outside a scene, set in their profile. "" leaves it to the story. */
export const EXPRESSIONS = Object.freeze({
  bold: "acts on it openly and may make the first move",
  hints: "drops subtle hints and waits for the other to act",
  hidden: "carries on as normal and keeps it to themselves, but responds at once if asked or invited",
  flustered: "gets flustered and tries to hide it, not very well",
});
export const TRENDS = Object.freeze(["rising", "steady", "cooling"]);
/** How far the bar has to move in one reply to count as rising or cooling. */
const TREND_STEP = 2;
export const EDGE_STAGE = 4;
export const FATIGUE_STAGES = Object.freeze(["Fresh", "Tired", "Spent", "Exhausted"]);
const FATIGUE_BOUNDS = [0, 30, 60, 85];
export const SPENT_STAGE = 2;

/** The words the agent may use for a change in arousal, and the points each one is worth. */
export const CHANGES = Object.freeze({
  "drop a lot": -20,
  drop: -8,
  none: 0,
  slight: 1,
  moderate: 3,
  strong: 5,
  surge: 10,
});
/**
 * How much of a gain counts once the bar is high, by word. From Heated up, everyday touch barely moves it; past the
 * release threshold only sexual contact does. Below Heated every word counts in full.
 */
export const TAPER = Object.freeze({
  heated: Object.freeze({ slight: 0, moderate: 0.25, strong: 0.5, surge: 1 }),
  edge: Object.freeze({ slight: 0, moderate: 0, strong: 0.25, surge: 1 }),
});
/** Panel changes that are applied again when the tracker reruns on the same message. */
const REPLAYED_ACTIONS = new Set(["setMode", "answerAsk", "setPerson", "setPosition", "setSceneCustom"]);
/** Points a quiet reply (no arousal word) takes off outside a scene, toward the baseline. */
export const QUIET_COOL = 2;
export const INTENSITY = Object.freeze({ light: 0.5, normal: 1, intense: 1.5 });
export const EXERTION = Object.freeze({ low: 0.75, normal: 1, high: 1.25 });
export const OVERLAY_STATES = Object.freeze(["off", "open", "pushed aside", "half off"]);
/** States a clothing change can hold. "on" is the author's: a piece they added, or one put back on though the outfit says otherwise. */
export const CLOTHING_STATES = Object.freeze(["on", ...OVERLAY_STATES]);
export const AGENT_MODES = Object.freeze(["ask", "auto", "manual"]);
export const FIELD_TYPES = Object.freeze(["text", "number", "bool"]);
export const FIELD_SCOPES = Object.freeze(["scene", "person"]);
export const FIELD_SHOW = Object.freeze(["mode", "always"]);

/** A character's profile: set by the author, shared across every chat, never changed by the agent. */
export const PROFILE_FIELDS = Object.freeze({
  baseline: { min: 0, max: 100, def: 10 },
  responsiveness: { min: 0.1, max: 3, def: 1 },
  responsivenessHigh: { min: 0.1, max: 3, def: 1 },
  everydayCeiling: { min: 0, max: BAR_MAX, def: 70 },
  releaseThreshold: { min: 1, max: BAR_MAX, def: 100 },
  cantHold: { min: 1, max: BAR_MAX, def: 150 },
  releaseDrop: { min: 0, max: 100, def: 70 },
  refractoryMinutes: { min: 0, max: 1440, def: 20 },
  fatiguePerRelease: { min: 0, max: 100, def: 20 },
  fatigueRecovery: { min: 0, max: 100, def: 10 },
  // Repeated releases: each recent one makes the next more tiring and slows the build-up toward it.
  fatigueRamp: { min: 0, max: 200, def: 50 },
  roundSlowdown: { min: 0, max: 90, def: 25 },
  roundRecoveryHours: { min: 0.1, max: 72, def: 2 },
});
export const DEFAULT_PROFILE = Object.freeze({
  tracked: true,
  ...Object.fromEntries(Object.entries(PROFILE_FIELDS).map(([key, { def }]) => [key, def])),
  expression: "",
  expressionNote: "",
});

const PERSON_KEY = /^(persona|char|npc):[A-Za-z0-9_-]{1,128}$/u;
const FIELD_ID = /^f-[a-z0-9]{4,24}$/u;
const SUPPLY_ID = /^s-[a-z0-9]{4,24}$/u;
const INTIMATE_KEY = /^(person:[^|]+|pair:[^|]+\|[^|]+)$/u;

export class IntimacyError extends Error {
  constructor(message, { code = "invalid_intimacy_state", statusCode = 400 } = {}) {
    super(message);
    this.name = "IntimacyError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

const fail = (message, options) => {
  throw new IntimacyError(message, options);
};
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, max) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, max) : "");
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value) => Math.round(value * 10) / 10;
const finite = (value) => typeof value === "number" && Number.isFinite(value);

export const newId = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
export const isPersonKey = (value) => typeof value === "string" && PERSON_KEY.test(value);

/** A stable key for someone who has no card, such as an NPC the Character Tracker made up. */
export function npcKey(name) {
  const slug = clean(name, LIMITS.name)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 60);
  return `npc:${slug || "someone"}`;
}

export const pairKey = (a, b) => `pair:${[a, b].sort().join("|")}`;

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
    if (typeof message?.id === "string") return anchorKey(message.id, message.activeSwipeIndex);
  }
  return BASE_ANCHOR;
}

/**
 * The newest saved value on the visible path, with the anchor it came from. Works for any anchored map. `skip` leaves
 * out one anchor, so an agent run on a reply starts from the state before that reply.
 */
export function resolveAnchored(states, messages, { skip = null } = {}) {
  const map = isRecord(states) ? states : {};
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (typeof message?.id !== "string") continue;
    const key = anchorKey(message.id, message.activeSwipeIndex);
    if (key !== skip && isRecord(map[key])) return { anchor: key, value: map[key] };
  }
  if (isRecord(map[BASE_ANCHOR])) return { anchor: BASE_ANCHOR, value: map[BASE_ANCHOR] };
  return { anchor: null, value: null };
}

/** The reply an agent run belongs to, for versioned shared changes. */
export function currentSource(chatId, messages) {
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (typeof message?.id === "string") {
      return { chatId, messageId: message.id, swipe: Number.isInteger(message.activeSwipeIndex) ? message.activeSwipeIndex : 0 };
    }
  }
  return null;
}

/** The chat's messages as id → active swipe. */
export function messageIndex(messages) {
  const index = new Map();
  for (const message of messages ?? []) {
    if (typeof message?.id === "string") index.set(message.id, Number.isInteger(message.activeSwipeIndex) ? message.activeSwipeIndex : 0);
  }
  return index;
}

// ── Story time ──

/** Minutes after midnight for "07:30", "7pm", "evening"; null when the text names no time of day. */
export function timeOfDay(time) {
  const text = clean(time, 40).toLowerCase();
  if (!text) return null;
  const clock = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/u.exec(text);
  if (clock) {
    let hours = Number(clock[1]);
    const minutes = Number(clock[2] ?? 0);
    if (clock[3] === "pm" && hours < 12) hours += 12;
    if (clock[3] === "am" && hours === 12) hours = 0;
    if (hours < 24 && minutes < 60 && (clock[2] !== undefined || clock[3])) return hours * 60 + minutes;
  }
  const words = [["early morning", 360], ["midnight", 0], ["morning", 480], ["noon", 720], ["midday", 720],
    ["lunch", 750], ["afternoon", 870], ["evening", 1080], ["dinner", 1140], ["night", 1260]];
  for (const [word, minutes] of words) if (text.includes(word)) return minutes;
  return null;
}

const ISO_DATE = /(\d{4})-(\d{2})-(\d{2})/u;

/** Days since 1970 for a date in the text: an ISO date, or anything Date can read that names a year. */
export function dayNumber(text) {
  const value = clean(text, 80);
  if (!value) return null;
  const iso = ISO_DATE.exec(value);
  let date = null;
  if (iso) date = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
  else if (/\b\d{4}\b/u.test(value)) {
    const parsed = Date.parse(`${value.replace(/^[A-Za-z]+day,?\s*/u, "")} UTC`);
    if (Number.isFinite(parsed)) date = new Date(parsed);
  }
  if (!date || !Number.isFinite(date.getTime())) return null;
  return Math.floor(date.getTime() / 86_400_000);
}

/**
 * A story clock reading: absolute minutes when the date is known, the time of day, a label for display, and `run`: the
 * calendar's running story clock (minutes since its start, never decreasing), when the calendar provides one. `run`
 * lets "how long ago" work without a dated calendar.
 */
export function clockFrom(input) {
  if (!isRecord(input)) return null;
  const day = dayNumber(input.date);
  const tod = timeOfDay(input.time);
  const label = clean([clean(input.label ?? input.date, 40), clean(input.time, 30)].filter(Boolean).join(", "), LIMITS.clockLabel);
  const run = finite(input.storyMinutes) && input.storyMinutes >= 0 ? input.storyMinutes : null;
  if (day === null && tod === null && !label && run === null) return null;
  return { abs: day === null ? null : day * 1440 + (tod ?? 720), tod, label, ...(run === null ? {} : { run }) };
}

const RELATIVE_UNITS = { minute: 1, min: 1, hour: 60, hr: 60, day: 1440, week: 10080, month: 43200, year: 525600 };
const NUMBER_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, few: 3, several: 4, couple: 2 };

/** Story minutes in "3 days ago", "a week ago", "yesterday"; null when the text isn't a time ago. */
export function minutesAgo(text) {
  const value = clean(text, 60).toLowerCase();
  if (value === "yesterday" || value === "last night") return 1440;
  const match = /^(?:about |around )?(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|(?:a )?few|several|(?:a )?couple(?: of)?) (minute|min|hour|hr|day|week|month|year)s? ago$/u.exec(value);
  if (!match) return null;
  const word = match[1].replace(/^a /u, "").replace(/ of$/u, "");
  const count = Number.isFinite(Number(word)) ? Number(word) : NUMBER_WORDS[word === "" ? "a" : word] ?? NUMBER_WORDS[match[1]];
  return count ? Math.round(count * RELATIVE_UNITS[match[2]]) : null;
}

/** The reading `minutes` before `now`, on every scale `now` has. Its label says what it was counted from. */
export function clockBefore(now, minutes, text) {
  const tod = now?.tod != null ? (((now.tod - minutes) % 1440) + 1440) % 1440 : null;
  const label = clean(now?.label ? `${text} as of ${now.label}` : text, LIMITS.clockLabel);
  return {
    abs: now?.abs != null ? now.abs - minutes : null,
    tod,
    label,
    ...(now?.run != null ? { run: Math.max(0, now.run - minutes) } : {}),
  };
}

/**
 * A story time the author typed, such as "Friday, 11 pm", "2025-03-07, 22:10" or "7 Mar 2025 evening". The text is
 * kept as the label; a date with a year and a time of day are read from it when they are there.
 */
export function clockFromText(text, now = null) {
  const label = clean(text, LIMITS.clockLabel);
  if (!label) return null;
  const ago = minutesAgo(label);
  if (ago !== null) return clockBefore(now, ago, label);
  const parts = label.split(",").map((part) => part.trim());
  const day = dayNumber(label);
  const tod = parts.length > 1 ? timeOfDay(parts.at(-1)) ?? timeOfDay(label) : timeOfDay(label);
  return { abs: day === null ? null : day * 1440 + (tod ?? 720), tod, label };
}

function normalizeClock(raw) {
  if (!isRecord(raw)) return null;
  const abs = finite(raw.abs) ? raw.abs : null;
  const tod = finite(raw.tod) ? clamp(Math.round(raw.tod), 0, 1439) : null;
  const label = clean(raw.label, LIMITS.clockLabel);
  const run = finite(raw.run) && raw.run >= 0 ? raw.run : null;
  return abs === null && tod === null && !label && run === null ? null : { abs, tod, label, ...(run === null ? {} : { run }) };
}

/** Story minutes between two readings. A reply that didn't move the clock still counts a couple of minutes. */
export function elapsedMinutes(previous, next) {
  let minutes = null;
  if (previous?.abs != null && next?.abs != null) minutes = next.abs - previous.abs;
  else if (previous?.run != null && next?.run != null) minutes = next.run - previous.run;
  else if (previous?.tod != null && next?.tod != null) minutes = (next.tod - previous.tod + 1440) % 1440;
  if (minutes === null) return previous || next ? REPLY_MINUTES : NO_CLOCK_MINUTES;
  return clamp(Math.max(minutes, REPLY_MINUTES), 0, MAX_ELAPSED);
}

/** Story minutes from `then` to `now`: by date when both have one, else by the calendar's running clock; null otherwise. */
export function minutesSince(then, now) {
  if (then?.abs != null && now?.abs != null) return now.abs - then.abs;
  if (then?.run != null && now?.run != null) return now.run - then.run;
  return null;
}

/** "just now", "40 min ago", "5 hours ago", "3 days ago". */
export function agoLabel(minutes) {
  if (!finite(minutes) || minutes < 0) return "";
  if (minutes < 5) return "just now";
  if (minutes < 60) return `${Math.round(minutes)} min ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** "45 s", "12 min", "1 h 5 min". */
export function durationLabel(minutes) {
  if (!finite(minutes) || minutes <= 0) return "";
  if (minutes < 1) return `${Math.max(1, Math.round(minutes * 60))} s`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes - hours * 60);
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// ── Profiles ──

/**
 * Check a profile. `strict` (author input) fails on a bad value; otherwise a stored profile is repaired from the
 * defaults so an old or hand-edited document never breaks the tracker.
 */
export function normalizeProfile(raw, { strict = false } = {}) {
  const input = isRecord(raw) ? raw : {};
  const profile = { tracked: input.tracked !== false };
  for (const [key, { min, max, def }] of Object.entries(PROFILE_FIELDS)) {
    const value = input[key];
    if (value === undefined || value === null || value === "") profile[key] = def;
    else if (finite(Number(value)) && Number(value) >= min && Number(value) <= max) profile[key] = Number(value);
    else if (strict) fail(`${profileLabel(key)} must be between ${min} and ${max}.`);
    else profile[key] = def;
  }
  // Profiles saved before the two speeds existed had one responsiveness; it covers both until set apart.
  if (input.responsivenessHigh === undefined || input.responsivenessHigh === null || input.responsivenessHigh === "") {
    profile.responsivenessHigh = profile.responsiveness;
  }
  const ordered =
    profile.baseline < profile.everydayCeiling &&
    profile.everydayCeiling <= profile.releaseThreshold &&
    profile.releaseThreshold < profile.cantHold;
  if (!ordered) {
    if (strict) fail("Keep the order: baseline below the everyday ceiling, the ceiling at or below the release threshold, and the release threshold below the can't-hold point.");
    return { ...DEFAULT_PROFILE, tracked: profile.tracked };
  }
  const expression = typeof input.expression === "string" ? input.expression : "";
  if (expression && !Object.hasOwn(EXPRESSIONS, expression)) {
    if (strict) fail("Pick how they show it from the list.");
    profile.expression = "";
  } else profile.expression = expression;
  profile.expressionNote = clean(input.expressionNote, LIMITS.expressionNote);
  const name = clean(input.name, LIMITS.name);
  if (name) profile.name = name;
  return profile;
}

function profileLabel(key) {
  return {
    baseline: "Baseline",
    responsiveness: "Warm-up speed",
    responsivenessHigh: "Build-up speed",
    everydayCeiling: "Everyday ceiling",
    releaseThreshold: "Release threshold",
    cantHold: "Can't-hold point",
    releaseDrop: "Post-release drop",
    refractoryMinutes: "Refractory",
    fatiguePerRelease: "Fatigue per release",
    fatigueRecovery: "Fatigue recovery",
    fatigueRamp: "Fatigue ramp",
    roundSlowdown: "Slowdown per round",
    roundRecoveryHours: "Round recovery",
  }[key] ?? key;
}

export const profileOf = (profiles, key) => (isRecord(profiles?.[key]) ? normalizeProfile(profiles[key]) : { ...DEFAULT_PROFILE });

/** The profile in words, for the agent. No numbers. */
export function temperament(profile) {
  const words = [];
  words.push(profile.baseline < 8 ? "rarely interested unprompted" : profile.baseline < 20 ? "sometimes interested unprompted" : "often interested unprompted");
  words.push(profile.responsiveness < 0.8 ? "slow to warm up" : profile.responsiveness > 1.25 ? "quick to warm up" : "warms up at an ordinary pace");
  words.push(profile.responsivenessHigh < 0.8 ? "slow to build once heated" : profile.responsivenessHigh > 1.25 ? "quick to build once heated" : "builds at an ordinary pace once heated");
  words.push(profile.refractoryMinutes < 2 ? "ready again almost at once after release" : profile.refractoryMinutes <= 30 ? "needs a short break after release" : "needs a long break after release");
  if (profile.fatigueRamp >= 100 || profile.roundSlowdown >= 50) words.push("each further round takes a lot more out of them");
  else if (profile.fatigueRamp <= 10 && profile.roundSlowdown <= 10) words.push("can go round after round without wearing down much");
  return words;
}

export const countWord = (count) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);

// ── Stages ──

/** Lower bounds of each arousal stage. The middle stages scale with the release threshold. */
export function arousalBounds(profile) {
  const release = profile.releaseThreshold;
  return [0, 0.2 * release, 0.4 * release, 0.65 * release, release, profile.cantHold];
}

function rawStage(value, bounds) {
  let stage = 0;
  for (let index = 1; index < bounds.length; index += 1) if (value >= bounds[index]) stage = index;
  return stage;
}

/**
 * The stage for a value, given the stage before it. Moving up needs the bound plus the margin, moving down needs the
 * bound minus the margin. On the edge and Can't hold back are entered right at their threshold (the can't-hold point
 * can be the top of the bar), and left only the margin below it. Without a previous stage there is no margin.
 */
export function stageWithHysteresis(value, bounds, previous, { exactUpFrom = bounds.length } = {}) {
  if (!Number.isInteger(previous)) return rawStage(value, bounds);
  let stage = clamp(previous, 0, bounds.length - 1);
  while (stage < bounds.length - 1) {
    const margin = stage + 1 >= exactUpFrom ? 0 : HYSTERESIS;
    if (value >= bounds[stage + 1] + margin) stage += 1;
    else break;
  }
  while (stage > 0 && value < bounds[stage] - HYSTERESIS) stage -= 1;
  return stage;
}

export const arousalStage = (value, profile, previous = null) =>
  stageWithHysteresis(value, arousalBounds(profile), previous, { exactUpFrom: EDGE_STAGE });

export const fatigueStage = (value, previous = null) => stageWithHysteresis(value, FATIGUE_BOUNDS, previous);

// ── Chat state ──

export function emptyPerson(name = "") {
  return {
    name: clean(name, LIMITS.name),
    present: true,
    bar: null,
    stage: 0,
    fatigue: 0,
    fatigueStage: 0,
    refractoryLeft: 0,
    trend: "steady",
    lastChange: null,
    unfinished: false,
    releasedThisScene: false,
    sceneReleases: 0,
    strain: 0,
    overlay: [],
    dropped: [],
    outfitSeen: "",
    outfitSource: "",
    locks: { bar: false, overlay: false, custom: false },
    custom: {},
  };
}

export function emptyChatState() {
  return {
    mode: false,
    modeRequest: null,
    askDeclined: false,
    people: {},
    position: null,
    positionLocked: false,
    custom: {},
    clock: null,
    participants: [],
    notes: [],
  };
}

export function normalizeOverlay(input, { strict = false } = {}) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    if (strict) fail("Clothing changes must be a list.");
    return [];
  }
  const overlay = [];
  for (const raw of input) {
    if (!isRecord(raw)) continue;
    const item = clean(raw.item, LIMITS.piece);
    const state = CLOTHING_STATES.includes(raw.state) ? raw.state : null;
    if (!item || !state) {
      if (strict) fail("Each clothing change needs an item and a state (on, off, open, pushed aside or half off).");
      continue;
    }
    if (overlay.some((entry) => entry.item.toLowerCase() === item.toLowerCase())) continue;
    overlay.push({ item, state, where: state === "on" ? "" : clean(raw.where, LIMITS.where), ...(raw.added === true ? { added: true } : {}) });
    if (overlay.length >= LIMITS.overlay) break;
  }
  return overlay;
}

/** A position with person keys. `resolve` turns a ref or a name into a key; unknown people are dropped. */
export function normalizePosition(input, resolve = (value) => (isPersonKey(value) ? value : null)) {
  if (!isRecord(input)) return null;
  const label = clean(input.label, LIMITS.positionLabel);
  const placement = {};
  if (isRecord(input.placement)) {
    for (const [who, text] of Object.entries(input.placement)) {
      const key = resolve(who);
      const value = clean(text, LIMITS.placement);
      if (key && value) placement[key] = value;
    }
  }
  const contacts = [];
  if (Array.isArray(input.contacts)) {
    for (const raw of input.contacts) {
      if (!isRecord(raw)) continue;
      const a = resolve(raw.a);
      const b = resolve(raw.b);
      const partA = clean(raw.partA, LIMITS.part);
      const partB = clean(raw.partB, LIMITS.part);
      if (!a || !b || !partA || !partB) continue;
      contacts.push({ a, partA, b, partB });
      if (contacts.length >= LIMITS.contacts) break;
    }
  }
  if (!label && Object.keys(placement).length === 0 && contacts.length === 0) return null;
  return { label, placement, contacts };
}

function normalizeStoredPerson(raw) {
  const person = emptyPerson(raw?.name);
  if (!isRecord(raw)) return person;
  person.present = raw.present !== false;
  person.bar = finite(raw.bar) ? clamp(raw.bar, 0, BAR_MAX) : null;
  person.stage = Number.isInteger(raw.stage) ? clamp(raw.stage, 0, AROUSAL_STAGES.length - 1) : 0;
  person.fatigue = finite(raw.fatigue) ? clamp(raw.fatigue, 0, FATIGUE_MAX) : 0;
  person.fatigueStage = Number.isInteger(raw.fatigueStage) ? clamp(raw.fatigueStage, 0, FATIGUE_STAGES.length - 1) : 0;
  person.refractoryLeft = finite(raw.refractoryLeft) ? clamp(raw.refractoryLeft, 0, MAX_ELAPSED) : 0;
  person.trend = TRENDS.includes(raw.trend) ? raw.trend : "steady";
  person.lastChange =
    isRecord(raw.lastChange) && typeof raw.lastChange.word === "string" && finite(raw.lastChange.points)
      ? { word: clean(raw.lastChange.word, 20), points: raw.lastChange.points }
      : null;
  person.unfinished = raw.unfinished === true;
  person.releasedThisScene = raw.releasedThisScene === true;
  person.sceneReleases = Number.isInteger(raw.sceneReleases) ? clamp(raw.sceneReleases, 0, 99) : person.releasedThisScene ? 1 : 0;
  person.strain = finite(raw.strain) ? clamp(raw.strain, 0, 20) : 0;
  person.overlay = normalizeOverlay(raw.overlay);
  person.dropped = normalizeDropped(raw.dropped);
  person.outfitSeen = clean(raw.outfitSeen, LIMITS.outfit);
  person.outfitSource = clean(raw.outfitSource, 40);
  person.locks = {
    bar: raw.locks?.bar === true,
    overlay: raw.locks?.overlay === true,
    custom: raw.locks?.custom === true,
  };
  person.custom = isRecord(raw.custom) ? { ...raw.custom } : {};
  return person;
}

/** Repair a stored chat state to its current shape. Unknown parts are dropped, never trusted. */
export function normalizeChatState(raw) {
  const state = emptyChatState();
  if (!isRecord(raw)) return state;
  state.mode = raw.mode === true;
  state.modeRequest = !state.mode && raw.modeRequest === "on" ? "on" : null;
  state.askDeclined = raw.askDeclined === true;
  if (isRecord(raw.people)) {
    for (const [key, person] of Object.entries(raw.people)) if (isPersonKey(key)) state.people[key] = normalizeStoredPerson(person);
  }
  state.position = state.mode ? normalizePosition(raw.position) : null;
  state.positionLocked = raw.positionLocked === true;
  state.custom = isRecord(raw.custom) ? { ...raw.custom } : {};
  state.clock = normalizeClock(raw.clock);
  state.participants = Array.isArray(raw.participants) ? [...new Set(raw.participants.filter(isPersonKey))] : [];
  state.notes = Array.isArray(raw.notes) ? raw.notes.map((note) => clean(note, LIMITS.note)).filter(Boolean).slice(0, LIMITS.notes) : [];
  return state;
}

export function emptyChatDocument() {
  return { schemaVersion: SCHEMA_VERSION, settings: { agentMode: "ask", promptIntimateWhenOff: true }, states: {} };
}

export function chatSettings(document) {
  const settings = isRecord(document?.settings) ? document.settings : {};
  return {
    agentMode: AGENT_MODES.includes(settings.agentMode) ? settings.agentMode : "ask",
    promptIntimateWhenOff: settings.promptIntimateWhenOff !== false,
  };
}

/** The chat's current state and the anchor it came from. */
export function resolveChatState(document, messages) {
  const { anchor, value } = resolveAnchored(document?.states, messages);
  return { anchor, state: normalizeChatState(value) };
}

/**
 * The state an agent run on the newest reply starts from: the one before that reply. A rerun of the same reply then
 * replaces its result instead of adding the same changes again.
 */
export function resolveTurnBase(document, messages) {
  const current = currentAnchor(messages);
  const { anchor, value } = resolveAnchored(document?.states, messages, { skip: current === BASE_ANCHOR ? null : current });
  return { anchor, state: normalizeChatState(value) };
}

/** Store a state at an anchor, dropping anchors whose message is gone and the oldest past the limit. */
export function writeChatState(document, anchor, state, messages, now = new Date().toISOString(), { edit = null } = {}) {
  const states = isRecord(document?.states) ? { ...document.states } : {};
  const edits = anchorEdits(document, anchor);
  if (edit && REPLAYED_ACTIONS.has(edit.type)) edits.push(edit);
  states[anchor] = { ...normalizeChatState(state), ...(edits.length ? { edits: edits.slice(-LIMITS.edits) } : {}), updatedAt: now };
  const liveIds = new Set((messages ?? []).map((message) => message?.id).filter(Boolean));
  for (const key of Object.keys(states)) {
    if (key === BASE_ANCHOR || key === anchor) continue;
    if (!liveIds.has(key.slice(0, key.lastIndexOf(":")))) delete states[key];
  }
  const keys = Object.keys(states).filter((key) => key !== BASE_ANCHOR && key !== anchor);
  if (keys.length + 1 > LIMITS.anchors) {
    keys.sort((left, right) => String(states[left].updatedAt).localeCompare(String(states[right].updatedAt)));
    for (const key of keys.slice(0, keys.length + 1 - LIMITS.anchors)) delete states[key];
  }
  return { schemaVersion: SCHEMA_VERSION, settings: chatSettings(document), states };
}

/** The author's panel changes on one message, oldest first. */
export function anchorEdits(document, anchor) {
  const edits = document?.states?.[anchor]?.edits;
  return Array.isArray(edits) ? edits.filter((edit) => isRecord(edit) && REPLAYED_ACTIONS.has(edit.type)) : [];
}

/**
 * Apply the author's panel changes again after the tracker runs on the same message once more, so a correction holds
 * through a rerun. An edit that no longer applies is skipped.
 */
export function replayEdits(state, edits, options = {}) {
  let next = state;
  for (const edit of edits) {
    try {
      next = applyChatAction(next, edit, options).state;
    } catch {
      // A person or field that is gone: nothing to put back.
    }
  }
  return next;
}

// ── Custom fields ──

export function normalizeFields(input, { strict = false } = {}) {
  if (!Array.isArray(input)) {
    if (strict) fail("Custom fields must be a list.");
    return [];
  }
  const fields = [];
  for (const raw of input) {
    if (!isRecord(raw) || !FIELD_ID.test(String(raw.id))) {
      if (strict) fail("A custom field has no valid id.");
      continue;
    }
    const name = clean(raw.name, LIMITS.fieldName);
    if (!name) {
      if (strict) fail("A custom field needs a name.");
      continue;
    }
    if (fields.some((field) => field.id === raw.id)) continue;
    fields.push({
      id: raw.id,
      name,
      scope: FIELD_SCOPES.includes(raw.scope) ? raw.scope : "person",
      type: FIELD_TYPES.includes(raw.type) ? raw.type : "text",
      agent: raw.agent !== false,
      show: FIELD_SHOW.includes(raw.show) ? raw.show : "mode",
      hint: clean(raw.hint, LIMITS.fieldHint),
    });
  }
  if (fields.length > LIMITS.fields) {
    if (strict) fail(`Keep at most ${LIMITS.fields} custom fields.`);
    return fields.slice(0, LIMITS.fields);
  }
  return fields;
}

/** A field value in its type, or undefined when it can't be read. Null clears the value. */
export function fieldValue(field, raw) {
  if (raw === null || raw === "") return null;
  if (field.type === "number") {
    const number = Number(raw);
    return finite(number) ? clamp(Math.round(number), 0, 100) : undefined;
  }
  if (field.type === "bool") {
    if (typeof raw === "boolean") return raw;
    if (raw === "yes" || raw === "true") return true;
    if (raw === "no" || raw === "false") return false;
    return undefined;
  }
  const text = clean(String(raw), LIMITS.fieldText);
  return text || null;
}

function setCustomValues(target, input, fields, scope, { agentOnly }) {
  if (!isRecord(input)) return 0;
  let changed = 0;
  for (const [id, raw] of Object.entries(input)) {
    const field = fields.find((entry) => entry.id === id && entry.scope === scope);
    if (!field || (agentOnly && !field.agent)) continue;
    const value = fieldValue(field, raw);
    if (value === undefined) continue;
    if (value === null) {
      if (id in target) {
        delete target[id];
        changed += 1;
      }
    } else if (target[id] !== value) {
      target[id] = value;
      changed += 1;
    }
  }
  return changed;
}

const fieldText = (field, value) => (field.type === "bool" ? (value ? "yes" : "no") : String(value));

// ── Shared document: profiles, fields, supplies, last intimate ──

export function emptySharedDocument() {
  return { schemaVersion: SCHEMA_VERSION, profiles: {}, fields: [], separate: {}, supplies: {}, intimate: {} };
}

function readShared(data) {
  const document = isRecord(data) ? data : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    profiles: isRecord(document.profiles) ? { ...document.profiles } : {},
    fields: Array.isArray(document.fields) ? [...document.fields] : [],
    separate: isRecord(document.separate) ? { ...document.separate } : {},
    supplies: isRecord(document.supplies) ? { ...document.supplies } : {},
    intimate: isRecord(document.intimate) ? { ...document.intimate } : {},
  };
}

/** The scope a chat's supplies and last-intimate entries live in: everyone's, or a chat group kept apart. */
export function storyScope(chat) {
  const groupId = typeof chat?.groupId === "string" && chat.groupId ? chat.groupId : null;
  return groupId ? `group:${groupId}` : `chat:${chat?.id}`;
}

/**
 * Whether a story keeps its own supplies and last-intimate records. Each story does by default; sharing with other
 * stories is the opt-in. A story that already wrote last-intimate records to the shared list before 0.1.17, and has
 * no setting of its own, keeps using it so its records don't vanish.
 */
export function isSeparate(globalData, scopeKey) {
  const shared = readShared(globalData);
  const setting = shared.separate[scopeKey];
  if (setting === true || setting === false) return setting;
  return !Object.values(shared.intimate).some(
    (stored) => isRecord(stored) && Array.isArray(stored.versions) && stored.versions.some((version) => isRecord(version) && version.scope === scopeKey),
  );
}

/** Last-intimate entries the panel shows in a chat: only those about people in it, so other stories' people stay out. */
export function chatIntimate(intimate, keys) {
  const here = new Set(keys);
  return collapseIntimate(intimate).filter((entry) => entry.people.every((key) => here.has(key)));
}

function normalizeSource(source) {
  if (!isRecord(source)) return null;
  const { chatId, messageId, swipe } = source;
  if (typeof chatId !== "string" || typeof messageId !== "string" || !Number.isInteger(swipe) || swipe < 0) return null;
  return { chatId, messageId, swipe };
}

function isLive(source, chatId, index) {
  if (!source) return true;
  if (source.chatId !== chatId) return true;
  return index.has(source.messageId) && index.get(source.messageId) === source.swipe;
}

const sameSource = (left, right) =>
  Boolean(left && right) && left.chatId === right.chatId && left.messageId === right.messageId && left.swipe === right.swipe;

function liveVersion(versions, chatId, index, exclude = null) {
  if (!Array.isArray(versions)) return null;
  for (let at = versions.length - 1; at >= 0; at -= 1) {
    const source = normalizeSource(versions[at]?.source);
    if (sameSource(source, exclude)) continue;
    if (isLive(source, chatId, index)) return versions[at];
  }
  return null;
}

/** Drop the versions one reply wrote, so a rerun of that reply replaces them. */
function dropSource(map, source) {
  const exclude = normalizeSource(source);
  if (!exclude) return map;
  const next = {};
  for (const [id, stored] of Object.entries(map)) {
    if (!isRecord(stored) || !Array.isArray(stored.versions)) continue;
    const versions = stored.versions.filter((version) => !sameSource(normalizeSource(version?.source), exclude));
    if (versions.length > 0) next[id] = { ...stored, versions };
  }
  return next;
}

/** Whether a shared document holds anything a reply wrote. */
export function hasSource(data, source) {
  const exclude = normalizeSource(source);
  if (!exclude) return false;
  const document = readShared(data);
  return [document.supplies, document.intimate].some((map) =>
    Object.values(map).some((stored) => Array.isArray(stored?.versions) && stored.versions.some((version) => sameSource(normalizeSource(version?.source), exclude))),
  );
}

function pushVersion(stored, version) {
  const versions = Array.isArray(stored?.versions) ? [...stored.versions, version] : [version];
  return { ...(isRecord(stored) ? stored : {}), versions: versions.slice(-LIMITS.versions) };
}

/** Drop versions that came from replies of this chat that no longer exist. */
function pruneVersions(map, chatId, messages) {
  const ids = new Set((messages ?? []).map((message) => message?.id).filter(Boolean));
  const next = {};
  for (const [id, stored] of Object.entries(map)) {
    if (!isRecord(stored) || !Array.isArray(stored.versions)) continue;
    const versions = stored.versions.filter((version) => {
      const source = normalizeSource(version?.source);
      return !source || source.chatId !== chatId || ids.has(source.messageId);
    });
    if (versions.length > 0) next[id] = { ...stored, versions };
  }
  return next;
}

export function normalizeSupply(raw, { strict = false } = {}) {
  if (!isRecord(raw)) {
    if (strict) fail("A supply must be an object.");
    return null;
  }
  const item = clean(raw.item, LIMITS.item);
  if (!item) {
    if (strict) fail("A supply needs a name.");
    return null;
  }
  const quantity = raw.quantity === undefined || raw.quantity === null ? "" : clean(String(raw.quantity), LIMITS.quantity);
  return { item, quantity, holder: clean(raw.holder, LIMITS.holder), note: clean(raw.note, LIMITS.note) };
}

/** What one chat sees of the shared layer: profiles and fields from the global document, the rest from its scope. */
export function resolveShared(globalData, scopeData, chatId, messages, { exclude = null } = {}) {
  const global = readShared(globalData);
  const scope = readShared(scopeData ?? globalData);
  const index = messageIndex(messages);
  const profiles = {};
  for (const [key, raw] of Object.entries(global.profiles)) if (isPersonKey(key)) profiles[key] = normalizeProfile(raw);
  const supplies = [];
  for (const [id, stored] of Object.entries(scope.supplies)) {
    if (!SUPPLY_ID.test(id) || !isRecord(stored)) continue;
    const version = liveVersion(stored.versions, chatId, index, normalizeSource(exclude));
    if (!version || version.removed === true) continue;
    const supply = normalizeSupply(version);
    if (!supply) continue;
    supplies.push({ id, ...supply, locked: stored.locked === true, byAgent: normalizeSource(version.source) !== null });
  }
  supplies.sort((left, right) => left.item.localeCompare(right.item));
  const intimate = [];
  for (const [key, stored] of Object.entries(scope.intimate)) {
    if (!INTIMATE_KEY.test(key) || !isRecord(stored)) continue;
    const version = liveVersion(stored.versions, chatId, index, normalizeSource(exclude));
    if (!version || version.removed === true) continue;
    intimate.push({
      key,
      people: key.startsWith("pair:") ? key.slice(5).split("|") : [key.slice(7)],
      clock: normalizeClock(version.clock),
      chatId: typeof version.chatId === "string" ? version.chatId : null,
      scope: typeof version.scope === "string" ? version.scope : null,
      names: isRecord(version.names) ? version.names : {},
      byAgent: normalizeSource(version.source) !== null,
    });
  }
  return { profiles, fields: normalizeFields(global.fields), supplies, intimate };
}

/**
 * Apply supply and last-intimate changes to a shared document. `source` is the reply for agent changes, null for
 * the author's own edits. Returns the new document data.
 */
export function applySharedChanges(data, chatId, messages, changes, { source = null, scope = null, now = new Date().toISOString(), clock = null, makeId = () => newId("s") } = {}) {
  const document = readShared(data);
  document.supplies = dropSource(pruneVersions(document.supplies, chatId, messages), source);
  document.intimate = dropSource(pruneVersions(document.intimate, chatId, messages), source);
  const live = resolveShared(document, document, chatId, messages);
  const stamp = (fields) => ({ ...fields, source, at: now });
  for (const raw of changes?.supplies?.add ?? []) {
    const supply = normalizeSupply(raw);
    if (!supply) continue;
    const existing = live.supplies.find((entry) => entry.item.toLowerCase() === supply.item.toLowerCase() && (!supply.holder || entry.holder.toLowerCase() === supply.holder.toLowerCase()));
    if (existing) {
      if (existing.locked && source) continue;
      document.supplies[existing.id] = pushVersion(document.supplies[existing.id], stamp({ ...existing, ...supply, holder: supply.holder || existing.holder }));
      continue;
    }
    if (Object.keys(document.supplies).length >= LIMITS.supplies) continue;
    const id = makeId();
    document.supplies[id] = pushVersion(null, stamp(supply));
  }
  for (const raw of changes?.supplies?.update ?? []) {
    const existing = live.supplies.find((entry) => entry.id === raw?.id);
    if (!existing || (existing.locked && source)) continue;
    const merged = normalizeSupply({ ...existing, ...Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined)) });
    if (!merged) continue;
    const before = normalizeSupply(existing);
    if (JSON.stringify(before) === JSON.stringify(merged)) continue;
    document.supplies[existing.id] = pushVersion(document.supplies[existing.id], stamp(merged));
  }
  for (const id of changes?.supplies?.remove ?? []) {
    const existing = live.supplies.find((entry) => entry.id === id);
    if (!existing || (existing.locked && source)) continue;
    document.supplies[id] = pushVersion(document.supplies[id], stamp({ ...normalizeSupply(existing), removed: true }));
  }
  for (const { id, locked } of changes?.supplies?.lock ?? []) {
    if (isRecord(document.supplies[id])) document.supplies[id] = { ...document.supplies[id], locked: locked === true };
  }
  for (const entry of changes?.intimate?.set ?? []) {
    if (!INTIMATE_KEY.test(String(entry?.key))) continue;
    if (!document.intimate[entry.key] && Object.keys(document.intimate).length >= LIMITS.intimate) continue;
    const names = isRecord(entry.names)
      ? Object.fromEntries(Object.entries(entry.names).filter(([key]) => isPersonKey(key)).map(([key, name]) => [key, clean(name, LIMITS.name)]).filter(([, name]) => name))
      : {};
    document.intimate[entry.key] = pushVersion(document.intimate[entry.key], stamp({
      clock: typeof entry.when === "string" ? clockFromText(entry.when, clock) : normalizeClock(entry.clock),
      chatId,
      scope,
      names,
    }));
  }
  for (const key of changes?.intimate?.remove ?? []) {
    if (document.intimate[key]) document.intimate[key] = pushVersion(document.intimate[key], stamp({ removed: true }));
  }
  return document;
}

/** Author changes to the global document only: profiles, custom fields, and which stories keep their own records. */
export function applyGlobalSettings(data, change) {
  const document = readShared(data);
  if (change.type === "profile") {
    if (!isPersonKey(change.key)) fail("That person is not valid.");
    document.profiles[change.key] = normalizeProfile(change.profile, { strict: true });
  } else if (change.type === "resetProfile") {
    delete document.profiles[change.key];
  } else if (change.type === "fields") {
    document.fields = normalizeFields(change.fields, { strict: true });
  } else if (change.type === "separate") {
    if (typeof change.scope !== "string" || !change.scope) fail("That story is not valid.");
    // Stored both ways: off means this story shares the list with other stories that do.
    document.separate[change.scope] = change.on === true;
  } else fail("Unknown settings change.");
  return document;
}

// ── The turn: time, agent changes, maths ──

/** Move the bar toward the baseline outside a scene, count down refractory, and let fatigue wear off. */
export function passTime(person, profile, minutes, modeOn) {
  const hours = minutes / 60;
  const next = { ...person };
  next.refractoryLeft = Math.max(0, round(next.refractoryLeft - minutes));
  next.fatigue = Math.max(0, round(next.fatigue - profile.fatigueRecovery * hours));
  // Each recent release wears off over the person's round recovery time.
  next.strain = Math.max(0, Math.round((next.strain - hours / profile.roundRecoveryHours) * 100) / 100);
  if (!modeOn && next.bar !== null && !next.locks.bar) {
    const step = DRIFT_PER_HOUR * hours * (next.unfinished ? 0.5 : 1);
    if (next.bar > profile.baseline) next.bar = Math.max(profile.baseline, round(next.bar - step));
    else if (next.bar < profile.baseline) next.bar = Math.min(profile.baseline, round(next.bar + step));
  }
  return next;
}

/**
 * The person's speed at a point on the bar: the warm-up speed up to Interested, the build-up speed from Heated, and a
 * straight blend between the two in the middle.
 */
export function responsivenessAt(profile, bar) {
  const bounds = arousalBounds(profile);
  const low = bounds[1];
  const high = bounds[3];
  const share = high > low ? clamp((bar - low) / (high - low), 0, 1) : 1;
  return profile.responsiveness + (profile.responsivenessHigh - profile.responsiveness) * share;
}

/**
 * Points for an arousal change word, after the taper near the top, the person's speed at that point, refractory and
 * fatigue. Outside intimate mode a gain is at most "strong": flirting alone never surges.
 */
export function changePoints(word, profile, person, { modeOn = true } = {}) {
  let key = typeof word === "string" ? word.trim().toLowerCase() : "";
  let points = CHANGES[key];
  if (!finite(points)) return 0;
  if (points <= 0) return points;
  if (!modeOn && points > CHANGES.strong) {
    points = CHANGES.strong;
    key = "strong";
  }
  const bar = finite(person.bar) ? person.bar : profile.baseline;
  const zone = bar >= profile.releaseThreshold ? TAPER.edge : bar >= arousalBounds(profile)[3] ? TAPER.heated : null;
  if (zone) points *= zone[key] ?? 1;
  let gain = points * responsivenessAt(profile, bar);
  if (person.refractoryLeft > 0) gain *= 0.25;
  if (person.fatigueStage >= SPENT_STAGE) gain *= 0.5;
  gain *= roundFactor(profile, person);
  return round(gain);
}

/** How much slower arousal builds after recent releases: one step of the slowdown per recent release. */
export function roundFactor(profile, person) {
  return (1 - profile.roundSlowdown / 100) ** (person.strain ?? 0);
}

/** How much more a release tires someone who has had recent ones: the ramp compounds per recent release. */
export function releaseFatigue(profile, person, intensity = 1, exertion = 1) {
  return profile.fatiguePerRelease * intensity * exertion * (1 + profile.fatigueRamp / 100) ** (person.strain ?? 0);
}

function settle(person, profile, modeOn, { fresh = false } = {}) {
  const next = { ...person };
  if (next.bar === null) next.bar = profile.baseline;
  const ceiling = modeOn ? BAR_MAX : profile.everydayCeiling;
  if (!next.locks.bar) next.bar = clamp(round(next.bar), 0, ceiling);
  if (next.unfinished && next.bar <= profile.baseline + 5) next.unfinished = false;
  next.stage = arousalStage(next.bar, profile, fresh ? null : next.stage);
  next.fatigue = clamp(round(next.fatigue), 0, FATIGUE_MAX);
  next.fatigueStage = fatigueStage(next.fatigue, fresh ? null : next.fatigueStage);
  return next;
}

/**
 * Pieces the author marked as not worn: the outfit from another tracker names them by mistake. Kept as the outfit's own
 * wording so the panel can match them.
 */
export function normalizeDropped(input) {
  if (!Array.isArray(input)) return [];
  const dropped = [];
  for (const raw of input) {
    const item = clean(raw, LIMITS.piece);
    if (!item || dropped.some((other) => other.toLowerCase() === item.toLowerCase())) continue;
    dropped.push(item);
    if (dropped.length >= LIMITS.overlay) break;
  }
  return dropped;
}

/** True when the outfit text still mentions the piece: one of its words of three letters or more appears in it. */
function outfitMentions(text, item) {
  const words = item.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);
  return words.length === 0 || words.some((word) => text.includes(word));
}

/** The pieces of an outfit the other trackers wrote as a list: "White shirt (open); jeans. Off: tie". Prose gives none. */
const listedPieces = (text) => (text.includes(";") ? text.split(/;|\.\s+/u).filter((piece) => piece.trim()) : []);

/**
 * Whether a piece the last outfit listed by name is gone from this one, so "White shirt" ends when a light blue shirt is
 * worn. Names the last outfit didn't have in full, such as the model's own wording, are never judged gone.
 */
function pieceGone(before, text, item) {
  const words = item.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);
  const listed = (pieces) => pieces.some((piece) => words.every((word) => piece.includes(word)));
  if (!words.length || !listed(listedPieces(before))) return false;
  const now = listedPieces(text);
  return !listed(now.length ? now : [text]);
}

/** A not-worn mark lasts while the outfit still names the piece; once the other tracker drops it, the mark goes too. */
export function reconcileDropped(dropped, outfit, before = "") {
  const text = clean(outfit, LIMITS.outfit).toLowerCase();
  if (!text) return dropped;
  const last = clean(before, LIMITS.outfit).toLowerCase();
  return dropped.filter((item) => outfitMentions(text, item) && !pieceGone(last, text, item));
}

/** Whether a reported clothing piece is one the author marked as not worn. */
function isDroppedPiece(dropped, item) {
  const name = item.toLowerCase();
  return dropped.some((other) => {
    const mark = other.toLowerCase();
    return mark === name || mark.includes(name) || name.includes(mark);
  });
}

/**
 * Overlay entries whose garment the outfit no longer mentions are dropped. An unknown outfit drops nothing, and a piece
 * the author added by hand stays.
 */
export function reconcileOverlay(overlay, outfit, before = "") {
  const text = clean(outfit, LIMITS.outfit).toLowerCase();
  if (!text) return overlay;
  const last = clean(before, LIMITS.outfit).toLowerCase();
  return overlay.filter((entry) => entry.added || (outfitMentions(text, entry.item) && !pieceGone(last, text, entry.item)));
}

function intimateEntries(keys, clock, names) {
  const entries = keys.map((key) => ({ key: `person:${key}`, clock, names }));
  for (let left = 0; left < keys.length; left += 1) {
    for (let right = left + 1; right < keys.length; right += 1) entries.push({ key: pairKey(keys[left], keys[right]), clock, names });
  }
  return entries;
}

const namesOf = (state, keys) => Object.fromEntries(keys.map((key) => [key, state.people[key]?.name ?? ""]));

function turnOn(state) {
  state.mode = true;
  state.modeRequest = null;
  state.askDeclined = false;
  state.participants = [];
  for (const person of Object.values(state.people)) {
    person.releasedThisScene = false;
    person.sceneReleases = 0;
  }
}

/**
 * Close the scene: anyone left at the edge without release is Unfinished, bars are cut back to the everyday ceiling,
 * the position goes, and last intimate is written for the scene's participants.
 */
function turnOff(state, profiles) {
  const intimate = [];
  if (state.mode) {
    const participants = state.participants.filter((key) => state.people[key] && profileOf(profiles, key).tracked);
    if (participants.length > 0) intimate.push(...intimateEntries(participants, state.clock, namesOf(state, participants)));
    for (const key of participants) {
      const person = state.people[key];
      if (!person.releasedThisScene && person.stage >= EDGE_STAGE) person.unfinished = true;
    }
  }
  state.mode = false;
  state.modeRequest = null;
  state.position = null;
  state.participants = [];
  for (const [key, person] of Object.entries(state.people)) state.people[key] = settle(person, profileOf(profiles, key), false);
  if (Object.values(state.people).some((person) => person.overlay.some((entry) => entry.state !== "on"))) {
    state.notes = [...state.notes, "Some clothes are still off or open after the scene. Clear them here once everyone is dressed, or check that the persona and character trackers show the new outfits."].slice(0, LIMITS.notes);
  }
  return intimate;
}

function addParticipant(state, key) {
  if (state.mode && key && !state.participants.includes(key)) state.participants.push(key);
}

function cloneState(state) {
  return normalizeChatState(JSON.parse(JSON.stringify(state)));
}

/**
 * Bring the state up to this reply: the people of the scene, their outfits, and the story time that passed.
 * `roster` is [{key, name, present, outfit, outfitSource}].
 */
export function advanceState(previous, { roster = [], clock = null, profiles = {} } = {}) {
  const state = cloneState(previous);
  const minutes = elapsedMinutes(state.clock, clock);
  if (clock) state.clock = clock;
  state.notes = [];
  const seen = new Set();
  for (const entry of roster) {
    if (!isPersonKey(entry?.key)) continue;
    seen.add(entry.key);
    const person = state.people[entry.key] ?? emptyPerson(entry.name);
    person.name = clean(entry.name, LIMITS.name) || person.name;
    person.present = entry.present !== false;
    if (typeof entry.outfit === "string") {
      const before = person.outfitSeen;
      person.outfitSeen = clean(entry.outfit, LIMITS.outfit);
      person.outfitSource = clean(entry.outfitSource, 40);
      person.overlay = reconcileOverlay(person.overlay, person.outfitSeen, before);
      person.dropped = reconcileDropped(person.dropped, person.outfitSeen, before);
    }
    state.people[entry.key] = person;
  }
  for (const [key, person] of Object.entries(state.people)) {
    if (!seen.has(key) && roster.length > 0) person.present = false;
    const profile = profileOf(profiles, key);
    state.people[key] = settle(passTime(person, profile, minutes, state.mode), profile, state.mode);
    state.people[key].lastChange = null;
    // Where the bar stood at the start of this reply, for the trend the agent turn records. Never stored.
    state.people[key].turnStart = person.bar ?? profile.baseline;
  }
  return { state, minutes };
}

function namedPosition(position, named) {
  if (!position) return position;
  return {
    label: named(position.label),
    placement: Object.fromEntries(Object.entries(position.placement).map(([key, text]) => [key, named(text)])),
    contacts: position.contacts.map((contact) => ({ ...contact, partA: named(contact.partA), partB: named(contact.partB) })),
  };
}

/**
 * Apply an agent result to a state already brought up to this reply. `resolve` turns a ref or a name into a person
 * key. Returns the new state, the shared changes (supplies, last intimate) and a summary for diagnostics.
 */
export function applyAgentResult(input, result, { profiles = {}, fields = [], agentMode = "ask", resolve = () => null, supplyIds = [] } = {}) {
  const state = cloneState(input);
  const starts = Object.fromEntries(Object.entries(isRecord(input?.people) ? input.people : {}).map(([key, person]) => [key, person?.turnStart]));
  const shared = { supplies: { add: [], update: [], remove: [] }, intimate: { set: [] } };
  const summary = { mode: null, people: 0, releases: 0, early: [], position: false, supplies: 0, custom: 0 };
  const update = isRecord(result?.updates) ? result.updates : isRecord(result) ? result : {};
  // The agent sometimes writes refs ("facing p2") inside its own text; the main model knows people by name.
  const named = (text) =>
    typeof text === "string"
      ? text.replace(/\bp(\d{1,2})\b/giu, (ref) => {
          const key = resolve(ref.toLowerCase());
          return (key && state.people[key]?.name) || ref;
        })
      : text;

  // Intimate mode first, so the rest of the reply is read in the right mode.
  if (update.mode === "on" && !state.mode) {
    if (agentMode === "auto") {
      turnOn(state);
      summary.mode = "on";
    } else if (agentMode === "ask" && !state.askDeclined) {
      state.modeRequest = "on";
      summary.mode = "asked";
    }
  }
  const closing = update.mode === "off" && state.mode && agentMode !== "manual";

  // The position comes before the people, so a release this reply knows who it was with.
  if (state.mode && !state.positionLocked && update.position !== undefined) {
    const position = update.position === null ? null : namedPosition(normalizePosition(update.position, resolve), named);
    if (JSON.stringify(position) !== JSON.stringify(state.position)) {
      state.position = position;
      summary.position = true;
    }
    for (const key of Object.keys(position?.placement ?? {})) addParticipant(state, key);
    for (const contact of position?.contacts ?? []) {
      addParticipant(state, contact.a);
      addParticipant(state, contact.b);
    }
  }

  const exertion = EXERTION[update.exertion] ?? 1;
  const people = isRecord(update.people) ? update.people : {};
  const worded = new Set();
  for (const [who, change] of Object.entries(people)) {
    const key = resolve(who);
    if (!key || !isRecord(change)) continue;
    const word = typeof change.arousal === "string" ? change.arousal.trim().toLowerCase() : "";
    if (word && word !== "none" && finite(CHANGES[word])) worded.add(key);
    const profile = profileOf(profiles, key);
    if (!profile.tracked) continue;
    let person = state.people[key] ?? emptyPerson(who);
    if (person.bar === null) person.bar = profile.baseline;
    let touched = false;

    const points = changePoints(change.arousal, profile, person, { modeOn: state.mode });
    const barBefore = person.bar;
    if (points !== 0 && !person.locks.bar) {
      person.bar += points;
      touched = true;
    }
    // The story is canon: when it shows someone on the verge, the bar catches up to the edge.
    if (change.close === true && state.mode && !person.locks.bar && person.refractoryLeft <= 0 && person.bar < profile.releaseThreshold) {
      person.bar = profile.releaseThreshold;
      touched = true;
    }
    person = settle(person, profile, state.mode);
    if (worded.has(key) || change.close === true) person.lastChange = { word: change.close === true ? "close" : word, points: round(person.bar - barBefore) };

    if (change.held === true && !person.releasedThisScene && person.bar >= profile.releaseThreshold - 10) {
      person.unfinished = true;
      touched = true;
    }

    const intensity = INTENSITY[change.release];
    if (intensity) {
      // The story is canon: a release it shows is always recorded. One that came before the tracker expected it is
      // noted, so the panel shows where the pacing slipped.
      const name = person.name || who;
      const early = !state.mode
        ? "while intimate mode was off"
        : person.refractoryLeft > 0
          ? "during afterglow"
          : person.stage < EDGE_STAGE
            ? `early, at ${Math.round(person.bar)}`
            : null;
      if (early) {
        summary.early.push(`${name}: ${early}`);
        state.notes.push(`${name}'s release came ${early}.`);
      }
      if (!person.locks.bar) person.bar = round(Math.max(person.bar, profile.releaseThreshold) * (1 - profile.releaseDrop / 100));
      person.refractoryLeft = profile.refractoryMinutes;
      person.unfinished = false;
      person.releasedThisScene = true;
      person.fatigue += releaseFatigue(profile, person, intensity, exertion);
      person.sceneReleases = Math.min(99, (person.sceneReleases ?? 0) + 1);
      person.strain = Math.min(20, (person.strain ?? 0) + 1);
      summary.releases += 1;
      addParticipant(state, key);
      const partners = state.participants.filter((other) => other !== key);
      state.people[key] = person;
      const names = namesOf(state, [key, ...partners]);
      shared.intimate.set.push({ key: `person:${key}`, clock: state.clock, names });
      for (const other of partners) shared.intimate.set.push({ key: pairKey(key, other), clock: state.clock, names });
      person.lastChange = { word: "release", points: round(person.bar - barBefore) };
      touched = true;
    }

    if (change.slept === true) {
      person.fatigue = 0;
      person.strain = 0;
      touched = true;
    }

    if (Array.isArray(change.clothing) && !person.locks.overlay) {
      const same = (left, right) => left.item.toLowerCase() === right.item.toLowerCase();
      const reported = normalizeOverlay(change.clothing)
        .filter((entry) => entry.state !== "on")
        .map(({ added, ...entry }) => ({ ...entry, item: named(entry.item), where: named(entry.where) }))
        .filter((entry) => !isDroppedPiece(person.dropped, entry.item));
      // The author's own entries: pieces they added, and pieces they put back on though the outfit says otherwise.
      const authored = person.overlay.filter((entry) => entry.added || entry.state === "on");
      const overlay = reported.length
        ? [
            ...reported.map((entry) => (authored.some((other) => other.added && same(other, entry)) ? { ...entry, added: true } : entry)),
            ...authored.filter((entry) => !reported.some((other) => same(other, entry))),
          ]
        : // Everyone dressed again: added pieces are back on and stay listed, and back-on marks stay.
          authored.map((entry) => (entry.added ? { ...entry, state: "on", where: "" } : entry));
      // Outside a scene clothes can only go back on, never come off.
      const grows = overlay.some((entry) => entry.state !== "on" && !person.overlay.some((other) => same(other, entry) && other.state === entry.state));
      if ((state.mode || !grows) && JSON.stringify(overlay) !== JSON.stringify(person.overlay)) {
        person.overlay = overlay;
        touched = true;
      }
    }

    if (!person.locks.custom) summary.custom += setCustomValues(person.custom, change.custom, fields, "person", { agentOnly: true });

    if (touched && (points > 0 || person.overlay.length > 0 || intensity)) addParticipant(state, key);
    state.people[key] = settle(person, profile, state.mode);
    if (touched) summary.people += 1;
  }

  summary.custom += setCustomValues(state.custom, update.custom, fields, "scene", { agentOnly: true });

  // Outside a scene, a reply with nothing charged in it for someone lets their bar ease back toward the baseline.
  if (!state.mode) {
    for (const [key, person] of Object.entries(state.people)) {
      const profile = profileOf(profiles, key);
      if (worded.has(key) || !person.present || !profile.tracked || person.locks.bar || !finite(person.bar)) continue;
      const step = QUIET_COOL * (person.unfinished ? 0.5 : 1);
      const bar = person.bar > profile.baseline
        ? Math.max(profile.baseline, person.bar - step)
        : Math.min(profile.baseline, person.bar + step);
      if (bar !== person.bar) {
        const settled = settle({ ...person, bar }, profile, state.mode);
        state.people[key] = { ...settled, lastChange: { word: "quiet", points: round(settled.bar - person.bar) } };
      }
    }
  }

  if (state.mode && isRecord(update.supplies)) {
    const known = new Set(supplyIds);
    shared.supplies.add = (Array.isArray(update.supplies.add) ? update.supplies.add : []).slice(0, 6);
    shared.supplies.update = (Array.isArray(update.supplies.update) ? update.supplies.update : []).filter((entry) => known.has(entry?.id));
    shared.supplies.remove = (Array.isArray(update.supplies.remove) ? update.supplies.remove : []).filter((id) => known.has(id));
    summary.supplies = shared.supplies.add.length + shared.supplies.update.length + shared.supplies.remove.length;
  }

  if (closing) {
    shared.intimate.set.push(...turnOff(state, profiles));
    summary.mode = "off";
  }
  for (const [key, person] of Object.entries(state.people)) {
    if (finite(starts[key]) && finite(person.bar)) {
      const moved = person.bar - starts[key];
      person.trend = moved >= TREND_STEP ? "rising" : moved <= -TREND_STEP ? "cooling" : "steady";
    }
  }
  state.notes = state.notes.slice(0, LIMITS.notes);
  return { state, shared, summary };
}

/** Author edits to the chat state, on the current reply. Returns the new state and any last-intimate entries. */
export function applyChatAction(input, action, { profiles = {}, fields = [] } = {}) {
  const state = cloneState(input);
  let intimate = [];
  const personOf = (key) => {
    if (!isPersonKey(key)) fail("That person is not valid.");
    return state.people[key] ?? emptyPerson();
  };
  switch (action?.type) {
    case "setMode":
      if (action.on === true && !state.mode) turnOn(state);
      else if (action.on !== true && state.mode) intimate = turnOff(state, profiles);
      break;
    case "answerAsk":
      if (action.yes === true) turnOn(state);
      else {
        state.modeRequest = null;
        state.askDeclined = true;
      }
      break;
    case "setPerson": {
      const key = action.key;
      const profile = profileOf(profiles, key);
      let person = personOf(key);
      let fresh = false;
      if (action.bar !== undefined) {
        const bar = Number(action.bar);
        if (!finite(bar)) fail("The arousal bar needs a number.");
        person.bar = clamp(bar, 0, BAR_MAX);
        fresh = true;
      }
      if (action.fatigue !== undefined) {
        const fatigue = Number(action.fatigue);
        if (!finite(fatigue)) fail("Fatigue needs a number.");
        person.fatigue = clamp(fatigue, 0, FATIGUE_MAX);
        fresh = true;
      }
      if (action.refractoryLeft !== undefined) {
        const left = Number(action.refractoryLeft);
        person.refractoryLeft = finite(left) ? clamp(left, 0, MAX_ELAPSED) : 0;
      }
      if (action.unfinished !== undefined) person.unfinished = action.unfinished === true;
      if (action.strain !== undefined) {
        const strain = Number(action.strain);
        person.strain = finite(strain) ? clamp(strain, 0, 20) : 0;
      }
      if (action.sceneReleases !== undefined) {
        const count = Number(action.sceneReleases);
        person.sceneReleases = Number.isInteger(count) ? clamp(count, 0, 99) : 0;
        person.releasedThisScene = person.sceneReleases > 0;
      }
      if (action.overlay !== undefined) person.overlay = normalizeOverlay(action.overlay, { strict: true });
      if (action.dropped !== undefined) {
        person.dropped = normalizeDropped(action.dropped);
        person.overlay = person.overlay.filter((entry) => entry.added || !isDroppedPiece(person.dropped, entry.item));
      }
      if (isRecord(action.locks)) {
        for (const lock of ["bar", "overlay", "custom"]) if (typeof action.locks[lock] === "boolean") person.locks[lock] = action.locks[lock];
      }
      if (action.custom !== undefined) setCustomValues(person.custom, action.custom, fields, "person", { agentOnly: false });
      if (typeof action.name === "string" && !person.name) person.name = clean(action.name, LIMITS.name);
      // The author's own value counts as is: the ceiling and the margin don't apply to it.
      const locks = person.locks;
      person.locks = { ...locks, bar: true };
      person = settle(person, profile, state.mode, { fresh });
      person.locks = locks;
      state.people[key] = person;
      break;
    }
    case "setPosition":
      if (action.position !== undefined) state.position = state.mode ? normalizePosition(action.position) : null;
      if (typeof action.locked === "boolean") state.positionLocked = action.locked;
      break;
    case "setSceneCustom":
      setCustomValues(state.custom, action.custom, fields, "scene", { agentOnly: false });
      break;
    case "clearNotes":
      state.notes = [];
      break;
    default:
      fail("Unknown change.");
  }
  return { state, intimate };
}

// ── What the agent reads ──

/** Short refs (p1, p2…) for the agent, and a resolver that also accepts names. */
export function peopleRefs(roster) {
  const refs = {};
  const list = [];
  roster.forEach((person, index) => {
    const ref = `p${index + 1}`;
    refs[ref] = person.key;
    list.push({ ref, ...person });
  });
  const byName = new Map();
  for (const person of roster) {
    const name = clean(person.name, LIMITS.name).toLowerCase();
    if (!name) continue;
    if (!byName.has(name)) byName.set(name, person.key);
    const first = name.split(" ")[0];
    if (first && !byName.has(first)) byName.set(first, person.key);
  }
  const resolve = (value) => {
    const text = clean(String(value ?? ""), LIMITS.name);
    if (refs[text]) return refs[text];
    if (isPersonKey(text) && roster.some((person) => person.key === text)) return text;
    return byName.get(text.toLowerCase()) ?? null;
  };
  return { refs, list, resolve };
}

/**
 * The context the agent reads, as words and stages. `roster` is [{key, name, role, present}] in ref order.
 * `extra.personaCondition` is the persona tracker's Condition and Sleep & food rows, for fatigue.
 */
export function agentContext(state, { roster = [], profiles = {}, fields = [], supplies = [], agentMode = "ask", extra = {} } = {}) {
  const { list } = peopleRefs(roster);
  const refOf = Object.fromEntries(list.map((person) => [person.key, person.ref]));
  const people = [];
  for (const entry of list) {
    const profile = profileOf(profiles, entry.key);
    if (!profile.tracked) {
      people.push({ ref: entry.ref, name: entry.name, notTracked: true });
      continue;
    }
    const person = state.people[entry.key] ?? emptyPerson(entry.name);
    const bar = person.bar ?? profile.baseline;
    const stage = arousalStage(bar, profile, person.stage);
    const view = {
      ref: entry.ref,
      name: entry.name,
      role: entry.role,
      inScene: entry.present !== false,
      arousal: AROUSAL_STAGES[stage],
      fatigue: FATIGUE_STAGES[person.fatigueStage],
      temperament: temperament(profile),
    };
    const tags = [];
    if (person.refractoryLeft > 0) tags.push("afterglow: can't reach release yet");
    if (person.unfinished) tags.push("unfinished: was left on the edge");
    if (person.sceneReleases > 0) tags.push(`released ${countWord(person.sceneReleases)} this scene`);
    if (person.strain >= 0.5) tags.push("recent releases: tiring faster and slower to build each round");
    if (tags.length) view.tags = tags;
    if (state.mode) {
      view.canRelease = stage >= EDGE_STAGE && person.refractoryLeft <= 0;
      view.outfit = person.outfitSeen || "unknown";
      view.clothingChanges = person.overlay;
    } else if (person.overlay.length > 0) view.clothingChanges = person.overlay;
    if (person.dropped.length && view.outfit) view.notWorn = person.dropped;
    const locked = Object.entries(person.locks).filter(([, value]) => value).map(([lock]) => (lock === "overlay" ? "clothing" : lock === "bar" ? "arousal" : "custom"));
    if (locked.length) view.locked = locked;
    const custom = fields.filter((field) => field.scope === "person" && field.agent);
    if (custom.length) view.custom = Object.fromEntries(custom.map((field) => [field.id, person.custom[field.id] ?? null]));
    people.push(view);
  }
  const context = {
    intimateMode: state.mode ? "on" : "off",
    modeSwitch: agentMode,
    people,
  };
  if (state.modeRequest) context.askPending = true;
  if (state.askDeclined && !state.mode) context.askDeclined = true;
  if (state.mode) {
    context.position = state.position
      ? {
          label: state.position.label,
          placement: Object.fromEntries(Object.entries(state.position.placement).map(([key, text]) => [refOf[key] ?? key, text])),
          contacts: state.position.contacts.map((contact) => ({ ...contact, a: refOf[contact.a] ?? contact.a, b: refOf[contact.b] ?? contact.b })),
        }
      : null;
    if (state.positionLocked) context.positionLocked = true;
    context.supplies = supplies.map(({ id, item, quantity, holder, note, locked }) => ({ id, item, quantity, holder, note: note || undefined, locked: locked || undefined }));
  }
  const customFields = fields.filter((field) => field.agent).map(({ id, name, scope, type, hint }) => ({ id, name, scope, type, hint: hint || undefined }));
  if (customFields.length) {
    context.customFields = customFields;
    const scene = fields.filter((field) => field.scope === "scene" && field.agent);
    if (scene.length) context.sceneCustom = Object.fromEntries(scene.map((field) => [field.id, state.custom[field.id] ?? null]));
  }
  if (extra.personaCondition) context.personaCondition = extra.personaCondition;
  return context;
}

// ── What the main model reads ──

function nameList(keys, names) {
  const list = keys.map((key) => names[key] ?? "someone");
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

function intimateLine(entry, stateNames, now, scope) {
  const names = { ...entry.names, ...stateNames };
  const when = entry.clock?.label || "date unknown";
  const sameStory = entry.scope && entry.scope === scope;
  const since = sameStory ? minutesSince(entry.clock, now) : null;
  const ago = since === null ? "" : agoLabel(since);
  return `${nameList(entry.people, names)}: ${when}${ago ? ` (${ago})` : ""}`;
}

/** Whether two story times name the same moment, or `later` is not before `earlier`. */
function sameOrLater(later, earlier) {
  if (!later || !earlier) return false;
  if (later.abs != null && earlier.abs != null) return later.abs >= earlier.abs;
  if (later.run != null && earlier.run != null) return later.run >= earlier.run;
  return Boolean(later.label) && later.label === earlier.label;
}

/**
 * A person's own entry ("last with anyone") repeats a pair entry when that pair is the same time or later. Those are
 * folded into the pair, which lists them in `absorbed` so an edit or removal can carry them along.
 */
export function collapseIntimate(intimate) {
  const pairs = intimate.filter((entry) => entry.people.length === 2).map((entry) => ({ ...entry, absorbed: [] }));
  const singles = [];
  for (const entry of intimate.filter((item) => item.people.length === 1)) {
    const covering = pairs.filter((pair) => pair.people.includes(entry.people[0]) && sameOrLater(pair.clock, entry.clock));
    if (covering.length) for (const pair of covering) pair.absorbed.push(entry.key);
    else singles.push(entry);
  }
  return [...pairs, ...singles];
}

/** The last-intimate entries that matter for a scene: the people in it, and pairs among them. */
export function relevantIntimate(all, keys) {
  const intimate = collapseIntimate(all);
  const set = new Set(keys);
  const pairs = intimate.filter((entry) => entry.people.length === 2 && entry.people.every((key) => set.has(key)));
  const singles = intimate.filter((entry) => entry.people.length === 1 && set.has(entry.people[0]));
  return [...pairs, ...singles].slice(0, LIMITS.promptIntimate);
}

function wrap(lines, wrapFormat) {
  if (wrapFormat === "markdown") return `## Intimacy\n${lines.join("\n")}`;
  if (wrapFormat === "none") return lines.join("\n");
  return `<intimacy_state>\n${lines.join("\n")}\n</intimacy_state>`;
}

/**
 * The block the main model reads each turn, or null when there is nothing worth sending. Stages only, never numbers.
 * Intimate mode off: arousal above Calm, and last intimate. On: the full scene.
 */
export function promptBlock(state, { profiles = {}, fields = [], supplies = [], intimate = [], scope = null, includeIntimate = true, wrapFormat } = {}) {
  const names = Object.fromEntries(Object.entries(state.people).map(([key, person]) => [key, person.name || "someone"]));
  const tracked = Object.entries(state.people).filter(([key, person]) => person.present && profileOf(profiles, key).tracked);
  const sceneKeys = state.mode && state.participants.length > 0
    ? state.participants.filter((key) => names[key] && profileOf(profiles, key).tracked)
    : tracked.map(([key]) => key);
  const lines = [];
  const personFields = (mode) => fields.filter((field) => field.scope === "person" && (field.show === "always" || mode));
  const sceneFields = fields.filter((field) => field.scope === "scene" && (field.show === "always" || state.mode));

  // "Heated, rising. Wants it badly; hard to think of much else. Shows it: drops subtle hints…" Stages, never numbers.
  const describe = (key, person, { full }) => {
    const stage = AROUSAL_STAGES[person.stage];
    const tags = [];
    if (person.refractoryLeft > 0) tags.push("afterglow");
    if (person.unfinished) tags.push("unfinished");
    const trend = person.trend === "rising" || person.trend === "cooling" ? `, ${person.trend}` : "";
    const meaning = STAGE_MEANINGS[person.stage];
    const parts = [`${tags.length ? `${stage} (${tags.join(", ")})` : stage}${trend}. ${meaning[0].toUpperCase()}${meaning.slice(1)}.`];
    if (!full && person.stage > 0) {
      const profile = profileOf(profiles, key);
      const shows = [EXPRESSIONS[profile.expression], profile.expressionNote].filter(Boolean).join("; ");
      if (shows) parts.push(`Shows it: ${shows.replace(/[.\s]+$/u, "")}.`);
    }
    if (full && person.fatigueStage > 0) parts.push(`${FATIGUE_STAGES[person.fatigueStage]}.`);
    if (full && person.sceneReleases > 0) parts.push(`Released ${countWord(person.sceneReleases)} this scene${person.strain >= 1.5 ? "; each round takes more out of them" : ""}.`);
    let custom = 0;
    for (const field of personFields(full)) {
      const value = person.custom[field.id];
      if (value !== undefined && value !== null) {
        parts.push(`${field.name}: ${fieldText(field, value)}.`);
        custom += 1;
      }
    }
    if (!full && person.stage === 0 && tags.length === 0 && custom === 0) return null;
    return `${person.name || "Someone"}: ${parts.join(" ")}`;
  };

  if (!state.mode) {
    const arousal = tracked.map(([key, person]) => describe(key, person, { full: false })).filter(Boolean);
    if (arousal.length) {
      lines.push("Arousal: how much each person wants intimacy right now. Let it shape how they act, as described; it doesn't have to lead anywhere.");
      lines.push(...arousal.map((line) => `- ${line}`));
    }
    if (includeIntimate) {
      const recent = relevantIntimate(intimate, tracked.map(([key]) => key));
      if (recent.length) lines.push(`Last intimate: ${recent.map((entry) => intimateLine(entry, names, state.clock, scope)).join("; ")}.`);
    }
    for (const field of sceneFields) {
      const value = state.custom[field.id];
      if (value !== undefined && value !== null) lines.push(`${field.name}: ${fieldText(field, value)}`);
    }
    return lines.length ? wrap(lines, wrapFormat) : null;
  }

  lines.push("An intimate scene is under way.");
  if (state.position) {
    const position = state.position;
    if (position.label) lines.push(`Position: ${position.label}.`);
    for (const [key, text] of Object.entries(position.placement)) lines.push(`- ${names[key] ?? "Someone"}: ${text}`);
    if (position.contacts.length) {
      lines.push(`Contact: ${position.contacts.map((contact) => `${names[contact.a] ?? "someone"}'s ${contact.partA} with ${names[contact.b] ?? "someone"}'s ${contact.partB}`).join("; ")}.`);
    }
  }
  const overlays = sceneKeys
    .map((key) => [key, state.people[key]])
    .filter(([, person]) => person?.overlay.length || person?.dropped.length)
    .map(([, person]) => {
      const parts = person.overlay.map((entry) =>
        entry.state === "on" ? (entry.added ? `wearing ${entry.item}` : `${entry.item} back on`) : `${entry.item} ${entry.state}${entry.where ? ` (${entry.where})` : ""}`,
      );
      if (person.dropped.length) parts.push(`not wearing ${person.dropped.join(", ")} at all`);
      return `${person.name}: ${parts.join(", ")}`;
    });
  if (overlays.length) lines.push("Clothing changed from the outfits given elsewhere:", ...overlays.map((line) => `- ${line}`));
  lines.push("Arousal:");
  for (const key of sceneKeys) {
    const person = state.people[key];
    if (person) lines.push(`- ${describe(key, person, { full: true })}`);
  }
  // Pacing is a limit, not a status: name who isn't ready, so the main model doesn't write a climax the bar can't back.
  const scenePeople = sceneKeys.map((key) => state.people[key]).filter(Boolean);
  const notReady = scenePeople.filter((person) => person.stage < EDGE_STAGE && person.refractoryLeft <= 0).map((person) => person.name);
  if (notReady.length) lines.push(`Not ready to climax yet: ${notReady.join(", ")}. Keep building; climax comes only once they are On the edge.`);
  if (scenePeople.some((person) => person.stage >= EDGE_STAGE && person.refractoryLeft <= 0)) {
    lines.push("On the edge means release is possible when the story gets there, never automatic. Can't hold back means release in the next reply unless the story stops it.");
  }
  const here = supplies.filter((supply) => supply.quantity.toLowerCase() !== "out" && supply.quantity !== "0").slice(0, LIMITS.promptSupplies);
  if (here.length) lines.push(`Supplies: ${here.map((supply) => `${supply.item}${supply.quantity ? ` (${supply.quantity})` : ""}${supply.holder ? `, ${supply.holder}` : ""}`).join("; ")}.`);
  if (includeIntimate) {
    const recent = relevantIntimate(intimate, sceneKeys);
    if (recent.length) lines.push(`Last intimate before this: ${recent.map((entry) => intimateLine(entry, names, state.clock, scope)).join("; ")}.`);
  }
  for (const field of sceneFields) {
    const value = state.custom[field.id];
    if (value !== undefined && value !== null) lines.push(`${field.name}: ${fieldText(field, value)}`);
  }
  return wrap(lines, wrapFormat);
}

// ── Reading the other Modern packages ──

/** The calendar's story clock for one chat ({date, day, time}), from Modern Calendar's document, or null. */
export function calendarClock(calendarData, chatId, messages) {
  const versions = isRecord(calendarData?.clocks) ? calendarData.clocks[chatId] : null;
  const version = liveVersion(versions, chatId, messageIndex(messages));
  if (!isRecord(version)) return null;
  const date = typeof version.date === "string" && ISO_DATE.test(version.date) ? version.date : null;
  const day = clean(version.day, 20);
  const time = clean(version.time, 40);
  // The calendar's running story clock, when it keeps one: minutes since its start, never decreasing, story-wide.
  const storyMinutes = finite(version.storyMinutes) && version.storyMinutes >= 0 ? version.storyMinutes : null;
  if (!date && !time && storyMinutes === null) return null;
  return { date, label: date ? formatIso(date) : day, time, ...(storyMinutes === null ? {} : { storyMinutes }) };
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Fri 11/12", day then month: the calendar's stories never name a year, so the label leaves it out. */
function formatIso(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return `${WEEKDAY_SHORT[date.getUTCDay()]} ${day}/${month}`;
}

/**
 * Modern Character Tracker's people for the reply on screen, as key → { name, here, outfit }. Its keys use the same
 * "char:<id>" and "npc:<slug>" form as this tracker's. Empty when it has none.
 */
export function characterTrackerPeople(data, messages, { beforeNewestReply = false } = {}) {
  // Both trackers run side by side after a reply, so an agent turn reads the state from before that reply, as it does
  // the built-in tracker's. Otherwise the roster, and with it the agent's refs, could change between prepare and finalize.
  let skip = null;
  if (beforeNewestReply) {
    for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === "assistant") {
        skip = anchorKey(messages[index].id, messages[index].activeSwipeIndex);
        break;
      }
    }
  }
  const { value } = resolveAnchored(data?.states, messages, { skip });
  const off = isRecord(data?.settings?.off) ? data.settings.off : {};
  const out = new Map();
  for (const person of Array.isArray(value?.people) ? value.people : []) {
    if (!isRecord(person) || typeof person.key !== "string" || person.key.startsWith("persona:") || !PERSON_KEY.test(person.key)) continue;
    const kind = person.key.startsWith("npc:") ? "npc" : "card";
    const outfitOff = Array.isArray(off[kind]) && off[kind].includes("outfit");
    const row = (Array.isArray(person.rows) ? person.rows : []).find((entry) => isRecord(entry) && entry.id === "outfit");
    const outfit = outfitOff ? "" : clean(row?.value, LIMITS.outfit);
    out.set(person.key, {
      name: clean(person.name, LIMITS.name),
      here: person.here !== false,
      outfit: outfit && !/^not established\.?$/iu.test(outfit) ? outfit : "",
    });
  }
  return out;
}

/** The persona tracker's rows for the reply on screen, as id → value. Empty when it has none. */
export function personaRows(personaData, messages) {
  const { value } = resolveAnchored(personaData?.states, messages);
  const rows = Array.isArray(value?.rows) ? value.rows : [];
  const out = {};
  for (const row of rows) {
    if (!isRecord(row) || row.off === true || typeof row.id !== "string") continue;
    const text = clean(row.value, LIMITS.outfit);
    if (text && !/^not established\.?$/iu.test(text)) out[row.id] = text;
  }
  return out;
}
