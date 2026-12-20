// Pure calendar logic for Modern Calendar. No Engine imports, so it can be tested with plain Node.
//
// One document per calendar. A calendar belongs to a chat group (related chats share Marinara's group id), or to a
// single chat that has no group, so separate stories never mix.
//
// Every entry keeps a short list of versions. A version written by the agent records the reply it came from
// ({chatId, messageId, swipe}); a version written by the author has no source. The entry shows its newest version
// that is still "live": an author version, a version from another chat of the group, or a version whose reply is
// on screen in this chat with the same swipe. So a swipe or a deleted reply takes the agent's change with it, the
// way Marinara's own trackers behave. Each chat keeps its own story clock the same way.
//
// The story clock also holds the scene's place, weather and temperature, so the calendar can stand in for World State
// in one call. The author can lock any of the five fields for one chat; the agent then leaves that field alone.
//
// Stories here never name a year. Dates are stored as full YYYY-MM-DD so weekdays and day counts work, but the year is
// only a hidden anchor: everything the author, the agent and the model read is a weekday and day/month ("Friday
// 11/12"), and the agent writes dates as MM-DD, which the calendar places in the nearest year.
//
// The clock runs. Each reply the agent reports how many story minutes the newest messages took ("elapsed"), and the
// calendar moves the time on by that much, turning the day over at midnight. Every clock version also carries
// `storyMinutes`, a count that never goes down, which other trackers use to tell how much story time has passed
// (see plan/modern-calendar-running-clock.md).

export const PACKAGE_ID = "modern-calendar";
export const DOCUMENT_KIND = "modern-calendar";
export const SCHEMA_VERSION = 1;

export const WEEKDAYS = Object.freeze(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
/** The hidden year a date is placed in when nothing else decides it. Never shown. */
export const BASE_YEAR = 2026;

export const LIMITS = Object.freeze({
  entries: 300,
  versions: 6,
  title: 120,
  time: 40,
  note: 200,
  who: 8,
  name: 60,
  agentAdds: 6,
  contextEntries: 40,
  promptEvents: 8,
  promptRoutines: 8,
  world: 80,
  yearlyDays: 14,
  // A clock version is written every reply, so a chat keeps more of them than an entry does.
  clockVersions: 60,
  // The most story time one reply can move the clock: ten years.
  elapsed: 5_256_000,
});

/** Story minutes a reply counts when the agent doesn't say. */
export const DEFAULT_ELAPSED = 2;

/** The story clock fields the author can lock. */
export const WORLD_FIELDS = Object.freeze(["date", "time", "location", "weather", "temperature"]);
const PLACE_FIELDS = ["location", "weather", "temperature"];
const OCCASIONS = new Set(["birthday", "anniversary", "other"]);
const KIND_ORDER = { event: 0, yearly: 1, routine: 2 };

const ENTRY_ID = /^e-[a-z0-9]{4,24}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const STATUSES = new Set(["planned", "done", "cancelled"]);

export class CalendarError extends Error {
  constructor(message, { code = "invalid_calendar", statusCode = 400 } = {}) {
    super(message);
    this.name = "CalendarError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

const fail = (message, options) => {
  throw new CalendarError(message, options);
};
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, max) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, max) : "");

