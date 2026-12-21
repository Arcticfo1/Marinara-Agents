// Run with: node --test tests/modern-character-tracker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  agentContext,
  applyAgentResult,
  applyPersonUpdates,
  buildRoster,
  currentAnchor,
  emptyMemory,
  mentionedPeople,
  mergeMemory,
  normalizeSettings,
  normalizeWardrobe,
  npcKey,
  offRowsFor,
  outfitOf,
  promptBlock,
  resolveState,
  syncCardWardrobe,
  withAgentRows,
  writeState,
} from "../packages/modern-character-tracker/core.mjs";
import { characterTrackerPeople } from "../packages/modern-intimacy-tracker/core.mjs";

const msg = (id, role, activeSwipeIndex = 0, content = "") => ({ id, role, activeSwipeIndex, content });
const settings = normalizeSettings();
const mira = { id: "mira1", name: "Mira" };
const theo = { id: "theo1", name: "Theo" };

function turn(people, result, { cards = [mira], native = [], memory = emptyMemory(), wardrobes = new Map() } = {}) {
  const roster = buildRoster({ people, cards, native, memory });
  return { roster, ...applyAgentResult(roster, result, { settings, wardrobes }) };
}

test("card characters get refs c1, c2 in chat order; NPCs follow as n1", () => {
  const roster = buildRoster({ cards: [mira, theo], native: [{ characterId: "npc-7", name: "Dave" }] });
  assert.deepEqual(roster.map((entry) => [entry.ref, entry.name, entry.here]), [
    ["c1", "Mira", false],
    ["c2", "Theo", false],
    ["n1", "Dave", true],
  ]);
});

test("without the built-in tracker, card characters count as here", () => {
  const roster = buildRoster({ cards: [mira, theo] });
  assert.ok(roster.every((entry) => entry.here));
});

test("the agent writes rows by ref; a new NPC comes in under +Name and is remembered", () => {
  const { people, memory } = turn([], {
    people: {
      c1: { outfit: { top: ["Grey hoodie"], footwear: ["White trainers"] }, activity: "On the sofa", thoughts: "Hopes nobody noticed." },
      "+Barista": { looks: "Tall, shaved head, gold earring", outfit: { outerwear: ["Green apron"] }, activity: "Wiping the counter" },
    },
  });
  const card = people.find((person) => person.key === "char:mira1");
  assert.equal(outfitOf(card.rows).value, "Grey hoodie; White trainers");
  assert.equal(card.rows.find((row) => row.id === "thoughts").value, "Hopes nobody noticed.");
  const npc = people.find((person) => person.key === npcKey("Barista"));
  assert.equal(npc.kind, "npc");
  assert.equal(npc.here, true);
  assert.equal(memory[0].looks, "Tall, shaved head, gold earring");
  assert.equal(memory[0].outfit, "Green apron");
});

test("NPC rows the author turned off by default are not written", () => {
  const { people } = turn([], { people: { "+Dave": { carrying: "A parcel", rest: "Tired", activity: "At the door" } } });
  const dave = people.find((person) => person.key === "npc:dave");
  assert.deepEqual(dave.rows.map((row) => row.id), ["activity"]);
});

test("locked rows and slots are kept; author rows are never touched", () => {
  const base = turn([], { people: { c1: { outfit: { top: ["Shirt"], underwear: ["Black bra"] }, condition: "Fine" } } }).people;
  const person = base[0];
  person.rows.find((row) => row.id === "condition").locked = true;
  outfitOf(person.rows).slots.underwear.locked = true;
  person.rows.push({ id: "u-mood01", label: "Mood", value: "Guarded", owner: "user", locked: false });
  const result = applyPersonUpdates(person.rows, { condition: "Hurt", outfit: { underwear: [], top: ["Shirt [open]"] }, "u-mood01": "Happy" }, { off: offRowsFor(settings, "card") });
  assert.equal(result.rows.find((row) => row.id === "condition").value, "Fine");
  assert.equal(outfitOf(result.rows).slots.underwear.pieces[0].item, "Black bra");
  assert.equal(outfitOf(result.rows).slots.top.pieces[0].state, "open");
  assert.equal(result.rows.find((row) => row.id === "u-mood01").value, "Guarded");
  assert.equal(result.skippedLocked, 2);
});

