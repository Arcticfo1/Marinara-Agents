// Run with: node --test tests/modern-character-tracker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  agentContext,
  applyAgentResult,
  applyPersonUpdates,
  buildRoster,
  cardItemFields,
  cardWardrobeView,
  currentAnchor,
  emptyMemory,
  keepChoices,
  mentionedPeople,
  mergeMemory,
  normalizeRows,
  normalizeSettings,
  normalizeWardrobe,
  npcKey,
  offRowsFor,
  outfitOf,
  parsePiece,
  promptBlock,
  resolveState,
  settleOutfit,
  settleRows,
  syncCardWardrobe,
  wardrobeContext,
  wearInRows,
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
  const forms = new Map();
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
      const form = list.find((item) => item.id === forms.get(`${chatId}:${id}`));
      return { outfit: outfit ? structuredClone(outfit) : null, form: form ? structuredClone(form) : null, ...(outfit && !pick ? { outfitIsDefault: true } : {}) };
    },
    async setActive(id, { chatId, outfitId, formId }) {
      if (outfitId !== undefined) {
        calls.push(["setActive", id, outfitId]);
        picks.set(`${chatId}:${id}`, outfitId);
      }
      if (formId !== undefined) {
        calls.push(["setForm", id, formId]);
        forms.set(`${chatId}:${id}`, formId);
      }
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
  return { host, cards, picks, forms, calls };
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
  assert.equal(closet.outfits["Work clothes"], "Navy blazer, white blouse", "one line per outfit: the card's summary");
  assert.equal(closet.outfits.Pyjamas, "Blue flannel pyjamas and fluffy slippers.", "or the start of its text");
  assert.equal(closet.outfits.Gym, "Sports top; Trainers");
  assert.equal(closet.cardWears, "Work clothes");
  assert.equal(closet.forms.Wolf, "Grey wolf");
  assert.match(prepared.here.c1.previousOutfit, /navy blazer/u, "the card's worn outfit fills an empty outfit");

  // The story puts the pyjamas on: the card wears them too, and their whole text stands until the next turn sorts it.
  const finalize = (change) => fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify({ people: { c1: change } }) } } });
  await finalize({ wear: "Pyjamas" });
  assert.deepEqual(card.calls.at(-1), ["setActive", "mira1", "pyj"]);
  let panel = (await fake.call("GET", "/chats/:chatId/state")).payload;
  assert.equal(panel.people[0].rows.find((row) => row.id === "outfit").value, "Blue flannel pyjamas and fluffy slippers.");
  assert.equal((await fake.service.prepareContext({ agent, context: input })).here.c1.previousOutfit, "Blue flannel pyjamas and fluffy slippers.");
  // Sorted, the slots become the outfit's saved pieces.
  await finalize({ outfit: { top: ["Blue flannel pyjama top"], bottom: ["Blue flannel pyjama bottoms"], footwear: ["Fluffy slippers"] } });
  panel = (await fake.call("GET", "/chats/:chatId/state")).payload;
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

const CELESTE =
  "Celeste wears an opaque ivory blouse tucked in at the waist, the top two buttons undone and the sleeves folded back to mid-forearm. Her black pencil skirt is high-waisted, cut close over her hips, and ends at the knee, with a short slit at the back. Her sheer black stockings have lace tops that stay hidden under the hem, and her black block heels are low enough for cobblestones. Underneath she has on an ivory lace bra and matching panties, picked so nothing shows through the blouse.";

