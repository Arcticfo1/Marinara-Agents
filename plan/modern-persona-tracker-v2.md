# Modern Persona Tracker 0.2 — design draft

Status: built as 0.2.0, 2026-12-16 (not yet installed or committed). Builds on 0.1.4 (`packages/modern-persona-tracker`).

## 1. Clothing slots replace the Outfit row

Decided 2026-12-16: seven slots, and each piece uses the Intimacy Tracker's clothing shape so both trackers speak the same way.

Slots: **Outerwear, Top, Bottom, Underwear, Legwear, Footwear, Accessories.** A dress sits in Top and leaves Bottom empty. Any slot can be turned off and locked, like rows today.

Each slot holds a short list of pieces, kept simple:

| Field | Values | Same as Intimacy Tracker |
| --- | --- | --- |
| `item` | Plain name with any lasting detail: "White shirt, sleeves pushed up" | `item` |
| `state` | `on`, `off`, `open`, `pushed aside`, `half off` | `CLOTHING_STATES` |
| `where` | Only when not `on`: where it was left, "on the hall peg" | `where` |

So there is no separate Removed list: a coat taken off stays in Outerwear as `off`, `where: on the hall peg`, and goes back to `on` when it's worn again. A piece leaves the slot only when the story shows it gone for good (changed into something else, given away).

What changes for the agent:
- Output gets one `outfit` object with only the changed slots, each the slot's full piece list:
  `{"outfit":{"outerwear":[{"item":"Navy wool coat, wet","state":"off","where":"on the hall peg"}]}}`
  Changing shoes no longer means rewriting the whole outfit.
- Locks are per slot: lock Underwear and the agent can still change shoes.
- A turned-off slot isn't filled or sent.

What the main model sees stays one line, so the main prompt doesn't grow:
`Wearing: white shirt (open); black jeans; brown ankle boots; silver watch. Off: navy wool coat, on the hall peg.`

Compatibility:
- **Intimacy Tracker** reads `rows.outfit` as text. The persona tracker keeps publishing a composed outfit string under that key, so it works unchanged. Follow-up: once slots exist, the intimacy tracker can read the persona's piece states directly and keep its own overlay for characters only, so the two never disagree about whether the persona's shirt is open.
- **Migration:** an old Outfit text can't be split reliably by code. On the first run after the update, the old text goes to the agent once as `previousOutfit`, and it returns the slots. Until then the panel shows the old text above the empty slots.

## 2. Wardrobe

Feasible. Package documents are package-wide (`documents.list(packageId, kind)`), so the wardrobe can live outside any single chat.

- **Scope:** one wardrobe per persona, shared by every chat that uses that persona.
- **Contents:** named outfits ("Work", "Gym", "Sleepwear", "Date night"), each a saved set of slot values. Optionally single pieces per slot ("Red scarf" in Accessories) to mix in.
- **Panel:**
  - *Save current as…* stores the slots shown now as a named outfit.
  - *Wear* fills the slots from a saved outfit on the current reply (unlocked slots only). Worn pieces are replaced; pieces already off with a place stay. (Built without a "left here" tick: set a piece to off with a place before or after.)
  - Edit, rename, delete, mark one as the **default** outfit.
- **Default outfit** replaces today's "read the outfit from the persona card" fallback when a chat starts with no clothes shown. The card fallback stays for personas with no wardrobe.
- **Agent use (optional):** the agent request gets the outfit names and their slots. When the chat says "she changed into her gym clothes", it fills the slots from the "Gym" outfit instead of inventing pieces. The main model never sees the wardrobe, only what is worn.
- **Agent never writes the wardrobe.** Only the author adds, edits or deletes outfits.

## 3. Speaking row removed

`language` leaves `AGENT_ROWS` and the prompt. Stored `language` rows are dropped on read. If someone wants it back, an author row ("Speaking") still works as plain context.

## 4. Token cost

- Agent prompt: the Speaking rule goes; the Outfit rule becomes slot rules (about the same length). Wardrobe adds roughly 15–25 tokens per saved outfit to the agent request only, and only when agent use is on.
- Agent output: smaller, since only changed slots are written.
- Main prompt: unchanged shape, one Speaking line shorter.

## Decisions (2026-12-16)

- Slots: Outerwear, Top, Bottom, Underwear, Legwear, Footwear, Accessories; pieces use the Intimacy Tracker's item / state / where shape, kept simple.
- Wardrobe: per persona, shared by every chat with that persona.
- The agent reads the wardrobe (names and pieces) and never writes it.
- Wardrobe holds whole outfits and single pieces.
- Speaking row removed.

## As built (0.2.0)

- Storage: the outfit stays a row with id `outfit`; `value` is the composed line (Modern Intimacy Tracker reads it unchanged), plus `slots` and `previous`. Wardrobe document `modern-persona-tracker:wardrobe:<personaId>`, kind `modern-persona-tracker-wardrobe`.
- Agent reads and writes pieces as compact text, `"Navy coat [off: on the hall peg]"`; objects are accepted too. `{"wear":"<outfit name>"}` puts a saved outfit on before any `outfit` changes.
- Routes: `PUT /chats/:chatId/wardrobe`, `POST /chats/:chatId/wear`; `GET /rows` now also returns `wardrobe` (null without a persona).
- Panel fix found while testing: background polls and saves replaced the row objects that on-screen controls were bound to, so edits could be lost (also in 0.1.x). Saves that overlap now queue.