test("someone who leaves keeps their state, and comes back by ref", () => {
  let { people } = turn([], { people: { c1: { activity: "Cooking" }, "+Dave": { activity: "Helping" } } });
  ({ people } = turn(people, { left: ["n1"] }));
  assert.equal(people.find((person) => person.key === "npc:dave").here, false);
  const roster = buildRoster({ people, cards: [mira] });
  const context = agentContext(roster, { settings });
  assert.equal(context.notHere.n1, "Dave (NPC)");
  assert.equal(context.here.n1, undefined);
  ({ people } = turn(people, { people: { n1: { activity: "Back at the door" } } }));
  const dave = people.find((person) => person.key === "npc:dave");
  assert.equal(dave.here, true);
  assert.equal(dave.rows.find((row) => row.id === "activity").value, "Back at the door");
});

test("a remembered NPC is offered by ref, so the agent reuses them instead of making a second one", () => {
  const memory = mergeMemory(emptyMemory(), [{ key: "npc:dave", name: "Dave", looks: "Red beard, broken nose", outfit: "Brown uniform" }]);
  const roster = buildRoster({ cards: [mira], memory });
  const dave = roster.find((entry) => entry.key === "npc:dave");
  assert.equal(dave.here, false);
  const { people } = applyAgentResult(roster, { people: { [dave.ref]: { activity: "At the door" } } }, { settings });
  assert.equal(people.filter((person) => person.key === "npc:dave").length, 1);
  const again = buildRoster({ people, cards: [mira], memory });
  assert.equal(agentContext(again, { settings }).here[dave.ref].looks, "Red beard, broken nose");
});

test("+Name that matches a remembered NPC lands on the same entry", () => {
  const memory = mergeMemory(emptyMemory(), [{ key: "npc:dave", name: "Dave", looks: "Red beard" }]);
  const { people } = turn([], { people: { "+Dave": { activity: "Waving" } } }, { memory });
  assert.equal(people.filter((person) => person.kind === "npc").length, 1);
});

test("memory keeps looks once set; an empty value never erases them", () => {
  let memory = mergeMemory(emptyMemory(), [{ key: "npc:dave", name: "Dave", looks: "Red beard" }]);
  memory = mergeMemory(memory, [{ key: "npc:dave", name: "Dave", looks: "", outfit: "Hi-vis vest" }]);
  assert.equal(memory.people[0].looks, "Red beard");
  assert.equal(memory.people[0].outfit, "Hi-vis vest");
});

test("the built-in tracker's appearance seeds an NPC's looks for free", () => {
  const native = [{ characterId: "npc-9", name: "Dave", appearance: "Stocky, grey stubble" }];
  const { memory } = turn([], {}, { native });
  assert.equal(memory[0].looks, "Stocky, grey stubble");
  assert.equal(memory[0].nativeId, "npc-9");
});

test("the built-in tracker's outfit text goes to the agent once to sort into slots", () => {
  const native = [{ characterId: "mira1", name: "Mira", outfit: "Denim jacket, white tee, jeans" }];
  const context = agentContext(buildRoster({ cards: [mira], native }), { settings });
  assert.equal(context.here.c1.previousOutfit, "Denim jacket, white tee, jeans");
});

test("an empty list never strips a slot that has clothes; the model can still change or mark pieces off", () => {
  const dressed = turn([], { people: { c1: { outfit: { outerwear: ["Denim jacket"], top: ["Grey hoodie"], bottom: ["Jeans"], footwear: ["Trainers"] } } } }).people;
  const next = turn(dressed, { people: { c1: { outfit: { outerwear: ["Denim jacket [off: over the chair]"], top: [], bottom: [], footwear: [], legwear: [] } } } }).people;
  const slots = outfitOf(next[0].rows).slots;
  assert.equal(slots.outerwear.pieces[0].state, "off");
  assert.equal(slots.top.pieces[0].item, "Grey hoodie");
  assert.equal(slots.bottom.pieces[0].item, "Jeans");
  assert.equal(slots.footwear.pieces[0].item, "Trainers");
  assert.equal(slots.legwear.pieces.length, 0);
  const changed = applyPersonUpdates(next[0].rows, { outfit: { top: ["Pyjama top"] } }).rows;
  assert.equal(outfitOf(changed).slots.top.pieces[0].item, "Pyjama top");
});

