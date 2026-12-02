// 1v1 bellashuv: fan tanlash, raqib qidirish (kutish zali), bellashuv, natija va reyting o'zgarishi
$('#top').innerHTML = topbar('challenge');
$('#sub').innerHTML = sectionSwitch('challenge');
const SUBJ_KEY = 'el_ch_subject';
const stage = $('#stage');
let subjects = [];
let cfg = { challenge: { questions: 6, seconds: 20 } };
let state = null;
let waiting = [];
let ui = null;
let conn = null;
let user = null;
let resultShownFor = null;
let subjectId = localStorage.getItem(SUBJ_KEY) || '';

(async function init() {
  [subjects, cfg] = await Promise.all([api('/api/subjects'), api('/api/config')]);
  subjects = subjects.filter((s) => s.questionCount >= cfg.challenge.questions);
  if (!subjects.some((s) => s.id === subjectId)) subjectId = subjects[0] ? subjects[0].id : '';
  loadLobby();
  setInterval(loadLobby, 20000);
  user = await requireUser('Bellashuv natijalari va reytingingiz shu ism bilan saqlanadi.');
  if (!user) {
    stage.innerHTML = `<div class="big-center"><div class="icon">⚔</div><h2>Bellashish uchun ismingizni kiriting</h2>
      <button class="btn primary lg" id="loginAgain">Ismni kiritish</button></div>`;
    $('#loginAgain').onclick = () => location.reload();
    return;
  }
  connect();
})();

function connect() {
  const t = localStorage.getItem(USER_KEY);
  conn = stream('/api/challenge/stream?ut=' + encodeURIComponent(t), {
    state: onState,
    lobby: (d) => { waiting = d.waiting; renderWaiting(); },
  }, (ok) => {
    $('#live').innerHTML = `<span class="dot ${ok ? 'on' : ''}"></span>${ok ? 'Onlayn' : 'Qayta ulanmoqda…'}`;
  });
}

async function loadLobby() {
  try {
    const d = await api('/api/challenge/lobby');
    waiting = d.waiting;
    renderWaiting();
    const me = currentUser && currentUser.id;
    const myRank = currentUser && currentUser.rank;
    const myBanner = $('#myRankBanner');
    if (myBanner) {
      myBanner.innerHTML = currentUser
        ? (myRank
          ? `Sizning bellashuvlar reytingidagi o‘rningiz: <b style="color:var(--gold2)">#${myRank}</b> (${currentUser.rating} ball)`
          : 'Hali reytingli bellashuv o‘ynamagansiz — birinchi o‘yindan keyin o‘rningiz chiqadi.')
        : '';
    }
    $('#top10').innerHTML = d.top.map((u) => `<div class="m user-row" onclick="location.href='/profile?id=${encodeURIComponent(u.id)}'"><span>${u.rank <= 3 ? ['🥇', '🥈', '🥉'][u.rank - 1] : '<span class="faint">' + u.rank + '.</span>'} <b>${esc(u.name)}</b>${u.id === me ? ' <span class="badge gold">Siz</span>' : ''}</span>
      <span><b style="color:var(--gold2)">${u.rating}</b> <span class="faint small">${u.cw}G</span></span></div>`).join('')
      || '<div class="muted small">Hali hech kim bellashmagan</div>';
  } catch (_) {}
}

function renderWaiting() {
  const me = currentUser && currentUser.id;
  $('#waitCount').textContent = waiting.length;
  $('#waiting').innerHTML = waiting.map((w) => `<div class="m">
      <span><b>${esc(w.name)}</b> <span class="faint small">${w.rating}</span><br><span class="muted small">📘 ${esc(w.subjectName)}</span></span>
      ${w.id === me ? '<span class="badge gold">Siz</span>' : `<button class="btn sm primary" data-join="${w.subjectId}">Bellashish</button>`}
    </div>`).join('') || '<div class="muted small">Hozir hech kim kutmayapti. Siz birinchi bo‘ling — boshqalar shu yerda sizni ko‘radi.</div>';
  $$('[data-join]').forEach((b) => b.onclick = () => { subjectId = b.dataset.join; localStorage.setItem(SUBJ_KEY, subjectId); join(); });
}

