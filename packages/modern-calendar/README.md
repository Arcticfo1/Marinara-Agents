# Modern Calendar

One calendar for your persona and the characters of a Roleplay chat. It keeps the story date and time, the place and weather, dated plans and appointments, birthdays and anniversaries, and everyone's weekly routines, and tells the model what's coming up. Because everyone is in one calendar, the model can see when your persona and a character are both free, and plans line up.

## Set up a chat

1. Install **Modern Calendar** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Calendar**. Choose its connection. It runs in its own request rather than sharing one with other agents: leave **Batch with other agents** off.
3. Open the tracker window. The **Modern Calendar** section shows the story time and place, what's coming up, birthdays and anniversaries, and the routines.

It needs no other tracker, and it can take the place of World State. See [Instead of World State](#instead-of-world-state).

## What it keeps

| Part | What it is | Who writes it |
| --- | --- | --- |
| Story time and place | The story's date, or just the weekday, the time of day, the location, the weather and the temperature. Each chat keeps its own. | The calendar, when the chat shows time passing or the scene moving. You can set them; in the panel you pick a full date. |
| Events | Plans, appointments, dates and deadlines on a day, with who takes part. | The calendar, once a plan is agreed, or as soon as the story mentions a meeting, shift or deadline someone already has. You can add, edit, mark done, lock and delete them. |
| Birthdays and anniversaries | Dates that come back every year. | The calendar, when the chat mentions one. You can add, edit, lock and delete them. |
| Routines | What someone usually does on certain weekdays, such as a work shift or a class. | The calendar, when the chat states a habit. You can add them, or import a character's Conversation schedule. |

- **Lock** an entry to stop the calendar from changing it.
- **Lock** any one of date, time, location, weather and temperature with the lock beside it. The calendar leaves that field alone and still updates the others. Locks belong to the chat they're set in.
- Only the people taking part in an event know about it, unless you add others under **Also knows about it** or tick **Everyone knows**. The model is told who knows.
- The calendar never adds a plan someone only suggested. Your persona agrees to a new plan only in your own messages. A meeting or shift the story says your persona already has is added like anyone else's. Early in a chat the agent also reads the opening message in full, so appointments the intro sets up are picked up.
- Each reply's changes belong to it. Swiping to another reply, or deleting it, takes that reply's changes away, as Marinara's own trackers do. Your own edits stay.
- **Week** opens a seven-day view from the story date, with everyone's routines and plans side by side.
- Click the **Calendar** header to fold the section away. The fold is remembered. The rerun button beside it runs only the calendar again on the latest reply.

## No years

Stories here never name a year. The calendar shows a date as a weekday with day and month, in that order, such as "Friday 11/12" for 11 December, and the model sees it the same way. When you set the date, pick any day in the date picker: the year you pick sets which weekday the day falls on, and it never shows. The calendar agent writes dates as month and day, and the calendar places them in the year nearest the story date, so a plan for 3 January made in December lands after New Year.

## How the clock runs

Story time passes with every reply. The calendar agent estimates how long the newest messages took in the story, and the calendar moves the time on by that much:

- The agent judges the time from what happens in the reply, even when no time is named. A short exchange moves the clock about 2 minutes; a longer conversation, an errand or a run around the block, more. A meal moves it about an hour, and a night's sleep moves it to the morning.
- A jump the story states, such as "an hour later" or "a week later", moves it that far.
- Past midnight, the date or weekday turns over.
- A time written as a word, such as "evening", stays a word until the part of the day changes. Then it reads "night", "morning" and so on. A clock time such as "18:40" counts on in minutes.
- When the chat names a date, weekday or time, the calendar uses it. It never moves the clock backwards: an earlier time within three hours is ignored, and one further back counts as the next day.
- **Lock** the time to hold it where it is.

Swiping or deleting a reply takes its time away too. Running the calendar again on the same reply, with the rerun button for example, redoes that reply from the turn before it, so the time doesn't add up twice. Setting the time yourself in the panel takes your value as written.

The calendar also keeps a running count of story minutes for the whole story. Other trackers, such as Modern Intimacy Tracker, read it to tell how long ago something happened, even when the story has no date.

## Instead of World State

The calendar keeps the same five fields as Marinara's **World State** tracker: date, time, location, weather and temperature. It updates them in the same agent call as the plans and routines, so you can remove World State from the chat and save its call.

If the chat had World State, the calendar fills in a date, time or place it doesn't have yet from World State's last values, so the story keeps its place. Values the calendar already has are its own. While World State is still in the chat, the tracker window reminds you that it runs a call of its own.

Without World State, a chat loses the things that read World State's fields:

- World State's display of the date, time and weather in the chat. The calendar shows them in the tracker window instead;
- World State's custom fields;
- backgrounds pinned to a location, which change when World State's location changes.

Keep World State in a chat that needs one of those. The calendar still works beside it, but both then keep the same fields with separate calls.

## Which chats share a calendar

Marinara groups related chats of a story, such as branches and other chat files for the same characters. Those chats share one calendar, and each keeps its own story time, place and locks. A chat outside any group has its own calendar. Separate stories never mix.

## What the model sees

Each Roleplay turn, the calendar adds a short block to the prompt:

- the story date and time;
- the place and weather;
- today's routines of your persona and the characters in the scene;
- planned events for the next seven days, and plans without a date;
- birthdays and anniversaries in the next two weeks.

It also tells the model that only the people listed for a plan know about it, unless the story shows otherwise.

## Conversation schedules

Characters can have a weekly schedule in Conversation mode. **Import Conversation schedules** in the Routines list copies those schedules into the calendar as routines. The same activity on several days becomes one routine. Importing again replaces the earlier copy, except routines you locked. The calendar never writes back to a character's Conversation schedule. Personas have no Conversation schedule in Marinara, so add your persona's routines yourself or let the calendar pick them up from the chat.

## Using another device

Editing the calendar uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
