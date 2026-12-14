# Changelog

## 0.1.4 — 2026-12-14

- The tracker now runs in its own request instead of sharing one with other agents on the same connection. A shared request with Character Tracker could outgrow a local model's context and fail. Marinara keeps the settings of an agent you already added, so for one added before this version, turn off **Batch with other agents** in its agent settings.

## 0.1.3 — 2026-12-06

- Three new tracker rows from the original plan: **Sleep & food**, **Speaking** and **Unanswered messages**. Location stays with World State.
- Turn off any tracker row you don't want with its × button. The tracker stops filling it and the model stops seeing it. Turned-off rows wait under the list, ready to turn back on.
- The section now opens with your persona's picture and name, like a card in the character tracker, framed with the crop from the persona editor.

## 0.1.2 — 2026-12-05

- When the chat hasn't shown what your persona is wearing, the tracker now uses the outfit in your persona card instead of making one up. If the card has several outfits, it picks the one the scene points to, or leaves Outfit empty.
- Phones, keys, wallets and bags go in Carrying, never in Outfit.
- The tracker window always shows all four rows, so you can fill in an empty one yourself.
- When the tracker says a row is no longer known, the row is cleared instead of showing "Not established" as text.

## 0.1.1 — 2026-12-05

The tracker window now shows the Modern Persona Tracker section. Marinara only draws a package's section when the package also has a button on the chat's tracker bar, so the package now adds one, a hanger icon. On phones that button opens the rows in a dialog.

## 0.1.0 — 2026-12-05

First package version. Tracks the persona's outfit, condition, current activity and carried items, keeps a separate set of rows for each reply and swipe, and adds them to the main prompt every Roleplay turn. Rows can be edited, locked, added and deleted in the tracker window.
