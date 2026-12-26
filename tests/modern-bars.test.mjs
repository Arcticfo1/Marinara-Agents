// Sleep and food bars of Modern Persona Tracker and Modern Character Tracker.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  BARS, barsText, calendarClock, carryBars, elapsed, heard, normalizeNeeds, readReport, setBars, settleBars, startBars, tellBars, withoutRest, worldClock,
} from "../packages/modern-persona-tracker/bars.mjs";
import * as persona from "../packages/modern-persona-tracker/server.mjs";
import * as character from "../packages/modern-character-tracker/server.mjs";
import { normalizeSettings, promptBlock as characterBlock } from "../packages/modern-character-tracker/core.mjs";
import { promptBlock as personaBlock } from "../packages/modern-persona-tracker/core.mjs";
import { personaRows } from "../packages/modern-intimacy-tracker/core.mjs";

const source = (path) => readFile(new URL(`../packages/${path}`, import.meta.url), "utf8");
const at = (day, hours, minutes = 0) => ({ day, tod: hours * 60 + minutes, run: null });
const needs = normalizeNeeds({});
const stages = (bars) => [BARS.sleep.stages[bars.sleep.stage], BARS.food.stages[bars.food.stage]];
const set = (sleep, food, clock) => setBars(startBars(clock, needs), { sleep, food }, clock, needs);
const report = (bars, raw) => tellBars(bars, readReport(raw));

test("both trackers carry the same bar logic and the same bar controls", async () => {
  assert.equal(await source("modern-persona-tracker/bars.mjs"), await source("modern-character-tracker/bars.mjs"));
  const controls = async (path) => /\/\/ ── Sleep and food bars\..*?(?=\n  class )/su.exec(await source(path))[0];
  assert.equal(await controls("modern-persona-tracker/client.js"), await controls("modern-character-tracker/client.js"));
  for (const id of ["modern-persona-tracker", "modern-character-tracker"]) {
    const { files } = JSON.parse(await source(`${id}/manifest.json`));
    assert.ok(files.some((file) => file.path === "bars.mjs"), `${id} ships bars.mjs`);
  }
});

test("a waking day ends at Tired around bedtime, and a full night clears it", () => {
  const morning = set(100, 100, at(1, 7));
  assert.equal(stages(settleBars(morning, at(1, 9), needs))[0], "Rested");
  assert.equal(settleBars(tellBars(morning, { slept: "no" }), at(1, 23), needs).sleep.at, 40);
  const night = report(set(40, 60, at(1, 23)), { slept: true });
  assert.equal(settleBars(night, at(2, 7), needs).sleep.at, 100);
});

test("skipped meals: hungry in the morning, very hungry by lunch, starving by the evening", () => {
  let bars = report(set(60, 100, at(0, 19, 30)), {});
  const steps = [[at(0, 23), {}, "Fine"], [at(1, 7), { slept: true, ate: "nothing" }, "Hungry"], [at(1, 10), {}, "Hungry"], [at(1, 12, 30), {}, "Very hungry"], [at(1, 16), {}, "Very hungry"], [at(1, 19), {}, "Starving"]];
  let clock = at(0, 19, 30);
  for (const [now, told, food] of steps) {
    bars = report(carryBars(bars, clock, needs), told);
    clock = now;
    assert.equal(stages(settleBars(bars, now, needs))[1], food, JSON.stringify(now));
  }
  bars = report(carryBars(bars, clock, needs), { ate: "meal" });
  assert.equal(stages(settleBars(bars, at(1, 19, 30), needs))[1], "Fine");
});

test("someone who needs little sleep stays fine on short nights; someone who needs eight hours doesn't", () => {
  const week = (own) => {
    let bars = startBars(at(0, 6), own);
    let clock = at(0, 6);
    let worst = 0;
    const move = (now, told) => {
      bars = report(carryBars(bars, clock, own), told);
      clock = now;
      worst = Math.max(worst, settleBars(bars, now, own).sleep.stage);
    };
    for (let day = 0; day < 5; day += 1) {
      for (const hour of [9, 12, 15, 18, 21]) move(at(day, hour), { ate: "snack" });
      move(at(day + 1, 1), {});
      move(at(day + 1, 6), { slept: 5 });
    }
    return worst;
  };
  assert.equal(week(normalizeNeeds({ sleep: 5, bedtime: "01:00" })), 1);
  assert.equal(week(normalizeNeeds({ sleep: 8 })), 4);
});