test("a long card outfit reaches the agent whole, and long pieces are kept whole", () => {
  const item = { id: "work", name: "Work", kind: "outfit", description: CELESTE, summary: "", pictures: [], default: true };
  const { wardrobe } = syncCardWardrobe({ outfits: [], pieces: [] }, [item], () => "w-work01");
  const view = cardWardrobeView(wardrobe, [item], { outfit: item, form: null, outfitIsDefault: true });
  assert.equal(view.wornText, CELESTE);
  const roster = buildRoster({ cards: [{ id: "c", name: "Celeste" }] });
  const wardrobes = new Map([["c", view]]);
  const context = agentContext(roster, { wardrobes });
  assert.equal(context.here.c1.previousOutfit, CELESTE);
  const line = context.here.c1.wardrobe.outfits.Work;
  assert.ok(line.length <= 120 && CELESTE.startsWith(line.slice(0, -1)), "the list has one line per outfit");

  const blouse = "Opaque ivory blouse, tucked in at the waist, top two buttons undone, sleeves folded back to mid-forearm";
  assert.equal(parsePiece(blouse).item, blouse);

  // Kept as one line when the agent writes nothing, and longer than an ordinary row may be.
  const idle = applyAgentResult(roster, {}, { wardrobes }).people[0].rows.find((row) => row.id === "outfit");
  assert.equal(idle.value, CELESTE);
});

test("a full wardrobe stays small: one line per outfit, sorted or not", () => {
  const items = Array.from({ length: 20 }, (_, index) => ({ id: `o${index}`, name: `Outfit ${index}`, kind: "outfit", description: CELESTE.repeat(2), summary: index % 2 ? "Ivory blouse, black skirt" : "", pictures: [] }));
  let next = 0;
  const { wardrobe } = syncCardWardrobe({ outfits: [], pieces: [] }, items, () => `w-${String((next += 1)).padStart(4, "0")}`);
  const { outfits } = wardrobeContext(cardWardrobeView(wardrobe, items, { outfit: null, form: null }));
  assert.equal(Object.keys(outfits).length, 20);
  assert.equal(outfits["Outfit 1"], "Ivory blouse, black skirt");
  assert.ok(JSON.stringify(outfits).length < 2500);
  const long = normalizeWardrobe({ outfits: [{ id: "w-long01", name: "Long", slots: { top: ["Opaque ivory blouse, ".repeat(6)], bottom: ["Black skirt, ".repeat(8)] } }] });
  assert.ok(wardrobeContext(long).outfits.Long.length <= 120);
});

test("putting on an unsorted outfit keeps its text when accessories or a left coat are listed", () => {
  const outfit = { id: "w-work01", name: "Work", slots: {}, text: CELESTE, cardItemId: "work" };
  const rows = [
    { id: "outfit", slots: { outerwear: { pieces: ["Navy coat [off: on the peg]"] }, top: { pieces: ["Tee"] }, underwear: { pieces: ["Blue briefs"], locked: true }, accessories: { pieces: ["Glasses"] } } },
  ];
  const row = wearInRows(normalizeRows(rows), outfit).find((entry) => entry.id === "outfit");
  assert.ok(row.previous.startsWith(CELESTE));
  assert.match(row.previous, /Also: Glasses\. Off: Navy coat \(on the peg\)$/u);
  assert.equal(row.slots.top.pieces.length, 0);
  assert.equal(row.slots.underwear.pieces[0].item, "Blue briefs", "a locked slot stays");
  // Sorting it into slots drops the text.
  const sorted = applyPersonUpdates([row], { outfit: { top: ["Ivory blouse"], bottom: ["Black pencil skirt"] } }).rows.find((entry) => entry.id === "outfit");
  assert.equal(sorted.previous, "");
});

test("a reply that sorts only one piece of a long outfit doesn't lose the rest", () => {
  const start = normalizeRows([{ id: "outfit", slots: {}, previous: CELESTE }]);
  const once = applyPersonUpdates(start, { outfit: { top: ["Ivory blouse [open]"] } });
  const kept = once.rows.find((row) => row.id === "outfit");
  assert.equal(kept.value, `${CELESTE} Now: Ivory blouse (open)`);
  assert.equal(once.learned, null);
  // It is asked once more, then the slots count.
  const again = applyPersonUpdates(once.rows, { outfit: { top: ["Ivory blouse [open]"] } }).rows.find((row) => row.id === "outfit");
  assert.equal(again.value, "Ivory blouse (open)");
  // A text that names one thing is sorted at once.
  const dress = normalizeRows([{ id: "outfit", slots: {}, previous: "A long red dress." }]);
  assert.equal(applyPersonUpdates(dress, { outfit: { top: ["Long red dress"] } }).rows.find((row) => row.id === "outfit").value, "Long red dress");
});

