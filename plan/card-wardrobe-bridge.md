# Linking our trackers to Marinara's card wardrobes

Status: built 2026-12-21 as Modern Character Tracker 0.2.0 and Modern Persona Tracker 0.3.0, not yet tried in Marinara. Modern Intimacy Tracker needs no change.

## What Engine 2.5.4 added

Character and persona cards can hold a **Wardrobe**:

- **Outfits** add to the card's Appearance; **Forms** replace it, for a disguise or a transformation.
- Each item has a name, a description, a one-line summary, image tags, keyword tags, up to four pictures and an optional sprite folder. One outfit can be the card's default.
- Each chat picks what a card wears. The pick belongs to the chat, not to a reply, so a swipe doesn't undo it.

The worn outfit reaches the model in two places:

1. An `Outfit (<name>): <text>` line appended to the card's Appearance. The card's default outfit is appended here too.
2. A `<current_wardrobe>` block: "What these characters wear, or have turned into, in this chat now." A hidden **Current Wardrobe** marker in the preset leaves this block out; the Appearance line stays.

It also drives the image side: Illustrator references and tags, selfies, the avatar, linked sprite folders and Peek Prompt.

Packages get a `wardrobe` host:

| Call | Does | Needs |
| --- | --- | --- |
| `list(ownerId)` | The card's items: id, name, kind, description, summary, tags, pictures, default | nothing |
| `active(ownerId, {chatId})` | What the chat has on: outfit, form, whether it's the default, whether it was taken off | `chat-read` |
| `setActive(ownerId, {chatId, outfitId, formId, outfitOff})` | Change the chat's pick | `chat-write` |
| `addItem`, `updateItem`, `setTags` | Write items on the card | `character-write` |
| `readPicture(ownerId, itemId, index)` | One item picture | nothing |

`ownerId` is a character id or a persona id.

## The problem

Once a card has wardrobe items, three things describe the clothes, and only one of them follows the story:

| Source | Follows the story? | Feeds |
| --- | --- | --- |
| Card's worn item (Appearance line, Current Wardrobe) | No, only when someone changes the pick | Main model, images, avatar, sprites |
| Our tracker's slots | Yes, piece by piece | Main model, Intimacy Tracker |
| Our tracker's own wardrobe | Saved outfits only | Our agent |

Example: Mira's card wears "Work clothes". The story has her change into pyjamas. Our block says pyjamas; the card still says "Outfit (Work clothes): …" and Illustrator draws the blazer.

## Decision needed: which wardrobe is the main one

**A. The card wardrobe holds saved outfits; our tracker holds what's on right now (recommended).** Our own wardrobe is retired after a copy to the card. Our tracker reads the card's items, switches the chat's pick when the story puts one on, and keeps tracking the pieces live.

- For: one wardrobe, edited in the card editor. Pictures, sprites, the avatar and Illustrator follow the story. Mari, export and import already handle it.
- Against: card items are prose, not slots, so wearing one means the agent sorts the prose into slots. Saved single pieces have no place on the card.

**B. Ours stays the main one and copies outfits to the card.** Every save in our panel also writes a card item.

- For: keeps our slot-by-slot saved outfits.
- Against: two wardrobes to keep in step, and edits made in the card editor drift from ours.

**C. Keep them apart.** Only tell the model that our block wins where they differ.

- For: smallest change.
- Against: images and the avatar never follow the story.

The rest of this draft assumes A.

## How A works

### Each turn

