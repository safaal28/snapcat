/*
 * SnapCat core: cats, chats, messages and storage, with no DOM.
 * The clock and the storage are passed in, so all of this runs under `node --test`.
 * Works in the browser (window.SnapCatCore) and in Node (module.exports).
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./filter.js'));
  else root.SnapCatCore = factory(root.SnapCatFilter);
})(typeof window !== 'undefined' ? window : globalThis, function (filter) {
  'use strict';

  // ---------- Fixed data ----------
  // A cat's `id` is what saved data refers to; `name` and `emoji` can change freely.
  const USERS = [
    { id: 'whiskers', name: 'Whiskers', emoji: '🐱' },
    { id: 'luna', name: 'Luna', emoji: '😺' },
    { id: 'mochi', name: 'Mochi', emoji: '😸' },
    { id: 'shadow', name: 'Shadow', emoji: '🐈‍⬛' },
  ];
  const GROUPS = [
    { id: 'group:litterbox', name: 'The Litter Box', emoji: '📦', members: USERS.map((u) => u.id) },
    { id: 'group:napclub', name: 'Nap Club', emoji: '💤', members: ['whiskers', 'luna', 'mochi'] },
  ];
  // If you change a cat's id, add { oldId: 'newId' } here so saved messages and settings follow it.
  const ID_ALIASES = {};
  // The sender's choice: how long a message stays once a cat has seen it.
  const TIMERS = [10, 30, 60];
  const DEFAULT_TIMER = 30;
  const MAX_TIMER = Math.max(...TIMERS);
  // Hard limit: every message is gone this long after sending, seen or not.
  const DELETE_AFTER_MS = 24 * 60 * 60 * 1000;
  const MAX_LENGTH = 500;
  // v2 added per-cat seen marks (issue #1). It gets its own key so a tab still running the
  // old version can't drop or overwrite new messages. v1 is read, copied into v2, then
  // removed (see write()); it is never written.
  const MESSAGES_KEY = 'snapcat.messages.v2';
  const LEGACY_MESSAGES_KEY = 'snapcat.messages.v1';
  const PREFS_KEY = 'snapcat.prefs.v1';
  // Shown for a saved message whose sender is no longer in USERS, instead of hiding it.
  const FORMER_CAT = { id: null, name: 'Former cat', emoji: '🐾' };

  const userById = Object.fromEntries(USERS.map((u) => [u.id, u]));
  const userFor = (id) => userById[id] || FORMER_CAT;

  const errMsg = (err) => String((err && err.message) || err);
  const defaultId = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);

  // ---------- Chats ----------
  function dmId(a, b) {
    return 'dm:' + [a, b].sort().join('+');
  }

  function chatsFor(userId) {
    const groups = GROUPS.filter((g) => g.members.includes(userId)).map((g) => ({
      id: g.id, name: g.name, emoji: g.emoji, isGroup: true,
      kind: `Group · ${g.members.length} cats`, members: g.members,
    }));
    const dms = USERS.filter((u) => u.id !== userId).map((u) => ({
      id: dmId(userId, u.id), name: u.name, emoji: u.emoji, isGroup: false,
      kind: 'Direct', members: [userId, u.id],
    }));
    return [...groups, ...dms];
  }

  function membersOf(chatId) {
    if (chatId.startsWith('dm:')) return chatId.slice(3).split('+');
    const group = GROUPS.find((g) => g.id === chatId);
    return group ? group.members : [];
  }

  // ---------- Messages ----------
  /*
   * A message:
   *   { id, chatId, from, text, filtered,
   *     sentAt,     when it was sent (ms)
   *     timerSec,   the sender's countdown, started separately for each cat
   *     deleteAt,   sentAt + 24h: gone for everyone after this, seen or not
   *     seenBy }    { catId: ms } when each cat first had it on screen
   * The sender counts as having seen it when they send it.
   */
  const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  function isValidMessage(m) {
    if (!isObject(m) || typeof m.id !== 'string' || typeof m.chatId !== 'string' ||
      typeof m.from !== 'string' || typeof m.text !== 'string' || !Number.isFinite(m.sentAt)) return false;
    const current = Number.isFinite(m.deleteAt) && Number.isFinite(m.timerSec) && isObject(m.seenBy);
    const old = Number.isFinite(m.expiresAt); // format before issue #1: one shared expiry
    return current || old;
  }

  // Keys in a fixed order, so the same data always saves as the same text
  // (otherwise two tabs could keep re-saving the same message at each other).
  function sortedSeen(seenBy) {
    const out = {};
    for (const k of Object.keys(seenBy).sort()) if (Number.isFinite(seenBy[k])) out[k] = seenBy[k];
    return out;
  }

  function migrateChatId(chatId, aliases) {
    if (!chatId.startsWith('dm:')) return chatId;
    const [a, b] = chatId.slice(3).split('+');
    return dmId(aliases[a] || a, aliases[b] || b);
  }

  /** Bring a saved message up to the current format and apply id renames. */
  function normalize(m, aliases) {
    const seen = {};
    if (isObject(m.seenBy)) for (const [k, v] of Object.entries(m.seenBy)) seen[aliases[k] || k] = v;
    const base = {
      id: m.id, chatId: migrateChatId(m.chatId, aliases), from: aliases[m.from] || m.from,
      text: m.text, filtered: Number(m.filtered) || 0, sentAt: m.sentAt, seenBy: sortedSeen(seen),
    };
    // Old format: keep its original expiry, so nothing changes for messages already on screen.
    const timerSec = Number.isFinite(m.deleteAt) ? m.timerSec : (m.expiresAt - m.sentAt) / 1000;
    const deleteAt = Number.isFinite(m.deleteAt) ? m.deleteAt : m.expiresAt;
    // Never trust saved limits further than the rules allow: a bad or edited value
    // must not let a message outlive the 24-hour limit or the longest timer.
    return {
      ...base,
      timerSec: Math.min(Math.max(0, timerSec), MAX_TIMER),
      deleteAt: Math.min(deleteAt, m.sentAt + DELETE_AFTER_MS),
    };
  }

  /** Apply format upgrades and id renames, and drop entries that aren't messages at all. */
  function migrateMessages(list, aliases) {
    const messages = [];
    let dropped = 0;
    for (const m of list) {
      if (!isValidMessage(m)) { dropped += 1; continue; }
      messages.push(normalize(m, aliases));
    }
    return { messages, dropped };
  }

  /**
   * Where a message stands for one cat.
   * waiting:  they haven't seen it; it lasts until endsAt (the 24-hour limit).
   * counting: they've seen it; it's gone for them at endsAt.
   */
  function timerFor(m, catId, now) {
    const seenAt = m.seenBy[catId];
    if (seenAt === undefined) return { state: 'waiting', endsAt: m.deleteAt };
    return { state: 'counting', startedAt: seenAt, endsAt: Math.min(seenAt + m.timerSec * 1000, m.deleteAt) };
  }

  const visibleTo = (m, catId, now) => now < timerFor(m, catId, now).endsAt;

  /** True once nobody can see it any more: past 24 hours, or every member's countdown is over. */
  function isDone(m, now) {
    if (now >= m.deleteAt) return true;
    const members = membersOf(m.chatId);
    return members.length > 0 && members.every((c) => m.seenBy[c] !== undefined && !visibleTo(m, c, now));
  }

  /** Two copies of the same message: keep every cat's seen mark, the earliest if both have one. */
  function combine(a, b) {
    const seen = { ...a.seenBy };
    for (const [k, v] of Object.entries(b.seenBy)) seen[k] = seen[k] === undefined ? v : Math.min(seen[k], v);
    return { ...a, seenBy: sortedSeen(seen) };
  }

  /**
   * Union of two message lists by id, minus anything done, oldest first.
   * Text never changes and seen marks are only ever added (earliest wins), so
   * combining can't lose anything: that is what makes saving from several tabs safe.
   */
  function mergeMessages(a, b, now) {
    const byId = new Map();
    for (const m of a.concat(b)) byId.set(m.id, byId.has(m.id) ? combine(byId.get(m.id), m) : m);
    return [...byId.values()]
      .filter((m) => !isDone(m, now))
      .sort((x, y) => (x.sentAt - y.sentAt) || (x.id < y.id ? -1 : 1));
  }

  function createMessage({ id, chatId, from, text, timerSec, now, rand }) {
    const seconds = TIMERS.includes(timerSec) ? timerSec : DEFAULT_TIMER;
    const { text: clean, replaced } = filter.catify(String(text).trim().slice(0, MAX_LENGTH), rand);
    return {
      message: {
        id, chatId, from, text: clean, filtered: replaced,
        sentAt: now, timerSec: seconds, deleteAt: now + DELETE_AFTER_MS, seenBy: { [from]: now },
      },
      replaced,
    };
  }

  // ---------- Store ----------
  /**
   * Holds this tab's messages and keeps them in step with storage shared by other tabs.
   * @param {object} opts
   * @param {{getItem(k:string):string|null, setItem(k:string,v:string):void, removeItem(k:string):void}} opts.storage
   * @param {() => number} [opts.now] clock in ms
   * @param {(event: object) => void} [opts.report] called for every failure; never throws into the app
   */
  function createStore({ storage, now = Date.now, report = () => {}, newId = defaultId, aliases = ID_ALIASES }) {
    let messages = [];

    function read() {
      const current = readKey(MESSAGES_KEY);
      if (current === null) return null;
      const legacy = readKey(LEGACY_MESSAGES_KEY) || [];
      return legacy.concat(current);
    }

    function readKey(key) {
      let raw;
      try {
        raw = storage.getItem(key);
      } catch (err) {
        report({ type: 'storage-read-failed', message: errMsg(err) });
        return null;
      }
      if (raw === null || raw === undefined) return [];
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        report({ type: 'storage-corrupt', message: errMsg(err) });
        return [];
      }
      if (!Array.isArray(parsed)) {
        report({ type: 'storage-corrupt', message: 'saved messages are not a list' });
        return [];
      }
      const result = migrateMessages(parsed, aliases);
      if (result.dropped) report({ type: 'messages-dropped', count: result.dropped });
      return result.messages;
    }

    function hasLegacy() {
      try {
        return storage.getItem(LEGACY_MESSAGES_KEY) !== null;
      } catch (_) {
        return false; // already reported by read()
      }
    }

    // Save to v2. Once that succeeds, anything left in v1 has been copied across (read()
    // always includes it), so v1 is removed: its text must not outlive its own expiry.
    function write() {
      try {
        storage.setItem(MESSAGES_KEY, JSON.stringify(messages));
      } catch (err) {
        report({ type: 'storage-write-failed', message: errMsg(err) });
        return false;
      }
      if (hasLegacy()) {
        try {
          storage.removeItem(LEGACY_MESSAGES_KEY);
        } catch (err) {
          report({ type: 'storage-write-failed', message: errMsg(err) });
        }
      }
      return true;
    }

    // Read, merge and write in one synchronous step, so whatever another tab saved
    // a moment ago is kept rather than overwritten.
    function saveMerged() {
      const stored = read() || [];
      messages = mergeMessages(stored, messages, now());
      return write();
    }

    return {
      /**
       * Pull in what other tabs saved. If storage is missing messages this tab still
       * holds (a save that lost a race), write them back so every tab converges.
       */
      sync() {
        const legacy = hasLegacy();
        const stored = read();
        if (stored === null) return;
        const t = now();
        const fromStorage = mergeMessages(stored, [], t);
        messages = mergeMessages(messages, fromStorage, t);
        if (legacy || JSON.stringify(messages) !== JSON.stringify(fromStorage)) write();
      },

      /** @returns {null | {message: object, replaced: number, saved: boolean}} null if the text is empty */
      send({ chatId, from, text, timerSec, rand }) {
        const { message, replaced } = createMessage({ id: newId(), chatId, from, text, timerSec, now: now(), rand });
        if (!message.text) return null;
        messages = messages.concat(message);
        const saved = saveMerged();
        return { message, replaced, saved };
      },

      /**
       * Record that a cat has these messages on screen. Only the first time counts,
       * so looking again never restarts a countdown. Returns true if anything changed.
       */
      markSeen(ids, catId) {
        const t = now();
        const wanted = new Set(ids);
        let changed = false;
        messages = messages.map((m) => {
          if (!wanted.has(m.id) || m.seenBy[catId] !== undefined || !visibleTo(m, catId, t)) return m;
          changed = true;
          return { ...m, seenBy: sortedSeen({ ...m.seenBy, [catId]: t }) };
        });
        if (changed) saveMerged();
        return changed;
      },

      /**
       * Remove messages nobody can see any more. Uses the wall clock, so after a laptop
       * sleeps every overdue message goes on the first call. Returns true if any were removed.
       */
      sweep() {
        const before = messages.length;
        messages = mergeMessages(messages, [], now());
        if (messages.length === before) return false;
        saveMerged();
        return true;
      },

      /** Messages in a chat that this cat can see right now. */
      live(chatId, catId) {
        const t = now();
        return messages.filter((m) => m.chatId === chatId && visibleTo(m, catId, t));
      },

      all() {
        return messages.slice();
      },
    };
  }

  // ---------- Preferences (current cat, timer, last open chat per cat) ----------
  function loadPrefs(storage, report = () => {}, aliases = ID_ALIASES) {
    let p = {};
    try {
      p = JSON.parse(storage.getItem(PREFS_KEY) || '{}') || {};
    } catch (err) {
      report({ type: 'prefs-read-failed', message: errMsg(err) });
    }
    const userId = aliases[p.userId] || p.userId;
    const activeChat = {};
    if (p.activeChat && typeof p.activeChat === 'object') {
      for (const [k, v] of Object.entries(p.activeChat)) {
        if (typeof v === 'string') activeChat[aliases[k] || k] = migrateChatId(v, aliases);
      }
    }
    return {
      userId: userById[userId] ? userId : USERS[0].id,
      timer: TIMERS.includes(p.timer) ? p.timer : DEFAULT_TIMER,
      activeChat,
    };
  }

  function savePrefs(storage, prefs, report = () => {}) {
    try {
      storage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (err) {
      report({ type: 'prefs-write-failed', message: errMsg(err) });
    }
  }

  return {
    USERS, GROUPS, TIMERS, DEFAULT_TIMER, DELETE_AFTER_MS, MAX_LENGTH,
    MESSAGES_KEY, LEGACY_MESSAGES_KEY, PREFS_KEY, FORMER_CAT,
    userFor, dmId, chatsFor, membersOf, timerFor, migrateMessages, mergeMessages, createMessage,
    createStore, loadPrefs, savePrefs,
  };
});
