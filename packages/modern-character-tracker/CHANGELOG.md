# Changelog

## 0.3.0 — 2026-12-26

- **Sleep & food** is now two bars, Sleep and Food. They run down with story time, from Modern Calendar's clock or World State's. You can drag or lock each one, and swipes restore them.
- Settings for each character, shared by every chat with the card: hours of sleep needed, usual bedtime, how soon they get hungry, how it shows and what the main model reads.
- The main model reads far less about tiredness: nothing while someone is fine, then one short line without causes for three replies after a change. Exhausted and Starving stay in.
- **Condition** no longer holds tiredness, hunger or caffeine. Caffeine isn't tracked any more.
- Old text in Sleep & food isn't carried over. The bars start at what is normal for the time of day.
- If you changed this tracker's prompt, reset it to the default. The bars can't read the old one's answers.
- Minor NPCs have no bars.

## 0.2.2 — 2026-12-24

- Long outfits stay whole. Descriptions were cut at 300 characters, so pieces named near the end were lost. The limit is now 1200, and 160 for one piece.
- An outfit sorted from a cut description, or one you edit on the card, is sorted again the next time it's worn.
- One outfit can offer choices, such as "White shirt / Light blue shirt". The tracker picks one each time it goes on, and not the last one again.
- Glasses and watches stay on through a change of clothes. The old outfit's tie doesn't.
- When the story changes a character into one of the card's **Forms**, or back, the card follows in that chat, swipes included. **Wardrobe** lists the forms with a **Change** button.
- The tracker's model gets one line per saved outfit, so a big wardrobe costs far less. An outfit worn for the first time is sorted into slots a turn later.
- **Wear** no longer loses an unsorted outfit when accessories were worn.

## 0.2.1 — 2026-12-21

- Fixes 0.2.0 never showing up in Marinara. The package asks to edit characters, and Marinara hides any package that does so without declaring a new enough Engine. It now declares one, so it needs Marinara Engine 2.5.3 or later. Card wardrobes still need 2.5.4.

## 0.2.0 — 2026-12-21

- On Marinara Engine 2.5.4 and later, saved outfits live in each character card's own **Wardrobe**. Outfits saved in the tracker are copied onto the card the first time it runs. Saved single pieces stay in the tracker.
- When the story puts on a saved outfit, the card wears it in that chat too, so pictures, the avatar and sprites match. Other clothes change only the tracker's slots. A checkbox under **Wardrobe** turns this off for a chat.
- Swiping back to an earlier reply puts that reply's outfit back on the card, unless you changed it yourself since.
- An outfit made in the card editor is sorted into slots the first time it's worn.
- **Wardrobe** shows outfit pictures, the outfit worn in this chat and the card's Forms.
- Asks for two more permissions: changing chats and editing characters.

## 0.1.3 — 2026-12-20

- Works again with Marinara Engine 2.5.4. After the update, this section kept saying the device needs Admin Access, and entering the Admin Secret didn't help: Engine 2.5.4 keeps admin access in a browser cookie, and this section's requests weren't sending what the Engine checks for it. Older Engines still work as before.

## 0.1.2 — 2026-12-18

- In Safari, the tracker window no longer jumps back to the top when this section redraws, such as after a save or when the agent updates it. The window keeps its place.

## 0.1.1 — 2026-12-17

- Outfits no longer lose pieces on the next turn. The prompt now treats everything already in the tracker, including what you typed in, as settled, and the tracker ignores a reply that would empty a slot that has clothes in it. Pieces taken off stay listed as off.
- Outfits from the built-in Character Tracker are now kept on the first turn, even when the model doesn't sort them into slots straight away. Before, they could be lost once the built-in tracker cleared its outfit field.
- A built-in tracker row that carries only a card character's name now counts as that character, instead of a second NPC.
- The tracker's reply can be longer (2000 tokens), so a scene with several characters isn't cut off.

## 0.1.0 — 2026-12-17

First package version. Keeps each character's outfit in clothing slots, condition, sleep and food, activity, belongings and private thoughts, for card characters and NPCs, and gives them to the model every Roleplay turn.

- Works alongside the built-in Character Tracker, which keeps who's present, mood, appearance and stats. The README has a lean prompt for it.
- Thoughts go only to the speaking character when one of several characters answers.
- A wardrobe for each character card, shared by every chat with that card.
- The story remembers its NPCs' looks and last outfit, and reminds the model when one is named again.
- Each reply and swipe keeps its own state. Rows and clothing slots can be locked per character; rows can be turned off for all card characters or all NPCs.
