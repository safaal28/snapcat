const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

const { MESSAGES_KEY, PREFS_KEY } = core;

// ---------- Fakes: one shared "browser storage" and a clock we control ----------
function fakeStorage() {
  const data = new Map();
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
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
const CHAT = 'group:litterbox';
const send = (store, text, timerSec = 10, from = 'whiskers') =>
  store.send({ chatId: CHAT, from, text, timerSec });

// ---------- Expiry ----------
test('a message disappears when its timer runs out, from memory and from storage', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);

  send(store, 'hello', 10);
  now.advance(9_900);
  assert.equal(store.live(CHAT).length, 1);

  now.advance(200);
  assert.equal(store.live(CHAT).length, 0, 'gone from view the instant it expires');
  assert.equal(store.sweep(), true);
  assert.equal(store.all().length, 0);
  assert.deepEqual(stored(storage), [], 'gone from storage after the sweep');
});

test('each message keeps its own timer', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const { store } = tab(storage, now);
  send(store, 'ten', 10);
  send(store, 'sixty', 60);
  now.advance(30_000);
  store.sweep();
  assert.deepEqual(store.live(CHAT).map((m) => m.text), ['sixty']);
});

test('after the laptop sleeps for an hour, both tabs show nothing overdue, even before their timers fire', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const a = tab(storage, now).store;
  const b = tab(storage, now).store;
  send(a, 'short', 10);
  send(a, 'long', 60);
  b.sync();
  assert.equal(b.live(CHAT).length, 2);

  now.advance(60 * 60 * 1000); // asleep: no ticks ran

  assert.equal(a.live(CHAT).length, 0);
  assert.equal(b.live(CHAT).length, 0);
  a.sweep();
  b.sweep();
  assert.deepEqual(stored(storage), []);
});

test('a timer that is not one of the choices falls back to the default', () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  const { message } = send(store, 'hi', 9999);
  assert.equal(message.expiresAt - message.sentAt, core.DEFAULT_TIMER * 1000);
});

// ---------- Several tabs saving to the same storage ----------
test('a message sent in one tab survives another tab sweeping at the same moment', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const a = tab(storage, now).store;
  const b = tab(storage, now).store;

  send(b, 'old one', 10);
  a.sync();
  now.advance(10_000); // "old one" has just expired

  send(a, 'Whiskers says hi', 30); // tab A saves...
  b.sweep(); // ...and tab B, which hasn't heard about it yet, removes the expired one and saves

  assert.deepEqual(stored(storage).map((m) => m.text), ['Whiskers says hi']);
  b.sync();
  assert.deepEqual(b.live(CHAT).map((m) => m.text), ['Whiskers says hi']);
});

test('two tabs that both send without syncing keep both messages', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const a = tab(storage, now).store;
  const b = tab(storage, now).store;
  send(a, 'from A');
  now.advance(1);
  send(b, 'from B', 10, 'luna');
  assert.deepEqual(stored(storage).map((m) => m.text), ['from A', 'from B']);
});

test('if a save is lost anyway, the tab still holding the message writes it back on sync', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const a = tab(storage, now).store;
  send(a, 'keep me', 30);
  storage.setItem(MESSAGES_KEY, '[]'); // another tab overwrote storage without it

  a.sync();
  assert.deepEqual(stored(storage).map((m) => m.text), ['keep me']);
});

// ---------- Failures are reported, and the app keeps working ----------
test('when saving fails, the message still shows in this tab and the failure is reported', () => {
  const storage = fakeStorage();
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  const { store, reports } = tab(storage, fakeClock());

  const result = send(store, 'hello');
  assert.equal(result.saved, false);
  assert.equal(store.live(CHAT).length, 1);
  assert.equal(reports.at(-1).type, 'storage-write-failed');
  assert.match(reports.at(-1).message, /Quota/);
});

