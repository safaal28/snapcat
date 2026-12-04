const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

const { MESSAGES_KEY, PREFS_KEY, DELETE_AFTER_MS } = core;
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

// ---------- Fakes: one shared "browser storage" and a clock we control ----------
function fakeStorage() {
  const data = new Map();
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}
function fakeClock(start = 1_000_000) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  return now;
}
function stored(storage) {
  return JSON.parse(storage.getItem(MESSAGES_KEY) || '[]');
}
let counter = 0;
const newId = () => `m${++counter}`;
function tab(storage, now, extra = {}) {
  const reports = [];
  const store = core.createStore({ storage, now, newId, report: (e) => reports.push(e), ...extra });
  store.sync();
  return { store, reports };
}
const GROUP = 'group:litterbox'; // whiskers, luna, mochi, shadow
const DM = core.dmId('whiskers', 'luna');
const send = (store, text, timerSec = 10, from = 'whiskers', chatId = GROUP) =>
  store.send({ chatId, from, text, timerSec });
const texts = (list) => list.map((m) => m.text);

// ---------- The countdown starts when each cat sees the message ----------
test('an unseen message waits: still there for Luna 10 minutes later', () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  send(store, 'hi Luna', 10, 'whiskers', DM);
  now.advance(10 * MIN);
  store.sweep();
  assert.deepEqual(texts(store.live(DM, 'luna')), ['hi Luna']);
  assert.equal(core.timerFor(store.live(DM, 'luna')[0], 'luna', now()).state, 'waiting');
});

test("once Luna sees it, it's gone for her exactly after the sender's timer", () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  const { message } = send(store, 'hi Luna', 10, 'whiskers', DM);
  now.advance(5 * MIN);

  assert.equal(store.markSeen([message.id], 'luna'), true);
  const timer = core.timerFor(store.live(DM, 'luna')[0], 'luna', now());
  assert.equal(timer.state, 'counting');
  assert.equal(timer.endsAt, now() + 10 * SEC);

  now.advance(9_900);
  assert.equal(store.live(DM, 'luna').length, 1);
  now.advance(200);
  assert.equal(store.live(DM, 'luna').length, 0);
});

test("the sender's own copy counts down from when they sent it", () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  send(store, 'mine', 10, 'whiskers', DM);
  now.advance(10 * SEC);
  assert.equal(store.live(DM, 'whiskers').length, 0, 'gone for the sender');
  assert.equal(store.live(DM, 'luna').length, 1, 'still waiting for Luna');
});

test("in a group, Luna seeing a message doesn't start Mochi's countdown", () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  const { message } = send(store, 'hello cats', 10);
  store.markSeen([message.id], 'luna');
  now.advance(11 * SEC);
  store.sweep();

  assert.equal(store.live(GROUP, 'luna').length, 0, 'gone for Luna');
  assert.deepEqual(texts(store.live(GROUP, 'mochi')), ['hello cats'], 'still waiting for Mochi');
  assert.equal(core.timerFor(store.live(GROUP, 'mochi')[0], 'mochi', now()).state, 'waiting');
});

test('seeing a message again does not restart the countdown', () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  const { message } = send(store, 'once', 10, 'whiskers', DM);
  store.markSeen([message.id], 'luna');
  now.advance(6 * SEC);
  assert.equal(store.markSeen([message.id], 'luna'), false);
  now.advance(5 * SEC);
  assert.equal(store.live(DM, 'luna').length, 0);
});

// ---------- The 24-hour limit ----------
test('an unseen message is gone for everyone, and from storage, 24 hours after sending', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);
  send(store, 'anyone?', 60);
  now.advance(DELETE_AFTER_MS - 1);
  assert.equal(store.live(GROUP, 'mochi').length, 1);

  now.advance(1);
  for (const cat of ['whiskers', 'luna', 'mochi', 'shadow']) assert.equal(store.live(GROUP, cat).length, 0);
  assert.equal(store.sweep(), true);
  assert.deepEqual(stored(storage), []);
});

test('a countdown that would run past 24 hours stops at 24 hours', () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  const { message } = send(store, 'late', 60, 'whiskers', DM);
  now.advance(DELETE_AFTER_MS - 5 * SEC);
  store.markSeen([message.id], 'luna');
  assert.equal(core.timerFor(store.live(DM, 'luna')[0], 'luna', now()).endsAt, message.sentAt + DELETE_AFTER_MS);
});

