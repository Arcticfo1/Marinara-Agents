// Run with: node --test tests/modern-intimacy-tracker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  advanceState,
  agentContext,
  anchorEdits,
  applyAgentResult,
  applyChatAction,
  applySharedChanges,
  arousalStage,
  calendarClock,
  changePoints,
  characterTrackerPeople,
  chatIntimate,
  clockBefore,
  clockFrom,
  clockFromText,
  collapseIntimate,
  currentAnchor,
  DEFAULT_PROFILE,
  elapsedMinutes,
  emptyChatState,
  emptyPerson,
  hasSource,
  isSeparate,
  minutesAgo,
  minutesSince,
  normalizeOverlay,
  normalizeProfile,
  passTime,
  peopleRefs,
  personaRows,
  promptBlock,
  reconcileDropped,
  reconcileOverlay,
  releaseFatigue,
  replayEdits,
  resolveChatState,
  resolveShared,
  resolveTurnBase,
  responsivenessAt,
  roundFactor,
  writeChatState,
} from "../packages/modern-intimacy-tracker/core.mjs";
import { activate } from "../packages/modern-intimacy-tracker/server.mjs";

const msg = (id, role, activeSwipeIndex = 0) => ({ id, role, activeSwipeIndex });
const AVA = "persona:ava";
const KEN = "char:ken";
const roster = [
  { key: AVA, name: "Ava", role: "persona", present: true },
  { key: KEN, name: "Ken", role: "character", present: true },
];
const { resolve } = peopleRefs(roster);

function stateWith(people, extra = {}) {
  const state = { ...emptyChatState(), ...extra };
  for (const [key, values] of Object.entries(people))
    state.people[key] = { ...emptyPerson(key === AVA ? "Ava" : "Ken"), ...values };
  return state;
}

test("stages use hysteresis, so a bar hovering at a boundary keeps its stage", () => {
  const profile = { ...DEFAULT_PROFILE };
  // Heated starts at 65. Coming from Aroused, 66 isn't enough; 69 is.
  assert.equal(arousalStage(66, profile, 2), 2);
  assert.equal(arousalStage(69, profile, 2), 3);
  // Back down: 63 stays Heated, 60 drops to Aroused.
  assert.equal(arousalStage(63, profile, 3), 3);
  assert.equal(arousalStage(60, profile, 3), 2);
  // A wobble between 63 and 67 never flips it.
  let stage = 3;
  for (const value of [64, 67, 63, 66, 63, 67]) stage = arousalStage(value, profile, stage);
  assert.equal(stage, 3);
});

test("On the edge starts right at the release threshold and Can't hold back at the top of the bar", () => {
  const profile = { ...DEFAULT_PROFILE };
  assert.equal(arousalStage(100, profile, 3), 4);
  assert.equal(arousalStage(97, profile, 4), 4);
  assert.equal(arousalStage(95, profile, 4), 3);
  assert.equal(arousalStage(150, profile, 4), 5);
  assert.equal(arousalStage(148, profile, 5), 5);
});

test("the agent's words become points; responsiveness scales gains only", () => {
  const quick = { ...DEFAULT_PROFILE, responsiveness: 2 };
  const person = emptyPerson("Ken");
  assert.equal(changePoints("moderate", quick, person), 6);
  assert.equal(changePoints("drop", quick, person), -8);
  assert.equal(changePoints(40, quick, person), 0);
  assert.equal(changePoints("enormous", quick, person), 0);
  assert.equal(changePoints("strong", quick, { ...person, refractoryLeft: 5 }), 2.5);
});