test('when storage cannot be read at all, it is reported and nothing crashes', () => {
  const storage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const { store, reports } = tab(storage, fakeClock());
  assert.equal(reports[0].type, 'storage-read-failed');
  assert.ok(send(store, 'still works'));
  assert.equal(store.live(CHAT).length, 1);
});

test('unreadable saved data is reported, and the next save replaces it with good data', () => {
  const storage = fakeStorage();
  storage.setItem(MESSAGES_KEY, '{not json');
  const { store, reports } = tab(storage, fakeClock());
  assert.equal(reports[0].type, 'storage-corrupt');
  send(store, 'fresh');
  assert.deepEqual(stored(storage).map((m) => m.text), ['fresh']);
});

test('saved entries that are not messages are skipped and counted', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const good = { id: 'g', chatId: CHAT, from: 'luna', text: 'ok', sentAt: now(), expiresAt: now() + 10_000 };
  storage.setItem(MESSAGES_KEY, JSON.stringify([good, { junk: true }, null]));
  const { store, reports } = tab(storage, now);
  assert.deepEqual(reports, [{ type: 'messages-dropped', count: 2 }]);
  assert.equal(store.live(CHAT).length, 1);
});

// ---------- Renaming a cat doesn't lose data ----------
test('changing a cat id moves its saved messages and settings with it', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  const dmOld = core.dmId('luna', 'shadow');
  storage.setItem(MESSAGES_KEY, JSON.stringify([
    { id: 'x', chatId: dmOld, from: 'shadow', text: 'psst', sentAt: now(), expiresAt: now() + 30_000 },
  ]));
  storage.setItem(PREFS_KEY, JSON.stringify({ userId: 'shadow', timer: 60, activeChat: { shadow: dmOld } }));
  const aliases = { shadow: 'midnight' };

  const { store } = tab(storage, now, { aliases });
  const dmNew = core.dmId('luna', 'midnight');
  assert.deepEqual(store.live(dmNew).map((m) => [m.from, m.text]), [['midnight', 'psst']]);

  const prefs = core.loadPrefs(storage, () => {}, aliases);
  assert.deepEqual(prefs.activeChat, { midnight: dmNew });
  assert.equal(prefs.timer, 60);
});

test('a message from a cat that no longer exists is kept and shown as a former cat', () => {
  const storage = fakeStorage();
  const now = fakeClock();
  storage.setItem(MESSAGES_KEY, JSON.stringify([
    { id: 'y', chatId: CHAT, from: 'ghost', text: 'boo', sentAt: now(), expiresAt: now() + 30_000 },
  ]));
  const { store, reports } = tab(storage, now);
  assert.equal(reports.length, 0);
  const [m] = store.live(CHAT);
  assert.equal(core.userFor(m.from), core.FORMER_CAT);
});

test('settings fall back safely when the timer or cat is unknown', () => {
  const storage = fakeStorage();
  storage.setItem(PREFS_KEY, JSON.stringify({ userId: 'nobody', timer: 7 }));
  assert.deepEqual(core.loadPrefs(storage), { userId: 'whiskers', timer: core.DEFAULT_TIMER, activeChat: {} });
});

// ---------- Sending ----------
test('sending filters AI words, trims, caps length and ignores empty text', () => {
  const now = fakeClock();
  const { store } = tab(fakeStorage(), now);
  assert.equal(send(store, '   '), null);
  const { message, replaced } = store.send({ chatId: CHAT, from: 'luna', text: '  my AI  ', timerSec: 10, rand: () => 0 });
  assert.equal(message.text, 'my Meow');
  assert.equal(replaced, 1);
  assert.equal(send(store, 'x'.repeat(900)).message.text.length, core.MAX_LENGTH);
});

test('chat list: groups a cat belongs to, plus a direct chat with every other cat', () => {
  const ids = core.chatsFor('shadow').map((c) => c.id);
  assert.deepEqual(ids, ['group:litterbox', 'dm:shadow+whiskers', 'dm:luna+shadow', 'dm:mochi+shadow']);
});
