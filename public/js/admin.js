// Admin panel
$('#top').innerHTML = topbar('admin');
let subjects = [];
let comps = [];
let questions = [];
let editingComp = null;
let editingQ = null;
let monTimer = null;
let monData = null;

// ---------- Kirish ----------
// Telegram botdan kelgan bir martalik havola: /admin#t=<token>
if (location.hash.startsWith('#t=')) {
  sessionStorage.setItem('arena_admin', location.hash.slice(3));
  history.replaceState(null, '', location.pathname);
}
async function boot() {
  if (sessionStorage.getItem('arena_admin')) {
    try { await api('/api/admin/check'); return showAdmin(); } catch (_) { sessionStorage.removeItem('arena_admin'); }
  }
  $('#loginView').classList.remove('hidden');
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').innerHTML = '';
  try {
    const r = await api('/api/admin/login', { body: { password: $('#pw').value } });
    sessionStorage.setItem('arena_admin', r.token);
    showAdmin();
  } catch (err) { $('#loginErr').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
});
$('#logout').addEventListener('click', () => { sessionStorage.removeItem('arena_admin'); location.reload(); });

async function showAdmin() {
  $('#loginView').classList.add('hidden');
  $('#adminView').classList.remove('hidden');
  await loadSubjects();
  await loadComps();
  const tab = location.hash.slice(1);
  if (tab) switchTab(tab);
}

async function call(fn) {
  try { return await fn(); }
  catch (e) {
    if (e.status === 401) { sessionStorage.removeItem('arena_admin'); location.reload(); }
    toast(e.message, true);
    throw e;
  }
}

// ---------- Tablar ----------
$$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
function switchTab(name) {
  if (!$(`[data-panel="${name}"]`)) return;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== name));
  history.replaceState(null, '', '#' + name);
  clearInterval(monTimer);
  if (name === 'monitor') startMonitor();
  if (name === 'questions') loadQuestions();
  if (name === 'subjects') renderSubjects();
  if (name === 'tours') loadTours();
}

// ---------- Fanlar ----------
async function loadSubjects() {
  subjects = await call(() => api('/api/admin/subjects'));
  const opts = subjects.map((s) => `<option value="${s.id}">${esc(s.name)} (${s.questionCount} savol)</option>`).join('');
  const cs = $('#compForm [name=subjectId]');
  const keep = cs.value;
  cs.innerHTML = opts;
  if (keep) cs.value = keep;
  const ts = $('#tourForm [name=subjectId]');
  const keepT = ts.value;
  ts.innerHTML = opts;
  if (keepT) ts.value = keepT;
  const qs = $('#qSubject');
  const keepQ = qs.value;
  qs.innerHTML = opts;
  if (keepQ && subjects.some((s) => s.id === keepQ)) qs.value = keepQ;
  renderSubjects();
}
function renderSubjects() {
  $('#subjList').innerHTML = subjects.map((s) => `
    <div class="item row between">
      <div><b>${esc(s.name)}</b> <span class="badge gold">${s.questionCount} savol</span></div>
      <div class="row">
        <button class="btn sm" data-sq="${s.id}">Savollar</button>
        <button class="btn sm" data-sr="${s.id}">Nomini o‘zgartirish</button>
        <button class="btn sm danger" data-sd="${s.id}">O‘chirish</button>
      </div>
    </div>`).join('') || '<div class="muted">Fanlar yo‘q</div>';
  $$('[data-sq]').forEach((b) => b.onclick = () => { $('#qSubject').value = b.dataset.sq; switchTab('questions'); });
  $$('[data-sr]').forEach((b) => b.onclick = async () => {
    const s = subjects.find((x) => x.id === b.dataset.sr);
    const name = prompt('Yangi nom:', s.name);
    if (!name) return;
    await call(() => api('/api/admin/subjects/' + s.id, { method: 'PUT', body: { name } }));
    loadSubjects();
  });
  $$('[data-sd]').forEach((b) => b.onclick = async () => {
    const s = subjects.find((x) => x.id === b.dataset.sd);
    if (!confirm(`“${s.name}” fani va uning ${s.questionCount} ta savoli o‘chirilsinmi?`)) return;
    await call(() => api('/api/admin/subjects/' + s.id, { method: 'DELETE' }));
    toast('Fan o‘chirildi');
    loadSubjects();
  });
}
$('#subjForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = e.target.name.value;
  await call(() => api('/api/admin/subjects', { body: { name } }));
  e.target.reset();
  toast('Fan qo‘shildi');
  loadSubjects();
});

