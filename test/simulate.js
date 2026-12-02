// Avtomatik sinov: serverni ishga tushirib, botlar bilan musobaqa o'tkazadi
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const PORT = 3999;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-test-'));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  // DATABASE_URL: '' — sinov hech qachon haqiqiy bazaga (.env.local) ulanmasin, vaqtinchalik faylda ishlaydi
  env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_PASSWORD: 'test', BOT_TOKEN: '', DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: {
      'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, (res) => {
      let s = ''; res.on('data', (c) => s += c); res.on('end', () => {
        const j = s ? JSON.parse(s) : null;
        res.statusCode >= 400 ? reject(Object.assign(new Error(j && j.error), { status: res.statusCode })) : resolve(j);
      });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
function sse(p, onEvent) {
  const r = http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = (chunk.match(/^event: (.*)$/m) || [])[1];
        const d = (chunk.match(/^data: (.*)$/m) || [])[1];
        if (ev && d) onEvent(ev, JSON.parse(d));
      }
    });
  });
  return r;
}

let failures = 0;
const check = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };

(async () => {
  await sleep(700);
  const { token: admin } = await req('POST', '/api/admin/login', { password: 'test' });
  const subjects = await req('GET', '/api/admin/subjects', null, admin);
  check(subjects.length === 2 && subjects.every((s) => s.questionCount === 50), 'Boshlang‘ich fanlar: 2 ta, har birida 50 savol');
  const math = subjects.find((s) => s.name === 'Matematika');
  const start = new Date(Date.now() + 1500), end = new Date(Date.now() + 40000);
  const comp = await req('POST', '/api/admin/competitions', { name: 'Sinov', subjectId: math.id, startAt: start, endAt: end, questionsPerMatch: 5, secondsPerQuestion: 5 }, admin);

  try { await req('POST', '/api/admin/competitions', { name: 'x', subjectId: math.id, startAt: start, endAt: end, questionsPerMatch: 7 }, admin); check(false, '7 savol rad etilishi kerak'); }
  catch (e) { check(e.status === 400, 'Noto‘g‘ri savollar soni rad etildi'); }

  const bots = [];
  for (let i = 0; i < 5; i++) {
    const r = await req('POST', '/api/join', { competitionId: comp.id, name: 'Bot ' + i, school: '' });
    const bot = { i, token: r.token, id: r.participantId, skill: 0.2 + i * 0.18, seen: new Set(), phases: new Set(), answered: 0 };
    bot.conn = sse('/api/stream?token=' + r.token, (ev, st) => onState(bot, st));
    bots.push(bot);
  }
  try { await req('POST', '/api/join', { competitionId: comp.id, name: 'bot 0', school: '' }); check(false, 'takror ism'); }
  catch (e) { check(e.status === 409, 'Takroriy ism rad etildi'); }

  function onState(bot, st) {
    bot.phases.add(st.phase);
    bot.last = st;
    if (st.phase === 'idle' || st.phase === 'result') {
      if (!bot.readyPending) { bot.readyPending = true; setTimeout(() => { bot.readyPending = false; req('POST', '/api/ready', { token: bot.token }).catch(() => {}); }, 300); }
    }
    if (st.phase === 'match' && st.match.question) {
      const key = st.match.id + ':' + st.match.question.index;
      if (bot.seen.has(key)) return;
      bot.seen.add(key);
      const delay = Math.max(st.match.question.startsInMs, 0) + 200 + Math.random() * 600;
      setTimeout(async () => {
        // botning "bilimi": ehtimol bilan to'g'ri javobni topadi (to'g'ri javobni bilmaymiz, tasodifiy)
        const choice = Math.floor(Math.random() * 4);
        try { await req('POST', '/api/answer', { token: bot.token, matchId: st.match.id, index: st.match.question.index, choice }); bot.answered++; }
        catch (e) { if (e.status !== 409) console.log('answer err', e.message); }
      }, delay);
    }
  }

  // Bitta bot 12-soniyada uziladi — bellashuv bekor qilinishi kerak
  setTimeout(() => {
    const b = bots.find((x) => x.last && x.last.phase === 'match');
    if (b) { b.conn.destroy(); b.gone = true; console.log('  (', b.last.me.name, 'bellashuv paytida uzildi )'); }
  }, 8000);

  await sleep(40500);
  for (let i = 0; i < 60; i++) {
    const ov = await req('GET', `/api/admin/competitions/${comp.id}/overview`, null, admin);
    if (!ov.activeMatches.length) break;
    await sleep(1000);
  }
  await sleep(500);
  const res = await req('GET', '/api/results/' + comp.id);
  console.log('\nNatijalar:');
  for (const r of res.rows) console.log(`  #${r.rank} ${r.name.padEnd(6)} o'yin=${r.played} G=${r.wins} D=${r.draws} M=${r.losses} bonus=${r.bonuses} ball=${r.points}`);
  check(res.competition.status === 'finished', 'Musobaqa yakunlandi');
  check(res.rows.every((r) => r.points === r.wins * 2 + r.draws + r.bonuses), 'Ball = 2G + D + bonus');
  check(res.rows.every((r) => r.played === r.wins + r.draws + r.losses), 'O‘yinlar = G + D + M');
  const totW = res.rows.reduce((s, r) => s + r.wins, 0), totL = res.rows.reduce((s, r) => s + r.losses, 0);
  check(totW === totL, 'Jami g‘alabalar = jami mag‘lubiyatlar');
  check(res.rows.reduce((s, r) => s + r.played, 0) > 6, 'Bir nechta bellashuv o‘tkazildi');
  const alive = bots.filter((b) => !b.gone);
  check(alive.every((b) => b.phases.has('match') && b.phases.has('result')), 'Barcha botlar bellashdi');
  check(alive.every((b) => b.last.phase === 'finished' || b.last.phase === 'result'), 'Oxirida "finished" holati');
  const ov = await req('GET', `/api/admin/competitions/${comp.id}/overview`, null, admin);
  console.log('  stats:', JSON.stringify(ov.stats), 'ties:', ov.ties.map((t) => t.points + ':' + t.players.length).join(' '));
  check(ov.stats.cancelled >= 1, 'Uzilgan bellashuv hisobga olinmadi (bekor qilindi)');

  // ---- Duel ----
  const [A, B] = alive;
  const duel = await req('POST', '/api/admin/duels', { competitionId: comp.id, playerIds: [A.id, B.id] }, admin);
  check(duel.codes && duel.codes[A.id] && duel.codes[A.id] !== duel.codes[B.id], 'Duel kodlari yaratildi');
  try { await req('POST', `/api/duel/${duel.id}/ready`, { code: '0000' }); check(false, 'kod'); } catch (e) { check(e.status === 403, 'Noto‘g‘ri kod rad etildi'); }
  let duelDone = null;
  const seen = new Set();
  const play = (bot) => sse(`/api/duel/${duel.id}/stream?code=${duel.codes[bot.id]}`, (ev, v) => {
    if (v.duel.state === 'finished' || v.duel.state === 'draw') duelDone = v.duel;
    const q = v.match && v.match.state === 'active' && v.match.question;
    if (!q) return;
    const key = bot.id + ':' + q.index;
    if (seen.has(key)) return; seen.add(key);
    setTimeout(() => req('POST', `/api/duel/${duel.id}/answer`, { code: duel.codes[bot.id], index: q.index, choice: bot === A ? 0 : 1 }).catch(() => {}),
      q.startsInMs + (bot === A ? 300 : 700));
  });
  const ca = play(A), cb = play(B);
  await sleep(500);
  await req('POST', `/api/duel/${duel.id}/ready`, { code: duel.codes[A.id] });
  await req('POST', `/api/duel/${duel.id}/ready`, { code: duel.codes[B.id] });
  for (let i = 0; i < 30 && !duelDone; i++) await sleep(500);
  check(!!duelDone, 'Duel yakunlandi');
  if (duelDone) {
    const p = duelDone.match.progress;
    console.log(`  Duel: ${p[A.id].correct}:${p[B.id].correct}, vaqt ${p[A.id].timeMs}ms / ${p[B.id].timeMs}ms, g'olib=${duelDone.winnerId === A.id ? 'A' : duelDone.winnerId === B.id ? 'B' : 'yo‘q'}`);
    const res2 = await req('GET', '/api/results/' + comp.id);
    const before = res.rows.find((r) => r.id === A.id).points, after = res2.rows.find((r) => r.id === A.id).points;
    check(before === after, 'Duel umumiy ballarga ta’sir qilmadi');
    if (duelDone.winnerId) check(res2.rows.find((r) => r.id === duelDone.winnerId).duelWins === 1, 'Duel g‘olibi qayd etildi');
  }
  ca.destroy(); cb.destroy();

  // ---- 1v1 bellashuv (Elo reyting) ----
  console.log('\n1v1 bellashuv:');
  const ureq = (method, p, body, ut) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { 'Content-Type': 'application/json', 'X-User-Token': ut } }, (res) => {
      let s = ''; res.on('data', (c) => s += c); res.on('end', () => {
        const j = s ? JSON.parse(s) : null;
        res.statusCode >= 400 ? reject(Object.assign(new Error(j && j.error), { status: res.statusCode })) : resolve(j);
      });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
  try { await req('POST', '/api/auth/guest', { name: 'x' }); check(false, 'qisqa ism'); } catch (e) { check(e.status === 400, 'Juda qisqa ism rad etildi'); }
  const players = [];
  for (const name of ['Ali Valiyev', 'Vali Aliyev']) {
    const r = await req('POST', '/api/auth/guest', { name });
    const pl = { name, ut: r.token, id: r.user.id, seen: new Set(), last: null };
    pl.conn = sse('/api/challenge/stream?ut=' + r.token, (ev, st) => {
      if (ev !== 'state') return;
      pl.last = st;
      const q = st.phase === 'match' && st.match.question;
      if (!q) return;
      const key = st.match.id + ':' + q.index;
      if (pl.seen.has(key)) return; pl.seen.add(key);
      setTimeout(() => ureq('POST', '/api/challenge/answer', { matchId: st.match.id, index: q.index, choice: Math.floor(Math.random() * 4) }, pl.ut).catch(() => {}),
        Math.max(q.startsInMs, 0) + 100 + Math.random() * 300);
    });
    players.push(pl);
  }
  await sleep(400);
  try { await ureq('POST', '/api/challenge/join', { subjectId: math.id }, 'notoken'); check(false, 'token'); } catch (e) { check(e.status === 401, 'Tokensiz so‘rov rad etildi'); }
  await ureq('POST', '/api/challenge/join', { subjectId: math.id }, players[0].ut);
  const lobby = await req('GET', '/api/challenge/lobby');
  check(lobby.waiting.length === 1 && lobby.waiting[0].id === players[0].id, 'Kutish zalida 1 kishi');
  await ureq('POST', '/api/challenge/join', { subjectId: math.id }, players[1].ut);
  await sleep(300);
  check(players.every((p) => p.last && p.last.phase === 'match'), 'Ikkala o‘yinchi juftlandi');
  for (let i = 0; i < 40 && !players.every((p) => p.last && p.last.phase === 'result'); i++) await sleep(500);
  check(players.every((p) => p.last.phase === 'result'), 'Bellashuv yakunlandi (natija ko‘rsatildi)');
  const [ra, rb] = players.map((p) => p.last.match.result);
  check(ra.rated && ra.ratingDelta === -rb.ratingDelta, `Elo: reyting o‘zgarishi nolga teng yig‘indi (${ra.ratingDelta} / ${rb.ratingDelta})`);
  const okOutcome = (ra.outcome === 'win' && rb.outcome === 'loss') || (ra.outcome === 'loss' && rb.outcome === 'win') || (ra.outcome === 'draw' && rb.outcome === 'draw');
  check(okOutcome, `Natijalar mos: ${ra.outcome} / ${rb.outcome}`);
  check(ra.ratingAfter === 1200 + ra.ratingDelta, 'Yangi reyting = 1200 + o‘zgarish');
  const rating = await req('GET', '/api/rating');
  check(rating.length === 2 && rating[0].rating >= rating[1].rating, 'Reyting jadvali tartiblangan');

  // Bot bilan mashq — reytingga ta'sir qilmaydi
  const P = players[0];
  const before = (await ureq('GET', '/api/auth/me', null, P.ut));
  await ureq('POST', '/api/challenge/bot', { subjectId: math.id }, P.ut);
  await sleep(300);
  check(P.last.phase === 'match' && P.last.match.opponent.isBot, 'Bot bilan bellashuv boshlandi');
  for (let i = 0; i < 60 && P.last.phase !== 'result'; i++) await sleep(500);
  check(P.last.phase === 'result' && !P.last.match.result.rated, 'Bot o‘yini yakunlandi (reytingsiz)');
  const after = (await ureq('GET', '/api/auth/me', null, P.ut));
  check(after.rating === before.rating && after.played === before.played && after.practice === 1, 'Bot o‘yini reyting va G/D/M ga ta’sir qilmadi');
  await ureq('POST', '/api/challenge/done', {}, P.ut);
  await sleep(200);
  check(P.last.phase === 'idle', 'Natijadan keyin bosh holatga qaytdi');
  players.forEach((p) => p.conn.destroy());

  // ---- Mustaqil test ----
  console.log('\nMustaqil test:');
  const t1 = await ureq('POST', '/api/tests/start', { subjectId: math.id, count: 10 }, P.ut);
  check(t1.questions.length === 10 && !('review' in t1) && t1.questions.every((q) => !('correct' in q)), 'Test boshlandi, to‘g‘ri javoblar yashirin');
  await ureq('POST', `/api/tests/${t1.id}/answer`, { index: 0, choice: 2 }, P.ut);
  const resumed = await ureq('GET', `/api/tests/${t1.id}`, null, P.ut);
  check(resumed.answers[0] === 2, 'Javob saqlandi (qayta ochilganda tiklanadi)');
  try { await ureq('GET', `/api/tests/${t1.id}`, null, players[1].ut); check(false, 'begona'); } catch (e) { check(e.status === 404, 'Boshqa foydalanuvchi testni ko‘ra olmaydi'); }
  const answers = resumed.answers.map((a, i) => (i < 6 ? i % 4 : null));
  const done = await ureq('POST', `/api/tests/${t1.id}/submit`, { answers }, P.ut);
  check(done.submitted && done.review.length === 10, 'Test topshirildi, tahlil qaytdi');
  check(done.correct === done.review.filter((q) => q.correct).length, `To‘g‘ri javoblar soni mos (${done.correct}/10)`);
  check(done.review.slice(6).every((q) => q.choice === null && !q.correct), 'Javobsiz savollar xato hisoblandi');
  const again = await ureq('POST', `/api/tests/${t1.id}/submit`, { answers: done.review.map((q) => q.correctIndex) }, P.ut);
  check(again.correct === done.correct, 'Topshirilgan testni qayta o‘zgartirib bo‘lmaydi');
  const prof = await ureq('GET', '/api/profile', null, P.ut);
  check(prof.user.tests === 1 && prof.user.testCorrect === done.correct && prof.tests.length === 1, 'Profil statistikasi yangilandi');
  try { await ureq('POST', '/api/tests/start', { subjectId: math.id, count: 7 }, P.ut); check(false, 'count'); } catch (e) { check(e.status === 400, 'Noto‘g‘ri savollar soni rad etildi'); }

  // ---- Turnir (pley-off) ----
  console.log('\nTurnir:');
  const tour = await req('POST', '/api/admin/tournaments', { name: 'Kubok', subjectId: math.id, maxPlayers: 4, questionsPerMatch: 3, secondsPerQuestion: 5 }, admin);
  check(tour.state === 'registration', 'Turnir yaratildi');
  try { await req('POST', '/api/admin/tournaments', { name: 'x', subjectId: math.id, maxPlayers: 5 }, admin); check(false, 'size'); } catch (e) { check(e.status === 400, 'Noto‘g‘ri hajm rad etildi'); }
  const tp = [];
  for (const name of ['Tur Bir', 'Tur Ikki', 'Tur Uch']) {
    const r = await req('POST', '/api/auth/guest', { name });
    const pl = { name, ut: r.token, id: r.user.id, last: null, seen: new Set(), readyAt: 0, coins0: r.user.coins };
    pl.conn = sse(`/api/tournaments/${tour.id}/stream?ut=${r.token}`, (ev, v) => {
      if (ev !== 'tournament') return;
      pl.last = v;
      if (v.me && v.me.slotId && !v.match && !v.me.ready && Date.now() - pl.readyAt > 500) {
        pl.readyAt = Date.now();
        ureq('POST', `/api/tournaments/${tour.id}/ready`, {}, pl.ut).catch(() => {});
      }
      const q = v.match && v.match.question;
      if (!q) return;
      const key = v.match.id + ':' + q.index;
      if (pl.seen.has(key)) return; pl.seen.add(key);
      setTimeout(() => ureq('POST', `/api/tournaments/${tour.id}/answer`, { matchId: v.match.id, index: q.index, choice: Math.floor(Math.random() * 4) }, pl.ut).catch(() => {}),
        Math.max(q.startsInMs, 0) + 100 + Math.random() * 400);
    });
    tp.push(pl);
    await ureq('POST', `/api/tournaments/${tour.id}/join`, {}, pl.ut);
  }
  await sleep(300);
  check(tp[0].last.playersCount === 3 && tp[0].last.me.registered, 'Uch ishtirokchi ro‘yxatdan o‘tdi');
  try { await ureq('POST', `/api/tournaments/${tour.id}/ready`, {}, tp[0].ut); check(false, 'early'); } catch (e) { check(e.status === 400, 'Boshlanmasdan “Tayyor” rad etildi'); }
  await req('POST', `/api/admin/tournaments/${tour.id}/start`, null, admin);
  try { await ureq('POST', `/api/tournaments/${tour.id}/join`, {}, players[1].ut); check(false, 'late'); } catch (e) { check(e.status === 400, 'Boshlangandan keyin qo‘shilib bo‘lmaydi'); }
  await sleep(300);
  const tv0 = await req('GET', `/api/tournaments/${tour.id}`);
  check(tv0.rounds.length === 2 && tv0.rounds[0].slots.length === 2, 'Jadval: 4 kishilik (yarim final + final)');
  check(tv0.rounds[0].slots.filter((s) => s.state === 'done' && s.note).length === 1, 'Raqibsiz ishtirokchi avtomatik o‘tdi (bye)');
  let tvEnd = null;
  for (let i = 0; i < 120; i++) {
    tvEnd = await req('GET', `/api/tournaments/${tour.id}`);
    if (tvEnd.state === 'finished') break;
    await sleep(500);
  }
  check(tvEnd.state === 'finished' && tp.some((p) => p.id === tvEnd.champion.id), `Turnir yakunlandi, champion: ${tvEnd.champion && tvEnd.champion.name}`);
  const fin = tvEnd.rounds[1].slots[0];
  check(fin.winnerId === tvEnd.champion.id && [fin.a.id, fin.b.id].includes(fin.winnerId), 'Final g‘olibi = champion');
  const champ = tp.find((p) => p.id === tvEnd.champion.id);
  const champNow = await ureq('GET', '/api/auth/me', null, champ.ut);
  check(champNow.coins >= champ.coins0 + 20, 'Championga +20 tanga');
  tp.forEach((p) => p.conn.destroy());

  const tour2 = await req('POST', '/api/admin/tournaments', { name: 'Tezkor', subjectId: math.id, maxPlayers: 4 }, admin);
  for (const p of tp.slice(0, 2)) await ureq('POST', `/api/tournaments/${tour2.id}/join`, {}, p.ut);
  await req('POST', `/api/admin/tournaments/${tour2.id}/start`, null, admin);
  await req('POST', `/api/admin/tournaments/${tour2.id}/advance`, { slotId: '0-0', winnerId: tp[1].id }, admin);
  const tv2 = await req('GET', `/api/tournaments/${tour2.id}`);
  check(tv2.state === 'finished' && tv2.champion.id === tp[1].id, 'Admin g‘olibni qo‘lda belgiladi (kelmagan raqib)');
  await req('DELETE', `/api/admin/tournaments/${tour2.id}`, null, admin);
  check((await req('GET', '/api/tournaments')).length === 1, 'Turnir o‘chirildi');

  // ---- Telegram initData imzosi ----
  console.log('\nTelegram:');
  const users = require('../lib/users');
  const crypto = require('crypto');
  const fakeToken = '123456:TEST-token';
  const sign = (fields) => {
    const p = new URLSearchParams(fields);
    const dcs = Array.from(p.entries()).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(fakeToken).digest();
    p.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
    return p.toString();
  };
  const tgUser = JSON.stringify({ id: 777, first_name: 'Sinov', username: 'sinov_user' });
  const good = sign({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAA', user: tgUser });
  check(users.verifyInitData(good, fakeToken).id === 777, 'To‘g‘ri imzo qabul qilindi');
  const tampered = good.replace('Sinov', 'Hacker');
  try { users.verifyInitData(tampered, fakeToken); check(false, 'tamper'); } catch (e) { check(e.status === 401, 'O‘zgartirilgan ma’lumot rad etildi'); }
  const old = sign({ auth_date: String(Math.floor(Date.now() / 1000) - 3 * 86400), user: tgUser });
  try { users.verifyInitData(old, fakeToken); check(false, 'old'); } catch (e) { check(e.status === 401, 'Eskirgan sessiya rad etildi'); }
  try { await req('POST', '/api/auth/telegram', { initData: good }); check(false, 'no token'); } catch (e) { check(e.status === 503, 'BOT_TOKEN yo‘q bo‘lsa Telegram kirishi o‘chiq'); }

  // CSV
  const csv =await new Promise((resolve) => http.get({ host: '127.0.0.1', port: PORT, path: '/api/admin/export/' + comp.id, headers: { Authorization: 'Bearer ' + admin } }, (r) => { let s = ''; r.on('data', (c) => s += c); r.on('end', () => resolve(s)); }));
  check(csv.split('\n').length === 6, 'CSV eksport');

  console.log(failures ? `\n${failures} ta xato` : '\nBarcha tekshiruvlar o‘tdi ✓');
  bots.forEach((b) => b.conn.destroy());
  srv.on('exit', () => {
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
    process.exit(failures ? 1 : 0);
  });
  srv.kill();
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
