// Run with: node --test tests/modern-persona-tracker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  agentContext,
  applyAgentUpdates,
  composeOutfit,
  currentAnchor,
  normalizeRows,
  normalizeWardrobe,
  parsePiece,
  promptBlock,
  resolveRows,
  wearOutfit,
  writeRows,
} from "../packages/modern-persona-tracker/core.mjs";

const msg = (id, role, activeSwipeIndex = 0) => ({ id, role, activeSwipeIndex });

test("a new swipe starts from the reply before it, not from the swipe it replaced", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant")];
  const dressed = applyAgentUpdates([], { outfit: { outerwear: ["Coat"], bottom: ["Jeans"] } }).rows;
  let doc = writeRows({}, currentAnchor(messages), dressed, messages);
  messages = [...messages, msg("u2", "user"), msg("a2", "assistant", 0)];
  const swipe0 = applyAgentUpdates(resolveRows(doc, messages).rows, { outfit: { outerwear: ["Coat [off: on hall peg]"] } });
  doc = writeRows(doc, currentAnchor(messages), swipe0.rows, messages);
  assert.equal(resolveRows(doc, messages).rows[0].value, "Jeans. Off: Coat (on hall peg)");

  messages = [...messages.slice(0, -1), msg("a2", "assistant", 1)];
  assert.equal(resolveRows(doc, messages).rows[0].value, "Coat; Jeans");
  assert.equal(resolveRows(doc, messages).anchor, "a1:0");
  messages = [...messages.slice(0, -1), msg("a2", "assistant", 0)];
  assert.equal(resolveRows(doc, messages).rows[0].value, "Jeans. Off: Coat (on hall peg)");
});

test("locked rows and author rows are never changed by the agent", () => {
  const rows = normalizeRows([
    { id: "condition", value: "Headache", locked: true },
    { id: "u-mood01", label: "Mood", value: "Guarded" },
  ]);
  const result = applyAgentUpdates(rows, { condition: "Fine", carrying: "Office keys", Mood: "Happy", "u-mood01": "x" });
  assert.equal(result.rows.find((r) => r.id === "condition").value, "Headache");
  assert.equal(result.rows.find((r) => r.id === "u-mood01").value, "Guarded");
  assert.equal(result.rows.find((r) => r.id === "carrying").value, "Office keys");
  assert.equal(result.changed, 1);
  assert.equal(result.skippedLocked, 1);
});

test("an empty result and 'Not established' create nothing", () => {
  assert.equal(applyAgentUpdates([], {}).rows.length, 0);
  assert.equal(applyAgentUpdates([], { activity: "Not established" }).rows.length, 0);
});

