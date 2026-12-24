// Run with: node --test tests/modern-persona-tracker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  agentContext,
  applyAgentUpdates,
  cardItemFields,
  cardWardrobeView,
  composeOutfit,
  currentAnchor,
  keepChoices,
  normalizeRows,
  normalizeWardrobe,
  parsePiece,
  promptBlock,
  resolveRows,
  settleOutfit,
  settleRows,
  syncCardWardrobe,
  wearInRows,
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
  const forms = new Map();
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
      return { outfit: outfit ?? null, form: list.find((item) => item.id === forms.get(id)) ?? null, ...(outfit && !pick ? { outfitIsDefault: true } : {}) };
    },
    async setActive(id, { outfitId, formId }) {
      if (outfitId !== undefined) {
        calls.push(["setActive", id, outfitId]);
        picks.set(id, outfitId);
      }
      if (formId !== undefined) {
        calls.push(["setForm", id, formId]);
        forms.set(id, formId);
      }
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
  return { context, documents, messages, cards, picks, forms, calls, call, get service() { return service; }, get prompt() { return prompt; } };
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

  // The card changes at once; the outfit's text stands until the next turn sorts it.
  for (const change of [{ wear: "Suit" }, { outfit: { top: ["Charcoal suit jacket"], bottom: ["Charcoal suit trousers"] } }]) {
    await fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify(change) } } });
    assert.deepEqual(fake.calls.at(-1), ["setActive", "ava", "suit"]);
  }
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

const CELESTE =
  "Celeste wears an opaque ivory blouse tucked in at the waist, the top two buttons undone and the sleeves folded back to mid-forearm. Her black pencil skirt is high-waisted, cut close over her hips, and ends at the knee, with a short slit at the back. Her sheer black stockings have lace tops that stay hidden under the hem, and her black block heels are low enough for cobblestones. Underneath she has on an ivory lace bra and matching panties, picked so nothing shows through the blouse.";

test("a long persona outfit reaches the agent whole, and putting it on keeps its text", () => {
  const item = { id: "work", name: "Work", kind: "outfit", description: CELESTE, summary: "", pictures: [], default: true };
  const { wardrobe } = syncCardWardrobe({ outfits: [], pieces: [] }, [item], () => "w-work01");
  const view = cardWardrobeView(wardrobe, [item], { outfit: item, form: null, outfitIsDefault: true });
  const context = agentContext([], "Celeste", view);
  assert.equal(context.previousOutfit, CELESTE);
  const line = context.wardrobe.outfits.Work;
  assert.ok(line.length <= 120 && CELESTE.startsWith(line.slice(0, -1)), "the list has one line per outfit");
  const rows = normalizeRows([{ id: "outfit", slots: { top: { pieces: ["Tee"] }, accessories: { pieces: ["Glasses"] } } }]);
  const row = wearInRows(rows, view.outfits[0]).find((entry) => entry.id === "outfit");
  assert.equal(row.previous, `${CELESTE} Also: Glasses`);
});

test("a reply that sorts only one piece of a long outfit doesn't lose the rest", () => {
  const start = normalizeRows([{ id: "outfit", slots: {}, previous: CELESTE }]);
  const once = applyAgentUpdates(start, { outfit: { top: ["Ivory blouse [open]"] } });
  const kept = once.rows.find((row) => row.id === "outfit");
  assert.equal(kept.value, `${CELESTE} Now: Ivory blouse (open)`);
  assert.equal(once.learned, null);
  // It is asked once more, then the slots count.
  const again = applyAgentUpdates(once.rows, { outfit: { top: ["Ivory blouse [open]"] } }).rows.find((row) => row.id === "outfit");
  assert.equal(again.value, "Ivory blouse (open)");
  // A text that names one thing is sorted at once.
  const dress = normalizeRows([{ id: "outfit", slots: {}, previous: "A long red dress." }]);
  assert.equal(applyAgentUpdates(dress, { outfit: { top: ["Long red dress"] } }).rows.find((row) => row.id === "outfit").value, "Long red dress");
});

test("wearing an outfit by its line fills in its own pieces, and keeps what the story left behind", () => {
  const wardrobe = normalizeWardrobe({ outfits: [{ id: "w-gym001", name: "Gym", slots: { top: ["Grey sports bra"], bottom: ["Black leggings"], footwear: ["White trainers"] } }] });
  const rows = normalizeRows([{ id: "outfit", slots: { outerwear: { pieces: ["Denim jacket"] }, top: { pieces: ["Tee"] }, footwear: { pieces: ["Brown boots"] } } }]);
  const wear = (outfit) => applyAgentUpdates(rows, { wear: "Gym", outfit }, wardrobe).rows.find((row) => row.id === "outfit").value;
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
  const put = applyAgentUpdates(rows, { wear: "Gym", outfit: { top: ["Sports bra"], outerwear: ["Denim jacket"], footwear: ["Brown boots [off: by the door]"] } }, wardrobe);
  assert.equal(put.rows.find((row) => row.id === "outfit").value, `${item.description} Also: Denim jacket. Off: Brown boots (by the door)`);
  assert.equal(put.learned, null, "nothing to save before it is sorted");

  const slots = { outerwear: ["Denim jacket"], top: ["Grey sports bra"], bottom: ["Black leggings"], footwear: ["White trainers", "Brown boots [off: by the door]"] };
  const sorted = applyAgentUpdates(put.rows, { outfit: slots }, wardrobe);
  assert.equal(sorted.rows.find((row) => row.id === "outfit").value, "Denim jacket; Grey sports bra; Black leggings; White trainers. Off: Brown boots (by the door)");
  assert.equal(sorted.learned.outfitId, "w-gym001");
  assert.deepEqual(Object.values(sorted.learned.slots).flat().map((piece) => piece.item), ["Grey sports bra", "Black leggings", "White trainers"]);

  // She stepped out of the shower on that same turn: a towel isn't part of the gym clothes.
  assert.equal(applyAgentUpdates(put.rows, { outfit: { top: ["Towel"], bottom: ["Black leggings [off: on the floor]"] } }, wardrobe).learned, null);
});