test("the built-in outfit is kept even when the agent writes nothing, so it outlasts the built-in clearing it", () => {
  const native = [{ characterId: "mira1", name: "Mira", outfit: "Denim jacket, white tee, jeans" }];
  const first = turn([], {}, { native }).people;
  assert.equal(outfitOf(first[0].rows).value, "Denim jacket, white tee, jeans");
  const cleared = [{ characterId: "mira1", name: "Mira", outfit: null }];
  const context = agentContext(buildRoster({ people: first, cards: [mira], native: cleared }), { settings });
  assert.equal(context.here.c1.previousOutfit, "Denim jacket, white tee, jeans");
  const sorted = turn(first, { people: { c1: { outfit: { outerwear: ["Denim jacket"], top: ["White tee"], bottom: ["Jeans"] } } } }, { native: cleared }).people;
  assert.equal(outfitOf(sorted[0].rows).previous, "");
  assert.equal(outfitOf(sorted[0].rows).value, "Denim jacket; White tee; Jeans");
});

test("a built-in row that carries only the card's name still counts as that card, not a second NPC", () => {
  const roster = buildRoster({ cards: [mira], native: [{ characterId: "npc-7f3", name: "mira", outfit: "Red dress" }] });
  assert.deepEqual(roster.map((entry) => [entry.ref, entry.here]), [["c1", true]]);
  assert.equal(agentContext(roster, { settings }).here.c1.previousOutfit, "Red dress");
  const upper = buildRoster({ cards: [mira], native: [{ characterId: "MIRA1", name: "Mira" }] });
  assert.equal(upper[0].here, true);
});

test("the card text goes to the agent only while the outfit is empty and nothing else can fill it", () => {
  const cardText = new Map([["mira1", "Mira wears a grey hoodie."]]);
  assert.equal(agentContext(buildRoster({ cards: [mira] }), { settings, cardText }).here.c1.card, "Mira wears a grey hoodie.");
  const wardrobe = normalizeWardrobe({ outfits: [{ id: "w-aaaa1", name: "Home", slots: { top: ["Hoodie"] }, isDefault: true }] });
  const withDefault = agentContext(buildRoster({ cards: [mira] }), { settings, cardText, wardrobes: new Map([["mira1", wardrobe]]) });
  assert.equal(withDefault.here.c1.card, undefined);
  assert.equal(withDefault.here.c1.wardrobe.default, "Home");
});

test("wear puts a saved outfit on a card character", () => {
  const wardrobe = normalizeWardrobe({ outfits: [{ id: "w-gym01", name: "Gym", slots: { top: ["Sports top"], bottom: ["Leggings"] } }] });
  const { people } = turn([], { people: { c1: { wear: "gym" } } }, { wardrobes: new Map([["mira1", wardrobe]]) });
  assert.equal(outfitOf(people[0].rows).value, "Sports top; Leggings");
});

test("a new swipe starts from the reply before it", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant")];
  let doc = writeState({}, currentAnchor(messages), turn([], { people: { c1: { activity: "Reading" } } }).people, messages);
  messages = [...messages, msg("u2", "user"), msg("a2", "assistant", 0)];
  const swipe0 = turn(resolveState(doc, messages).people, { people: { c1: { activity: "Cooking" } } }).people;
  doc = writeState(doc, currentAnchor(messages), swipe0, messages);
  const activity = (state) => state.people[0].rows.find((row) => row.id === "activity").value;
  assert.equal(activity(resolveState(doc, messages)), "Cooking");
  messages = [...messages.slice(0, -1), msg("a2", "assistant", 1)];
  assert.equal(activity(resolveState(doc, messages)), "Reading");
  assert.equal(resolveState(doc, messages).anchor, "a1:0");
});

test("settings survive writes and keep their defaults", () => {
  const doc = writeState({ settings: { off: { card: ["messages", "rest"] } } }, "a1:0", [], [msg("a1", "assistant")]);
  assert.deepEqual(doc.settings.off.card, ["rest", "messages"]);
  assert.deepEqual(doc.settings.off.npc, ["rest", "carrying", "messages"]);
});