test("wearing an outfit by its line fills in its own pieces, and keeps what the story left behind", () => {
  const wardrobe = normalizeWardrobe({ outfits: [{ id: "w-gym001", name: "Gym", slots: { top: ["Grey sports bra"], bottom: ["Black leggings"], footwear: ["White trainers"] } }] });
  const rows = normalizeRows([{ id: "outfit", slots: { outerwear: { pieces: ["Denim jacket"] }, top: { pieces: ["Tee"] }, footwear: { pieces: ["Brown boots"] } } }]);
  const wear = (outfit) => applyPersonUpdates(rows, { wear: "Gym", outfit }, { wardrobe }).rows.find((row) => row.id === "outfit").value;
  assert.equal(wear({}), "Grey sports bra; Black leggings; White trainers");
  assert.equal(wear({ footwear: ["Brown boots [off: by the door]"] }), "Grey sports bra; Black leggings; White trainers. Off: Brown boots (by the door)");
  assert.equal(wear({ top: ["Sports bra"], bottom: ["Leggings"] }), "Grey sports bra; Black leggings; White trainers", "a vaguer name doesn't replace the piece");
  assert.equal(wear({ outerwear: ["Denim jacket"] }), "Denim jacket; Grey sports bra; Black leggings; White trainers", "kept on over it");
  assert.equal(wear({ footwear: ["Red running shoes"] }), "Grey sports bra; Black leggings; Red running shoes", "a different piece wins");
});

test("wearing an outfit nobody sorted yet: its text goes on, then its pieces are saved only when they are its own", () => {
  const item = { id: "gym", name: "Gym", kind: "outfit", description: "Grey sports bra, black leggings and white trainers.", summary: "Gym clothes", pictures: [] };
  const { wardrobe: synced } = syncCardWardrobe({ outfits: [], pieces: [] }, [item], () => "w-gym001");
  const wardrobe = cardWardrobeView(synced, [item], { outfit: null, form: null });
  const rows = normalizeRows([{ id: "outfit", slots: { outerwear: { pieces: ["Denim jacket"] }, top: { pieces: ["Tee"] }, footwear: { pieces: ["Brown boots"] } } }]);
  const put = applyPersonUpdates(rows, { wear: "Gym", outfit: { top: ["Sports bra"], outerwear: ["Denim jacket"], footwear: ["Brown boots [off: by the door]"] } }, { wardrobe });
  assert.equal(put.rows.find((row) => row.id === "outfit").value, `${item.description} Also: Denim jacket. Off: Brown boots (by the door)`);
  assert.equal(put.learned, null, "nothing to save before it is sorted");

  const slots = { outerwear: ["Denim jacket"], top: ["Grey sports bra"], bottom: ["Black leggings"], footwear: ["White trainers", "Brown boots [off: by the door]"] };
  const sorted = applyPersonUpdates(put.rows, { outfit: slots }, { wardrobe });
  assert.equal(sorted.rows.find((row) => row.id === "outfit").value, "Denim jacket; Grey sports bra; Black leggings; White trainers. Off: Brown boots (by the door)");
  assert.equal(sorted.learned.outfitId, "w-gym001");
  assert.deepEqual(Object.values(sorted.learned.slots).flat().map((piece) => piece.item), ["Grey sports bra", "Black leggings", "White trainers"]);

  // She stepped out of the shower on that same turn: a towel isn't part of the gym clothes.
  assert.equal(applyPersonUpdates(put.rows, { outfit: { top: ["Towel"], bottom: ["Black leggings [off: on the floor]"] } }, { wardrobe }).learned, null);
});

