// Umumiy yordamchi funksiyalar (barcha sahifalar uchun)
const BRAND = 'EasyLearn';

// ---------- Telegram Mini App ----------
// Telegram ichida ochilganda manzilda #tgWebAppData bo'ladi. Shundagina telegram-web-app.js yuklanadi,
// shuning uchun oddiy brauzerda (va internetsiz lokal tarmoqda) hech narsa o'zgarmaydi.
(function () {
  try {
    if (/tgWebAppData|tgWebAppPlatform/.test(location.hash)) sessionStorage.setItem('el_tg', '1');
    if (sessionStorage.getItem('el_tg') === '1' && !window.Telegram) {
      document.write('<script src="https://telegram.org/js/telegram-web-app.js"><\/script>');
    }
  } catch (_) { /* sessionStorage yo'q */ }
})();
function tgApp() {
  const w = window.Telegram && window.Telegram.WebApp;
  return w && w.initData ? w : null;
}
function tgInit(isHome) {
  const w = tgApp();
  if (!w) return;
  document.body.classList.add('tg');
  try {
    w.ready(); w.expand();
    if (w.setHeaderColor) w.setHeaderColor('#0a0d14');
    if (w.setBackgroundColor) w.setBackgroundColor('#0a0d14');
    if (w.disableVerticalSwipes) w.disableVerticalSwipes();
    if (w.BackButton) {
      if (isHome) w.BackButton.hide();
      else {
        w.BackButton.show();
        w.BackButton.onClick(() => confirmLeave(() => (history.length > 1 ? history.back() : (location.href = '/'))));
      }
    }
  } catch (_) {}
}
function haptic(kind) {
  const w = tgApp();
  try {
    if (!w || !w.HapticFeedback) { if (navigator.vibrate && kind === 'error') navigator.vibrate(60); return; }
    if (kind === 'success' || kind === 'error' || kind === 'warning') w.HapticFeedback.notificationOccurred(kind);
    else w.HapticFeedback.impactOccurred(kind || 'light');
  } catch (_) {}
}

