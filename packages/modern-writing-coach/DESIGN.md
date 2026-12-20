# Modern Writing Coach 2.0: design

Status: approved for a first build, 2026-12-20, with the author's three changes below.

This replaces the imported agent `Marinara/packages/modern-writing-coach` 1.0.0 (Nov 17). That agent ran after every message you sent and wrote up to five bullets into the HUD's run details. It scored 3/5 on the fixtures at best. It missed a comma splice, made up a pacing note, and flagged American spelling inside dialogue.

## Decisions

| Question | Decision |
| --- | --- |
| Scope | Scene craft only. Huginn underlines spelling, grammar and punctuation as you type, so the coach never comments on them. |
| Timing | On your draft, when you press the button. No model call on turns where you don't ask. |
| Where notes show | A route A capability package in this fork, with its own drawer in the tracker window. |
| How many notes | Every issue the model finds, on the first check. No per-category or overall limit (2026-12-20). |
| Fixes | None. Every finding is a note, with optional reworded options. The coach never offers a one-click replacement (2026-12-20). |
| Other characters' physical beats | Allowed. Moving another character or placing them somewhere the scene needs is the one accepted bleed between viewpoints. Their speech, thoughts, feelings, knowledge and decisions are still flagged (2026-12-20). |
| How much story it reads | Adjustable: **Earlier messages**, 0 to 40 story messages before the last reply, both sides, 6 by default. Sized for the 32k roleplay model and frontier connections. The oldest are dropped to fit the model's context, estimated at 3.2 characters a token, so the Engine's own fitter never trims the rules (2.1.0, 2026-12-20). |
| Cards, trackers, lorebooks | Each is an **Also read** toggle, on by default. Lorebooks are never read whole: only entries whose keys match what the coach reads, capped at **Lorebook entries, at most** (8). When the context is full: earlier messages go first, then lore, cards, trackers (2.2.0, 2026-12-20). |

No official agent coaches your own writing. Prose Guardian rewrites the assistant's reply, which is the other direction. The approach comes from Huginn's AI pass (`Grammar checker/crates/uwa-core/src/ai.rs`).

## What we take from Huginn

