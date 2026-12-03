// Turnir sahifasi: ro'yxat, ro'yxatdan o'tish, pley-off jadvali, o'z bellashuvi, admin boshqaruvi
$('#top').innerHTML = topbar('tournament');
$('#sub').innerHTML = sectionSwitch('tournament');
const tid = new URLSearchParams(location.search).get('t');
const STATE_LABEL = { registration: 'Ro‘yxatdan o‘tish', running: 'Davom etmoqda', finished: 'Yakunlangan' };
const STATE_CLASS = { registration: 'upcoming', running: 'active', finished: 'finished' };
const stateBadge = (s) => `<span class="badge ${STATE_CLASS[s]}">${STATE_LABEL[s]}</span>`;
let T = null;
let ui = null;
let isAdmin = false;
let conn = null;
const SEEN_KEY = 'el_t_seen_' + tid;

if (!tid) showList(); else openT();

// ---------- Ro'yxat ----------
async function showList() {
  $('#listView').classList.remove('hidden');
  const list = await api('/api/tournaments');
  $('#tList').innerHTML = list.map((t) => `
    <a class="card comp" href="/tournament?t=${t.id}" style="margin:0;color:inherit;text-decoration:none">
      <div class="row between"><span class="badge">📘 ${esc(t.subjectName)}</span>${stateBadge(t.state)}</div>
      <h3>${esc(t.name)}</h3>
      <div class="facts">
        <div class="fact"><small>Ishtirokchi</small><b>${t.playersCount}/${t.maxPlayers}</b></div>
        <div class="fact"><small>Savollar</small><b>${t.questionsPerMatch}</b><div class="faint small">${t.secondsPerQuestion} s</div></div>
        <div class="fact"><small>${t.champion ? 'Champion' : 'Holat'}</small><b style="font-size:14px">${t.champion ? '🏆 ' + esc(t.champion.name) : STATE_LABEL[t.state]}</b></div>
      </div>
    </a>`).join('') || '<div class="card muted">Hozircha turnir yo‘q. Turnirni o‘qituvchi admin panelda yaratadi.</div>';
}

// ---------- Bitta turnir ----------
async function openT() {
  $('#tView').classList.remove('hidden');
  if (sessionStorage.getItem('arena_admin')) {
    try { await api('/api/admin/check'); isAdmin = true; } catch (_) {}
  }
  await loadUser();
  connect();
}

function connect() {
  if (conn) conn.close();
  const ut = localStorage.getItem(USER_KEY);
  conn = stream(`/api/tournaments/${tid}/stream` + (ut ? '?ut=' + encodeURIComponent(ut) : ''), {
    tournament: render,
    deleted: () => { conn.close(); $('#tView').innerHTML = '<div class="card center muted">Turnir o‘chirildi. <a href="/tournament">Turnirlar ro‘yxati</a></div>'; },
  }, (ok) => {
    $('#live').innerHTML = `<span class="dot ${ok ? 'on' : ''}"></span>${ok ? 'Real vaqtda' : 'Qayta ulanmoqda…'}`;
  });
}

function render(t) {
  T = t;
  syncClock(t.serverNow);
  document.title = t.name + ' — Turnir';
  $('#tName').textContent = t.name;
  $('#tSub').textContent = `📘 ${t.subjectName} · ${t.questionsPerMatch} savol · ${t.secondsPerQuestion} s`;
  $('#tState').innerHTML = stateBadge(t.state);
  renderAdmin();
  const inMatch = !!t.match;
  $('#bracketCard').classList.toggle('hidden', inMatch);
  if (inMatch) {
    if (!ui) { $('#me').innerHTML = ''; $('#me').style.minHeight = ''; ui = new MatchUI($('#me'), answer); }
    ui.update(t.match, currentUser ? currentUser.name : '');
    return;
  }
  if (ui) { ui.destroy(); ui = null; }
  renderMe();
  renderBracket();
}