// ---------- Musobaqalar ----------
const pad = (n) => String(n).padStart(2, '0');
const toDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function resetCompForm() {
  editingComp = null;
  const f = $('#compForm');
  f.reset();
  const n = new Date(Date.now() + 10 * 60000);
  f.date.value = toDate(n);
  f.start.value = toTime(n);
  f.end.value = toTime(new Date(n.getTime() + 60 * 60000));
  f.secondsPerQuestion.value = 20;
  $('#compFormTitle').textContent = 'Yangi musobaqa';
  $('#compCancel').classList.add('hidden');
  $('#compErr').innerHTML = '';
}
resetCompForm();
$('#compCancel').addEventListener('click', resetCompForm);

$('#compForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#compErr').innerHTML = '';
  const start = new Date(`${f.date.value}T${f.start.value}`);
  let end = new Date(`${f.date.value}T${f.end.value}`);
  if (end <= start) end = new Date(end.getTime() + 24 * 3600000); // yarim tundan o'tsa
  const body = {
    name: f.name.value, subjectId: f.subjectId.value,
    startAt: start.toISOString(), endAt: end.toISOString(),
    questionsPerMatch: Number(f.questionsPerMatch.value), secondsPerQuestion: Number(f.secondsPerQuestion.value),
  };
  try {
    if (editingComp) await api('/api/admin/competitions/' + editingComp, { method: 'PUT', body });
    else await api('/api/admin/competitions', { body });
    toast(editingComp ? 'Musobaqa yangilandi' : 'Musobaqa yaratildi');
    resetCompForm();
    loadComps();
  } catch (err) { $('#compErr').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
});

