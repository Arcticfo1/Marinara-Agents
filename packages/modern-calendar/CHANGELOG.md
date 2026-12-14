# Changelog

## 0.2.1 — 2026-12-14

- The tracker now runs in its own request instead of sharing one with other agents on the same connection. A shared request with Character Tracker could outgrow a local model's context and fail. Marinara keeps the settings of an agent you already added, so for one added before this version, turn off **Batch with other agents** in its agent settings.

## 0.2.0 — 2026-12-10

- The calendar now keeps the scene's location, weather and temperature as well as the date and time, and shows them to the model. One agent call covers what the calendar and World State did with two, so a chat can drop World State.
- Lock any one of date, time, location, weather and temperature. The calendar then leaves that field alone and still updates the rest.
- In a chat that had World State, the calendar fills in a missing date, time or place from World State's last values. While World State is still on, the tracker window suggests removing it.
- Birthdays and anniversaries: dates that come back every year, with the age or the number of years when the year is known. They show in Coming up, in the week view and to the model two weeks ahead.
- A weekday alone, such as "Saturday" for the next morning, now moves a known story date forward to that day.

## 0.1.0 — 2026-12-06

First package version. Keeps one calendar for your persona and the characters of a chat: the story date and time, dated plans and appointments, and weekly routines. Related chats and branches of a story share it; other stories keep their own. An agent adds and updates entries from what the chat establishes, and each reply's changes go away with its swipe. The tracker window shows the story time, what's coming up and everyone's routines, with a week view. Characters' Conversation schedules can be imported as routines. The model gets the story time, today's routines of the people in the scene and the next week of plans.