export const newEntryId = () => `e-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;

// ── Dates ──

export function isIsoDate(value) {
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function utc(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

const toIso = (date) => date.toISOString().slice(0, 10);

export function addDays(iso, days) {
  const date = utc(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

export function daysBetween(fromIso, toIsoDate) {
  return Math.round((utc(toIsoDate) - utc(fromIso)) / 86_400_000);
}

export function weekdayOf(iso) {
  return WEEKDAYS[(utc(iso).getUTCDay() + 6) % 7];
}

const MONTH_DAY = /^(\d{2})-(\d{2})$/u;

/** "03-12", or a full date whose year is dropped → "03-12"; anything else → null. 29 February is allowed. */
export function normalizeMonthDay(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const short = MONTH_DAY.exec(text);
  const monthDay = short ? text : isIsoDate(text) ? text.slice(5) : null;
  return monthDay && isIsoDate(`2000-${monthDay}`) ? monthDay : null;
}

/** The next date on or after `todayIso` that a yearly entry falls on. 29 February falls on the 28th in other years. */
export function nextYearly(monthDay, todayIso) {
  const year = Number(todayIso.slice(0, 4));
  for (const candidateYear of [year, year + 1]) {
    let date = `${candidateYear}-${monthDay}`;
    if (!isIsoDate(date)) date = `${candidateYear}-02-28`;
    if (date >= todayIso) return date;
  }
  return `${year + 1}-${monthDay}`;
}

/** When a yearly entry comes next, and in how many days. */
export function yearlyInfo(entry, todayIso) {
  if (entry?.kind !== "yearly" || !isIsoDate(todayIso)) return null;
  const date = nextYearly(entry.monthDay, todayIso);
  return { date, inDays: daysBetween(todayIso, date) };
}

/**
 * Place a month and day ("12-11", or a full date whose year is ignored) in a hidden year. With an anchor date, the
 * nearest such day to it, so "12-11" near "2026-12-07" is that December and "01-03" is the next January. Without one,
 * the year nearest BASE_YEAR where it falls on `weekday`, so a story that only knew "Friday" keeps its Friday. Null
 * when the value isn't a day of the year.
 */
export function placeDate(value, { anchor = null, weekday = null } = {}) {
  const monthDay = normalizeMonthDay(value);
  if (!monthDay) return null;
  if (isIsoDate(anchor)) {
    const year = Number(anchor.slice(0, 4));
    const candidates = [year - 1, year, year + 1].map((y) => `${y}-${monthDay}`).filter(isIsoDate);
    candidates.sort((left, right) => Math.abs(daysBetween(anchor, left)) - Math.abs(daysBetween(anchor, right)) || (left < right ? 1 : -1));
    return candidates[0];
  }
  for (let step = 0; step < 60; step += 1) {
    const year = BASE_YEAR + (step % 2 === 0 ? step / 2 : -(step + 1) / 2);
    const date = `${year}-${monthDay}`;
    if (isIsoDate(date) && (!weekday || weekdayOf(date) === weekday)) return date;
  }
  return null;
}

/** "12-11": how the agent reads a date. */
export const monthDayOf = (iso) => iso.slice(5);

/** "Mon", "monday", "MONDAY" → "Monday"; anything else → null. */
export function normalizeWeekday(value) {
  const text = clean(value, 20).toLowerCase();
  if (text.length < 3) return null;
  return WEEKDAYS.find((day) => day.toLowerCase().startsWith(text.slice(0, 3)) && day.toLowerCase().startsWith(text)) ?? null;
}

/** "11/12": day and month, European order, never the year. */
export function shortDate(iso) {
  const date = utc(iso);
  return `${date.getUTCDate()}/${date.getUTCMonth() + 1}`;
}

/** "Friday 11/12". */
export function formatDate(iso) {
  return `${weekdayOf(iso)} ${shortDate(iso)}`;
}

/** "Today", "Tomorrow", "Yesterday" or "Saturday 12/12", relative to the story date when there is one. */
export function dayLabel(iso, todayIso) {
  if (todayIso && isIsoDate(todayIso)) {
    const offset = daysBetween(todayIso, iso);
    if (offset === 0) return "Today";
    if (offset === 1) return "Tomorrow";
    if (offset === -1) return "Yesterday";
  }
  return formatDate(iso);
}

/** Minutes after midnight for sorting: "07:30", "7pm", "evening". Unknown times sort last. */
export function timeSortKey(time) {
  const text = clean(time, LIMITS.time).toLowerCase();
  if (!text) return 1440;
  const clock = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/u.exec(text);
  if (clock) {
    let hours = Number(clock[1]);
    const minutes = Number(clock[2] ?? 0);
    if (clock[3] === "pm" && hours < 12) hours += 12;
    if (clock[3] === "am" && hours === 12) hours = 0;
    if (hours <= 24 && minutes < 60 && (clock[2] !== undefined || clock[3])) return hours * 60 + minutes;
  }
  const words = [["early morning", 360], ["morning", 480], ["noon", 720], ["midday", 720], ["lunch", 750],
    ["afternoon", 870], ["evening", 1080], ["dinner", 1140], ["night", 1260], ["midnight", 1439]];
  for (const [word, minutes] of words) if (text.includes(word)) return minutes;
  return 1440;
}

const CLOCK_TIME = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/iu;

/** True for a time on the clock ("18:40", "7pm"), false for a word such as "evening". */
function isClockTime(time) {
  const match = CLOCK_TIME.exec(clean(time, LIMITS.time));
  return Boolean(match && (match[2] !== undefined || match[3]));
}

/** Minutes after midnight a time names, exact for "18:40" and rough for "evening"; null when it names none. */
export function minuteOf(time) {
  const minutes = timeSortKey(time);
  return minutes >= 1440 ? null : minutes;
}

// Upper bounds of the parts of the day, for a time kept as a word.
const PERIODS = [[300, "night"], [420, "early morning"], [690, "morning"], [810, "midday"], [1020, "afternoon"],
  [1260, "evening"], [1440, "night"]];
const periodOf = (minute) => PERIODS.find(([end]) => minute < end)[1];

/**
 * How a time reads once the clock has moved to `minute`. A clock time stays a clock time, in the same 12- or 24-hour
 * style. A word stays as written while the part of the day is the same, and becomes the new part of the day after.
 */
export function timeLabel(previous, minute) {
  const hours = Math.floor(minute / 60);
  const minutes = String(minute % 60).padStart(2, "0");
  if (isClockTime(previous)) {
    if (!/am|pm/iu.test(previous)) return `${String(hours).padStart(2, "0")}:${minutes}`;
    return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "am" : "pm"}`;
  }
  const before = minuteOf(previous);
  return before !== null && periodOf(before) === periodOf(minute) ? previous : periodOf(minute);
}

const shiftWeekday = (day, days) => WEEKDAYS[(WEEKDAYS.indexOf(day) + (days % 7)) % 7];

// ── Entries ──

function normalizeWho(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) fail("People must be a list.");
  const who = [];
  for (const raw of input) {
    const person = clean(raw, LIMITS.name);
    if (person && !who.includes(person)) who.push(person);
  }
  if (who.length > LIMITS.who) fail(`An entry can name at most ${LIMITS.who} people.`);
  return who;
}