test("the panel shows every row that's on, and none that are off", () => {
  const ids = withAgentRows([], offRowsFor(settings, "npc")).map((row) => row.id);
  assert.deepEqual(ids, ["outfit", "condition", "activity", "thoughts"]);
});

const block = (people, extra = {}) =>
  promptBlock({ people, present: new Set(people.filter((person) => person.here).map((person) => person.key)), settings, ...extra });

test("thoughts go only to the speaker when one of several characters answers", () => {
  const { people } = turn([], { people: { c1: { thoughts: "Mira's secret." }, c2: { thoughts: "Theo's secret." } } }, { cards: [mira, theo] });
  const toMira = block(people, { targetIds: ["mira1"], cardCount: 2 });
  assert.match(toMira, /Mira's secret/u);
  assert.doesNotMatch(toMira, /Theo's secret/u);
  const merged = block(people, { targetIds: ["mira1", "theo1"], cardCount: 2 });
  assert.match(merged, /Theo's secret/u);
  const lone = block(people.slice(0, 1), { targetIds: ["mira1"], cardCount: 1 });
  assert.match(lone, /Mira's secret/u);
});

test("the block lists present people only, with an NPC's remembered looks, and follows the wrap format", () => {
  const { people, memory } = turn([], { people: { c1: { activity: "Reading" }, "+Dave": { looks: "Red beard", activity: "Knocking" } }, left: [] });
  const remembered = mergeMemory(emptyMemory(), memory);
  const text = block(people, { memory: remembered });
  assert.match(text, /^<character_state>/u);
  assert.match(text, /Dave \(minor character\)\n- Looks: Red beard\n- Doing right now: Knocking/u);
  const away = people.map((person) => (person.key === "npc:dave" ? { ...person, here: false } : person));
  assert.doesNotMatch(block(away, { memory: remembered }), /Knocking/u);
  assert.match(block(people, { memory: remembered, wrapFormat: "markdown" }), /^## Character state/u);
  assert.equal(block([]), null);
});

test("a remembered NPC named in the newest messages is recalled with their looks", () => {
  const memory = mergeMemory(emptyMemory(), [
    { key: "npc:dave", name: "Dave", looks: "Red beard", outfit: "Brown uniform" },
    { key: "npc:ann", name: "Ann", looks: "Silver bob" },
  ]);
  const mentioned = mentionedPeople(memory, ["Is that Dave at the door?", "Mira looked up."]);
  assert.deepEqual(mentioned.map((entry) => entry.name), ["Dave"]);
  assert.equal(mentionedPeople(memory, ["Davey Jones"]).length, 0);
  const text = promptBlock({ people: [], present: new Set(), mentioned, settings });
  assert.match(text, /Dave: looks: Red beard; last seen wearing: Brown uniform/u);
});

test("Modern Intimacy Tracker reads this tracker's outfits, from before the newest reply when asked", () => {
  const messages = [msg("a1", "assistant"), msg("u2", "user"), msg("a2", "assistant")];
  let doc = writeState({}, "a1:0", turn([], { people: { c1: { outfit: { top: ["Hoodie"] } } } }).people, messages);
  doc = writeState(doc, "a2:0", turn(resolveState(doc, messages).people, { people: { c1: { outfit: { top: ["Hoodie [off: on the floor]"] } } } }).people, messages);
  assert.equal(characterTrackerPeople(doc, messages).get("char:mira1").outfit, "Off: Hoodie (on the floor)");
  assert.equal(characterTrackerPeople(doc, messages, { beforeNewestReply: true }).get("char:mira1").outfit, "Hoodie");
  const off = { ...doc, settings: { off: { card: ["outfit"], npc: [] } } };
  assert.equal(characterTrackerPeople(off, messages).get("char:mira1").outfit, "");
});

// ── The server, against a small fake of Marinara's package runtime ──

import { activate } from "../packages/modern-character-tracker/server.mjs";

function fakeRuntime({ wardrobe } = {}) {
  const documents = new Map();
  const messages = [msg("u1", "user", 0, "Hi Mira."), msg("a1", "assistant", 0, "Mira waved.")];
  const chat = { id: "chat1", groupId: "g1", personaId: "ava", characterIds: ["mira1", "theo1"], metadata: "{}" };
  const gameStates = [];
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
  const context = {
    package: { id: "modern-character-tracker" },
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
        const add = (method) => (path, handler) => (routes[`${method} ${path}`] = handler);
        await register({ get: add("GET"), put: add("PUT"), post: add("POST") });
        return async () => {};
      },
      runtime: {
        json: { parseJsonish: (text) => JSON.parse(text) },
        logger: { error: () => {}, warn: () => {} },
        persistence: {
          documents: store,
          getChat: async (id) => (id === chat.id ? chat : null),
          listMessages: async () => messages,
          withChatLock: async (id, fn) => fn(),
          listGameStates: async () => gameStates,
        },
        ...(wardrobe ? { wardrobe } : {}),
        resources: {
          listCharacters: async (ids) =>
            ids.map((id) => ({ id, data: JSON.stringify({ name: id === "mira1" ? "Mira" : "Theo", description: `${id} wears a grey hoodie.` }) })),
        },
      },
    },
  };
  const call = async (method, path, body, query) => {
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
    await routes[`${method} ${path}`]({ params: { chatId: chat.id }, body, query }, reply);
    return { status, payload };
  };
  return { context, chat, messages, gameStates, documents, call, get service() { return service; }, get prompt() { return promptContributor; } };
}

test("server: a turn saves the people, remembers the NPC and feeds the prompt", async () => {
  const fake = fakeRuntime();
  await activate(fake.context);
  const agent = { type: "modern-character-tracker" };
  const agentContextInput = {
    chatId: "chat1",
    chatMode: "roleplay",
    characters: [{ id: "mira1", name: "Mira" }, { id: "theo1", name: "Theo" }],
    gameState: { presentCharacters: [{ characterId: "mira1", name: "Mira", outfit: "Denim jacket; jeans" }, { characterId: "npc-4", name: "Dave", appearance: "Red beard" }] },
  };
  const prepared = await fake.service.prepareContext({ agent, context: agentContextInput });
  assert.deepEqual(Object.keys(prepared.here), ["c1", "n1"]);
  assert.equal(prepared.here.c1.previousOutfit, "Denim jacket; jeans");
  assert.equal(prepared.here.n1.looks, "Red beard");
  assert.equal(prepared.notHere.c2, "Theo");

  const reply = JSON.stringify({
    people: {
      c1: { outfit: { outerwear: ["Denim jacket"], bottom: ["Jeans"] }, thoughts: "Mira's secret." },
      n1: { outfit: { outerwear: ["Hi-vis vest"] }, activity: "At the door" },
    },
  });
  const finalized = await fake.service.finalizeResult({ agent, context: agentContextInput, result: { success: true, data: { text: reply } } });
  assert.equal(finalized.data.text, "");
  assert.equal(finalized.data.diagnostics.outcome, "saved");

  // The built-in tracker ran on the same reply and lists Mira and Dave.
  fake.gameStates.push({ messageId: "a1", swipeIndex: 0, presentCharacterIds: ["mira1", "npc-4"] });
  const panel = (await fake.call("GET", "/chats/:chatId/state")).payload;
  assert.equal(panel.presence, "built-in");
  assert.deepEqual(panel.people.map((person) => [person.name, person.here]), [["Mira", true], ["Theo", false], ["Dave", true]]);
  assert.equal(panel.people[2].looks, "Red beard");

  const meta = { enableAgents: true, activeAgentIds: ["modern-character-tracker"] };
  const block = await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta, targetCharacterIds: ["theo1"], wrapFormat: "xml" });
  assert.match(block, /Mira\n- Outfit: Denim jacket; Jeans/u);
  assert.match(block, /Dave \(minor character\)\n- Looks: Red beard\n- Outfit: Hi-vis vest/u);
  assert.doesNotMatch(block, /Mira's secret/u, "Theo is speaking, so Mira's thoughts stay out");
  assert.match(await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta, targetCharacterIds: ["mira1"] }), /Mira's secret/u);
  assert.equal(await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: { enableAgents: true, activeAgentIds: [] } }), null);

  // The author's edits: a row, a turned-off row, Dave's looks, a wardrobe and wearing it.
  const mira = panel.people[0];
  mira.rows.find((row) => row.id === "condition").value = "Scraped knee";
  let response = await fake.call("PUT", "/chats/:chatId/person", { key: mira.key, rows: mira.rows });
  assert.equal(response.status, 200);
  assert.equal(response.payload.people[0].rows.find((row) => row.id === "condition").value, "Scraped knee");
  response = await fake.call("PUT", "/chats/:chatId/settings", { off: { card: ["messages", "thoughts"], npc: ["rest", "carrying", "messages"] } });
  assert.equal(response.payload.people[0].rows.some((row) => row.id === "thoughts"), false);
  response = await fake.call("PUT", "/chats/:chatId/memory", { key: "npc:dave", looks: "Red beard, broken nose" });
  assert.equal(response.payload.people[2].looks, "Red beard, broken nose");
  response = await fake.call("PUT", "/chats/:chatId/wardrobe", {
    characterId: "mira1",
    wardrobe: { outfits: [{ id: "w-gym001", name: "Gym", slots: { top: ["Sports top"] } }] },
  });
  assert.equal(response.payload.people[0].wardrobe.outfits[0].name, "Gym");
  response = await fake.call("POST", "/chats/:chatId/wear", { key: "char:mira1", outfitId: "w-gym001" });
  const outfit = response.payload.people[0].rows.find((row) => row.id === "outfit");
  assert.equal(outfit.value, "Sports top", "an outfit replaces what is worn in every slot");
  response = await fake.call("PUT", "/chats/:chatId/wardrobe", { characterId: "someone-else", wardrobe: {} });
  assert.equal(response.status, 404);

  // Dave leaves this chat's list; the story still remembers him, and naming him recalls his looks.
  response = await fake.call("PUT", "/chats/:chatId/person", { key: "npc:dave", remove: true });
  assert.equal(response.payload.people.some((person) => person.key === "npc:dave"), false);
  assert.equal(response.payload.remembered[0].name, "Dave");
  fake.messages.push(msg("u2", "user", 0, "Did Dave come back?"));
  const recall = await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta });
  assert.match(recall, /Dave: looks: Red beard, broken nose; last seen wearing: Hi-vis vest/u);
});

