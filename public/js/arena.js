// Ishtirokchi sahifasi: ro'yxatdan o'tish, navbat, bellashuv, natija
$('#top').innerHTML = topbar('arena');
const cid = new URLSearchParams(location.search).get('c');
const TOKEN_KEY = 'arena_token_' + cid;
const ME_KEY = 'arena_me_' + cid;
let token = localStorage.getItem(TOKEN_KEY);
let conn = null;
let state = null;
let ui = null;
let readySent = 0;
let resultTimer = null;
let resultShownFor = null;
let comp = null;

const stage = $('#stage');

if (!cid) location.href = '/';

async function init() {
  try {
    comp = await api('/api/competitions/' + cid);
    syncClock(comp.serverNow);
    renderHead();
  } catch (e) {
    $('#compHead').innerHTML = `<div class="error">${esc(e.message)}. <a href="/">Bosh sahifaga</a></div>`;
    return;
  }
  if (token) {
    try { await api('/api/me?token=' + encodeURIComponent(token)); return startPlay(); }
    catch (_) { localStorage.removeItem(TOKEN_KEY); token = null; }
  }
  showJoin();
}

function renderHead() {
  const c = (state && state.competition) || comp;
  $('#compHead').innerHTML = `
    <div><h2 style="margin:0">${esc(c.name)}</h2>
      <div class="muted small">📘 ${esc(c.subjectName)} · ${fmtDate(c.startAt)} ${fmtTime(c.startAt)}–${fmtTime(c.endAt)}</div></div>
    <div class="row">${statusBadge(c.status)}<a class="btn sm" href="/results?c=${cid}" target="_blank">📊 Natijalar</a></div>`;
}

function showJoin() {
  $('#joinView').classList.remove('hidden');
  $('#playView').classList.add('hidden');
  if (comp.status === 'finished') {
    $('#joinView').innerHTML = `<h2>Musobaqa yakunlangan</h2><p class="muted">Yangi ishtirokchilar qabul qilinmaydi.</p>
      <a class="btn primary" href="/results?c=${cid}">Natijalarni ko‘rish</a>`;
    return;
  }
  // Profildagi ism avtomatik qo'yiladi (Telegram yoki avval kiritilgan ism)
  loadUser().then((u) => { if (u && $('#name') && !$('#name').value) $('#name').value = u.name; });
}

$('#joinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#joinErr').innerHTML = '';
  const btn = e.submitter || $('#joinForm button');
  btn.disabled = true;
  try {
    const r = await api('/api/join', { body: { competitionId: cid, name: $('#name').value, school: $('#school').value } });
    token = r.token;
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(ME_KEY, r.participantId);
    startPlay();
  } catch (err) {
    $('#joinErr').innerHTML = `<div class="error">${esc(err.message)}</div>`;
  } finally { btn.disabled = false; }
});

function startPlay() {
  $('#joinView').classList.add('hidden');
  $('#playView').classList.remove('hidden');
  stage.innerHTML = '<div class="big-center"><div class="spinner"></div><div class="muted">Ulanmoqda…</div></div>';
  conn = stream('/api/stream?token=' + encodeURIComponent(token), {
    state: onState,
    kicked: (d) => {
      conn.close();
      localStorage.removeItem(TOKEN_KEY);
      stage.innerHTML = `<div class="big-center"><div class="icon">⚠</div><h2>${esc(d.message)}</h2>
        <a class="btn primary" href="/arena?c=${cid}">Qayta kirish</a></div>`;
    },
  }, (ok) => {
    const el = $('#connDot');
    if (el) el.className = 'dot ' + (ok ? 'on' : '');
  });
}

function onState(s) {
  state = s;
  if (s.competition) syncClock(s.competition.serverNow);
  if (s.me && s.me.id) localStorage.setItem(ME_KEY, s.me.id);
  renderHead();
  renderStrip();
  renderStage();
}

function renderStrip() {
  const me = state.me || {};
  const c = state.competition;
  const left = c.status === 'upcoming' ? Date.parse(c.startAt) - serverTime() : Date.parse(c.endAt) - serverTime();
  $('#strip').innerHTML = `
    <div class="chip"><small><span id="connDot" class="dot on"></span>Ishtirokchi</small><b style="font-size:16px">${esc(me.name || '')}</b></div>
    <div class="chip"><small>Ball</small><b style="color:var(--gold2)">${me.points ?? 0}</b></div>
    <div class="chip"><small>O‘rin</small><b>${me.rank ?? '—'}<span class="muted small"> / ${me.total ?? 0}</span></b></div>
    <div class="chip"><small>G / D / M</small><b><span class="w">${me.wins ?? 0}</span> / <span class="d">${me.draws ?? 0}</span> / <span class="l">${me.losses ?? 0}</span></b></div>
    <div class="chip"><small>Ketma-ket g‘alaba</small><b>${me.streak ?? 0} 🔥</b></div>
    ${c.status !== 'finished' ? `<div class="chip timer"><small>${c.status === 'upcoming' ? 'Boshlanishiga' : 'Tugashiga'}</small><b id="compLeft">${fmtDuration(left)}</b></div>` : ''}`;
}

