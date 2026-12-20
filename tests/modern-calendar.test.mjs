// Run with: node --test tests/modern-calendar.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  addDays,
  agentContext,
  applyAgentChanges,
  applyUserAction,
  dayLabel,
  emptyDocument,
  nextYearly,
  normalizeFields,
  normalizeWeekday,
  promptBlock,
  pruneDocument,
  resolveCalendar,
  routinesFromSchedule,
  timeLabel,
  placeDate,
  formatDate,
  daysBetween,
  timeSortKey,
  weekdayOf,
  openingScene,
  withoutCurrentReply,
  yearlyInfo,
} from "../packages/modern-calendar/core.mjs";
import { worldStateActive } from "../packages/modern-calendar/server.mjs";

const msg = (id, role, activeSwipeIndex = 0) => ({ id, role, activeSwipeIndex });
let counter = 0;
const makeId = () => `e-test${String(++counter).padStart(4, "0")}`;
const people = [
  { key: "persona:ava", name: "Ava" },
  { key: "char:mara", name: "Mara" },
];
const aliases = { p1: "persona:ava", p2: "char:mara" };

test("dates, weekdays and time ordering", () => {
  assert.equal(weekdayOf("2025-03-07"), "Friday");
  assert.equal(addDays("2025-02-28", 1), "2025-03-01");
  assert.equal(dayLabel("2025-03-08", "2025-03-07"), "Tomorrow");
  assert.equal(dayLabel("2025-03-10", "2025-03-07"), "Monday 10/3");
  assert.equal(dayLabel("2026-01-02", "2025-12-30"), "Friday 2/1"); // No year, even across New Year.
  assert.equal(normalizeWeekday("tues"), "Tuesday");
  assert.equal(normalizeWeekday("mo"), null);
  assert.ok(timeSortKey("08:30") < timeSortKey("evening"));
  assert.ok(timeSortKey("7pm") > timeSortKey("noon"));
  assert.equal(timeSortKey("whenever"), 1440);
});

test("an agent change belongs to its swipe; swiping away takes it back", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant", 0)];
  const result = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "03-07", day: "Friday", time: "evening" },
    add: [{ title: "Dinner at Luca's", who: ["p1", "p2"], date: "2025-03-08", time: "19:00" }],
  }, { aliases, makeId });
  assert.equal(result.summary.added, 1);
  assert.equal(result.summary.clock, true);
  let resolved = resolveCalendar(result.document, "c1", messages);
  assert.deepEqual(resolved.entries[0].who, ["persona:ava", "char:mara"]);
  assert.equal(resolved.clock.day, "Friday");

  messages = [msg("u1", "user"), msg("a1", "assistant", 1)];
  resolved = resolveCalendar(result.document, "c1", messages);
  assert.equal(resolved.entries.length, 0);
  assert.equal(resolved.clock.date, null);

  // Another chat of the same group still sees it.
  assert.equal(resolveCalendar(result.document, "c2", []).entries.length, 1);
});

test("an agent edit is undone by its swipe, and a deleted reply is pruned", () => {
  const first = [msg("a1", "assistant")];
  let { document } = applyAgentChanges(emptyDocument(), "c1", first, {
    add: [{ title: "Dentist", who: ["p1"], date: "2025-03-10", time: "09:00" }],
  }, { aliases, makeId });
  const id = resolveCalendar(document, "c1", first).entries[0].id;
  const second = [...first, msg("a2", "assistant", 0)];
  ({ document } = applyAgentChanges(document, "c1", second, { update: [{ id, time: "11:00" }] }, { aliases, makeId }));
  assert.equal(resolveCalendar(document, "c1", second).entries[0].time, "11:00");
  const swiped = [...first, msg("a2", "assistant", 1)];
  assert.equal(resolveCalendar(document, "c1", swiped).entries[0].time, "09:00");
  const pruned = pruneDocument(document, "c1", first);
  assert.equal(pruned.entries[id].versions.length, 1);
});