test("with intimate mode off, the bar stops at the everyday ceiling, but a release the story shows is still recorded", () => {
  const start = stateWith({ [KEN]: { bar: 75, stage: 3 } });
  const capped = applyAgentResult(start, { people: { p2: { arousal: "surge" } } }, { resolve });
  assert.equal(capped.state.people[KEN].bar, 70);
  const { state, summary } = applyAgentResult(
    start,
    { people: { p2: { arousal: "surge", release: "normal" } } },
    { resolve },
  );
  assert.equal(summary.releases, 1);
  assert.equal(state.people[KEN].bar, 30);
  assert.match(state.notes[0], /Ken's release came while intimate mode was off/);
});

test("a release the story shows is always recorded: it drops the bar, starts refractory and adds fatigue", () => {
  const profiles = { [KEN]: { ...DEFAULT_PROFILE, releaseDrop: 50, refractoryMinutes: 30 } };
  const start = stateWith(
    { [AVA]: { bar: 60, stage: 2 }, [KEN]: { bar: 90, stage: 3 } },
    { mode: true, participants: [AVA, KEN] },
  );
  const done = applyAgentResult(
    start,
    { people: { p2: { arousal: "surge", release: "intense" } }, exertion: "high" },
    { resolve, profiles },
  );
  const ken = done.state.people[KEN];
  assert.equal(done.summary.releases, 1);
  assert.deepEqual(done.summary.early, []);
  assert.equal(ken.bar, 50);
  assert.equal(ken.refractoryLeft, 30);
  assert.equal(ken.fatigue, 37.5);
  assert.deepEqual(ken.lastChange, { word: "release", points: -40 });
  assert.deepEqual(
    done.shared.intimate.set.map((entry) => entry.key).sort(),
    [`pair:${KEN}|${AVA}`, `person:${KEN}`].sort(),
  );
  const again = applyAgentResult(done.state, { people: { p2: { release: "light" } } }, { resolve, profiles });
  assert.equal(again.summary.releases, 1);
  assert.equal(again.state.people[KEN].refractoryLeft, 30);
  assert.match(again.state.notes.at(-1), /Ken's release came during afterglow/);
});

test("a release that comes before the edge is recorded from the release point and noted as early", () => {
  const profiles = { [KEN]: { ...DEFAULT_PROFILE, releaseDrop: 50 } };
  const start = stateWith({ [KEN]: { bar: 80, stage: 3 } }, { mode: true, participants: [KEN] });
  const { state, summary } = applyAgentResult(start, { people: { p2: { release: "normal" } } }, { resolve, profiles });
  assert.equal(summary.releases, 1);
  assert.deepEqual(summary.early, ["Ken: early, at 80"]);
  assert.equal(state.people[KEN].bar, 50);
  assert.equal(state.people[KEN].releasedThisScene, true);
  assert.match(state.notes.at(-1), /Ken's release came early, at 80\./);
});

test("when the story shows someone on the verge, the bar catches up to the edge, only in a scene", () => {
  const start = stateWith({ [KEN]: { bar: 66, stage: 3 } }, { mode: true, participants: [KEN] });
  const { state } = applyAgentResult(start, { people: { p2: { close: true } } }, { resolve });
  assert.equal(state.people[KEN].bar, 100);
  assert.equal(state.people[KEN].stage, 4);
  assert.deepEqual(state.people[KEN].lastChange, { word: "close", points: 34 });
  const outside = applyAgentResult({ ...start, mode: false }, { people: { p2: { close: true } } }, { resolve });
  assert.ok(outside.state.people[KEN].bar < 100);
  const after = stateWith({ [KEN]: { bar: 30, stage: 1, refractoryLeft: 10 } }, { mode: true, participants: [KEN] });
  assert.equal(applyAgentResult(after, { people: { p2: { close: true } } }, { resolve }).state.people[KEN].bar, 30);
});

test("ending the scene marks anyone left on the edge as unfinished, cuts the bar and records last intimate", () => {
  const start = stateWith(
    {
      [AVA]: { bar: 110, stage: 4 },
      [KEN]: { bar: 40, stage: 2, releasedThisScene: true, overlay: [{ item: "shirt", state: "off", where: "" }] },
    },
    {
      mode: true,
      participants: [AVA, KEN],
      position: { label: "on the sofa", placement: {}, contacts: [] },
    },
  );
  const { state, shared, summary } = applyAgentResult(start, { mode: "off" }, { resolve });
  assert.equal(summary.mode, "off");
  assert.equal(state.mode, false);
  assert.equal(state.position, null);
  assert.equal(state.people[AVA].unfinished, true);
  assert.equal(state.people[AVA].bar, 70);
  assert.equal(state.people[KEN].unfinished, false);
  assert.equal(shared.intimate.set.length, 3);
  assert.equal(shared.intimate.set[0].note, undefined);
  assert.match(state.notes.join(" "), /still off or open/);
});

test("the mode switch follows the chat's setting: ask, auto or manual", () => {
  const start = stateWith({ [AVA]: {}, [KEN]: {} });
  assert.equal(applyAgentResult(start, { mode: "on" }, { resolve, agentMode: "ask" }).state.modeRequest, "on");
  assert.equal(applyAgentResult(start, { mode: "on" }, { resolve, agentMode: "ask" }).state.mode, false);
  assert.equal(applyAgentResult(start, { mode: "on" }, { resolve, agentMode: "auto" }).state.mode, true);
  const manual = applyAgentResult(start, { mode: "on" }, { resolve, agentMode: "manual" }).state;
  assert.equal(manual.mode, false);
  assert.equal(manual.modeRequest, null);
  const declined = applyChatAction(applyAgentResult(start, { mode: "on" }, { resolve }).state, {
    type: "answerAsk",
    yes: false,
  }).state;
  assert.equal(declined.askDeclined, true);
  assert.equal(applyAgentResult(declined, { mode: "on" }, { resolve }).state.modeRequest, null);
  const accepted = applyChatAction(applyAgentResult(start, { mode: "on" }, { resolve }).state, {
    type: "answerAsk",
    yes: true,
  }).state;
  assert.equal(accepted.mode, true);
});

test("outside a scene the bar drifts to baseline, at half speed while unfinished", () => {
  const profiles = { [KEN]: { ...DEFAULT_PROFILE } };
  const start = stateWith({ [KEN]: { bar: 70, stage: 3 } }, { clock: { abs: 1000, tod: 600, label: "" } });
  const later = { abs: 1120, tod: 720, label: "" };
  assert.equal(advanceState(start, { clock: later, profiles }).state.people[KEN].bar, 50);
  const unfinished = stateWith(
    { [KEN]: { bar: 70, stage: 3, unfinished: true } },
    { clock: { abs: 1000, tod: 600, label: "" } },
  );
  assert.equal(advanceState(unfinished, { clock: later, profiles }).state.people[KEN].bar, 60);
});

test("each reply keeps its own scene; a swipe goes back to the reply before it", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant")];
  let doc = writeChatState({}, currentAnchor(messages), stateWith({ [KEN]: { bar: 20 } }), messages);
  messages = [...messages, msg("u2", "user"), msg("a2", "assistant", 0)];
  doc = writeChatState(
    doc,
    currentAnchor(messages),
    stateWith({ [KEN]: { bar: 90 } }, { mode: true, position: { label: "on the bed", placement: {}, contacts: [] } }),
    messages,
  );
  assert.equal(resolveChatState(doc, messages).state.position.label, "on the bed");
  messages = [...messages.slice(0, -1), msg("a2", "assistant", 1)];
  const swiped = resolveChatState(doc, messages);
  assert.equal(swiped.anchor, "a1:0");
  assert.equal(swiped.state.people[KEN].bar, 20);
  assert.equal(swiped.state.position, null);
});

test("shared supplies follow swipes too, and the author's own edits always count", () => {
  const messages = [msg("u1", "user"), msg("a1", "assistant", 0)];
  let data = applySharedChanges(
    {},
    "c1",
    messages,
    { supplies: { add: [{ item: "Condoms", quantity: "3", holder: "nightstand" }] } },
    { source: null, makeId: () => "s-aaaa1111" },
  );
  data = applySharedChanges(
    data,
    "c1",
    messages,
    { supplies: { update: [{ id: "s-aaaa1111", quantity: "2" }] } },
    { source: { chatId: "c1", messageId: "a1", swipe: 0 } },
  );
  assert.equal(resolveShared(data, null, "c1", messages).supplies[0].quantity, "2");
  const swiped = [msg("u1", "user"), msg("a1", "assistant", 1)];
  assert.equal(resolveShared(data, null, "c1", swiped).supplies[0].quantity, "3");
  // Another chat sees the newest change, whatever the first chat's swipe.
  assert.equal(resolveShared(data, null, "c2", []).supplies[0].quantity, "2");
});

test("the prompt never shows numbers; mode off sends only arousal and last intimate", () => {
  const off = stateWith({ [AVA]: { bar: 45, stage: 2 }, [KEN]: { bar: 10, stage: 0 } });
  const intimate = [
    {
      key: `pair:${KEN}|${AVA}`,
      people: [AVA, KEN],
      clock: { abs: 1000, tod: null, label: "Fri 7 Mar 2025" },
      scope: "group:g",
      note: "",
    },
  ];
  const block = promptBlock(
    { ...off, clock: { abs: 1000 + 3 * 1440, tod: null, label: "" } },
    { intimate, scope: "group:g" },
  );
  assert.match(block, /Ava: Aroused/);
  assert.doesNotMatch(block, /- Ken:/);
  assert.match(block, /Last intimate: Ava and Ken: Fri 7 Mar 2025 \(3 days ago\)/);
  assert.doesNotMatch(block, /\b45\b|Position|Supplies/);

  const on = stateWith(
    {
      [AVA]: { bar: 104, stage: 4, overlay: [{ item: "blouse", state: "open", where: "" }] },
      [KEN]: { bar: 70, stage: 3, refractoryLeft: 4 },
    },
    {
      mode: true,
      participants: [AVA, KEN],
      position: {
        label: "on the sofa",
        placement: { [AVA]: "on his lap" },
        contacts: [{ a: KEN, partA: "hand", b: AVA, partB: "hip" }],
      },
    },
  );
  const full = promptBlock(on, {
    supplies: [
      { item: "Condoms", quantity: "2", holder: "wallet" },
      { item: "Lube", quantity: "out", holder: "" },
    ],
    wrapFormat: "markdown",
  });
  assert.match(full, /^## Intimacy/);
  assert.match(full, /Position: on the sofa/);
  assert.match(full, /Ken's hand with Ava's hip/);
  assert.match(full, /Ava: blouse open/);
  assert.match(full, /Ava: On the edge/);
  assert.match(full, /Ken: Heated \(afterglow\)/);
  assert.match(full, /Supplies: Condoms \(2\), wallet\./);
  assert.doesNotMatch(full, /Lube|\b104\b|\b70\b/);
});

test("the agent's context has stages and words, never the bar", () => {
  const state = stateWith({ [AVA]: { bar: 104, stage: 4 }, [KEN]: { bar: 70, stage: 3 } }, { mode: true });
  const context = agentContext(state, { roster });
  const json = JSON.stringify(context);
  assert.match(json, /"arousal":"On the edge"/);
  assert.equal(context.people[0].canRelease, true);
  assert.equal(context.people[1].canRelease, false);
  assert.doesNotMatch(json, /104|"bar"/);
});

test("clothing changes drop out when the outfit no longer mentions the piece", () => {
  const overlay = [
    { item: "silk blouse", state: "open", where: "" },
    { item: "heels", state: "off", where: "floor" },
  ];
  assert.deepEqual(
    reconcileOverlay(overlay, "Silk blouse; pencil skirt").map((entry) => entry.item),
    ["silk blouse"],
  );
  assert.equal(reconcileOverlay(overlay, "").length, 2);
});

test("profiles must keep their thresholds in order", () => {
  assert.throws(() => normalizeProfile({ releaseThreshold: 60, everydayCeiling: 80 }, { strict: true }), /order/);
  assert.equal(normalizeProfile({ releaseThreshold: 60, everydayCeiling: 80 }).releaseThreshold, 100);
  assert.equal(normalizeProfile({ refractoryMinutes: 0.1 }, { strict: true }).refractoryMinutes, 0.1);
});

test("story time comes from the calendar's clock for the reply on screen", () => {
  const calendar = {
    clocks: {
      c1: [
        { date: "2025-03-07", time: "18:40", source: null },
        { date: "2025-03-07", time: "21:00", source: { chatId: "c1", messageId: "a2", swipe: 0 } },
      ],
    },
  };
  const live = calendarClock(calendar, "c1", [msg("a2", "assistant", 0)]);
  assert.equal(live.time, "21:00");
  const swiped = calendarClock(calendar, "c1", [msg("a2", "assistant", 1)]);
  assert.equal(swiped.time, "18:40");
  assert.equal(elapsedMinutes(clockFrom(swiped), clockFrom(live)), 140);
  assert.equal(elapsedMinutes(clockFrom(live), clockFrom(live)), 2);
  assert.equal(elapsedMinutes(null, null), 5);
});

test("persona tracker rows are read for the reply on screen", () => {
  const data = {
    states: {
      "a1:0": {
        rows: [
          { id: "outfit", value: "Grey hoodie; jeans" },
          { id: "condition", value: "Not established" },
        ],
      },
    },
  };
  assert.deepEqual(personaRows(data, [msg("a1", "assistant")]), { outfit: "Grey hoodie; jeans" });
});

// ── The server, against a small fake of Marinara's package runtime ──

function fakeRuntime() {
  const documents = new Map();
  const messages = [msg("u1", "user"), msg("a1", "assistant", 0)];
  const chat = { id: "c1", groupId: "g1", personaId: "ava", characterIds: ["ken"], metadata: "{}" };
  let promptContributor = null;
  let service = null;
  const routes = {};
  const store = {
    async getById(packageId, id) {
      const document = documents.get(`${packageId}/${id}`);
      return document ? structuredClone(document) : null;
    },
    async create(input) {
      const key = `${input.packageId}/${input.id}`;
      if (documents.has(key)) throw new Error("exists");
      documents.set(key, { ...structuredClone(input), revision: 1 });
      return documents.get(key);
    },
    async update(input) {
      const key = `${input.packageId}/${input.id}`;
      const current = documents.get(key);
      if (!current || current.revision !== input.expectedRevision) return null;
      documents.set(key, { ...current, ...structuredClone(input), revision: current.revision + 1 });
      return documents.get(key);
    },
  };
  documents.set("modern-persona-tracker/modern-persona-tracker:chat:c1", {
    kind: "modern-persona-tracker-state",
    revision: 1,
    data: {
      states: {
        "a1:0": {
          rows: [
            { id: "outfit", value: "Green wrap dress; heels" },
            { id: "rest", value: "Up all night" },
          ],
        },
      },
    },
  });
  documents.set("modern-calendar/modern-calendar:group:g1", {
    kind: "modern-calendar",
    revision: 1,
    data: { clocks: { c1: [{ date: "2025-03-07", time: "21:00", source: null }] } },
  });
  const context = {
    package: { id: "modern-intimacy-tracker" },
    api: {
      registerService: (name, value) => {
        service = value;
        return async () => {};
      },
      registerPromptContext: (fn) => {
        promptContributor = fn;
        return async () => {};
      },
      registerPrivilegedRoutes: async (register) => {
        await register({
          get: (path, handler) => (routes[`GET ${path}`] = handler),
          post: (path, handler) => (routes[`POST ${path}`] = handler),
        });
        return async () => {};
      },
      runtime: {
        json: { parseJsonish: (text) => JSON.parse(text) },
        logger: { error: () => {} },
        persistence: {
          documents: store,
          getChat: async (id) => (id === chat.id ? chat : null),
          listMessages: async () => messages,
          withChatLock: async (id, fn) => fn(),
          getGameState: async () => null,
        },
        resources: {
          listPersonas: async () => [{ id: "ava", data: { name: "Ava" } }],
          listCharacters: async () => [{ id: "ken", data: JSON.stringify({ name: "Ken" }) }],
        },
      },
    },
  };
  const call = async (method, path, params, body) => {
    let status = 200;
    let payload = null;
    const reply = {
      status(code) {
        status = code;
        return reply;
      },
      send(value) {
        payload = value;
        return reply;
      },
    };
    await routes[`${method} ${path}`]({ params, body }, reply);
    return { status, payload };
  };
  return {
    context,
    chat,
    messages,
    documents,
    call,
    get service() {
      return service;
    },
    get prompt() {
      return promptContributor;
    },
  };
}

test("server: a full turn reads the other trackers, saves the scene and feeds the prompt", async () => {
  const fake = fakeRuntime();
  await activate(fake.context);
  const agentContextInput = {
    chatId: "c1",
    chatMode: "roleplay",
    persona: { name: "Ava" },
    characters: [{ id: "ken", name: "Ken" }],
    gameState: { presentCharacters: [{ characterId: "ken", name: "Ken", outfit: "White shirt; grey trousers" }] },
  };
  const agent = { type: "modern-intimacy-tracker" };

  const prepared = await fake.service.prepareContext({ agent, context: agentContextInput });
  assert.equal(prepared.intimateMode, "off");
  assert.equal(prepared.personaCondition, "Up all night");
  assert.deepEqual(
    prepared.people.map((person) => person.name),
    ["Ava", "Ken"],
  );

  // Auto mode, so the agent can open the scene itself.
  await fake.call("POST", "/chats/:chatId/actions", { chatId: "c1" }, { type: "settings", agentMode: "auto" });
  const reply = JSON.stringify({
    mode: "on",
    people: {
      p1: { arousal: "strong", clothing: [{ item: "wrap dress", state: "open" }] },
      p2: { arousal: "moderate", clothing: [{ item: "shirt", state: "off", where: "floor" }] },
    },
    position: {
      label: "on the bed",
      placement: { p1: "on her back", p2: "over her" },
      contacts: [{ a: "p2", partA: "mouth", b: "p1", partB: "neck" }],
    },
    supplies: { add: [{ item: "Condoms", quantity: "3", holder: "nightstand" }] },
  });
  const finalized = await fake.service.finalizeResult({
    agent,
    context: agentContextInput,
    result: { success: true, type: "context_injection", data: { text: reply } },
  });
  assert.equal(finalized.data.text, "");
  assert.equal(finalized.data.diagnostics.mode, "on");

  const panel = (await fake.call("GET", "/chats/:chatId/state", { chatId: "c1" })).payload;
  assert.equal(panel.mode, true);
  assert.equal(panel.position.label, "on the bed");
  assert.equal(panel.clock.label, "Fri 7/3, 21:00");
  const ken = panel.people.find((person) => person.key === "char:ken");
  assert.equal(ken.outfit.text, "White shirt; grey trousers");
  assert.equal(ken.overlay[0].item, "shirt");
  assert.equal(panel.people.find((person) => person.key === "persona:ava").outfit.source, "Persona Tracker");
  assert.equal(panel.supplies[0].item, "Condoms");

  const block = await fake.prompt({
    chatId: "c1",
    mode: "roleplay",
    chatMeta: { enableAgents: true, activeAgentIds: ["modern-intimacy-tracker"] },
    wrapFormat: "xml",
  });
  assert.match(block, /^<intimacy_state>/);
  assert.match(block, /Position: on the bed/);
  assert.match(block, /Supplies: Condoms \(3\), nightstand/);
  assert.doesNotMatch(block, /\b\d{2,3}\b(?! ?\))/u);

  // The author's edits: a bar value, a profile, and switching the mode off writes last intimate.
  const edited = await fake.call(
    "POST",
    "/chats/:chatId/actions",
    { chatId: "c1" },
    { type: "setPerson", key: "char:ken", bar: 120 },
  );
  assert.equal(edited.payload.people.find((person) => person.key === "char:ken").stage, "On the edge");
  const badProfile = await fake.call(
    "POST",
    "/chats/:chatId/actions",
    { chatId: "c1" },
    { type: "profile", key: "char:ken", profile: { everydayCeiling: 120 } },
  );
  assert.equal(badProfile.status, 400);
  await fake.call(
    "POST",
    "/chats/:chatId/actions",
    { chatId: "c1" },
    { type: "profile", key: "char:ken", profile: { responsiveness: 1.5, refractoryMinutes: 0.25 } },
  );
  const off = (await fake.call("POST", "/chats/:chatId/actions", { chatId: "c1" }, { type: "setMode", on: false }))
    .payload;
  assert.equal(off.mode, false);
  assert.equal(off.people.find((person) => person.key === "char:ken").unfinished, true);
  assert.ok(off.intimate.some((entry) => entry.key === "pair:char:ken|persona:ava"));
  assert.equal(off.people.find((person) => person.key === "char:ken").profile.responsiveness, 1.5);

  // A story keeps its own lists by default. Sharing with other stories shows the shared list, empty here; switching back
  // brings this story's own lists back. Profiles stay shared either way.
  assert.equal(off.settings.separate, true);
  const shared = (await fake.call("POST", "/chats/:chatId/actions", { chatId: "c1" }, { type: "separate", on: false }))
    .payload;
  assert.equal(shared.settings.separate, false);
  assert.equal(shared.supplies.length, 0);
  assert.equal(shared.people.find((person) => person.key === "char:ken").profile.responsiveness, 1.5);
  const own = (await fake.call("POST", "/chats/:chatId/actions", { chatId: "c1" }, { type: "separate", on: true }))
    .payload;
  assert.equal(own.settings.separate, true);
  assert.equal(own.supplies.length, 1);
});

test("last-intimate entries keep the names, so another chat can show who it was", () => {
  const start = stateWith(
    { [AVA]: { bar: 60, stage: 2 }, [KEN]: { bar: 105, stage: 4 } },
    { mode: true, participants: [AVA, KEN] },
  );
  const { shared } = applyAgentResult(start, { people: { p2: { release: "normal" } } }, { resolve });
  const data = applySharedChanges({}, "c1", [], shared, { source: null, scope: "group:g" });
  const seen = resolveShared(data, null, "c2", []).intimate.find((entry) => entry.people.length === 2);
  assert.deepEqual(seen.names, { [KEN]: "Ken", [AVA]: "Ava" });
});

test("every Modern agent runs in its own request, so a shared one can't outgrow a local model's context", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const id of ["modern-calendar", "modern-persona-tracker", "modern-intimacy-tracker"]) {
    const raw = JSON.parse(await readFile(new URL(`../packages/${id}/agents.json`, import.meta.url), "utf8"));
    for (const agent of Array.isArray(raw) ? raw : (raw.agents ?? [raw])) {
      assert.equal(agent.defaultSettings.batchWithOtherAgents, false, id);
    }
  }
});