test("server: the story changes a card's form, and swipes put it back", async () => {
  const card = fakeCardWardrobe({
    mira1: [
      { id: "work", name: "Work clothes", kind: "outfit", description: "A navy blazer.", summary: "", pictures: [], default: true },
      { id: "wolf", name: "Wolf", kind: "form", description: "A grey wolf.", summary: "Grey wolf", pictures: [] },
      { id: "cat", name: "Cat", kind: "form", description: "A black cat.", summary: "", pictures: [] },
    ],
  });
  const fake = fakeRuntime({ wardrobe: card.host });
  await activate(fake.context);
  const agent = { type: "modern-character-tracker" };
  const input = { chatId: "chat1", chatMode: "roleplay", characters: [{ id: "mira1", name: "Mira" }], gameState: { presentCharacters: [{ characterId: "mira1", name: "Mira" }] } };
  const meta = { enableAgents: true, activeAgentIds: ["modern-character-tracker"] };
  const turn = (change) => fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify(change ? { people: { c1: change } } : {}) } } });
  const forms = () => card.calls.filter(([name]) => name === "setForm").map(([, , id]) => id);
  const nextPrompt = () => fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: meta });

  const prepared = await fake.service.prepareContext({ agent, context: input });
  assert.equal(prepared.here.c1.wardrobe.currentForm, "none");
  await turn(null);
  assert.deepEqual(forms(), [], "no change, no switch");

  fake.messages.push(msg("u2", "user", 0, "The moon rose."), msg("a2", "assistant", 0, "Mira became a wolf."));
  await turn({ form: "Bear" });
  assert.deepEqual(forms(), [], "a form the card doesn't have is ignored");
  await turn({ form: "wolf" });
  assert.deepEqual(forms(), ["wolf"]);
  assert.equal(card.picks.size, 0, "the outfit is left alone");
  assert.equal((await fake.service.prepareContext({ agent, context: input })).here.c1.wardrobe.currentForm, "Wolf");
  await nextPrompt();
  assert.deepEqual(forms(), ["wolf"], "the reply's own form needs no change");

  // A new swipe starts from the reply before it, when she was herself.
  fake.messages[3].activeSwipeIndex = 1;
  await nextPrompt();
  assert.deepEqual(forms(), ["wolf", null]);
  await turn({ activity: "Still human" });
  fake.messages[3].activeSwipeIndex = 0;
  await nextPrompt();
  assert.deepEqual(forms(), ["wolf", null, "wolf"]);

  // The story changes her back.
  fake.messages.push(msg("u3", "user", 0, "Dawn."), msg("a3", "assistant", 0, "She was herself again."));
  await turn({ form: null });
  assert.deepEqual(forms(), ["wolf", null, "wolf", null]);

  // A form picked by hand is left alone by swipes, and the next reply starts from it.
  card.forms.set("chat1:mira1", "cat");
  fake.messages.push(msg("u4", "user", 0, "Hm."), msg("a4", "assistant", 0, "Mrow."));
  await nextPrompt();
  await turn({ activity: "On the windowsill" });
  await nextPrompt();
  assert.equal(forms().length, 4);

  // The panel changes forms too, and refuses one the card doesn't have.
  const changed = await fake.call("POST", "/chats/:chatId/form", { key: "char:mira1", formId: "wolf" });
  assert.equal(changed.payload.people[0].wardrobe.formId, "wolf");
  assert.equal((await fake.call("POST", "/chats/:chatId/form", { key: "char:mira1", formId: "bear" })).status, 404);
  const back = await fake.call("POST", "/chats/:chatId/form", { key: "char:mira1", formId: null });
  assert.equal(back.payload.people[0].wardrobe.formId, "");

  // With following off, the story leaves the card alone.
  await fake.call("PUT", "/chats/:chatId/settings", { off: back.payload.settings.off, followCardOutfit: false });
  const quiet = card.calls.length;
  await turn({ form: "Wolf" });
  assert.equal(card.calls.length, quiet);
});