test('a message is deleted from storage once every member has seen it and their timers ended', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);
  const { message } = send(store, 'quick one', 10, 'whiskers', DM);
  store.markSeen([message.id], 'luna');
  now.advance(10 * SEC);
  assert.equal(store.sweep(), true);
  assert.deepEqual(stored(storage), []);
});

test('a timer that is not one of the choices falls back to the default', () => {
  const { store } = tab(fakeStorage(), fakeClock());
  const { message } = send(store, 'hi', 9999);
  assert.equal(message.timerSec, core.DEFAULT_TIMER);
});

// ---------- Several tabs ----------
test("two tabs that each record a seen mark before hearing from the other keep both", () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const lunaTab = tab(storage, now).store;
  const mochiTab = tab(storage, now).store;
  const { message } = send(lunaTab, 'group news', 30, 'whiskers');
  mochiTab.sync();

  lunaTab.markSeen([message.id], 'luna'); // neither tab has heard about the other's mark
  mochiTab.markSeen([message.id], 'mochi');

  const [saved] = stored(storage);
  assert.deepEqual(Object.keys(saved.seenBy).sort(), ['luna', 'mochi', 'whiskers']);
  lunaTab.sync();
  assert.deepEqual(Object.keys(lunaTab.all()[0].seenBy).sort(), ['luna', 'mochi', 'whiskers']);
});

test('a real collision: one tab saves in the middle of another tab saving, and it heals', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const lunaTab = tab(storage, now).store;
  const mochiTab = tab(storage, now).store;
  const { message } = send(lunaTab, 'group news', 30, 'whiskers');
  mochiTab.sync();

  // Between Luna's tab reading storage and writing it, Mochi's tab saves its own mark.
  const realSet = storage.setItem;
  let collided = false;
  storage.setItem = (k, v) => {
    if (!collided && k === MESSAGES_KEY) {
      collided = true;
      storage.setItem = realSet;
      mochiTab.markSeen([message.id], 'mochi');
    }
    realSet(k, v);
  };
  lunaTab.markSeen([message.id], 'luna');

  // Luna's write landed last and didn't include Mochi's mark: it is missing from storage...
  assert.equal(stored(storage)[0].seenBy.mochi, undefined);
  // ...until Mochi's tab hears about Luna's save (the storage event) and writes its mark back.
  mochiTab.sync();
  lunaTab.sync();
  assert.deepEqual(Object.keys(stored(storage)[0].seenBy), ['luna', 'mochi', 'whiskers']);
  assert.deepEqual(Object.keys(lunaTab.all()[0].seenBy), ['luna', 'mochi', 'whiskers']);
});

test('the earliest seen time wins when two tabs disagree', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const a = tab(storage, now).store;
  const b = tab(storage, now).store;
  const { message } = send(a, 'x', 10, 'whiskers', DM);
  b.sync();
  a.markSeen([message.id], 'luna');
  const first = now();
  now.advance(3 * SEC);
  b.markSeen([message.id], 'luna'); // b didn't know a already marked it
  a.sync();
  assert.equal(a.all()[0].seenBy.luna, first);
});

test("after Luna's countdown ends, reloading or another tab doesn't bring it back for her", () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);
  const { message } = send(store, 'group msg', 10);
  store.markSeen([message.id], 'luna');
  now.advance(11 * SEC);

  const reloaded = tab(storage, now).store;
  assert.equal(reloaded.live(GROUP, 'luna').length, 0);
  assert.equal(reloaded.live(GROUP, 'mochi').length, 1);
});

test('a message sent in one tab survives another tab sweeping at the same moment', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const a = tab(storage, now).store;
  const b = tab(storage, now).store;
  const { message } = send(b, 'old one', 10, 'whiskers', DM);
  b.markSeen([message.id], 'luna');
  a.sync();
  now.advance(10 * SEC); // "old one" is now done for both cats

  send(a, 'Whiskers says hi', 30);
  b.sweep();

  assert.deepEqual(texts(stored(storage)), ['Whiskers says hi']);
});

