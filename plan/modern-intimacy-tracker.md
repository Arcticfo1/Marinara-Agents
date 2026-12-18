# Modern Intimacy Tracker: design

Status: design agreed 2026-12-13, revised 2026-12-14. Version 0.1.0 built 2026-12-14; not yet installed in Marinara. Package id `modern-intimacy-tracker`, route A (capability package in this fork), same shape as Modern Calendar and Modern Persona Tracker: one agent call per turn, its own tracker-window panel, its own prompt block, no official tracker needed.

For adult characters only. The agent leaves the tracker untouched for a character whose card or the story marks them as under 18.

## Two layers

| Layer | What it holds | Where it lives |
| --- | --- | --- |
| **Shared** | Character profiles, supplies, last intimate | One record for every chat. It follows the persona and characters by id, so it carries across stories. |
| **Per chat** | Intimate mode, position, clothing overlay, arousal bar, refractory, fatigue, the unfinished flag, custom fields | Each chat, tied to each reply and swipe. |

Nothing in the per-chat layer crosses to another chat. A position never follows a character into another story.

Swipes still undo shared changes. Each change to a supply or a last-intimate entry is saved with the chat, reply and swipe that made it. A change counts only while that swipe is still the active one in its chat. Swiping or deleting the reply takes it away, as it does for the per-chat layer. The user's own edits always count.

A chat group can choose **Keep separate** in the panel. Its supplies and last-intimate entries then stay within that group. This is for a story where the same character should start fresh.

## Intimate mode

A switch for each chat. It decides what the tracker does and sends.

| | Off | On |
| --- | --- | --- |
| Arousal | Tracked. The bar can't go above the character's everyday ceiling. Release can't happen. | Tracked up to the can't-hold point. Release is possible past the release threshold. |
| Position, clothing overlay, supplies | Not tracked or sent. Position is cleared when the mode turns off. | Tracked and sent. |
| Prompt | Arousal stage for each person in the scene, and last intimate | The full block (see What the model sees) |

Who switches it:
- **You**, at any time, from the panel or the tracker-bar button.
- **The agent**, depending on the chat's setting:
  - **Ask** (default): when a reply starts an intimate scene, the panel asks "Start intimate mode?". Nothing changes until you answer.
  - **Auto**: the agent switches it on itself.
  - **Manual**: the agent never switches it on.
- The agent may switch the mode off when a scene clearly ends, under Ask and Auto. You can switch it back on.

The switch belongs to the reply, so swiping away the reply that switched it also switches it back.

## Arousal

### Bar for you, stage for the model

- **The bar** is in the HUD and the panel. It runs 0–150, and you can drag it to correct it.
- **The model only ever sees a named stage**, never the number. Otherwise it reads meaning into 30 against 35.
- **The agent doesn't give numbers either.** For each person it reports a change from a fixed list, which the package turns into points:

  | Change | Points |
  | --- | --- |
  | `drop a lot` | −20 |
  | `drop` | −8 |
  | `none` | 0 |
  | `slight` | +3 |
  | `moderate` | +8 |
  | `strong` | +15 |
  | `surge` | +25 |

  Gains are multiplied by the character's responsiveness. Drops are not.

### Per-character profile

You set the profile in the panel. It is shared across every chat, and the agent never changes it.

| Setting | Meaning | Default |
| --- | --- | --- |
| Baseline | Where the bar rests. Outside a scene the bar drifts back toward it as story time passes. A higher baseline means more often interested unprompted. | 10 |
| Responsiveness | Multiplier on gains: how fast arousal builds once things start. Low baseline with high responsiveness means slow to get interested, quick once they are. | 1.0 |
| Everyday ceiling | Hard cap while intimate mode is off. Flirting can get someone very worked up, but not to release. | 80 |
| Release threshold | From here release is **possible**, not automatic. It happens only with intimate mode on and when the story shows it. Being told to hold on, or no scene, means no release. | 100 |
| Can't-hold point | Past this, the next reply practically requires release. The model is told so. | 150 (top of the bar) |
| Post-release drop | Share of the bar lost at release. 95% falls to near 0; 10% barely drops. | 70% |
| Refractory | Story-time cooldown after release, from a few seconds to hours. During it release can't happen, and gains are quartered. | 20 min |
| Fatigue per release | Fatigue a normal release adds (see Fatigue). | 20 |
| Fatigue recovery | Fatigue lost per story hour. | 10 |

