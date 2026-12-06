// Run with: node --test tests/modern-persona-tracker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  agentContext,
  applyAgentUpdates,
  currentAnchor,
  normalizeRows,
  promptBlock,
  resolveRows,
  writeRows,
} from "../packages/modern-persona-tracker/core.mjs";

const msg = (id, role, activeSwipeIndex = 0) => ({ id, role, activeSwipeIndex });

test("a new swipe starts from the reply before it, not from the swipe it replaced", () => {
  let messages = [msg("u1", "user"), msg("a1", "assistant")];
  let doc = writeRows({}, currentAnchor(messages), applyAgentUpdates([], { outfit: "Coat; jeans" }).rows, messages);
  messages = [...messages, msg("u2", "user"), msg("a2", "assistant", 0)];
  const swipe0 = applyAgentUpdates(resolveRows(doc, messages).rows, { outfit: "Jeans. Removed: coat, on hall peg" });
  doc = writeRows(doc, currentAnchor(messages), swipe0.rows, messages);
  assert.equal(resolveRows(doc, messages).rows[0].value, "Jeans. Removed: coat, on hall peg");

  messages = [...messages.slice(0, -1), msg("a2", "assistant", 1)];
  assert.equal(resolveRows(doc, messages).rows[0].value, "Coat; jeans");
  assert.equal(resolveRows(doc, messages).anchor, "a1:0");
  messages = [...messages.slice(0, -1), msg("a2", "assistant", 0)];
  assert.equal(resolveRows(doc, messages).rows[0].value, "Jeans. Removed: coat, on hall peg");
});

test("locked rows and author rows are never changed by the agent", () => {
  const rows = normalizeRows([
    { id: "outfit", value: "Navy suit", locked: true },
    { id: "u-mood01", label: "Mood", value: "Guarded" },
  ]);
  const result = applyAgentUpdates(rows, { outfit: "Shirtsleeves", carrying: "Office keys", Mood: "Happy", "u-mood01": "x" });
  assert.equal(result.rows.find((r) => r.id === "outfit").value, "Navy suit");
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
    { id: "outfit", value: "White shirt; jeans" },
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
    normalizeRows([{ id: "outfit", value: "Coat", locked: true }, { id: "u-notes1", label: "Notes", value: "Allergic to cats" }]),
    "Mara",
  );
  assert.deepEqual(Object.keys(context.rows), ["outfit", "condition", "rest", "activity", "carrying", "language", "messages"]);
  assert.equal(context.rows.outfit, "Coat");
  assert.equal(context.rows.messages, "Not established");
  assert.deepEqual(context.locked, ["outfit"]);
  assert.deepEqual(context.authorRows, [{ label: "Notes", value: "Allergic to cats" }]);
});

test("row validation refuses bad ids, duplicates and oversize text, and fixes agent labels", () => {
  assert.throws(() => normalizeRows([{ id: "Mood", label: "Mood", value: "" }]), /not valid/);
  assert.throws(() => normalizeRows([{ id: "outfit" }, { id: "outfit" }]), /twice/);
  assert.throws(() => normalizeRows([{ id: "u-abcd", label: "X", value: "y".repeat(601) }]), /longer/);
  assert.equal(normalizeRows([{ id: "outfit", label: "Clothes", value: "" }])[0].label, "Outfit");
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

test("the panel always lists the four tracker rows, author rows after them", async () => {
  const { withAgentRows } = await import("../packages/modern-persona-tracker/core.mjs");
  const rows = withAgentRows(normalizeRows([
    { id: "u-mood01", label: "Mood", value: "Guarded" },
    { id: "activity", value: "Reading" },
  ]));
  assert.deepEqual(rows.map((r) => r.id), ["outfit", "condition", "rest", "activity", "carrying", "language", "messages", "u-mood01"]);
  assert.equal(rows[0].value, "");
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
  assert.match(agent.defaultPromptTemplate, /use the outfit or clothing that <user_persona> describes/);
  assert.match(agent.defaultPromptTemplate, /Never put a phone, keys, wallet, bag/);
  assert.doesNotMatch(agent.defaultPromptTemplate, /set identity, not the current outfit/);
  assert.equal(agent.defaultSettings.contextSources.persona, true);
});

test("a turned-off row is never filled, never sent and hidden from the agent", () => {
  const rows = normalizeRows([
    { id: "language", value: "German with the landlord", off: true },
    { id: "messages", value: "Text from Mara" },
  ]);
  assert.equal(rows[0].value, "");
  const result = applyAgentUpdates(rows, { language: "French", messages: "Text from Mara about Friday" });
  assert.equal(result.rows.find((r) => r.id === "language").value, "");
  assert.equal(result.rows.find((r) => r.id === "messages").value, "Text from Mara about Friday");
  assert.equal("language" in agentContext(result.rows, "Ava").rows, false);
  assert.equal(promptBlock(result.rows, {}).includes("Speaking"), false);
  assert.equal(normalizeRows([{ id: "u-notes1", label: "Notes", value: "x", off: true }])[0].off, false);
  assert.throws(() => normalizeRows([{ id: "work", value: "x" }]));
});