/** The fields of one entry version, checked. `kind` decides which time fields apply. */
export function normalizeFields(raw) {
  if (!isRecord(raw)) fail("An entry must be an object.");
  const kind = raw.kind === undefined ? "event" : KIND_ORDER[raw.kind] !== undefined ? raw.kind : null;
  if (!kind) fail("An entry is an event, a yearly date or a routine.");
  const title = clean(raw.title, LIMITS.title);
  if (!title) fail("An entry needs a title.");
  const fields = { kind, title, who: normalizeWho(raw.who), time: clean(raw.time, LIMITS.time), note: clean(raw.note, LIMITS.note) };
  if (kind === "event") {
    const date = raw.date === null || raw.date === undefined || raw.date === "" ? null : raw.date;
    if (date !== null && !isIsoDate(date)) fail(`"${String(date).slice(0, 20)}" is not a date. Use YYYY-MM-DD.`);
    fields.date = date;
    fields.day = date ? null : normalizeWeekday(raw.day);
    fields.status = STATUSES.has(raw.status) ? raw.status : "planned";
    // Who else knows about it without taking part, such as an assistant who keeps the schedule; "public" is everyone.
    fields.knownBy = normalizeWho(raw.knownBy).filter((person) => !fields.who.includes(person));
    fields.public = raw.public === true;
  } else if (kind === "yearly") {
    const given = typeof raw.date === "string" && raw.date.trim() ? raw.date : raw.monthDay;
    fields.monthDay = normalizeMonthDay(given);
    if (!fields.monthDay) fail(`"${String(given ?? "").slice(0, 20)}" is not a day of the year. Use MM-DD.`);
    fields.occasion = OCCASIONS.has(raw.occasion) ? raw.occasion : "other";
  } else {
    const days = Array.isArray(raw.days) ? raw.days.map(normalizeWeekday).filter(Boolean) : [];
    fields.days = WEEKDAYS.filter((day) => days.includes(day));
    if (fields.days.length === 0) fail("A routine needs at least one weekday.");
    if (raw.importedFrom !== undefined && raw.importedFrom !== null) fields.importedFrom = clean(raw.importedFrom, 140);
  }
  return fields;
}

function normalizeSource(source) {
  if (!isRecord(source)) return null;
  const { chatId, messageId, swipe } = source;
  if (typeof chatId !== "string" || typeof messageId !== "string" || !Number.isInteger(swipe) || swipe < 0) return null;
  return { chatId, messageId, swipe };
}

export function emptyDocument() {
  return { schemaVersion: SCHEMA_VERSION, entries: {}, clocks: {}, locks: {} };
}

function readDocumentData(data) {
  const document = isRecord(data) ? data : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    entries: isRecord(document.entries) ? { ...document.entries } : {},
    clocks: isRecord(document.clocks) ? { ...document.clocks } : {},
    locks: isRecord(document.locks) ? { ...document.locks } : {},
  };
}

/** The chat's messages as id → active swipe, used to tell whether an agent version is on screen. */
export function messageIndex(messages) {
  const index = new Map();
  for (const message of messages ?? []) {
    if (typeof message?.id === "string") index.set(message.id, Number.isInteger(message.activeSwipeIndex) ? message.activeSwipeIndex : 0);
  }
  return index;
}

/** The reply an agent run belongs to: the newest assistant message and its active swipe. */
export function currentSource(chatId, messages) {
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "assistant" && typeof message.id === "string") {
      return { chatId, messageId: message.id, swipe: Number.isInteger(message.activeSwipeIndex) ? message.activeSwipeIndex : 0 };
    }
  }
  return null;
}

function isLive(source, chatId, index) {
  if (!source) return true;
  if (source.chatId !== chatId) return true;
  return index.has(source.messageId) && index.get(source.messageId) === source.swipe;
}

function liveVersion(versions, chatId, index) {
  if (!Array.isArray(versions)) return null;
  for (let at = versions.length - 1; at >= 0; at -= 1) {
    if (isLive(normalizeSource(versions[at]?.source), chatId, index)) return versions[at];
  }
  return null;
}

/**
 * The calendar as it stood before the newest reply: every version that reply already wrote is dropped. The agent
 * starts from this, so running it again on the same reply redoes that reply instead of adding to it.
 */
export function withoutCurrentReply(data, chatId, messages) {
  const document = readDocumentData(data);
  const source = currentSource(chatId, messages);
  if (!source) return document;
  const own = (version) => {
    const other = normalizeSource(version?.source);
    return other !== null && other.chatId === source.chatId && other.messageId === source.messageId && other.swipe === source.swipe;
  };
  for (const [id, stored] of Object.entries(document.entries)) {
    if (!isRecord(stored) || !Array.isArray(stored.versions)) continue;
    const versions = stored.versions.filter((version) => !own(version));
    if (versions.length === 0) delete document.entries[id];
    else if (versions.length !== stored.versions.length) document.entries[id] = { ...stored, versions };
  }
  if (Array.isArray(document.clocks[chatId])) {
    const versions = document.clocks[chatId].filter((version) => !own(version));
    if (versions.length === 0) delete document.clocks[chatId];
    else document.clocks[chatId] = versions;
  }
  return document;
}

/** The calendar as one chat sees it: its clock, and every entry's live version. */
export function resolveCalendar(data, chatId, messages) {
  const document = readDocumentData(data);
  const index = messageIndex(messages);
  const clockVersion = liveVersion(document.clocks[chatId], chatId, index);
  const clock = clockOf(clockVersion);
  const entries = [];
  for (const [id, stored] of Object.entries(document.entries)) {
    if (!ENTRY_ID.test(id) || !isRecord(stored)) continue;
    const version = liveVersion(stored.versions, chatId, index);
    if (!version || version.removed === true) continue;
    let fields;
    try {
      fields = normalizeFields(version);
    } catch {
      continue;
    }
    entries.push({
      id,
      ...fields,
      locked: stored.locked === true,
      byAgent: normalizeSource(version.source) !== null,
      updatedAt: typeof version.at === "string" ? version.at : null,
    });
  }
  entries.sort(compareEntries);
  return { clock, locks: locksOf(document, chatId), entries };
}

function clockOf(raw) {
  const date = isIsoDate(raw?.date) ? raw.date : null;
  const clock = { date, day: date ? weekdayOf(date) : normalizeWeekday(raw?.day), time: clean(raw?.time, LIMITS.time) };
  for (const field of PLACE_FIELDS) clock[field] = clean(raw?.[field], LIMITS.world);
  // The running minute of the day: exact even while the time reads as a word. Older versions work it out from the time.
  const minute = raw?.minuteOfDay;
  clock.minuteOfDay = Number.isInteger(minute) && minute >= 0 && minute < 1440 ? minute : minuteOf(clock.time);
  const run = raw?.storyMinutes;
  clock.storyMinutes = typeof run === "number" && Number.isFinite(run) && run >= 0 ? Math.round(run) : null;
  return clock;
}