test("the prompt block skips empty and unknown rows and follows the wrap format", () => {
  const rows = normalizeRows([
    { id: "outfit", slots: { top: { pieces: ["White shirt"] }, bottom: { pieces: ["jeans"] } } },
    { id: "activity", value: "Not established" },
    { id: "u-money1", label: "Money", value: "" },
    { id: "u-mood01", label: "Mood", value: "Guarded" },
  ]);
  const xml = promptBlock(rows, { personaName: "Silvère", wrapFormat: "xml" });
  assert.match(xml, /^<persona_state>/);
  assert.match(xml, /Outfit: White shirt; jeans/);
  assert.match(xml, /Mood: Guarded/);
  assert.doesNotMatch(xml, /Doing right now|Money/);
  assert.match(promptBlock(rows, { wrapFormat: "markdown" }), /^## Persona state/);
  assert.equal(promptBlock(normalizeRows([{ id: "activity", value: "" }]), {}), null);
});

test("the agent context lists every agent row, locks and author rows", () => {
  const context = agentContext(
    normalizeRows([
      { id: "outfit", slots: { outerwear: { pieces: ["Coat [open]"], locked: true }, underwear: { off: true } } },
      { id: "carrying", value: "Keys", locked: true },
      { id: "u-notes1", label: "Notes", value: "Allergic to cats" },
    ]),
    "Mara",
  );
  assert.deepEqual(Object.keys(context.rows), ["outfit", "condition", "rest", "activity", "carrying", "messages"]);
  assert.deepEqual(context.rows.outfit.outerwear, ["Coat [open]"]);
  assert.equal("underwear" in context.rows.outfit, false);
  assert.equal(context.rows.messages, "Not established");
  assert.deepEqual(context.locked, ["outerwear", "carrying"]);
  assert.equal("previousOutfit" in context, false);
  assert.equal("wardrobe" in context, false);
  assert.deepEqual(context.authorRows, [{ label: "Notes", value: "Allergic to cats" }]);
});

test("row validation refuses bad ids, duplicates and oversize text, and fixes agent labels", () => {
  assert.throws(() => normalizeRows([{ id: "Mood", label: "Mood", value: "" }]), /not valid/);
  assert.throws(() => normalizeRows([{ id: "rest" }, { id: "rest" }]), /twice/);
  assert.throws(() => normalizeRows([{ id: "u-abcd", label: "X", value: "y".repeat(601) }]), /longer/);
  assert.equal(normalizeRows([{ id: "rest", label: "Food", value: "" }])[0].label, "Sleep & food");
});

test("writes drop anchors of deleted messages but keep base", () => {
  const messages = [msg("a1", "assistant")];
  let doc = writeRows({ states: { base: { rows: [] }, "gone:0": { rows: [] } } }, "a1:0", [], messages);
  assert.deepEqual(Object.keys(doc.states).sort(), ["a1:0", "base"]);
});

test("the manifest declares both slots the tracker window needs", async () => {
  // Marinara 2.5.3 only draws a package's tracker-window section when it also declares `roleplay-tracker`
  // (selectRoleplayTrackerPackages in RoleplayHUD.tsx). Without it the section never appears.
  const { readFile } = await import("node:fs/promises");
  const manifest = JSON.parse(await readFile(new URL("../packages/modern-persona-tracker/manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.contributions.slots.includes("roleplay-tracker"));
  assert.ok(manifest.contributions.slots.includes("tracker-panel"));
  const client = await readFile(new URL("../packages/modern-persona-tracker/client.js", import.meta.url), "utf8");
  assert.match(client, /view === "toolbar"/);
});

test("the panel always lists every tracker row, author rows after them", async () => {
  const { withAgentRows } = await import("../packages/modern-persona-tracker/core.mjs");
  const rows = withAgentRows(normalizeRows([
    { id: "u-mood01", label: "Mood", value: "Guarded" },
    { id: "activity", value: "Reading" },
  ]));
  assert.deepEqual(rows.map((r) => r.id), ["outfit", "condition", "rest", "activity", "carrying", "messages", "u-mood01"]);
  assert.equal(rows[0].value, "");
  assert.deepEqual(Object.keys(rows[0].slots), ["outerwear", "top", "bottom", "underwear", "legwear", "footwear", "accessories"]);
  assert.equal(promptBlock(rows, { personaName: "Ava" }).includes("Outfit"), false);
});

test("'Not established' clears a known row instead of storing the words", () => {
  const rows = normalizeRows([{ id: "activity", value: "At the desk" }]);
  const result = applyAgentUpdates(rows, { activity: "Not established" });
  assert.equal(result.rows[0].value, "");
  assert.equal(result.changed, 1);
});

test("the agent prompt grounds the outfit in the persona card and keeps pocket items in Carrying", async () => {
  const { readFile } = await import("node:fs/promises");
  const [agent] = JSON.parse(await readFile(new URL("../packages/modern-persona-tracker/agents.json", import.meta.url), "utf8"));
  assert.match(agent.defaultPromptTemplate, /use the outfit that <user_persona> describes/);
  assert.doesNotMatch(agent.defaultPromptTemplate, /"language"/);
  assert.match(agent.defaultPromptTemplate, /Never put a phone, keys, wallet, bag/);
  assert.doesNotMatch(agent.defaultPromptTemplate, /set identity, not the current outfit/);
  assert.equal(agent.defaultSettings.contextSources.persona, true);
});

test("a turned-off row is never filled, never sent and hidden from the agent", () => {
  const rows = normalizeRows([
    { id: "carrying", value: "Umbrella", off: true },
    { id: "messages", value: "Text from Mara" },
  ]);
  assert.equal(rows[0].value, "");
  const result = applyAgentUpdates(rows, { carrying: "Keys", messages: "Text from Mara about Friday" });
  assert.equal(result.rows.find((r) => r.id === "carrying").value, "");
  assert.equal(result.rows.find((r) => r.id === "messages").value, "Text from Mara about Friday");
  assert.equal("carrying" in agentContext(result.rows, "Ava").rows, false);
  assert.equal(promptBlock(result.rows, {}).includes("Carrying"), false);
  assert.equal(normalizeRows([{ id: "u-notes1", label: "Notes", value: "x", off: true }])[0].off, false);
  assert.throws(() => normalizeRows([{ id: "work", value: "x" }]));
});

test("a stored Speaking row from 0.1.x is dropped instead of failing validation", () => {
  const rows = normalizeRows([{ id: "language", value: "German" }, { id: "activity", value: "Reading" }]);
  assert.deepEqual(rows.map((r) => r.id), ["activity"]);
  assert.equal(applyAgentUpdates(rows, { language: "French" }).changed, 0);
});

test("pieces parse from compact text and objects, with state and where", () => {
  assert.deepEqual(parsePiece("Navy coat, wet [off: on the hall peg]"), { item: "Navy coat, wet", state: "off", where: "on the hall peg" });
  assert.deepEqual(parsePiece("White shirt [open]"), { item: "White shirt", state: "open", where: "" });
  assert.deepEqual(parsePiece({ item: "Jeans", state: "dancing", where: "x" }), { item: "Jeans", state: "on", where: "" });
  assert.deepEqual(parsePiece("Shirt [nonsense]"), { item: "Shirt [nonsense]", state: "on", where: "" });
  assert.equal(parsePiece("Not established"), null);
  assert.equal(parsePiece(""), null);
});

test("an old Outfit text waits as previous, stays readable to other packages, and goes once slots fill", () => {
  const rows = normalizeRows([{ id: "outfit", value: "Navy coat; jeans" }]);
  assert.equal(rows[0].previous, "Navy coat; jeans");
  assert.equal(rows[0].value, "Navy coat; jeans"); // Modern Intimacy Tracker reads `value`.
  assert.equal(agentContext(rows, "Ava").previousOutfit, "Navy coat; jeans");
  const sorted = applyAgentUpdates(rows, { outfit: { outerwear: ["Navy coat"], bottom: ["Jeans"] } }).rows;
  assert.equal(sorted[0].previous, "");
  assert.equal(sorted[0].value, "Navy coat; Jeans");
  // A saved row keeps its slots: its composed value is never mistaken for older text.
  const again = normalizeRows(JSON.parse(JSON.stringify(sorted)));
  assert.equal(again[0].previous, "");
  assert.deepEqual(again[0].slots.bottom.pieces, [{ item: "Jeans", state: "on", where: "" }]);
});

test("slot locks and turned-off slots hold against the agent; [] empties a slot", () => {
  const rows = normalizeRows([
    { id: "outfit", slots: { top: { pieces: ["Blouse"] }, underwear: { pieces: ["Black bra"], locked: true }, legwear: { off: true } } },
  ]);
  const result = applyAgentUpdates(rows, { outfit: { top: [], underwear: ["Nothing"], legwear: ["Tights"], footwear: ["Heels"], hat: ["Cap"] } });
  const slots = result.rows[0].slots;
  assert.deepEqual(slots.top.pieces, []);
  assert.deepEqual(slots.underwear.pieces, [{ item: "Black bra", state: "on", where: "" }]);
  assert.deepEqual(slots.legwear, { pieces: [], locked: false, off: true });
  assert.equal(slots.footwear.pieces[0].item, "Heels");
  assert.equal(result.skippedLocked, 1);
  assert.equal(result.changed, 1);
});

test("the composed outfit lists worn pieces with their state, then the ones left somewhere", () => {
  const { slots } = normalizeRows([
    {
      id: "outfit",
      slots: {
        outerwear: { pieces: ["Coat [off: on the chair]"] },
        top: { pieces: ["Shirt [open]"] },
        underwear: { pieces: ["Bra"], off: true },
        footwear: { pieces: ["Boots [half off]", "Socks [off]"] },
      },
    },
  ])[0];
  assert.equal(composeOutfit(slots), "Shirt (open); Boots (half off). Off: Coat (on the chair); Socks");
});

test("the wardrobe validates names, ids, defaults and slots", () => {
  const wardrobe = normalizeWardrobe({
    outfits: [
      { id: "w-work01", name: " Work ", slots: { top: ["Blouse [open]"], hat: ["Cap"] }, isDefault: true },
      { id: "w-gym001", name: "Gym", slots: {}, isDefault: true },
    ],
    pieces: [{ id: "w-scarf1", slot: "accessories", item: "Red scarf" }],
  });
  assert.equal(wardrobe.outfits[0].name, "Work");
  assert.deepEqual(wardrobe.outfits[0].slots, { top: [{ item: "Blouse", state: "on", where: "" }] });
  assert.deepEqual(wardrobe.outfits.map((o) => o.isDefault), [true, false]);
  assert.throws(() => normalizeWardrobe({ outfits: [{ id: "w-a1b2", name: "x" }, { id: "w-c3d4", name: "X" }] }), /Two saved outfits/);
  assert.throws(() => normalizeWardrobe({ outfits: [{ id: "bad", name: "x" }] }), /not valid/);
  assert.throws(() => normalizeWardrobe({ pieces: [{ id: "w-a1b2", slot: "hat", item: "Cap" }] }), /not valid/);
  assert.deepEqual(normalizeWardrobe(null), { schemaVersion: 1, outfits: [], pieces: [] });
});

test("wearing a saved outfit replaces worn pieces, keeps ones left somewhere, accessories and locked slots", () => {
  const wardrobe = normalizeWardrobe({
    outfits: [{ id: "w-sleep1", name: "Sleepwear", slots: { top: ["Pyjama top"], bottom: ["Pyjama trousers"] } }],
  });
  const { slots } = normalizeRows([
    {
      id: "outfit",
      slots: {
        outerwear: { pieces: ["Coat [off: on the peg]", "Scarf"] },
        top: { pieces: ["Shirt"] },
        underwear: { pieces: ["Bra"], locked: true },
        footwear: { pieces: ["Boots"] },
        accessories: { pieces: ["Watch"] },
      },
    },
  ])[0];
  const next = wearOutfit(slots, wardrobe.outfits[0]);
  assert.deepEqual(next.outerwear.pieces.map((p) => p.item), ["Coat"]);
  assert.deepEqual(next.top.pieces.map((p) => p.item), ["Pyjama top"]);
  assert.deepEqual(next.underwear.pieces.map((p) => p.item), ["Bra"]);
  assert.deepEqual(next.footwear.pieces, []);
  assert.deepEqual(next.accessories.pieces.map((p) => p.item), ["Watch"]);
  assert.deepEqual(slots.top.pieces.map((p) => p.item), ["Shirt"]); // Input untouched.
});

test("the agent can wear a saved outfit by name, then adjust it, and reads the wardrobe compactly", () => {
  const wardrobe = normalizeWardrobe({
    outfits: [{ id: "w-sleep1", name: "Sleepwear", slots: { top: ["Pyjama top"], footwear: ["Slippers"] }, isDefault: true }],
    pieces: [{ id: "w-scarf1", slot: "accessories", item: "Red scarf" }],
  });
  const rows = normalizeRows([{ id: "outfit", slots: { footwear: { pieces: ["Boots"] } } }]);
  assert.deepEqual(agentContext(rows, "Ava", wardrobe).wardrobe, {
    outfits: { Sleepwear: "top: Pyjama top; footwear: Slippers" },
    default: "Sleepwear",
    pieces: { accessories: ["Red scarf"] },
  });
  const result = applyAgentUpdates(rows, { wear: "sleepwear", outfit: { footwear: ["Slippers", "Boots [off: under the bed]"] } }, wardrobe);
  assert.equal(result.rows[0].value, "Pyjama top; Slippers. Off: Boots (under the bed)");
  assert.equal(applyAgentUpdates(rows, { wear: "Ballgown" }, wardrobe).changed, 0);
});

// ── Card wardrobes (Marinara 2.5.4), against a small fake of the package runtime ──

import { activate as activatePersona } from "../packages/modern-persona-tracker/server.mjs";

function fakePersonaRuntime(items) {
  const documents = new Map();
  const messages = [
    { id: "u1", role: "user", activeSwipeIndex: 0, content: "Hi." },
    { id: "a1", role: "assistant", activeSwipeIndex: 0, content: "Hello." },
  ];
  const chat = { id: "chat1", personaId: "ava", characterIds: ["mira1"], metadata: "{}" };
  const cards = new Map([["ava", structuredClone(items)]]);
  const picks = new Map();
  const calls = [];
  let next = 0;
  let service = null;
  let prompt = null;
  const routes = {};
  const wardrobe = {
    list: async (id) => structuredClone(cards.get(id) ?? []),
    async active(id) {
      const list = cards.get(id) ?? [];
      const pick = picks.get(id);
      const outfit = pick ? list.find((item) => item.id === pick) : list.find((item) => item.default);
      return { outfit: outfit ?? null, form: null, ...(outfit && !pick ? { outfitIsDefault: true } : {}) };
    },
    async setActive(id, { outfitId }) {
      calls.push(["setActive", id, outfitId]);
      picks.set(id, outfitId);
    },
    async addItem(id, item) {
      calls.push(["addItem", id, item.name]);
      const created = { id: `item${(next += 1)}`, name: item.name, kind: item.kind, description: item.description, summary: item.summary, pictures: [] };
      cards.get(id).push(created);
      return created;
    },
    async updateItem(id, itemId, changes) {
      calls.push(["updateItem", id, itemId, changes]);
      const item = cards.get(id).find((entry) => entry.id === itemId);
      Object.assign(item, changes.name ? { name: changes.name } : {});
      return item;
    },
    readPicture: async () => null,
  };
  const store = {
    getById: async (packageId, id) => structuredClone(documents.get(`${packageId}/${id}`) ?? null),
    async create(input) {
      documents.set(`${input.packageId}/${input.id}`, { ...structuredClone(input), revision: 1 });
      return true;
    },
    async update(input) {
      const key = `${input.packageId}/${input.id}`;
      const current = documents.get(key);
      if (!current || current.revision !== input.expectedRevision) return null;
      documents.set(key, { ...current, ...structuredClone(input), revision: current.revision + 1 });
      return true;
    },
  };
  const context = {
    package: { id: "modern-persona-tracker" },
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
        wardrobe,
        persistence: { documents: store, getChat: async (id) => (id === chat.id ? chat : null), listMessages: async () => messages, withChatLock: async (id, fn) => fn() },
        resources: { listPersonas: async () => [{ id: "ava", data: { name: "Ava" } }] },
      },
    },
  };
  const call = async (method, path, body) => {
    let status = 200;
    let payload = null;
    const reply = { status: (code) => ((status = code), reply), send: (value) => ((payload = value), reply) };
    await routes[`${method} ${path}`]({ params: { chatId: chat.id }, body }, reply);
    return { status, payload };
  };
  return { context, documents, messages, cards, picks, calls, call, get service() { return service; }, get prompt() { return prompt; } };
}

test("server: the persona card's wardrobe holds the saved outfits; the story and swipes switch it", async () => {
  const fake = fakePersonaRuntime([
    { id: "jeans", name: "Jeans and tee", kind: "outfit", description: "Blue jeans, a white tee and canvas sneakers.", summary: "", pictures: [], default: true },
    { id: "suit", name: "Suit", kind: "outfit", description: "A charcoal suit.", summary: "", pictures: [] },
  ]);
  fake.documents.set("modern-persona-tracker/modern-persona-tracker:wardrobe:ava", {
    id: "modern-persona-tracker:wardrobe:ava",
    kind: "modern-persona-tracker-wardrobe",
    revision: 1,
    data: { schemaVersion: 1, outfits: [{ id: "w-gym001", name: "Gym", slots: { top: ["Tank top"] } }], pieces: [] },
  });
  await activatePersona(fake.context);
  const agent = { type: "modern-persona-tracker" };
  const input = { chatId: "chat1", chatMode: "roleplay", persona: { name: "Ava" } };

  const prepared = await fake.service.prepareContext({ agent, context: input });
  assert.deepEqual(fake.calls[0], ["addItem", "ava", "Gym"], "the old outfit is copied onto the persona card");
  assert.deepEqual(Object.keys(prepared.wardrobe.outfits), ["Jeans and tee", "Suit", "Gym"]);
  assert.equal(prepared.wardrobe.cardWears, "Jeans and tee");
  assert.match(prepared.previousOutfit, /Blue jeans/u, "the card's worn outfit fills an empty outfit");

  const wearSuit = JSON.stringify({ wear: "Suit", outfit: { top: ["Charcoal suit jacket"], bottom: ["Charcoal suit trousers"] } });
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: wearSuit } } });
  assert.deepEqual(fake.calls.at(-1), ["setActive", "ava", "suit"]);
  let panel = (await fake.call("GET", "/chats/:chatId/rows")).payload;
  const suit = panel.wardrobe.outfits.find((outfit) => outfit.name === "Suit");
  assert.equal(suit.worn, true);
  assert.equal(suit.slots.top[0].item, "Charcoal suit jacket", "the slots it was sorted into are saved with it");

  // A second swipe wears the jeans; swiping back puts the suit back on the card.
  fake.messages[1].activeSwipeIndex = 1;
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify({ wear: "Jeans and tee" }) } } });
  assert.deepEqual(fake.calls.at(-1), ["setActive", "ava", "jeans"]);
  fake.messages[1].activeSwipeIndex = 0;
  await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: { enableAgents: true, activeAgentIds: ["modern-persona-tracker"] } });
  assert.deepEqual(fake.calls.at(-1), ["setActive", "ava", "suit"]);

  // A rename goes to the card; following can be turned off for the chat.
  panel = (await fake.call("GET", "/chats/:chatId/rows")).payload;
  panel.wardrobe.outfits.find((outfit) => outfit.name === "Suit").name = "Work suit";
  await fake.call("PUT", "/chats/:chatId/wardrobe", { wardrobe: panel.wardrobe });
  assert.equal(fake.cards.get("ava").find((item) => item.id === "suit").name, "Work suit");
  await fake.call("PUT", "/chats/:chatId/settings", { followCardOutfit: false });
  const quiet = fake.calls.length;
  await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify({ wear: "Jeans and tee" }) } } });
  assert.equal(fake.calls.length, quiet);
});
