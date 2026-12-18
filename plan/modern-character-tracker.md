# Modern Character Tracker: design draft

Status: agreed 2026-12-17 (see Decisions); 0.1.0 being built. Package id `modern-character-tracker`, route A (a capability package in this fork). It has the same shape as Modern Persona Tracker 0.2: one agent call per turn, its own section in the tracker window and its own prompt block.

Goal: give characters what the persona already has. That means clothing slots with piece states, a wardrobe, Condition, Sleep & food, Doing right now, Carrying and author rows. Thoughts move here too, so each speaker sees only their own.

## Why a new package

| Route | Verdict |
| --- | --- |
| Tune the built-in Character Tracker | Only its prompt is ours. Outfit stays one text field, the panel is fixed, and every character sees everyone's Thoughts. |
| Add characters to Modern Persona Tracker | Saves one call, but the persona rules ("never record thoughts or mood") clash with the character rules. One request grows with every character in the scene, and a single failed call loses both updates. |
| Change the Engine's Character Tracker itself | The structure lives in Marinara-Engine, not in the agents repo. See "Changing the built-in tracker" at the end. |
| **New package (this draft)** | Reuses the persona tracker's slots, wardrobe and per-reply storage. Has its own panel, and filters Thoughts by speaker. |

## Pair with the built-in tracker, don't replace it

Marinara uses the built-in tracker's **present characters list** for more than its panel. In Engine 2.5.3:

- **Merged Roleplay groups** in tracker mode decide who is in the scene from it (`scene-presence.service.ts`).
- **Lorebooks** treat the present characters' entries as in scope (`lorebook/index.ts`).
- **Advanced memory** reads it (`advanced-memory.ts`).
- **Slurp2** and **Noodle** read each character's outfit, mood and appearance from it, as flavour text ("lately you have been wearing…").
- **Modern Intimacy Tracker** reads character outfits and the present list from it.

A package can't write that list, so removing the built-in tracker would quietly break these. Instead, the two split the work:

| Built-in Character Tracker (kept, lean prompt) | Modern Character Tracker |
| --- | --- |
| Who is present, name, emoji | Outfit in slots, with the wardrobe |
| Mood (one word) | Condition |
| Appearance (lasting traits) | Sleep & food |
| Stats such as HP | Doing right now |
| | Carrying |
| | Thoughts, private per speaker |
| | Author rows per character |

The built-in tracker gets a new, shorter prompt that we ship in the README. It stops writing outfit and thoughts. That makes its call cheaper than the current v0.2 prompt, which offsets most of the cost of the second call. Its panel still shows the outfit and thoughts fields, but they stay empty.

Trade-off: **Slurp2 and Noodle lose the outfit line**, because the built-in outfit field goes empty. They still get mood and appearance. Updating them would mean patching official packages that ship as minified bundles, so I suggest accepting the loss. Quartermaster doesn't read characters at all (it's persona-only), so it's unaffected. It does overlap Modern Persona Tracker's outfit and wardrobe, so don't run both on the persona.

## Who is tracked

Both trackers run in the same post-processing step, side by side. That means ours sees the built-in present list **from the turn before**.

- **Roster sent to the agent:** the chat's card characters, plus NPCs on the last built-in present list. NPCs are keyed by the built-in tracker's NPC id when there is one, and by name otherwise. Same rule as the intimacy tracker's `npcKey`.
- **Arrivals:** the agent may add someone the newest message brings in, by name. The next turn, the built-in list catches up and the keys merge.
- **Leaving:** nobody is deleted. Someone who leaves keeps their state, frozen, until they return. The panel lists them under **Not here**.
- **Prompt time:** the block is built just before the next reply. By then the built-in list includes the latest turn, so presence in the prompt is up to date.
- **No built-in tracker in the chat:** every card character counts as present, and NPCs come only from what the agent adds.

## Rows

The same rows as the persona, per character:

| Row | Card characters | NPCs | Notes |
| --- | --- | --- | --- |
| Outfit (7 slots) | Yes | Yes | Same slots, piece states and `[off: where]` text as the persona tracker. |
| Condition | Yes | Yes | Physical only. |
| Sleep & food | Yes | Off by default | |
| Doing right now | Yes | Yes | |
| Carrying | Yes | Off by default | |
| Thoughts | Yes | Yes | One sentence, unvoiced. Replaces the built-in thoughts. |
| Unanswered messages | Off by default | No | Rarely useful for characters; the author can turn it on. |
| Author rows | Yes | Yes | Per character; context only. |