test("a rerun of a reply replaces its arousal change instead of adding it again", () => {
  const messages = [msg("u1", "user"), msg("a1", "assistant")];
  let doc = writeChatState(undefined, "base", stateWith({ [KEN]: { bar: 15, stage: 0 } }), messages);
  const run = () => {
    const { state } = resolveTurnBase(doc, messages);
    const applied = applyAgentResult(
      advanceState(state, { roster }).state,
      { people: { p2: { arousal: "strong" } } },
      { resolve },
    );
    doc = writeChatState(doc, currentAnchor(messages), applied.state, messages);
    return resolveChatState(doc, messages).state.people[KEN].bar;
  };
  const first = run();
  assert.ok(first > 15 && first <= 20);
  assert.equal(run(), first);
  assert.equal(run(), first);
});

test("a rerun replaces the supplies that reply used, and takes them back if it uses none", () => {
  const messages = [msg("u1", "user"), msg("a1", "assistant")];
  const source = { chatId: "c", messageId: "a1", swipe: 0 };
  let data = applySharedChanges(undefined, "c", messages, { supplies: { add: [{ item: "Condoms", quantity: "3" }] } });
  const id = resolveShared(data, null, "c", messages).supplies[0].id;
  const quantity = () => resolveShared(data, null, "c", messages).supplies[0].quantity;
  const useOne = () => {
    const seen = resolveShared(data, null, "c", messages, { exclude: source }).supplies[0];
    data = applySharedChanges(
      data,
      "c",
      messages,
      { supplies: { update: [{ id, quantity: String(Number(seen.quantity) - 1) }] } },
      { source },
    );
  };
  useOne();
  assert.equal(quantity(), "2");
  useOne();
  assert.equal(quantity(), "2");
  assert.ok(hasSource(data, source));
  data = applySharedChanges(data, "c", messages, {}, { source });
  assert.equal(quantity(), "3");
  assert.ok(!hasSource(data, source));
});

