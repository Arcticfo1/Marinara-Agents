# Modern Writing Coach

Checks your draft before you send it and points out problems that come from the scene: writing another character's words or feelings, slipping out of your persona's viewpoint, tense drift, contradicting the last reply, leaving a question unanswered, telling instead of showing, pacing, and ending with nothing for your partner to answer. It gives notes and, at most, a few rewordings of your own words. It never edits your draft.

Spelling, grammar and punctuation are left to Huginn, which underlines them as you type.

## Set up a chat

1. If you have the older imported **Modern Writing Coach** 1.0, delete it under **Agents** first. It has the same id.
2. Install **Modern Writing Coach** from **Agents**, then restart Marinara.
3. Open **Chat Settings → Agents** in a Roleplay chat and add **Modern Writing Coach**. It never runs with the other agents, so adding it costs nothing on turns you don't check.
4. The coach's chat window appears with the other chat windows. Open the tracker window too: the **Writing Coach** section holds every note, your earlier checks and the settings.
5. Under **Settings**, choose the **Connection** the notes should come from. Left on "The chat's own connection", it uses the chat's model.

## Check a draft

Write your message as usual, then select **Check draft**, in the coach's chat window or in its tracker section. The coach reads the message box, your partner's last reply, the earlier messages you choose under **Earlier messages** (both sides, 6 by default), and the names of your persona and the characters. It doesn't read character cards, lorebooks or summaries. It makes one model call and lists every problem it finds, in the order they appear in your draft.

- Select a note's quoted words to select them in the message box.
- **Why** explains the note with a short example.
- An option rewords your own words. Copy it and paste it over the selection if you want it. Options never add an action, line or feeling.
- **Nothing to flag** is a normal result. The coach is told not to invent problems.
- **Sent** on a check means you sent the draft as it was checked. **Not sent** means you edited it afterwards or haven't sent it yet.
- **Keeps coming up** lists a category that appeared in 3 of your last 10 checks. The coach counts these; the model never guesses them.
- **Earlier checks** keeps the last 30 checks of the chat. Remove one with its ×, or all of them with **Clear all checks**.

## What it looks for

| Category | Notes when |
| --- | --- |
| Agency | Your draft settles what another character says, thinks, feels, knows or decides. Their physical beats are fine: moving them, or placing them where the scene needs them. So is your persona's attempt ("reached for his arm") or perception ("he looked tired"). |
| POV | The narration knows something your persona can't: another character's private thoughts stated as fact, or your persona's own face seen from outside. |
| Tense | The narration leaves the story's tense. Speech is never checked. |
| Continuity | Your draft contradicts the last reply or your earlier messages: the place, who is there, what someone holds or wears, the time of day. |
| Response | Your partner's last reply asked your persona something or did something that needs an answer, and the draft leaves it out. |
| Showing | A named emotion where an action could carry it, or a stock sensation such as "breath caught in her throat". |
| Pacing | A concrete missing step, or a jump in time or place the reader can't follow. |
| Opening | The draft ends with nothing for your partner to answer. |

**Light** mode keeps only Agency, POV, Tense and Continuity.

## Checks the coach makes itself

The model's answer is checked in code before you see it, so small local models can't slip in notes that don't hold up:

- A note whose quote isn't in your draft word for word is left out. Curly and straight quotes count as the same.
- Tense, POV and Showing notes about words inside spoken dialogue are left out.
- An option is left out when most of its words aren't yours, or when it runs much longer than the words it replaces. That keeps the coach from writing new actions for anyone.
- Repeated notes are merged.

Under each check, **Left out** counts what was dropped and why.

## Settings

| Setting | What it does |
| --- | --- |
| Connection | The model that writes the notes. |
| Mode | Standard (all eight categories) or Light (four). |
| Minimum words | Shorter drafts aren't checked. 40 by default. |
| Earlier messages | How many story messages before the last reply the coach reads, yours and your partner's, from 0 to 40. 6 by default. More catches more continuity slips but makes each check slower and costlier. When the model's context can't hold them all, the oldest are left out, and the check says how many it read. |
| Narration tense | Auto reads it from your earlier messages. Set Past or Present to be sure. |
| Person | First, second or third person narration. Auto leaves it to the model. |
| Your style | How you write on purpose. The coach treats it as your voice, never as a mistake. |
| Working on | Up to three categories the coach checks first, every time. |

Settings belong to the chat.

## Privacy

The coach sends your draft, your partner's last reply, your previous two messages and the names in the scene to the connection you choose, and only when you select **Check draft**. Nothing reaches the story model: the coach adds nothing to its prompt.
