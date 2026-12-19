# Modern Intimacy Tracker

Keeps intimate scenes consistent in Roleplay chats between adult characters. It tracks the position and points of contact, clothing that is off or out of place, how aroused and how tired each person is, release and refractory, supplies, and when people were last intimate. The model gets named stages, never numbers.

## Set up a chat

1. Install **Modern Intimacy Tracker** from **Agents**, then restart Marinara.
2. Open **Chat Settings → Agents → Tracker Agents** and add **Modern Intimacy Tracker**. Choose its connection. It runs in its own request rather than sharing one with other agents: leave **Batch with other agents** off.
3. Open the tracker window. The **Intimacy** section has a card for your persona and each character. Click its header to collapse or expand it. The circular arrow beside the header reruns only the intimacy tracker on the latest message, like the rerun button on Character Tracker. It stays as you left it on this browser, shows **Scene** while intimate mode is on, and still shows a pending "Start intimate mode?" question when collapsed.

It needs no other tracker. It works best with these Modern packages:

- **Modern Persona Tracker**, for your persona's outfit;
- **Modern Calendar**, for story time;
- **Modern Character Tracker**, or else Marinara's **Character Tracker**, for the characters' outfits. A character Modern Character Tracker has no outfit for falls back to the built-in tracker's. The panel shows each outfit as the trackers have it now; the intimacy tracker's own turn reads the newest saved outfit.

## Intimate mode

The switch at the top decides what the tracker does.

| | Off | On |
| --- | --- | --- |
| Arousal | Tracked, but never above the person's everyday ceiling. | Tracked up to the can't-hold point. Release is expected from the release threshold. |
| Position, clothing, supplies | Not tracked or sent | Tracked and sent |
| What the model sees | Arousal stages, and when they were last intimate | The whole scene |

You can flip the switch at any time. The menu beside it says what the tracker may do:

- **Ask me** (the default): when a reply starts an intimate scene, the section asks "Start intimate mode?". Nothing changes until you answer. If you say no, it asks again only when a new scene starts.
- **Switch on its own**: the tracker turns the mode on itself.
- **Only I switch it**: the tracker never turns it on.

Under the first two, the tracker also turns the mode off when the scene clearly ends.

When a scene ends:

- anyone left On the edge without release is marked **Unfinished**;
- every bar is cut back to the person's everyday ceiling;
- the position is cleared;
- **Last intimate** is written for everyone who took part.

## Arousal

Each card has an arousal bar from 0 to 150, with marks at the everyday ceiling (only while the mode is off), the release threshold and the can't-hold point. Drag it to correct it.

The model never sees the number, only a stage:

| Stage | From |
| --- | --- |
| Calm | 0 |
| Interested | 20 |
| Aroused | 40 |
| Heated | 65 |
| On the edge | the release threshold |
| Can't hold back | the can't-hold point |

The middle stages move with the person's release threshold.

- **Stages don't flicker.** The bar has to pass a boundary by 4 points to move up, and fall 4 points below it to move back down. On the edge and Can't hold back start right at their threshold. A value you set yourself takes its stage straight away.
- **The tracker doesn't give numbers either.** It reports each reply's change as one word, and the package turns the word into points:

  | Word | For | Points |
  | --- | --- | --- |
  | slight | a glance, a compliment, a passing thought | +1 |
  | moderate | flirting, teasing, a lingering touch, a light kiss | +3 |
  | strong | deep kissing, hands roaming, sustained close contact | +5 |
  | surge | direct sexual touch or sex itself, only in intimate mode (kissing, undressing or straddling is strong at most) | +10 |
  | drop | the moment cools, or ordinary talk with nothing charged | −8 |
  | drop a lot | an interruption, awkwardness, pain, fear, bad news | −20 |

  Gains are multiplied by the person's speed (see **Profiles**). With intimate mode off, a gain is never more than strong.