test('if a save is lost anyway, the tab still holding the message writes it back on sync', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);
  send(store, 'keep me', 30);
  storage.setItem(MESSAGES_KEY, '[]');
  store.sync();
  assert.deepEqual(texts(stored(storage)), ['keep me']);
});

// ---------- Upgrading from the old format ----------
test('a tab running the old version does not touch new-format messages', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);
  send(store, 'new format', 10, 'whiskers', DM);
  assert.equal(storage.getItem(core.LEGACY_MESSAGES_KEY), null, 'the old key is never written');
  storage.setItem(core.LEGACY_MESSAGES_KEY, '[]'); // an old tab saving its (empty) list
  store.sync();
  assert.deepEqual(texts(store.live(DM, 'luna')), ['new format']);
});

test('messages saved in the old format still load and keep their old expiry', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  storage.setItem(core.LEGACY_MESSAGES_KEY, JSON.stringify([
    { id: 'old', chatId: GROUP, from: 'luna', text: 'from before', sentAt: now(), expiresAt: now() + 30 * SEC, filtered: 0 },
  ]));
  const { store, reports } = tab(storage, now);
  assert.deepEqual(reports, []);
  assert.deepEqual(texts(store.live(GROUP, 'mochi')), ['from before']);
  now.advance(30 * SEC);
  assert.equal(store.live(GROUP, 'mochi').length, 0);
});

test('old-format data is removed once it has been copied into the new format', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  storage.setItem(core.LEGACY_MESSAGES_KEY, JSON.stringify([
    { id: 'live', chatId: GROUP, from: 'luna', text: 'still live', sentAt: now(), expiresAt: now() + 30 * SEC },
    { id: 'gone', chatId: GROUP, from: 'luna', text: 'expired long ago', sentAt: 1, expiresAt: 2 },
  ]));
  tab(storage, now);
  assert.equal(storage.getItem(core.LEGACY_MESSAGES_KEY), null);
  assert.deepEqual(texts(stored(storage)), ['still live']);
});

test('old-format data is kept if the new format could not be saved', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const old = JSON.stringify([{ id: 'o', chatId: GROUP, from: 'luna', text: 'x', sentAt: now(), expiresAt: now() + 30 * SEC }]);
  storage.setItem(core.LEGACY_MESSAGES_KEY, old);
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  tab(storage, now);
  assert.equal(storage.getItem(core.LEGACY_MESSAGES_KEY), old);
});

// ---------- Saved data can't stretch the limits ----------
test('a saved message claiming to last longer than 24 hours is capped at 24 hours', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  storage.setItem(MESSAGES_KEY, JSON.stringify([{
    id: 't', chatId: GROUP, from: 'luna', text: 'forever', sentAt: now(), timerSec: 10,
    deleteAt: now() + 365 * 24 * HOUR, seenBy: { luna: now() },
  }]));
  const { store } = tab(storage, now);
  assert.equal(store.all()[0].deleteAt, now() + DELETE_AFTER_MS);
  now.advance(DELETE_AFTER_MS);
  assert.equal(store.live(GROUP, 'mochi').length, 0);
});

test('a saved countdown longer than the longest timer is capped', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  storage.setItem(MESSAGES_KEY, JSON.stringify([{
    id: 't', chatId: DM, from: 'whiskers', text: 'slow', sentAt: now(), timerSec: 99999,
    deleteAt: now() + DELETE_AFTER_MS, seenBy: { whiskers: now() },
  }]));
  const { store } = tab(storage, now);
  assert.equal(store.all()[0].timerSec, Math.max(...core.TIMERS));
});

// ---------- Failures are reported, and the app keeps working ----------
test('when saving fails, the message still shows in this tab and the failure is reported', () => {
  const storage = fakeStorage();
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  const { store, reports } = tab(storage, fakeClock());
  const result = send(store, 'hello');
  assert.equal(result.saved, false);
  assert.equal(store.live(GROUP, 'luna').length, 1);
  assert.equal(reports.at(-1).type, 'storage-write-failed');
});

test('when storage cannot be read at all, it is reported and nothing crashes', () => {
  const deny = () => { throw new Error('denied'); };
  const storage = { getItem: deny, setItem: deny, removeItem: deny };
  const { store, reports } = tab(storage, fakeClock());
  assert.equal(reports[0].type, 'storage-read-failed');
  assert.ok(send(store, 'still works'));
  assert.equal(store.live(GROUP, 'whiskers').length, 1);
});