The thresholds must stay in order: baseline < everyday ceiling ≤ release threshold < can't-hold point.

### Stages, with hysteresis

| Stage (as the model sees it) | Bar from |
| --- | --- |
| Calm | 0 |
| Interested | 20 |
| Aroused | 40 |
| Heated | 65 |
| On the edge | the release threshold |
| Can't hold back | the can't-hold point |

Boundaries above Interested scale with the character's release threshold, so they fall in the same places relative to it.

- The bar must pass a boundary by **4 points** to move up a stage, and fall **4 points** below it to move back down. A bar wobbling at 63–67 stays in the same stage.
- The current stage is saved with the reply, because the rule depends on the stage before it.
- An edit you make yourself sets the stage straight from the new value, with no margin.

Stages can carry tags, which the model also sees:
- **Afterglow**, while refractory runs.
- **Unfinished**, the edging flag. It is set when someone reaches the release threshold and stops without release, because they hold back, are told to, or the scene is cut off. While it's set, the bar drifts back toward baseline at half speed, so it lingers outside the scene. Release clears it, and so does the bar getting back within 5 of baseline.

### Release

The agent reports a release for a person, with an intensity: light, normal or intense. The package then:
1. checks that it's allowed: intimate mode is on, the bar is at or past the release threshold, and refractory isn't running. If not, the release is ignored and the panel shows why;
2. drops the bar by the post-release drop;
3. starts refractory and clears Unfinished;
4. adds fatigue;
5. writes last intimate for that person and for each partner in the scene.

## Fatigue

Each person has a fatigue meter, 0–100, kept per chat. The model sees it as Fresh, Tired, Spent or Exhausted, with the same 4-point hysteresis.

- **Each release adds:** fatigue per release × intensity (light 0.5, normal 1, intense 1.5) × exertion of the position (the agent picks low 0.75, normal 1, or high 1.25).
- **Effect:** from Spent on, gains are halved.
- **Recovery:** fatigue recovery points per story hour. The agent can report that someone slept, which resets fatigue to 0.
- **Tie-in with the other trackers:** read-only.
  - The agent is given the persona tracker's Condition and Sleep & food rows, and the character's Character Tracker entry, so it can see when someone was already worn out or has slept.
  - This tracker never writes into those trackers. Their agents see the fatigue stage in the main prompt like any other story fact.
  - Open: whether Spent or Exhausted should also show in those trackers' rows. That would need those packages to read this one.

## Position

Kept per chat and per reply, and only while intimate mode is on.

Fields:
- `label`: a short name for the position;
- `placement`: for each participant, where they are and how they're oriented;
- `contacts`: a list of `{a, partA, b, partB}` (who touches whom, with what).

The agent checks the position first on every turn in intimate mode. Any movement in the reply updates it before anything else. A swipe or a deleted reply takes the change away with it.

## Clothing overlay

Kept per chat and per reply. The overlay never copies an outfit. It records only what differs from the outfit.

For each participant it holds a list of `{item, state, where}`:
- `state` is `off`, `open`, `pushed aside` or `half off`;
- `where` is optional ("on the floor", "over the chair").

Where the outfits come from:
- **Persona:** the Outfit row of Modern Persona Tracker for the chat and the active reply.
- **Characters:** the `outfit` field of each present character in the chat's game state, written by the native Character Tracker (the v0.2 Continuity prompt).

How it stays in step:
- The overlay names garments with the same words those outfits use. When an outfit no longer mentions a garment, its overlay entry is dropped.
- When intimate mode turns off:
  - the agent clears the overlay if the story shows everyone dressed again;
  - otherwise the panel notes that the persona or character tracker should now show the new outfit.
  - It never writes into those trackers.
- If a source isn't installed or has no outfit, the panel shows "outfit unknown". The overlay still works on item names alone.

## Supplies and last intimate (shared layer)

- **Supplies:** a list of `{item, quantity, holder or place, note}`, such as condoms in the persona's nightstand.
  - Quantity is a number, or "some", "running low" or "out".
  - The agent can add and use up supplies only while intimate mode is on. You can edit them at any time.