test("locked entries are never changed by the agent; author edits survive swipes", () => {
  const messages = [msg("a1", "assistant")];
  let { document, id } = applyUserAction(emptyDocument(), "c1", messages, {
    type: "add",
    entry: { title: "Gym", kind: "routine", days: ["Mon", "Wednesday"], time: "07:00", who: ["persona:ava"] },
  }, { makeId });
  ({ document } = applyUserAction(document, "c1", messages, { type: "lock", id, locked: true }));
  const result = applyAgentChanges(document, "c1", messages, { update: [{ id, time: "08:00" }], remove: [id] }, { aliases, makeId });
  assert.equal(result.summary.skippedLocked, 2);
  const entry = resolveCalendar(result.document, "c1", [msg("a1", "assistant", 3)]).entries[0];
  assert.equal(entry.time, "07:00");
  assert.deepEqual(entry.days, ["Monday", "Wednesday"]);
});

test("agent removal is a version, and duplicates are not added twice", () => {
  const messages = [msg("a1", "assistant")];
  let { document } = applyAgentChanges(emptyDocument(), "c1", messages, {
    add: [{ title: "Coffee", who: ["p2"], day: "Saturday", time: "morning" }],
  }, { aliases, makeId });
  const id = resolveCalendar(document, "c1", messages).entries[0].id;
  const again = applyAgentChanges(document, "c1", [...messages, msg("a2", "assistant")], {
    add: [{ title: "coffee", who: ["p2"], day: "sat" }],
  }, { aliases, makeId });
  assert.equal(again.summary.added, 0);
  const next = [...messages, msg("a2", "assistant")];
  ({ document } = applyAgentChanges(document, "c1", next, { remove: [id] }, { aliases, makeId }));
  assert.equal(resolveCalendar(document, "c1", next).entries.length, 0);
  assert.equal(resolveCalendar(document, "c1", [...messages, msg("a2", "assistant", 1)]).entries.length, 1);
});

test("bad agent entries are rejected without stopping the good ones", () => {
  const result = applyAgentChanges(emptyDocument(), "c1", [msg("a1", "assistant")], {
    add: [{ title: "", date: "2025-03-01" }, { title: "Lunch", date: "next week" }, { title: "Call mum", who: ["p1", "Mum"] }],
    update: [{ id: "e-missing1", status: "done" }],
  }, { aliases, makeId });
  assert.equal(result.summary.added, 1);
  assert.equal(result.summary.rejected, 3);
  assert.deepEqual(resolveCalendar(result.document, "c1", [msg("a1", "assistant")]).entries[0].who, ["persona:ava", "Mum"]);
  assert.throws(() => normalizeFields({ kind: "routine", title: "Work", days: [] }));
});

test("the agent sees aliases, near entries and the clock", () => {
  const messages = [msg("a1", "assistant")];
  const { document } = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "03-07", day: "Friday" },
    add: [
      { title: "Dinner", who: ["p1", "p2"], date: "2025-03-08" },
      { title: "Old thing", who: ["p1"], date: "2025-01-01" },
    ],
    routines: [{ title: "Clinic shift", who: ["p2"], days: ["Monday", "Friday"], time: "09:00-17:00" }],
  }, { aliases, makeId });
  const { context, aliases: map } = agentContext(resolveCalendar(document, "c1", messages), {
    people,
    worldState: { date: "Friday", time: "", location: "Flat", presentCharacterIds: ["mara"] },
  });
  assert.deepEqual(map, aliases);
  assert.equal(context.storyClock.weekday, "Friday");
  assert.equal(context.storyClock.date, "03-07");
  assert.deepEqual([context.entries[0].date, context.entries[0].day], ["03-08", "Saturday"]);
  assert.deepEqual(context.entries.map((entry) => entry.title), ["Dinner", "Clinic shift"]);
  assert.deepEqual(context.entries[0].who, ["p1", "p2"]);
  assert.deepEqual(context.place, { location: "unknown", weather: "unknown", temperature: "unknown" });
  assert.deepEqual(context.worldState, { date: "Friday", location: "Flat" });
});

