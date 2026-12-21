# Changelog

## 2.3.1 — 2026-12-20

- Works again with Marinara Engine 2.5.4. After the update, this section kept saying the device needs Admin Access, and entering the Admin Secret didn't help: Engine 2.5.4 keeps admin access in a browser cookie, and this section's requests weren't sending what the Engine checks for it. Older Engines still work as before.

## 2.3.0 — 2026-12-20

- Each check has a **What it read** toggle: the lorebook entries it used, with their lorebook, the character cards by name, and the tracker text exactly as the model got it. Checks from earlier versions don't have it.
- Fixed a repeated sentence in the prompt's context rule.

## 2.2.0 — 2026-12-20

- **Also read** settings, each on by default:
  - **Character cards:** your persona's and the characters' descriptions.
  - **Trackers:** the scene (time, place, weather) and the Modern Character and Persona Tracker rows, such as outfits. Private thoughts are left out.
  - **Lorebook entries:** only entries whose keys match the draft or the messages the coach reads, by the chat's keyword and regex rules. **Lorebook entries, at most** caps them, 8 by default.
- When the model's context is full, the oldest earlier messages go first, then lorebook entries, cards and trackers.
- Continuity notes now cover the cards, trackers and lorebook entries.
- Each check lists everything it read.

## 2.1.0 — 2026-12-20

- New **Earlier messages** setting: how many story messages before the last reply the coach reads, yours and your partner's. 6 by default, up to 40. It used to read only your last two messages.
- The coach fits the earlier messages to the model's context, leaving out the oldest when they don't fit, and each check says how many it read.
- The **Check draft** hint now says the coach reads the recent story, not only the message box.

## 2.0.0 — 2026-12-20

- Rebuilt as a package. The coach now checks your draft before you send it, when you select **Check draft**, instead of running after every message.
- Scene craft only: agency, POV, tense, continuity, response, showing, pacing and openings. Spelling and grammar are left to Huginn.
- Every problem at once, as notes with optional rewordings of your own words. The coach never edits the draft.
- Other characters' physical beats are allowed: moving them or placing them where the scene needs them is not an agency note.
- Notes whose quote isn't in the draft, narration notes about speech, and options that add new content are left out in code.
- A tracker-window section with every note, earlier checks, recurring categories and per-chat settings.