function renderStrip() {
  const u = state.user;
  $("#strip").classList.add("four");
  $("#strip").innerHTML = `
    <div class="chip"><small>Bellashuv reytingi</small><b style="color:var(--gold2)">${u.rating}</b></div>
    <div class="chip"><small>O‘rningiz</small><b>${u.rank ? '#' + u.rank : '—'}</b></div>
    <div class="chip"><small>G / D / M</small><b><span class="w">${u.cw}</span> / <span class="d">${u.cd}</span> / <span class="l">${u.cl}</span></b></div>
    <div class="chip"><small>Tangalar</small><b><i class="coin"></i> ${u.coins}</b></div>`;
  const myBanner = $('#myRankBanner');
  if (myBanner) {
    myBanner.innerHTML = u.rank
      ? `Sizning bellashuvlar reytingidagi o‘rningiz: <b style="color:var(--gold2)">#${u.rank}</b> (${u.rating} ball)`
      : 'Hali reytingli bellashuv o‘ynamagansiz — birinchi o‘yindan keyin o‘rningiz chiqadi.';
  }
}

function onState(s) {
  state = s;
  syncClock(s.serverNow);
  setUser(s.user);
  waiting = s.waiting || waiting;
  renderWaiting();
  renderStrip();
  if (s.phase !== 'match' && ui) { ui.destroy(); ui = null; }
  if (s.phase !== 'result') resultShownFor = null;
  $('#side').classList.toggle('hidden', s.phase === 'match');
  switch (s.phase) {
    case 'idle': renderIdle(); break;
    case 'queue': renderQueue(); break;
    case 'match':
      if (!ui) { stage.innerHTML = ''; ui = new MatchUI(stage, answer); }
      ui.update(s.match, s.user.name);
      break;
    case 'result': renderResult(); break;
  }
}

function subjectPicker() {
  if (!subjects.length) return '<div class="error">Bellashuv uchun savollar yetarli fan yo‘q. Admin panelda savol qo‘shing.</div>';
  return `<div class="seg" id="subjSeg">${subjects.map((s) =>
    `<button type="button" data-s="${s.id}" class="${s.id === subjectId ? 'on' : ''}">${esc(s.name)}<span class="n">${s.questionCount}</span></button>`).join('')}</div>`;
}

function renderIdle() {
  const c = cfg.challenge;
  stage.innerHTML = `<div class="big-center" style="padding-top:10px">
      <div class="icon">⚔</div>
      <h2>Raqib bilan bellashing</h2>
      <p class="muted" style="max-width:520px;margin:0 auto 18px">${c.questions} ta savol, har biriga ${c.seconds} soniya. Ko‘proq to‘g‘ri javob bergan g‘olib, teng bo‘lsa — tezroq javob bergan. G‘alaba reytingni oshiradi.</p>
      <div style="display:inline-block;text-align:left;max-width:100%">
        <label style="margin-top:0">Fan</label>
        ${subjectPicker()}
      </div>
      <div class="row" style="justify-content:center;margin-top:20px">
        <button class="btn primary lg" id="findBtn" ${subjects.length ? '' : 'disabled'}>🔍 Raqib topish</button>
        <button class="btn lg" id="botBtn" ${subjects.length ? '' : 'disabled'}>🤖 Bot bilan mashq</button>
      </div>
      <div class="faint small" style="margin-top:12px">Bot bilan o‘yin reytingga ta’sir qilmaydi</div>
    </div>`;
  $$('#subjSeg [data-s]').forEach((b) => b.onclick = () => {
    subjectId = b.dataset.s; localStorage.setItem(SUBJ_KEY, subjectId);
    $$('#subjSeg button').forEach((x) => x.classList.toggle('on', x === b));
  });
  $('#findBtn').onclick = join;
  $('#botBtn').onclick = playBot;
}