test("the prompt block shows story time, today's routines for people here and the next week", () => {
  const messages = [msg("a1", "assistant")];
  const { document } = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "03-07", day: "Friday", time: "18:40" },
    add: [
      { title: "Dinner at Luca's", who: ["p1", "p2"], date: "2025-03-08", time: "19:00" },
      { title: "Far away", who: ["p1"], date: "2025-05-01" },
    ],
    routines: [
      { title: "Clinic shift", who: ["p2"], days: ["Friday"], time: "09:00-17:00" },
      { title: "Night class", who: ["char:other"], days: ["Friday"] },
    ],
  }, { aliases, makeId });
  const block = promptBlock(resolveCalendar(document, "c1", messages), {
    names: { "persona:ava": "Ava", "char:mara": "Mara" },
    presentKeys: ["persona:ava", "char:mara"],
  });
  assert.match(block, /^<calendar>\nStory time: Friday 7\/3, 18:40\./);
  assert.match(block, /- Mara: Clinic shift \(09:00-17:00\)/);
  assert.match(block, /- Tomorrow, 19:00: Dinner at Luca's \(Ava, Mara\)/);
  assert.doesNotMatch(block, /Far away|Night class/);
  assert.equal(promptBlock(resolveCalendar(emptyDocument(), "c1", []), {}), null);
});

test("Conversation schedules become merged routines, and re-importing replaces them", () => {
  const schedule = {
    weekStart: "2025-03-03",
    days: {
      Monday: [{ time: "09:00-17:00", activity: "At the clinic", status: "dnd" }, { time: "23:00-07:00", activity: "Sleeping", status: "offline" }],
      Tuesday: [{ time: "09:00-17:00", activity: "At the clinic", status: "dnd" }],
    },
  };
  const routines = routinesFromSchedule(schedule, "char:mara");
  assert.equal(routines.length, 2);
  assert.deepEqual(routines[0].days, ["Monday", "Tuesday"]);
  let { document } = applyUserAction(emptyDocument(), "c1", [], { type: "importRoutines", routines }, { makeId });
  ({ document } = applyUserAction(document, "c1", [], { type: "importRoutines", routines }, { makeId }));
  assert.equal(resolveCalendar(document, "c1", []).entries.length, 2);
});

test("the author can set the clock and an event's status", () => {
  const messages = [msg("a1", "assistant")];
  let { document, id } = applyUserAction(emptyDocument(), "c1", messages, {
    type: "add",
    entry: { title: "Rent due", date: "2025-03-31", who: ["persona:ava"] },
  }, { makeId });
  ({ document } = applyUserAction(document, "c1", messages, { type: "setStatus", id, status: "done" }));
  ({ document } = applyUserAction(document, "c1", messages, { type: "clock", date: "2025-03-30", time: "morning" }));
  const resolved = resolveCalendar(document, "c1", messages);
  assert.equal(resolved.entries[0].status, "done");
  assert.equal(resolved.clock.day, "Sunday");
  assert.throws(() => applyUserAction(document, "c1", messages, { type: "clock", date: "2025-02-30" }));
  assert.throws(() => applyUserAction(document, "c1", messages, { type: "delete", id: "e-nothere1" }), /no longer exists/);
});

