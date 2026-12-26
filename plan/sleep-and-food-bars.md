# Sleep and food bars

Status: built 2026-12-26 in Modern Persona Tracker 0.4.0 and Modern Character Tracker 0.3.0. See "As built" at the end.

## The problem

The "Sleep & food" row is text, and it asks for a lot: how rested someone is, their last meal with a time, and their caffeine. For Silvère, the author's persona, the main model reads something like this with every message:

```
Current physical state of Silvère, the player's character. …
Condition: Tired, headache, dark circles
Sleep & food: Up all night; skipped breakfast; third coffee since morning
```

Read every turn, that looks like a problem someone should solve, so the characters around him fuss. The same tiredness arrives from several places:

| Source | When it is sent |
| --- | --- |
| Persona tracker, Condition (its prompt gives "tired" as the first example) | every message |
| Persona tracker, Sleep & food | every message |
| His card and lorebook | the card always, lorebook entries when they trigger |
| The chat itself: once a character fusses, the next reply copies it | while it is in context |
| Intimacy tracker, Fatigue | in a scene, from Tired up |

Bars alone would not fix this. What gets sent to the model has to shrink too.

## The bars

Two bars replace the row, for the persona and for each card character. Both are full when all is well and run down with story time.

| Sleep | | Food | |
| --- | --- | --- | --- |
| Rested | 76-100 | Full | 81-100 |
| Fine | 41-75 | Fine | 41-80 |
| Tired | 21-40 | Hungry | 21-40 |
| Worn out | 6-20 | Very hungry | 6-20 |
| Exhausted | 0-5 | Starving | 0-5 |

A stage changes only once the bar is 4 points past its edge, as in the intimacy tracker, so it doesn't flicker.

- **Sleep** runs from 100 to 40 over the waking day, so someone turns Tired at about their usual bedtime. Sleep refills it at the rate that makes one full night cover one normal day.
- **Food** runs from 100 to 40 over the hours that person usually goes between meals. Below 40 it runs down at a quarter of that speed, and at half speed during sleep. With meals every 5 hours, skipping breakfast gives Hungry in the morning and Very hungry by 12:30. Skipping lunch too gives Starving by the evening.

Minor NPCs get no bars. Their Sleep & food row is already off.

## The clock

- The time comes from Modern Calendar's story clock, and from World State when there is no calendar. This is the order the intimacy tracker uses.
- The bars are worked out by the tracker's code from the time that passed. The tracker's model never estimates them.
- The model only reports what the chat shows: someone slept (and for how long, if stated), ate a snack, a meal or a big meal, or stayed up.
- Each reply stores its bars and its clock reading, so a swipe goes back to that reply's bars.
- With no clock at all, the bars move only when the chat shows sleep or food, or when the author drags them.

**Time skips.** Without a rule, "the next evening" would leave everyone starving and awake for 30 hours. So when 4 or more hours pass in one step and the chat says nothing about sleep or food, people are assumed to have lived normally: meals eaten, and a night slept if the gap covers their usual night. "Looks after themselves off-screen" can be turned off for someone who wouldn't.

## Settings for each person

Kept with the card or persona and shared by all its chats, like the wardrobe.

| Setting | Default |
| --- | --- |
| Sleep they need | 8 hours |
| Usual bedtime | 23:00 |
| Hours between meals | 5 |
| Looks after themselves off-screen | on |
| How they show it (their own words, such as "goes quiet, denies it") | empty |
| What the model hears | see below |

"Sleep they need" matters most for Silvère. Someone who needs 8 hours, sleeps 5 and stays up 19 is Exhausted every night from the second day on. Set to 5 hours, the same life keeps him at Fine all day and Tired at the end of it.

## What the model hears

1. **Nothing while someone is fine.** No line at all, so there is nothing to react to.
2. **One short line when they aren't.** The stage and how they show it, with no causes: no hours, skipped meals or coffee count. Example: `Silvère is worn out: goes quiet, denies it.`
3. **Not on repeat.** The line goes in for three replies after a stage changes, then stops until the next change. Exhausted and Starving stay in.
4. **A level for each person:**
   - *Never*: the bars are for the panel only.
   - *When it's bad*: from Worn out or Very hungry. The default for the persona, because the author already plays how he feels.
   - *When it starts to show*: from Tired or Hungry. The default for characters, because the model has to play them.
5. **Private in group chats.** When one character answers, only that character reads their own line, as with Thoughts. The persona's line says what others can see.
6. **Condition stops covering it.** Its prompt will leave out tiredness, hunger and caffeine. Otherwise they come back through that row. Injuries, headaches and wet hair stay.

## The panel

The row becomes two sliders with the stage name beside each. Dragging sets the bar, and the lock stops it moving. The panel, and only the panel, shows when they last slept and ate. The settings sit in a closed section underneath. Styling follows Marinara's theme, like the intimacy tracker's bars.

## Other packages

- The intimacy tracker and Writing Coach read the row as text. It keeps a short value, such as "Worn out; hungry", so neither has to change.
- The intimacy tracker's Fatigue stays separate: it is exertion within a scene.
- Text already in Sleep & food is not converted. Bars start at what is normal for the time of day.
- Marinara's own Persona Stats can keep Energy and Satiety bars too. Use one or the other.

## What this can't fix

The trackers can't hide what a card or lorebook says. Lines there about bad sleep, coffee or skipped meals still reach the model. The lasting ones can move into "How they show it" and "Sleep they need", and then be trimmed from the card and lorebook.

## Decisions

The author said "Build it" to the draft, with these defaults:

- Silvère is read as the persona, and the characters around him do the fussing.
- Time skips: people ate and slept normally unless the chat says otherwise.
- Caffeine is dropped.
- The model hears about the persona only when it's bad, and about characters when it starts to show.

## As built

- **One file, two copies.** All bar logic is in `bars.mjs`, the same file in both packages. The bar controls in both `client.js` files are the same block of code. `tests/modern-bars.test.mjs` fails if either pair differs.
- **Bars are derived, not updated.** Each reply stores where the bars stood before it, the clock at that point, and what the reply reported. The bars shown are worked out from those and the clock now. The calendar's agent and this tracker's agent can finish in either order, and a rerun or a second read never passes the same night twice.
- **Repeats.** The model reads several messages back, so it can report one sleep or meal twice. The prompt gives it what the last reply counted, and the code ignores a second sleep within 60 minutes and a second meal within 45, unless it is a larger one.
- **Away.** A character who wasn't in the scene at the previous reply lives normally in between, even when the clock moves in small steps.
- **Condition.** Phrases that are only about tiredness, hunger or caffeine are removed from what the agent writes, and once from an unlocked row when the bars first appear. A phrase that names something else stays, such as "headache from lack of sleep". What the author types is left alone.
- **Storage.** The settings have their own document for each persona or card (`…:needs:<id>`). The row keeps short text, such as "Worn out; hungry", for the intimacy tracker and Writing Coach.
- **Routes.** `PUT …/bars` and `PUT …/needs`. A saved row never carries bars back, so a panel that is behind can't undo them.
- **Not tried** in a running Marinara.
