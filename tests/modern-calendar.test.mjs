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
  timeSortKey,
  weekdayOf,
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
  assert.equal(dayLabel("2025-03-10", "2025-03-07"), "Monday 10 March");
  assert.equal(normalizeWeekday("tues"), "Tuesday");
  assert.equal(normalizeWeekday("mo"), null);
  assert.ok(timeSortKey("08:30") < timeSortKey("evening"));
  assert.ok(timeSortKey("7pm") > timeSortKey("noon"));
  assert.equal(timeSortKey("whenever"), 1440);
});

test("an agent change belongs to its swipe; swiping away takes it back", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant", 0)];
  const result = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "2025-03-07", time: "evening" },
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
    clock: { date: "2025-03-07" },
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
  assert.deepEqual(context.entries.map((entry) => entry.title), ["Dinner", "Clinic shift"]);
  assert.deepEqual(context.entries[0].who, ["p1", "p2"]);
  assert.deepEqual(context.place, { location: "unknown", weather: "unknown", temperature: "unknown" });
  assert.deepEqual(context.worldState, { date: "Friday", location: "Flat" });
});

test("the prompt block shows story time, today's routines for people here and the next week", () => {
  const messages = [msg("a1", "assistant")];
  const { document } = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "2025-03-07", time: "18:40" },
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
  assert.match(block, /^<calendar>\nStory time: Friday 7 March 2025, 18:40\./);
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
  assert.equal(promptBlock(resolved, {}), "<calendar>\nStory time: Friday 7 March 2025, 18:40.\nPlace: Luca's flat.\nWeather: rain, 9°C.\n</calendar>");
});

test("yearly dates: next occurrence, age, the agent adds them once, and the block shows them when near", () => {
  assert.equal(nextYearly("03-12", "2025-03-07"), "2025-03-12");
  assert.equal(nextYearly("01-02", "2025-03-07"), "2026-01-02");
  assert.equal(nextYearly("02-29", "2025-02-01"), "2025-02-28");
  assert.equal(normalizeFields({ kind: "yearly", title: "Mara's birthday", date: "1996-03-12" }).since, 1996);
  assert.throws(() => normalizeFields({ kind: "yearly", title: "Bad", date: "13-01" }));
  const messages = [msg("a1", "assistant")];
  let { document } = applyAgentChanges(emptyDocument(), "c1", messages, {
    clock: { date: "2025-03-07" },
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
  assert.deepEqual(yearlyInfo(birthday, "2025-03-07"), { date: "2025-03-12", inDays: 5, years: 29 });
  const block = promptBlock(resolved, { names: { "char:mara": "Mara" } });
  assert.match(block, /- Wednesday 12 March, in 5 days: Mara's birthday \(turns 29\)/);
  assert.doesNotMatch(block, /First date/);
  const { context } = agentContext(resolved, { people });
  assert.deepEqual(context.entries.find((entry) => entry.kind === "yearly"), {
    id: birthday.id, kind: "yearly", title: "Mara's birthday", who: ["p2"], time: undefined, date: "03-12", occasion: "birthday", since: 1996,
  });
});

test("the manifest declares both tracker slots and the agent prompt keeps its rules", async () => {
  const manifest = JSON.parse(await readFile(new URL("../packages/modern-calendar/manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.contributions.slots.includes("roleplay-tracker"));
  assert.ok(manifest.contributions.slots.includes("tracker-panel"));
  const [agent] = JSON.parse(await readFile(new URL("../packages/modern-calendar/agents.json", import.meta.url), "utf8"));
  assert.match(agent.defaultPromptTemplate, /Never add a plan someone only suggested/);
  assert.match(agent.defaultPromptTemplate, /"locked"/);
  assert.match(agent.defaultPromptTemplate, /Never output a locked field/);
  assert.match(agent.defaultPromptTemplate, /"kind":"yearly"/);
});
