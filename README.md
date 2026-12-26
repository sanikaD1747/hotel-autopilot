# Hotel Autopilot

A Node.js program that runs a small 20-room hotel through its API: it gives arriving guests a suitable room, reads their comments and messages, sends cleaners and the repair person, and reacts to a problem in the middle of the day.

## Run it
Needs Node 18 or newer. There is nothing to install.
1. Copy `.env.example` to `.env` and put your key in it.
2. Start a day on the hotel page.
3. Run `node run.mjs`.

Tests: `node --test`

## How it works
Several times a minute the program repeats one loop: read new events and rooms, plan, act.

| File | Job |
|---|---|
| `src/api.mjs` | Calls the hotel system: under 5 requests a second, retries when it does not respond |
| `src/rules.mjs` | Turns comments, messages and notices into facts (floor, bed size, topics, urgency) |
| `src/language.mjs` | Reads and answers common messages in Spanish, French, German, Italian, Portuguese and Hindi |
| `src/engine.mjs` | The planner: rooms, cleaning, repairs, replies, notices |
| `run.mjs` | Starts everything and accepts typed commands |

**Room planning.** Taking the first free room can leave a later guest without one. The program scores every guest against every room and picks the cheapest overall plan (the Hungarian algorithm), so ground-floor and family rooms are kept for the guests who need them. It plans again on every loop.

**The system is old.** It sometimes returns 503, delivers events out of order, splits the booking report into pages, mixes time formats ("13:50", "12:35pm") and refreshes the report only once an hour. Each of these is handled.

**People stay in charge.** Refund requests and safety problems are escalated to a manager, and refunds are never promised. If a notice is unclear, the program asks a person, who can type commands such as `close 204 305 by 15:00`.

## Results
- **Full practice day:** 100 out of 100, with no help while it ran.
- **Final run:** 100 out of 100, with corrections while it ran. The wording was harder than in practice. Four booking comments and eight message replies were corrected by hand, and the rooms for the main notice were closed by hand. That notice was a water leak which named one room but affected four.

The sentences misread in the final run were added to `test/rules.test.mjs` afterwards, and the rules were improved to read them. This newer version has not been through another hotel day.

## Limits
Text is read with rules, not an AI model. That is fast and predictable, but new wording can still be missed. When a message matches nothing, the program logs a warning for a person. The next step would be to let an AI model read the text and keep the rules as a safety check.

## How it was made
The code was written with Claude, an AI assistant, which also helped run and correct the final day.