function renderMe() {
  const t = T;
  const me = t.me;
  const el = $('#me');
  el.style.minHeight = '0';
  // Oxirgi bellashuv natijasi (bir marta ko'rsatiladi)
  if (me && t.lastResult && sessionStorage.getItem(SEEN_KEY) !== t.lastResult.matchId) {
    const r = t.lastResult;
    const next = r.cancelled ? '' : me.slotId ? `<p class="muted">Keyingi bosqich: <b>${esc(me.roundName)}</b></p>`
      : t.championId === me.id ? '<p class="badge gold">🏆 Siz turnir g‘olibisiz!</p>' : r.outcome === 'loss' ? '<p class="muted">Siz turnirdan chiqdingiz. Keyingi safar omad!</p>' : '';
    el.innerHTML = outcomeHtml(r, `<p class="muted">Raqib: <b>${esc(r.opponent || '')}</b></p>${next}`) +
      `<div class="center" style="margin-top:12px"><button class="btn primary lg" id="seenBtn">Davom etish</button></div>`;
    haptic(r.outcome === 'win' ? 'success' : r.outcome === 'loss' ? 'error' : 'warning');
    $('#seenBtn').onclick = () => { sessionStorage.setItem(SEEN_KEY, r.matchId); renderMe(); };
    return;
  }

  if (t.state === 'finished') {
    const champ = t.champion;
    if (me && me.registered && !window._coinsRefreshed) { window._coinsRefreshed = true; userPromise = null; renderUserChip(); }
    el.innerHTML = `<div class="big-center"><div class="icon">🏆</div>
      <div class="eyebrow">Champion</div><h2 style="margin-top:6px;color:var(--gold2)">${esc(champ ? champ.name : '—')}</h2>
      ${me && champ && champ.id === me.id ? '<p class="badge gold">Tabriklaymiz! +20 tanga</p>' : '<p class="muted">Turnir yakunlandi.</p>'}</div>`;
    return;
  }

  if (t.state === 'registration') {
    const reg = me && me.registered;
    const full = t.playersCount >= t.maxPlayers;
    el.innerHTML = `<div class="big-center">
      <div class="icon">📝</div>
      <h2>${reg ? 'Siz ro‘yxatdasiz ✅' : 'Ro‘yxatdan o‘tish ochiq'}</h2>
      <p class="muted">${t.playersCount} / ${t.maxPlayers} ishtirokchi. ${reg ? 'Turnir boshlanganda jadval shu yerda chiqadi — sahifani yopmang.' : 'Turnirni o‘qituvchi boshlaydi.'}</p>
      ${reg ? '<button class="btn ghost" id="leaveBtn">Ro‘yxatdan chiqish</button>'
        : `<button class="btn primary lg" id="joinBtn" ${full ? 'disabled' : ''}>${full ? 'Joy qolmagan' : 'Qatnashish ⚔'}</button>`}
    </div>`;
    const jb = $('#joinBtn');
    if (jb) jb.onclick = async () => {
      const u = await requireUser('Turnir jadvalida shu ism ko‘rinadi.');
      if (!u) return;
      try { await api(`/api/tournaments/${tid}/join`, { method: 'POST' }); haptic('medium'); } catch (e) { return toast(e.message, true); }
      if (!me) connect(); // yangi foydalanuvchi — oqimni o'z tokeni bilan qayta ochamiz
    };
    const lb = $('#leaveBtn');
    if (lb) lb.onclick = async () => { try { await api(`/api/tournaments/${tid}/leave`, { method: 'POST' }); } catch (e) { toast(e.message, true); } };
    return;
  }

  // Turnir davom etmoqda
  if (me && me.slotId) {
    const opp = me.opponent;
    const slot = findSlot(me.slotId);
    el.innerHTML = `<div class="big-center">
      <div class="eyebrow">${esc(me.roundName)}</div>
      <h2 style="margin-top:6px">Sizning bellashuvingiz</h2>
      <div class="versus" style="max-width:560px;margin:14px auto">
        <div class="fighter"><div class="sub">Siz ${me.ready ? '· ✅ Tayyor' : ''}</div><div class="name">${esc(currentUser ? currentUser.name : '')}</div></div>
        <div class="vs">VS</div>
        <div class="fighter right"><div class="sub"><span class="dot ${opp && opp.online ? 'on' : ''}"></span>${opp && opp.online ? 'Onlayn' : 'Oflayn'}${slot && slot.ready[slot.a && slot.a.id === me.id ? 'b' : 'a'] ? ' · ✅ Tayyor' : ''}</div><div class="name">${esc(opp ? opp.name : '…')}</div></div>
      </div>
      ${slot && slot.note ? `<p class="badge red">${esc(slot.note)}</p>` : ''}
      ${me.ready ? '<div class="spinner"></div><p class="muted">Raqib tayyor bo‘lishini kutyapmiz…</p>'
        : `<button class="btn primary lg" id="readyBtn">Tayyorman ⚔</button><p class="faint small" style="margin-top:10px">Ikkalangiz “Tayyorman” bosgach ${t.questionsPerMatch} ta savollik bellashuv boshlanadi.</p>`}
    </div>`;
    const rb = $('#readyBtn');
    if (rb) rb.onclick = async () => { rb.disabled = true; try { await api(`/api/tournaments/${tid}/ready`, { method: 'POST' }); haptic('medium'); } catch (e) { toast(e.message, true); rb.disabled = false; } };
    return;
  }
  if (me && me.registered) {
    el.innerHTML = me.eliminated
      ? '<div class="big-center"><div class="icon">💪</div><h2>Siz turnirdan chiqdingiz</h2><p class="muted">Jadvalni kuzatishda davom eting.</p></div>'
      : '<div class="big-center"><div class="icon">⏳</div><h2>Keyingi raqibingiz aniqlanmoqda</h2><p class="muted">Boshqa juftlik bellashuvi tugashini kuting.</p></div>';
    return;
  }
  el.innerHTML = '<div class="big-center" style="padding:14px"><h3 style="margin:0">👀 Tomoshabin rejimi</h3><p class="muted small" style="margin:6px 0 0">Turnir real vaqtda yangilanadi.</p></div>';
}

function findSlot(id) {
  for (const r of T.rounds) for (const s of r.slots) if (s.id === id) return s;
  return null;
}