async function loadComps() {
  comps = await call(() => api('/api/admin/competitions'));
  syncClock(comps[0] && comps[0].serverNow);
  $('#compList').innerHTML = comps.map((c) => {
    const link = `${location.origin}/arena?c=${c.id}`;
    return `<div class="item">
      <div class="row between">
        <div><b style="font-size:17px">${esc(c.name)}</b> ${statusBadge(c.status)}
          <div class="muted small">📘 ${esc(c.subjectName)} · 📅 ${fmtDate(c.startAt)} · ⏰ ${fmtTime(c.startAt)}–${fmtTime(c.endAt)} · ${c.questionsPerMatch} savol · ${c.secondsPerQuestion} s · 👥 ${c.participantsCount}</div>
          <div class="small" style="margin-top:4px">Ishtirokchilar havolasi: <a href="${link}" target="_blank">${esc(link)}</a>
            <button class="btn sm ghost" data-copy="${esc(link)}">📋 Nusxa</button></div>
        </div>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn sm primary" data-mon="${c.id}">📊 Kuzatish</button>
        ${c.status !== 'active' ? `<button class="btn sm" data-start="${c.id}">▶ Hozir boshlash</button>` : ''}
        ${c.status !== 'finished' ? `<button class="btn sm" data-stop="${c.id}">■ Yakunlash</button>` : ''}
        <button class="btn sm" data-edit="${c.id}">✏ Tahrirlash</button>
        <button class="btn sm danger" data-reset="${c.id}">↺ Natijalarni tozalash</button>
        <button class="btn sm danger" data-del="${c.id}">🗑 O‘chirish</button>
      </div></div>`;
  }).join('') || '<div class="muted">Hali musobaqa yaratilmagan</div>';

  $$('[data-copy]').forEach((b) => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy); toast('Havola nusxalandi'); });
  $$('[data-mon]').forEach((b) => b.onclick = () => { $('#monComp').value = b.dataset.mon; switchTab('monitor'); });
  $$('[data-start]').forEach((b) => b.onclick = async () => {
    if (!confirm('Musobaqa hozir boshlansinmi?')) return;
    await call(() => api(`/api/admin/competitions/${b.dataset.start}/start`, { method: 'POST' }));
    loadComps();
  });
  $$('[data-stop]').forEach((b) => b.onclick = async () => {
    if (!confirm('Musobaqa hozir yakunlansinmi? Yangi bellashuvlar boshlanmaydi.')) return;
    await call(() => api(`/api/admin/competitions/${b.dataset.stop}/stop`, { method: 'POST' }));
    loadComps();
  });
  $$('[data-edit]').forEach((b) => b.onclick = () => {
    const c = comps.find((x) => x.id === b.dataset.edit);
    const f = $('#compForm');
    editingComp = c.id;
    const s = new Date(c.startAt), en = new Date(c.endAt);
    f.name.value = c.name; f.subjectId.value = c.subjectId;
    f.date.value = toDate(s); f.start.value = toTime(s); f.end.value = toTime(en);
    f.questionsPerMatch.value = c.questionsPerMatch; f.secondsPerQuestion.value = c.secondsPerQuestion;
    $('#compFormTitle').textContent = 'Musobaqani tahrirlash';
    $('#compCancel').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $$('[data-reset]').forEach((b) => b.onclick = async () => {
    if (!confirm('Barcha ishtirokchilar, bellashuvlar va duellar o‘chiriladi. Davom etilsinmi?')) return;
    await call(() => api(`/api/admin/competitions/${b.dataset.reset}/reset`, { method: 'POST' }));
    toast('Natijalar tozalandi');
    loadComps();
  });
  $$('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Musobaqa butunlay o‘chirilsinmi?')) return;
    await call(() => api(`/api/admin/competitions/${b.dataset.del}`, { method: 'DELETE' }));
    toast('Musobaqa o‘chirildi');
    loadComps();
  });

  const mc = $('#monComp');
  const keep = mc.value;
  mc.innerHTML = comps.map((c) => `<option value="${c.id}">${esc(c.name)} — ${STATUS_LABEL[c.status]}</option>`).join('');
  if (keep && comps.some((c) => c.id === keep)) mc.value = keep;
  else { const act = comps.find((c) => c.status === 'active'); if (act) mc.value = act.id; }
}