/** Where this chat's count starts when it has none yet: the furthest any other chat of the story has got, or 0. */
function groupStart(document, chatId) {
  let start = 0;
  for (const [otherId, versions] of Object.entries(document.clocks)) {
    if (otherId === chatId || !Array.isArray(versions)) continue;
    for (const version of versions) {
      const run = version?.storyMinutes;
      if (typeof run === "number" && Number.isFinite(run) && run > start) start = Math.round(run);
    }
  }
  return start;
}

/** Whole days from one clock to the next: by date, else by weekday, else 0. */
function dayGap(before, after) {
  if (before.date && after.date) return daysBetween(before.date, after.date);
  if (before.day && after.day) return (WEEKDAYS.indexOf(after.day) - WEEKDAYS.indexOf(before.day) + 7) % 7;
  return 0;
}

/** Story minutes between two clocks, or null when they don't say. */
export function clockGap(before, after) {
  const days = dayGap(before, after);
  const timed = before.minuteOfDay !== null && after.minuteOfDay !== null;
  if (!timed && days === 0) return null;
  return days * 1440 + (timed ? after.minuteOfDay - before.minuteOfDay : 0);
}

/** Move a clock on by `minutes`, turning the day over at midnight. Locked fields stay. */
export function advanceClock(clock, minutes, locked = []) {
  const next = { ...clock };
  const timeMoves = clock.minuteOfDay !== null && !locked.includes("time");
  const total = timeMoves ? clock.minuteOfDay + minutes : 0;
  const days = timeMoves ? Math.floor(total / 1440) : Math.floor(minutes / 1440);
  if (timeMoves) {
    next.minuteOfDay = total % 1440;
    next.time = timeLabel(clock.time, next.minuteOfDay);
  }
  if (days > 0 && !locked.includes("date")) {
    if (clock.date) {
      next.date = addDays(clock.date, days);
      next.day = weekdayOf(next.date);
    } else if (clock.day) next.day = shiftWeekday(clock.day, days);
  }
  return next;
}

/**
 * Fix the minute of the day after the agent named a time. The clock never runs backwards: an earlier time on the
 * same day is a slip when it's within three hours, and the next day when it's further back ("01:00" after "23:00").
 */
function settleTime(before, after, locked) {
  const next = { ...after, minuteOfDay: after.time === before.time ? before.minuteOfDay : minuteOf(after.time) };
  const sameDay = after.date === before.date && after.day === before.day;
  if (!sameDay || next.minuteOfDay === null || before.minuteOfDay === null || next.minuteOfDay >= before.minuteOfDay) {
    return next;
  }
  if (before.minuteOfDay - next.minuteOfDay <= 180 || locked.includes("date")) {
    return { ...next, time: before.time, minuteOfDay: before.minuteOfDay };
  }
  if (next.date) {
    next.date = addDays(next.date, 1);
    next.day = weekdayOf(next.date);
  } else if (next.day) next.day = shiftWeekday(next.day, 1);
  return next;
}

/** The agent's "elapsed": whole story minutes, or the default when it's missing or not a number. */
function elapsedOf(value) {
  const minutes = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) return DEFAULT_ELAPSED;
  return Math.min(Math.round(minutes), LIMITS.elapsed);
}

/** The fields the author locked for this chat, as a list in WORLD_FIELDS order. */
function locksOf(document, chatId) {
  const stored = isRecord(document.locks?.[chatId]) ? document.locks[chatId] : {};
  return WORLD_FIELDS.filter((field) => stored[field] === true);
}

/** True when the clock holds nothing at all. */
export function clockIsEmpty(clock) {
  return !clock.date && !clock.day && WORLD_FIELDS.every((field) => field === "date" || !clock[field]);
}

/**
 * Lay a clock change over the current clock. Omitted fields keep their value, and locked fields never change. A weekday
 * without a date moves a known date forward to that weekday, so "the next morning" works without the agent counting.
 */
function mergeClock(before, change, locked = []) {
  const next = { ...before };
  const placed = locked.includes("date") ? null
    : placeDate(change.date, { anchor: before.date, weekday: normalizeWeekday(change.day) ?? before.day });
  if (!locked.includes("date")) {
    if (placed) {
      next.date = placed;
      next.day = weekdayOf(placed);
    } else if (change.day !== undefined) {
      const day = normalizeWeekday(change.day);
      if (day && before.date) {
        if (day !== before.day) {
          const ahead = (WEEKDAYS.indexOf(day) - WEEKDAYS.indexOf(before.day) + 7) % 7;
          next.date = addDays(before.date, ahead);
          next.day = day;
        }
      } else if (day) next.day = day;
    }
  }
  for (const field of ["time", ...PLACE_FIELDS]) {
    if (locked.includes(field) || change[field] === undefined || change[field] === null) continue;
    const value = clean(change[field], field === "time" ? LIMITS.time : LIMITS.world);
    if (value) next[field] = value;
  }
  return next;
}

/** Which of the five clock fields differ between two clocks. */
function changedFields(before, after) {
  return WORLD_FIELDS.filter((field) =>
    field === "date" ? before.date !== after.date || before.day !== after.day : before[field] !== after[field],
  );
}

const storedClock = (clock) => ({
  date: clock.date,
  day: clock.date ? null : clock.day,
  time: clock.time,
  location: clock.location,
  weather: clock.weather,
  temperature: clock.temperature,
  minuteOfDay: clock.minuteOfDay ?? null,
  storyMinutes: clock.storyMinutes ?? null,
});

