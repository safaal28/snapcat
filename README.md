# 🐾 SnapCat

A cat-themed chat with direct and group chats, where every message vanishes after a timer the sender picks. SnapCat is a strictly AI-free zone: words like "AI", "agent", "chatbot" or "LLM" are turned into cat sounds before anyone sees them.

There are no accounts and no server. Four preset cats (Whiskers, Luna, Mochi, Shadow) live in your browser; click one to become them.

## Run it

Open `index.html` in a browser (double-click works; no build step, no install). Supported: Chrome/Edge 86+, Firefox 78+, Safari 14+ (iOS 14+).

Tip: open it in two tabs, pick a different cat in each, and chat between them. Tabs in the same browser share messages.

## Use it

- **You are…**: switch which cat you're sending as.
- **Chats**: two groups (*The Litter Box*, everyone; *Nap Club*, three cats) plus a direct chat with each other cat. The pink badge counts live snaps.
- **Vanish in 10s / 30s / 60s**: the timer for your next message. Each bubble shows a shrinking bar and a seconds countdown, fades in its last 5 seconds, then disappears for everyone.
- Messages that got filtered show a 🙀 tag and the sender gets a "Hisss!" toast.

## The AI filter

`filter.js` exports `catify(text)`, which returns `{ text, replaced }`. It matches whole words only (so "said", "maintain", "robotics" and "agency" are safe) and covers: AI / A.I., agent(s), agentic, bot(s), chatbot(s), LLM(s), GPT / ChatGPT / OpenAI, artificial intelligence, machine learning, deep learning, neural network(s), (large) language model(s). Add terms to the `TERMS` list; longer phrases go before shorter ones they contain.

## Files

| File | What it does |
|---|---|
| `index.html` | Page structure |
| `styles.css` | The look |
| `filter.js` | The AI-to-cat-sound filter |
| `core.js` | Cats, chats, messages, expiry and storage. No DOM; the clock and storage are passed in so it can be tested |
| `app.js` | Draws the screen, handles clicks, reports failures. Holds no chat logic |
| `test/` | Tests for `filter.js` and `core.js` |

`filter.js` and `core.js` load in the browser as plain scripts and in Node with `require`.

## Tests

Needs Node 18 or newer, no dependencies, works on macOS, Linux and Windows:

```bash
npm test
```

The `core.js` tests use a fake clock and fake storage. They cover: messages disappearing on time, a laptop waking from sleep, two tabs saving at the same moment, storage that is full, blocked or corrupt, and renaming a cat.

## Where data lives

Messages and preferences (current cat, timer, last open chat per cat) are kept in `localStorage` under `snapcat.messages.v1` and `snapcat.prefs.v1`. Expired messages are removed from storage on the next tick (four times a second).

**Several tabs.** Each tab keeps its own copy of the messages. Saving never overwrites: a tab reads what's stored, merges in its own messages (keeping everything that hasn't expired), and writes the result in one step. Messages are never edited and only disappear by expiring, so merging can't lose one. If a save still loses a race, the tab that holds the message writes it back the next time it hears from another tab.

**Sleep.** Expiry is checked against the real clock, not by counting ticks. A message that expired while the laptop was asleep is hidden immediately and removed on the first tick after waking (or as soon as the tab becomes visible again).

**Renaming a cat.** Saved data refers to a cat's `id` in `core.js`. Changing `name` or `emoji` is always safe. If you change an `id`, add `oldId: 'newId'` to `ID_ALIASES` so saved messages and settings move with it. A message from a cat that's been removed is still shown, as "Former cat".

## When something goes wrong

Every failure goes through `report()` in `app.js`, which:

1. logs it to the console with a `[SnapCat]` prefix;
2. shows a banner to the user when it affects them (storage full or blocked, saved data unreadable, a crash), once per kind of problem;
3. if you set `<meta name="snapcat-report-url" content="https://…">` in `index.html`, also sends it to that URL as a JSON POST (via `navigator.sendBeacon`). The report contains the kind of failure, the error text, the time and the browser, never message text or cat names.

Failure types: `storage-read-failed`, `storage-write-failed`, `storage-corrupt`, `messages-dropped`, `prefs-read-failed`, `prefs-write-failed`, `crash` (any uncaught error).

With no report URL set, which is the default, failures only reach the user's screen and console. Nobody else hears about them.

"Disappearing" here means disappearing from this browser's UI and storage. Anyone with devtools could read a message before it expires; this is a toy, not a secure messenger.