// ── Card wardrobes (Marinara 2.5.4) ──

test("our wardrobe lines up with the card's: same names link, the rest is copied over, the card names win", () => {
  let next = 0;
  const newId = () => `w-new${String((next += 1)).padStart(3, "0")}`;
  const ours = {
    outfits: [
      { id: "w-gym001", name: "Gym", slots: { top: ["Sports top"] } },
      { id: "w-work01", name: "work clothes", slots: { top: ["Blazer"] }, isDefault: true },
      { id: "w-gone01", name: "Old", slots: { top: ["Tee"] }, cardItemId: "deleted-item" },
    ],
    pieces: [{ id: "w-pc0001", slot: "top", item: "Red scarf" }],
  };
  const items = [
    { id: "work", name: "Work clothes", kind: "outfit", default: true },
    { id: "pyj", name: "Pyjamas", kind: "outfit" },
    { id: "pyj2", name: "pyjamas", kind: "outfit" },
    { id: "wolf", name: "Wolf", kind: "form" },
  ];
  const { wardrobe, toAdd } = syncCardWardrobe(ours, items, newId);
  assert.deepEqual(wardrobe.outfits.map((outfit) => [outfit.name, outfit.cardItemId ?? null]), [
    ["Work clothes", "work"],
    ["Pyjamas", "pyj"],
    ["pyjamas (2)", "pyj2"],
    ["Gym", null],
  ]);
  assert.equal(wardrobe.outfits[0].slots.top[0].item, "Blazer", "the linked outfit keeps our pieces");
  assert.equal(wardrobe.outfits[0].isDefault, true);
  assert.deepEqual(toAdd.map((outfit) => outfit.name), ["Gym"]);
  assert.equal(wardrobe.pieces[0].item, "Red scarf", "saved pieces stay ours");
});