function compareEntries(left, right) {
  if (left.kind !== right.kind) return KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
  if (left.kind === "yearly") {
    if (left.monthDay !== right.monthDay) return left.monthDay < right.monthDay ? -1 : 1;
  } else if (left.kind === "event") {
    const leftDate = left.date ?? "9999-99-99";
    const rightDate = right.date ?? "9999-99-99";
    if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
  } else {
    const leftDay = WEEKDAYS.indexOf(left.days[0]);
    const rightDay = WEEKDAYS.indexOf(right.days[0]);
    if (leftDay !== rightDay) return leftDay - rightDay;
  }
  return timeSortKey(left.time) - timeSortKey(right.time) || left.title.localeCompare(right.title);
}

function pushVersion(stored, version) {
  const versions = Array.isArray(stored?.versions) ? [...stored.versions, version] : [version];
  return { ...(isRecord(stored) ? stored : {}), versions: versions.slice(-LIMITS.versions) };
}

/**
 * Drop versions this chat wrote for replies that no longer exist, entries left with no versions, and the oldest
 * finished events once the calendar is over its limit. Versions from other chats are left alone.
 */
export function pruneDocument(data, chatId, messages) {
  const document = readDocumentData(data);
  const index = messageIndex(messages);
  const gone = (version) => {
    const source = normalizeSource(version?.source);
    return source !== null && source.chatId === chatId && !index.has(source.messageId);
  };
  for (const [id, stored] of Object.entries(document.entries)) {
    if (!ENTRY_ID.test(id) || !isRecord(stored)) {
      delete document.entries[id];
      continue;
    }
    const versions = (Array.isArray(stored.versions) ? stored.versions : []).filter((version) => !gone(version));
    if (versions.length === 0) delete document.entries[id];
    else document.entries[id] = { ...stored, versions };
  }
  if (Array.isArray(document.clocks[chatId])) {
    const versions = document.clocks[chatId].filter((version) => !gone(version));
    if (versions.length === 0) delete document.clocks[chatId];
    else document.clocks[chatId] = versions;
  }
  const ids = Object.keys(document.entries);
  if (ids.length > LIMITS.entries) {
    const age = (id) => {
      const versions = document.entries[id].versions;
      const last = versions[versions.length - 1] ?? {};
      const finished = last.removed === true || last.status === "done" || last.status === "cancelled";
      return `${finished ? 0 : 1}:${String(last.at ?? "")}`;
    };
    ids.sort((left, right) => age(left).localeCompare(age(right)));
    for (const id of ids.slice(0, ids.length - LIMITS.entries)) delete document.entries[id];
  }
  return document;
}

// ── Author changes ──

/**
 * Apply one change made in the panel. Author versions have no source, so swipes never undo them.
 * Actions: add, edit, delete, lock, setStatus, clock, lockField, importRoutines.
 */
export function applyUserAction(data, chatId, messages, action, { now = new Date().toISOString(), makeId = newEntryId } = {}) {
  if (!isRecord(action)) fail("The change must be an object.");
  const document = pruneDocument(data, chatId, messages);
  const resolved = resolveCalendar(document, chatId, messages);
  const current = (id) => {
    if (typeof id !== "string" || !ENTRY_ID.test(id) || !document.entries[id]) {
      fail("That entry no longer exists.", { code: "entry_not_found", statusCode: 404 });
    }
    return resolved.entries.find((entry) => entry.id === id) ?? null;
  };

  switch (action.type) {
    case "add": {
      if (Object.keys(document.entries).length >= LIMITS.entries) fail(`A calendar holds at most ${LIMITS.entries} entries.`);
      const fields = normalizeFields(action.entry);
      const id = makeId();
      document.entries[id] = { locked: false, versions: [{ ...fields, source: null, at: now }] };
      return { document, id };
    }
    case "edit": {
      const entry = current(action.id);
      const fields = normalizeFields({ ...(entry ?? {}), ...action.entry });
      document.entries[action.id] = pushVersion(document.entries[action.id], { ...fields, source: null, at: now });
      return { document, id: action.id };
    }
    case "setStatus": {
      const entry = current(action.id);
      if (!entry || entry.kind !== "event") fail("Only events have a status.");
      const fields = normalizeFields({ ...entry, status: action.status });
      document.entries[action.id] = pushVersion(document.entries[action.id], { ...fields, source: null, at: now });
      return { document, id: action.id };
    }
    case "delete": {
      current(action.id);
      delete document.entries[action.id];
      return { document, id: action.id };
    }
    case "lock": {
      current(action.id);
      document.entries[action.id] = { ...document.entries[action.id], locked: action.locked === true };
      return { document, id: action.id };
    }
    case "clock": {
      // The author sets the clock directly: a field sent empty is cleared, a field left out keeps its value.
      const given = action.date === null || action.date === "" ? null : action.date;
      // The picker sends a full date; only its month and day count, placed so the chosen weekday holds.
      const date = given === null || given === undefined ? given
        : placeDate(given, { anchor: isIsoDate(given) ? given : resolved.clock.date, weekday: normalizeWeekday(action.day) });
      if (date === null && given !== null) fail("The story date must be a real date.");
      const clock = { ...resolved.clock };
      if (date !== undefined) {
        clock.date = date;
        clock.day = date ? weekdayOf(date) : normalizeWeekday(action.day);
      }
      for (const field of ["time", ...PLACE_FIELDS]) {
        if (typeof action[field] === "string") clock[field] = clean(action[field], field === "time" ? LIMITS.time : LIMITS.world);
      }
      // The author's time is taken as written. The running count moves on by the difference when it can be worked
      // out and is forward, and otherwise stays, so it never goes down.
      const before = resolved.clock;
      if (clock.time !== before.time) clock.minuteOfDay = minuteOf(clock.time);
      const start = before.storyMinutes ?? groupStart(document, chatId);
      clock.storyMinutes = start + Math.max(0, clockGap(before, clock) ?? 0);
      const versions = Array.isArray(document.clocks[chatId]) ? document.clocks[chatId] : [];
      document.clocks[chatId] = [...versions, { ...storedClock(clock), source: null, at: now }].slice(-LIMITS.clockVersions);
      return { document, id: null };
    }
    case "lockField": {
      if (!WORLD_FIELDS.includes(action.field)) fail("That field can't be locked.");
      const locks = { ...(isRecord(document.locks[chatId]) ? document.locks[chatId] : {}) };
      if (action.locked === true) locks[action.field] = true;
      else delete locks[action.field];
      document.locks[chatId] = locks;
      return { document, id: null };
    }
    case "importRoutines": {
      const routines = Array.isArray(action.routines) ? action.routines : [];
      const fromKeys = new Set(routines.map((routine) => routine.importedFrom).filter(Boolean));
      // A new import from the same schedule replaces the last one, so importing twice never doubles the routines.
      for (const [id, stored] of Object.entries(document.entries)) {
        const last = stored.versions?.[stored.versions.length - 1];
        if (last?.kind === "routine" && fromKeys.has(last.importedFrom) && stored.locked !== true) delete document.entries[id];
      }
      let added = 0;
      for (const routine of routines) {
        if (Object.keys(document.entries).length >= LIMITS.entries) break;
        const fields = normalizeFields({ ...routine, kind: "routine" });
        document.entries[makeId()] = { locked: false, versions: [{ ...fields, source: null, at: now }] };
        added += 1;
      }
      return { document, id: null, added };
    }
    default:
      fail("Unknown calendar change.");
  }
  return { document, id: null };
}

