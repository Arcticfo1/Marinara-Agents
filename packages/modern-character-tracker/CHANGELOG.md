# Changelog

## 0.1.0 — 2026-12-17

First package version. Keeps each character's outfit in clothing slots, condition, sleep and food, activity, belongings and private thoughts, for card characters and NPCs, and gives them to the model every Roleplay turn.

- Works alongside the built-in Character Tracker, which keeps who's present, mood, appearance and stats. The README has a lean prompt for it.
- Thoughts go only to the speaking character when one of several characters answers.
- A wardrobe for each character card, shared by every chat with that card.
- The story remembers its NPCs' looks and last outfit, and reminds the model when one is named again.
- Each reply and swipe keeps its own state. Rows and clothing slots can be locked per character; rows can be turned off for all card characters or all NPCs.