1. Prepare reads `list` and `active` for every card character in the scene (and the persona, in the persona tracker).
2. The agent's `wardrobe` context comes from the card: each outfit's name, summary, and description cut to about 300 characters; the worn and default ones are marked. Forms are listed read-only, with the worn Form's summary, so the agent knows the character's current look.
3. Empty slots and a worn or default card outfit: its description goes in as `previousOutfit`, and the agent sorts it into slots. This replaces today's card-excerpt fallback whenever a wardrobe item exists.
4. The agent writes `{"wear":"<item name>"}` when the story puts a saved outfit on, together with the slots sorted from that item's description. The tracker resolves the name to an id and calls `setActive`.
5. The agent writes `{"wear":null}` when the story dresses the character in clothes that aren't a saved outfit. The tracker calls `setActive` with `outfitOff`, so the card stops claiming the old outfit. Pieces opened, pushed aside or taken off don't count; the outfit is still on, partly undone.
6. Our state records the worn item id per person, so each reply and swipe knows which card item went with it.

### The prompt

- Our block's heading says it is the newest state and wins over the card's Outfit line and Current Wardrobe where they differ.
- The README suggests hiding the **Current Wardrobe** marker in your preset, since our block carries the same and more. Optional: with A the two rarely disagree, because the pick follows the story.

### The panel

- **Wardrobe** lists the card's items: name, summary, first picture and a **Wear** button. Wear sets the chat's pick and puts the item's description in as a one-line outfit; the next turn sorts it into slots.
- **Save current outfit** creates a card outfit from the current slots (`addItem`), with the composed outfit as its description and summary. Needs `character-write`.
- **Copy our wardrobe to the card** shows only while our old wardrobe has outfits. It adds each saved outfit as a card item (the starred one as the default) and then empties ours. It never runs by itself.
- Saved single pieces stay in our document, under **Saved pieces**.
- A worn Form shows as a line under the name: "Form: Wolf".

### Older Engines

Everything above is behind `runtime.wardrobe`. On an Engine before 2.5.4 the trackers keep their own wardrobe as today. The minimum Engine stays 2.5.3.

### Permissions

Adds `chat-write` (`setActive`) and `character-write` (`addItem`, `updateItem`). Marinara asks for them on update. Without `character-write`, Save current outfit and the copy button are hidden; the rest works.

## Decisions (2026-12-21)

1. **A.** The card wardrobe holds the saved outfits; our trackers hold what's on now.
2. **Follow the story by default**, with a per-chat checkbox under Wardrobe to turn it off. The panel's Wear switches the card's outfit and shows each outfit's first picture.
3. **Unsaved clothes keep the last saved outfit on the card.** Only `wear` of a saved outfit switches it; no `outfitOff`. Our slots keep tracking piece by piece.
4. **Saved single pieces stay** in our wardrobe document.
5. **Copy on update.** The first sync after the update adds our unlinked outfits to the card (`addItem`); a card outfit with the same name is linked instead.
6. **Both trackers** in one change.

## As built

- Our wardrobe document keeps one record per card outfit (`cardItemId` link, its slots) plus saved pieces. `syncCardWardrobe` lines it up with `wardrobe.list`: the card decides which outfits exist, their names (deduplicated, clipped to 40 characters) and the default.
- A card outfit nobody has sorted is offered to the agent as its description, "not sorted into slots yet". Wearing it puts the description in as the one-line outfit; the slots the agent sorts it into that turn are saved with it.
- Each reply's state records `worn` (the card item id). `cardPicks` / `cardPick` in the chat document records what the tracker last set. Before each prompt, if the newest reply's `worn` differs from the last set pick and the card still wears that pick, the tracker sets `worn` back. A pick changed by hand is left alone.
- The card's worn outfit text seeds an empty outfit (`previousOutfit`), ahead of the built-in tracker's outfit text.
- Panel saves diff against the synced record: new outfits → `addItem`, renames, default changes and new pieces → `updateItem`. Card outfits can't be deleted from the panel.
- Picture route `GET /chats/:chatId/wardrobe-picture` returns a data URL from `readPicture`.
- Our block's heading says it is newer than the card's outfit line and Current Wardrobe.
- Permissions added: `chat-write`, `character-write`.
- `character-write` needs `capabilityApi` 1.819 or newer in the manifest (Engine 2.5.3 has 1.837, 2.5.4 has 1.876). Character 0.2.0 and persona 0.3.0 still declared 1.14, so the Engine dropped both catalog entries without an error. Fixed in 0.2.1 and 0.3.1; `scripts/build-modern-packages.mjs` now refuses that combination.