test("server: the story changes the persona's form, and swipes put it back", async () => {
  const fake = fakePersonaRuntime([
    { id: "jeans", name: "Jeans", kind: "outfit", description: "Blue jeans.", summary: "", pictures: [], default: true },
    { id: "wolf", name: "Wolf", kind: "form", description: "A grey wolf.", summary: "Grey wolf", pictures: [] },
  ]);
  await activatePersona(fake.context);
  const agent = { type: "modern-persona-tracker" };
  const input = { chatId: "chat1", chatMode: "roleplay", persona: { name: "Ava" } };
  const turn = (change) => fake.service.finalizeResult({ agent, context: input, result: { success: true, data: { text: JSON.stringify(change) } } });
  const nextPrompt = () => fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: { enableAgents: true, activeAgentIds: ["modern-persona-tracker"] } });
  const forms = () => fake.calls.filter(([name]) => name === "setForm").map(([, , id]) => id);

  await turn({});
  fake.messages.push({ id: "u2", role: "user", activeSwipeIndex: 0, content: "I turn." }, { id: "a2", role: "assistant", activeSwipeIndex: 0, content: "A wolf." });
  await turn({ form: "Wolf" });
  assert.deepEqual(forms(), ["wolf"]);
  assert.equal((await fake.service.prepareContext({ agent, context: input })).wardrobe.currentForm, "Wolf");
  fake.messages[3].activeSwipeIndex = 1;
  await nextPrompt();
  assert.deepEqual(forms(), ["wolf", null]);
  await turn({ activity: "Still human" });
  fake.messages[3].activeSwipeIndex = 0;
  await nextPrompt();
  assert.deepEqual(forms(), ["wolf", null, "wolf"]);

  // An outfit change keeps the noted form, and the panel changes forms too.
  await turn({ wear: "Jeans", form: null });
  assert.deepEqual(forms(), ["wolf", null, "wolf", null]);
  const changed = await fake.call("POST", "/chats/:chatId/form", { formId: "wolf" });
  assert.equal(changed.payload.wardrobe.formId, "wolf");
  assert.equal((await fake.call("POST", "/chats/:chatId/form", { formId: "bear" })).status, 404);

  await fake.call("PUT", "/chats/:chatId/settings", { followCardOutfit: false });
  const quiet = fake.calls.length;
  await turn({ form: null });
  assert.equal(fake.calls.length, quiet);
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
const dress = (rows, updates, wardrobe, random) => applyAgentUpdates(rows, updates, wardrobe, random);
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
  const fake = fakePersonaRuntime(items);
  await activatePersona(fake.context);
  const input = { chatId: "chat1", chatMode: "roleplay", persona: { name: "Ava" } };
  const finalize = (change) => fake.service.finalizeResult({ agent: { type: "modern-persona-tracker" }, context: input, result: { success: true, data: { text: JSON.stringify(change) } } });
  const outfitRow = (payload) => payload.rows.find((row) => row.id === "outfit");
  const saved = (payload, name) => payload.wardrobe.outfits.find((outfit) => outfit.name === name);
  const state = async () => (await fake.call("GET", "/chats/:chatId/rows")).payload;
  const block = async () => (await fake.prompt({ chatId: "chat1", mode: "roleplay", chatMeta: { enableAgents: true, activeAgentIds: ["modern-persona-tracker"] } })) ?? "";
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
  const again = await fake.call("POST", "/chats/:chatId/wear", { outfitId: saved(panel, "Work").id });
  assert.equal(again.status, 200);
  assert.deepEqual(picks(again.payload), day1);

  // Saving what is worn over the outfit keeps the options, on the card too.
  const wardrobe = again.payload.wardrobe;
  const work = wardrobe.outfits.find((outfit) => outfit.name === "Work");
  work.slots = { ...work.slots, top: [{ item: day1[0] }], footwear: [{ item: "Black oxfords" }] };
  const put = await fake.call("PUT", "/chats/:chatId/wardrobe", { wardrobe });
  assert.equal(put.status, 200);
  assert.equal(saved(put.payload, "Work").slots.top[0].item, "White shirt / Light blue shirt");
  assert.equal(saved(put.payload, "Work").slots.footwear[0].item, "Black oxfords");
  assert.match(fake.calls.filter((entry) => entry[0] === "updateItem").at(-1)[3].description, /White shirt \/ Light blue shirt/u);

  // A choice typed into what is worn is settled before the main model reads it, once.
  const rows = put.payload.rows;
  rows.find((row) => row.id === "outfit").slots.accessories = { pieces: ["Grey fedora / Brown trilby"] };
  assert.equal((await fake.call("PUT", "/chats/:chatId/rows", { rows })).status, 200);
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
