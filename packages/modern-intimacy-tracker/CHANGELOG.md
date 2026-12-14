# Changelog

## 0.1.1 — 2026-12-14

- The tracker now runs in its own request instead of sharing one with other agents on the same connection. A shared request with Character Tracker could outgrow a local model's context and fail. Marinara keeps the settings of an agent you already added, so for one added before this version, turn off **Batch with other agents** in its agent settings.

## 0.1.0 — 2026-12-14

First package version. Tracks intimate scenes in Roleplay chats: an intimate mode switch the tracker can ask to turn on, position and contact, clothing out of place on top of the outfits other trackers keep, arousal and fatigue as named stages with a per-character profile, release and refractory, supplies, and when people were last intimate. Each reply and swipe keeps its own scene; profiles, supplies and last-intimate records are shared across chats.