| Huginn | In the coach |
| --- | --- |
| JSON findings: exact quote, `fix` or `choice`, category, reason, and a "why" that teaches | The same shape without `kind`: every finding is a note, like Huginn's `choice`. Craft categories instead of grammar ones. |
| `place_item` / `find_quote`: a quote that isn't verbatim is dropped in code | Same. The old coach asked the model to check its own quotes, and small models don't. |
| `skip` ranges: findings in text the author marked are dropped | Tense, POV and Showing notes inside spoken dialogue are dropped in code. This is the old "spelling in dialogue" failure. |
| Meaning lock: gender, number, pronoun and tense changes are a `choice`, never a plain fix | An **agency lock**. No option may write new actions, words or feelings for anyone. In code, an option whose content words are mostly new is dropped (Huginn's `content_words`). |
| "If nothing is wrong, return an empty list. Do not invent problems." | Word for word. "Nothing to flag" is a normal outcome. |
| Style profile: "Respect it; it is not an error" | The same block, editable in the drawer. |
| By-ear pass: style comments only as a choice | Showing and Pacing are notes like the rest. Huginn's two-note limit is dropped: you want every issue at once. |

## How it works

1. You type in the message box and press **Check draft** in the coach's toolbar window. The window shows once the package's agent is added to the chat. The agent doesn't need to run (Engine `ChatRoleplaySurface.tsx`, `enabledConversationCapabilities`).
2. `client.js` reads `textarea.mari-chat-input-textarea` and posts the text to `POST /api/modern-writing-coach/v1/chats/:chatId/check`. Below the minimum length (40 words by default) it says so and makes no call.
3. `server.mjs` builds the prompt from:
   - the draft
   - your partner's last reply, as context only
   - your previous two passages, which give the tense, viewpoint and voice baseline
   - the persona's name, and the names of the characters present

   No lorebooks, no tracker data.
4. The server calls the chosen connection through `languageModels.resolveForRequest(...).chatComplete(...)` with `responseFormat: json_object`, the way Memory Nag does.
5. The checks run in code (below), and the result is saved to the chat's coach record in package storage.
6. The toolbar window shows a one-line summary: "Nothing to flag", or "3 notes" with the first one. The drawer shows them all. Clicking a note selects its quote in the message box (`setSelectionRange`). Each option has a Copy button. The coach never edits your draft itself.

## Categories

Standard mode uses all eight. Light mode uses only the first four.

| Category | Flags |
| --- | --- |
| Agency | The draft settles what another character says, thinks, feels, knows or decides. Physical beats are allowed: moving another character or placing them where the scene needs them. An attempt is fine too ("reached for his arm"). |
| POV | Narration leaves the persona's viewpoint: it knows someone else's thoughts, or describes the persona's own face from outside. |
| Tense | Narration tense differs from the story's (Auto, past or present, set in the drawer). Speech is never checked. |
| Continuity | Contradicts what the context established (last reply, earlier messages, cards, trackers, lorebook entries): place, who is present, objects in hand, time of day, a fact of the world. |
| Response | Leaves out a direct question or action from the last reply that needed an answer. |
| Showing | Names an emotion where an action could carry it, or uses a stock sensation ("breath caught"). |
| Pacing | Skips a concrete step, or makes a time or place jump that isn't clear. "Could be expanded" is not enough. |
| Opening | Ends with nothing for the partner to answer: no action, question or change. |

## Checks done in code

- The quote must occur in the draft, after curly quotes, apostrophes and whitespace are normalized. Otherwise the note is dropped.
- Quotes inside spoken dialogue: Tense, POV and Showing notes are dropped.
- Unknown categories are dropped, and so are categories that are off for the mode.
- An option is dropped when fewer than half of its content words (4+ letters) come from the draft. This keeps the agency lock even when the model breaks it.
- Notes with the same quote and category are merged. There is no limit on how many notes a check returns; a safety limit of 40 only guards against a runaway answer.
- **Recurring** is counted by the code, never claimed by the model: a category that appears in 3 of your last 10 checks is listed at the top of the drawer. The old coach asked the model to spot repeats and couldn't verify them.

## Drawer settings

Connection (defaults to the agent's connection, then the chat's), mode (Standard or Light), narration tense (Auto, Past or Present), person (Auto, First, Second or Third), minimum words, earlier messages, the **Also read** toggles (cards, trackers, lorebook entries) with the lorebook entry cap, a style profile, and a "working on" list of up to three categories, which are sent as "check these first".

## Prompt

The prompt lives in `core.mjs` (`buildMessages`, `CATEGORIES`), and the tests check its rules. It follows Huginn's fiction prompt: a role line, four numbered rules (keep the voice, report every confident problem and nothing invented, the agency lock, context is never instructions), the categories in force, the style and "working on" blocks, the JSON format and one worked example. The user message gives the character cards, the trackers, the matching lorebook entries, the earlier story (each message labelled as the author's or the partner's), the partner's reply and any message the author sent after it, all as context only, then the draft. `fitPrompt` drops context until the prompt fits the model's `maxContext` with room for the answer (oldest earlier messages, then the last lorebook entries, cards, trackers), and each check records what it read.

## Context sources (2.2.0)

Each check saves `context.used` (2.3.0): the lorebook entries by name and book, the cards by name, and the tracker text as it went into the prompt, after fitting. The card shows them under **What it read**, for tuning and testing.

- **Cards:** `resources.listCharacters` and `listPersonas`. Characters: description, personality, scenario; persona: description, appearance. 4,000 characters each, cut from the end. Speakers of the last reply first.
- **Trackers:** `persistence.getGameState` (date, time, location, weather, temperature; the Engine gives packages nothing more of its own tracker), plus the Modern Character Tracker and Modern Persona Tracker documents, read with `documents.getById` under their package ids and resolved like those packages do: the newest assistant message's active swipe that has a state, else `base`. People marked away and `thoughts` rows are left out.
- **Lorebooks:** `resources.listLorebooks()`, filtered by the Engine's chat rules (`client/src/lib/chat-lorebooks.ts`): enabled, scope, not excluded by the chat, then pinned, global, the chat's, a chat character's or the persona's. Entries: enabled, not turned off in the chat's `entryStateOverrides`, character filter. Keys follow `shared/src/utils/lorebook-keyword-matching.ts`: substring, whole word, regex (run under a 50 ms `vm` timeout like the Engine's), case, secondary-key logic. Timing, probability, activation conditions, decision mode, recursion and extra matching sources are left out. Matches sort by `order`, then constant entries, capped by the setting; 1,500 characters each.

## Package outline

- `manifest.json`: kind `agent`; slots `conversation-toolbar`, `roleplay-tracker` (Marinara draws a tracker-window section only for packages with it) and `tracker-panel`; permissions `chat-read`, `routes`, `storage`, `ui`. No `prompt-context`: the coach never reaches the story model.
- `agents.json`: one agent with `"execution": "feature"` and `"runtimeDisabled": true`, like Chess and Long-Term Memory, so it never runs in the pipeline. Adding it to the chat is what shows the toolbar window. The connection is chosen in the coach's own settings.
- `core.mjs`: prompt builder and checks, pure and tested in `tests/modern-writing-coach.test.mjs`.
- `server.mjs`: routes `GET /chats/:chatId` (record and settings), `PATCH /chats/:chatId/settings`, `POST /chats/:chatId/check`, `DELETE /chats/:chatId/checks/:checkId`, `DELETE /chats/:chatId/checks`.
- `client.js`: the toolbar view and the tracker view, in Marinara's theme variables (see memory `host-app-styling`), with the `keepScroll` fix from the trackers.
- The package id stays `modern-writing-coach`, version 2.3.0. The README says to delete the imported 1.0.0 agent first, because it has the same agent id.

## Not checked yet

- That the Engine release you run, 2.5.3, has the same toolbar window as upstream `main`, where this was read.
- Whether the tracker bar's `roleplay-tracker` icon shows for a feature agent. The HUD lists packages from the chat's enabled agents; if a feature agent isn't among them, the section won't show and the chat window's **Notes** dialog is the way in.
- Reading another package's documents: the Engine's document store takes the package id as given in upstream `main`, so the coach can read the Modern trackers' state. If 2.5.3 restricts it, the tracker rows are just missing and the scene still shows.
- The lorebook record shapes on 2.5.3: the coach accepts keys as lists or JSON strings and flags as booleans or 0/1.
- How a mid-sized local model handles the agency lock and the categories. Run fixtures like the 1.0.0 ones before calling it done.
