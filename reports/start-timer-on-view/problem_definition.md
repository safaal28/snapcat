# Problem Definition: start the timer when a message is seen

_Created: 2026-12-04_
_Feature slug: `start-timer-on-view`_

## Problem statement

Today a message's countdown starts the moment it is **sent**, so a cat who isn't looking at that chat in time never sees it, and nobody knows it was missed. The desired state: each cat's countdown starts when **that cat actually has the message on screen**, and anything still unread disappears after 24 hours.

## Target users

Every cat in SnapCat (Whiskers, Luna, Mochi, Shadow), in both direct and group chats:
- **Senders** (e.g. Whiskers) who want what they said to actually reach the other cat.
- **Readers** (e.g. Luna) who don't want to miss messages meant for them because they were in another chat, another tab, or away from the screen.

Non-technical, casual chat users. Context: a browser-only app, no accounts and no server; cats share one browser, and each tab can be a different cat.

## Current state

### User process
1. Whiskers picks a timer (10, 30 or 60 seconds) and sends a message to Luna, or to a group.
2. The countdown starts at send time, for everyone at once (`expiresAt = sentAt + timer` in `core.js`).
3. If Luna is in a different chat, a different tab, signed in as a different cat, or away, the time passes anyway.
4. The message is removed from the screen and from storage. Luna never knows it existed; Whiskers never knows it was missed.

### Trigger
A cat sends a message.

### Frequency
Every message. It's most likely when the timer is short (10s), in group chats, or when the reader is in another chat or tab.

### Friction points
- Short timers make missing messages the norm rather than the exception, unless both cats are looking at the same chat at the same time.
- A message to a chat that isn't open only shows up as a pink count badge, which can run out before the cat clicks over.
- Missing a message leaves no trace on either side.

## Decisions made while framing (participant's words in quotes)

- **When does the countdown start?** "the timer starts when they open the message."
- **Group chats:** "separately for each cat as they read it." Each member has their own countdown; a message can be gone for Luna and still waiting for Mochi.
- **Never opened:** "disappear after 24 hours if unread."
- **What counts as opened:** "the message itself being on screen." That means this cat is the one selected, the tab is visible, and the bubble is within the visible part of the chat. Having the chat selected is not enough.

## Constraints

- Must stay browser-only: no server, no accounts (the original SnapCat brief).
- Must keep the sender's 10, 30 or 60-second choice as the after-reading countdown.
- Must not keep any message longer than 24 hours.

## Success criteria

- **Working:** "they would be able to see each others messages without missing each other, so long as they open within 24 hours of sending."
- **Not working:** "if they miss msgs from each other or the msgs still show after 24 hours."

## Notes

- This run started on "improve security", moved through impersonation (it needs a server, which conflicts with the browser-only constraint, so it's left for its own run) and "what the app lets in" (checked in the running app: message text already can't run code). It settled on this change.
- Related open risk, out of scope here: unread messages now sit in saved data for up to 24 hours instead of up to 60 seconds. That makes "messages lasting too long" (closed tabs, devtools, backups) worse.
