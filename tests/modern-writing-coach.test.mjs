// Run with: node --test tests/modern-writing-coach.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  LIMITS,
  buildMessages,
  checkItems,
  estimateTokens,
  fitPrompt,
  keyMatches,
  matchLore,
  trackerText,
  dialogueRanges,
  findQuote,
  normalizeSettings,
  ownsItsWords,
  contentWords,
  parseAnswer,
  recurring,
  sentMessages,
} from "../packages/modern-writing-coach/core.mjs";
import { activate, sceneOf } from "../packages/modern-writing-coach/server.mjs";

const DRAFT =
  "Ava set her coffee down on the counter and looked at Ken. ‘You’re late again,’ she said, and she felt so angry. " +
  "Ken decided she was right and apologised. She walked him to the door, wondering whether he’d bother tomorrow.";
const standard = normalizeSettings({});
const light = normalizeSettings({ mode: "light" });

// ── The prompt ──

test("the prompt carries the rules, the agency lock with physical beats, and no fixes", () => {
  const [system, user] = buildMessages(DRAFT, { personaName: "Ava", characterNames: ["Ken"], partnerReply: "Ken shrugged.", earlier: [{ author: true, text: "Ava waited." }, { author: false, name: "Ken", text: "Ken knocked." }] }, standard);
  assert.match(system.content, /^You are a writing coach for one author, who is roleplaying as Ava/u);
  assert.match(system.content, /Do not comment on spelling, grammar or punctuation/u);
  assert.match(system.content, /Report every problem you are confident about, all at once/u);
  assert.match(system.content, /If the draft reads clearly and answers the scene, return an empty list\. Do not invent problems/u);
  assert.match(system.content, /Agency lock\. Ava is the only character the author controls/u);
  assert.match(system.content, /Physical beats are allowed/u);
  assert.match(system.content, /"led him to the window" gets no note/u);
  assert.match(system.content, /Other characters in the scene, written by the partner: Ken\./u);
  // Never a fix: no kind, no replacement, no limit on how many.
  assert.doesNotMatch(system.content, /"kind"|"replacement"|at most two|at most 5|"fix"/u);
  for (const id of ["agency", "pov", "tense", "continuity", "response", "showing", "pacing", "opening"]) {
    assert.match(system.content, new RegExp(`^- ${id}: `, "mu"));
  }
  assert.match(user.content, /^\[earlier in the story, oldest first \| context only\]\nAva \(the author\):\nAva waited\.\n---\nKen \(the partner\):\nKen knocked\.\n\n\[partner's last reply \| context only\]\nKen shrugged\.\n/u);
  assert.ok(user.content.endsWith(`[draft | check this]\n${DRAFT}`));
});

test("light mode, tense, person, style and focus change the prompt", () => {
  const settings = normalizeSettings({ mode: "light", tense: "present", person: "first", style: "Short paragraphs on purpose.", focus: ["agency", "showing", "pov"] });
  const [system] = buildMessages(DRAFT, { personaName: "Ava" }, settings);
  assert.doesNotMatch(system.content, /^- (response|showing|pacing|opening):/mu);
  assert.match(system.content, /the narration is not in the present tense/u);
  assert.match(system.content, /first person \("I"\)/u);
  assert.match(system.content, /The author's style\. Respect it; it is not an error:\nShort paragraphs on purpose\./u);
  // Showing is off in Light, so it is not asked for first.
  assert.match(system.content, /check them first: agency, pov\./u);
  const [opening] = buildMessages(DRAFT, {}, standard);
  assert.match(opening.content, /roleplaying as the author's character/u);
});

test("an opening draft says there is no reply yet, and long context is cut from the start", () => {
  const long = `${"Old line. ".repeat(900)}The last sentence matters.`;
  const [, user] = buildMessages(DRAFT, { partnerReply: long }, standard);
  assert.match(user.content, /The last sentence matters\./u);
  assert.ok(user.content.length < long.length);
  const [, opening] = buildMessages(DRAFT, {}, standard);
  assert.match(opening.content, /\(none: the draft opens the scene\)/u);
});

// ── Quotes and dialogue ──

test("quotes match through curly quotes, spacing and a changed first letter, and nothing looser", () => {
  assert.deepEqual(findQuote(DRAFT, "You're late again"), { start: DRAFT.indexOf("You’re"), end: DRAFT.indexOf("You’re") + 17, text: "You’re late again" });
  assert.equal(findQuote(DRAFT, "ken  decided she was right")?.text, "Ken decided she was right");
  assert.equal(findQuote(DRAFT, "Ken decided she was wrong"), null);
  assert.equal(findQuote(DRAFT, "  "), null);
});

test("dialogue ranges cover speech in every quote style and skip apostrophes", () => {
  const text = `He said “stop”, then ‘don’t go’ and "fine" while it wasn't over.`;
  const spoken = dialogueRanges(text).map(([start, end]) => text.slice(start, end));
  assert.deepEqual(spoken, ["“stop”", "‘don’t go’", '"fine"']);
  const open = "‘This runs on\n\nNext paragraph.";
  assert.deepEqual(dialogueRanges(open).map(([s, e]) => open.slice(s, e)), ["‘This runs on"]);
});

test("an option must rework the author's words and stay short", () => {
  const draftWords = contentWords(DRAFT);
  const nameWords = contentWords("Ava Ken");
  const quote = "Ken decided she was right and apologised";
  assert.equal(ownsItsWords("Ava waited to see whether Ken decided she was right.", { draftWords, nameWords, quote }), true);
  assert.equal(ownsItsWords("Ken grabbed his jacket, kissed her cheek and promised breakfast tomorrow morning.", { draftWords, nameWords, quote }), false);
  assert.equal(ownsItsWords(`${quote} ${"and she was right ".repeat(6)}`, { draftWords, nameWords, quote }), false);
});

// ── Checking the model's answer ──

test("checks keep good notes in draft order and drop what doesn't hold up", () => {
  const items = [
    { quote: "Ken decided she was right", category: "Agency", reason: "Decides Ken's conclusion.", why: "Partner's call.", options: ["Ava waited to see whether Ken decided she was right."] },
    { quote: "she felt so angry", category: "showing", reason: "Named emotion.", why: "", options: ["she set the coffee down harder than she meant to", "Ken grabbed a vase and threw it across the room"] },
    { quote: "You're late again", category: "tense", reason: "Present tense.", options: [] },
    { quote: "She walked him to the door", category: "agency", reason: "Moves Ken.", options: [] },
    { quote: "He was furious inside", category: "pov", reason: "Not in the draft.", options: [] },
    { quote: "Ken decided she was right", category: "agency", reason: "Again.", options: [] },
    { quote: "looked at Ken", category: "grammar", reason: "Not a coach category.", options: [] },
    { quote: "looked at Ken", category: "pacing", reason: "", options: [] },
    "nonsense",
  ];
  const { notes, dropped } = checkItems(items, DRAFT, { settings: standard, names: ["Ava", "Ken"] });
  assert.deepEqual(
    notes.map((note) => [note.category, note.quote]),
    [
      ["showing", "she felt so angry"],
      ["agency", "Ken decided she was right"],
      // The model said a physical beat is an agency problem; the code can't judge that, so it stays a note.
      ["agency", "She walked him to the door"],
    ],
  );
  assert.deepEqual(notes[0].options, ["she set the coffee down harder than she meant to"]);
  assert.equal(notes[1].why, "Partner's call.");
  assert.deepEqual(dropped, { category: 1, quote: 1, dialogue: 1, duplicate: 1, empty: 2, options: 1 });
});

test("light mode drops the categories it doesn't check", () => {
  const { notes, dropped } = checkItems([{ quote: "she felt so angry", category: "showing", reason: "Named emotion." }], DRAFT, { settings: light });
  assert.equal(notes.length, 0);
  assert.equal(dropped.category, 1);
});

test("there is no limit below the runaway guard", () => {
  const words = DRAFT.match(/\p{L}{4,}/gu);
  const items = words.map((word) => ({ quote: word, category: "continuity", reason: `About ${word}.` }));
  const { notes } = checkItems(items, DRAFT, { settings: standard });
  assert.ok(notes.length > 5);
  assert.ok(notes.length <= LIMITS.notesPerCheck);
});

test("answers parse from an object, a bare list or a fence, and junk is an error", () => {
  assert.deepEqual(parseAnswer('{"items":[]}'), []);
  assert.deepEqual(parseAnswer('```json\n[{"quote":"x"}]\n```'), [{ quote: "x" }]);
  assert.deepEqual(parseAnswer(""), []);
  assert.throws(() => parseAnswer("not json"), /not valid JSON/u);
  assert.throws(() => parseAnswer('{"verdict":"fine"}'), /no list of notes/u);
});

// ── What the panel shows ──

test("recurring counts categories across the last ten checks", () => {
  const check = (...categories) => ({ outcome: "notes", notes: categories.map((category) => ({ category })) });
  const checks = [check("agency", "agency"), check("agency", "showing"), check("showing"), check("agency"), check()];
  assert.deepEqual(recurring(checks), [{ category: "agency", count: 3, of: 5 }]);
  assert.deepEqual(recurring(checks.slice(0, 2)), []);
});

test("a check is marked sent only when the message matches the checked draft", () => {
  const checks = [
    { id: "k1", draft: "She waited.  ‘Fine,’ she said.", createdAt: "2026-12-20T10:00:00Z" },
    { id: "k2", draft: "Edited later.", createdAt: "2026-12-20T10:05:00Z" },
  ];
  const messages = [
    { id: "m0", role: "user", content: "She waited. 'Fine,' she said.", createdAt: "2026-12-20T09:00:00Z" },
    { id: "m1", role: "user", content: "She waited. 'Fine,' she said.", createdAt: "2026-12-20T10:01:00Z" },
    { id: "m2", role: "user", content: "Edited later, and more.", createdAt: "2026-12-20T10:06:00Z" },
  ];
  assert.deepEqual([...sentMessages(checks, messages)], [["k1", "m1"]]);
});

test("settings ignore bad values and keep the focus to three known categories", () => {
  const settings = normalizeSettings({ mode: "loud", tense: "past", minWords: 9999, focus: ["agency", "nope", "pov", "tense", "pacing"], connectionId: "  " });
  assert.equal(settings.mode, "standard");
  assert.equal(settings.tense, "past");
  assert.equal(settings.minWords, 400);
  assert.deepEqual(settings.focus, ["agency", "pov", "tense"]);
  assert.equal(settings.connectionId, null);
  assert.equal(settings.history, 6);
  assert.equal(normalizeSettings({ history: 99 }).history, 40);
  assert.equal(normalizeSettings({ history: -3 }).history, 0);
  assert.equal(normalizeSettings({ history: "12" }).history, 12);
});

test("settings for cards, trackers and lorebook entries", () => {
  assert.deepEqual([standard.cards, standard.trackers, standard.lorebook, standard.loreEntries], [true, true, true, 8]);
  const off = normalizeSettings({ cards: false, trackers: "no", lorebook: false, loreEntries: 99 });
  assert.deepEqual([off.cards, off.trackers, off.lorebook, off.loreEntries], [false, true, false, 30]);
  assert.equal(normalizeSettings({ loreEntries: 0 }).loreEntries, 1);
});

// ── Lorebooks ──

const CHAT = { id: "c1", characterIds: ["ken"], personaId: "ava", activeLorebookIds: [], excludedLorebookIds: [], entryOverrides: {} };

test("lorebook keys match like the chat's: substring, whole word, regex and case", () => {
  assert.ok(keyMatches("harb", "The Harbour", {}));
  assert.ok(!keyMatches("moon", "a honeymoon", { matchWholeWords: true }));
  assert.ok(keyMatches("moon", "the moon, rising", { matchWholeWords: true }));
  assert.ok(keyMatches("harbou?r", "the HARBOR", { useRegex: true }));
  assert.ok(!keyMatches("Harbor", "the harbor", { caseSensitive: true }));
  // A broken regex falls back to a plain substring; a runaway one is stopped and does the same.
  assert.ok(keyMatches("[harbor", "the [harbor gate", { useRegex: true }));
  const started = Date.now();
  assert.ok(!keyMatches("(a+)+$", `${"a".repeat(40)}b`, { useRegex: true }));
  assert.ok(Date.now() - started < 2000);
});

test("only the chat's lorebooks count, and entries follow their keys, logic, filters and overrides", () => {
  const entry = (id, more) => ({ id, name: id, content: `About ${id}.`, enabled: true, order: 0, ...more });
  const books = [
    {
      id: "world",
      data: { name: "World", isGlobal: true },
      entries: [
        entry("harbor", { keys: ["harbor"], order: 2 }),
        entry("tide", { keys: JSON.stringify(["tide"]), order: 1 }),
        entry("both", { keys: ["harbor"], selective: true, secondaryKeys: ["night"], selectiveLogic: "and_all" }),
        entry("not", { keys: ["harbor"], selective: true, secondaryKeys: ["tide"], selectiveLogic: "not" }),
        entry("rule", { constant: true }),
        entry("off", { keys: ["harbor"], enabled: false }),
        entry("muted", { keys: ["harbor"] }),
        entry("onlyMia", { keys: ["harbor"], characterFilterMode: "include", characterFilterIds: ["mia"] }),
      ],
    },
    { id: "ken-book", data: { name: "Ken", characterIds: ["ken"] }, entries: [entry("ken", { keys: ["Ken"] })] },
    { id: "other", data: { name: "Other chat", chatId: "c2" }, entries: [entry("elsewhere", { keys: ["harbor"] })] },
    { id: "excluded", data: { name: "Excluded", isGlobal: true }, entries: [entry("gone", { keys: ["harbor"] })] },
    { id: "specific", data: { name: "Scoped", isGlobal: true, scope: { mode: "specific", chatIds: ["c2"] } }, entries: [entry("scoped", { keys: ["harbor"] })] },
  ];
  const chat = { ...CHAT, excludedLorebookIds: ["excluded"], entryOverrides: { muted: { enabled: false } } };
  const { entries, found } = matchLore(books, "Ken walked to the harbor as the tide turned.", chat, { limit: 10 });
  // Keyword matches by entry order across the chat's books, then constant entries.
  assert.deepEqual(entries.map((item) => item.id), ["ken", "tide", "harbor", "rule"]);
  assert.equal(found, 4);
  assert.equal(entries[1].book, "World");
  const limited = matchLore(books, "Ken walked to the harbor as the tide turned.", chat, { limit: 2 });
  assert.deepEqual(limited.entries.map((item) => item.id), ["ken", "tide"]);
  assert.equal(limited.found, 4);
});

test("cards, trackers and lore go in the prompt as context, and continuity covers them", () => {
  const trackers = { scene: { location: "The kitchen", time: "Evening" }, people: [{ name: "Ken", rows: [["Outfit", "Grey coat"]] }], persona: [["Outfit", "Apron"]] };
  assert.equal(trackerText(trackers, "Ava"), "Scene: Time: Evening; Location: The kitchen\nAva: Outfit: Apron\nKen: Outfit: Grey coat");
  const [system, user] = buildMessages(DRAFT, {
    personaName: "Ava",
    cards: [{ persona: true, name: "Ava", text: "Description: A baker." }, { persona: false, name: "Ken", text: "Description: A sailor." }],
    trackers,
    lore: [{ name: "Harbor", book: "World", text: "Closes at dusk." }],
    partnerReply: "Ken shrugged.",
  }, standard);
  assert.match(system.content, /character cards, trackers, lorebook entries/u);
  assert.match(system.content, /- continuity: .*the character cards, the trackers or the lorebook entries/u);
  assert.match(user.content, /^\[character cards \| context only\]\nAva \(the author's character\):\nDescription: A baker\.\n---\nKen \(the partner's character\):\nDescription: A sailor\.\n\n\[trackers, as of the partner's last reply \| context only\]\nScene: Time: Evening/u);
  assert.match(user.content, /\[lorebook entries the scene mentions \| context only\]\nHarbor \(World\):\nCloses at dusk\.\n\n\[partner's last reply/u);
});

test("when the context is full, earlier messages go first, then lore, then cards, then trackers", () => {
  const big = (label) => `${label}. ${"Words go here. ".repeat(200)}`;
  const context = {
    personaName: "Ava",
    partnerReply: "Ken shrugged.",
    earlier: [{ author: true, text: big("Earlier") }],
    lore: [{ name: "L1", text: big("Lore one") }, { name: "L2", text: big("Lore two") }],
    cards: [{ persona: false, name: "Ken", text: big("Card") }],
    trackers: { scene: { location: "Kitchen" } },
  };
  const full = estimateTokens(fitPrompt(DRAFT, context, standard).messages);
  const step = (tokens) => fitPrompt(DRAFT, context, standard, { maxContext: full + 2500 + 576 - tokens, answerTokens: 2500 }); // 576: the safety margin below 25.6k
  const one = step(300);
  assert.deepEqual([one.earlierRead, one.loreRead, one.cardsRead, one.trackersRead], [0, 2, 1, true]);
  const two = step(1200);
  assert.deepEqual([two.earlierRead, two.loreRead, two.cardsRead, two.trackersRead], [0, 1, 1, true]);
  const bare = fitPrompt(DRAFT, context, standard, { maxContext: 3500, answerTokens: 2500 });
  assert.deepEqual([bare.earlierRead, bare.loreRead, bare.cardsRead, bare.trackersRead], [0, 0, 0, false]);
});

test("the prompt keeps as many earlier messages as the context holds, dropping the oldest", () => {
  const earlier = Array.from({ length: 10 }, (_, index) => ({ author: index % 2 === 0, name: "Ken", text: `Message ${index}. ${"Words go here. ".repeat(150)}` }));
  const context = { personaName: "Ava", partnerReply: "Ken shrugged.", earlier };
  const all = fitPrompt(DRAFT, context, standard, { maxContext: null });
  assert.equal(all.earlierRead, 10);
  const size = estimateTokens(all.messages);
  const tight = fitPrompt(DRAFT, context, standard, { maxContext: size + 2500 + 800 - 1500, answerTokens: 2500 });
  assert.ok(tight.earlierRead > 0 && tight.earlierRead < 10);
  assert.match(tight.messages[1].content, /Message 9\./u);
  assert.doesNotMatch(tight.messages[1].content, /Message 0\./u);
  assert.match(tight.messages[1].content, /\[draft \| check this\]/u);
  const none = fitPrompt(DRAFT, context, standard, { maxContext: 4000, answerTokens: 2500 });
  assert.equal(none.earlierRead, 0);
});

// ── The server ──

test("the scene is every reply since the author's last message, named in a group", () => {
  const names = new Map([["ken", "Ken"], ["mia", "Mia"]]);
  const messages = [
    { role: "user", content: "First." },
    { role: "assistant", characterId: "ken", content: "Old reply." },
    { role: "user", content: "Second." },
    { role: "assistant", characterId: "ken", content: "Ken speaks." },
    { role: "assistant", characterId: "mia", content: "Mia answers." },
  ];
  assert.deepEqual(sceneOf(messages, names, 6), {
    partnerReply: "Ken: Ken speaks.\n\nMia: Mia answers.",
    earlier: [
      { author: true, name: null, text: "First." },
      { author: false, name: "Ken", text: "Old reply." },
      { author: true, name: null, text: "Second." },
    ],
    afterReply: [],
    speakerIds: ["ken", "mia"],
  });
  // The setting counts back from the reply; 0 reads the reply alone.
  assert.deepEqual(sceneOf(messages, names, 1).earlier, [{ author: true, name: null, text: "Second." }]);
  assert.deepEqual(sceneOf(messages, names, 0).earlier, []);
  // The author already sent and no reply has come: the replies their last message answered, and that message after.
  const waiting = sceneOf(messages.slice(0, 3), names, 6);
  assert.equal(waiting.partnerReply, "Old reply.");
  assert.deepEqual(waiting.earlier, [{ author: true, name: null, text: "First." }]);
  assert.deepEqual(waiting.afterReply, ["Second."]);
});

function fakeRuntime(answer, { maxContext, persona = { name: "Ava" }, character = { name: "Ken" }, lorebooks, gameState } = {}) {
  const documents = new Map();
  const chat = { id: "c1", personaId: "ava", characterIds: ["ken"], connectionId: "chat-conn" };
  const messages = [
    { id: "u1", role: "user", content: "Ava waited by the window.", createdAt: "2026-12-20T09:00:00Z" },
    { id: "a1", role: "assistant", characterId: "ken", content: "Ken came in late. “Did you eat?”", createdAt: "2026-12-20T09:01:00Z" },
  ];
  const routes = {};
  const calls = [];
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
  const register = (method) => (path, handler) => (routes[`${method} ${path}`] = handler);
  const context = {
    package: { id: "modern-writing-coach" },
    api: {
      registerPrivilegedRoutes: async (fn) => {
        await fn({ get: register("GET"), post: register("POST"), patch: register("PATCH"), delete: register("DELETE") });
        return async () => {};
      },
      runtime: {
        json: { parseJsonish: (text) => JSON.parse(text) },
        logger: { error: () => {}, warn: () => {} },
        persistence: {
          documents: store,
          getChat: async (id) => (id === chat.id ? chat : null),
          ...(gameState ? { getGameState: async () => gameState } : {}),
          listMessages: async () => messages,
          withChatLock: async (id, fn) => fn(),
        },
        resources: {
          listPersonas: async () => [{ id: "ava", data: persona }],
          listCharacters: async () => [{ id: "ken", data: JSON.stringify(character) }],
          ...(lorebooks ? { listLorebooks: async () => lorebooks } : {}),
        },
        languageModels: {
          resolveForRequest: async (request) => ({
            maxContext,
            fitContext: (prompt) => ({ messages: prompt }),
            chatComplete: async (prompt, options) => {
              calls.push({ request, prompt, options });
              return { content: answer };
            },
          }),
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
  return { context, chat, messages, calls, call, documents };
}

test("server: a check calls the model once, saves checked notes, and the panel shows them", async () => {
  const draft = "Ava turned from the window and smiled at Ken. He was relieved she wasn't angry, and he decided to stay for dinner. She took his coat and hung it by the door, then asked whether he wanted soup or bread, because the kitchen was still warm.";
  const fake = fakeRuntime(
    JSON.stringify({
      items: [
        { quote: "He was relieved she wasn't angry", category: "pov", reason: "Ava can't know his relief.", why: "Stay in her view.", options: ["He looked relieved"] },
        { quote: "he decided to stay for dinner", category: "agency", reason: "Decides for Ken.", options: [] },
        { quote: "She ate a sandwich", category: "continuity", reason: "Not in the draft.", options: [] },
      ],
    }),
  );
  await activate(fake.context);

  const settings = await fake.call("PATCH", "/chats/:chatId/settings", { chatId: "c1" }, { settings: { connectionId: "coach-conn", minWords: 20 } });
  assert.equal(settings.status, 200);
  assert.equal(settings.payload.settings.connectionId, "coach-conn");

  const checked = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft });
  assert.equal(checked.status, 200);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(fake.calls[0].request, { connectionId: "coach-conn", chatConnectionId: "chat-conn" });
  assert.deepEqual(fake.calls[0].options.responseFormat, { type: "json_object" });
  assert.match(fake.calls[0].prompt[0].content, /roleplaying as Ava/u);
  assert.match(fake.calls[0].prompt[1].content, /Ken came in late\. “Did you eat\?”/u);
  assert.equal(checked.payload.persona, "Ava");
  const [latest] = checked.payload.checks;
  assert.equal(latest.id, checked.payload.checkId);
  assert.deepEqual(latest.notes.map((note) => note.category), ["pov", "agency"]);
  assert.equal(latest.dropped.quote, 1);
  assert.equal(latest.sentMessageId, null);
  assert.deepEqual(latest.context, { earlier: 1, available: 1, asked: 6, cards: { read: 0, available: 0 }, trackers: false, lore: { read: 0, available: 0, found: 0 }, used: { lore: [], cards: [], trackers: "" } });

  // The author sends the draft as checked.
  fake.messages.push({ id: "u2", role: "user", content: draft, createdAt: new Date(Date.now() + 1000).toISOString() });
  const panel = await fake.call("GET", "/chats/:chatId", { chatId: "c1" });
  assert.equal(panel.payload.checks[0].sentMessageId, "u2");

  const removed = await fake.call("DELETE", "/chats/:chatId/checks/:checkId", { chatId: "c1", checkId: latest.id });
  assert.equal(removed.payload.checks.length, 0);
});

test("server: short and empty drafts never reach the model, and a bad answer is a clear error", async () => {
  const fake = fakeRuntime("this is not json");
  await activate(fake.context);
  const short = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft: "Too short." });
  assert.equal(short.status, 400);
  assert.match(short.payload.error, /has 2 words\. The coach checks drafts of 40 words or more/u);
  const empty = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft: "   " });
  assert.equal(empty.payload.code, "empty_draft");
  assert.equal(fake.calls.length, 0);

  const long = "word ".repeat(60);
  const bad = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft: long });
  assert.equal(bad.status, 502);
  assert.match(bad.payload.error, /not valid JSON/u);
  const missing = await fake.call("GET", "/chats/:chatId", { chatId: "nope" });
  assert.equal(missing.status, 404);
});

test("server: the check reads the earlier messages the setting asks for and records what it read", async () => {
  const draft = "Ava turned from the window and smiled at Ken, then asked whether he wanted soup or bread, because the kitchen was still warm.";
  const fake = fakeRuntime(JSON.stringify({ items: [] }), { maxContext: 32_768 });
  fake.messages.unshift(
    { id: "u0", role: "user", content: "Ava lit the stove.", createdAt: "2026-12-20T08:58:00Z" },
    { id: "a0", role: "assistant", characterId: "ken", content: "Ken texted that he'd be late.", createdAt: "2026-12-20T08:59:00Z" },
  );
  await activate(fake.context);
  await fake.call("PATCH", "/chats/:chatId/settings", { chatId: "c1" }, { settings: { minWords: 10, history: 2 } });
  const checked = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft });
  assert.equal(checked.status, 200);
  const user = fake.calls[0].prompt[1].content;
  assert.match(user, /Ken \(the partner\):\nKen texted that he'd be late\.\n---\nAva \(the author\):\nAva waited by the window\./u);
  assert.doesNotMatch(user, /Ava lit the stove/u);
  assert.deepEqual(checked.payload.checks[0].context, { earlier: 2, available: 2, asked: 2, cards: { read: 0, available: 0 }, trackers: false, lore: { read: 0, available: 0, found: 0 }, used: { lore: [], cards: [], trackers: "" } });
  assert.deepEqual(checked.payload.limits.history, [0, 40]);
});

test("server: cards, the Modern trackers, the scene and matching lore reach the prompt", async () => {
  const draft = "Ava turned from the window and smiled at Ken, then asked whether the harbor was still open tonight.";
  const fake = fakeRuntime(JSON.stringify({ items: [] }), {
    persona: { name: "Ava", description: "A baker with flour on her sleeves." },
    character: { name: "Ken", description: "A tired sailor.", personality: "Dry." },
    gameState: { date: null, time: "Night", location: "Ava's kitchen", weather: "Rain", temperature: null, presentCharacterIds: ["ken"] },
    lorebooks: [
      { id: "world", data: { name: "World", isGlobal: true }, entries: [{ id: "e1", name: "Harbor", keys: ["harbor"], content: "The harbor closes at dusk.", enabled: true }, { id: "e2", name: "Mountain", keys: ["mountain"], content: "Far away.", enabled: true }] },
    ],
  });
  fake.documents.set("modern-character-tracker/modern-character-tracker:chat:c1", {
    kind: "modern-character-tracker-state",
    data: { states: { "a1:0": { people: [
      { key: "char:ken", name: "Ken", here: true, rows: [{ id: "outfit", label: "Outfit", value: "Wet grey coat" }, { id: "thoughts", label: "Thoughts", value: "She looks upset." }] },
      { key: "npc:mia", name: "Mia", here: false, rows: [{ id: "outfit", label: "Outfit", value: "Red dress" }] },
    ] } } },
  });
  fake.documents.set("modern-persona-tracker/modern-persona-tracker:chat:c1", {
    kind: "modern-persona-tracker-state",
    data: { states: { "a1:0": { rows: [{ id: "outfit", label: "Outfit", value: "Apron" }] } } },
  });
  await activate(fake.context);
  await fake.call("PATCH", "/chats/:chatId/settings", { chatId: "c1" }, { settings: { minWords: 5 } });
  const checked = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft });
  assert.equal(checked.status, 200);
  const user = fake.calls[0].prompt[1].content;
  assert.match(user, /Ava \(the author's character\):\nDescription: A baker with flour on her sleeves\./u);
  assert.match(user, /Ken \(the partner's character\):\nDescription: A tired sailor\.\nPersonality: Dry\./u);
  assert.match(user, /Scene: Time: Night; Location: Ava's kitchen; Weather: Rain\nAva: Outfit: Apron\nKen: Outfit: Wet grey coat/u);
  assert.doesNotMatch(user, /She looks upset|Red dress|Far away/u);
  assert.match(user, /Harbor \(World\):\nThe harbor closes at dusk\./u);
  assert.deepEqual(checked.payload.checks[0].context, {
    earlier: 1, available: 1, asked: 6,
    cards: { read: 2, available: 2 }, trackers: true, lore: { read: 1, available: 1, found: 1 },
    used: {
      lore: [{ name: "Harbor", book: "World" }],
      cards: ["Ava", "Ken"],
      trackers: "Scene: Time: Night; Location: Ava's kitchen; Weather: Rain\nAva: Outfit: Apron\nKen: Outfit: Wet grey coat",
    },
  });

  // Turned off, none of it is read.
  fake.calls.length = 0;
  await fake.call("PATCH", "/chats/:chatId/settings", { chatId: "c1" }, { settings: { cards: false, trackers: false, lorebook: false } });
  const bare = await fake.call("POST", "/chats/:chatId/check", { chatId: "c1" }, { draft });
  assert.doesNotMatch(fake.calls[0].prompt[1].content, /character cards|trackers, as of|lorebook entries/u);
  assert.deepEqual(bare.payload.checks[0].context, { earlier: 1, available: 1, asked: 6, cards: null, trackers: null, lore: null, used: { lore: [], cards: [], trackers: "" } });
});