- **Turning rows off** works per chat for all characters, like the persona tracker's ×. Card characters and NPCs each have their own set.
- **Locks** work per character and per slot. You can lock Mira's Underwear and the agent can still change her shoes.
- **No Mood row.** Mood stays in the built-in tracker so the Engine and the social packages keep getting it.

## Wardrobe

One wardrobe per **character card**, shared by every chat with that card, in the same format as a persona's wardrobe: named outfits, single pieces, a starred default and **Wear**.

- NPCs have no card, so they have no wardrobe. A recurring NPC worth a wardrobe should become a card.
- When a chat starts with nothing shown, the character wears the starred default outfit. Without one, the tracker uses the outfit in the card (Appearance or Description), then the outfit in the built-in tracker's last state (the migration case).
- The agent reads every present character's wardrobe and never writes one. If saved outfits make the request too large, only names go up front, and the pieces of an outfit are sent only when the chat mentions that outfit.

## Thoughts, private per speaker

The prompt block gets the speaking character from Marinara (`targetCharacterIds`):

- **One character replies** (a lone chat, or a group set to individual replies): only that character's Thoughts go into the block. Everyone else's state goes in without Thoughts.
- **Merged group reply**, or the target is unknown: Marinara passes every character, so all Thoughts go in. This is the same as today, and the README says so.
- **The panel** shows everyone's Thoughts. The author always sees everything.

## What the main model sees

One block per turn, present characters only. Each character gets the persona-style lines, and empty rows are skipped:

```
<character_state>
Mira — Outfit: Grey hoodie; Black leggings; White trainers. Off: Denim jacket (on the chair)
  Condition: scraped knee · Doing: on the sofa, scrolling her phone · Carrying: phone, house keys
  Thoughts: She hopes nobody noticed she'd been crying.
Barista (NPC) — Outfit: Green apron over a black T-shirt · Doing: wiping the counter
</character_state>
```

Cost: about 30–50 tokens per present card character and 15–25 per NPC. That's in the same range as the built-in block's outfit and thoughts today, which this replaces.

## The agent call

- Its own request (`batchWithOtherAgents: false`), like the persona tracker after 0.1.4.
- Input: each present character's rows, locked slots, author rows and wardrobe names; `previousOutfit` once for migration; the last six messages.
- Output: only what changed, keyed by character: `{"chars":{"mira":{"outfit":{"outerwear":["Denim jacket [off: on the chair]"]},"thoughts":"…"}},"arrived":[{"name":"Barista"}]}`. Keys are short refs the request hands out, as the intimacy tracker does, never names the model has to spell.
- `maxTokens` around 900, so it fits several characters changing at once.
- Same continuity rules as the persona tracker: silence means no change, nothing happens off-screen, and "Not established" over guessing. Unlike the persona, characters' thoughts are allowed. Their decisions are still never invented, only recorded.

## Storage

Each reply and swipe keeps its own state, like the persona tracker.

- Per chat: document `modern-character-tracker:state:<chatId>`. Anchors work the same as the persona tracker's, and each anchor holds a map of character key to rows.
- Wardrobe: `modern-character-tracker:wardrobe:<characterId>`.
- Routes mirror the persona tracker's: `GET /rows`, `PUT /rows`, `PUT /wardrobe`, `POST /wear`, plus a rerun.

**Shared code.** Slots, pieces, the wardrobe and anchors are the same logic in both trackers. They move into `shared/clothing-core.mjs`. The build script copies it into both packages, and both manifests list it, so a fix lands in both at once. This touches the persona tracker's packaging but doesn't change its behaviour.

## Panel

A section in the tracker window titled **Characters (Modern)**, with a hanger-style icon distinct from the persona's.

- One card per character: avatar, name and the persona tracker's row and outfit UI (compact list, pencil to edit).
- Present characters show first and expanded. **Not here** is collapsed.
- Collapsing the header and the rerun button work as in the persona tracker. The rerun redoes all characters.
- Wardrobe opens per card character.

## Intimacy tracker follow-up

Modern Intimacy Tracker 0.1.x reads character outfits from the built-in tracker. Once this exists, it reads this package's composed outfit first, the same way it reads the persona tracker's `rows.outfit`, and falls back to the built-in field. Later, both clothing trackers can share piece states directly instead of the intimacy overlay.

## Migration

On the first run in a chat, each character's built-in outfit text goes to the agent once as `previousOutfit`, and the agent sorts it into slots. This is the same step the persona tracker uses for its 0.1 outfit text. Until then, the panel shows the old text above the empty slots.

## Remembered NPCs

Added 2026-12-17 at the user's request: a minor NPC gets a short entry and fades into the background, but if Dave turns up again his face and build should match what the story said before, even without a card.

