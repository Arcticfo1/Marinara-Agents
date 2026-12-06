# Modern Calendar

One calendar for your persona and the characters of a Roleplay chat. It keeps the story date and time, dated plans and appointments, and everyone's weekly routines, and tells the model what's coming up. Because everyone is in one calendar, the model can see when your persona and a character are both free, and plans line up.

## Set up a chat

1. Install **Modern Calendar** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Calendar**. Choose its connection.
3. Open the tracker window. The **Modern Calendar** section shows the story time, what's coming up and the routines.

It needs no other tracker. If **World State** runs in the chat, the calendar reads its date and time as a hint.

## What it keeps

| Part | What it is | Who writes it |
| --- | --- | --- |
| Story time | The story's date, or just the weekday, and the time of day. Each chat keeps its own. | The calendar, when the chat shows time passing. You can set it. |
| Events | Plans, appointments, dates and deadlines on a day, with who takes part. | The calendar, once a plan is agreed. You can add, edit, mark done, lock and delete them. |
| Routines | What someone usually does on certain weekdays, such as a work shift or a class. | The calendar, when the chat states a habit. You can add them, or import a character's Conversation schedule. |

- **Lock** an entry to stop the calendar from changing it.
- The calendar never adds a plan someone only suggested. Your persona agrees to a plan only in your own messages.
- Each reply's changes belong to it. Swiping to another reply, or deleting it, takes that reply's changes away, as Marinara's own trackers do. Your own edits stay.
- **Week** opens a seven-day view from the story date, with everyone's routines and plans side by side.

## Which chats share a calendar

Marinara groups related chats of a story, such as branches and other chat files for the same characters. Those chats share one calendar, and each keeps its own story time. A chat outside any group has its own calendar. Separate stories never mix.

## What the model sees

Each Roleplay turn, the calendar adds a short block to the prompt:

- the story date and time;
- today's routines of your persona and the characters in the scene;
- planned events for the next seven days, and plans without a date.

It also tells the model that only the people listed for a plan know about it, unless the story shows otherwise.

## Conversation schedules

Characters can have a weekly schedule in Conversation mode. **Import Conversation schedules** in the Routines list copies those schedules into the calendar as routines. The same activity on several days becomes one routine. Importing again replaces the earlier copy, except routines you locked. The calendar never writes back to a character's Conversation schedule. Personas have no Conversation schedule in Marinara, so add your persona's routines yourself or let the calendar pick them up from the chat.

## Using another device

Editing the calendar uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