function fakeCardWardrobe(items) {
  const cards = new Map(Object.entries(structuredClone(items)));
  const picks = new Map();
  const calls = [];
  let next = 0;
  const host = {
    async list(id) {
      return structuredClone(cards.get(id) ?? []);
    },
    async active(id, { chatId }) {
      const list = cards.get(id) ?? [];
      const pick = picks.get(`${chatId}:${id}`);
      const outfit = pick ? list.find((item) => item.id === pick) : list.find((item) => item.default);
      return { outfit: outfit ? structuredClone(outfit) : null, form: null, ...(outfit && !pick ? { outfitIsDefault: true } : {}) };
    },
    async setActive(id, { chatId, outfitId }) {
      calls.push(["setActive", id, outfitId]);
      picks.set(`${chatId}:${id}`, outfitId);
    },
    async addItem(id, item) {
      calls.push(["addItem", id, item.name, item.description]);
      const created = { id: `item${(next += 1)}`, name: item.name, kind: item.kind, description: item.description ?? "", summary: item.summary ?? "", pictures: [], ...(item.default ? { default: true } : {}) };
      cards.set(id, [...(cards.get(id) ?? []), created]);
      return created;
    },
    async updateItem(id, itemId, changes) {
      calls.push(["updateItem", id, itemId, changes]);
      const list = cards.get(id);
      const item = list.find((entry) => entry.id === itemId);
      if (changes.name) item.name = changes.name;
      if (changes.description !== undefined) item.description = changes.description;
      if (changes.default === true) for (const entry of list) entry.default = entry === item;
      if (changes.default === false) delete item.default;
      return structuredClone(item);
    },
    async readPicture(id, itemId, index) {
      return itemId === "pyj" && index === 0 ? { mimeType: "image/png", base64: "AAAA" } : null;
    },
  };
  return { host, cards, picks, calls };
}

