# Modern Persona Tracker

Keeps track of your persona's physical state in Roleplay chats and gives it to the model every turn. It tracks the **Outfit**, piece by piece in clothing slots, plus **Condition**, **Sleep** and **Food** bars, **Doing right now**, **Carrying** and **Unanswered messages**. A **wardrobe** keeps saved outfits for each persona. The section opens with your persona's picture and name. You can add your own rows, such as Mood, Money or Notes, and the model reads those too.

## Set up a chat

1. Install **Modern Persona Tracker** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Persona Tracker**. Choose its connection. It runs in its own request rather than sharing one with other agents: leave **Batch with other agents** off.
3. Open the tracker window. The **Persona** section shows the rows. Select its header to collapse or expand it. The rerun button beside the header runs only the persona tracker again on the latest message.

It needs no other tracker. Its rows go into the prompt on their own.

## Rows

| Rows | Written by | You can |
| --- | --- | --- |
| The tracker rows | The tracker, once the chat establishes them | Edit, lock, empty, turn off |
| Any row you add | You only. The tracker reads it as context and never changes it | Rename, edit, lock, delete |

- **Lock** a row to stop the tracker from changing it. If you empty a tracker row, it comes back when the story gives evidence for it, unless it's locked.
- **Turn off** a tracker row you don't use with its × button. The tracker stops filling it and the model stops seeing it. Turned-off rows are listed under the others; select one to turn it back on. Location isn't a row because World State already tracks it. Work and upcoming plans aren't rows either; they belong in an agenda.
- Each reply and each swipe keeps its own rows. Swiping to a different reply shows the rows that were saved with it. Your edits apply to the newest reply.
- Tracker rows that are on always show, even when empty. An empty row isn't sent to the model.
- Phones, keys, wallets and bags go in **Carrying**, not **Outfit**.
- The tracker never records your persona's thoughts, mood or decisions. Keep a **Mood** row yourself if you want one.

## Sleep and food

Two bars, **Sleep** and **Food**, run down as story time passes. Each has five stages:

| Bar | Stages |
| --- | --- |
| Sleep | Rested, Fine, Tired, Worn out, Exhausted |
| Food | Full, Fine, Hungry, Very hungry, Starving |

- **The clock** is Modern Calendar's, or World State's in a chat without it. With neither, the bars move only when the story shows sleep or food, or when you drag them.
- **The tracker's model only reports events**: your persona slept, stayed up, or ate a snack, a meal or a big meal. The tracker works out the bars itself. Coffee doesn't count.
- **Drag** a bar to set it, or **lock** it so time and the story stop moving it. Each reply and swipe keeps its own bars. The × turns both off.
- **Time skips:** when 4 or more story hours pass at once and the chat says nothing about sleep or food, your persona slept and ate as usual. "She was up all night" still counts.

Open **Sleep and food settings** under the bars to fit them to your persona. The settings are shared by every chat with that persona.

| Setting | What it does | Starts at |
| --- | --- | --- |
| Sleep needed | Someone who does well on 5 hours isn't worn out after a 5-hour night | 8 hours |
| Usual bedtime | When a night is assumed in a time skip, and where the bar starts | 23:00 |
| Hungry after | Hours from a full stomach to Hungry | 5 hours |
| How it shows | Your words, added to what the main model reads, such as "goes quiet, denies it" | empty |
| The model reads | Nothing, only when it's bad (from Worn out or Very hungry), or when it starts to show (from Tired or Hungry) | only when it's bad |
| Eats and sleeps normally in time skips | Clear it for someone who wouldn't | on |

**What the main model reads:** nothing while your persona is fine. Otherwise one short line without causes, such as `Worn out: goes quiet, denies it`. It goes in for three replies after a stage changes, then stops, so characters don't fuss over it in every message. Exhausted and Starving stay in. The panel shows the current line under the bars.

**Condition** no longer holds tiredness, hunger or caffeine, so they can't come back through that row. A card or lorebook that describes bad sleep or skipped meals still reaches the model; trim it there if the fussing goes on.

Marinara's own Persona Stats can keep Energy and Satiety bars. Use one or the other.

## Outfit

The outfit has seven slots: **Outerwear**, **Top**, **Bottom**, **Underwear**, **Legwear**, **Footwear** and **Accessories** (glasses, a watch, jewellery, a hat, a belt, a scarf). A dress goes in Top and leaves Bottom empty.