let queueTimer = null;
function renderQueue() {
  const q = state.queue;
  stage.innerHTML = `<div class="big-center">
      <div class="radar"><span>⚔</span></div>
      <h2>Raqib qidirilmoqda…</h2>
      <p class="muted">📘 ${esc(q.subjectName)} · <b class="tnum" id="qWait">00:00</b></p>
      <p class="faint small">Sahifani yopmang. Raqib topilishi bilan bellashuv boshlanadi.</p>
      <div class="row" style="justify-content:center;margin-top:12px">
        <button class="btn" id="cancelBtn">Bekor qilish</button>
        <button class="btn hidden" id="botBtn2">🤖 Bot bilan o‘ynash</button>
      </div>
    </div>`;
  $('#cancelBtn').onclick = async () => { try { await api('/api/challenge/leave', { method: 'POST' }); } catch (e) { toast(e.message, true); } };
  $('#botBtn2').onclick = () => { subjectId = q.subjectId; playBot(); };
  clearInterval(queueTimer);
  const tickQ = () => {
    const el = $('#qWait');
    if (!el || !state || state.phase !== 'queue') { clearInterval(queueTimer); return; }
    const ms = serverTime() - state.queue.since;
    el.textContent = fmtDuration(ms);
    if (ms > 12000) $('#botBtn2').classList.remove('hidden');
  };
  tickQ();
  queueTimer = setInterval(tickQ, 500);
}

function renderResult() {
  const m = state.match;
  if (resultShownFor === m.id) return;
  resultShownFor = m.id;
  const r = m.result;
  let extra = '';
  if (!r.cancelled) {
    extra = `<div>
        ${r.rated ? `<span class="gain ${r.ratingDelta > 0 ? 'up' : r.ratingDelta < 0 ? 'down' : ''}">Reyting ${signed(r.ratingDelta || 0)} → ${r.ratingAfter}</span>` : '<span class="gain">Mashq o‘yini · reyting o‘zgarmadi</span>'}
        ${r.coins ? `<span class="gain">+${r.coins} <i class="coin"></i></span>` : ''}
      </div>
      <p class="muted">Raqib: <b>${m.opponent.isBot ? '🤖 ' : ''}${esc(m.opponent.name)}</b> · vaqt ${fmtSec(r.myTimeMs)} / ${fmtSec(r.oppTimeMs)}</p>`;
  }
  stage.innerHTML = outcomeHtml(r, extra) + `
    <div class="row" style="justify-content:center;margin-top:14px">
      <button class="btn primary lg" id="againBtn">⚔ Yana bellashish</button>
      <button class="btn lg" id="menuBtn">Fanni o‘zgartirish</button>
    </div>`;
  haptic(r.outcome === 'win' ? 'success' : r.outcome === 'loss' ? 'error' : 'warning');
  $('#againBtn').onclick = () => { if (m.opponent.isBot) playBot(); else join(); };
  $('#menuBtn').onclick = async () => { try { await api('/api/challenge/done', { method: 'POST' }); } catch (e) { toast(e.message, true); } };
  loadLobby();
}

async function join() {
  if (!subjectId) return toast('Fanni tanlang', true);
  try { await api('/api/challenge/join', { body: { subjectId } }); haptic('medium'); }
  catch (e) { toast(e.message, true); }
}
async function playBot() {
  if (!subjectId) return toast('Fanni tanlang', true);
  try { await api('/api/challenge/bot', { body: { subjectId } }); }
  catch (e) { toast(e.message, true); }
}
function answer(matchId, index, choice) {
  return api('/api/challenge/answer', { body: { matchId, index, choice } });
}
