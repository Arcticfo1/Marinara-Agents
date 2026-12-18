# Modern Character Tracker

Keeps track of the characters in your Roleplay chats and gives their state to the model every turn. For each character it tracks the **Outfit**, piece by piece in clothing slots, plus **Condition**, **Sleep & food**, **Doing right now**, **Carrying** and private **Thoughts**. Each character card gets a **wardrobe** of saved outfits. Minor NPCs get a short entry, and the story **remembers** how they look, so someone who comes back looks the same. It works like Modern Persona Tracker, for everyone except your persona.

It works alongside Marinara's built-in **Character Tracker**. The built-in tracker still decides who is in the scene, because other parts of Marinara use that list: group chats that pick who's present, lorebooks, memory and other agents' context. With the prompt below it keeps only names, emoji and mood. This tracker takes over looks, clothes, belongings, condition and thoughts.

## Set up a chat

1. Install **Modern Character Tracker** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Character Tracker**. Choose its connection. It runs in its own request: leave **Batch with other agents** off.
3. Keep the built-in **Character Tracker** in the chat, and give it the presence-only prompt below, so the two don't track the same things.
4. Open the tracker window. The **Characters (Modern)** section shows a card for each character. Select a card's name to open or close it. The rerun button beside the header runs only this tracker again on the latest message.

If you set up the tracker before version 0.1.1, open its agent settings and check **Max tokens**. Raise it to 2000 if it still says 900; a scene with several characters needs the room.

This tracker also works without the built-in one. Every card character of the chat then counts as in the scene, unless the story shows them leaving.

### A presence-only prompt for the built-in Character Tracker

Open the built-in Character Tracker's settings in the chat and replace its prompt with this. It still decides who is in the scene, so group chats, lorebooks, memory and other agents keep that list. It writes only a name, an emoji and a one-word mood. Its block in the main prompt shrinks to one short line per character, such as "😀 Mira (mood: tense)". The first time it runs, it clears the old appearance, outfit and thoughts.

```text
When the host explicitly says "tracker_incremental_updates: supported", use incremental output for presentCharacters: {"updates": [rows], "removed": ["existing identity"]}. Include only added/changed rows and changed properties; omitted values stay unchanged. Omit untouched groups; return {} for no changes. Match exact existing names. Remove only explicitly retired rows; never change/remove locked rows. Prefer exact characterId, otherwise an unambiguous existing name.
Without that host marker, return the full presentCharacters array.

Track who is present in the scene after the latest assistant message: card characters, party members and NPCs. Do NOT include the player's {{user}}.
Respond ONLY with valid JSON: {"presentCharacters": [{"characterId": "ID or name", "name": "display name", "emoji": "1 emoji", "mood": "one word", "appearance": null, "outfit": null, "thoughts": null}]}
Rules:
1. Characters persist until they clearly leave or the scene moves away from them. Add new arrivals immediately with name, emoji and mood.
2. Another tracker keeps looks, clothes, condition and thoughts. Always write "appearance": null, "outfit": null and "thoughts": null for new arrivals, and for any existing character whose appearance, outfit or thoughts is not null yet. Never write any of them as text.
3. Change mood only when the latest narrative changes it.
4. Never write stats or customFields.
```

To keep HP, MP and other stats, for example for combat, replace rule 4 with: `4. Track HP, MP and other card stats realistically; use card initial values as maximums. Write "stats": [{"name": "string", "value": number, "max": number, "color": "hex"}] only when a value changes.`

## Rows

| Rows | Written by | You can |
| --- | --- | --- |
| The tracker rows | The tracker, once the chat establishes them | Edit, lock, empty, turn off |
| Any row you add to a character | You only. The tracker reads it as context and never changes it | Rename, edit, lock, delete |

- **Lock** a row or a clothing slot to stop the tracker from changing it, for that character only.
- **Turn off** a tracker row with its × button. It turns off for every card character in the chat, or for every NPC, since the two have separate sets. Turned-off rows are listed at the bottom of the section; select one to turn it back on. New chats start with Unanswered messages off for card characters, and Sleep & food, Carrying and Unanswered messages off for NPCs.
- Each reply and each swipe keeps its own state. Swiping to a different reply shows the state saved with it. Your edits apply to the newest reply.
- There's no Mood row. Mood stays with the built-in tracker.

## Thoughts

Thoughts are what a character is thinking and hasn't said. The model gets them with a rule about who may see them:

- When one character answers in a chat with several (a group chat set to individual replies), only that character's thoughts go into the prompt. The others' stay out, so nobody reads minds.
- In a chat with one character, or a merged group reply, everyone's thoughts go in, as they did with the built-in tracker.
- The panel always shows everyone's thoughts to you.

## Outfit and wardrobe

The outfit works as in Modern Persona Tracker: seven slots (Outerwear, Top, Bottom, Underwear, Legwear, Footwear, Accessories), each piece **on**, **open**, **pushed aside**, **half off** or **off** with where it was left. Select the pencil to edit a character's outfit.

Each card character has one wardrobe, shared by every chat with that card. Open **Wardrobe** at the bottom of the card. Save the current outfit under a name, save single pieces with the bookmark, put an outfit on with **Wear**, and star a default for chats that start without clothes shown. The tracker reads the wardrobe and puts a saved outfit on when the story says so; it never changes the wardrobe.

When a chat starts and the story hasn't shown clothes, the tracker uses the starred outfit, or else the outfit described in the card. In a chat that already has outfits from the built-in tracker, the first turn keeps that text as the outfit, and the tracker sorts it into slots. It runs after a reply, so the panel stays empty until the first reply after you add it.

The tracker keeps clothes as they are unless the story changes them. It never empties a slot that has clothes in it; to remove a piece for good, delete it in the panel.

## NPCs

NPCs are the minor characters the story brings in without a card: a barista, a delivery driver, a neighbour. They get a short entry (Looks, Outfit, Condition, Doing right now, Thoughts) and no wardrobe.

- **Looks** are lasting traits such as face, hair and build. The story remembers them, across every chat in the same chat group. When a remembered NPC is named again, the model gets their looks and what they last wore, so Dave comes back with the same red beard.
- An NPC who leaves the scene moves under **Not here**. The × on an NPC's card stops tracking them in this chat; the story still remembers them.
- **Remembered NPCs** at the bottom of the section lists the story's NPCs who aren't in this chat. Edit their looks there, or forget one.

## Using another device

Editing uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