// ---------- Chiqishni tasdiqlash ----------
// O'yin, bellashuv yoki test davom etayotganda sahifadan chiqib ketish yutqazishga olib keladi.
// Sahifa guardLeave(() => 'xabar' | null) bilan "faol" holatni bildiradi; shunda havolalar,
// Telegram "orqaga" tugmasi va ilovani yopish oldidan "Chiqasizmi?" so'raladi.
const leaveGuards = new Set();
let leaveApproved = false;
function guardLeave(fn) { leaveGuards.add(fn); return () => leaveGuards.delete(fn); }
function leaveMessage() {
  if (leaveApproved) return null;
  for (const fn of leaveGuards) { try { const m = fn(); if (m) return m; } catch (_) {} }
  return null;
}
function confirmLeave(onYes, msg) {
  const m = msg || leaveMessage();
  if (!m) { onYes(); return; }
  if (document.querySelector('.leave-confirm')) return;
  haptic('warning');
  const back = document.createElement('div');
  back.className = 'modal-back leave-confirm';
  back.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" style="max-width:380px;text-align:center">
    <div style="font-size:42px;line-height:1">⚠️</div>
    <h3 style="margin:8px 0 6px">Chiqasizmi?</h3>
    <p class="muted" style="margin:0 0 18px">${esc(m)}</p>
    <div class="row" style="justify-content:center;gap:10px">
      <button class="btn" type="button" data-no>Qolish</button>
      <button class="btn danger" type="button" data-yes>Ha, chiqish</button>
    </div></div>`;
  document.body.appendChild(back);
  const close = () => back.remove();
  back.querySelector('[data-no]').onclick = close;
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.querySelector('[data-yes]').onclick = () => { close(); leaveApproved = true; onYes(); };
  setTimeout(() => back.querySelector('[data-no]').focus(), 30);
}
// Sahifa ichida chiqish tasdiqlangandan keyin (masalan o'yinlar ro'yxatiga qaytganda) himoyani qayta yoqish
function resetLeave() { leaveApproved = false; }

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const a = e.target.closest && e.target.closest('a[href]');
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  if (url.pathname === location.pathname && url.search === location.search && url.hash) return; // shu sahifadagi langar
  if (!leaveMessage()) return;
  e.preventDefault();
  confirmLeave(() => { location.href = url.href; });
}, true);
window.addEventListener('beforeunload', (e) => {
  if (!leaveMessage()) return;
  e.preventDefault();
  e.returnValue = '';
});
// Telegram ichida ilovani yopishdan oldin ham so'rasin
setInterval(() => {
  const w = window.Telegram && window.Telegram.WebApp;
  if (!w || !w.enableClosingConfirmation) return;
  const on = !!leaveMessage();
  if (on !== !!w.isClosingConfirmationEnabled) { try { on ? w.enableClosingConfirmation() : w.disableClosingConfirmation(); } catch (_) {} }
}, 1000);

// ---------- DOM ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- API ----------
const USER_KEY = 'el_user_token';
async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const adminToken = sessionStorage.getItem('arena_admin');
  if (adminToken && path.startsWith('/api/admin')) headers.Authorization = 'Bearer ' + adminToken;
  const ut = localStorage.getItem(USER_KEY);
  if (ut && !path.startsWith('/api/admin')) headers['X-User-Token'] = ut;
  const res = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const e = new Error((data && data.error) || 'Xatolik yuz berdi');
    e.status = res.status;
    throw e;
  }
  return data;
}

function toast(msg, isErr = false) {
  $$('.toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (isErr ? ' err' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

const STATUS_LABEL = { upcoming: 'Kutilmoqda', active: 'Davom etmoqda', finished: 'Yakunlangan' };
const statusBadge = (s) => `<span class="badge ${s}">${STATUS_LABEL[s] || s}</span>`;

function fmtDate(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}
function fmtTime(iso) {
  const d = new Date(iso);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function fmtDuration(ms) {
  ms = Math.max(0, ms);
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
const fmtSec = (ms) => (ms / 1000).toFixed(1) + ' s';
function fmtAgo(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'hozirgina';
  if (s < 3600) return Math.floor(s / 60) + ' daqiqa oldin';
  if (s < 86400) return Math.floor(s / 3600) + ' soat oldin';
  return fmtDate(iso);
}
const signed = (n) => (n > 0 ? '+' + n : String(n));

// Server va brauzer soatlari orasidagi farq
let clockOffset = 0;
function syncClock(serverNow) { if (serverNow) clockOffset = serverNow - Date.now(); }
const serverTime = () => Date.now() + clockOffset;

// ---------- Sarlavha va menyu ----------
const NAV = [
  ['/', 'Bosh sahifa', 'home', '🏠'],
  ['/challenge', 'Bellashuv', 'challenge', '⚔'], // 1v1 bellashuv va testlar bitta bo'limda
  ['/arenas', 'Arena', 'arena', '🏟'], // arenalar va turnirlar bitta bo'limda
  ['/games', 'O‘yinlar', 'games', '🎮'],
  ['/users', 'Foydalanuvchilar', 'users', '👥', false, 'A’zolar'], // pastki menyuda qisqa nom
  ['/rating', 'Reyting', 'rating', '📈', true],
  ['/profile', 'Profil', 'profile', '👤'],
];
function topbar(active) {
  if (active === 'results' || active === 'duel' || active === 'tournament' || active === 'arenas') active = 'arena';
  if (active === 'tests') active = 'challenge';
  const tabActive = active;
  setTimeout(() => { tgInit(active === 'home'); renderUserChip(); }, 0);
  return `<header class="topbar">
    <a class="brand" href="/"><span class="logo">E</span><span class="word">Easy<b>Learn</b></span></a>
    <nav class="nav">${NAV.map(([h, t, k]) => `<a href="${h}" class="${k === active ? 'active' : ''}">${t}</a>`).join('')}</nav>
    <span class="spacer"></span>
    <a class="admin-link" href="/admin">Admin</a>
    <span id="userChip"></span>
  </header>
  <nav class="tabbar">${NAV.filter((n) => !n[4]).map(([h, t, k, i, , short]) => `<a href="${h}" class="${k === tabActive ? 'active' : ''}"><span class="i">${i}</span><span class="t">${short || t.split(' ')[0]}</span></a>`).join('')}</nav>`;
}

// Bo'lim ichidagi almashtirgich: Bellashuv (1v1 ↔ testlar) va Arena (arenalar ↔ turnirlar)
const SECTIONS = [
  [['/challenge', '⚔', 'Bellashuv 1v1', 'challenge'], ['/tests', '📝', 'Testlar', 'tests']],
  [['/arenas', '🏟', 'Arenalar', 'arenas'], ['/tournament', '🏆', 'Turnirlar', 'tournament']],
];
function sectionSwitch(active) {
  const items = SECTIONS.find((g) => g.some((x) => x[3] === active)) || SECTIONS[0];
  return `<nav class="subnav">${items.map(([h, i, t, k]) => `<a href="${h}" class="${k === active ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('')}</nav>`;
}

// ---------- Foydalanuvchi ----------
let currentUser = null;
let userPromise = null;
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const avatar = (u, cls = '') => `<span class="ava ${cls}">${u && u.photoUrl ? `<img src="${esc(u.photoUrl)}" alt="">` : esc(initials(u && u.name))}</span>`;

// Joriy foydalanuvchini aniqlaydi: Telegram ichida — avtomatik, brauzerda — saqlangan token orqali
function loadUser() {
  if (userPromise) return userPromise;
  userPromise = (async () => {
    const w = tgApp();
    if (w) {
      try {
        const r = await api('/api/auth/telegram', { body: { initData: w.initData } });
        localStorage.setItem(USER_KEY, r.token);
        return (currentUser = r.user);
      } catch (e) { console.warn('Telegram auth:', e.message); }
    }
    if (localStorage.getItem(USER_KEY)) {
      try { return (currentUser = await api('/api/auth/me')); }
      catch (e) { if (e.status === 401) localStorage.removeItem(USER_KEY); }
    }
    return null;
  })();
  return userPromise;
}
function setUser(u) { currentUser = u; userPromise = Promise.resolve(u); renderUserChip(); }

// Foydalanuvchi bo'lmasa ism so'raladi
async function requireUser(reason) {
  const u = await loadUser();
  if (u) return u;
  return askName(reason);
}

function askName(reason, initial = '') {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<form class="modal">
      <div class="eyebrow">${BRAND}</div>
      <h3 style="margin-top:6px">Ismingizni kiriting</h3>
      <p class="muted small" style="margin-top:0">${esc(reason || 'Reyting va natijalaringiz shu ism bilan saqlanadi.')}</p>
      <input id="nmIn" maxlength="40" minlength="2" required placeholder="Masalan: Aziz Karimov" value="${esc(initial)}" autocomplete="name">
      <div id="nmErr"></div>
      <div class="row" style="margin-top:16px;justify-content:flex-end">
        <button class="btn ghost" type="button" id="nmCancel">Bekor qilish</button>
        <button class="btn primary" type="submit">Davom etish</button>
      </div>
    </form>`;
    document.body.appendChild(back);
    const input = $('#nmIn', back);
    setTimeout(() => input.focus(), 50);
    $('#nmCancel', back).onclick = () => { back.remove(); resolve(null); };
    $('form', back).onsubmit = async (e) => {
      e.preventDefault();
      try {
        let u;
        if (currentUser) u = await api('/api/auth/name', { body: { name: input.value } });
        else {
          const r = await api('/api/auth/guest', { body: { name: input.value } });
          localStorage.setItem(USER_KEY, r.token);
          u = r.user;
        }
        setUser(u);
        back.remove();
        resolve(u);
      } catch (err) { $('#nmErr', back).innerHTML = `<div class="error">${esc(err.message)}</div>`; }
    };
  });
}

async function renderUserChip() {
  const el = $('#userChip');
  if (!el) return;
  const u = await loadUser();
  if (!u) { el.innerHTML = `<a class="btn sm" href="#" id="loginBtn">Kirish</a>`; $('#loginBtn').onclick = (e) => { e.preventDefault(); askName(); }; return; }
  el.innerHTML = `<a class="uchip" href="/profile" title="Profil">${avatar(u)}<span class="r">${u.rating}</span><span class="s" title="Kunlik streak">🔥${u.streak || 0}</span><span class="c"><i class="coin"></i> ${u.coins}</span></a>`;
}

// Qayta ulanuvchi SSE
function stream(url, handlers, onStatus) {
  let es;
  es = new EventSource(url);
  es.onopen = () => onStatus && onStatus(true);
  es.onerror = () => onStatus && onStatus(false);
  for (const [ev, fn] of Object.entries(handlers)) {
    es.addEventListener(ev, (e) => { try { fn(JSON.parse(e.data)); } catch (err) { console.error(err); } });
  }
  return { close() { es && es.close(); } };
}

const LETTERS = ['A', 'B', 'C', 'D'];