test("a time skip is lived normally unless the chat or the person's settings say otherwise", () => {
  const evening = set(45, 45, at(1, 22));
  const next = settleBars(evening, at(2, 20), needs);
  assert.deepEqual(stages(next), ["Fine", "Fine"]);
  assert.deepEqual(stages(settleBars(evening, at(9, 9), needs)), ["Rested", "Fine"]);
  assert.deepEqual(stages(settleBars(report(evening, { slept: "no", ate: "nothing" }), at(2, 20), needs)), ["Exhausted", "Starving"]);
  assert.deepEqual(stages(settleBars(evening, at(2, 20), normalizeNeeds({ offScreen: false }))), ["Exhausted", "Starving"]);
  // Years later they start from an ordinary day, not from a sum over every night.
  assert.deepEqual(stages(settleBars(evening, at(900, 9), needs)), ["Rested", "Fine"]);
});

test("someone out of the scene sleeps and eats even when the clock moves in small steps", () => {
  let bars = startBars(at(0, 12), needs);
  for (let minutes = 12 * 60; minutes < 4 * 1440; minutes += 20) {
    bars = carryBars(bars, at(Math.floor(minutes / 1440), 0, minutes % 1440), needs, { away: true });
    assert.ok(bars.sleep.stage <= 1 && bars.food.stage <= 1, `${minutes}: ${stages(bars)}`);
  }
});

test("the clock may move before or after the tracker runs", () => {
  const night = report(set(40, 60, at(1, 23)), { slept: 4 });
  const early = settleBars(night, at(1, 23), needs);
  const late = settleBars(night, at(2, 3), needs);
  assert.equal(early.sleep.at, 70);
  assert.equal(late.sleep.at, 70, "the same four hours aren't slept twice");
  assert.deepEqual(settleBars(night, at(2, 3), needs), late, "reading again changes nothing");
});

test("a clock that goes back or is missing passes no time", () => {
  assert.equal(elapsed(at(3, 9), at(2, 9)), 0);
  assert.equal(elapsed(null, at(2, 9)), 0);
  const tod = (hours) => ({ day: null, tod: hours * 60, run: null });
  assert.equal(elapsed(tod(23), tod(7)), 480);
  assert.equal(elapsed(tod(14), tod(13)), 0, "a small correction isn't a whole day");
  assert.equal(elapsed({ day: null, tod: null, run: 100 }, { day: null, tod: 0, run: 700 }), 600);
  const bars = set(50, 50, null);
  assert.equal(settleBars(bars, null, needs).sleep.at, 50);
  assert.equal(settleBars(report(bars, { slept: true, ate: "meal" }), null, needs).sleep.at, 100);
});

test("one sleep or meal reported on several replies counts once; a real meal after a snack counts", () => {
  let bars = report(set(30, 40, at(1, 12)), { slept: "nap", ate: "snack" });
  const once = settleBars(bars, at(1, 12), needs);
  assert.deepEqual([once.sleep.at, once.food.at], [37.5, 58.5], "an hour's nap uses a little food");
  bars = report(carryBars(bars, at(1, 12), needs), { slept: "nap", ate: "snack" });
  assert.deepEqual([settleBars(bars, at(1, 12), needs).sleep.at, settleBars(bars, at(1, 12), needs).food.at], [37.5, 58.5]);
  bars = report(carryBars(bars, at(1, 12), needs), { ate: "meal" });
  assert.equal(settleBars(report(carryBars(report(once, { ate: "snack" }), at(1, 12), needs), { ate: "meal" }), at(1, 12), needs).food.at, 100);
});