test("saved pieces go stale when the card's text changes, or when a long one was sorted from a cut text", () => {
  const item = { id: "work", name: "Work", kind: "outfit", description: "Ivory blouse and a black skirt.", summary: "", pictures: [] };
  const sync = (outfit, entry) => syncCardWardrobe({ outfits: [outfit], pieces: [] }, [entry], () => "w-new001").wardrobe.outfits[0];
  const old = { id: "w-work01", name: "Work", slots: { top: ["Ivory blouse"] }, cardItemId: "work" };
  const kept = sync(old, item);
  assert.equal(kept.slots.top[0].item, "Ivory blouse", "a short one from before is kept");
  assert.deepEqual(sync(kept, item), kept, "and stays");
  assert.deepEqual(sync(kept, { ...item, description: "A red dress." }).slots, {}, "edited on the card: sort it again");
  assert.deepEqual(sync(old, { ...item, description: CELESTE }).slots, {}, "sorted from a cut description: sort it again");
  const long = { ...old, slots: { top: ["Opaque ivory blouse, ".repeat(6)], bottom: ["Black pencil skirt, ".repeat(7)], footwear: ["Black block heels, ".repeat(7)] } };
  const own = cardItemFields(normalizeWardrobe({ outfits: [long] }).outfits[0]).description;
  assert.ok(own.length > 300);
  assert.equal(sync(long, { ...item, description: own }).slots.top.length, 1, "text the tracker wrote matches its pieces");
});

const SUIT = { id: "w-work01", name: "Work", slots: { outerwear: ["Charcoal suit jacket"], top: ["White shirt / Light blue shirt"], bottom: ["Charcoal suit trousers"], footwear: ["Black oxfords"], accessories: ["Burgundy tie / Navy tie / No tie"] } };
const GYM = { id: "w-gym001", name: "Gym", slots: { top: ["Grey T-shirt"], bottom: ["Black shorts"], footwear: ["Trainers"] } };
const worn = (rows) => rows.find((row) => row.id === "outfit").value;
const first = () => 0;
const last = () => 0.999;
const dress = (rows, updates, wardrobe, random) => applyPersonUpdates(rows, updates, { wardrobe, random });
const noted = (wardrobe, { learned }) => normalizeWardrobe({ ...wardrobe, outfits: wardrobe.outfits.map((entry) => (entry.id === learned?.outfitId ? { ...entry, ...learned, id: entry.id } : entry)) });

test("an outfit with choices picks one of each, keeps it while worn, and picks another next time", () => {
  let wardrobe = normalizeWardrobe({ outfits: [SUIT, GYM] });
  let result = dress(normalizeRows([{ id: "outfit", slots: { accessories: { pieces: ["Glasses"] } } }]), { wear: "Work" }, wardrobe, first);
  assert.equal(worn(result.rows), "Charcoal suit jacket; White shirt; Charcoal suit trousers; Black oxfords; Burgundy tie; Glasses");
  assert.deepEqual(result.learned.picked, ["White shirt", "Burgundy tie"]);
  wardrobe = noted(wardrobe, result);
  assert.deepEqual(wardrobe.outfits[0].picked, ["White shirt", "Burgundy tie"]);
  assert.equal(wardrobe.outfits[0].slots.top[0].item, "White shirt / Light blue shirt", "the outfit keeps its options");

  // Already on: naming it again changes nothing.
  result = dress(result.rows, { wear: "Work" }, wardrobe, last);
  assert.match(worn(result.rows), /; White shirt; .*Burgundy tie/u);

  // Off to the gym: the tie belongs to the suit and goes, the glasses stay.
  result = dress(result.rows, { wear: "Gym" }, wardrobe, first);
  assert.equal(worn(result.rows), "Grey T-shirt; Black shorts; Trainers; Glasses");
  result = dress(result.rows, { wear: "Work" }, wardrobe, first);
  assert.equal(worn(result.rows), "Charcoal suit jacket; Light blue shirt; Charcoal suit trousers; Black oxfords; Navy tie; Glasses", "not the last pick");
});

test("the story decides a choice it names, and 'No tie' means no tie", () => {
  const wardrobe = normalizeWardrobe({ outfits: [SUIT, GYM] });
  const named = dress([], { wear: "Work", outfit: { top: ["Light blue shirt"], accessories: ["Navy silk tie"] } }, wardrobe, first);
  assert.match(worn(named.rows), /; Light blue shirt; .*; Navy (?:silk )?tie$/u);
  const bare = dress([], { wear: "Work" }, wardrobe, last);
  assert.equal(worn(bare.rows), "Charcoal suit jacket; Light blue shirt; Charcoal suit trousers; Black oxfords");
  assert.deepEqual(bare.learned.picked, ["Light blue shirt", "No tie"]);
  // Named again while it is on: still no tie.
  assert.equal(worn(dress(bare.rows, { wear: "Work" }, noted(wardrobe, bare), first).rows), worn(bare.rows));
});

