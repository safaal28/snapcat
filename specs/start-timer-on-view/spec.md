# Spec: start each cat's countdown when the message is on their screen

_Created: 2026-12-04 · Issue #1 · PR #2 · Problem definition: `reports/start-timer-on-view/problem_definition.md`_

## 1. What it does

A message no longer starts counting down when it's sent. Each cat gets their own countdown, which starts when the message is actually on **their** screen. Anything nobody gets round to seeing disappears for everyone 24 hours after it was sent.

The sender still chooses 10, 30 or 60 seconds. That's now how long the message lasts *after* each cat has seen it.

## 2. Rules

| Rule | Decision |
|---|---|
| When a cat's countdown starts | The first moment the message is on that cat's screen. |
| What "on screen" means | All three at once: that cat is the selected cat in the tab; the tab is visible (`document.visibilityState === 'visible'`); at least half the bubble is in view, or half the screen for a bubble taller than that. Having the chat selected is not enough. |
| Group chats | Each member has their own countdown. A message can be gone for Luna and still waiting for Mochi. |
| The sender's own copy | Counts as seen when it's sent, so it counts down from then. |
| Seeing it again | Doesn't restart anything; only the first time counts. |
| Unseen messages | Wait, shown with a lilac outline and "👀 waits until seen", until 24 hours after sending. |
| Hard limit | Every message is gone for everyone at `sentAt + 24h`, seen or not. A countdown that would run past that stops at 24 hours. |
| Chat badge | Counts messages this cat hasn't seen yet. |

## 3. Data model (`core.js`)

```
{ id, chatId, from, text, filtered,
  sentAt,    // ms, when it was sent
  timerSec,  // the sender's choice: 10 | 30 | 60
  deleteAt,  // sentAt + 24h
  seenBy }   // { catId: ms }, when each cat first had it on screen
```

- **For one cat** (`timerFor`): if they haven't seen it, it's *waiting* until `deleteAt`. Otherwise it's *counting* until `min(seenAt + timerSec, deleteAt)`.
- **Done** (`isDone`), meaning removed from storage: past `deleteAt`, or every chat member has seen it and their countdowns have all ended.
- **Combining two tabs' copies** (`mergeMessages`): union by `id`. `seenBy` marks are combined, and if both copies mark the same cat, the **earliest** time wins. Text never changes and marks are only ever added, so combining can't lose anything. `seenBy` keys are stored in a fixed order, so identical data always saves as identical text and two tabs can't keep re-saving it at each other.

## 4. Storage and upgrading

- Messages are saved under `snapcat.messages.v2`. Settings stay in `snapcat.prefs.v1`.
- `snapcat.messages.v1` (the format before this change, with one shared `expiresAt`) is read, copied into v2 with its original expiry kept, and **deleted once v2 has been saved successfully**. The new code never writes v1, so a tab still running the old version can't drop or overwrite new messages.
- **Saved limits are never trusted further than the rules allow:** on load, `deleteAt` is capped at `sentAt + 24h` and `timerSec` at the longest timer.
- Every save reads what's stored, combines it with this tab's messages, and writes the result in one step. If a save still loses a race, the tab holding the missing mark writes it back when it hears about the other tab's save (the `storage` event).

## 5. Known limits

- **Storage isn't per cat.** When a cat's countdown ends, the message leaves their view everywhere, but its text stays in the shared browser storage until every member is done or 24 hours pass.
- **Unseen messages last much longer than before:** up to 24 hours instead of 60 seconds. That makes the "messages lasting too long" risks bigger (closed tabs, devtools, backups).
- **Old and new versions don't see each other's new messages** until the old tab is reloaded.
- **A background tab not counting until it's visible** is handled in code but hasn't been checked by hand.
- The sender can't see who has seen their message.

## 6. Where it's checked

- **Automatically:** `test/core.test.js` uses a fake clock and fake storage. It covers waiting, the countdown starting on first sight, the sender's copy, separate countdowns in groups, no restart, the 24-hour limit and the cap on long countdowns, deletion once everyone's done, two tabs each adding marks, a real interleaved collision and its recovery, reloads, the upgrade from v1 (including deleting v1 only after a successful save), and capping saved limits. GitHub Actions runs it on Ubuntu and Windows with Node 18 and 22.
- **By hand** (in PR #2): a message waits while the cat is in another chat, then counts down when opened; messages scrolled out of view stay waiting.