test("the model's report is read loosely, and an older prompt's free text counts as nothing", () => {
  assert.deepEqual(readReport({ slept: "6 hours", ate: "breakfast" }), { slept: 6, ate: "meal" });
  assert.deepEqual(readReport({ slept: "up all night", ate: "skipped lunch" }), { slept: "no", ate: "nothing" });
  assert.deepEqual(readReport({ slept: "20 min nap", ate: "a bite" }), { slept: "nap", ate: "snack" });
  assert.deepEqual(readReport({ slept: false, ate: true }), { slept: "no", ate: "meal" });
  assert.equal(readReport("Up all night; third coffee"), null);
  assert.equal(readReport({ caffeine: "third coffee" }), null);
});

test("nothing is said while someone is fine; a change is said for three replies; the last stage stays", () => {
  const own = normalizeNeeds({ shows: "goes quiet, denies it." });
  assert.equal(heard(set(60, 60, at(1, 12)), own), "");
  const lines = (bars, times = 5) => {
    const said = [];
    for (let reply = 0; reply < times; reply += 1) {
      said.push(heard(settleBars(bars, at(1, 12), own), own));
      bars = carryBars(bars, at(1, 12), own);
    }
    return said;
  };
  assert.deepEqual(lines(set(30, 60, at(1, 12))), ["tired: goes quiet, denies it", "tired: goes quiet, denies it", "tired: goes quiet, denies it", "", ""]);
  assert.ok(lines(set(0, 60, at(1, 12)), 8).every((line) => line === "exhausted: goes quiet, denies it"));
  assert.equal(heard(set(10, 10, at(1, 12)), needs), "worn out and very hungry");
  assert.equal(heard(set(30, 10, at(1, 12)), normalizeNeeds({ hears: "bad" })), "very hungry");
  assert.equal(heard(set(0, 0, at(1, 12)), normalizeNeeds({ hears: "never" })), "");
});

test("a stage doesn't flicker at its edge, and a locked bar stays put", () => {
  const near = set(41, 60, at(1, 12));
  const drift = settleBars(near, at(1, 12, 30), needs);
  assert.ok(drift.sleep.at < 41 && drift.sleep.stage === 1);
  const locked = setBars(near, { locks: { sleep: true } }, at(1, 12), needs);
  assert.equal(settleBars(report(locked, { slept: true }), at(2, 9), needs).sleep.at, 41);
  const free = setBars(locked, { locks: { sleep: false } }, at(2, 9), needs);
  assert.equal(settleBars(free, at(2, 9), needs).sleep.at, 41, "unlocking doesn't catch up on the time it was locked");
});

test("Condition loses tiredness, hunger and caffeine but keeps injuries", () => {
  assert.equal(withoutRest("Tired, headache, dark circles"), "Headache");
  assert.equal(withoutRest("Exhausted; third coffee since morning"), "");
  assert.equal(withoutRest("Coffee burn on the left hand, wet hair"), "Coffee burn on the left hand, wet hair");
  assert.equal(withoutRest("Headache from lack of sleep, scraped knee"), "Headache from lack of sleep, scraped knee");
});

test("clocks: the calendar's version for the swipe on screen, or World State's", () => {
  const messages = [{ id: "a1", role: "assistant", activeSwipeIndex: 1 }];
  const clocks = { c: [
    { date: "2026-03-06", time: "11 pm", storyMinutes: 5 },
    { date: "2026-03-07", time: "8 am", storyMinutes: 545, source: { chatId: "c", messageId: "a1", swipe: 0 } },
  ] };
  assert.equal(calendarClock({ clocks }, "c", messages).tod, 23 * 60);
  assert.equal(calendarClock({ clocks }, "c", [{ ...messages[0], activeSwipeIndex: 0 }]).tod, 8 * 60);
  assert.equal(calendarClock(null, "c", messages), null);
  const states = [{ messageId: "a1", swipeIndex: 1, date: "", time: "evening" }, { messageId: "gone", swipeIndex: 0, time: "09:00" }];
  assert.equal(worldClock(states, messages).tod, 18 * 60);
});