// ---------- Turnirlar ----------
const T_LABEL = { registration: ['upcoming', 'Ro‘yxatdan o‘tish'], running: ['active', 'Davom etmoqda'], finished: ['finished', 'Yakunlangan'] };
async function loadTours() {
  const list = await call(() => api('/api/tournaments'));
  $('#tourList').innerHTML = list.map((t) => {
    const link = `${location.origin}/tournament?t=${t.id}`;
    return `<div class="item">
      <div class="row between"><div><b style="font-size:17px">${esc(t.name)}</b> <span class="badge ${T_LABEL[t.state][0]}">${T_LABEL[t.state][1]}</span>
        <div class="muted small">📘 ${esc(t.subjectName)} · 👥 ${t.playersCount}/${t.maxPlayers} · ${t.questionsPerMatch} savol · ${t.secondsPerQuestion} s${t.champion ? ` · 🏆 ${esc(t.champion.name)}` : ''}</div>
        <div class="small" style="margin-top:4px">Havola: <a href="${link}" target="_blank">${esc(link)}</a> <button class="btn sm ghost" data-tcopy="${esc(link)}">📋 Nusxa</button></div></div></div>
      <div class="row" style="margin-top:10px">
        <a class="btn sm primary" href="/tournament?t=${t.id}" target="_blank">🏆 Ochish va boshqarish</a>
        ${t.state === 'registration' ? `<button class="btn sm" data-tstart="${t.id}" ${t.playersCount < 2 ? 'disabled' : ''}>▶ Boshlash</button>` : ''}
        <button class="btn sm danger" data-tdel="${t.id}">🗑 O‘chirish</button>
      </div></div>`;
  }).join('') || '<div class="muted">Hali turnir yaratilmagan</div>';
  $$('[data-tcopy]').forEach((b) => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.tcopy); toast('Havola nusxalandi'); });
  $$('[data-tstart]').forEach((b) => b.onclick = async () => {
    if (!confirm('Turnir boshlansinmi? Ro‘yxatdan o‘tish yopiladi.')) return;
    await call(() => api(`/api/admin/tournaments/${b.dataset.tstart}/start`, { method: 'POST' }));
    loadTours();
  });
  $$('[data-tdel]').forEach((b) => b.onclick = async () => {
    if (!confirm('Turnir butunlay o‘chirilsinmi?')) return;
    await call(() => api(`/api/admin/tournaments/${b.dataset.tdel}`, { method: 'DELETE' }));
    loadTours();
  });
}
$('#tourForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#tourErr').innerHTML = '';
  try {
    await api('/api/admin/tournaments', { body: {
      name: f.name.value, subjectId: f.subjectId.value, maxPlayers: Number(f.maxPlayers.value),
      questionsPerMatch: Number(f.questionsPerMatch.value), secondsPerQuestion: Number(f.secondsPerQuestion.value),
    } });
    toast('Turnir yaratildi');
    f.name.value = '';
    loadTours();
  } catch (err) { $('#tourErr').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
});

// ---------- Kuzatuv ----------
$('#monComp').addEventListener('change', () => { monData = null; refreshMonitor(); });
function startMonitor() {
  refreshMonitor();
  monTimer = setInterval(refreshMonitor, 2000);
}
setInterval(() => {
  if (!monData) return;
  const c = monData.competition;
  const el = $('#monLeft');
  if (c.status === 'active') el.textContent = '⏳ ' + fmtDuration(Date.parse(c.endAt) - serverTime());
  else if (c.status === 'upcoming') el.textContent = 'Boshlanishiga ' + fmtDuration(Date.parse(c.startAt) - serverTime());
  else el.textContent = '🏁 Yakunlangan';
}, 500);