- **Gains shrink near the top.** Below Heated every word counts in full. From Heated up to the release threshold, slight counts for nothing, moderate for a quarter, strong for half and surge in full. Past the release threshold, only strong (a quarter) and surge push it further. Talk and walking to the bedroom can make someone Heated, but reaching the edge takes sexual contact.
- **Quiet replies cool it.** Outside a scene, a reply with no change for someone moves their bar 2 points back toward their baseline, 1 while they're unfinished.
- **The model sees what a stage means and where it's heading.** Each line has the stage, whether it's rising or cooling, a short meaning such as "wants it badly; hard to think of much else", and, outside a scene, how the person shows it.
- **Afterglow** shows while refractory runs. Arousal builds at a quarter of the speed. End it early with the × on its chip.
- **Unfinished** marks someone left on the edge. Their bar falls back at half speed until it's near their baseline. Toggle it on the card.
- Outside a scene, the bar also drifts back toward the person's baseline as story time passes.
- **The story decides on release.** The model is told who isn't ready yet: "Not ready to climax yet: Raina. Keep building; climax comes only once they are On the edge." The full release rule is sent only once someone is On the edge. If the story writes a climax anyway, before the edge, during afterglow or with intimate mode off, the tracker records it from the release threshold and notes it on the panel, such as "Raina's release came early, at 80".
- **The bar catches up with the story.** When the story plainly shows someone on the verge, their bar is lifted to On the edge. Only in a scene, and not during afterglow.

## Profiles

Open **Profile** on a card to set how that person responds. A profile is shared by every chat the person is in, and the tracker never changes it.

| Setting | What it does | Default |
| --- | --- | --- |
| Baseline | Where the bar rests. Higher means more often interested unprompted. | 10 |
| Warm-up speed | How fast arousal builds from calm to interested, in a scene or not. | ×1 |
| Build-up speed | How fast it builds from Heated up. Between interested and heated the two speeds blend, so you can make someone slow to get interested but quick once they are, or the other way round. | ×1 |
| Everyday ceiling | The hard cap while intimate mode is off. | 70 |
| Release threshold | Release is expected from here, never automatic. | 100 |
| Can't-hold point | Past this, the next reply practically requires release. | 150 |
| Post-release drop | The share of the bar lost at release. | 70% |
| Refractory | Story-time cooldown after release, in seconds, minutes or hours. | 20 minutes |
| Fatigue per release | The fatigue a normal release adds. | 20 |
| Fatigue recovery | The fatigue lost per story hour. | 10 |
| Fatigue ramp | How much more each release tires them for every recent one, compounding. At 50%, the second release tires 1.5×, the third 2.25×. | 50% |
| Slowdown per round | How much slower arousal builds for every recent release. At 25%, three-quarters speed after one, about half after two. | 25% |
| Round recovery | Story hours for one recent release to wear off. | 2 hours |
| How they show it | How they act on their own arousal outside a scene: Bold (may make the first move), Hints (subtle, waits for the other), Hidden (acts normal, but responds at once if asked) or Flustered (tries to hide it). Add your own words below it, such as "gets clingy and talkative". | Not set |

The thresholds must stay in order: baseline below the everyday ceiling, the ceiling at or below the release threshold, and the release threshold below the can't-hold point.

Turn off **Track this person** for anyone the tracker should leave alone. It never tracks anyone the story shows to be under 18.

## Fatigue

Fatigue goes from 0 to 100. The model sees it as Fresh, Tired, Spent or Exhausted.

- A release adds the person's fatigue per release, scaled by how intense it was and how demanding the position was.
- **Repeated releases ramp up.** Each release counts as a recent round until it wears off over the person's round recovery time. Every recent round makes the next release more tiring, by the fatigue ramp, compounding, and makes arousal build more slowly, by the slowdown per round. This covers someone who can go again at once (set their refractory near zero) and a couple going for another round after a short break. Sleep clears recent rounds.
- The card shows how many times someone released this scene and their recent rounds. Clear recent rounds with the × on their chip. The model is told how many times each person released this scene, and that each round takes more out of them once they've had a couple.
- From Spent on, arousal builds at half speed.
- Fatigue wears off with story time, and sleep resets it.
- The tracker reads your persona's Condition and Sleep & food rows from Modern Persona Tracker, so it knows when your persona was already worn out. It never writes to them.

## Position and clothing

While intimate mode is on, the section shows the position:

- a short name for it;
- where each person is;
- the points of contact.

The tracker checks the position first on every reply. The box shows it as text; click the pencil to edit any part of it, or the lock to keep the tracker from changing it.