test("pressing Wear again takes another pick and doesn't stack ties", () => {
  const wardrobe = normalizeWardrobe({ outfits: [{ ...SUIT, picked: ["White shirt", "Burgundy tie"] }, GYM] });
  const rows = dress([], { wear: "Work", outfit: { top: ["White shirt"], accessories: ["Burgundy tie"] } }, wardrobe, first).rows;
  const slots = rows.find((row) => row.id === "outfit").slots;
  const settled = settleOutfit(wardrobe.outfits[0], slots, { again: true, random: first });
  assert.deepEqual(settled.picked, ["Light blue shirt", "Navy tie"]);
  assert.equal(worn(wearInRows(rows, settled.outfit, wardrobe)), "Charcoal suit jacket; Light blue shirt; Charcoal suit trousers; Black oxfords; Navy tie");
});

test("options in a card's text become a choice; a first pick is never saved in their place", () => {
  const item = { id: "suit", name: "Work", kind: "outfit", description: "Charcoal suit with a white or light blue shirt, black oxfords, and one of three ties: burgundy, navy or forest green.", summary: "Charcoal suit", pictures: [] };
  const { wardrobe: synced } = syncCardWardrobe({ outfits: [], pieces: [] }, [item], () => "w-work01");
  const wardrobe = cardWardrobeView(synced, [item], { outfit: null, form: null });
  const put = dress([], { wear: "Work" }, wardrobe, first);
  assert.equal(worn(put.rows), item.description);
  const suit = { outerwear: ["Charcoal suit jacket"], bottom: ["Charcoal suit trousers"], footwear: ["Black oxfords"] };
  const sorted = dress(put.rows, { outfit: { ...suit, top: ["White shirt / Light blue shirt"], accessories: ["Burgundy tie / Navy tie / Forest green tie"] } }, wardrobe, last);
  assert.equal(worn(sorted.rows), "Charcoal suit jacket; Light blue shirt; Charcoal suit trousers; Black oxfords; Forest green tie");
  assert.equal(sorted.learned.slots.top[0].item, "White shirt / Light blue shirt");
  assert.deepEqual(sorted.learned.picked, ["Light blue shirt", "Forest green tie"]);
  // The model wrote one shirt and one tie: they are worn, but not saved as the outfit.
  const flat = dress(put.rows, { outfit: { ...suit, top: ["White shirt"], accessories: ["Navy tie"] } }, wardrobe, first);
  assert.match(worn(flat.rows), /White shirt.*Navy tie/u);
  assert.equal(flat.learned, null);
  // "either side" and "or so" are not choices.
  const plain = { ...item, description: "A black skirt with a slit on either side, an inch or so above the knee, and a white blouse." };
  const other = cardWardrobeView(syncCardWardrobe({ outfits: [], pieces: [] }, [plain], () => "w-work01").wardrobe, [plain], { outfit: null, form: null });
  const skirt = dress(dress([], { wear: "Work" }, other, first).rows, { outfit: { top: ["White blouse"], bottom: ["Black skirt"] } }, other, first);
  assert.deepEqual(Object.keys(skirt.learned.slots), ["top", "bottom"]);
});

test("saving what is worn over an outfit keeps its choices, unless the author wrote new ones", () => {
  const { outfits } = normalizeWardrobe({ outfits: [{ ...SUIT, picked: ["White shirt", "No tie"] }] });
  const items = (slots) => Object.fromEntries(Object.entries(normalizeWardrobe({ outfits: [{ ...SUIT, slots }] }).outfits[0].slots).map(([id, pieces]) => [id, pieces.map((piece) => piece.item)]));
  const kept = items(keepChoices(outfits[0], { top: [{ item: "White shirt" }], footwear: [{ item: "Brown brogues" }] }));
  assert.deepEqual(kept, { top: ["White shirt / Light blue shirt"], footwear: ["Brown brogues"], accessories: ["Burgundy tie / Navy tie / No tie"] });
  const rewritten = items(keepChoices(outfits[0], { top: [{ item: "White shirt / Black shirt" }], accessories: [{ item: "Red scarf" }, { item: "Navy tie / Green tie" }] }));
  assert.deepEqual(rewritten, { top: ["White shirt / Black shirt"], accessories: ["Red scarf", "Navy tie / Green tie"] });
});