// ── Agent changes ──

/**
 * Apply the agent's JSON. People arrive as short aliases (p1, p2…) and are mapped back to stable keys; a name the
 * calendar doesn't know is kept as written. Locked entries and locked clock fields are never touched. Every version
 * records the reply.
 */
export function applyAgentChanges(data, chatId, messages, changes, { aliases = {}, now = new Date().toISOString(), makeId = newEntryId } = {}) {
  if (!isRecord(changes)) fail("The calendar result must be a JSON object.", { code: "invalid_agent_result", statusCode: 502 });
  const source = currentSource(chatId, messages);
  // A rerun on the same reply starts again from the turn before it.
  const document = pruneDocument(withoutCurrentReply(data, chatId, messages), chatId, messages);
  const summary = { added: 0, updated: 0, removed: 0, clock: false, changedFields: [], elapsed: 0, skippedLocked: 0, rejected: 0 };
  if (!source) return { document, summary };
  const resolved = resolveCalendar(document, chatId, messages);
  const byId = new Map(resolved.entries.map((entry) => [entry.id, entry]));
  const mapWho = (who) => (Array.isArray(who) ? who.map((person) => aliases[clean(person, LIMITS.name)] ?? person) : who);
  const version = (fields, extra = {}) => ({ ...fields, ...extra, source, at: now });
  let storyDate = resolved.clock.date;
  // The agent writes an event's date as MM-DD; it goes in the year nearest the story date.
  const placeEventDate = (raw) => {
    if (typeof raw.date !== "string" || !raw.date.trim()) return raw;
    const date = placeDate(raw.date, { anchor: storyDate, weekday: normalizeWeekday(raw.day) });
    return date ? { ...raw, date } : raw;
  };

  {
    // The clock runs every reply. A date, weekday or time the agent names sets it, and the count moves by the
    // difference; otherwise it moves on by the agent's "elapsed".
    const before = resolved.clock;
    const change = { ...(isRecord(changes.clock) ? changes.clock : {}) };
    for (const field of PLACE_FIELDS) delete change[field];
    if (isRecord(changes.world)) for (const field of PLACE_FIELDS) change[field] = changes.world[field];
    const requested = WORLD_FIELDS.filter((field) => (field === "date" ? change.date ?? change.day : change[field]) != null);
    summary.skippedLocked += requested.filter((field) => resolved.locks.includes(field)).length;
    const elapsed = elapsedOf(changes.elapsed);
    const moved = (clock) => clock.date !== before.date || clock.day !== before.day || clock.time !== before.time;
    let after = mergeClock(before, change, resolved.locks);
    if (moved(after)) after = settleTime(before, after, resolved.locks);
    let minutes = elapsed;
    if (moved(after)) {
      const gap = clockGap(before, after);
      // A weekday alone can't show whole weeks, so "a week later" without a date keeps the agent's count.
      if (gap !== null && gap >= 0) minutes = !after.date && elapsed >= 10080 ? Math.max(gap, elapsed) : gap;
    } else if (elapsed > 0) {
      after = advanceClock(after, elapsed, resolved.locks);
    }
    after.storyMinutes = (before.storyMinutes ?? groupStart(document, chatId)) + minutes;
    summary.changedFields = changedFields(before, after);
    summary.elapsed = minutes;
    storyDate = after.date;
    if (summary.changedFields.length > 0 || after.storyMinutes !== before.storyMinutes) {
      const versions = Array.isArray(document.clocks[chatId]) ? document.clocks[chatId] : [];
      document.clocks[chatId] = [...versions, { ...storedClock(after), source, at: now }].slice(-LIMITS.clockVersions);
      summary.clock = true;
    }
  }

  const additions = [
    ...(Array.isArray(changes.add)
      ? changes.add.map((entry) => ({ ...entry, kind: KIND_ORDER[entry?.kind] !== undefined ? entry.kind : "event" }))
      : []),
    ...(Array.isArray(changes.routines) ? changes.routines.map((entry) => ({ ...entry, kind: "routine" })) : []),
  ].slice(0, LIMITS.agentAdds);
  for (const raw of additions) {
    if (!isRecord(raw) || Object.keys(document.entries).length >= LIMITS.entries) continue;
    let fields;
    try {
      fields = normalizeFields({ ...(raw.kind === "event" ? placeEventDate(raw) : raw), who: mapWho(raw.who), knownBy: mapWho(raw.knownBy), importedFrom: undefined });
    } catch {
      summary.rejected += 1;
      continue;
    }
    const sameWhen = (entry) =>
      entry.kind === "routine" ? entry.days.join() === fields.days.join()
        : entry.kind === "yearly" ? entry.monthDay === fields.monthDay
          : entry.date === fields.date && entry.day === fields.day;
    const duplicate = resolved.entries.some(
      (entry) => entry.kind === fields.kind && entry.title.toLowerCase() === fields.title.toLowerCase() && sameWhen(entry),
    );
    if (duplicate) continue;
    document.entries[makeId()] = { locked: false, versions: [version(fields)] };
    summary.added += 1;
  }

  for (const raw of Array.isArray(changes.update) ? changes.update : []) {
    const entry = isRecord(raw) ? byId.get(raw.id) : null;
    if (!entry) {
      summary.rejected += 1;
      continue;
    }
    if (entry.locked) {
      summary.skippedLocked += 1;
      continue;
    }
    const patch = entry.kind === "event" ? placeEventDate(raw) : { ...raw };
    delete patch.id;
    delete patch.kind;
    if ("who" in patch) patch.who = mapWho(patch.who);
    if ("knownBy" in patch) patch.knownBy = mapWho(patch.knownBy);
    if ("date" in patch && patch.date && !("day" in patch)) patch.day = null;
    let fields;
    try {
      fields = normalizeFields({ ...entry, ...patch, kind: entry.kind });
    } catch {
      summary.rejected += 1;
      continue;
    }
    document.entries[entry.id] = pushVersion(document.entries[entry.id], version(fields));
    summary.updated += 1;
  }

  for (const id of Array.isArray(changes.remove) ? changes.remove : []) {
    const entry = byId.get(id);
    if (!entry) continue;
    if (entry.locked) {
      summary.skippedLocked += 1;
      continue;
    }
    // Removal is a version too, so swiping away the reply brings the entry back.
    document.entries[entry.id] = pushVersion(document.entries[entry.id], version(normalizeFields(entry), { removed: true }));
    summary.removed += 1;
  }
  return { document, summary };
}

