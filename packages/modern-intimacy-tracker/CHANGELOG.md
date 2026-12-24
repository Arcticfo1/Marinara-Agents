# Changelog

## 0.1.22 — 2026-12-24

- Matches the long and swappable pieces in Modern Character Tracker 0.2.2 and Modern Persona Tracker 0.3.2. It reads up to 1200 characters of an outfit instead of 600, and 160 of one piece instead of 60.
- When someone puts on a different shirt, "White shirt: open" no longer carries over from the last one. The same goes for any piece the last outfit listed by name.
- A piece with a comma in it, such as "Ivory blouse, tucked in at the waist", is one line in the clothing list instead of two.

## 0.1.21 — 2026-12-20

- Works again with Marinara Engine 2.5.4. After the update, this section kept saying the device needs Admin Access, and entering the Admin Secret didn't help: Engine 2.5.4 keeps admin access in a browser cookie, and this section's requests weren't sending what the Engine checks for it. Older Engines still work as before.

## 0.1.20 — 2026-12-19

- The calendar date label shows day first, then month, such as "Fri 11/12" for 11 December, to match Modern Calendar 0.4.4.

## 0.1.19 — 2026-12-18

- In Safari, the tracker window no longer jumps back to the top when this section redraws, such as after a save or when the agent updates it. The window keeps its place.

## 0.1.18 — 2026-12-18

- Outfits from Modern Character Tracker are read from its newest saved state, so the intimacy tracker no longer lags a reply behind it, and a rerun sees the outfit it just wrote. Who is in the scene still comes from before the newest reply, so the agent's refs don't shift.
- The panel shows each character's outfit as the trackers have it now: Modern Character Tracker first, then the built-in Character Tracker, then the outfit from the intimacy tracker's last turn. NPCs Modern Character Tracker has in the scene show up before the intimacy tracker's next turn.
- The clothing list reads the outfit format of Modern Persona Tracker and Modern Character Tracker: everything after "Off:" is off, with where it was left, and pieces marked "(open)", "(pushed aside)" or "(half off)" show that state.

## 0.1.17 — 2026-12-18

- Each story now keeps its own supplies and last-intimate lists by default. Sharing across stories is the option: **Share this story's supplies and last-intimate records with other stories** under **Settings**. A story that already had last-intimate records in the shared list keeps it until you switch it off.
- The panel lists last intimate only for people in the chat, so records from other stories' people no longer show.

## 0.1.16 — 2026-12-17

- Reads characters' and NPCs' outfits from Modern Character Tracker when it's installed, and falls back to the built-in Character Tracker. NPCs that only Modern Character Tracker has in the scene are included too.

## 0.1.15 — 2026-12-17

- A story date from Modern Calendar shows without its year, such as "Fri 12/11", in the panel and in the prompt.

## 0.1.14 — 2026-12-16

- Ready for a running story clock from Modern Calendar. When the calendar's clock includes a story-minute count, last intimate shows "3 days ago" without a dated calendar, and time between replies counts by it. The calendar doesn't write it yet, so nothing changes until it does.
- Last intimate can be typed as a time ago, such as "3 days ago", "a week ago" or "yesterday", counted back from the story time now.

## 0.1.13 — 2026-12-16

- Fixed clothing set to **on** not sticking. An item added as on is now created and stays in the list. A piece the outfit lists as removed can be put back on, and that holds until the story takes it off again; the prompt says it's back on.
- A piece you added stays listed when the tracker reports everyone dressed, now set back on.

## 0.1.12 — 2026-12-16

- A rerun button beside the section header runs only the intimacy tracker again on the latest message, without rerunning the other trackers. Corrections you made on that message still hold.
- In clothing edit mode, the crossed-out eye marks an outfit piece as not worn, for an item the persona or character tracker listed by mistake. It's hidden from the list, the agent won't report it, and the prompt says the person isn't wearing it. The mark lasts until the outfit no longer names the piece; **Show** brings it back sooner.

## 0.1.11 — 2026-12-15

- Repeated releases ramp up. The tracker counts releases per scene and keeps recent rounds, which wear off over story time. Each recent round makes the next release more tiring, on a compounding curve, and slows the build-up toward it. Three new profile settings tune it: **Fatigue ramp** (50%), **Slowdown per round** (25%) and **Round recovery** (2 hours). Sleep clears recent rounds.
- The card shows "Released twice this scene" and "Recent rounds", and the model is told how many times each person released this scene.

## 0.1.10 — 2026-12-15

- The position shows as text: its name, where each person is, and the points of contact. Click the pencil to edit it, as with clothing, so a stray click can't change it.

