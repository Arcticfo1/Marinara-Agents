# Modern Character Tracker

Keeps track of the characters in your Roleplay chats and gives their state to the model every turn. For each character it tracks the **Outfit**, piece by piece in clothing slots, plus **Condition**, **Sleep** and **Food** bars, **Doing right now**, **Carrying** and private **Thoughts**. Each character card gets a **wardrobe** of saved outfits. Minor NPCs get a short entry, and the story **remembers** how they look, so someone who comes back looks the same. It works like Modern Persona Tracker, for everyone except your persona.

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
- **Turn off** a tracker row with its × button. It turns off for every card character in the chat, or for every NPC, since the two have separate sets. Turned-off rows are listed at the bottom of the section; select one to turn it back on. New chats start with Unanswered messages off for card characters, and Carrying and Unanswered messages off for NPCs. NPCs have no Sleep & food bars.
- Each reply and each swipe keeps its own state. Swiping to a different reply shows the state saved with it. Your edits apply to the newest reply.
- There's no Mood row. Mood stays with the built-in tracker.

## Sleep and food

Two bars, **Sleep** and **Food**, run down as story time passes. Each has five stages:

| Bar | Stages |
| --- | --- |
| Sleep | Rested, Fine, Tired, Worn out, Exhausted |
| Food | Full, Fine, Hungry, Very hungry, Starving |

- **The clock** is Modern Calendar's, or World State's in a chat without it. With neither, the bars move only when the story shows sleep or food, or when you drag them.
- **The tracker's model only reports events**: a character slept, stayed up, or ate a snack, a meal or a big meal. The tracker works out the bars itself. Coffee doesn't count.
- **Drag** a bar to set it, or **lock** it so time and the story stop moving it. Each reply and swipe keeps its own bars. The × turns both off for every card character in the chat.
- **Time skips:** when 4 or more story hours pass at once and the chat says nothing about sleep or food, a character slept and ate as usual. "She was up all night" still counts.

Open **Sleep and food settings** under the bars to fit them to each character. The settings are shared by every chat with that card.

| Setting | What it does | Starts at |
| --- | --- | --- |
| Sleep needed | Someone who does well on 5 hours isn't worn out after a 5-hour night | 8 hours |
| Usual bedtime | When a night is assumed in a time skip, and where the bar starts | 23:00 |
| Hungry after | Hours from a full stomach to Hungry | 5 hours |
| How it shows | Your words, added to what the main model reads, such as "goes quiet, denies it" | empty |
| The model reads | Nothing, only when it's bad (from Worn out or Very hungry), or when it starts to show (from Tired or Hungry) | when it starts to show |
| Eats and sleeps normally in time skips | Clear it for someone who wouldn't | on |

**What the main model reads:** nothing while a character is fine. Otherwise one short line without causes, such as `Worn out: goes quiet, denies it`. It goes in for three replies after a stage changes, then stops, so characters don't fuss over it in every message. Exhausted and Starving stay in. The panel shows the current line under the bars. When one character answers in a chat with several, only that character reads their own line, as with Thoughts.

**Condition** no longer holds tiredness, hunger or caffeine, so they can't come back through that row. A card or lorebook that describes bad sleep or skipped meals still reaches the model; trim it there if the fussing goes on.

Marinara's own Persona Stats can keep Energy and Satiety bars. Use one or the other.

Only card characters have these bars. While someone is out of the scene, they sleep and eat as usual.

## Thoughts

Thoughts are what a character is thinking and hasn't said. The model gets them with a rule about who may see them:

- When one character answers in a chat with several (a group chat set to individual replies), only that character's thoughts go into the prompt. The others' stay out, so nobody reads minds.
- In a chat with one character, or a merged group reply, everyone's thoughts go in, as they did with the built-in tracker.
- The panel always shows everyone's thoughts to you.

## Outfit and wardrobe