test("outside intimate mode a gain is at most strong", () => {
  const person = emptyPerson("Ken");
  assert.equal(changePoints("surge", DEFAULT_PROFILE, person, { modeOn: false }), 5);
  assert.equal(changePoints("surge", DEFAULT_PROFILE, person, { modeOn: true }), 10);
  assert.equal(changePoints("drop a lot", DEFAULT_PROFILE, person, { modeOn: false }), -20);
});

test("each reply records whether arousal is rising, steady or cooling", () => {
  const start = stateWith({ [KEN]: { bar: 20, stage: 1 } });
  const up = applyAgentResult(
    advanceState(start, { roster }).state,
    { people: { p2: { arousal: "moderate" } } },
    { resolve },
  ).state;
  assert.equal(up.people[KEN].trend, "rising");
  const flat = applyAgentResult(advanceState({ ...up, mode: true }, { roster }).state, {}, { resolve }).state;
  assert.equal(flat.people[KEN].trend, "steady");
  const down = applyAgentResult(
    advanceState(flat, { roster }).state,
    { people: { p2: { arousal: "drop" } } },
    { resolve },
  ).state;
  assert.equal(down.people[KEN].trend, "cooling");
});

test("the prompt explains each stage and how the person shows it, still without numbers", () => {
  const state = stateWith({
    [AVA]: { bar: 70, stage: 3, trend: "rising" },
    [KEN]: { bar: 30, stage: 1, trend: "cooling" },
  });
  const block = promptBlock(state, {
    profiles: {
      [AVA]: { ...DEFAULT_PROFILE, expression: "hints", expressionNote: "gets talkative." },
      [KEN]: { ...DEFAULT_PROFILE, expression: "hidden" },
    },
  });
  assert.match(block, /how much each person wants intimacy right now/);
  assert.match(
    block,
    /Ava: Heated, rising\. Wants it badly; hard to think of much else\. Shows it: drops subtle hints and waits for the other to act; gets talkative\./,
  );
  assert.match(block, /Ken: Interested, cooling\. A pleasant pull of attraction\. Shows it: carries on as normal/);
  assert.doesNotMatch(block, /\d/);
});