test("a choice typed into what is worn is settled for the main model; a slash without spaces is one piece", () => {
  const rows = normalizeRows([{ id: "outfit", slots: { top: { pieces: ["White shirt / Light blue shirt"], locked: true }, accessories: { pieces: ["Black/white scarf"] } } }]);
  const settled = settleRows(rows, last);
  assert.equal(worn(settled), "Light blue shirt; Black/white scarf");
  assert.equal(settled.find((row) => row.id === "outfit").slots.top.locked, true);
  assert.equal(settleRows(settled, first), settled, "settled once, then left alone");
});

test("server: a card outfit with choices keeps them through the story, Wear and a save from the panel", async () => {
  const items = [
    { id: "suit", name: "Work", kind: "outfit", description: "Charcoal suit with a white or light blue shirt and a burgundy or navy tie.", summary: "Charcoal suit", pictures: [] },
    { id: "gym", name: "Gym", kind: "outfit", description: "Grey T-shirt and black shorts.", summary: "", pictures: [], default: true },
  ];
  const card = fakeCardWardrobe({ mira1: items });
  const fake = fakeRuntime({ wardrobe: card.host });
  await activate(fake.context);
  const input = { chatId: "chat1", chatMode: "roleplay", characters: [{ id: "mira1", name: "Mira" }], gameState: { presentCharacters: [{ characterId: "mira1", name: "Mira" }] } };
  const finalize = (change) => fake.service.finalizeResult({ agent: { type: "modern-character-tracker" }, context: input, result: { success: true, data: { text: JSON.stringify({ people: { c1: change } }) } } });
  const outfitRow = (payload) => payload.people[0].rows.find((row) => row.id === "outfit");
  const saved = (payload, name) => payload.people[0].wardrobe.outfits.find((outfit) => outfit.name === name);
  const state = async () => (await fake.call("GET", "/chats/:chatId/state")).payload;
  const block = async () => (await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: { enableAgents: true, activeAgentIds: ["modern-character-tracker"] } })) ?? "";
  const other = (item) => ({ "White shirt": "Light blue shirt", "Light blue shirt": "White shirt", "Burgundy tie": "Navy tie", "Navy tie": "Burgundy tie" })[item];
  const picks = (payload) => [outfitRow(payload).slots.top.pieces, outfitRow(payload).slots.accessories.pieces].map((pieces) => (assert.equal(pieces.length, 1), pieces[0].item));

  await finalize({ outfit: { top: ["Grey T-shirt"], bottom: ["Black shorts"] } });
  await finalize({ wear: "Work" });
  await finalize({ outfit: { outerwear: ["Charcoal suit jacket"], top: ["White shirt / Light blue shirt"], bottom: ["Charcoal suit trousers"], accessories: ["Burgundy tie / Navy tie"] } });
  let panel = await state();
  const day1 = picks(panel);
  assert.ok(day1.every((item) => other(item)), `one of each: ${day1}`);
  assert.equal(saved(panel, "Work").slots.top[0].item, "White shirt / Light blue shirt", "the outfit keeps its options");
  const text = await block();
  for (const item of day1) assert.ok(text.includes(item) && !text.includes(other(item)), "the main model reads the pick, not the options");

  // Changed, then dressed for work again: the other shirt and tie, at once.
  await finalize({ wear: "Gym" });
  assert.doesNotMatch(outfitRow(await state()).value, /tie/u);
  await finalize({ wear: "Work" });
  const day2 = picks(await state());
  assert.deepEqual(day2, day1.map(other));

  // Wear in the panel asks for another pick.
  const again = await fake.call("POST", "/chats/:chatId/wear", { key: "char:mira1", outfitId: saved(panel, "Work").id });
  assert.equal(again.status, 200);
  assert.deepEqual(picks(again.payload), day1);

  // Saving what is worn over the outfit keeps the options, on the card too.
  const wardrobe = again.payload.people[0].wardrobe;
  const work = wardrobe.outfits.find((outfit) => outfit.name === "Work");
  work.slots = { ...work.slots, top: [{ item: day1[0] }], footwear: [{ item: "Black oxfords" }] };
  const put = await fake.call("PUT", "/chats/:chatId/wardrobe", { characterId: "mira1", wardrobe });
  assert.equal(put.status, 200);
  assert.equal(saved(put.payload, "Work").slots.top[0].item, "White shirt / Light blue shirt");
  assert.equal(saved(put.payload, "Work").slots.footwear[0].item, "Black oxfords");
  assert.match(card.cards.get("mira1").find((item) => item.id === "suit").description, /White shirt \/ Light blue shirt/u);

  // A choice typed into what is worn is settled before the main model reads it, once.
  const rows = put.payload.people[0].rows;
  rows.find((row) => row.id === "outfit").slots.accessories = { pieces: ["Grey fedora / Brown trilby"] };
  assert.equal((await fake.call("PUT", "/chats/:chatId/person", { key: "char:mira1", rows })).status, 200);
  const hat = (value) => ["Grey fedora", "Brown trilby"].filter((item) => value.includes(item));
  const hats = [hat(await block()), hat(await block()), hat(outfitRow(await state()).value)];
  assert.equal(hats[0].length, 1);
  assert.deepEqual(hats, [hats[0], hats[0], hats[0]]);
});

