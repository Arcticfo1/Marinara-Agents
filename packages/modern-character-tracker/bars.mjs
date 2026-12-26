// Sleep and food bars, shared word for word by Modern Persona Tracker and Modern Character Tracker (a test compares the
// two files). No Engine imports, so it can be tested with plain Node.
//
// Both bars run from 100 (rested, full) down to 0. The tracker's model never estimates them: it only reports that someone
// slept or ate. What a reply stores is where the bars stood before it, the story clock at that point and what the reply
// reported. The bars on screen are worked out from that and the clock now, so it doesn't matter whether the calendar
// moves its clock before or after the tracker runs, and swiping back brings that reply's bars back.

export const BARS = Object.freeze({
  sleep: Object.freeze({ label: "Sleep", stages: Object.freeze(["Rested", "Fine", "Tired", "Worn out", "Exhausted"]), from: Object.freeze([76, 41, 21, 6, 0]) }),
  food: Object.freeze({ label: "Food", stages: Object.freeze(["Full", "Fine", "Hungry", "Very hungry", "Starving"]), from: Object.freeze([81, 41, 21, 6, 0]) }),
});
const BAR_IDS = Object.keys(BARS);
/** Points past a stage's edge before the stage changes, so it doesn't flicker. */
const MARGIN = 4;
/** Where a normal day or a normal wait between meals ends. */
const LOW = 40;
const PORTIONS = Object.freeze({ snack: 20, meal: 60, "big meal": 100 });
const NAP = 60;
/** Story minutes in one step from which people are taken to have lived their life off-screen. */
export const OFF_SCREEN = 240;
const DAY = 1440;
/** Replies a line is sent for after a stage changes. */
export const HEARD_REPLIES = 3;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clean = (value) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "");
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const tidy = (value) => Math.round(clamp(value, 0, 100) * 100) / 100;

// ── Each person's own settings, shared by all their chats ──

export const HEARS = Object.freeze(["never", "bad", "shows"]);
export const SHOWS_LIMIT = 120;

export function normalizeNeeds(raw, { hears = "shows" } = {}) {
  const number = (value, fallback, low, high) => (finite(value) ? Math.round(clamp(value, low, high) * 2) / 2 : fallback);
  return {
    sleep: number(raw?.sleep, 8, 2, 14),
    bedtime: /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(raw?.bedtime ?? "") ? raw.bedtime : "23:00",
    meals: number(raw?.meals, 5, 2, 24),
    offScreen: raw?.offScreen !== false,
    shows: clean(raw?.shows).slice(0, SHOWS_LIMIT),
    hears: HEARS.includes(raw?.hears) ? raw.hears : hears,
  };
}

const bedtimeOf = (needs) => Number(needs.bedtime.slice(0, 2)) * 60 + Number(needs.bedtime.slice(3));

// ── Story time. The same readings as Modern Intimacy Tracker: Modern Calendar's clock first, then World State. ──