test("how someone shows it must come from the list", () => {
  assert.throws(() => normalizeProfile({ expression: "loud" }, { strict: true }), /how they show it/);
  assert.equal(normalizeProfile({ expression: "loud" }).expression, "");
  assert.equal(normalizeProfile({ expression: "bold", expressionNote: "  grins  " }).expressionNote, "grins");
});

test("high on the bar, everyday touch barely moves it; past the release threshold only sexual contact does", () => {
  const at = (bar) => ({ ...emptyPerson("Ken"), bar });
  assert.equal(changePoints("moderate", DEFAULT_PROFILE, at(40)), 3);
  assert.equal(changePoints("slight", DEFAULT_PROFILE, at(80)), 0);
  assert.equal(changePoints("moderate", DEFAULT_PROFILE, at(80)), 0.8);
  assert.equal(changePoints("strong", DEFAULT_PROFILE, at(80)), 2.5);
  assert.equal(changePoints("surge", DEFAULT_PROFILE, at(80)), 10);
  assert.equal(changePoints("moderate", DEFAULT_PROFILE, at(110)), 0);
  assert.equal(changePoints("strong", DEFAULT_PROFILE, at(110)), 1.3);
  assert.equal(changePoints("surge", DEFAULT_PROFILE, at(110)), 10);
  assert.equal(changePoints("drop", DEFAULT_PROFILE, at(110)), -8);
  // Outside a scene a surge counts as strong, taper included.
  assert.equal(changePoints("surge", DEFAULT_PROFILE, at(66), { modeOn: false }), 2.5);
});

test("warm-up speed applies low on the bar, build-up speed from Heated, blended between", () => {
  const profile = { ...DEFAULT_PROFILE, responsiveness: 0.5, responsivenessHigh: 2 };
  assert.equal(responsivenessAt(profile, 10), 0.5);
  assert.equal(responsivenessAt(profile, 20), 0.5);
  assert.equal(responsivenessAt(profile, 42.5), 1.25);
  assert.equal(responsivenessAt(profile, 65), 2);
  assert.equal(changePoints("moderate", profile, { ...emptyPerson("Ken"), bar: 10 }), 1.5);
  assert.equal(changePoints("strong", profile, { ...emptyPerson("Ken"), bar: 70 }), 5);
  // A profile saved with one speed keeps it for both.
  assert.equal(normalizeProfile({ responsiveness: 1.5 }).responsivenessHigh, 1.5);
  assert.equal(normalizeProfile({ responsiveness: 1.5, responsivenessHigh: 0.5 }).responsivenessHigh, 0.5);
  assert.equal(DEFAULT_PROFILE.everydayCeiling, 70);
});

test("outside a scene a quiet reply eases the bar back toward baseline", () => {
  const start = stateWith({ [AVA]: { bar: 50, stage: 2 }, [KEN]: { bar: 50, stage: 2, unfinished: true } });
  const quiet = applyAgentResult(start, {}, { resolve }).state;
  assert.equal(quiet.people[AVA].bar, 48);
  assert.equal(quiet.people[KEN].bar, 49);
  const flirty = applyAgentResult(
    start,
    { people: { p1: { arousal: "slight" }, p2: { arousal: "none" } } },
    { resolve },
  ).state;
  assert.equal(flirty.people[AVA].bar, 51);
  assert.equal(flirty.people[KEN].bar, 49);
  const scene = applyAgentResult({ ...start, mode: true }, {}, { resolve }).state;
  assert.equal(scene.people[AVA].bar, 50);
});

test("refs the agent writes inside its text become names", () => {
  const start = stateWith({ [AVA]: { bar: 50, stage: 2 }, [KEN]: { bar: 50, stage: 2 } }, { mode: true });
  const { state } = applyAgentResult(
    start,
    {
      position: {
        label: "p1 in p2's lap",
        placement: { p1: "facing p2", p2: "behind P1" },
        contacts: [{ a: "p1", partA: "hand", b: "p2", partB: "hair" }],
      },
      people: { p1: { clothing: [{ item: "blouse", state: "off", where: "on p2's chair" }] } },
    },
    { resolve },
  );
  assert.equal(state.position.label, "Ava in Ken's lap");
  assert.deepEqual(state.position.placement, { [AVA]: "facing Ken", [KEN]: "behind Ava" });
  assert.equal(state.people[AVA].overlay[0].where, "on Ken's chair");
});

test("below the edge the prompt names who isn't ready yet; the release rule comes only once someone is On the edge", () => {
  const calm = stateWith(
    { [AVA]: { bar: 70, stage: 3 }, [KEN]: { bar: 40, stage: 2 } },
    { mode: true, participants: [AVA, KEN] },
  );
  assert.match(promptBlock(calm), /Not ready to climax yet: Ava, Ken\. Keep building/);
  assert.doesNotMatch(promptBlock(calm), /never automatic/);
  const edge = { ...calm, people: { ...calm.people, [AVA]: { ...calm.people[AVA], bar: 105, stage: 4 } } };
  assert.match(promptBlock(edge), /never automatic/);
  assert.match(promptBlock(edge), /Not ready to climax yet: Ken\./);
});

test("a run while the newest message is the user's is saved on that message, not on the reply before it", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant")];
  let doc = writeChatState(undefined, currentAnchor(messages), stateWith({ [KEN]: { bar: 70, stage: 3 } }), messages);
  messages = [...messages, msg("u2", "user")];
  assert.equal(currentAnchor(messages), "u2:0");
  const base = resolveTurnBase(doc, messages);
  assert.equal(base.anchor, "a1:0");
  assert.equal(base.state.people[KEN].bar, 70);
  doc = writeChatState(
    doc,
    currentAnchor(messages),
    { ...base.state, people: { ...base.state.people, [KEN]: { ...base.state.people[KEN], bar: 80 } } },
    messages,
  );
  assert.equal(doc.states["a1:0"].people[KEN].bar, 70);
  messages = [...messages, msg("a2", "assistant")];
  assert.equal(resolveTurnBase(doc, messages).state.people[KEN].bar, 80);
});