The outfit works as in Modern Persona Tracker: seven slots (Outerwear, Top, Bottom, Underwear, Legwear, Footwear, Accessories), each piece **on**, **open**, **pushed aside**, **half off** or **off** with where it was left. Select the pencil to edit a character's outfit.

Each card character has one wardrobe, shared by every chat with that card. Open **Wardrobe** at the bottom of the card. Save the current outfit under a name, save single pieces with the bookmark, put an outfit on with **Wear**, and star a default for chats that start without clothes shown. The tracker reads the wardrobe and puts a saved outfit on when the story says so. It never adds or renames outfits.

When a chat starts and the story hasn't shown clothes, the tracker uses the starred outfit, or else the outfit described in the card. In a chat that already has outfits from the built-in tracker, the first turn keeps that text as the outfit, and the tracker sorts it into slots. It runs after a reply, so the panel stays empty until the first reply after you add it.

The tracker keeps clothes as they are unless the story changes them. It never empties a slot that has clothes in it; to remove a piece for good, delete it in the panel.

### Card wardrobes (Marinara 2.5.4 and later)

From Engine 2.5.4, character cards have their own **Wardrobe**, and the tracker uses it for saved outfits:

- The first time the tracker runs, it copies the outfits you saved in the tracker onto the card. After that, outfits you save or rename in the panel are saved to the card. Add pictures, descriptions and sprite folders in the card editor, and delete outfits there.
- When the story puts on a saved outfit, the card wears it in that chat too, so pictures, the avatar and sprites match. Other clothes change only the tracker's slots; the card keeps the last saved outfit. To stop the switching in a chat, clear **Change the card's outfit or form when the story does** under **Wardrobe**.
- If you swipe back to an earlier reply, the card gets that reply's outfit back before the next reply, unless you changed the card's outfit yourself since.
- An outfit made in the card editor has only a description. When it's first worn, its whole text shows as one line, and the tracker sorts it into slots on its next turn and keeps those pieces with the outfit. If you edit the description later, it's sorted again the next time it's worn.
- One outfit can offer choices. Write the options in full with a slash between them, such as "White shirt / Light blue shirt" or "Burgundy tie / Navy tie / No tie", in the outfit's description on the card or as one piece in the panel before you save the outfit. Each time the outfit goes on, the tracker picks one of each and avoids the last pick. The pick stays until the clothes change; press **Wear** again for another. A piece like "black/white scarf", with no spaces around the slash, is one piece. Pictures follow the card, so make separate outfits when a picture has to match.
- The tracker's model reads only the name and one line for each saved outfit, so ten outfits add about 250 to 350 tokens to its own request. It uses the card's one-line description, or the start of the text without one. Give each outfit a clear name and description so the story can find it.
- The main model sees only the outfit that's worn. To have it pick a saved one, give the outfit a tag in the card's Wardrobe, such as "gym", and click the tag to make it a keyword.
- When the story changes a character into one of the card's Forms, such as a disguise or a transformation, or back to their usual self, the card changes form in that chat too, and swipes restore it. You can also press **Change** next to a form under **Wardrobe**.
- Saved single pieces stay in the tracker.

The tracker's block tells the model that it is newer than the card's outfit line. If your preset shows the **Current Wardrobe** section, you can hide it, since the tracker sends the same clothes in more detail.

## NPCs

NPCs are the minor characters the story brings in without a card: a barista, a delivery driver, a neighbour. They get a short entry (Looks, Outfit, Condition, Doing right now, Thoughts) and no wardrobe.

- **Looks** are lasting traits such as face, hair and build. The story remembers them, across every chat in the same chat group. When a remembered NPC is named again, the model gets their looks and what they last wore, so Dave comes back with the same red beard.
- An NPC who leaves the scene moves under **Not here**. The × on an NPC's card stops tracking them in this chat; the story still remembers them.
- **Remembered NPCs** at the bottom of the section lists the story's NPCs who aren't in this chat. Edit their looks there, or forget one.

## Using another device

Editing uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