- Each piece has a state: **on**, **open**, **pushed aside**, **half off** or **off**. These are the same words Modern Intimacy Tracker uses.
- A piece that's **off** stays in its slot with where it was left, such as "on the hall peg", until it's worn again.
- The outfit shows as a short list, one line per slot that has something in it. Select the pencil to edit it. In edit mode, use **+** to add a piece, the lock to stop the tracker from changing a slot, and **×** to turn a slot off. A slot that's off is never filled or sent. Turn it back on from **Slots off** under the slots.
- The model gets the outfit as one line, for example: `Outfit: White shirt (open); Black jeans; Silver watch. Off: Navy coat (on the hall peg)`.
- The chat decides the outfit. Until the chat shows what your persona is wearing, the tracker uses the default outfit from your wardrobe, or else the outfit described in your persona card (Appearance or Description). It doesn't invent clothes.
- An outfit saved by version 0.1 shows above the slots until the tracker sorts it into them on its next turn. You can fill the slots yourself or select **Dismiss** instead.

## Wardrobe

Each persona has one wardrobe, shared by every chat with that persona. Open **Wardrobe** at the bottom of the section.

- To save what your persona wears now, type a name such as Work or Gym and select **Save current outfit**. Pieces that are off aren't saved.
- To save a single piece, select the pencil on the outfit, then the bookmark next to the piece. Saved pieces are listed by slot; select one to put it on.
- **Wear** puts a saved outfit on. It replaces what's worn in each slot. Pieces left somewhere stay where they are. Accessories the outfit doesn't include, such as a watch, stay on. Locked and turned-off slots don't change.
- The **star** makes an outfit the default, worn when a chat starts and the story hasn't shown any clothes.
- The refresh button replaces a saved outfit with what your persona wears now. The **×** button deletes it from every chat.
- The tracker reads your wardrobe. When the story says your persona changed into a saved outfit, such as "her gym clothes" with an outfit called Gym, it puts that outfit on. It never adds or renames outfits.

### Card wardrobes (Marinara 2.5.4 and later)

From Engine 2.5.4, persona cards have their own **Wardrobe**, and the tracker uses it for saved outfits:

- The first time the tracker runs, it copies the outfits you saved in the tracker onto the persona card. After that, outfits you save or rename in the panel are saved to the card. Add pictures, descriptions and sprite folders in the persona editor, and delete outfits there.
- When the story puts on a saved outfit, the card wears it in that chat too, so pictures and the avatar match. Other clothes change only the tracker's slots; the card keeps the last saved outfit. To stop the switching in a chat, clear **Change the card's outfit or form when the story does** under **Wardrobe**.
- If you swipe back to an earlier reply, the card gets that reply's outfit back before the next reply, unless you changed the card's outfit yourself since.
- An outfit made in the persona editor has only a description. When it's first worn, its whole text shows as one line, and the tracker sorts it into slots on its next turn and keeps those pieces with the outfit. If you edit the description later, it's sorted again the next time it's worn.
- One outfit can offer choices. Write the options in full with a slash between them, such as "White shirt / Light blue shirt" or "Burgundy tie / Navy tie / No tie", in the outfit's description on the card or as one piece in the panel before you save the outfit. Each time the outfit goes on, the tracker picks one of each and avoids the last pick. The pick stays until the clothes change; press **Wear** again for another. A piece like "black/white scarf", with no spaces around the slash, is one piece. Pictures follow the card, so make separate outfits when a picture has to match.
- The tracker's model reads only the name and one line for each saved outfit, so ten outfits add about 250 to 350 tokens to its own request. It uses the card's one-line description, or the start of the text without one. Give each outfit a clear name and description so the story can find it.
- The main model sees only the outfit that's worn. To have it pick a saved one, give the outfit a tag in the card's Wardrobe, such as "gym", and click the tag to make it a keyword.
- When the story changes your persona into one of the card's Forms, such as a disguise or a transformation, or back to their usual self, the card changes form in that chat too, and swipes restore it. You can also press **Change** next to a form under **Wardrobe**.
- Saved single pieces stay in the tracker.

The tracker's block tells the model that it is newer than the persona card's outfit line. If your preset shows the **Current Wardrobe** section, you can hide it, since the tracker sends the same clothes in more detail.

## Using another device

Editing rows and the wardrobe uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
