# Changelog

## 0.5.1 — 2026-12-20

- Works again with Marinara Engine 2.5.4. After the update, this section kept saying the device needs Admin Access, and entering the Admin Secret didn't help: Engine 2.5.4 keeps admin access in a browser cookie, and this section's requests weren't sending what the Engine checks for it. Older Engines still work as before.

## 0.5.0 — 2026-12-19

- An event can now name people who know about it without taking part, such as an assistant who keeps someone's schedule, or be marked as known to everyone. Set this under **Also knows about it** in the event form. The model sees it in Coming up, such as "Security Assurance (Silvère; also known to Lise)", so those people can mention the event. Before, only the people taking part knew about a plan.
- The agent fills this in when the chat shows someone knows, and marks common knowledge such as a public holiday as known to everyone. For a calendar agent added before this version, reset its prompt to the default to get this.

## 0.4.6 — 2026-12-19

- The agent now sees the chat's opening message in full for the first 20 messages of a chat. Marinara gives agents each earlier message cut to 2,000 characters, so appointments set up further down a long intro were never seen.
- The agent looks for stated appointments in every message it's shown, not only the newest, and adds the ones still ahead of the story time. Narration of what someone "would" do at a set time counts as their schedule.
- For a calendar agent added before this version, reset its prompt to the default to get these.

## 0.4.5 — 2026-12-19

- The agent now adds appointments the story states as already set, such as a meeting at ten or a shift this afternoon, even when the narration only mentions them in passing. Before, it added only plans made and agreed in the chat. This includes your persona's own schedule; it still never makes a new plan for your persona that you haven't agreed to.
- The agent places a time with no day as today if it's still ahead, otherwise tomorrow, and works out "in nine hours" from the story time.
- For a calendar agent added before this version, reset its prompt to the default to get these.

## 0.4.4 — 2026-12-19

- Dates show day first, then month: "Friday 11/12" is 11 December. This covers the panel, the week view and the prompt the model gets. The agent reads a date with slashes in the chat as day/month too; for a calendar agent added before this version, reset its prompt to the default to get that.

## 0.4.3 — 2026-12-18

- In Safari, the tracker window no longer jumps back to the top when this section redraws, such as after a save or when the agent updates it. The window keeps its place.

## 0.4.2 — 2026-12-17

- The story clock and event forms no longer offer a weekday on its own. Pick a date; the year in the picker only sets the weekday. A clock or event the agent saved with only a weekday keeps it until you pick a date.
- The agent writes the location out to the city, such as "Luca's flat, Old Town, Zurich", and adds the country or state once the story leaves the one it started in. For a calendar agent added before this version, reset its prompt to the default to get this.

## 0.4.1 — 2026-12-17

- Running the calendar again on the same reply no longer adds more time. The rerun button, rerunning agents, or anything else that runs the calendar twice on one reply now redoes that reply's changes from the turn before it, so the clock, places and entries come out the same as one run would give. Swiping to a new reply or deleting one already worked this way.
- The agent now judges each reply's time from what happens in it, even when no time is named: about 2 minutes for a short exchange, longer for a long conversation, an errand or a run around the block. For a calendar agent added before this version, reset its prompt to the default to get the new estimate.

## 0.4.0 — 2026-12-17

- Dates no longer use a year. The panel, the week view and the prompt show "Friday 12/11", and the agent reads and writes dates as month and day. The year in the date picker sets which weekday the day falls on, and nothing else. A year in the chat or in World State is ignored.
- Birthdays and anniversaries no longer take a year, so the calendar no longer shows an age or a number of years.
- The section has a header like the other trackers'. Click it to fold the section away; the fold is remembered. The rerun button beside it runs only the calendar again on the latest reply.

## 0.3.0 — 2026-12-17

- The story clock now runs. Each reply, the calendar agent reports how many story minutes the newest messages took, and the calendar moves the time on by that much. Past midnight the date or weekday turns over. A few lines of talk move it a few minutes, a meal about an hour, and "the next morning" to the morning. Before, the time stayed put unless the chat named a new one.
- A time written as a word, such as "evening", stays a word and changes to "night" once enough time has passed. A clock time such as "18:40" keeps counting in minutes.
- The agent no longer moves the clock backwards by naming an earlier time of day. An earlier time within three hours is ignored; one further back is read as the next day.
- The calendar keeps a running count of story minutes. Modern Intimacy Tracker 0.1.14 reads it to tell how long ago something happened when the story has no dated calendar.
- If a reply gives no estimate, the clock moves two minutes.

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
