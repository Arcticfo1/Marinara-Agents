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

export const PACKAGE_ID = "modern-calendar";
export const DOCUMENT_KIND = "modern-calendar";
export const SCHEMA_VERSION = 1;

export const WEEKDAYS = Object.freeze(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
  "November", "December"];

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
});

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

/** "Mon", "monday", "MONDAY" → "Monday"; anything else → null. */
export function normalizeWeekday(value) {
  const text = clean(value, 20).toLowerCase();
  if (text.length < 3) return null;
  return WEEKDAYS.find((day) => day.toLowerCase().startsWith(text.slice(0, 3)) && day.toLowerCase().startsWith(text)) ?? null;
}

export function formatDate(iso, { withYear = true } = {}) {
  const date = utc(iso);
  const text = `${weekdayOf(iso)} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return withYear ? `${text} ${date.getUTCFullYear()}` : text;
}

/** "Today", "Tomorrow", "Yesterday" or "Saturday 8 March", relative to the story date when there is one. */
export function dayLabel(iso, todayIso) {
  if (todayIso && isIsoDate(todayIso)) {
    const offset = daysBetween(todayIso, iso);
    if (offset === 0) return "Today";
    if (offset === 1) return "Tomorrow";
    if (offset === -1) return "Yesterday";
    return formatDate(iso, { withYear: utc(iso).getUTCFullYear() !== utc(todayIso).getUTCFullYear() });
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
  const kind = raw.kind === "routine" ? "routine" : raw.kind === "event" || raw.kind === undefined ? "event" : null;
  if (!kind) fail("An entry is either an event or a routine.");
  const title = clean(raw.title, LIMITS.title);
  if (!title) fail("An entry needs a title.");
  const fields = { kind, title, who: normalizeWho(raw.who), time: clean(raw.time, LIMITS.time), note: clean(raw.note, LIMITS.note) };
  if (kind === "event") {
    const date = raw.date === null || raw.date === undefined || raw.date === "" ? null : raw.date;
    if (date !== null && !isIsoDate(date)) fail(`"${String(date).slice(0, 20)}" is not a date. Use YYYY-MM-DD.`);
    fields.date = date;
    fields.day = date ? null : normalizeWeekday(raw.day);
    fields.status = STATUSES.has(raw.status) ? raw.status : "planned";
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
  return { schemaVersion: SCHEMA_VERSION, entries: {}, clocks: {} };
}

function readDocumentData(data) {
  const document = isRecord(data) ? data : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    entries: isRecord(document.entries) ? { ...document.entries } : {},
    clocks: isRecord(document.clocks) ? { ...document.clocks } : {},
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

/** The calendar as one chat sees it: its clock, and every entry's live version. */
export function resolveCalendar(data, chatId, messages) {
  const document = readDocumentData(data);
  const index = messageIndex(messages);
  const clockVersion = liveVersion(document.clocks[chatId], chatId, index);
  const clock = clockVersion ? clockOf(clockVersion) : { date: null, day: null, time: "" };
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
  return { clock, entries };
}

function clockOf(raw) {
  const date = isIsoDate(raw?.date) ? raw.date : null;
  return { date, day: date ? weekdayOf(date) : normalizeWeekday(raw?.day), time: clean(raw?.time, LIMITS.time) };
}

function compareEntries(left, right) {
  if (left.kind !== right.kind) return left.kind === "event" ? -1 : 1;
  if (left.kind === "event") {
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
 * Actions: add, edit, delete, lock, setStatus, clock, importRoutines.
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
      const date = action.date === null || action.date === "" || action.date === undefined ? null : action.date;
      if (date !== null && !isIsoDate(date)) fail("The story date must be a real date.");
      const versions = Array.isArray(document.clocks[chatId]) ? document.clocks[chatId] : [];
      const clock = { date, day: date ? null : normalizeWeekday(action.day), time: clean(action.time, LIMITS.time) };
      document.clocks[chatId] = [...versions, { ...clock, source: null, at: now }].slice(-LIMITS.versions);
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
 * calendar doesn't know is kept as written. Locked entries are never touched. Every version records the reply.
 */
export function applyAgentChanges(data, chatId, messages, changes, { aliases = {}, now = new Date().toISOString(), makeId = newEntryId } = {}) {
  if (!isRecord(changes)) fail("The calendar result must be a JSON object.", { code: "invalid_agent_result", statusCode: 502 });
  const source = currentSource(chatId, messages);
  const document = pruneDocument(data, chatId, messages);
  const summary = { added: 0, updated: 0, removed: 0, clock: false, skippedLocked: 0, rejected: 0 };
  if (!source) return { document, summary };
  const resolved = resolveCalendar(document, chatId, messages);
  const byId = new Map(resolved.entries.map((entry) => [entry.id, entry]));
  const mapWho = (who) => (Array.isArray(who) ? who.map((person) => aliases[clean(person, LIMITS.name)] ?? person) : who);
  const version = (fields, extra = {}) => ({ ...fields, ...extra, source, at: now });

  if (isRecord(changes.clock)) {
    const date = isIsoDate(changes.clock.date) ? changes.clock.date : null;
    const clock = { date, day: date ? null : normalizeWeekday(changes.clock.day), time: clean(changes.clock.time, LIMITS.time) };
    const before = resolved.clock;
    if (clock.date !== before.date || clock.day !== (before.date ? null : before.day) || clock.time !== before.time) {
      if (clock.date || clock.day || clock.time) {
        const versions = Array.isArray(document.clocks[chatId]) ? document.clocks[chatId] : [];
        document.clocks[chatId] = [...versions, { ...clock, source, at: now }].slice(-LIMITS.versions);
        summary.clock = true;
      }
    }
  }

  const additions = [
    ...(Array.isArray(changes.add) ? changes.add.map((entry) => ({ ...entry, kind: entry?.kind === "routine" ? "routine" : "event" })) : []),
    ...(Array.isArray(changes.routines) ? changes.routines.map((entry) => ({ ...entry, kind: "routine" })) : []),
  ].slice(0, LIMITS.agentAdds);
  for (const raw of additions) {
    if (!isRecord(raw) || Object.keys(document.entries).length >= LIMITS.entries) continue;
    let fields;
    try {
      fields = normalizeFields({ ...raw, who: mapWho(raw.who), importedFrom: undefined });
    } catch {
      summary.rejected += 1;
      continue;
    }
    const duplicate = resolved.entries.some(
      (entry) => entry.kind === fields.kind && entry.title.toLowerCase() === fields.title.toLowerCase() &&
        (entry.kind === "routine" ? entry.days.join() === fields.days.join() : entry.date === fields.date && entry.day === fields.day),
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
    const patch = { ...raw };
    delete patch.id;
    delete patch.kind;
    if ("who" in patch) patch.who = mapWho(patch.who);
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

/** The context the agent reads: the clock, World State's hint, the people and the entries near the story date. */
export function agentContext(resolved, { people = [], worldState = null } = {}) {
  const { aliases, list } = peopleAliases(people);
  const aliasOf = Object.fromEntries(Object.entries(aliases).map(([alias, key]) => [key, alias]));
  const today = resolved.clock.date;
  const near = resolved.entries.filter((entry) => {
    if (entry.kind === "routine") return true;
    if (!entry.date || !today) return entry.status === "planned" || !today;
    const offset = daysBetween(today, entry.date);
    return offset >= -2 && offset <= 30;
  });
  const entries = near.slice(0, LIMITS.contextEntries).map((entry) => {
    const base = { id: entry.id, kind: entry.kind, title: entry.title, who: displayWho(entry.who, {}, aliasOf), time: entry.time || undefined };
    if (entry.kind === "event") Object.assign(base, { date: entry.date ?? undefined, day: entry.day ?? undefined, status: entry.status });
    else base.days = entry.days;
    if (entry.locked) base.locked = true;
    if (entry.note) base.note = entry.note;
    return base;
  });
  const clock = {
    date: resolved.clock.date ?? "unknown",
    weekday: resolved.clock.day ?? "unknown",
    time: resolved.clock.time || "unknown",
  };
  return { aliases, context: { storyClock: clock, worldState, people: list, entries } };
}

/**
 * The block the main model reads each turn: story time, the routines of the people in the scene for today, and the
 * next planned events. Null when there is nothing worth sending.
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
  const upcoming = resolved.entries
    .filter((entry) => entry.kind === "event" && entry.status === "planned")
    .filter((entry) => {
      if (!entry.date) return true;
      if (!today) return true;
      const offset = daysBetween(today, entry.date);
      return offset >= 0 && offset <= 7;
    })
    .slice(0, LIMITS.promptEvents);
  if (upcoming.length > 0) {
    lines.push("Coming up:");
    for (const entry of upcoming) {
      const day = entry.date ? dayLabel(entry.date, today) : entry.day ?? "Date not set";
      const people = who(entry);
      lines.push(`- ${day}${entry.time ? `, ${entry.time}` : ""}: ${entry.title}${people ? ` (${people})` : ""}`);
    }
    lines.push("Only the people listed for a plan know about it, unless the story shows otherwise.");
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
