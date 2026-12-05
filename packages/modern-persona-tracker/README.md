# Modern Persona Tracker

Keeps track of your persona's physical state in Roleplay chats and gives it to the model every turn. It writes four rows: **Outfit**, **Condition**, **Doing right now** and **Carrying**. You can add your own rows, such as Mood, Money or Notes, and the model reads those too.

## Set up a chat

1. Install **Modern Persona Tracker** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Persona Tracker**. Choose its connection.
3. Open the tracker window. The **Modern Persona Tracker** section shows the rows.

It needs no other tracker. Its rows go into the prompt on their own.

## Rows

| Rows | Written by | You can |
| --- | --- | --- |
| Outfit, Condition, Doing right now, Carrying | The tracker, once the chat establishes them | Edit, lock, clear |
| Any row you add | You only. The tracker reads it as context and never changes it | Rename, edit, lock, delete |

- **Lock** a row to stop the tracker from changing it. A cleared tracker row comes back when the story gives evidence for it, unless it's locked.
- Each reply and each swipe keeps its own rows. Swiping to a different reply shows the rows that were saved with it. Your edits apply to the newest reply.
- Rows that say "Not established" or are empty aren't sent to the model.
- The tracker never records your persona's thoughts, mood or decisions. Keep a **Mood** row yourself if you want one.

## Using another device

Editing rows uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