test("the agent moves place and weather, but never a locked field", () => {
  const messages = [msg("a1", "assistant")];
  let { document } = applyUserAction(emptyDocument(), "c1", messages, {
    type: "clock", date: "2025-03-07", time: "18:40", location: "Clinic", weather: "clear", temperature: "11°C",
  });
  ({ document } = applyUserAction(document, "c1", messages, { type: "lockField", field: "weather", locked: true }));
  const next = [...messages, msg("a2", "assistant")];
  const result = applyAgentChanges(document, "c1", next, {
    clock: { day: "Saturday", time: "morning" },
    world: { location: "Luca's flat", weather: "rain" },
  }, { aliases, makeId });
  assert.deepEqual(result.summary.changedFields, ["date", "time", "location"]);
  assert.equal(result.summary.skippedLocked, 1);
  const { clock, locks } = resolveCalendar(result.document, "c1", next);
  assert.equal(clock.date, "2025-03-08"); // A weekday alone moves a known date forward.
  assert.equal(clock.location, "Luca's flat");
  assert.equal(clock.weather, "clear");
  assert.equal(clock.temperature, "11°C");
  assert.deepEqual(locks, ["weather"]);
  // Swiping the reply away brings the old place back; the lock is the author's and stays.
  const swiped = resolveCalendar(result.document, "c1", [...messages, msg("a2", "assistant", 1)]);
  assert.equal(swiped.clock.location, "Clinic");
  assert.deepEqual(swiped.locks, ["weather"]);
  // Another chat of the group has its own locks.
  assert.deepEqual(resolveCalendar(result.document, "c2", []).locks, []);
});

test("the panel knows when World State still runs beside the calendar", () => {
  assert.equal(worldStateActive({ enableAgents: true, activeAgentIds: ["modern-calendar"] }), false);
  assert.equal(worldStateActive({ enableAgents: true, activeAgentIds: ["world-state"] }), true);
  assert.equal(worldStateActive({ enableAgents: false, activeAgentIds: ["world-state"] }), false);
});

test("the prompt block shows the place and weather", () => {
  const messages = [msg("a1", "assistant")];
  const { document } = applyUserAction(emptyDocument(), "c1", messages, {
    type: "clock", date: "2025-03-07", time: "18:40", location: "Luca's flat", weather: "rain", temperature: "9°C",
  });
  const resolved = resolveCalendar(document, "c1", messages);
  assert.equal(promptBlock(resolved, {}), "<calendar>\nStory time: Friday 7/3, 18:40.\nPlace: Luca's flat.\nWeather: rain, 9°C.\n</calendar>");
});

test("yearly dates: next occurrence, age, the agent adds them once, and the block shows them when near", () => {
  assert.equal(nextYearly("03-12", "2025-03-07"), "2025-03-12");
  assert.equal(nextYearly("01-02", "2025-03-07"), "2026-01-02");
  assert.equal(nextYearly("02-29", "2025-02-01"), "2025-02-28");
  assert.equal(normalizeFields({ kind: "yearly", title: "Mara's birthday", date: "1996-03-12" }).since, undefined);
  assert.throws(() => normalizeFields({ kind: "yearly", title: "Bad", date: "13-01" }));
  const messages = [msg("a1", "assistant")];
  let { document } = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "03-07", day: "Friday" },
    add: [
      { kind: "yearly", title: "Mara's birthday", who: ["p2"], date: "03-12", occasion: "birthday", since: 1996 },
      { kind: "yearly", title: "First date", who: ["p1", "p2"], date: "06-01", occasion: "anniversary" },
    ],
  }, { aliases, makeId });
  const again = applyAgentChanges(document, "c1", [...messages, msg("a2", "assistant")], {
    add: [{ kind: "yearly", title: "mara's birthday", date: "03-12" }],
  }, { aliases, makeId });
  assert.equal(again.summary.added, 0);
  const resolved = resolveCalendar(document, "c1", messages);
  const birthday = resolved.entries.find((entry) => entry.kind === "yearly" && entry.occasion === "birthday");
  assert.deepEqual(yearlyInfo(birthday, "2025-03-07"), { date: "2025-03-12", inDays: 5 });
  const block = promptBlock(resolved, { names: { "char:mara": "Mara" } });
  assert.match(block, /- Wednesday 12\/3, in 5 days: Mara's birthday\n/);
  assert.doesNotMatch(block, /First date/);
  const { context } = agentContext(resolved, { people });
  assert.deepEqual(context.entries.find((entry) => entry.kind === "yearly"), {
    id: birthday.id, kind: "yearly", title: "Mara's birthday", who: ["p2"], time: undefined, date: "03-12", occasion: "birthday",
  });
});

