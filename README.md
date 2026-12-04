# 🐾 SnapCat

A cat-themed chat with direct and group chats, where every message vanishes after a timer the sender picks. SnapCat is a strictly AI-free zone: words like "AI", "agent", "chatbot" or "LLM" are turned into cat sounds before anyone sees them.

There are no accounts and no server. Four preset cats (Whiskers, Luna, Mochi, Shadow) live in your browser; click one to become them.

## Run it

Open `index.html` in a browser (double-click works; no build step, no install). Supported: Chrome/Edge 86+, Firefox 78+, Safari 14+ (iOS 14+).

Tip: open it in two tabs, pick a different cat in each, and chat between them. Tabs in the same browser share messages.

## Use it

- **You are…**: switch which cat you're sending as.
- **Chats**: two groups (*The Litter Box*, everyone; *Nap Club*, three cats) plus a direct chat with each other cat. The pink badge counts snaps you haven't seen yet.
- **Vanish in 10s / 30s / 60s**: how long your next message lasts *once each cat has seen it*. Every cat gets their own countdown, which starts when the message is actually on their screen: they're the selected cat, the tab is visible, and at least half the bubble is in view. Until then the bubble has a lilac outline and says "waits until seen". Once counting, it shows a shrinking bar and the seconds left, fades in its last 5 seconds, then disappears for that cat. The sender's own copy counts down from when they send it.
- **24-hour limit**: every message disappears for everyone 24 hours after it was sent, seen or not.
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

GitHub Actions runs the same tests on every pull request and on `main`, on Ubuntu and Windows with Node 18 and 22 (`.github/workflows/test.yml`).

The `core.js` tests use a fake clock and fake storage. They cover: each cat's countdown starting when they see a message, separate countdowns in group chats, the 24-hour limit, a laptop waking from sleep, two tabs saving at the same moment, storage that is full, blocked or corrupt, and renaming a cat.

## Where data lives

Messages and preferences (current cat, timer, last open chat per cat) are kept in `localStorage` under `snapcat.messages.v2` and `snapcat.prefs.v1`. Each message records when each cat first saw it. A message is removed from storage once every cat in the chat has seen it and their countdowns have ended, or at the 24-hour limit, whichever comes first (checked four times a second).

`snapcat.messages.v1` is the format from before per-cat countdowns. The new version copies any live messages from it into v2 and then deletes it, so old text doesn't sit in storage after it expires. It never writes v1, so a tab still running the old version can't damage new messages. Old and new versions don't see each other's new messages.

Saved limits are never trusted further than the rules allow: on load, a message's 24-hour limit and its countdown are capped, so a bad or edited value can't keep a message around longer.

**What "gone for that cat" means.** When a cat's countdown ends, the message disappears from that cat's view everywhere (every tab, after reloads). Its text stays in this browser's storage until every cat in the chat has finished, or until the 24-hour limit. All cats share one browser, so storage can't be split per cat. If Mochi never opens a group chat, a message Luna already read can stay in storage for up to 24 hours.

**Several tabs.** Each tab keeps its own copy of the messages. Saving never overwrites: a tab reads what's stored, merges in its own messages (keeping every cat's seen marks; if two tabs disagree, the earliest wins), and writes the result in one step. Text is never edited and seen marks are only ever added, so merging can't lose anything. If a save still loses a race, the tab that holds the message writes it back the next time it hears from another tab.

**Sleep.** Expiry is checked against the real clock, not by counting ticks. A countdown that ended while the laptop was asleep is hidden immediately and removed on the first tick after waking (or as soon as the tab becomes visible again).

**Renaming a cat.** Saved data refers to a cat's `id` in `core.js`. Changing `name` or `emoji` is always safe. If you change an `id`, add `oldId: 'newId'` to `ID_ALIASES` so saved messages and settings move with it. A message from a cat that's been removed is still shown, as "Former cat".

## When something goes wrong

Every failure goes through `report()` in `app.js`, which:

1. logs it to the console with a `[SnapCat]` prefix;
2. shows a banner to the user when it affects them (storage full or blocked, saved data unreadable, a crash), once per kind of problem;
3. if you set `<meta name="snapcat-report-url" content="https://…">` in `index.html`, also sends it to that URL as a JSON POST (via `navigator.sendBeacon`). The report contains the kind of failure, the error text, the time and the browser, never message text or cat names.

Failure types: `storage-read-failed`, `storage-write-failed`, `storage-corrupt`, `messages-dropped`, `prefs-read-failed`, `prefs-write-failed`, `seen-detection-unavailable` (the browser can't tell when a message is on screen, so countdowns never start), `crash` (any uncaught error).

With no report URL set, which is the default, failures only reach the user's screen and console. Nobody else hears about them.

"Disappearing" here means disappearing from this browser's UI and storage. Anyone with devtools could read a message before it expires; this is a toy, not a secure messenger.