- **One memory per story.** Like the intimacy tracker's shared records, the memory belongs to the chat group (or to a lone chat). It holds each NPC's name, **Looks** (lasting traits such as face, hair and build), their last outfit line and when they were last seen. It isn't tied to swipes; the author can edit or forget an entry in the panel.
- **Filling it costs nothing extra.** Looks come from the agent's first description, or from the built-in tracker's appearance for that NPC when ours is empty. Each turn the agent ends with an NPC, their last outfit line is kept.
- **Bringing someone back.** When a remembered NPC's name appears in the newest message (the user's or the last reply), the prompt block gets a short "Remembered" line with their looks and last outfit. A present NPC always shows their looks. The agent also gets remembered names, so it reuses the same entry instead of making a new Dave.
- **The panel** lists remembered NPCs, collapsed, at the bottom of the section.

## Decisions (2026-12-17)

1. Rows as in the table above, for now. Rows can be removed later.
2. NPCs get a short entry and no wardrobe; their looks are remembered per story (see Remembered NPCs).
3. Thoughts move here. Nothing else depends on them: the built-in panel uses mood and thoughts to guess a portrait expression, and mood stays.
4. Losing the outfit line in Slurp2 and Noodle is fine.
5. Wardrobes belong to the character card and are shared by every chat with it.
6. The user's other changes wait until after the first build.

The shared `clothing-core.mjs` is deferred. The first build copies the persona tracker's slot and wardrobe logic, so the persona tracker, which hasn't been tried in Marinara yet, isn't repackaged in the same change.

The intimacy tracker update can't wait: once the built-in prompt stops writing outfits, the intimacy tracker would see no character clothes. It ships in the same change.

## Changing the built-in tracker

The `character-tracker` folder in this repo is only a prompt (`agents.json`). Everything that gives it structure lives in **Marinara-Engine**:

- the `PresentCharacter` type: `packages/shared/src/types/game-state.ts`
- the code that merges the model's output: `agent-result-effects/character-tracker.ts`
- the panel: `CharacterTrackerPanel.tsx`
- the prompt block: `committed-tracker-context.ts`
- the field locks: `tracker-field-locks.ts`

Changing any of it means running Marinara from your own Engine fork instead of the normal install. You would also have to merge every upstream release into that fork by hand; the Engine changes often and these files are among the busiest. Anything that reads `outfit` as a string would break if it became slots, which includes Slurp2, Noodle and the intimacy tracker. New fields would have to be added alongside it instead.

It's possible, but the upkeep never stops. Two smaller changes could go to Pasta-Devs as a pull request, because they would help every user: Thoughts filtered by speaker, and outfit slots as an optional extra field. If they were accepted, the fork would no longer be needed. Until then, a package gets the same result without touching the Engine.

## As built (0.1.0, 2026-12-17)

- Storage: `modern-character-tracker:chat:<chatId>` holds `settings.off.{card,npc}` and `states[anchor].people[]`, each person `{key, name, here, nativeId, rows}`. Keys are `char:<id>` and `npc:<slug>`, the same form as the intimacy tracker's. Wardrobe `modern-character-tracker:wardrobe:<characterId>`. Remembered NPCs `modern-character-tracker:memory:<group:id|chat:id>`, not tied to swipes.
- Agent input: `here` (refs `c1…`, `n1…` with rows, locks, author rows, wardrobe, `previousOutfit`, `looks`, `card` excerpt only when nothing else can dress them) and `notHere` (names only, up to 15 remembered NPCs). Output: `{"people":{ref or "+Name":{…}},"left":[refs]}`.
- Presence in the prompt and the panel: the built-in tracker's snapshot for the newest reply when it ran on it (`listGameStates`), plus NPCs this tracker added that the built-in one has no id for yet. Without it, this tracker's own flags.
- Modern Intimacy Tracker 0.1.16 reads these outfits first. During an agent turn it reads the state from before the newest reply, because both trackers run side by side and its refs go by roster order.
- Store art: the "people" glyph in the persona tracker's colours, drawn by a small script (no image tools on this Mac).
- Not yet tried in Marinara.
- 2026-12-17: the README's built-in prompt is now presence-only (name, emoji, mood; appearance, outfit and thoughts nulled; stats optional). Engine readers of the built-in list were checked: merged-group presence in tracker mode, other agents' tracker-data context, lorebook scope for non-chat cards, memory hints, combat's present list and Game mode. 2D Avatars, Expression Engine, Conversation Calls, World Maps and Long-Term Memory don't read it.