test("the manifest declares both tracker slots and the agent prompt keeps its rules", async () => {
  const manifest = JSON.parse(await readFile(new URL("../packages/modern-calendar/manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.contributions.slots.includes("roleplay-tracker"));
  assert.ok(manifest.contributions.slots.includes("tracker-panel"));
  const [agent] = JSON.parse(await readFile(new URL("../packages/modern-calendar/agents.json", import.meta.url), "utf8"));
  assert.match(agent.defaultPromptTemplate, /Never add a plan someone only suggested/);
  assert.match(agent.defaultPromptTemplate, /A commitment the story states as already set/);
  assert.match(agent.defaultPromptTemplate, /"locked"/);
  assert.match(agent.defaultPromptTemplate, /Never output a locked field/);
  assert.match(agent.defaultPromptTemplate, /"kind":"yearly"/);
});

// ── Running clock ──

const authorClock = (fields, chatId = "c1", messages = []) =>
  applyUserAction(emptyDocument(), chatId, messages, { type: "clock", ...fields }).document;

test("the clock runs by the agent's elapsed minutes and turns the day over at midnight", () => {
  let document = authorClock({ date: "2025-03-07", time: "23:50" });
  const messages = [msg("a1", "assistant")];
  const result = applyAgentChanges(document, "c1", messages, { elapsed: 25 }, { aliases, makeId });
  assert.equal(result.summary.elapsed, 25);
  const { clock } = resolveCalendar(result.document, "c1", messages);
  assert.equal(clock.date, "2025-03-08");
  assert.equal(clock.time, "00:15");
  assert.equal(clock.storyMinutes, 25);
});

test("a reply without elapsed still moves the clock a little", () => {
  const document = authorClock({ date: "2025-03-07", time: "18:40" });
  const messages = [msg("a1", "assistant")];
  const { clock } = resolveCalendar(applyAgentChanges(document, "c1", messages, {}, { aliases, makeId }).document, "c1", messages);
  assert.equal(clock.time, "18:42");
  assert.equal(clock.storyMinutes, 2);
});

test("a time kept as a word moves on to the next part of the day", () => {
  assert.equal(timeLabel("evening", 1100), "evening");
  assert.equal(timeLabel("evening", 1270), "night");
  assert.equal(timeLabel("7pm", 1230), "8:30 pm");
  let document = authorClock({ date: null, day: "Friday", time: "evening" });
  const messages = [];
  for (let at = 1; at <= 4; at += 1) {
    messages.push(msg(`a${at}`, "assistant"));
    document = applyAgentChanges(document, "c1", messages, { elapsed: 50 }, { aliases, makeId }).document;
  }
  const { clock } = resolveCalendar(document, "c1", messages);
  assert.equal(clock.time, "night"); // 18:00 + 200 minutes is 21:20.
  assert.equal(clock.minuteOfDay, 1280);
});

test("the count never decreases across a day change without a date", () => {
  const document = authorClock({ date: null, day: "Friday", time: "23:00" });
  const messages = [msg("a1", "assistant")];
  const result = applyAgentChanges(document, "c1", messages, { elapsed: 30, clock: { day: "Saturday", time: "08:00" } }, { aliases, makeId });
  const { clock } = resolveCalendar(result.document, "c1", messages);
  assert.equal(clock.day, "Saturday");
  assert.equal(clock.storyMinutes, 540);
});

test("an earlier time is a slip on the same day, and the next day when it's far back", () => {
  let document = authorClock({ date: "2025-03-07", time: "19:10" });
  let messages = [msg("a1", "assistant")];
  let result = applyAgentChanges(document, "c1", messages, { elapsed: 5, clock: { time: "evening" } }, { aliases, makeId });
  let clock = resolveCalendar(result.document, "c1", messages).clock;
  assert.equal(clock.time, "19:15"); // "evening" would have put it back to 18:00.
  document = authorClock({ date: "2025-03-07", time: "23:00" });
  result = applyAgentChanges(document, "c1", messages, { elapsed: 120, clock: { time: "01:00" } }, { aliases, makeId });
  clock = resolveCalendar(result.document, "c1", messages).clock;
  assert.equal(clock.date, "2025-03-08");
  assert.equal(clock.storyMinutes, 120);
});

test("a stated jump adds its minutes", () => {
  const messages = [msg("a1", "assistant")];
  let result = applyAgentChanges(authorClock({ date: "2025-03-07", time: "18:40" }), "c1", messages, { elapsed: 10080 }, { aliases, makeId });
  let clock = resolveCalendar(result.document, "c1", messages).clock;
  assert.equal(clock.date, "2025-03-14");
  assert.equal(clock.storyMinutes, 10080);
  // Without a date the weekday can't show a week, so the count takes the agent's figure.
  result = applyAgentChanges(authorClock({ date: null, day: "Friday", time: "evening" }), "c1", messages, { elapsed: 10080, clock: { day: "Friday" } }, { aliases, makeId });
  clock = resolveCalendar(result.document, "c1", messages).clock;
  assert.equal(clock.day, "Friday");
  assert.equal(clock.storyMinutes, 10080);
});

test("a swipe keeps its own count; deleting a reply brings the earlier one back", () => {
  let document = authorClock({ date: "2025-03-07", time: "18:00" });
  const first = [msg("a1", "assistant")];
  document = applyAgentChanges(document, "c1", first, { elapsed: 10 }, { aliases, makeId }).document;
  const second = [...first, msg("a2", "assistant", 0)];
  document = applyAgentChanges(document, "c1", second, { elapsed: 60 }, { aliases, makeId }).document;
  const swiped = [...first, msg("a2", "assistant", 1)];
  document = applyAgentChanges(document, "c1", swiped, { elapsed: 5 }, { aliases, makeId }).document;
  assert.equal(resolveCalendar(document, "c1", swiped).clock.storyMinutes, 15);
  assert.equal(resolveCalendar(document, "c1", second).clock.storyMinutes, 70);
  assert.equal(resolveCalendar(document, "c1", first).clock.storyMinutes, 10);
  assert.equal(resolveCalendar(document, "c1", first).clock.time, "18:10");
});

test("rerunning the calendar on the same reply redoes it instead of adding more time", () => {
  let document = authorClock({ date: "2025-03-07", time: "18:00" });
  const first = [msg("a1", "assistant")];
  document = applyAgentChanges(document, "c1", first, { elapsed: 10 }, { aliases, makeId }).document;
  const second = [...first, msg("u2", "user"), msg("a2", "assistant")];
  document = applyAgentChanges(document, "c1", second, { elapsed: 2 }, { aliases, makeId }).document;
  for (const elapsed of [5, 2, 2]) {
    document = applyAgentChanges(document, "c1", second, { elapsed }, { aliases, makeId }).document;
  }
  const { clock } = resolveCalendar(document, "c1", second);
  assert.equal(clock.time, "18:12");
  assert.equal(clock.storyMinutes, 12);
  // The agent is shown the clock from before this reply, and the reply's own entries are gone from its view.
  document = applyAgentChanges(document, "c1", second, { elapsed: 2, add: [{ title: "Dinner", day: "Saturday" }] }, { aliases, makeId }).document;
  const before = resolveCalendar(withoutCurrentReply(document, "c1", second), "c1", second);
  assert.equal(before.clock.time, "18:10");
  assert.equal(before.entries.length, 0);
  document = applyAgentChanges(document, "c1", second, { elapsed: 2 }, { aliases, makeId }).document;
  assert.equal(resolveCalendar(document, "c1", second).entries.length, 0);
  assert.equal(resolveCalendar(document, "c1", first).clock.time, "18:10");
});

test("two chats in one group share the count", () => {
  let document = authorClock({ date: "2025-03-07", time: "18:00" });
  document = applyAgentChanges(document, "c1", [msg("a1", "assistant")], { elapsed: 300 }, { aliases, makeId }).document;
  document = applyAgentChanges(document, "c2", [msg("b1", "assistant")], { elapsed: 4 }, { aliases, makeId }).document;
  assert.equal(resolveCalendar(document, "c2", [msg("b1", "assistant")]).clock.storyMinutes, 304);
});

test("the author's correction moves the count forward only", () => {
  const messages = [msg("a1", "assistant")];
  let document = authorClock({ date: "2025-03-07", time: "18:00" });
  document = applyAgentChanges(document, "c1", messages, { elapsed: 60 }, { aliases, makeId }).document;
  ({ document } = applyUserAction(document, "c1", messages, { type: "clock", date: "2025-03-08", time: "09:00" }));
  assert.equal(resolveCalendar(document, "c1", messages).clock.storyMinutes, 60 + 840);
  ({ document } = applyUserAction(document, "c1", messages, { type: "clock", time: "08:00" }));
  const { clock } = resolveCalendar(document, "c1", messages);
  assert.equal(clock.time, "08:00");
  assert.equal(clock.storyMinutes, 900);
});

test("a locked time stays while the count runs on", () => {
  const messages = [msg("a1", "assistant")];
  let document = authorClock({ date: "2025-03-07", time: "18:00" });
  ({ document } = applyUserAction(document, "c1", [], { type: "lockField", field: "time", locked: true }));
  document = applyAgentChanges(document, "c1", messages, { elapsed: 30 }, { aliases, makeId }).document;
  const { clock } = resolveCalendar(document, "c1", messages);
  assert.equal(clock.time, "18:00");
  assert.equal(clock.storyMinutes, 30);
});

test("the agent prompt asks for elapsed every reply", async () => {
  const [agent] = JSON.parse(await readFile(new URL("../packages/modern-calendar/agents.json", import.meta.url), "utf8"));
  assert.match(agent.defaultPromptTemplate, /Always give "elapsed"/);
  assert.match(agent.defaultPromptTemplate, /\{"elapsed":5,"clock"/);
});

// ── No years ──

test("a month and day goes in the nearest year, and a weekday alone decides it", () => {
  assert.equal(placeDate("12-11", { anchor: "2026-12-07" }), "2026-12-11");
  assert.equal(placeDate("01-03", { anchor: "2026-12-30" }), "2027-01-03");
  assert.equal(placeDate("12-28", { anchor: "2027-01-02" }), "2026-12-28");
  assert.equal(placeDate("1990-12-11", { anchor: "2026-12-07" }), "2026-12-11"); // A year given anyway is ignored.
  assert.equal(weekdayOf(placeDate("12-11", { weekday: "Friday" })), "Friday");
  assert.equal(weekdayOf(placeDate("12-11", { weekday: "Monday" })), "Monday");
  assert.ok(placeDate("02-29", {}));
  assert.equal(placeDate("13-01", {}), null);
});

test("the agent reads and writes dates without a year", () => {
  let messages = [msg("a1", "assistant")];
  let result = applyAgentChanges(emptyDocument(), "c1", messages, {
    elapsed: 0, clock: { date: "12-11", day: "Friday", time: "18:00" },
    add: [{ title: "Gallery opening", who: ["p1"], date: "12-12", day: "Saturday" }],
  }, { aliases, makeId });
  let resolved = resolveCalendar(result.document, "c1", messages);
  assert.equal(resolved.clock.day, "Friday");
  assert.equal(formatDate(resolved.clock.date), "Friday 11/12");
  const block = promptBlock(resolved, {});
  assert.match(block, /Story time: Friday 11\/12, 18:00\./);
  assert.doesNotMatch(block, /\b(19|20)\d\d\b/);
  const { context } = agentContext(resolved, { people });
  assert.doesNotMatch(JSON.stringify(context), /\b(19|20)\d\d-/);
  // A date after New Year lands in the next year, so it's still ahead.
  messages = [...messages, msg("a2", "assistant")];
  result = applyAgentChanges(result.document, "c1", messages, { add: [{ title: "New Year's brunch", date: "01-01" }] }, { aliases, makeId });
  resolved = resolveCalendar(result.document, "c1", messages);
  const brunch = resolved.entries.find((entry) => entry.title === "New Year's brunch");
  assert.equal(daysBetween(resolved.clock.date, brunch.date), 21);
});

test("the author's picked date keeps its weekday and shows no year", () => {
  const document = authorClock({ date: "2026-12-11", time: "18:00" });
  const { clock } = resolveCalendar(document, "c1", []);
  assert.equal(formatDate(clock.date), "Friday 11/12");
  assert.equal(promptBlock({ clock, entries: [] }, {}), "<calendar>\nStory time: Friday 11/12, 18:00.\n</calendar>");
});

test("the agent prompt never asks for a year", async () => {
  const [agent] = JSON.parse(await readFile(new URL("../packages/modern-calendar/agents.json", import.meta.url), "utf8"));
  assert.doesNotMatch(agent.defaultPromptTemplate, /YYYY|"since"|\b(19|20)\d\d\b/);
  assert.match(agent.defaultPromptTemplate, /Never give a year/);
});

test("the agent gets the opening message in full early in a chat, and not once the chat moves on", () => {
  const intro = `<p>${"Rain on the stairs. ".repeat(150)}</p>The contract would get ten minutes at ten to ten.`;
  const messages = [{ id: "g", role: "assistant", content: intro }, msg("u1", "user"), msg("a1", "assistant")];
  const opening = openingScene(messages);
  assert.ok(opening.length > 2000);
  assert.match(opening, /ten to ten\.$/);
  assert.doesNotMatch(opening, /<p>/);
  assert.equal(openingScene(messages.slice(0, 1)), null);
  const long = [...messages, ...Array.from({ length: 20 }, (_, index) => msg(`m${index}`, index % 2 ? "assistant" : "user"))];
  assert.equal(openingScene(long), null);
  const { context } = agentContext(resolveCalendar(emptyDocument(), "c1", messages), { opening });
  assert.equal(context.openingScene, opening);
});

test("an event can say who else knows about it, or that everyone does", () => {
  const messages = [msg("a1", "assistant")];
  let document = applyUserAction(emptyDocument(), "c1", messages, { type: "clock", date: "2025-03-07", time: "08:00" }).document;
  const changes = {
    elapsed: 1,
    add: [
      { title: "Security Assurance", who: ["p2"], knownBy: ["Lise", "p2"], date: "03-07", day: "Friday", time: "10:00" },
      { title: "All-hands", who: ["p2"], public: true, date: "03-08", day: "Saturday", time: "09:00" },
    ],
  };
  document = applyAgentChanges(document, "c1", messages, changes, { aliases, makeId }).document;
  const resolved = resolveCalendar(document, "c1", messages);
  const meeting = resolved.entries.find((entry) => entry.title === "Security Assurance");
  assert.deepEqual(meeting.knownBy, ["Lise"]);
  const block = promptBlock(resolved, { names: { "char:mara": "Mara" } });
  assert.match(block, /Security Assurance \(Mara; also known to Lise\)/);
  assert.match(block, /All-hands \(Mara; known to everyone\)/);
  const { context } = agentContext(resolved, { people });
  assert.deepEqual(context.entries.find((entry) => entry.title === "Security Assurance").knownBy, ["Lise"]);
  assert.equal(context.entries.find((entry) => entry.title === "All-hands").public, true);
});
