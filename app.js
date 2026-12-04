/*
 * SnapCat UI: draws the screen and wires up clicks.
 * All chat, message and storage logic lives in core.js.
 */
(function () {
  'use strict';

  const core = window.SnapCatCore;
  const { USERS, TIMERS, MESSAGES_KEY, userFor, chatsFor } = core;
  const VANISHING_MS = 5000; // fade bubbles in their last 5 seconds
  const $ = (id) => document.getElementById(id);

  // ---------- Failure reporting ----------
  // Every failure goes through here: the console, an on-screen banner for anything
  // the user should know about, and (if configured) a beacon to your own endpoint.
  const REPORT_URL = (document.querySelector('meta[name="snapcat-report-url"]') || {}).content || '';
  const BANNER_TEXT = {
    'storage-write-failed': 'This browser won’t save snaps, so they stay in this tab only and are lost if you reload.',
    'storage-read-failed': 'Couldn’t read saved snaps in this browser. New snaps still work in this tab.',
    'storage-corrupt': 'Saved snaps were unreadable and have been cleared.',
    'messages-dropped': 'Some saved snaps were unreadable and have been skipped.',
    'crash': 'Something went wrong in SnapCat. Reloading the page usually fixes it.',
  };
  const reportedTypes = new Set();

  function report(event) {
    console.error('[SnapCat]', event.type, event);
    if (REPORT_URL && navigator.sendBeacon) {
      // Only the kind of failure and the browser, never message text or names.
      const body = JSON.stringify({ ...event, at: new Date().toISOString(), ua: navigator.userAgent });
      try { navigator.sendBeacon(REPORT_URL, new Blob([body], { type: 'application/json' })); } catch (_) { /* reporting must never break the app */ }
    }
    if (BANNER_TEXT[event.type] && !reportedTypes.has(event.type)) {
      reportedTypes.add(event.type);
      $('banner-text').textContent = BANNER_TEXT[event.type];
      $('banner').hidden = false;
    }
  }

  window.addEventListener('error', (e) => report({ type: 'crash', message: String(e.message) }));
  window.addEventListener('unhandledrejection', (e) => report({ type: 'crash', message: String(e.reason) }));
  $('banner-close').addEventListener('click', () => { $('banner').hidden = true; });

  // ---------- State ----------
  const storage = (() => { try { return window.localStorage; } catch (_) { return null; } })() || {
    getItem() { throw new Error('localStorage is not available'); },
    setItem() { throw new Error('localStorage is not available'); },
  };
  const store = core.createStore({ storage, report });
  const prefs = core.loadPrefs(storage, report);
  const savePrefs = () => core.savePrefs(storage, prefs, report);

  function currentChat() {
    const chats = chatsFor(prefs.userId);
    return chats.find((c) => c.id === prefs.activeChat[prefs.userId]) || chats[0];
  }

  // ---------- DOM helper ----------
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role') node.setAttribute(k, v);
      else node[k] = v;
    }
    for (const c of children) if (c) node.append(c);
    return node;
  }

  // ---------- Rendering ----------
  function renderUsers() {
    $('user-switcher').replaceChildren(...USERS.map((u) => el('button', {
      type: 'button', class: 'user-btn', role: 'radio',
      'aria-checked': String(u.id === prefs.userId),
      title: `Be ${u.name}`,
      onclick: () => { prefs.userId = u.id; savePrefs(); renderAll(); $('message-input').focus(); },
    }, [el('span', { class: 'avatar', text: u.emoji }), el('span', { text: u.name })])));
  }

  function renderChats() {
    const active = currentChat();
    $('chat-list').replaceChildren(...chatsFor(prefs.userId).map((c) => {
      const live = store.live(c.id).length;
      return el('li', {}, [el('button', {
        type: 'button',
        class: 'chat-item' + (c.id === active.id ? ' active' : ''),
        onclick: () => { prefs.activeChat[prefs.userId] = c.id; savePrefs(); renderAll(); },
      }, [
        el('span', { class: 'avatar', text: c.emoji }),
        el('span', { class: 'name', text: c.name }, [el('span', { class: 'kind', text: c.kind })]),
        live ? el('span', { class: 'badge', text: String(live), title: `${live} live snaps` }) : null,
      ])]);
    }));
  }

  function renderHeader() {
    const c = currentChat();
    $('chat-emoji').textContent = c.emoji;
    $('chat-title').textContent = c.name;
    $('chat-subtitle').textContent = c.isGroup
      ? c.members.map((id) => userFor(id).name).join(', ')
      : `Whisker-to-whisker with ${c.name}`;
  }

  function renderMessages() {
    const c = currentChat();
    const list = $('messages');
    const live = store.live(c.id);
    const wasAtBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;

    if (!live.length) {
      list.replaceChildren(el('li', { class: 'empty' }, [
        el('span', { class: 'big', text: '🐾' }),
        el('span', { text: 'No snaps here. They vanish faster than a cat when the vacuum comes out.' }),
      ]));
      list.dataset.chat = c.id;
      return;
    }

    list.replaceChildren(...live.map((m) => {
      const sender = userFor(m.from);
      const mine = m.from === prefs.userId;
      return el('li', { class: 'msg' + (mine ? ' mine' : ''), 'data-id': m.id }, [
        el('span', { class: 'avatar', text: sender.emoji, title: sender.name }),
        el('div', { class: 'bubble-wrap' }, [
          c.isGroup && !mine ? el('span', { class: 'sender', text: sender.name }) : null,
          el('div', { class: 'bubble', text: m.text }),
          el('div', { class: 'meta' }, [
            el('span', { class: 'timer-bar' }, [el('span')]),
            el('span', { class: 'countdown' }),
            m.filtered ? el('span', { class: 'filtered-tag', text: '🙀 de-AI’d', title: `${m.filtered} word(s) catified` }) : null,
          ]),
        ]),
      ]);
    }));
    updateCountdowns();
    if (wasAtBottom || list.dataset.chat !== c.id) list.scrollTop = list.scrollHeight;
    list.dataset.chat = c.id;
  }

  function updateCountdowns() {
    const now = Date.now();
    const byId = new Map(store.all().map((m) => [m.id, m]));
    for (const li of document.querySelectorAll('.msg[data-id]')) {
      const m = byId.get(li.dataset.id);
      if (!m) continue;
      const left = Math.max(0, m.expiresAt - now);
      li.querySelector('.countdown').textContent = `${Math.ceil(left / 1000)}s`;
      li.querySelector('.timer-bar > span').style.width = `${(left / (m.expiresAt - m.sentAt)) * 100}%`;
      li.classList.toggle('vanishing', left <= VANISHING_MS);
    }
  }

  function renderTimers() {
    $('timer-options').replaceChildren(...TIMERS.map((t) => el('button', {
      type: 'button', class: 'timer-chip', role: 'radio',
      'aria-checked': String(t === prefs.timer),
      text: `${t}s`,
      onclick: () => { prefs.timer = t; savePrefs(); renderTimers(); },
    })));
  }

  function renderAll() {
    renderUsers();
    renderChats();
    renderHeader();
    renderMessages();
    renderTimers();
    $('message-input').placeholder = `Mrrressage as ${userFor(prefs.userId).name}…`;
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------- Sending ----------
  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('message-input');
    const result = store.send({
      chatId: currentChat().id, from: prefs.userId, text: input.value, timerSec: prefs.timer,
    });
    if (!result) return;
    input.value = '';
    if (result.replaced) {
      const n = result.replaced;
      toast(`Hisss! SnapCat is an AI-free zone — ${n} word${n > 1 ? 's' : ''} catified.`);
    }
    renderAll();
  });

  // ---------- Clock ----------
  function tick() {
    if (store.sweep()) renderAll();
    else updateCountdowns();
  }
  setInterval(tick, 250);
  // Timers are paused while a laptop sleeps or a tab is hidden; catch up the moment it's back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  // Another tab saved: merge its messages in (this never drops a live one).
  window.addEventListener('storage', (e) => {
    if (e.key === MESSAGES_KEY || e.key === null) {
      store.sync();
      renderAll();
    }
  });

  store.sync();
  renderAll();
})();