async function refreshMonitor() {
  const cid = $('#monComp').value;
  if (!cid) { $('#monBody').innerHTML = '<div class="card muted">Avval musobaqa yarating</div>'; return; }
  // Admin forma bilan ishlayotgan bo'lsa qayta chizmaymiz
  const ae = document.activeElement;
  if (ae && ae.closest && ae.closest('#monBody') && ae.tagName === 'SELECT') return;
  let d;
  try { d = await api(`/api/admin/competitions/${cid}/overview`); } catch (e) { if (e.status === 401) location.reload(); return; }
  monData = d;
  syncClock(d.competition.serverNow);
  $('#monStatus').innerHTML = statusBadge(d.competition.status);
  $('#monResults').href = '/results?c=' + cid;
  const rows = d.rows;
  const online = rows.filter((r) => r.online).length;
  const keepA = $('#duelA') && $('#duelA').value, keepB = $('#duelB') && $('#duelB').value;
  const pOpts = rows.map((r) => `<option value="${r.id}">${esc(r.name)} — ${r.points} ball</option>`).join('');

  $('#monBody').innerHTML = `
    <div class="stat-row" style="margin-top:18px">
      <div class="chip"><small>Ishtirokchilar</small><b>${rows.length}</b></div>
      <div class="chip"><small>Onlayn</small><b class="w">${online}</b></div>
      <div class="chip"><small>Faol bellashuvlar</small><b>${d.activeMatches.length}</b></div>
      <div class="chip"><small>Navbatda</small><b>${d.stats.queue}</b></div>
      <div class="chip"><small>Yakunlangan</small><b>${d.stats.finished}</b></div>
      <div class="chip"><small>Bekor qilingan</small><b class="l">${d.stats.cancelled}</b></div>
    </div>

    <div class="grid two" style="align-items:start">
      <div class="card" style="margin:0">
        <h3>⚔ Duel — teng ballilar</h3>
        ${d.ties.length ? d.ties.map((g) => `
          <div class="item" style="margin-bottom:8px">
            <div class="row between"><b>${g.points} ball</b><span class="badge gold">${g.players.length} kishi teng</span></div>
            <div class="muted small" style="margin:4px 0 8px">${g.players.map((p) => esc(p.name)).join(', ')}</div>
            ${g.players.length === 2
              ? `<button class="btn sm primary" data-duel="${g.players[0].id},${g.players[1].id}">Duel yaratish</button>`
              : '<span class="muted small">Ikki kishini quyidagi formada tanlang</span>'}
          </div>`).join('') : '<p class="muted">Hozircha ballari teng ishtirokchilar yo‘q.</p>'}
        <h4 style="margin:16px 0 6px">Qo‘lda duel yaratish</h4>
        <div class="row">
          <select id="duelA" style="max-width:200px">${pOpts}</select>
          <select id="duelB" style="max-width:200px">${pOpts}</select>
          <button class="btn sm primary" id="duelCreate">Yaratish</button>
        </div>
      </div>

      <div class="card" style="margin:0">
        <h3>Duellar</h3>
        ${d.duels.length ? `<div class="list">${d.duels.map((du) => {
          const [a, b] = du.players;
          const w = du.players.find((p) => p.id === du.winnerId);
          const prog = du.match ? du.match.progress : null;
          return `<div class="item">
            <div class="row between"><b>${esc(a.name)} <span class="vs" style="font-size:14px">VS</span> ${esc(b.name)}</b>
              ${du.state === 'finished' ? `<span class="badge gold">🏆 ${esc(w ? w.name : '')}</span>` : du.state === 'active' ? '<span class="badge active">Davom etmoqda</span>' : du.state === 'draw' ? '<span class="badge">Durang</span>' : '<span class="badge upcoming">Kutilmoqda</span>'}</div>
            <div class="small" style="margin:6px 0">
              ${esc(a.name)}: <span class="code">${du.codes[a.id]}</span> ${a.online ? '🟢' : '⚪'}${a.ready ? ' ✅' : ''}
              &nbsp; ${esc(b.name)}: <span class="code">${du.codes[b.id]}</span> ${b.online ? '🟢' : '⚪'}${b.ready ? ' ✅' : ''}
            </div>
            ${prog ? `<div class="muted small">Hisob: ${prog[a.id].correct} : ${prog[b.id].correct} · vaqt ${fmtSec(prog[a.id].timeMs)} / ${fmtSec(prog[b.id].timeMs)}</div>` : ''}
            ${du.note ? `<div class="muted small">${esc(du.note)}</div>` : ''}
            <div class="row" style="margin-top:8px">
              <a class="btn sm" href="/duel?d=${du.id}" target="_blank">Ochish</a>
              <button class="btn sm ghost" data-copy="${location.origin}/duel?d=${du.id}">📋 Havola</button>
              <button class="btn sm" data-dreset="${du.id}">↺ Qayta o‘tkazish</button>
              <button class="btn sm danger" data-ddel="${du.id}">O‘chirish</button>
            </div></div>`;
        }).join('')}</div>` : '<p class="muted">Duellar yo‘q.</p>'}
        <p class="muted small">Ishtirokchilar duel sahifasini ochib, o‘z kodini kiritadi. Ikkalasi “Tayyorman” bosgach duel boshlanadi.</p>
      </div>
    </div>

    ${d.activeMatches.length ? `<div class="card"><h3>Faol bellashuvlar</h3><div class="mini">
      ${d.activeMatches.map((m) => `<div class="m"><span>${m.type === 'duel' ? '⚔ Duel: ' : ''}<b>${esc(m.players[0].name)}</b> ${m.players[0].correct} : ${m.players[1].correct} <b>${esc(m.players[1].name)}</b></span>
        <span class="muted">${m.players[0].answered}/${m.total} · ${m.players[1].answered}/${m.total}</span></div>`).join('')}
    </div></div>` : ''}

    <div class="card">
      <h3>Natijalar jadvali</h3>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">#</th><th>Ishtirokchi</th><th class="num">Holat</th><th class="num">O‘yin</th><th class="num">G</th><th class="num">D</th><th class="num">M</th><th class="num">Bonus</th><th class="num">To‘g‘ri</th><th class="num">Ball</th><th></th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td class="num rank r${r.rank}">${r.rank}</td>
          <td><span class="dot ${r.online ? 'on' : ''}"></span><b>${esc(r.name)}</b>${r.school ? `<span class="muted small"> · ${esc(r.school)}</span>` : ''}
            ${r.tied ? ' <span class="badge gold">teng</span>' : ''}${r.duelWins ? ` <span class="badge red">duel ×${r.duelWins}</span>` : ''}</td>
          <td class="num">${r.status === 'match' ? '⚔' : r.status === 'queue' ? '⏳' : r.online ? '•' : '—'}</td>
          <td class="num">${r.played}</td><td class="num w">${r.wins}</td><td class="num d">${r.draws}</td><td class="num l">${r.losses}</td>
          <td class="num">${r.bonuses}</td><td class="num muted">${r.correct}/${r.answered}</td><td class="num pts">${r.points}</td>
          <td><button class="btn sm danger" data-kick="${r.id}" title="Ishtirokchini chiqarish">✕</button></td></tr>`).join('')
          || '<tr><td colspan="11" class="muted center">Ishtirokchilar yo‘q</td></tr>'}</tbody>
      </table></div>
    </div>`;

  if (keepA && rows.some((r) => r.id === keepA)) $('#duelA').value = keepA;
  if (keepB && rows.some((r) => r.id === keepB)) $('#duelB').value = keepB;
  else if (rows.length > 1) $('#duelB').selectedIndex = 1;
  $$('#monBody [data-duel]').forEach((b) => b.onclick = () => createDuel(b.dataset.duel.split(',')));
  const dc = $('#duelCreate');
  if (dc) dc.onclick = () => createDuel([$('#duelA').value, $('#duelB').value]);
  $$('#monBody [data-copy]').forEach((b) => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy); toast('Havola nusxalandi'); });
  $$('#monBody [data-dreset]').forEach((b) => b.onclick = async () => {
    if (!confirm('Duel qayta o‘tkazilsinmi? Oldingi natija bekor qilinadi.')) return;
    await call(() => api(`/api/admin/duels/${b.dataset.dreset}/reset`, { method: 'POST' }));
    refreshMonitor();
  });
  $$('#monBody [data-ddel]').forEach((b) => b.onclick = async () => {
    if (!confirm('Duel o‘chirilsinmi?')) return;
    await call(() => api(`/api/admin/duels/${b.dataset.ddel}`, { method: 'DELETE' }));
    refreshMonitor();
  });
  $$('#monBody [data-kick]').forEach((b) => b.onclick = async () => {
    const r = rows.find((x) => x.id === b.dataset.kick);
    if (!confirm(`${r.name} musobaqadan chiqarilsinmi? Uning natijalari o‘chiriladi.`)) return;
    await call(() => api('/api/admin/participants/' + r.id, { method: 'DELETE' }));
    refreshMonitor();
  });
}

async function createDuel(ids) {
  if (!ids[0] || !ids[1] || ids[0] === ids[1]) return toast('Ikki xil ishtirokchini tanlang', true);
  const d = await call(() => api('/api/admin/duels', { body: { competitionId: $('#monComp').value, playerIds: ids } }));
  toast(`Duel yaratildi. Kodlar: ${d.players.map((p) => p.name + ' — ' + d.codes[p.id]).join(', ')}`);
  refreshMonitor();
}

$('#monExport').addEventListener('click', async () => {
  const cid = $('#monComp').value;
  if (!cid) return;
  const res = await fetch('/api/admin/export/' + cid, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('arena_admin') } });
  if (!res.ok) return toast('Yuklab bo‘lmadi', true);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'arena-natijalar.csv';
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------- Savollar ----------
function renderOptInputs(opts = ['', '', '', ''], correct = 0) {
  $('#optInputs').innerHTML = [0, 1, 2, 3].map((i) => `
    <div class="radio-row">
      <input type="radio" name="correct" value="${i}" ${i === correct ? 'checked' : ''} title="To‘g‘ri javob">
      <b style="width:18px;color:var(--gold2)">${LETTERS[i]}</b>
      <input name="opt${i}" required maxlength="300" value="${esc(opts[i])}" placeholder="${i + 1}-variant">
    </div>`).join('');
}
renderOptInputs();

function resetQForm() {
  editingQ = null;
  $('#qForm').reset();
  renderOptInputs();
  $('#qFormTitle').textContent = 'Savol qo‘shish';
  $('#qCancel').classList.add('hidden');
  $('#qErr').innerHTML = '';
}
$('#qCancel').addEventListener('click', resetQForm);
$('#qSubject').addEventListener('change', () => { resetQForm(); loadQuestions(); });
$('#qSearch').addEventListener('input', renderQuestions);

async function loadQuestions() {
  const sid = $('#qSubject').value;
  if (!sid) { $('#qList').innerHTML = '<div class="muted">Avval fan qo‘shing</div>'; return; }
  questions = await call(() => api('/api/admin/questions?subjectId=' + sid));
  renderQuestions();
}
function renderQuestions() {
  const term = $('#qSearch').value.trim().toLowerCase();
  const list = questions.filter((q) => !term || q.text.toLowerCase().includes(term) || q.options.some((o) => o.toLowerCase().includes(term)));
  $('#qCount').textContent = `${questions.length} ta savol`;
  $('#qList').innerHTML = list.map((q, n) => `
    <div class="item">
      <div class="row between" style="align-items:flex-start">
        <div style="flex:1;min-width:220px"><span class="muted">${questions.indexOf(q) + 1}.</span> <b>${esc(q.text)}</b>
          <div class="opts">${q.options.map((o, i) => `<span class="${i === q.correct ? 'c' : ''}">${LETTERS[i]}) ${esc(o)}${i === q.correct ? ' ✓' : ''}</span>`).join('')}</div>
        </div>
        <div class="row"><button class="btn sm" data-qe="${q.id}">✏</button><button class="btn sm danger" data-qd="${q.id}">🗑</button></div>
      </div>
    </div>`).join('') || '<div class="muted">Savollar topilmadi</div>';
  $$('[data-qe]').forEach((b) => b.onclick = () => {
    const q = questions.find((x) => x.id === b.dataset.qe);
    editingQ = q.id;
    $('#qForm').text.value = q.text;
    renderOptInputs(q.options, q.correct);
    $('#qFormTitle').textContent = 'Savolni tahrirlash';
    $('#qCancel').classList.remove('hidden');
    $('#qForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $$('[data-qd]').forEach((b) => b.onclick = async () => {
    if (!confirm('Savol o‘chirilsinmi?')) return;
    await call(() => api('/api/admin/questions/' + b.dataset.qd, { method: 'DELETE' }));
    await loadQuestions(); loadSubjects();
  });
}

$('#qForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#qErr').innerHTML = '';
  const body = {
    subjectId: $('#qSubject').value,
    text: f.text.value,
    options: [0, 1, 2, 3].map((i) => f['opt' + i].value),
    correct: Number((f.querySelector('input[name=correct]:checked') || {}).value),
  };
  try {
    if (editingQ) await api('/api/admin/questions/' + editingQ, { method: 'PUT', body });
    else await api('/api/admin/questions', { body });
    toast(editingQ ? 'Savol yangilandi' : 'Savol qo‘shildi');
    resetQForm();
    await loadQuestions(); loadSubjects();
  } catch (err) { $('#qErr').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
});

function parseImport(text) {
  text = text.trim();
  if (text.startsWith('[')) return JSON.parse(text);
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block, n) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const optRe = /^(\*?)\s*([A-Da-d]|[1-4])[\).:]\s*(.+)$/;
    const qLines = [], options = [];
    let correct = -1;
    for (const l of lines) {
      const m = l.match(optRe);
      if (m && (options.length || qLines.length)) {
        if (m[1] === '*') correct = options.length;
        options.push(m[3].replace(/\s*\*$/, '').trim());
        if (/\*$/.test(m[3])) correct = options.length - 1;
      } else qLines.push(l);
    }
    if (options.length !== 4) throw new Error(`${n + 1}-savolda 4 ta variant bo‘lishi kerak (topildi: ${options.length})`);
    if (correct < 0) throw new Error(`${n + 1}-savolda to‘g‘ri javob * bilan belgilanmagan`);
    return { text: qLines.join(' '), options, correct };
  });
}
$('#importBtn').addEventListener('click', async () => {
  $('#importMsg').innerHTML = '';
  let items;
  try { items = parseImport($('#importText').value); }
  catch (e) { $('#importMsg').innerHTML = `<div class="error">${esc(e.message)}</div>`; return; }
  if (!items.length) return;
  try {
    const r = await api('/api/admin/questions/import', { body: { subjectId: $('#qSubject').value, items } });
    $('#importMsg').innerHTML = `<div class="ok">${r.added} ta savol qo‘shildi</div>`;
    $('#importText').value = '';
    await loadQuestions(); loadSubjects();
  } catch (e) { $('#importMsg').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
});

$('#aiImportBtn').addEventListener('click', async () => {
  const fileEl = $('#aiFile');
  const file = fileEl.files && fileEl.files[0];
  if (!file) { $('#aiImportMsg').innerHTML = '<div class="error">Avval fayl tanlang (.docx, .pdf, .txt)</div>'; return; }
  $('#aiImportMsg').innerHTML = '<div class="muted small">🤖 Fayl tahlil qilinmoqda…</div>';
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    const r = await api('/api/admin/questions/ai-file', {
      body: {
        subjectId: $('#qSubject').value,
        filename: file.name,
        dataBase64: btoa(bin),
        instruction: $('#aiNote').value.trim(),
      },
    });
    $('#aiImportMsg').innerHTML = `<div class="ok">✅ ${r.usedAI ? '🤖 AI yordamida' : '📄 Fayldan'} ${r.added} ta savol qo‘shildi!</div>`;
    fileEl.value = '';
    await loadQuestions(); loadSubjects();
  } catch (e) {
    $('#aiImportMsg').innerHTML = `<div class="error">${esc(e.message)}</div>`;
  }
});

$('#bcSend').addEventListener('click', async () => {
  const text = $('#bcText').value.trim();
  if (!text) return toast('Xabar matnini kiriting', true);
  if (!confirm('Xabar barcha foydalanuvchilarga yuboriladi. Davom etasizmi?')) return;
  $('#bcMsg').innerHTML = '<div class="muted small">Yuborilmoqda…</div>';
  try {
    const r = await api('/api/admin/broadcast', { body: { text } });
    $('#bcMsg').innerHTML = `<div class="ok">✅ Ilova e’loni yangilandi. Telegram orqali ${r.sent} ta foydalanuvchiga yuborildi (jami TG: ${r.total}, xato: ${r.failed}).</div>`;
  } catch (e) {
    $('#bcMsg').innerHTML = `<div class="error">${esc(e.message)}</div>`;
  }
});

boot();