## 0.1.9 — 2026-12-15

- Add forms stay hidden until you click **Add supply**, **Add last intimate** or **Add item**, like **Add field**.
- Clothing is one list: every piece of the outfit, with the changed ones showing their state and where they are, instead of the outfit text and a separate list of changes. The pencil opens an edit mode to set each piece's state and where it is, and to add pieces the outfit doesn't name. A piece you add stays until you remove it, set it back on, or the tracker reports everyone dressed.

## 0.1.8 — 2026-12-15

- Last intimate no longer lists the same moment twice. A person's own entry folds into the pair entry for the same time or later, in the panel and in the prompt. Removing or editing the pair carries it along.
- Last intimate can be edited and added by hand: fix an entry's story time with **Edit**, or add one for a person or a couple, such as one with a history before the chat began.
- Last intimate no longer records the position.

## 0.1.7 — 2026-12-15

- The section can be collapsed, like the built-in tracker sections: click its header (the heart and "Intimacy"). It stays collapsed across chats and reloads on this browser. While collapsed, the header shows "Scene" when intimate mode is on, and a pending "Start intimate mode?" question still shows.

## 0.1.6 — 2026-12-15

- The story decides on release. A climax the story shows is always recorded, even before the edge, during afterglow or with intimate mode off: the bar drops from the release threshold, refractory starts and last intimate is written. If it came before the tracker expected, the panel notes it, such as "Raina's release came early, at 80".
- When the story plainly shows someone on the verge, the agent reports it and their bar catches up to On the edge. Only in a scene, and not during afterglow.
- The prompt names who isn't ready yet as a limit: "Not ready to climax yet: Raina, Silvère. Keep building; climax comes only once they are On the edge." It replaces "No one is close to release yet", which the model read as a status, not a limit.

## 0.1.5 — 2026-12-15

- Smaller gains, so a scene takes several turns to build: slight +1, moderate +3, strong +5, surge +10 (were +3, +8, +15, +25). Drops are unchanged. For a person who should heat up faster, raise their warm-up or build-up speed.

## 0.1.4 — 2026-12-15

- The tracker saves its state on the newest message, whoever wrote it. A run after the model writes your turn no longer recalculates the reply before it, which threw away corrections and applied a fresh change on top.
- A change you make in the panel holds when the trackers run on the same message again.
- Each card shows what the tracker reported for that person on the message on screen, such as “surge”, +12.5. Only you see it.
- The agent is told that kissing, undressing or straddling is “strong” at most, and to count only what is new since its last turn.

## 0.1.3 — 2026-12-14

- Gains shrink near the top of the bar. From Heated, everyday touch barely moves it; past the release threshold only sexual contact does. Someone who starts a scene Heated no longer reaches the edge on the way to the bedroom.
- Responsiveness is now two settings: **Warm-up speed**, for calm to interested, and **Build-up speed**, from Heated up, blended in between. Both apply all the time, not only in a scene. A profile saved earlier uses its one value for both.
- Outside a scene, a reply with no change for someone lets their bar cool 2 points toward their baseline, so it no longer sits at the everyday ceiling.
- The default everyday ceiling is now 70. A profile you saved keeps its own.
- The prompt names people where the tracker had written "p1" or "p2", and gives the full release rule only once someone is On the edge.

## 0.1.2 — 2026-12-14

- Rerunning the trackers on a reply no longer adds the same arousal change a second time. A rerun now starts from the state before that reply, so it replaces what the tracker wrote, supplies and last intimate included.
- New profile setting, **How they show it**: Bold, Hints, Hidden or Flustered, plus your own words. The model reads it with the person's stage outside a scene.
- The prompt now gives each stage a short meaning and says whether arousal is rising or cooling, still without numbers.
- The tracker's change words now come with a guide to what each one is for, and with intimate mode off a gain is never more than "strong".

## 0.1.1 — 2026-12-14

- The tracker now runs in its own request instead of sharing one with other agents on the same connection. A shared request with Character Tracker could outgrow a local model's context and fail. Marinara keeps the settings of an agent you already added, so for one added before this version, turn off **Batch with other agents** in its agent settings.

## 0.1.0 — 2026-12-14

First package version. Tracks intimate scenes in Roleplay chats: an intimate mode switch the tracker can ask to turn on, position and contact, clothing out of place on top of the outfits other trackers keep, arousal and fatigue as named stages with a per-character profile, release and refractory, supplies, and when people were last intimate. Each reply and swipe keeps its own scene; profiles, supplies and last-intimate records are shared across chats.