### 2026-12-21: long outfits and Forms (character 0.2.2, persona 0.3.2)

- `LIMITS.outfit` (1200) holds the one-line outfit and card descriptions; `LIMITS.item` is 160.
- An unsorted outfit put on without slots clears the open slots and waits as `previous`. Accessories and pieces left somewhere join that text ("Also: …"). A piece in a locked slot no longer counts as a sorted outfit.
- Modern Intimacy Tracker 0.1.22 reads outfits up to the same 1200 characters (it stopped at 600).
- The agent writes `form` (a name, or null for the usual self). Each reply's state records `form`, starting from the card's form in the chat, so a form picked by hand carries on. `formPicks` (character) and `cardPick.formId` (persona) note what the tracker last set, for swipes. Route `POST /chats/:chatId/form` changes it from the panel.
- 2026-12-24: `wardrobeContext` sends one line per outfit (`LIMITS.outfitLine`, 120): the card's summary, else its pieces, else the start of its text. Ten outfits with 487-character texts went from 800-1300 tokens to about 300 in the tracker's own call. The main prompt never held more than the worn one.
- Because the agent no longer sees an unsorted outfit's text, wearing it puts the whole text on as `previous`, and the next turn sorts it. `learnedSlots` then saves the pieces, but only those the text names, and nothing when something else is worn too.
- `writtenWithWear` merges slots written along with `wear` into the outfit's own pieces. `keptTooLittle` keeps a text for one more turn when a reply fills a single slot from a text that names several clothes, so the rest isn't lost.
- Each saved outfit keeps `from`, a mark of the card text its pieces go with. When the text no longer matches (edited on the card, or a long one sorted before this version), `syncCardWardrobe` drops the pieces and the outfit is sorted again when next worn. Text the tracker wrote itself always matches.
- 2026-12-24, choices: a saved piece written "White shirt / Light blue shirt" (spaces around the slash) stands for several. The tracker's code settles it when the outfit goes on, not the model: what the story names, else what is on when the outfit is already worn, else a random option that isn't the last pick (`picked` on the stored outfit). "No tie" is an option that means none. Options in a card's text are sorted into the same form; if the model writes just one of them, the pieces are worn but not saved, so the text is sorted again next time. Saving worn clothes over an outfit keeps its choices. A choice typed into what is worn is settled when the main prompt is built.
- Accessories: ones that came with the outfit taken off go with it (its tie); others, such as glasses, stay on. Before, an outfit with accessories of its own replaced them all.
- Pictures follow the card's outfit, so they can't show which option was picked. Looks that must match a picture need outfits of their own.
- Two pieces count as the same only when the garment matches too (`sameGarment`), not just most of the words: a black leather belt was taken for black leather gloves, which then went missing. A piece named along with `wear` takes the place of one of the same kind, joins the accessories, or replaces the slot.
- Intimacy tracker: a change such as "White shirt: open" ends when the last outfit listed that piece by name and the new one doesn't (`pieceGone`). The model's own wording and prose outfits are never judged, so a half-undressed state isn't lost to a renamed piece.

## Engine checks (2026-12-21, Engine 2.5.4 c917bd8)

- **Timing.** Cards are dressed when the Engine loads them for a chat (`projectCardForChat` in characters.storage), before package prompt context runs. A switch made after a reply shows from the next turn.
- **Swipes.** Packages hear nothing about swipes; the tracker checks at prompt time (above). The first reply after a swipe back can still see the older card outfit; our block wins there.
- **Names.** Duplicate card names get " (2)" on our side; `wear` resolves to our record, which carries the item id.
- **outfitOff** clears the default too (`resolveActiveWardrobe`), but the tracker doesn't use it (decision 3).
