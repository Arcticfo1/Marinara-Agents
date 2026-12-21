# Changelog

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