function renderBracket() {
  const t = T;
  const myId = t.me && t.me.id;
  if (t.state === 'registration') {
    $('#bracketTitle').textContent = `Ishtirokchilar (${t.playersCount}/${t.maxPlayers})`;
    $('#bracketHint').textContent = '';
    $('#bracket').innerHTML = t.players.length
      ? `<div class="achv">${t.players.map((p, i) => `<div class="ach"><span class="ai">${i + 1}</span><span><b>${esc(p.name)}${p.id === myId ? ' <span class="badge gold">Siz</span>' : ''}</b><small><span class="dot ${p.online ? 'on' : ''}"></span>${p.online ? 'onlayn' : 'oflayn'}</small></span></div>`).join('')}</div>`
      : '<div class="muted small">Hali hech kim ro‘yxatdan o‘tmagan.</div>';
    return;
  }
  $('#bracketTitle').textContent = 'Turnir jadvali';
  $('#bracketHint').textContent = window.innerWidth < 760 ? '← surib ko‘ring →' : '';
  const pl = (s, side) => {
    const p = s[side];
    if (!p) return `<div class="pl bye"><span>${s.state === 'pending' ? '…' : '—'}</span></div>`;
    const won = s.winnerId === p.id, lost = s.winnerId && !won;
    const sc = s.score && s.score[p.id] !== undefined ? s.score[p.id] : '';
    return `<div class="pl ${won ? 'win' : ''} ${lost ? 'lose' : ''} ${p.id === myId ? 'mine' : ''}">
      <span class="nm"><span class="dot ${p.online ? 'on' : ''}"></span>${esc(p.name)}${s.state === 'waiting' && s.ready[side] ? ' ✅' : ''}</span><b>${sc}</b></div>`;
  };
  const adminBtns = (s) => (isAdmin && (s.state === 'waiting' || s.state === 'active') && s.a && s.b
    ? `<div class="adm">G‘olib: <button class="btn sm" data-adv="${s.id}|${s.a.id}">${esc(s.a.name.split(' ')[0])}</button><button class="btn sm" data-adv="${s.id}|${s.b.id}">${esc(s.b.name.split(' ')[0])}</button></div>` : '');
  $('#bracket').innerHTML = `<div class="bracket">${t.rounds.map((r) => `
      <div class="round"><h4>${esc(r.name)}</h4><div class="slots">${r.slots.map((s) => `
        <div class="slot s-${s.state}">
          ${s.state === 'active' ? '<span class="live">LIVE</span>' : ''}
          ${pl(s, 'a')}${pl(s, 'b')}
          ${s.note && s.state !== 'done' ? `<div class="note">${esc(s.note)}</div>` : ''}
          ${adminBtns(s)}
        </div>`).join('')}</div></div>`).join('')}
      <div class="round champ-col"><h4>Champion</h4><div class="slots"><div class="champ ${t.champion ? 'on' : ''}">
        <div class="cup">🏆</div><div class="cname">${t.champion ? esc(t.champion.name) : '?'}</div><div class="ctag">CHAMPION</div></div></div></div>
    </div>`;
  $$('[data-adv]').forEach((b) => b.onclick = async () => {
    const [slotId, winnerId] = b.dataset.adv.split('|');
    if (!confirm('Shu ishtirokchi g‘olib deb belgilansinmi? (masalan, raqib kelmagan bo‘lsa)')) return;
    try { await api(`/api/admin/tournaments/${tid}/advance`, { body: { slotId, winnerId } }); } catch (e) { toast(e.message, true); }
  });
}

function renderAdmin() {
  const bar = $('#adminBar');
  if (!isAdmin) return;
  bar.classList.remove('hidden');
  const link = `${location.origin}/tournament?t=${tid}`;
  bar.innerHTML = `<div class="row">
    <b>🔐 Admin</b>
    ${T.state === 'registration' ? `<button class="btn sm primary" id="tStart" ${T.playersCount < 2 ? 'disabled' : ''}>▶ Turnirni boshlash (${T.playersCount})</button>` : ''}
    <button class="btn sm" id="tCopy">📋 Havolani nusxalash</button>
    <span class="spacer"></span>
    <button class="btn sm danger" id="tDel">🗑 O‘chirish</button>
  </div>`;
  const st = $('#tStart');
  if (st) st.onclick = async () => {
    if (!confirm(`Turnir ${T.playersCount} ishtirokchi bilan boshlansinmi? Shundan keyin ro‘yxatdan o‘tish yopiladi.`)) return;
    try { await api(`/api/admin/tournaments/${tid}/start`, { method: 'POST' }); } catch (e) { toast(e.message, true); }
  };
  $('#tCopy').onclick = () => { navigator.clipboard?.writeText(link); toast('Havola nusxalandi'); };
  $('#tDel').onclick = async () => {
    if (!confirm('Turnir butunlay o‘chirilsinmi?')) return;
    try { await api(`/api/admin/tournaments/${tid}`, { method: 'DELETE' }); location.href = '/tournament'; } catch (e) { toast(e.message, true); }
  };
}

function answer(matchId, index, choice) {
  return api(`/api/tournaments/${tid}/answer`, { body: { matchId, index, choice } });
}
