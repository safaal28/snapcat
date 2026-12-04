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
  const TIMERS = [10, 30, 60];
  const DEFAULT_TIMER = 30;
  const MAX_LENGTH = 500;
  const MESSAGES_KEY = 'snapcat.messages.v1';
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

  // ---------- Messages ----------
  function isValidMessage(m) {
    return Boolean(m) && typeof m === 'object' &&
      typeof m.id === 'string' && typeof m.chatId === 'string' &&
      typeof m.from === 'string' && typeof m.text === 'string' &&
      Number.isFinite(m.sentAt) && Number.isFinite(m.expiresAt);
  }

  function migrateChatId(chatId, aliases) {
    if (!chatId.startsWith('dm:')) return chatId;
    const [a, b] = chatId.slice(3).split('+');
    return dmId(aliases[a] || a, aliases[b] || b);
  }

  /** Apply id renames and drop entries that aren't messages at all. */
  function migrateMessages(list, aliases) {
    const messages = [];
    let dropped = 0;
    for (const m of list) {
      if (!isValidMessage(m)) { dropped += 1; continue; }
      messages.push({ ...m, from: aliases[m.from] || m.from, chatId: migrateChatId(m.chatId, aliases) });
    }
    return { messages, dropped };
  }

  /**
   * Union of two message lists by id, minus anything expired, oldest first.
   * Messages are never edited and are only ever removed by expiry, so a union
   * can't lose anything: that is what makes saving from several tabs safe.
   */
  function mergeMessages(a, b, now) {
    const byId = new Map();
    for (const m of a.concat(b)) if (m.expiresAt > now) byId.set(m.id, m);
    return [...byId.values()].sort((x, y) => (x.sentAt - y.sentAt) || (x.id < y.id ? -1 : 1));
  }

  function createMessage({ id, chatId, from, text, timerSec, now, rand }) {
    const seconds = TIMERS.includes(timerSec) ? timerSec : DEFAULT_TIMER;
    const { text: clean, replaced } = filter.catify(String(text).trim().slice(0, MAX_LENGTH), rand);
    return {
      message: { id, chatId, from, text: clean, sentAt: now, expiresAt: now + seconds * 1000, filtered: replaced },
      replaced,
    };
  }

  // ---------- Store ----------
  /**
   * Holds this tab's messages and keeps them in step with storage shared by other tabs.
   * @param {object} opts
   * @param {{getItem(k:string):string|null, setItem(k:string,v:string):void}} opts.storage
   * @param {() => number} [opts.now] clock in ms
   * @param {(event: object) => void} [opts.report] called for every failure; never throws into the app
   */
  function createStore({ storage, now = Date.now, report = () => {}, newId = defaultId, aliases = ID_ALIASES }) {
    let messages = [];

    function read() {
      let raw;
      try {
        raw = storage.getItem(MESSAGES_KEY);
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

    function write() {
      try {
        storage.setItem(MESSAGES_KEY, JSON.stringify(messages));
        return true;
      } catch (err) {
        report({ type: 'storage-write-failed', message: errMsg(err) });
        return false;
      }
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
        const stored = read();
        if (stored === null) return;
        const t = now();
        const live = mergeMessages(stored, [], t);
        messages = mergeMessages(messages, live, t);
        if (messages.length > live.length) write();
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
       * Remove expired messages. Uses the wall clock, so after a laptop sleeps every
       * overdue message goes on the first call. Returns true if anything was removed.
       */
      sweep() {
        const before = messages.length;
        messages = mergeMessages(messages, [], now());
        if (messages.length === before) return false;
        saveMerged();
        return true;
      },

      /** Messages in a chat that haven't expired as of right now. */
      live(chatId) {
        const t = now();
        return messages.filter((m) => m.chatId === chatId && m.expiresAt > t);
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
    USERS, GROUPS, TIMERS, DEFAULT_TIMER, MAX_LENGTH, MESSAGES_KEY, PREFS_KEY, FORMER_CAT,
    userFor, dmId, chatsFor, migrateMessages, mergeMessages, createMessage, createStore,
    loadPrefs, savePrefs,
  };
});
