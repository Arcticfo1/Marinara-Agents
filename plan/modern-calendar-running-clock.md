# Modern Calendar: running story clock (contract)

Status: built. The reading side is in Modern Intimacy Tracker 0.1.14, the calendar side in Modern Calendar 0.3.0 (`applyAgentChanges` and the author's `clock` action in `packages/modern-calendar/core.mjs`). The tests below are in `tests/modern-calendar.test.mjs`.

## Why

Many stories never name a date with a year, so the calendar holds only a weekday and a time ("Friday, 11 pm"). Without a date, nothing can tell how much story time has passed: the intimacy tracker can't say "last intimate 3 days ago", and its refractory, fatigue recovery and arousal drift fall back to counting replies. A running clock kept by the calendar fixes that for every tracker that reads it.

## The field

Each clock version the calendar saves in `document.clocks[chatId]` gets one more field:

- `storyMinutes`: a number, the story minutes since the calendar's starting point. Whole minutes are enough.

Rules the readers rely on:

1. **Never decreases** within a story, swipe for swipe. A later message's clock never has a smaller value than an earlier one.
2. **Story-wide.** Chats of one story (one chat group, the calendar's own sharing scope) share one count, so an entry written in one chat can be compared in another. A new branch starts from the value at its branch point.
3. **Any origin.** Readers use only differences. Starting at 0 when the calendar first sees a chat is fine.
4. **Advances with the story, not with replies.** Each turn the calendar adds the story time that passed: by date when it knows one, otherwise from the weekday and time (Friday 11 pm to Saturday 8 am is 540 minutes), plus any jump the story states ("a week later"). A reply where no time passes may add nothing.
5. **Optional.** Old versions without it stay valid. Readers treat a missing or negative value as unknown.
6. **Author corrections.** If the author sets the date or time by hand, the count moves by the difference when it can be worked out, and otherwise stays.

## How the intimacy tracker uses it

- `calendarClock()` in `packages/modern-intimacy-tracker/core.mjs` reads `version.storyMinutes`; `clockFrom()` stores it on the tracker's clock as `run`.
- Time between replies: by date when both readings have one, else by `run`, else by time of day.
- "How long ago" for last intimate: by date, else by `run`, in the panel and in the prompt ("Raina & Silvère: Friday, 11 pm (3 days ago)").
- Typed entries such as "3 days ago", "a week ago" or "yesterday" are counted back from the current clock on every scale it has.

## Tests to add on the calendar side

- The count never decreases across a day change without a date (Friday 23:00 → Saturday 08:00 adds 540).
- A stated jump ("a week later") adds 10080.
- A swipe keeps its own value; deleting a message brings back the earlier one.
- Two chats in one group share the count.
