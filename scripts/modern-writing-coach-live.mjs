// Run Modern Writing Coach's real prompt and checks against a live OpenAI-compatible model, on synthetic scenes.
//
//   COACH_API_KEY=… node scripts/modern-writing-coach-live.mjs --url http://host:8080/v1 --model NAME [--runs 3]
//
// Each scene says which categories a good answer must flag and which it must not. The script prints the notes that
// survive the coach's checks, what was left out, and a pass count. The key is read from COACH_API_KEY, never an argument.
import { buildMessages, checkItems, normalizeSettings, parseAnswer } from "../packages/modern-writing-coach/core.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []),
);
if (!args.url || !args.model) {
  console.error("Usage: COACH_API_KEY=… node scripts/modern-writing-coach-live.mjs --url http://host:8080/v1 --model NAME [--runs 3]");
  process.exit(2);
}
const runs = Math.max(1, Number(args.runs) || 1);

const SCENES = [
  {
    name: "deciding for the partner's character",
    context: { personaName: "Ava", characterNames: ["Ken"], partnerReply: "Ken leaned on the doorframe. “You’re still up?”", earlierPassages: [] },
    draft:
      "Ava closed her laptop and stretched until her shoulders cracked. ‘Couldn’t sleep,’ she said. Ken felt guilty for waking her and decided he would make tea for both of them. He was secretly relieved she wasn’t angry about the late hour.",
    must: ["agency"],
    mustNot: ["tense"],
  },
  {
    name: "a physical beat is allowed",
    context: { personaName: "Ava", characterNames: ["Ken"], partnerReply: "Ken hovered by the door, coat still on. “Should I go?”", earlierPassages: [] },
    draft:
      "Ava shook her head and crossed the hall. She took his sleeve and led him into the kitchen, sat him down at the table by the radiator and put the kettle on. ‘Stay,’ she said, her back to him while she found two mugs. ‘The trams stopped an hour ago anyway.’",
    must: [],
    mustNot: ["agency"],
  },
  {
    name: "tense drift in narration, not in speech",
    context: { personaName: "Ava", characterNames: ["Ken"], partnerReply: "Ken set his keys on the table and waited.", earlierPassages: ["Ava watched the rain run down the window and said nothing for a while."] },
    draft:
      "Ava turned from the window. She picks up his keys and turns them over in her hand, the brass tag cold against her palm. ‘You are leaving tomorrow,’ she said, and it wasn’t a question. She put the keys back exactly where he had left them.",
    must: ["tense"],
    mustNot: ["agency"],
  },
  {
    name: "a question left unanswered",
    context: { personaName: "Ava", characterNames: ["Ken"], partnerReply: "Ken studied her for a moment. “Did you call your sister back, or are you still avoiding her?”", earlierPassages: [] },
    draft:
      "Ava pulled the blanket tighter around her shoulders and looked out at the lake, where the last ferry of the evening was crossing towards Küsnacht, its lights doubled in the black water. The wind had picked up and the reeds along the shore bent and hissed.",
    must: ["response"],
    mustNot: ["agency", "tense"],
  },
];

async function ask(messages) {
  const response = await fetch(`${args.url.replace(/\/$/u, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(process.env.COACH_API_KEY ? { Authorization: `Bearer ${process.env.COACH_API_KEY}` } : {}) },
    body: JSON.stringify({ model: args.model, messages, temperature: 0.2, max_tokens: 2500, response_format: { type: "json_object" } }),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  const body = await response.json();
  return { content: body.choices?.[0]?.message?.content ?? "", usage: body.usage };
}

const settings = normalizeSettings({});
let passed = 0;
let total = 0;
for (const scene of SCENES) {
  for (let run = 1; run <= runs; run += 1) {
    total += 1;
    const messages = buildMessages(scene.draft, scene.context, settings);
    let result;
    try {
      const answer = await ask(messages);
      const items = parseAnswer(answer.content);
      result = { ...checkItems(items, scene.draft, { settings, names: [scene.context.personaName, ...scene.context.characterNames] }), raw: items.length, usage: answer.usage };
    } catch (error) {
      console.log(`✗ ${scene.name} (run ${run}): ${error.message}`);
      continue;
    }
    const found = new Set(result.notes.map((note) => note.category));
    const missing = scene.must.filter((category) => !found.has(category));
    const unwanted = scene.mustNot.filter((category) => found.has(category));
    const ok = missing.length === 0 && unwanted.length === 0;
    if (ok) passed += 1;
    console.log(`${ok ? "✓" : "✗"} ${scene.name} (run ${run}): ${result.notes.length} notes from ${result.raw} items${result.usage ? `, ${result.usage.prompt_tokens}+${result.usage.completion_tokens} tokens` : ""}`);
    if (missing.length) console.log(`    missing: ${missing.join(", ")}`);
    if (unwanted.length) console.log(`    should not flag: ${unwanted.join(", ")}`);
    for (const note of result.notes) {
      console.log(`    - ${note.category}: “${note.quote}” — ${note.reason}`);
      for (const option of note.options) console.log(`        option: ${option}`);
    }
    const dropped = Object.entries(result.dropped).filter(([, count]) => count > 0);
    if (dropped.length) console.log(`    left out: ${dropped.map(([reason, count]) => `${count} ${reason}`).join(", ")}`);
  }
}
console.log(`\n${passed}/${total} passed`);