test("pieces that share a colour and fabric but not the garment are never taken for each other", () => {
  const wardrobe = normalizeWardrobe({ outfits: [
    { id: "w-winter1", name: "Winter", slots: { outerwear: ["Black wool coat"], accessories: ["Black leather belt", "Black leather gloves / Brown wool gloves"] } },
    { id: "w-office1", name: "Office", slots: { top: ["White cotton shirt"], accessories: ["Black leather belt", "Navy tie"] } },
    { id: "w-dinner1", name: "Dinner", slots: { top: ["Long red silk dress"], footwear: ["Black heels"] } },
  ] });
  assert.equal(worn(dress([], { wear: "Winter" }, wardrobe, first).rows), "Black wool coat; Black leather belt; Black leather gloves");
  assert.equal(worn(dress([], { wear: "Winter" }, wardrobe, last).rows), "Black wool coat; Black leather belt; Brown wool gloves");
  // Named along with the outfit: gloves join the belt, another tie takes the tie's place.
  const office = (accessories) => dress([], { wear: "Office", outfit: accessories ? { accessories } : {} }, wardrobe, first).rows;
  assert.equal(worn(office(["Black leather gloves"])), "White cotton shirt; Black leather belt; Navy tie; Black leather gloves");
  assert.equal(worn(office(["Red bow tie"])), "White cotton shirt; Black leather belt; Red bow tie");
  assert.equal(worn(office(["Leather belt"])), "White cotton shirt; Black leather belt; Navy tie", "a vaguer name adds nothing");
  // Changing: the belt and tie go with the outfit, the watch stays.
  const watch = dress(office(), { outfit: { accessories: ["Black leather belt", "Navy tie", "Black leather watch"] } }, wardrobe, first).rows;
  assert.equal(worn(dress(watch, { wear: "Dinner" }, wardrobe, first).rows), "Long red silk dress; Black heels; Black leather watch");
  // Two suits that differ only in the tie: the one that was on takes its own tie along.
  const suit = { outerwear: ["Charcoal suit jacket"], top: ["White shirt"], bottom: ["Charcoal suit trousers"], footwear: ["Black oxfords"] };
  const suits = normalizeWardrobe({ outfits: [
    { id: "w-suit001", name: "Suit 1", slots: { ...suit, accessories: ["Navy tie"] } },
    { id: "w-suit002", name: "Suit 2", slots: { ...suit, accessories: ["Burgundy tie"] } },
    GYM,
  ] });
  assert.equal(worn(dress(dress([], { wear: "Suit 2" }, suits, first).rows, { wear: "Gym" }, suits, first).rows), "Grey T-shirt; Black shorts; Trainers");
});
