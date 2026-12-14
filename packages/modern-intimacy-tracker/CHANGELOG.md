# Changelog

## 0.1.2 — 2026-12-14

- Rerunning the trackers on a reply no longer adds the same arousal change a second time. A rerun now starts from the state before that reply, so it replaces what the tracker wrote, supplies and last intimate included.
- New profile setting, **How they show it**: Bold, Hints, Hidden or Flustered, plus your own words. The model reads it with the person's stage outside a scene.
- The prompt now gives each stage a short meaning and says whether arousal is rising or cooling, still without numbers.
- The tracker's change words now come with a guide to what each one is for, and with intimate mode off a gain is never more than "strong".

## 0.1.1 — 2026-12-14

- The tracker now runs in its own request instead of sharing one with other agents on the same connection. A shared request with Character Tracker could outgrow a local model's context and fail. Marinara keeps the settings of an agent you already added, so for one added before this version, turn off **Batch with other agents** in its agent settings.

## 0.1.0 — 2026-12-14

First package version. Tracks intimate scenes in Roleplay chats: an intimate mode switch the tracker can ask to turn on, position and contact, clothing out of place on top of the outfits other trackers keep, arousal and fatigue as named stages with a per-character profile, release and refractory, supplies, and when people were last intimate. Each reply and swipe keeps its own scene; profiles, supplies and last-intimate records are shared across chats.
