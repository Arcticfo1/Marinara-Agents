# Changelog

## 0.4.0 — 2026-12-26

- **Sleep & food** is now two bars, Sleep and Food. They run down with story time, from Modern Calendar's clock or World State's. You can drag or lock each one, and swipes restore them.
- Settings for your persona, shared by its chats: hours of sleep needed, usual bedtime, how soon they get hungry, how it shows and what the main model reads.
- The main model reads far less about tiredness: nothing while someone is fine, then one short line without causes for three replies after a change. Exhausted and Starving stay in.
- **Condition** no longer holds tiredness, hunger or caffeine. Caffeine isn't tracked any more.
- Old text in Sleep & food isn't carried over. The bars start at what is normal for the time of day.
- If you changed this tracker's prompt, reset it to the default. The bars can't read the old one's answers.

## 0.3.2 — 2026-12-24

- Long outfits stay whole. Descriptions were cut at 300 characters, so pieces named near the end were lost. The limit is now 1200, and 160 for one piece.
- An outfit sorted from a cut description, or one you edit on the card, is sorted again the next time it's worn.
- One outfit can offer choices, such as "White shirt / Light blue shirt". The tracker picks one each time it goes on, and not the last one again.
- Glasses and watches stay on through a change of clothes. The old outfit's tie doesn't.
- When the story changes your persona into one of the card's **Forms**, or back, the card follows in that chat, swipes included. **Wardrobe** lists the forms with a **Change** button.
- The tracker's model gets one line per saved outfit, so a big wardrobe costs far less. A new outfit is sorted into slots a turn later.
- **Wear** no longer loses an unsorted outfit when accessories were worn.
- The default **Max tokens** is now 1200. Older installs may still say 600.

## 0.3.1 — 2026-12-21

- Fixes 0.3.0 never showing up in Marinara. The package asks to edit characters, and Marinara hides any package that does so without declaring a new enough Engine. It now declares one, so it needs Marinara Engine 2.5.3 or later. Card wardrobes still need 2.5.4.

## 0.3.0 — 2026-12-21

- On Marinara Engine 2.5.4 and later, saved outfits live in the persona card's own **Wardrobe**. Outfits saved in the tracker are copied onto the card the first time it runs. Saved single pieces stay in the tracker.
- When the story puts on a saved outfit, the persona card wears it in that chat too, so pictures and the avatar match. Other clothes change only the tracker's slots. A checkbox under **Wardrobe** turns this off for a chat.
- Swiping back to an earlier reply puts that reply's outfit back on the card, unless you changed it yourself since.
- An outfit made in the persona editor is sorted into slots the first time it's worn. A chat with no clothes shown starts from the card's worn or default outfit.
- **Wardrobe** shows outfit pictures, the outfit worn in this chat and the card's Forms.
- Asks for two more permissions: changing chats and editing characters.

## 0.2.4 — 2026-12-20

- Works again with Marinara Engine 2.5.4. After the update, this section kept saying the device needs Admin Access, and entering the Admin Secret didn't help: Engine 2.5.4 keeps admin access in a browser cookie, and this section's requests weren't sending what the Engine checks for it. Older Engines still work as before.

## 0.2.3 — 2026-12-18

- In Safari, the tracker window no longer jumps back to the top when this section redraws, such as after a save or when the agent updates it. The window keeps its place.

## 0.2.2 — 2026-12-16

- In outfit edit mode the pencil stays in place, and the button that turns the outfit off now sits left of it and asks first. Turning off a slot that has pieces asks first too.

## 0.2.1 — 2026-12-16

- The outfit shows as a short list, one line per slot that has something in it. Select the pencil to edit it: adding, locking and removing pieces, turning slots off and saving pieces to the wardrobe now wait behind it, as in Modern Intimacy Tracker.

## 0.2.0 — 2026-12-16

- The outfit is now split into slots: Outerwear, Top, Bottom, Underwear, Legwear, Footwear and Accessories. Each piece is on, open, pushed aside, half off or off, as in Modern Intimacy Tracker, and a piece that's off keeps where it was left. Lock or turn off each slot on its own.
- New wardrobe for each persona, shared by its chats. Save outfits and single pieces, then put them on with **Wear**. The tracker puts a saved outfit on when the story says so. A starred outfit is worn when a chat starts with no clothes shown.
- Speaking is gone: it added cost for little use.
- The section has a header like the built-in ones: select it to collapse the section (it stays collapsed on this browser), or use the rerun button beside it to run only the persona tracker again on the latest message.
- An outfit from 0.1 shows above the slots until the tracker sorts it into them.
- Fixed: an edit in the tracker window could be lost after a background refresh or while another edit was saving.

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