Clothing is never copied. Each card lists the pieces of the outfit from Modern Persona Tracker, Modern Character Tracker or Character Tracker in one list: pieces that are on show plainly, and pieces that are off, open, pushed aside or half off show their state and where they ended up. The × on a changed piece puts it back on.

Click the pencil to edit: set each piece's state and where it is, or click **Add item** for a piece the outfit doesn't name. A piece you add stays in the list until you remove it, on or off; when the tracker reports everyone dressed, it goes back on. Setting a piece to **on** holds even when the outfit still lists it as removed, so you can correct an outfit tracker that is behind; the prompt then says it's back on. Any other piece drops out once the outfit no longer names it. To change the outfit itself, edit it in the tracker it comes from.

If the outfit names something that isn't worn, such as an item the other tracker picked up by mistake, click the crossed-out eye beside it in edit mode. The piece disappears from the list, the agent is told not to report it, and the prompt says the person isn't wearing it. It stays hidden until the other tracker drops it from the outfit; **Show** under the list brings it back sooner. The tracker doesn't change the other tracker's outfit, so fix it there too. If clothes are still off when the scene ends, the section reminds you to clear them, or to check that the other trackers show the new outfits.

## Supplies and last intimate

**Supplies** lists things kept for intimacy, with how many and who has them or where they are. The tracker adds and uses them up during scenes, and you can edit, lock or delete them.

**Last intimate** records when each pair, and each person, was last intimate. It's shown as the story time, and as "3 days ago" within the same story when the calendar gives a full date, or keeps a running story clock (see below). A person's own entry is shown only when it's later than every pair they're in, so one scene between two people shows once, as the pair.

To fix a time, click **Edit** on the entry and type the story time, such as "Friday, 11 pm" or "2025-03-07, 22:10", or how long ago it was, such as "3 days ago", "a week ago" or "yesterday". A time ago is counted back from the story time now. To start a story with a couple who already have a history, click **Add last intimate**: pick one person, or two or more for each pair among them, type when, and click **Add**.

Each story keeps its own supplies and last-intimate lists. A story is a Marinara chat group, or a single chat that isn't in one. To use one list across several stories, turn on **Share this story's supplies and last-intimate records with other stories** under **Settings** in each of them. Switching only changes which list is shown; nothing is copied. A story that already had last-intimate records before 0.1.17 keeps using the shared list until you switch it off. Profiles and custom fields are always shared.

The panel lists last intimate only for people in the chat, so records about people from another story stay out of view, and the model only hears about pairs who are both in the chat.

People are told apart by their card and persona, not their name: a character is their character card, your persona is the persona, and a character the story adds without a card is known by name. Two variants of one character on separate cards or personas are separate people, with their own profiles and records. The same card in two stories is the same person, which is why each story keeps its own records.

### Story time without a date

"3 days ago" needs to know how much story time has passed. A calendar with a full date gives that. Many stories never name a year, so the tracker also reads a running story clock from Modern Calendar: a count of story minutes that only moves forward. When the calendar keeps one, "ago" works with only a weekday and a time, and time between replies counts correctly for refractory, fatigue recovery and arousal drift. Modern Calendar doesn't keep this count yet; until it does, nothing changes.

## Custom fields

Under **Custom fields**, add your own fields for the whole scene or for each person. A field holds text, a number from 0 to 100, or yes/no. For each field you choose:

- whether the tracker may update it;
- whether the model sees it only in a scene, or always;
- a hint that tells the tracker what it means.

## Swipes

Each reply keeps its own scene. Swiping to another reply, or deleting it, takes that reply's changes away. That includes supplies and last-intimate entries the tracker wrote. Your own edits stay.

The tracker saves its state on the newest message, whoever wrote it. When the model writes your turn for you, that run is saved on your message and leaves the reply before it alone.

Rerunning the trackers on a message replaces what the tracker wrote for that message; it doesn't add the same changes again. A change you made in the panel on that message holds through the rerun. A new swipe is a different message and starts without it.

Under each arousal bar, the card shows what the tracker reported for that person on the message on screen, such as “surge”, +10, or “nothing charged” when the bar cooled on a quiet message. Only you see it; it never goes into the prompt.

## Using another device

Editing uses Marinara's protected package routes. On the computer running Marinara it works as is. On another device, enter the Engine's Admin Secret under **Settings → Advanced → Admin Access**.