test("a correction made on the panel holds when the tracker runs on the same message again", () => {
  const messages = [msg("u1", "user"), msg("a1", "assistant")];
  const profiles = { [KEN]: { ...DEFAULT_PROFILE, responsiveness: 0.5, responsivenessHigh: 0.5 } };
  let doc = writeChatState(undefined, "base", stateWith({ [KEN]: { bar: 90, stage: 3 } }, { mode: true }), messages);
  const run = () => {
    const applied = applyAgentResult(
      advanceState(resolveTurnBase(doc, messages).state, { roster, profiles }).state,
      { people: { p2: { arousal: "surge" } } },
      { resolve, profiles },
    );
    const state = replayEdits(applied.state, anchorEdits(doc, "a1:0"), { profiles });
    doc = writeChatState(doc, "a1:0", state, messages);
    return resolveChatState(doc, messages).state.people[KEN];
  };
  assert.equal(run().bar, 95);
  const edit = { type: "setPerson", key: KEN, bar: 70 };
  const corrected = applyChatAction(resolveChatState(doc, messages).state, edit, { profiles }).state;
  doc = writeChatState(doc, "a1:0", corrected, messages, undefined, { edit });
  assert.equal(anchorEdits(doc, "a1:0").length, 1);
  const again = run();
  assert.equal(again.bar, 70);
  assert.equal(anchorEdits(doc, "a1:0").length, 1);
  assert.deepEqual(again.lastChange, { word: "surge", points: 5 });
});

test("each person's change on a message is recorded for the panel, and cleared on the next", () => {
  const profiles = { [KEN]: { ...DEFAULT_PROFILE, responsiveness: 0.5, responsivenessHigh: 0.5 } };
  const start = stateWith({ [AVA]: { bar: 40, stage: 2 }, [KEN]: { bar: 60, stage: 2 } });
  const { state } = applyAgentResult(
    advanceState(start, { roster, profiles }).state,
    { people: { p2: { arousal: "strong" } } },
    { resolve, profiles },
  );
  assert.deepEqual(state.people[KEN].lastChange, { word: "strong", points: 2.5 });
  assert.equal(state.people[AVA].lastChange.word, "quiet");
  assert.ok(state.people[AVA].lastChange.points < 0);
  const next = advanceState(state, { roster, profiles }).state;
  assert.equal(next.people[KEN].lastChange, null);
});

test("a person's own entry that repeats a pair entry folds into the pair, in the panel and the prompt", () => {
  const at = { abs: null, tod: 1380, label: "Friday, 11 pm" };
  const entries = [
    { key: `person:${AVA}`, people: [AVA], clock: at, names: {} },
    { key: `pair:${KEN}|${AVA}`, people: [AVA, KEN], clock: at, names: {} },
    { key: `person:${KEN}`, people: [KEN], clock: { abs: null, tod: 600, label: "Saturday, 10 am" }, names: {} },
  ];
  const folded = collapseIntimate(entries);
  assert.deepEqual(
    folded.map((entry) => entry.key),
    [`pair:${KEN}|${AVA}`, `person:${KEN}`],
  );
  assert.deepEqual(folded[0].absorbed, [`person:${AVA}`]);
  const dated = collapseIntimate([
    { key: `person:${AVA}`, people: [AVA], clock: { abs: 5000, tod: null, label: "a" }, names: {} },
    { key: `pair:${KEN}|${AVA}`, people: [AVA, KEN], clock: { abs: 4000, tod: null, label: "b" }, names: {} },
  ]);
  assert.equal(dated.length, 2);
  const block = promptBlock(stateWith({ [AVA]: { bar: 45, stage: 2 }, [KEN]: { bar: 45, stage: 2 } }), {
    intimate: entries,
  });
  assert.equal((block.match(/Friday, 11 pm/g) ?? []).length, 1);
});

test("last intimate can be set by hand with a typed story time, and no longer keeps the position", () => {
  assert.deepEqual(clockFromText("Friday, 11 pm"), { abs: null, tod: 1380, label: "Friday, 11 pm" });
  const dated = clockFromText("2025-03-07, 22:10");
  assert.equal(dated.abs, Math.floor(Date.UTC(2025, 2, 7) / 86_400_000) * 1440 + 22 * 60 + 10);
  const doc = applySharedChanges(
    {},
    "c1",
    [],
    {
      intimate: {
        set: [{ key: `pair:${KEN}|${AVA}`, when: "Thursday, evening", names: { [AVA]: "Ava", [KEN]: "Ken" } }],
      },
    },
    { scope: "chat:c1" },
  );
  const [entry] = resolveShared(doc, doc, "c1", []).intimate;
  assert.equal(entry.clock.label, "Thursday, evening");
  assert.equal(entry.clock.tod, 1080);
  assert.equal(entry.byAgent, false);
  assert.equal("note" in entry, false);
});

test("a clothing piece the author added stays through outfit changes and agent lists, until everyone dresses", () => {
  const overlay = [
    { item: "hair tie", state: "off", where: "nightstand", added: true },
    { item: "blouse", state: "open", where: "" },
  ];
  assert.deepEqual(
    reconcileOverlay(overlay, "Grey skirt; black heels").map((entry) => entry.item),
    ["hair tie"],
  );
  const start = stateWith({ [AVA]: { bar: 60, stage: 2, overlay } }, { mode: true, participants: [AVA] });
  const listed = applyAgentResult(
    start,
    { people: { p1: { clothing: [{ item: "blouse", state: "off", where: "floor" }] } } },
    { resolve },
  );
  assert.deepEqual(
    listed.state.people[AVA].overlay.map((entry) => [entry.item, entry.state, entry.added === true]),
    [
      ["blouse", "off", false],
      ["hair tie", "off", true],
    ],
  );
  const dressed = applyAgentResult(start, { people: { p1: { clothing: [] } } }, { resolve });
  assert.deepEqual(dressed.state.people[AVA].overlay, [{ item: "hair tie", state: "on", where: "", added: true }]);
});

test("repeated releases are counted, tire more on a curve and slow the next build-up, then wear off", () => {
  const profiles = { [KEN]: { ...DEFAULT_PROFILE, refractoryMinutes: 0 } };
  const start = stateWith({ [KEN]: { bar: 100, stage: 4 } }, { mode: true, participants: [KEN] });
  const first = applyAgentResult(start, { people: { p2: { release: "normal" } } }, { resolve, profiles });
  const once = first.state.people[KEN];
  assert.equal(once.fatigue, 20);
  assert.equal(once.sceneReleases, 1);
  assert.equal(once.strain, 1);
  const hot = { ...first.state, people: { ...first.state.people, [KEN]: { ...once, bar: 100, stage: 4 } } };
  const twice = applyAgentResult(hot, { people: { p2: { release: "normal" } } }, { resolve, profiles }).state.people[
    KEN
  ];
  assert.equal(twice.fatigue, 50);
  assert.equal(twice.sceneReleases, 2);
  assert.equal(twice.strain, 2);
  assert.match(
    promptBlock({ ...hot, people: { ...hot.people, [KEN]: twice } }, { profiles }),
    /Released twice this scene; each round takes more out of them\./,
  );

  const profile = { ...DEFAULT_PROFILE };
  assert.equal(roundFactor(profile, { strain: 0 }), 1);
  assert.equal(roundFactor(profile, { strain: 1 }), 0.75);
  assert.equal(releaseFatigue(profile, { strain: 2 }), 45);
  const fresh = changePoints("strong", profile, { bar: 20, stage: 1, refractoryLeft: 0, fatigueStage: 0, strain: 0 });
  const tired = changePoints("strong", profile, { bar: 20, stage: 1, refractoryLeft: 0, fatigueStage: 0, strain: 1 });
  assert.equal(tired, Math.round(fresh * 0.75 * 10) / 10);

  assert.equal(passTime({ ...twice, locks: { bar: true } }, profile, 120, true).strain, 1);
  const slept = applyAgentResult(
    { ...hot, people: { ...hot.people, [KEN]: twice } },
    { people: { p2: { slept: true } } },
    { resolve, profiles },
  );
  assert.equal(slept.state.people[KEN].strain, 0);
});