test("the prompt blocks: no line while fine, one line without causes otherwise, and private in group chats", () => {
  const rows = [{ id: "condition", label: "Condition", value: "Headache" }, { id: "rest", label: "Sleep & food", value: "Worn out" }];
  assert.doesNotMatch(personaBlock(rows, { personaName: "Silvère" }), /worn out|Sleep & food/iu);
  assert.match(personaBlock(rows, { personaName: "Silvère", rest: "worn out: goes quiet, denies it" }), /\nSilvère is worn out: goes quiet, denies it\.\n/u);
  const people = ["mira", "theo"].map((id) => ({ key: `char:${id}`, kind: "card", characterId: id, name: id, rows: [{ ...rows[1], owner: "agent" }] }));
  const block = (targetIds) => characterBlock({
    people, present: new Set(["char:mira", "char:theo"]), rest: new Map([["char:mira", "tired"], ["char:theo", "hungry"]]), settings: normalizeSettings(), targetIds, cardCount: 2,
  });
  assert.match(block([]), /mira\n- Tired\ntheo\n- Hungry/u);
  assert.doesNotMatch(block(["mira"]), /Hungry/u);
});

// ── Both servers, against a small fake of Marinara's package runtime and a story clock ──

const KINDS = {
  persona: { module: persona, id: "modern-persona-tracker", read: "GET /chats/:chatId/rows", bars: (body) => body.bars, key: {} },
  character: { module: character, id: "modern-character-tracker", read: "GET /chats/:chatId/state", bars: (body) => body.people[0].bars, key: { key: "char:mira1" } },
};

async function runtime(kind) {
  const { module, id } = KINDS[kind];
  const documents = new Map();
  const messages = [{ id: "u1", role: "user", activeSwipeIndex: 0, content: "Hi." }, { id: "a1", role: "assistant", activeSwipeIndex: 0, content: "Hello." }];
  const chat = { id: "chat1", personaId: "ava", characterIds: ["mira1"], metadata: "{}" };
  const routes = {};
  let service;
  let prompt;
  const store = {
    getById: async (packageId, key) => structuredClone(documents.get(`${packageId}/${key}`) ?? null),
    create: async (input) => (documents.set(`${input.packageId}/${input.id}`, { ...structuredClone(input), revision: 1 }), true),
    async update(input) {
      const key = `${input.packageId}/${input.id}`;
      const current = documents.get(key);
      if (!current || current.revision !== input.expectedRevision) return null;
      documents.set(key, { ...current, ...structuredClone(input), revision: current.revision + 1 });
      return true;
    },
  };
  await module.activate({
    package: { id },
    api: {
      registerService: (name, value) => ((service = value), async () => {}),
      registerPromptContext: (fn) => ((prompt = fn), async () => {}),
      registerPrivilegedRoutes: async (register) => {
        const add = (method) => (path, handler) => (routes[`${method} ${path}`] = handler);
        await register({ get: add("GET"), put: add("PUT"), post: add("POST") });
        return async () => {};
      },
      runtime: {
        json: { parseJsonish: (text) => JSON.parse(text) },
        logger: { error: () => {}, warn: () => {} },
        persistence: { documents: store, getChat: async (chatId) => (chatId === chat.id ? chat : null), listMessages: async () => messages, withChatLock: async (chatId, fn) => fn() },
        resources: { listPersonas: async () => [{ id: "ava", data: { name: "Ava" } }], listCharacters: async (ids) => ids.map((entry) => ({ id: entry, data: JSON.stringify({ name: "Mira" }) })) },
      },
    },
  });
  const calendar = { clocks: { chat1: [] } };
  documents.set("modern-calendar/modern-calendar:chat:chat1", { data: calendar, revision: 1 });
  const call = async (route, body) => {
    let status = 200;
    let payload;
    const reply = { status: (code) => ((status = code), reply), send: (value) => ((payload = value), reply) };
    await routes[route]({ params: { chatId: "chat1" }, body, query: {} }, reply);
    return { status, payload };
  };
  const context = { chatId: "chat1", chatMode: "roleplay", characters: [{ id: "mira1", name: "Mira" }] };
  return {
    documents, messages, call,
    /** The calendar's agent writes the clock for a reply. */
    clock: (messageId, date, time, swipe = 0) => calendar.clocks.chat1.push({ date, time, source: { chatId: "chat1", messageId, swipe } }),
    async turn(changes) {
      const text = JSON.stringify(kind === "persona" ? changes : Object.keys(changes).length ? { people: { c1: changes } } : {});
      await service.finalizeResult({ agent: { type: id }, context, result: { success: true, data: { text } } });
    },
    prepare: () => service.prepareContext({ agent: { type: id }, context }),
    prompt: () => prompt({ chatId: "chat1", mode: "roleplay", chatMeta: { enableAgents: true, activeAgentIds: [id] } }),
    stored: () => documents.get(`${id}/${id}:chat:chat1`).data,
    bars: async () => KINDS[kind].bars((await call(KINDS[kind].read)).payload),
  };
}