test('unreadable saved data is reported, and the next save replaces it with good data', () => {
  const storage = fakeStorage();
  storage.setItem(MESSAGES_KEY, '{not json');
  const { store, reports } = tab(storage, fakeClock());
  assert.equal(reports[0].type, 'storage-corrupt');
  send(store, 'fresh');
  assert.deepEqual(texts(stored(storage)), ['fresh']);
});

test('saved entries that are not messages are skipped and counted', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store: writer } = tab(fakeStorage(), now);
  const good = send(writer, 'ok').message;
  storage.setItem(MESSAGES_KEY, JSON.stringify([good, { junk: true }, null]));
  const { store, reports } = tab(storage, now);
  assert.deepEqual(reports, [{ type: 'messages-dropped', count: 2 }]);
  assert.equal(store.live(GROUP, 'luna').length, 1);
});

// ---------- Renaming a cat doesn't lose data ----------
test("changing a cat id moves its messages, seen marks and settings with it", () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const dmOld = core.dmId('luna', 'shadow');
  storage.setItem(MESSAGES_KEY, JSON.stringify([{
    id: 'x', chatId: dmOld, from: 'shadow', text: 'psst', sentAt: now(), timerSec: 30,
    deleteAt: now() + DELETE_AFTER_MS, seenBy: { shadow: now() }, filtered: 0,
  }]));
  storage.setItem(PREFS_KEY, JSON.stringify({ userId: 'shadow', timer: 60, activeChat: { shadow: dmOld } }));
  const aliases = { shadow: 'midnight' };

  const { store } = tab(storage, now, { aliases });
  const dmNew = core.dmId('luna', 'midnight');
  const [m] = store.live(dmNew, 'luna');
  assert.equal(m.from, 'midnight');
  assert.deepEqual(Object.keys(m.seenBy), ['midnight']);

  const prefs = core.loadPrefs(storage, () => {}, aliases);
  assert.deepEqual(prefs.activeChat, { midnight: dmNew });
});

test('a message from a cat that no longer exists is kept and shown as a former cat', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  storage.setItem(MESSAGES_KEY, JSON.stringify([{
    id: 'y', chatId: GROUP, from: 'ghost', text: 'boo', sentAt: now(), timerSec: 30,
    deleteAt: now() + DELETE_AFTER_MS, seenBy: { ghost: now() }, filtered: 0,
  }]));
  const { store, reports } = tab(storage, now);
  assert.equal(reports.length, 0);
  assert.equal(core.userFor(store.live(GROUP, 'luna')[0].from), core.FORMER_CAT);
});

test('settings fall back safely when the timer or cat is unknown', () => {
  const storage = fakeStorage();
  storage.setItem(PREFS_KEY, JSON.stringify({ userId: 'nobody', timer: 7 }));
  assert.deepEqual(core.loadPrefs(storage), { userId: 'whiskers', timer: core.DEFAULT_TIMER, activeChat: {} });
});

// ---------- Sending and chats ----------
test('sending filters AI words, trims, caps length and ignores empty text', () => {
  const { store } = tab(fakeStorage(), fakeClock());
  assert.equal(send(store, '   '), null);
  const { message, replaced } = store.send({ chatId: GROUP, from: 'luna', text: '  my AI  ', timerSec: 10, rand: () => 0 });
  assert.equal(message.text, 'my Meow');
  assert.equal(replaced, 1);
  assert.equal(send(store, 'x'.repeat(900)).message.text.length, core.MAX_LENGTH);
});

test('chat list: groups a cat belongs to, plus a direct chat with every other cat', () => {
  const ids = core.chatsFor('shadow').map((c) => c.id);
  assert.deepEqual(ids, ['group:litterbox', 'dm:shadow+whiskers', 'dm:luna+shadow', 'dm:mochi+shadow']);
});

test('chat members come from the group list or the two cats in a direct chat', () => {
  assert.deepEqual(core.membersOf('group:napclub'), ['whiskers', 'luna', 'mochi']);
  assert.deepEqual(core.membersOf(DM), ['luna', 'whiskers']);
  assert.deepEqual(core.membersOf('group:unknown'), []);
});