test("a piece marked not worn is hidden from the agent's clothing, named in the prompt, and goes when the outfit drops it", () => {
  const outfit = "Grey skirt; black heels; silver phone";
  const start = stateWith(
    { [AVA]: { bar: 60, stage: 2, outfitSeen: outfit, overlay: [{ item: "silver phone", state: "off", where: "" }] } },
    { mode: true, participants: [AVA] },
  );
  const marked = applyChatAction(start, { type: "setPerson", key: AVA, dropped: ["silver phone"] }).state;
  assert.deepEqual(marked.people[AVA].dropped, ["silver phone"]);
  assert.deepEqual(marked.people[AVA].overlay, []);

  const reported = applyAgentResult(
    marked,
    {
      people: {
        p1: {
          clothing: [
            { item: "phone", state: "off", where: "" },
            { item: "heels", state: "off", where: "floor" },
          ],
        },
      },
    },
    { resolve },
  );
  assert.deepEqual(
    reported.state.people[AVA].overlay.map((entry) => entry.item),
    ["heels"],
  );

  const context = agentContext(marked, { roster });
  assert.deepEqual(context.people[0].notWorn, ["silver phone"]);
  assert.match(promptBlock(marked, {}), /Ava: not wearing silver phone at all/);

  assert.deepEqual(reconcileDropped(["silver phone"], outfit), ["silver phone"]);
  assert.deepEqual(reconcileDropped(["silver phone"], "Grey skirt; black heels"), []);
  const moved = advanceState(marked, {
    roster: [{ ...roster[0], outfit: "Grey skirt; black heels", outfitSource: "persona tracker" }, roster[1]],
  });
  assert.deepEqual(moved.state.people[AVA].dropped, []);
});

test("the author can add a piece that is on, and put a piece back on that the outfit still lists as removed", () => {
  const start = stateWith(
    { [AVA]: { bar: 60, stage: 2, outfitSeen: "Grey skirt; lace bralette (removed, on bed)", overlay: [] } },
    { mode: true, participants: [AVA] },
  );
  const edited = applyChatAction(start, {
    type: "setPerson",
    key: AVA,
    overlay: [
      { item: "lace bralette", state: "on", where: "on bed" },
      { item: "garter", state: "on", where: "", added: true },
    ],
  }).state;
  assert.deepEqual(edited.people[AVA].overlay, [
    { item: "lace bralette", state: "on", where: "" },
    { item: "garter", state: "on", where: "", added: true },
  ]);
  assert.match(promptBlock(edited, {}), /Ava: lace bralette back on, wearing garter/);

  const listed = applyAgentResult(
    edited,
    { people: { p1: { clothing: [{ item: "skirt", state: "half off", where: "" }] } } },
    { resolve },
  );
  assert.deepEqual(
    listed.state.people[AVA].overlay.map((entry) => [entry.item, entry.state]),
    [
      ["skirt", "half off"],
      ["lace bralette", "on"],
      ["garter", "on"],
    ],
  );
  const offAgain = applyAgentResult(
    edited,
    { people: { p1: { clothing: [{ item: "lace bralette", state: "off", where: "floor" }] } } },
    { resolve },
  );
  assert.equal(offAgain.state.people[AVA].overlay.find((entry) => entry.item === "lace bralette").state, "off");

  const outside = { ...edited, mode: false };
  const ignored = applyAgentResult(
    outside,
    { people: { p1: { clothing: [{ item: "skirt", state: "off", where: "" }] } } },
    { resolve },
  );
  assert.deepEqual(ignored.state.people[AVA].overlay, edited.people[AVA].overlay);
});

test("the calendar's running story clock gives time passed and 'ago' without a dated calendar", () => {
  const calendar = {
    clocks: {
      c1: [
        { day: "Friday", time: "11 pm", storyMinutes: 5000, source: null },
        { day: "Saturday", time: "8 am", storyMinutes: 5540, source: { chatId: "c1", messageId: "a2", swipe: 0 } },
      ],
    },
  };
  const friday = clockFrom(calendarClock(calendar, "c1", [msg("a2", "assistant", 1)]));
  const saturday = clockFrom(calendarClock(calendar, "c1", [msg("a2", "assistant", 0)]));
  assert.deepEqual(friday, { abs: null, tod: 1380, label: "Friday, 11 pm", run: 5000 });
  assert.equal(elapsedMinutes(friday, saturday), 540);
  assert.equal(minutesSince(friday, saturday), 540);
  assert.equal(minutesSince({ abs: null, tod: 1380, label: "Friday, 11 pm" }, saturday), null);

  // A calendar without the field changes nothing.
  assert.equal(
    clockFrom(calendarClock({ clocks: { c1: [{ day: "Friday", time: "11 pm", source: null }] } }, "c1", [])).run,
    undefined,
  );

  const intimate = [
    { key: `pair:${KEN}|${AVA}`, people: [AVA, KEN], clock: { ...friday, run: 5540 - 3 * 1440 }, scope: "group:g" },
  ];
  const block = promptBlock(
    stateWith({ [AVA]: { bar: 30, stage: 1 }, [KEN]: { bar: 10, stage: 0 } }, { clock: saturday }),
    {
      intimate,
      scope: "group:g",
    },
  );
  assert.match(block, /Ava and Ken: Friday, 11 pm \(3 days ago\)/);
});

test("a typed time ago is counted back from the story time now", () => {
  assert.equal(minutesAgo("3 days ago"), 4320);
  assert.equal(minutesAgo("a week ago"), 10080);
  assert.equal(minutesAgo("about 2 hours ago"), 120);
  assert.equal(minutesAgo("a couple of weeks ago"), 20160);
  assert.equal(minutesAgo("yesterday"), 1440);
  assert.equal(minutesAgo("Friday, 11 pm"), null);
  const now = { abs: 100000, tod: 480, label: "Sat 8 Mar 2025, 08:00", run: 9000 };
  assert.deepEqual(clockBefore(now, 600, "10 hours ago"), {
    abs: 99400,
    tod: 1320,
    label: "10 hours ago as of Sat 8 Mar 2025, 08:00",
    run: 8400,
  });
  assert.deepEqual(clockFromText("3 days ago", { abs: null, tod: 480, label: "Saturday, 8 am" }), {
    abs: null,
    tod: 480,
    label: "3 days ago as of Saturday, 8 am",
  });
});