// ── What the agent and the main model read ──

/** Short aliases for the people of this chat, so the agent never has to copy long ids. */
export function peopleAliases(people) {
  const aliases = {};
  const list = [];
  people.forEach((person, index) => {
    const alias = `p${index + 1}`;
    aliases[alias] = person.key;
    list.push({ ref: alias, name: person.name, role: person.key.startsWith("persona:") ? "player persona" : "character" });
  });
  return { aliases, list };
}

function displayWho(who, names, aliasOf) {
  return who.map((person) => (aliasOf ? aliasOf[person] ?? names[person] ?? person : names[person] ?? person));
}

// ponytail: the opening rides along for the first OPENING_MESSAGES messages only, about 1,500 tokens a run at most.
// A later story rarely has a commitment from the intro still ahead; raise the count if one turns up.
const OPENING_MESSAGES = 20;
const OPENING_CHARS = 6000;

const extraOf = (message) => {
  if (isRecord(message?.extra)) return message.extra;
  try {
    const parsed = JSON.parse(message?.extra ?? "null");
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/**
 * The chat's opening message in full, for the first messages of a chat. Marinara gives agents each history message
 * cut to 2,000 characters, so a long intro loses the appointments it sets up further down. Null once the chat has
 * moved on, when the opening is the reply being checked, or when there is none.
 */
export function openingScene(messages) {
  const list = Array.isArray(messages) ? messages : [];
  let start = 0;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (extraOf(list[index]).isConversationStart === true) {
      start = index;
      break;
    }
  }
  const shown = list.slice(start).filter((message) => extraOf(message).hiddenFromAI !== true);
  if (shown.length > OPENING_MESSAGES) return null;
  const opening = shown.find((message) => message?.role === "assistant");
  const newest = [...shown].reverse().find((message) => message?.role === "assistant");
  if (!opening || opening === newest) return null;
  const raw = typeof opening.agentContent === "string" ? opening.agentContent : opening.content;
  const text = typeof raw === "string" ? raw.replace(/<[^>]*>/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "";
  return text ? text.slice(0, OPENING_CHARS) : null;
}

/**
 * The context the agent reads: the story clock and place, the people and the entries near the story date.
 * `worldState` is World State's date, time and place when a chat still has one; the agent may take a missing value
 * from it, so moving a chat from World State to the calendar keeps where the story was.
 */
export function agentContext(resolved, { people = [], worldState = null, opening = null } = {}) {
  const { aliases, list } = peopleAliases(people);
  const aliasOf = Object.fromEntries(Object.entries(aliases).map(([alias, key]) => [key, alias]));
  const today = resolved.clock.date;
  const near = resolved.entries.filter((entry) => {
    if (entry.kind !== "event") return true;
    if (!entry.date || !today) return entry.status === "planned" || !today;
    const offset = daysBetween(today, entry.date);
    return offset >= -2 && offset <= 30;
  });
  const entries = near.slice(0, LIMITS.contextEntries).map((entry) => {
    const base = { id: entry.id, kind: entry.kind, title: entry.title, who: displayWho(entry.who, {}, aliasOf), time: entry.time || undefined };
    if (entry.kind === "event") {
      Object.assign(base, { date: entry.date ? monthDayOf(entry.date) : undefined, day: entry.date ? weekdayOf(entry.date) : entry.day ?? undefined, status: entry.status });
      if (entry.knownBy?.length) base.knownBy = displayWho(entry.knownBy, {}, aliasOf);
      if (entry.public) base.public = true;
    } else if (entry.kind === "yearly") Object.assign(base, { date: entry.monthDay, occasion: entry.occasion });
    else base.days = entry.days;
    if (entry.locked) base.locked = true;
    if (entry.note) base.note = entry.note;
    return base;
  });
  const unknown = (value) => value || "unknown";
  const context = {
    storyClock: { date: today ? monthDayOf(today) : "unknown", weekday: unknown(resolved.clock.day), time: unknown(resolved.clock.time) },
    place: Object.fromEntries(PLACE_FIELDS.map((field) => [field, unknown(resolved.clock[field])])),
  };
  const hint = isRecord(worldState)
    ? Object.fromEntries(WORLD_FIELDS.map((field) => [field, clean(worldState[field], LIMITS.world)]).filter(([, value]) => value))
    : {};
  if (Object.keys(hint).length > 0) context.worldState = hint;
  if (resolved.locks?.length) context.lockedFields = resolved.locks;
  if (typeof opening === "string" && opening) context.openingScene = opening;
  return { aliases, context: { ...context, people: list, entries } };
}

/**
 * The block the main model reads each turn: story time and place, the routines of the people in the scene for today,
 * and what's coming up, birthdays and anniversaries included. Null when there is nothing worth sending.
 */
export function promptBlock(resolved, { names = {}, presentKeys = [], wrapFormat } = {}) {
  const lines = [];
  const { clock } = resolved;
  const today = clock.date;
  const weekday = clock.day;
  if (today || weekday || clock.time) {
    const when = today ? formatDate(today) : weekday ?? "";
    lines.push(`Story time: ${[when, clock.time].filter(Boolean).join(", ")}.`);
  }
  const weather = [clock.weather, clock.temperature].filter(Boolean).join(", ");
  if (clock.location) lines.push(`Place: ${clock.location}.`);
  if (weather) lines.push(`Weather: ${weather}.`);
  const present = new Set(presentKeys);
  const who = (entry) => displayWho(entry.who, names).join(", ");
  if (weekday) {
    const routines = resolved.entries
      .filter((entry) => entry.kind === "routine" && entry.days.includes(weekday) && entry.who.some((person) => present.has(person)))
      .slice(0, LIMITS.promptRoutines);
    if (routines.length > 0) {
      lines.push(`Usual ${weekday} routines of the people here:`);
      for (const entry of routines) lines.push(`- ${who(entry) || "Someone"}: ${entry.title}${entry.time ? ` (${entry.time})` : ""}`);
    }
  }
  const upcoming = [];
  for (const entry of resolved.entries) {
    if (entry.kind === "event" && entry.status === "planned") {
      const offset = entry.date && today ? daysBetween(today, entry.date) : null;
      if (offset !== null && (offset < 0 || offset > 7)) continue;
      const day = entry.date ? dayLabel(entry.date, today) : entry.day ?? "Date not set";
      const knows = entry.public ? "known to everyone" : entry.knownBy?.length ? `also known to ${displayWho(entry.knownBy, names).join(", ")}` : "";
      const people = [who(entry), knows].filter(Boolean).join("; ");
      upcoming.push({
        plan: true,
        // Without a story date, dated plans keep the calendar's own date order, ahead of undated ones.
        order: offset ?? (entry.date ? upcoming.length - 1e6 : 99),
        time: timeSortKey(entry.time),
        line: `- ${day}${entry.time ? `, ${entry.time}` : ""}: ${entry.title}${people ? ` (${people})` : ""}`,
      });
    } else if (entry.kind === "yearly") {
      const info = yearlyInfo(entry, today);
      if (!info || info.inDays > LIMITS.yearlyDays) continue;
      const away = info.inDays > 1 ? `, in ${info.inDays} days` : "";
      upcoming.push({ order: info.inDays, time: -1, line: `- ${dayLabel(info.date, today)}${away}: ${entry.title}` });
    }
  }
  upcoming.sort((left, right) => left.order - right.order || left.time - right.time);
  const shown = upcoming.slice(0, LIMITS.promptEvents);
  if (shown.length > 0) {
    lines.push("Coming up:");
    for (const item of shown) lines.push(item.line);
    if (shown.some((item) => item.plan)) lines.push("Only the people listed for a plan, and anyone it says also knows, know about it, unless the story shows otherwise.");
  }
  if (lines.length === 0) return null;
  if (wrapFormat === "markdown") return `## Calendar\n${lines.join("\n")}`;
  if (wrapFormat === "none") return lines.join("\n");
  return `<calendar>\n${lines.join("\n")}\n</calendar>`;
}

// ── Conversation schedules ──

/**
 * Turn a character's Conversation weekly schedule into routines. The same block on several days becomes one routine
 * with all those days. Each routine remembers the schedule it came from, so a later import replaces it.
 */
export function routinesFromSchedule(schedule, personKey) {
  if (!isRecord(schedule) || !isRecord(schedule.days)) return [];
  const merged = new Map();
  for (const [dayName, blocks] of Object.entries(schedule.days)) {
    const day = normalizeWeekday(dayName);
    if (!day || !Array.isArray(blocks)) continue;
    for (const block of blocks) {
      const title = clean(block?.activity, LIMITS.title);
      const time = clean(block?.time, LIMITS.time);
      if (!title) continue;
      const key = `${time}|${title.toLowerCase()}`;
      const existing = merged.get(key);
      if (existing) {
        if (!existing.days.includes(day)) existing.days.push(day);
      } else {
        merged.set(key, { kind: "routine", title, time, days: [day], who: [personKey], importedFrom: `schedule:${personKey}` });
      }
    }
  }
  return [...merged.values()].map((routine) => ({ ...routine, days: WEEKDAYS.filter((day) => routine.days.includes(day)) }));
}