for (const kind of Object.keys(KINDS)) {
  const own = KINDS[kind].key;

  test(`server, ${kind}: the bars follow the clock, the report and swipes`, async () => {
    const fake = await runtime(kind);
    fake.clock("a1", "2026-03-06", "8 pm");
    await fake.turn({ rest: { ate: "meal" }, condition: "Tired, wet hair" });
    let bars = await fake.bars();
    assert.deepEqual([bars.sleep.stage, bars.food.stage, bars.ate, bars.heard], ["Fine", "Full", "just now", ""]);
    assert.doesNotMatch((await fake.prompt()) ?? "", /tired|hungry|food/iu);
    assert.match(await fake.prompt(), /Condition: Wet hair/u);

    // The night: the tracker runs before the calendar has moved its clock.
    fake.messages.push({ id: "u2", role: "user", activeSwipeIndex: 0, content: "…" }, { id: "a2", role: "assistant", activeSwipeIndex: 0, content: "She was up all night." });
    const context = await fake.prepare();
    assert.deepEqual((kind === "persona" ? context.rows : context.here.c1.rows).rest, { counted: "a meal" });
    await fake.turn({ rest: { slept: "no", ate: "nothing" } });
    fake.clock("a2", "2026-03-07", "7 am");
    bars = await fake.bars();
    assert.deepEqual([bars.sleep.stage, bars.food.stage], ["Worn out", "Hungry"]);
    assert.match(await fake.prompt(), kind === "persona" ? /\nAva is worn out\.\n/u : /\n- Worn out and hungry\n/u);

    // Another swipe, where she slept.
    Object.assign(fake.messages.at(-1), { activeSwipeIndex: 1, content: "She slept well." });
    await fake.turn({ rest: { slept: true } });
    fake.clock("a2", "2026-03-07", "7 am", 1);
    bars = await fake.bars();
    assert.deepEqual([bars.sleep.stage, bars.slept], ["Rested", "just now"]);
    assert.equal(/worn out/iu.test((await fake.prompt()) ?? ""), false);
    fake.messages.at(-1).activeSwipeIndex = 0;
    assert.equal((await fake.bars()).sleep.stage, "Worn out");

    // Running the tracker again on the same reply doesn't pass the night twice.
    const before = await fake.bars();
    await fake.turn({ rest: { slept: "no" } });
    assert.deepEqual(await fake.bars(), before);
  });

  test(`server, ${kind}: replies the tracker missed still count, and the line stops after three`, async () => {
    const fake = await runtime(kind);
    fake.clock("a1", "2026-03-06", "8 pm");
    await fake.turn({});
    await fake.call("PUT /chats/:chatId/bars", { ...own, sleep: 10 });
    const said = [];
    for (let reply = 2; reply < 7; reply += 1) {
      said.push(/worn out/iu.test((await fake.prompt()) ?? ""));
      fake.messages.push({ id: `a${reply}`, role: "assistant", activeSwipeIndex: 0, content: "…" });
      if (reply !== 3) await fake.turn({});
    }
    assert.deepEqual(said, [true, true, true, false, false]);
  });

  test(`server, ${kind}: sliders, locks, settings and turning the row off`, async () => {
    const fake = await runtime(kind);
    fake.clock("a1", "2026-03-06", "8 pm");
    await fake.turn({ activity: "Reading" });
    let { status, payload } = await fake.call("PUT /chats/:chatId/bars", { ...own, food: 3, locks: { food: true } });
    assert.equal(status, 200);
    assert.deepEqual(KINDS[kind].bars(payload).food, { value: 3, stage: "Starving", locked: true });
    ({ payload } = await fake.call("PUT /chats/:chatId/needs", { ...own, needs: { sleep: 5, bedtime: "01:30", shows: "snaps at people", hears: "never" } }));
    assert.deepEqual(KINDS[kind].bars(payload).needs, { sleep: 5, bedtime: "01:30", meals: 5, offScreen: true, shows: "snaps at people", hears: "never" });
    assert.equal(KINDS[kind].bars(payload).heard, "");
    ({ payload } = await fake.call("PUT /chats/:chatId/needs", { ...own, needs: { shows: "snaps at people" } }));
    assert.equal(KINDS[kind].bars(payload).heard, "starving: snaps at people");

    // Saving another row, even from a panel that is behind, leaves the bars alone.
    const read = (await fake.call(KINDS[kind].read)).payload;
    const rows = (kind === "persona" ? read.rows : read.people[0].rows).map((row) => (row.id === "carrying" ? { ...row, value: "Keys" } : row));
    ({ status, payload } = await fake.call(kind === "persona" ? "PUT /chats/:chatId/rows" : "PUT /chats/:chatId/person", { ...own, rows }));
    assert.equal(status, 200);
    assert.equal(KINDS[kind].bars(payload).food.value, 3);

    // Off: no bars, nothing for the model, nothing for the agent. On again: they start afresh.
    if (kind === "persona") {
      ({ payload } = await fake.call("PUT /chats/:chatId/rows", { rows: rows.map((row) => (row.id === "rest" ? { ...row, off: true } : row)) }));
    } else ({ payload } = await fake.call("PUT /chats/:chatId/settings", { off: { card: ["rest"], npc: [] } }));
    assert.equal(KINDS[kind].bars(payload), null);
    assert.doesNotMatch(await fake.prompt(), /starving/iu);
    const context = await fake.prepare();
    assert.equal("rest" in (kind === "persona" ? context.rows : context.here.c1.rows), false);
    assert.equal((await fake.call("PUT /chats/:chatId/bars", { ...own, food: 50 })).status, 400);
    if (kind === "persona") {
      ({ payload } = await fake.call("PUT /chats/:chatId/rows", { rows: payload.rows.map((row) => ({ ...row, off: false })) }));
      assert.equal(payload.bars.food.stage, "Fine");
    }
  });
}