test("server: outfits come from Modern Character Tracker first, newest saved; who is in the scene comes from before the newest reply", async () => {
  const fake = fakeRuntime();
  const person = (key, name, value, here = true) => ({ key, name, here, rows: [{ id: "outfit", value }] });
  fake.documents.set("modern-character-tracker/modern-character-tracker:chat:c1", {
    kind: "modern-character-tracker-state",
    revision: 1,
    data: {
      settings: { off: { card: [], npc: [] } },
      states: {
        base: { people: [person("char:ken", "Ken", "Navy suit; brogues"), person("npc:dave", "Dave", "Hi-vis vest")] },
        // Written on the newest reply: its outfits count, but Dave stays in the scene for this turn's refs.
        "a1:0": { people: [person("char:ken", "Ken", "Bathrobe")] },
      },
    },
  });
  await activate(fake.context);
  const agent = { type: "modern-intimacy-tracker" };
  const context = {
    chatId: "c1",
    chatMode: "roleplay",
    characters: [{ id: "ken", name: "Ken" }],
    gameState: { presentCharacters: [{ characterId: "ken", name: "Ken", outfit: "White shirt; grey trousers" }] },
  };
  const prepared = await fake.service.prepareContext({ agent, context });
  assert.deepEqual(
    prepared.people.map((entry) => entry.name),
    ["Ava", "Ken", "Dave"],
  );
  await fake.service.finalizeResult({
    agent,
    context,
    result: { success: true, type: "context_injection", data: { text: "{}" } },
  });
  const panel = (await fake.call("GET", "/chats/:chatId/state", { chatId: "c1" })).payload;
  assert.deepEqual(panel.people.find((entry) => entry.key === "char:ken").outfit, {
    text: "Bathrobe",
    source: "Modern Character Tracker",
  });
  assert.equal(panel.people.find((entry) => entry.key === "npc:dave").outfit.text, "Hi-vis vest");
});

test("each story keeps its own records by default; one that already used the shared list keeps it until told otherwise", () => {
  assert.equal(isSeparate({}, "group:new"), true);
  const legacy = { intimate: { [`pair:${KEN}|${AVA}`]: { versions: [{ scope: "group:old", clock: null }] } } };
  assert.equal(isSeparate(legacy, "group:old"), false);
  assert.equal(isSeparate(legacy, "group:new"), true);
  assert.equal(isSeparate({ ...legacy, separate: { "group:old": true } }, "group:old"), true);
  assert.equal(isSeparate({ separate: { "group:new": false } }, "group:new"), false);
});

test("the panel shows last intimate only for people in the chat", () => {
  const entries = [
    { key: `pair:${KEN}|${AVA}`, people: [AVA, KEN], clock: { abs: 10, tod: null, label: "a" }, names: {} },
    { key: `pair:char:other|${AVA}`, people: [AVA, "char:other"], clock: { abs: 5, tod: null, label: "b" }, names: {} },
    { key: "person:char:other", people: ["char:other"], clock: { abs: 5, tod: null, label: "b" }, names: {} },
  ];
  assert.deepEqual(
    chatIntimate(entries, [AVA, KEN]).map((entry) => entry.key),
    [`pair:${KEN}|${AVA}`],
  );
  assert.deepEqual(chatIntimate(entries, ["persona:someone-else", KEN]), []);
});

test("server: without Modern Character Tracker, the panel shows the built-in tracker's outfit as it is now", async () => {
  const fake = fakeRuntime();
  fake.context.api.runtime.persistence.getGameState = async () => ({
    presentCharacters: [{ characterId: "ken", name: "Ken", outfit: "Grey hoodie; jeans" }],
  });
  await activate(fake.context);
  const panel = (await fake.call("GET", "/chats/:chatId/state", { chatId: "c1" })).payload;
  assert.deepEqual(panel.people.find((entry) => entry.key === "char:ken").outfit, {
    text: "Grey hoodie; jeans",
    source: "Character Tracker",
  });
});

test("a long outfit is read to its end, so a piece named last still counts", () => {
  const outfit = `${"Opaque ivory blouse with folded sleeves; ".repeat(20)}ivory lace bra`;
  assert.ok(outfit.length > 800 && outfit.length < 1200);
  const rows = [{ id: "outfit", value: outfit }];
  const messages = [msg("a1", "assistant")];
  const data = { states: { "a1:0": { rows, people: [{ key: "char:c", name: "Celeste", here: true, rows }] } } };
  assert.equal(personaRows(data, messages).outfit, outfit);
  assert.equal(characterTrackerPeople(data, messages).get("char:c").outfit, outfit);
  const overlay = [{ item: "ivory lace bra", state: "off", where: "on the floor" }];
  assert.equal(reconcileOverlay(overlay, outfit).length, 1);
});

test("a change to a piece ends when the outfit that listed it by name is swapped for another", () => {
  const change = (item, extra = {}) => [{ item, state: "open", where: "", ...extra }];
  const left = (item, before, now, extra) => reconcileOverlay(change(item, extra), now, before).length;
  const suit = "Charcoal suit jacket; White shirt (open); Charcoal suit trousers. Off: Navy tie (on the chair)";
  assert.equal(left("White shirt", suit, suit), 1);
  assert.equal(left("White shirt", suit, "Charcoal suit jacket; Light blue shirt; Charcoal suit trousers"), 0, "another shirt is on");
  assert.equal(left("Navy tie", suit, "Charcoal suit jacket; White shirt; Burgundy tie"), 0);
  assert.equal(left("White shirt", suit, "Grey hoodie and black shorts."), 0, "a new outfit that isn't sorted yet");
  assert.equal(left("White shirt", suit, "Charcoal suit jacket; White dress shirt"), 1, "the same piece, named in more detail");
  // The model's own wording, prose and the author's pieces are left alone.
  assert.equal(left("Crisp office shirt", suit, "Charcoal suit jacket; Light blue shirt"), 1);
  assert.equal(left("matching panties", "An ivory lace bra and matching panties.", "Ivory lace bra; Ivory lace panties"), 1);
  assert.equal(left("White shirt", suit, "Light blue shirt; jeans", { added: true }), 1);
  assert.deepEqual(reconcileDropped(["White shirt"], "Light blue shirt; jeans", suit), []);
  const long = "Opaque ivory blouse, tucked in at the waist, top two buttons undone, sleeves folded back to mid-forearm";
  assert.equal(normalizeOverlay(change(long))[0].item, long);
});

test("the panel lists a piece with commas once, and still splits an older comma list", async () => {
  const source = await readFile(new URL("../packages/modern-intimacy-tracker/client.js", import.meta.url), "utf8");
  const from = source.indexOf("  const REMOVED_LABEL");
  const to = source.indexOf("  /** Which garment an overlay entry belongs to");
  assert.ok(from > 0 && to > from);
  const garments = new Function(`const OVERLAY_STATES = ["off", "open", "pushed aside", "half off"];\n${source.slice(from, to)}\nreturn outfitGarments;`)();
  assert.deepEqual(garments("Ivory blouse, tucked in at the waist (open); Black skirt. Off: Coat, navy wool (on the peg)").map(({ name, state, where }) => [name, state, where]), [
    ["Ivory blouse, tucked in at the waist", "open", ""],
    ["Black skirt", "on", ""],
    ["Coat, navy wool", "off", "on the peg"],
  ]);
  assert.deepEqual(garments("Denim jacket, jeans, boots").map((garment) => garment.name), ["Denim jacket", "jeans", "boots"]);
});