setInterval(() => {
  if (!state || !state.competition) return;
  const c = state.competition;
  const el = $('#compLeft');
  if (el) el.textContent = fmtDuration((c.status === 'upcoming' ? Date.parse(c.startAt) : Date.parse(c.endAt)) - serverTime());
  const sc = $('#startCd');
  if (sc) sc.textContent = fmtDuration(Date.parse(c.startAt) - serverTime());
}, 500);

function dropUi() { if (ui) { ui.destroy(); ui = null; } }

function renderStage() {
  const s = state;
  if (s.phase !== 'result') { clearInterval(resultTimer); resultTimer = null; resultShownFor = null; }
  if (s.phase !== 'match') dropUi();

  switch (s.phase) {
    case 'waiting_start':
      stage.innerHTML = `<div class="big-center"><div class="icon">⏳</div><h2>Musobaqa hali boshlanmadi</h2>
        <p class="muted">Siz ro‘yxatdan o‘tdingiz. Musobaqa boshlanganda raqib avtomatik topiladi.<br>Sahifani yopmang.</p>
        <div class="countdown" id="startCd">${fmtDuration(Date.parse(s.competition.startAt) - serverTime())}</div></div>`;
      break;
    case 'idle':
      stage.innerHTML = `<div class="big-center"><div class="spinner"></div><h2>Tayyorlanmoqda…</h2></div>`;
      if (Date.now() - readySent > 2000) { readySent = Date.now(); sendReady(); }
      break;
    case 'queue':
      stage.innerHTML = `<div class="big-center"><div class="radar"><span>⚔</span></div><h2>Raqib qidirilmoqda…</h2>
        <p class="muted">Bo‘sh ishtirokchi topilishi bilan bellashuv boshlanadi.</p></div>`;
      break;
    case 'match':
      if (!ui) { stage.innerHTML = ''; ui = new MatchUI(stage, answer); }
      ui.update(s.match, s.me.name);
      break;
    case 'result':
      renderResult();
      break;
    case 'finished':
      stage.innerHTML = `<div class="big-center"><div class="icon">🏁</div><h2>Musobaqa yakunlandi!</h2>
        <p style="font-size:20px">Sizning o‘rningiz: <b style="color:var(--gold2)">${s.me.rank ?? '—'}</b> / ${s.me.total}
        · Ball: <b style="color:var(--gold2)">${s.me.points}</b></p>
        ${s.me.tied ? '<p class="badge gold">Ballaringiz boshqa ishtirokchi bilan teng — admin duel tashkil qilishi mumkin</p>' : ''}
        <div class="row" style="justify-content:center;margin-top:14px"><a class="btn primary" href="/results?c=${cid}">To‘liq natijalar</a><a class="btn" href="/duel">Duel</a></div></div>`;
      break;
  }
}

function renderResult() {
  const m = state.match;
  const r = m.result;
  const finished = state.competition.status !== 'active';
  if (resultShownFor === m.id) return;
  resultShownFor = m.id;
  let extra = '';
  if (!r.cancelled) {
    extra = `<div class="gain">+${r.pointsGained} ball</div>
      ${r.bonus ? '<div style="margin-top:10px" class="badge gold">🔥 Ketma-ket 3 g‘alaba bonusi: +1</div>' : ''}
      <p class="muted">Raqib: <b>${esc(m.opponent.name)}</b></p>`;
  }
  stage.innerHTML = outcomeHtml(r, extra) + `
    <div class="row" style="justify-content:center;margin-top:16px">
      ${finished ? `<button class="btn primary lg" id="nextBtn">Yakuniy natija</button>`
        : `<button class="btn primary lg" id="nextBtn">Keyingi raqib ⚔ <span id="nextCd">(5)</span></button>`}
    </div>`;
  $('#nextBtn').addEventListener('click', sendReady);
  if (!finished) {
    let n = 5;
    resultTimer = setInterval(() => {
      n--;
      const el = $('#nextCd');
      if (el) el.textContent = `(${n})`;
      if (n <= 0) { clearInterval(resultTimer); resultTimer = null; sendReady(); }
    }, 1000);
  }
}

async function sendReady() {
  clearInterval(resultTimer); resultTimer = null;
  try { await api('/api/ready', { body: { token } }); } catch (e) { toast(e.message, true); }
}

function answer(matchId, index, choice) {
  return api('/api/answer', { body: { token, matchId, index, choice } });
}

init();
