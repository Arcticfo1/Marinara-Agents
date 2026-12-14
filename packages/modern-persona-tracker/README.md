# Modern Persona Tracker

Keeps track of your persona's physical state in Roleplay chats and gives it to the model every turn. It writes seven rows: **Outfit**, **Condition**, **Sleep & food**, **Doing right now**, **Carrying**, **Speaking** and **Unanswered messages**. The section opens with your persona's picture and name. You can add your own rows, such as Mood, Money or Notes, and the model reads those too.

## Set up a chat

1. Install **Modern Persona Tracker** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Persona Tracker**. Choose its connection. It runs in its own request rather than sharing one with other agents: leave **Batch with other agents** off.
3. Open the tracker window. The **Modern Persona Tracker** section shows the rows.

It needs no other tracker. Its rows go into the prompt on their own.

## Rows

| Rows | Written by | You can |
| --- | --- | --- |
| The seven tracker rows | The tracker, once the chat establishes them | Edit, lock, empty, turn off |
| Any row you add | You only. The tracker reads it as context and never changes it | Rename, edit, lock, delete |

- **Lock** a row to stop the tracker from changing it. If you empty a tracker row, it comes back when the story gives evidence for it, unless it's locked.
- **Turn off** a tracker row you don't use with its × button. The tracker stops filling it and the model stops seeing it. Turned-off rows are listed under the others; select one to turn it back on. Location isn't a row because World State already tracks it. Work and upcoming plans aren't rows either; they belong in an agenda.
- Each reply and each swipe keeps its own rows. Swiping to a different reply shows the rows that were saved with it. Your edits apply to the newest reply.
- Tracker rows that are on always show, even when empty. An empty row isn't sent to the model.
- The chat decides the outfit. Until the chat shows what your persona is wearing, the tracker uses the outfit described in your persona card (Appearance or Description). If the card lists several outfits, it uses the one the scene points to, or leaves Outfit empty. It doesn't invent clothes. Put the outfit in the card, or type it into the row, if you want a starting point.
- Phones, keys, wallets and bags go in **Carrying**, not **Outfit**.
- The tracker never records your persona's thoughts, mood or decisions. Keep a **Mood** row yourself if you want one.

## Using another device

Editing rows uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