test("text saved by an older version is dropped, and tiredness leaves Condition once", async () => {
  const fake = await runtime("persona");
  fake.documents.set("modern-persona-tracker/modern-persona-tracker:chat:chat1", {
    kind: "modern-persona-tracker-state", revision: 1,
    data: { schemaVersion: 2, states: { "a1:0": { rows: [{ id: "condition", value: "Tired, headache, dark circles" }, { id: "rest", value: "Up all night; third coffee", locked: true }] } } },
  });
  const block = await fake.prompt();
  assert.match(block, /Condition: Headache/u);
  assert.doesNotMatch(block, /tired|coffee|night|circles/iu);
  const { rows } = (await fake.call("GET /chats/:chatId/rows")).payload;
  assert.equal(rows.find((row) => row.id === "rest").value, "");
});

test("other packages still read the row as short text", async () => {
  const fake = await runtime("persona");
  await fake.turn({});
  await fake.call("PUT /chats/:chatId/bars", { sleep: 10, food: 30 });
  assert.equal(personaRows(fake.stored(), fake.messages).rest, "Worn out; hungry");
  assert.equal(barsText(set(60, 60, at(1, 12))), "");
});

test("minor NPCs have no bars", () => {
  assert.ok(normalizeSettings({ off: { npc: [] } }).off.npc.includes("rest"));
});