test("server: card wardrobes hold the saved outfits; the story switches the card's outfit and swipes put it back", async () => {
  const card = fakeCardWardrobe({
    mira1: [
      { id: "work", name: "Work clothes", kind: "outfit", description: "A navy blazer over a white blouse, grey trousers and black flats.", summary: "Navy blazer, white blouse", pictures: [], default: true },
      { id: "pyj", name: "Pyjamas", kind: "outfit", description: "Blue flannel pyjamas and fluffy slippers.", summary: "", pictures: [{ index: 0 }] },
      { id: "wolf", name: "Wolf", kind: "form", description: "A grey wolf.", summary: "Grey wolf", pictures: [] },
    ],
  });
  const fake = fakeRuntime({ wardrobe: card.host });
  // An outfit saved here before the card had a wardrobe.
  fake.documents.set("modern-character-tracker/modern-character-tracker:wardrobe:mira1", {
    id: "modern-character-tracker:wardrobe:mira1",
    kind: "modern-character-tracker-wardrobe",
    revision: 1,
    data: { schemaVersion: 1, outfits: [{ id: "w-gym001", name: "Gym", slots: { top: ["Sports top"], footwear: ["Trainers"] } }], pieces: [] },
  });
  await activate(fake.context);
  const agent = { type: "modern-character-tracker" };
  const input = { chatId: "chat1", chatMode: "roleplay", characters: [{ id: "mira1", name: "Mira" }], gameState: { presentCharacters: [{ characterId: "mira1", name: "Mira" }] } };

  const prepared = await fake.service.prepareContext({ agent, context: input });
  assert.deepEqual(card.calls[0], ["addItem", "mira1", "Gym", "Top: Sports top. Footwear: Trainers."], "the old outfit is copied onto the card");
  const closet = prepared.here.c1.wardrobe;
  assert.deepEqual(Object.keys(closet.outfits), ["Work clothes", "Pyjamas", "Gym"]);
  assert.match(closet.outfits.Pyjamas, /Blue flannel pyjamas.*not sorted into slots yet/u);
  assert.equal(closet.outfits.Gym, "top: Sports top; footwear: Trainers");
  assert.equal(closet.cardWears, "Work clothes");
  assert.equal(closet.forms.Wolf, "Grey wolf");
  assert.match(prepared.here.c1.previousOutfit, /navy blazer/u, "the card's worn outfit fills an empty outfit");

  // The story puts the pyjamas on: the card wears them too, and the slots become the outfit's saved pieces.
  const reply = JSON.stringify({ people: { c1: { wear: "Pyjamas", outfit: { top: ["Blue flannel pyjama top"], bottom: ["Blue flannel pyjama bottoms"], footwear: ["Fluffy slippers"] } } } });
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: reply } } });
  assert.deepEqual(card.calls.at(-1), ["setActive", "mira1", "pyj"]);
  let panel = (await fake.call("GET", "/chats/:chatId/state")).payload;
  let pyjamas = panel.people[0].wardrobe.outfits.find((outfit) => outfit.name === "Pyjamas");
  assert.equal(pyjamas.worn, true);
  assert.equal(pyjamas.slots.top[0].item, "Blue flannel pyjama top");
  assert.equal(panel.people[0].rows.find((row) => row.id === "outfit").value, "Blue flannel pyjama top; Blue flannel pyjama bottoms; Fluffy slippers");

  // Clothes that aren't a saved outfit leave the card on the last saved one.
  const calls = card.calls.length;
  fake.messages.push(msg("u2", "user", 0, "Mira pulled on a hoodie."), msg("a2", "assistant", 0, "She zipped it up."));
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify({ people: { c1: { outfit: { outerwear: ["Grey hoodie"] } } } }) } } });
  assert.equal(card.calls.length, calls, "no card change for unsaved clothes");

  // A second swipe wears the work clothes; swiping back puts the pyjamas back on the card before the next reply.
  fake.messages[3].activeSwipeIndex = 1;
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify({ people: { c1: { wear: "Work clothes" } } }) } } });
  assert.deepEqual(card.calls.at(-1), ["setActive", "mira1", "work"]);
  fake.messages[3].activeSwipeIndex = 0;
  const meta = { enableAgents: true, activeAgentIds: ["modern-character-tracker"] };
  await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta });
  assert.deepEqual(card.calls.at(-1), ["setActive", "mira1", "pyj"]);

  // Someone changes the card's outfit by hand: a swipe no longer overrides it.
  card.picks.set("chat1:mira1", "work");
  fake.messages[3].activeSwipeIndex = 1;
  await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta });
  fake.messages[3].activeSwipeIndex = 0;
  const before = card.calls.length;
  await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta });
  assert.equal(card.calls.length, before);

  // Panel edits go to the card: a rename, the default star, a new outfit. Card outfits can't be deleted here.
  panel = (await fake.call("GET", "/chats/:chatId/state")).payload;
  const wardrobe = panel.people[0].wardrobe;
  wardrobe.outfits.find((outfit) => outfit.name === "Pyjamas").name = "Sleepwear";
  for (const outfit of wardrobe.outfits) outfit.isDefault = outfit.name === "Gym";
  wardrobe.outfits = wardrobe.outfits.filter((outfit) => outfit.name !== "Work clothes");
  wardrobe.outfits.push({ id: "w-date01", name: "Date night", slots: { top: ["Red dress"] }, isDefault: false });
  const saved = await fake.call("PUT", "/chats/:chatId/wardrobe", { characterId: "mira1", wardrobe });
  assert.equal(saved.status, 200);
  const names = card.cards.get("mira1").filter((item) => item.kind === "outfit").map((item) => [item.name, item.default === true]);
  assert.deepEqual(names, [["Work clothes", false], ["Sleepwear", false], ["Gym", true], ["Date night", false]]);
  assert.deepEqual(saved.payload.people[0].wardrobe.outfits.map((outfit) => outfit.name), ["Work clothes", "Sleepwear", "Gym", "Date night"]);

  // The panel's Wear puts the card outfit on in this chat; pictures come from the card.
  const work = saved.payload.people[0].wardrobe.outfits[0];
  await fake.call("POST", "/chats/:chatId/wear", { key: "char:mira1", outfitId: work.id });
  assert.deepEqual(card.calls.at(-1), ["setActive", "mira1", "work"]);
  const pictured = await fake.call("GET", "/chats/:chatId/wardrobe-picture", undefined, { characterId: "mira1", itemId: "pyj", index: "0" });
  assert.equal(pictured.payload.dataUrl, "data:image/png;base64,AAAA");

  // With following turned off, the story changes the slots but not the card.
  await fake.call("PUT", "/chats/:chatId/settings", { off: panel.settings.off, followCardOutfit: false });
  const quiet = card.calls.length;
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify({ people: { c1: { wear: "Sleepwear" } } }) } } });
  assert.equal(card.calls.length, quiet);
});