- **Last intimate:** for each person, and for each pair:
  - a story timestamp, the chat, and a one-line note;
  - shown as a date and as "3 days ago" in story time.

- **0.1.17 (2026-12-18):** the user flipped the default. Each story (chat group, or a lone chat) keeps its own supplies and last-intimate lists; sharing across stories is an opt-in per story. Stories that already wrote last-intimate records to the shared list keep it until switched. The panel lists only entries whose people are all in the chat. People are keyed by character card id, persona id, or (for NPCs without a card) name.

## Story time

- Times come from Modern Calendar's per-chat story clock. Drift, refractory and fatigue recovery all run on the story time that passes between replies.
- Without the calendar, the tracker uses World State's date and time if the chat has them.
- Otherwise it counts each reply as a few minutes, and last intimate keeps the text the agent gives.
- **Running story clock (0.1.14, waiting on the calendar).** "How long ago" needs a date with a year, which many stories never name. The calendar is the right owner of a running clock, so the intimacy tracker now reads an optional `storyMinutes` from each calendar clock version and uses it for "ago", for time passing between replies, and for typed entries such as "3 days ago". Until the calendar writes it, nothing changes. The contract is in [modern-calendar-running-clock.md](modern-calendar-running-clock.md).

## Custom fields

You can add fields in the panel:
- name, scope (`scene` or `per participant`), and type (text, number 0–100, or yes/no);
- **Agent may update**, on or off. When it's off, only you write the field, as with the persona tracker's user rows;
- **Show in mode**: on only, or always;
- an optional one-line hint to the agent about what the field means.

## What the model sees

**Intimate mode off.** One short block:
- each scene participant's arousal stage and tags, shown only when above Calm or tagged;
- last intimate for the persona and the characters in the scene;
- custom fields set to always.

**Intimate mode on.** The full block:
- position and contact points;
- each participant's clothing, as the outfit source plus the overlay, in one line;
- each participant's arousal stage and tags, and their fatigue stage if not Fresh;
- the release rule: release is possible from On the edge, and Can't hold back means the next reply should get there unless the story stops it;
- supplies at hand in that place;
- last intimate;
- custom fields.

In group chats, the block lists only the participants of the scene.

## Agent

- One call per turn, through the `agent-runtime` service.
  - `prepareContext` sends the current state, the profiles (as stages and rules, not numbers), the mode and the outfit sources.
  - `finalizeResult` validates the answer, applies the maths above, and saves.
- The answer has the form `{"updates": {...}}`, with only what changed:
  - arousal changes from the list;
  - release, held and slept events;
  - position, overlay, supplies and custom fields;
  - `modeRequest: "on" | "off"`.
- **Locks:** each part, each person's bar and each custom field can be locked so the agent leaves it alone.

The agent runs every turn: `prepareContext` can't skip the model call (see Engine checks).

## Panel

A tracker-window section (`tracker-panel`) and a `roleplay-tracker` button, styled with Marinara's theme variables.

- **Top:** the intimate mode switch with its Ask/Auto/Manual setting, and the pending "Start intimate mode?" question when there is one.
- **One card per participant:**
  - the arousal bar (draggable), with marks at the everyday ceiling, the release threshold and the can't-hold point;
  - the stage and tags as the model sees them;
  - refractory countdown, fatigue bar, and the outfit line with overlay chips;
  - a Profile button that opens the character's settings.
- **Then:** position, supplies, last intimate, and custom fields.
- Everything is editable and lockable.

## Engine checks (answered 2026-12-14, Engine 2.5.3 source)

- **Reading other packages' documents works.** `documents.getById(packageId, id)` isn't limited to the calling package, so the tracker reads Modern Calendar's clock and Modern Persona Tracker's rows directly. If either isn't installed, the tracker goes on without it.
- **Character outfits aren't in the storage API.** `persistence.getGameState` returns only `presentCharacterIds`. The outfits come from the agent's own context (`gameState.presentCharacters[].outfit`) on each turn, and the panel shows the last outfit seen.
- **`prepareContext` can't skip the model call.** Returning null only leaves out the context. The agent runs every turn, and on quiet turns its answer is `{}`.