function timeOfDay(time) {
  const text = clean(time).slice(0, 40).toLowerCase();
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

function dayNumber(text) {
  const value = clean(text).slice(0, 80);
  const iso = ISO_DATE.exec(value);
  let time = NaN;
  if (iso) time = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  else if (/\b\d{4}\b/u.test(value)) time = Date.parse(`${value.replace(/^[A-Za-z]+day,?\s*/u, "")} UTC`);
  return Number.isFinite(time) ? Math.floor(time / 86_400_000) : null;
}

/** A clock reading: the day when the date is known, minutes after midnight, and the calendar's running count. */
export function normalizeClock(raw) {
  if (!isRecord(raw)) return null;
  const day = Number.isInteger(raw.day) ? raw.day : null;
  const tod = finite(raw.tod) ? clamp(Math.round(raw.tod), 0, DAY - 1) : null;
  const run = finite(raw.run) && raw.run >= 0 ? raw.run : null;
  return day === null && tod === null && run === null ? null : { day, tod, run };
}

const activeSwipes = (messages) => new Map((messages ?? []).map((message) => [message?.id, Number.isInteger(message?.activeSwipeIndex) ? message.activeSwipeIndex : 0]));

/** Modern Calendar's clock for one chat, from its stored document. */
export function calendarClock(calendar, chatId, messages) {
  const versions = calendar?.clocks?.[chatId];
  if (!Array.isArray(versions)) return null;
  const swipes = activeSwipes(messages);
  for (let at = versions.length - 1; at >= 0; at -= 1) {
    const version = versions[at];
    if (!isRecord(version)) continue;
    // A version written by a reply of this chat counts while that swipe is on screen. The author's own always count.
    const { source } = version;
    if (isRecord(source) && source.chatId === chatId && swipes.get(source.messageId) !== source.swipe) continue;
    return normalizeClock({ day: dayNumber(version.date), tod: timeOfDay(version.time), run: version.storyMinutes });
  }
  return null;
}

/** World State's clock: the newest saved date or time that goes with one of the messages. */
export function worldClock(states, messages) {
  const swipes = activeSwipes(messages);
  for (let at = (states?.length ?? 0) - 1; at >= 0; at -= 1) {
    const state = states[at];
    if (!swipes.has(state?.messageId) || swipes.get(state.messageId) !== (state.swipeIndex ?? 0)) continue;
    const clock = normalizeClock({ day: dayNumber(state.date), tod: timeOfDay(state.time) });
    if (clock) return clock;
  }
  return null;
}

/** Story minutes between two readings. A clock that is missing or went back counts as no time. */
export function elapsed(then, now) {
  if (!then || !now) return 0;
  if (then.day !== null && now.day !== null) {
    const timed = then.tod !== null && now.tod !== null;
    return Math.max(0, (now.day - then.day) * DAY + (timed ? now.tod - then.tod : 0));
  }
  if (then.run !== null && now.run !== null) return Math.max(0, now.run - then.run);
  if (then.tod === null || now.tod === null) return 0;
  const minutes = (now.tod - then.tod + DAY) % DAY;
  return minutes > DAY - OFF_SCREEN ? 0 : minutes; // A little earlier on the clock is a correction, not a whole day.
}

// ── Time passing ──

const tireRate = (needs) => (100 - LOW) / (24 - needs.sleep);
const restRate = (needs) => (100 - LOW) / needs.sleep;

/** Hunger over some hours. Past the usual mealtime it goes on at a quarter of the speed. */
function digest(food, hours, needs) {
  const rate = (100 - LOW) / needs.meals;
  const toLow = Math.max(0, (food - LOW) / rate);
  return hours <= toLow ? food - rate * hours : Math.max(0, Math.min(food, LOW) - (hours - toLow) * (rate / 4));
}

/** `now` holds {sleep, food, slept, ate}: both bars, and the minutes since they last slept and ate (null when unknown). */
function pass(now, minutes, needs, asleep = false) {
  const hours = minutes / 60;
  now.sleep = clamp(now.sleep + hours * (asleep ? restRate(needs) : -tireRate(needs)), 0, 100);
  now.food = digest(now.food, asleep ? hours / 2 : hours, needs);
  if (asleep) now.slept = 0;
  else if (now.slept !== null) now.slept += minutes;
  if (now.ate !== null) now.ate += minutes;
}

/**
 * Time the chat doesn't show. They eat when they get hungry and sleep at night. In a jump of the clock a night counts
 * when at least half of it fits; someone out of the scene sleeps through their usual hours, however small the steps.
 */
function liveNormally(now, minutes, clock, needs, { away = false, nights = true, meals = true } = {}) {
  let left = minutes;
  if (away && clock?.tod == null && minutes < OFF_SCREEN) return; // No telling day from night: leave them as they were.
  if (left > 3 * DAY) {
    Object.assign(now, { sleep: 100, food: 100, slept: 0, ate: 0 });
    left = 3 * DAY;
  }
  const night = needs.sleep * 60;
  const bed = bedtimeOf(needs);
  let asleep = 0;
  while (left > 0) {
    if (asleep <= 0 && nights) {
      const tod = clock?.tod != null ? (((clock.tod - left) % DAY) + DAY) % DAY : null;
      if (tod === null) asleep = now.sleep <= LOW && left >= night / 2 ? Math.min(night, left) : 0;
      else if ((tod - bed + DAY) % DAY < night && (away || left >= night / 2)) asleep = away ? 5 : Math.min(night, left);
    }
    const step = Math.min(5, left);
    pass(now, step, needs, asleep > 0);
    asleep -= step;
    left -= step;
    if (asleep <= 0 && meals && now.food <= LOW) {
      now.food = Math.min(100, now.food + PORTIONS.meal);
      now.ate = 0;
    }
  }
}

// ── Stages ──

const stageAt = (id, value) => BARS[id].from.findIndex((from) => value >= from);

function stageFrom(id, value, before) {
  const { from } = BARS[id];
  let stage = before;
  while (stage < from.length - 1 && value < from[stage] - MARGIN) stage += 1;
  while (stage > 0 && value >= Math.min(100, from[stage - 1] + MARGIN)) stage -= 1;
  return stage;
}

// ── What a reply stores ──

/** Bars for someone without any yet: what is normal for the time of day. */
export function startBars(clock, needs) {
  const awake = clock?.tod != null ? (((clock.tod - bedtimeOf(needs) - needs.sleep * 60) % DAY) + DAY) % DAY : null;
  // A story that opens at night finds them up late, not worn out.
  const sleep = awake === null ? 70 : Math.max(LOW - 10, 100 - tireRate(needs) * (awake / 60));
  return normalizeBars({ sleep: { at: sleep }, food: { at: 70 }, clock });
}

function normalizeReport(raw) {
  if (!isRecord(raw)) return null;
  const slept = raw.slept === true || raw.slept === "nap" || raw.slept === "no" || (finite(raw.slept) && raw.slept > 0) ? raw.slept : undefined;
  const ate = raw.ate === "nothing" || PORTIONS[raw.ate] ? raw.ate : undefined;
  return slept === undefined && ate === undefined ? null : { ...(slept === undefined ? {} : { slept: finite(slept) ? Math.min(slept, 24) : slept }), ...(ate === undefined ? {} : { ate }) };
}

/** Repair stored bars, or null when there are none. */
export function normalizeBars(raw) {
  if (!isRecord(raw) || !BAR_IDS.every((id) => finite(raw[id]?.at))) return null;
  const bar = (id) => {
    const at = tidy(raw[id].at);
    const stage = Number.isInteger(raw[id].stage) ? clamp(raw[id].stage, 0, 4) : stageAt(id, at);
    return { at, stage, since: Number.isInteger(raw[id].since) ? clamp(raw[id].since, 0, 99) : 0, ...(raw[id].locked === true ? { locked: true } : {}) };
  };
  const minutes = (value) => (finite(value) && value >= 0 ? Math.round(value) : null);
  const told = normalizeReport(raw.told);
  const before = normalizeReport(raw.before);
  return {
    sleep: bar("sleep"),
    food: bar("food"),
    clock: normalizeClock(raw.clock),
    slept: minutes(raw.slept),
    ate: minutes(raw.ate),
    ...(raw.away === true ? { away: true } : {}),
    ...(told ? { told } : {}),
    ...(before ? { before } : {}),
  };
}

/** The bars as they stand at `clock`: the time since they were stored has passed and the reply's report is counted. */
export function settleBars(bars, clock, needs) {
  const minutes = elapsed(bars.clock, clock);
  const { told = {}, before = {} } = bars;
  // The model reads several messages back, so it can report one sleep or meal twice. Without a clock, only the reply
  // before tells.
  const timed = Boolean(bars.clock && clock);
  const again = (since, limit, last) => (timed ? since !== null && since + minutes < limit : last);
  const slept = told.slept !== "no" && again(bars.slept, 60, before.slept !== undefined && before.slept !== "no") ? undefined : told.slept;
  const larger = PORTIONS[told.ate] > (PORTIONS[before.ate] ?? 100);
  const ate = PORTIONS[told.ate] && !larger && again(bars.ate, 45, Boolean(PORTIONS[before.ate])) ? undefined : told.ate;
  const now = { sleep: bars.sleep.at, food: bars.food.at, slept: bars.slept, ate: bars.ate };
  const jump = minutes >= OFF_SCREEN;
  const live = (left, options) => {
    if (left <= 0) return;
    if (needs.offScreen && (bars.away || left >= OFF_SCREEN)) liveNormally(now, left, clock, needs, { meals: ate !== "nothing", ...options });
    else pass(now, left, needs);
  };
  if (slept === undefined) live(minutes, { away: bars.away === true });
  else if (slept === "no") {
    live(minutes, { nights: false });
    if (!jump) now.sleep = Math.min(now.sleep, Math.max(0, 100 - tireRate(needs) * 24));
  } else {
    const night = needs.sleep * 60;
    const asleep = slept === "nap" ? NAP : slept === true ? (minutes >= night / 2 ? Math.min(minutes, night) : night) : slept * 60;
    // The rest of a long jump comes first; the chat told about its last night, so a shorter one has no other.
    live(minutes - asleep, { nights: minutes - asleep >= DAY });
    pass(now, asleep, needs, true);
  }
  if (PORTIONS[ate]) {
    now.food = Math.min(100, now.food + PORTIONS[ate]);
    now.ate = 0;
  } else if (ate === "nothing" && !jump) now.food = Math.min(now.food, 25);
  const bar = (id) => {
    if (bars[id].locked) return { ...bars[id] };
    const at = tidy(now[id]);
    const stage = stageFrom(id, at, bars[id].stage);
    return { ...bars[id], at, stage, since: stage === bars[id].stage ? bars[id].since : 0 };
  };
  return normalizeBars({ sleep: bar("sleep"), food: bar("food"), clock: clock ?? bars.clock, slept: now.slept, ate: now.ate });
}

/** The start of a later reply: the bars as the one before left them. `replies` is how many replies went by. */
export function carryBars(bars, clock, needs, { away = false, replies = 1 } = {}) {
  const settled = settleBars(bars, clock, needs);
  const older = (bar) => ({ ...bar, since: bar.since + replies });
  return normalizeBars({ ...settled, sleep: older(settled.sleep), food: older(settled.food), before: bars.told, away });
}

/** What the model wrote about sleep and food, as events. Free text from an older prompt counts as nothing. */
export function readReport(raw) {
  if (!isRecord(raw)) return null;
  let slept;
  if (raw.slept === true || finite(raw.slept)) slept = raw.slept;
  else if (raw.slept === false) slept = "no";
  else if (typeof raw.slept === "string") {
    const text = raw.slept.toLowerCase();
    const hours = /(\d+(?:\.\d+)?)/u.exec(text);
    if (/\b(?:no|not|none|never|nothing|up all night)\b/u.test(text)) slept = "no";
    else if (text.includes("nap")) slept = "nap";
    else if (hours) slept = Number(hours[1]) / (text.includes("min") ? 60 : 1);
    else if (text.trim()) slept = true;
  }
  if (slept === 0) slept = "no";
  let ate;
  if (raw.ate === true) ate = "meal";
  else if (raw.ate === false) ate = "nothing";
  else if (typeof raw.ate === "string") {
    const text = raw.ate.toLowerCase();
    if (/\b(?:no|not|none|nothing|skipped)\b/u.test(text)) ate = "nothing";
    else if (/\b(?:big|large|huge|feast)\b/u.test(text)) ate = "big meal";
    else if (/\b(?:snack|bite|light)\b/u.test(text)) ate = "snack";
    else if (text.trim()) ate = "meal";
  }
  return normalizeReport({ slept, ate });
}

/** Note a reply's report. Running the tracker again on the same reply replaces it. */
export const tellBars = (bars, report) => (report ? normalizeBars({ ...bars, told: { ...bars.told, ...report } }) : bars);

/** The author's own change from the panel: a bar's value or its lock. */
export function setBars(bars, change, clock, needs) {
  const next = { ...settleBars(bars, clock, needs), before: bars.told ?? bars.before };
  for (const id of BAR_IDS) {
    if (finite(change?.[id])) {
      const at = tidy(change[id]);
      const stage = stageAt(id, at);
      next[id] = { ...next[id], at, stage, since: stage === next[id].stage ? next[id].since : 0 };
    }
    if (typeof change?.locks?.[id] === "boolean") next[id] = { ...next[id], locked: change.locks[id] };
  }
  return normalizeBars(next);
}

// ── Reading the bars ──

/** The row's text for other packages, such as "Worn out; hungry". Empty while both bars are fine. */
export function barsText(settled) {
  const words = BAR_IDS.filter((id) => settled[id].stage >= 2).map((id) => BARS[id].stages[settled[id].stage]);
  return words.map((word, index) => (index ? word.toLowerCase() : word)).join("; ");
}

/**
 * What the main model hears, such as "worn out and hungry: goes quiet", or "". Nothing while someone is fine; after a
 * change it goes in for three replies, and the last stage of a bar stays in.
 */
export function heard(settled, needs) {
  if (needs.hears === "never") return "";
  const words = BAR_IDS.filter((id) => {
    const { stage, since } = settled[id];
    return stage >= (needs.hears === "bad" ? 3 : 2) && (stage === 4 || since < HEARD_REPLIES);
  }).map((id) => BARS[id].stages[settled[id].stage].toLowerCase());
  if (!words.length) return "";
  return `${words.join(" and ")}${needs.shows ? `: ${needs.shows.replace(/[.\s]+$/u, "")}` : ""}`;
}

function ago(minutes) {
  if (minutes < 5) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** The bars as the panel draws them. */
export function barsView(settled, needs) {
  const bar = (id) => ({ value: Math.round(settled[id].at), stage: BARS[id].stages[settled[id].stage], locked: settled[id].locked === true });
  return {
    sleep: bar("sleep"),
    food: bar("food"),
    clock: Boolean(settled.clock),
    slept: settled.clock && settled.slept !== null ? ago(settled.slept) : "",
    ate: settled.clock && settled.ate !== null ? ago(settled.ate) : "",
    heard: heard(settled, needs),
    needs,
  };
}

/** What the tracker's model sees of the row: only what the last reply already counted, never how someone is doing. */
export function reportedText(bars) {
  const { slept, ate } = bars?.before ?? {};
  const parts = [];
  if (slept !== undefined) parts.push(slept === "no" ? "no sleep" : slept === "nap" ? "a nap" : "sleep");
  if (ate !== undefined) parts.push(ate === "nothing" ? "no food" : `a ${ate}`);
  return parts.join(", ") || "nothing";
}

const REST_WORDS = /\b(?:tired|tiredness|exhaust\w*|weary|weariness|fatigued?|sleep\w*|slept|asleep|drowsy|groggy|worn out|jet-?lag\w*|yawn\w*|dark circles|up all night|awake|rested|hungry|hunger|starv\w*|famished|peckish|(?:skipped|missed) (?:a meal|meals|breakfast|lunch|dinner)|caffein\w*|(?:first|second|third|fourth|fifth|\d+|another) (?:coffees?|espressos?|cups?))\b/iu;
const OTHER_WORDS = /\b(?:burn\w*|stain\w*|spill\w*|cuts?|bruis\w*|wound\w*|scrap\w*|sprain\w*|broken|sore|ach\w*|headache|migraine|bleed\w*|blood\w*|fever\w*|sick|ill|drunk|tipsy|wet|soaked|damp|cold|pain\w*|numb|swollen|limp\w*|injur\w*)\b/iu;

/** Condition text without the parts that are only about tiredness, hunger or caffeine. The bars cover those. */
export function withoutRest(text) {
  if (typeof text !== "string" || !REST_WORDS.test(text)) return text;
  const kept = text.split(/\s*[;,]\s*|(?<=[.!?])\s+/u).filter((part) => part && (!REST_WORDS.test(part) || OTHER_WORDS.test(part)));
  const joined = kept.join(", ").replace(/([.!?]),/gu, "$1");
  return joined && joined[0].toUpperCase() + joined.slice(1);
}
