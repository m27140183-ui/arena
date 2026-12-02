// Arena o'yin mexanikasi: juftlash, bellashuv, ball hisoblash, duel, real vaqt (SSE)
const store = require('./store');

const FEEDBACK_MS = 1000;     // javobdan keyin to'g'ri/noto'g'ri ko'rsatish vaqti
const GRACE_MS = 2500;        // tarmoq kechikishi uchun qo'shimcha vaqt
const DISCONNECT_MS = 12000;  // shuncha vaqt uzilib qolsa bellashuv bekor qilinadi
const REMATCH_WAIT_MS = 6000; // oxirgi raqib bilan qayta juftlashdan oldin kutish
const DUEL_QUESTIONS = 5;
// 1v1 bellashuv (kep.uz "Challenges" ga o'xshash): reytingli, tezkor
const CHALLENGE_QUESTIONS = 6;
const CHALLENGE_SECONDS = 20;
const ELO_K = 32;
const users = require('./users');
// Boshqa modullar (masalan turnir) o'z bellashuv turlarini shu yerga ulaydi: hooks[type] = {finished, cancelled, touched}
const hooks = {};

const db = () => store.db;
const now = () => Date.now();

// ---------- Ish vaqtidagi holat (xotirada) ----------
const queues = new Map();          // competitionId -> [{pid, since}]
const presence = new Map();        // pid -> ochiq ulanishlar soni
const lastSeen = new Map();        // pid -> oxirgi uzilgan vaqt
const participantStreams = new Map(); // pid -> Set(res)
const resultStreams = new Map();   // competitionId -> Set(res)
const duelStreams = new Map();     // duelId -> Set({res, code})
const resultTimers = new Map();
const lastStatus = new Map();      // competitionId -> status
const challengeQueue = [];         // [{uid, subjectId, since}]
const userStreams = new Map();     // uid -> Set(res)
const bots = new Map();            // botId -> {id, name, rating, isBot}

// ---------- Yordamchilar ----------
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const findComp = (id) => db().competitions.find((c) => c.id === id);
const findPart = (id) => db().participants.find((p) => p.id === id);
const findByToken = (t) => t && db().participants.find((p) => p.token === t);
const findMatch = (id) => db().matches.find((m) => m.id === id);
const findDuel = (id) => db().duels.find((d) => d.id === id);
const subjectName = (id) => (db().subjects.find((s) => s.id === id) || {}).name || '—';
const findUser = users.findUser;
// Bellashuvdagi o'yinchi: arena ishtirokchisi, foydalanuvchi yoki bot
const findPlayer = (pid) => findPart(pid) || findUser(pid) || bots.get(pid);

function compStatus(c) {
  const t = now();
  if (t < Date.parse(c.startAt)) return 'upcoming';
  if (t < Date.parse(c.endAt)) return 'active';
  return 'finished';
}

function publicComp(c) {
  return {
    id: c.id, name: c.name, subjectId: c.subjectId, subjectName: subjectName(c.subjectId),
    startAt: c.startAt, endAt: c.endAt, status: compStatus(c),
    questionsPerMatch: c.questionsPerMatch, secondsPerQuestion: c.secondsPerQuestion,
    participantsCount: db().participants.filter((p) => p.competitionId === c.id).length,
    serverNow: now(),
  };
}

function sse(res, event, data) {
  try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (_) { /* ulanish yopilgan */ }
}

// Faol bellashuvlar indeksi: tarix ko'payganda ham tez ishlashi uchun
const activeSet = new Set();
function activeMatches() {
  for (const m of activeSet) if (m.state !== 'active') activeSet.delete(m);
  return Array.from(activeSet);
}
function activeMatchOf(pid) {
  for (const m of activeSet) if (m.state === 'active' && m.players.includes(pid)) return m;
  return undefined;
}
const isOnline = (pid) => (presence.get(pid) || 0) > 0;
const inQueue = (cid, pid) => (queues.get(cid) || []).some((q) => q.pid === pid);
function removeFromQueue(pid) {
  for (const [, q] of queues) {
    const i = q.findIndex((x) => x.pid === pid);
    if (i >= 0) q.splice(i, 1);
  }
}

// ---------- Reyting ----------
function leaderboard(cid) {
  const list = db().participants
    .filter((p) => p.competitionId === cid)
    .map((p) => ({
      id: p.id, name: p.name, school: p.school || '',
      played: p.played, wins: p.wins, draws: p.draws, losses: p.losses,
      points: p.points, bonuses: p.bonuses, streak: p.streak,
      correct: p.correct, answered: p.answered, duelWins: p.duelWins || 0,
      online: isOnline(p.id),
      status: activeMatchOf(p.id) ? 'match' : inQueue(cid, p.id) ? 'queue' : 'idle',
    }));
  list.sort((a, b) => b.points - a.points || b.duelWins - a.duelWins || a.name.localeCompare(b.name));
  let rank = 0;
  list.forEach((r, i) => {
    const prev = list[i - 1];
    if (!prev || prev.points !== r.points || prev.duelWins !== r.duelWins) rank = i + 1;
    r.rank = rank;
  });
  const counts = {};
  list.forEach((r) => { counts[r.points] = (counts[r.points] || 0) + 1; });
  list.forEach((r) => { r.tied = r.played > 0 && counts[r.points] > 1; });
  return list;
}

function tieGroups(cid) {
  const lb = leaderboard(cid).filter((r) => r.played > 0);
  const groups = {};
  lb.forEach((r) => { (groups[r.points] = groups[r.points] || []).push(r); });
  return Object.entries(groups)
    .filter(([, g]) => g.length > 1)
    .map(([points, g]) => ({ points: Number(points), players: g.map((x) => ({ id: x.id, name: x.name, school: x.school, rank: x.rank })) }))
    .sort((a, b) => b.points - a.points);
}

function notifyResults(cid) {
  if (resultTimers.has(cid)) return;
  resultTimers.set(cid, setTimeout(() => {
    resultTimers.delete(cid);
    const subs = resultStreams.get(cid);
    if (!subs || !subs.size) return;
    const c = findComp(cid);
    if (!c) return;
    const payload = { competition: publicComp(c), rows: leaderboard(cid), duels: publicDuels(cid) };
    for (const res of subs) sse(res, 'results', payload);
  }, 300));
}

// ---------- Ishtirokchi holati ----------
function matchView(m, pid) {
  const oppId = m.players.find((x) => x !== pid);
  const opp = findPlayer(oppId) || {};
  const me = m.progress[pid];
  const op = m.progress[oppId];
  const total = m.questionIds.length;
  const isBot = String(oppId).startsWith('bot_');
  const view = {
    id: m.id, type: m.type, state: m.state, total,
    subjectName: m.subjectId ? subjectName(m.subjectId) : undefined,
    opponent: {
      id: oppId, name: opp.name || (m.names || {})[oppId] || '—', school: opp.school || '',
      online: isBot || isOnline(oppId), isBot,
      rating: m.type === 'challenge' ? Math.round((m.ratingsBefore || {})[oppId] || opp.rating || 0) : undefined,
    },
    myRating: m.type === 'challenge' ? Math.round((m.ratingsBefore || {})[pid] || 0) : undefined,
    myIndex: me.index, myCorrect: me.answers.filter((a) => a.correct).length,
    myAnswers: me.answers.map((a) => a.correct),
    oppAnswered: op.answers.length, oppCorrect: op.answers.filter((a) => a.correct).length,
    done: me.index >= total,
    secondsPerQuestion: m.secondsPerQuestion,
    startsInMs: Math.max(0, m.startAt - now()),
  };
  const last = me.answers[me.answers.length - 1];
  if (last) view.lastAnswer = { index: me.answers.length - 1, choice: last.choice, correct: last.correct, correctIndex: last.correctIndex };
  if (m.state === 'active' && me.index < total) {
    const q = db().questions.find((x) => x.id === m.questionIds[me.index]);
    const perm = m.perms[me.index];
    view.question = {
      index: me.index,
      text: q ? q.text : '(savol o‘chirilgan)',
      options: q ? perm.map((i) => q.options[i]) : ['—', '—', '—', '—'],
      remainingMs: Math.max(0, me.sentAt + m.secondsPerQuestion * 1000 - now()),
      startsInMs: Math.max(0, me.sentAt - now()),
    };
  }
  if (m.state !== 'active') view.result = resultFor(m, pid);
  return view;
}

function resultFor(m, pid) {
  if (m.state === 'cancelled') return { cancelled: true, reason: m.cancelReason || '' };
  const r = m.result;
  const oppId = m.players.find((x) => x !== pid);
  return {
    outcome: r.winnerId === null ? 'draw' : r.winnerId === pid ? 'win' : 'loss',
    myCorrect: r.correct[pid], oppCorrect: r.correct[oppId],
    myTimeMs: r.timeMs[pid], oppTimeMs: r.timeMs[oppId],
    pointsGained: r.points ? r.points[pid] : 0,
    bonus: r.bonus ? r.bonus[pid] : 0,
    decidedByTime: !!r.decidedByTime,
    rated: !!m.rated,
    ratingDelta: r.ratingDelta ? r.ratingDelta[pid] : undefined,
    ratingAfter: r.ratingAfter ? r.ratingAfter[pid] : undefined,
    coins: r.coins ? r.coins[pid] : undefined,
  };
}

function participantState(p) {
  const c = findComp(p.competitionId);
  const status = c ? compStatus(c) : 'finished';
  const lb = leaderboard(p.competitionId);
  const row = lb.find((r) => r.id === p.id);
  const state = {
    competition: c ? publicComp(c) : null,
    me: { ...row, total: lb.length },
    phase: 'idle',
  };
  const active = activeMatchOf(p.id);
  const lastMatch = p.lastMatchId && findMatch(p.lastMatchId);
  if (active && active.type === 'arena') {
    state.phase = 'match';
    state.match = matchView(active, p.id);
  } else if (p.awaitingReady && lastMatch && lastMatch.type === 'arena') {
    state.phase = 'result';
    state.match = matchView(lastMatch, p.id);
  } else if (status === 'upcoming') state.phase = 'waiting_start';
  else if (status === 'finished') state.phase = 'finished';
  else if (inQueue(p.competitionId, p.id)) state.phase = 'queue';
  return state;
}

function notifyParticipant(pid) {
  const subs = participantStreams.get(pid);
  if (!subs || !subs.size) return;
  const p = findPart(pid);
  if (!p) return;
  const st = participantState(p);
  for (const res of subs) sse(res, 'state', st);
}

// ---------- Ishtirokchi amallari ----------
function join(competitionId, name, school) {
  const c = findComp(competitionId);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  if (compStatus(c) === 'finished') throw httpErr(400, 'Musobaqa yakunlangan');
  name = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  school = String(school || '').trim().slice(0, 80);
  if (name.length < 2) throw httpErr(400, 'Ism kamida 2 ta belgidan iborat bo‘lsin');
  const dup = db().participants.find((p) => p.competitionId === c.id &&
    p.name.toLowerCase() === name.toLowerCase() && (p.school || '').toLowerCase() === school.toLowerCase());
  if (dup) throw httpErr(409, 'Bu ism bilan ishtirokchi allaqachon ro‘yxatdan o‘tgan. Familiyangizni ham qo‘shing.');
  const p = {
    id: store.id(), token: store.id(16), competitionId: c.id, name, school,
    played: 0, wins: 0, draws: 0, losses: 0, points: 0, streak: 0, bonuses: 0,
    correct: 0, answered: 0, duelWins: 0, seen: [], lastOpponentId: null,
    awaitingReady: false, lastMatchId: null, joinedAt: new Date().toISOString(),
  };
  db().participants.push(p);
  store.save();
  notifyResults(c.id);
  return p;
}

function ready(p) {
  const c = findComp(p.competitionId);
  p.awaitingReady = false;
  if (c && compStatus(c) === 'active' && !activeMatchOf(p.id) && !inQueue(c.id, p.id)) {
    if (!queues.has(c.id)) queues.set(c.id, []);
    queues.get(c.id).push({ pid: p.id, since: now() });
    matchmake(c.id);
  }
  notifyParticipant(p.id);
  notifyResults(p.competitionId);
}

// ---------- Juftlash ----------
function pairCount(cid, a, b) {
  let n = 0;
  for (const m of db().matches) {
    if (m.competitionId === cid && m.type === 'arena' && m.state === 'finished' &&
      m.players.includes(a) && m.players.includes(b)) n++;
  }
  return n;
}

function matchmake(cid) {
  const c = findComp(cid);
  const q = queues.get(cid);
  if (!c || !q) return;
  if (compStatus(c) !== 'active') { q.length = 0; return; }
  // uzilgan yoki o'chirilgan ishtirokchilarni navbatdan chiqarish
  for (let i = q.length - 1; i >= 0; i--) {
    if (!findPart(q[i].pid) || !isOnline(q[i].pid)) q.splice(i, 1);
  }
  q.sort((x, y) => x.since - y.since);
  let guard = 0;
  while (q.length >= 2 && guard++ < 100) {
    const A = q[0];
    const pa = findPart(A.pid);
    const others = q.slice(1).map((x) => ({ ...x, meet: pairCount(cid, A.pid, x.pid) }));
    let candidates = others.filter((x) => x.pid !== pa.lastOpponentId);
    if (!candidates.length) {
      // yagona nomzod — oxirgi raqib. Boshqalar bellashuvdan chiqishini biroz kutamiz
      const busyOthers = db().participants.some((p) => p.competitionId === cid && p.id !== A.pid &&
        p.id !== others[0].pid && isOnline(p.id) && activeMatchOf(p.id));
      if (busyOthers && now() - A.since < REMATCH_WAIT_MS) break;
      candidates = others;
    }
    const minMeet = Math.min(...candidates.map((x) => x.meet));
    const best = shuffle(candidates.filter((x) => x.meet === minMeet))[0];
    q.splice(q.findIndex((x) => x.pid === A.pid), 1);
    q.splice(q.findIndex((x) => x.pid === best.pid), 1);
    createMatch(c, 'arena', [A.pid, best.pid], c.questionsPerMatch);
  }
}

function pickQuestions(subjectId, n, players) {
  const pool = db().questions.filter((q) => q.subjectId === subjectId);
  const seen = players.map((pid) => new Set((findPlayer(pid) || {}).seen || []));
  const scored = shuffle(pool.slice()).map((q) => ({ q, s: seen.reduce((acc, set) => acc + (set.has(q.id) ? 1 : 0), 0) }));
  scored.sort((a, b) => a.s - b.s);
  return scored.slice(0, n).map((x) => x.q.id);
}

// c — musobaqa yoki {id: null, subjectId, secondsPerQuestion} (1v1 bellashuv uchun)
function createMatch(c, type, players, n, extra = {}) {
  const questionIds = pickQuestions(c.subjectId, n, players);
  if (questionIds.length === 0) throw httpErr(400, 'Fanda savollar yo‘q');
  const startAt = now() + 3000; // 3 soniyalik "Raqib topildi" oynasi
  const m = {
    id: store.id(), competitionId: c.id || null, subjectId: c.subjectId, type, players, questionIds,
    perms: questionIds.map(() => shuffle([0, 1, 2, 3])),
    secondsPerQuestion: c.secondsPerQuestion, state: 'active', startAt,
    progress: Object.fromEntries(players.map((pid) => [pid, { index: 0, sentAt: startAt, answers: [] }])),
    names: Object.fromEntries(players.map((pid) => [pid, (findPlayer(pid) || {}).name || '—'])),
    createdAt: new Date().toISOString(), ...extra,
  };
  db().matches.push(m);
  activeSet.add(m);
  for (const pid of players) {
    const p = findPart(pid) || findUser(pid);
    if (!p) continue;
    // ko'rilgan savollar ro'yxati cheksiz o'smasin
    p.seen = Array.from(new Set([...(p.seen || []), ...questionIds])).slice(-600);
    if (type === 'arena') p.awaitingReady = false;
    if (type === 'challenge') p.awaitingResult = false;
  }
  store.save();
  touchMatch(m);
  return m;
}

// ---------- Javob berish ----------
function recordAnswer(m, pid, index, choice, timedOut = false) {
  const pr = m.progress[pid];
  if (!pr || m.state !== 'active') throw httpErr(400, 'Bellashuv faol emas');
  if (index !== pr.index) throw httpErr(409, 'Bu savolga allaqachon javob berilgan');
  if (pr.index >= m.questionIds.length) throw httpErr(400, 'Savollar tugagan');
  const t = now();
  const limit = m.secondsPerQuestion * 1000;
  let elapsed = Math.max(0, t - pr.sentAt);
  const late = elapsed > limit + GRACE_MS;
  elapsed = Math.min(elapsed, limit);
  const q = db().questions.find((x) => x.id === m.questionIds[pr.index]);
  const perm = m.perms[pr.index];
  const correctIndex = q ? perm.indexOf(q.correct) : -1;
  const valid = Number.isInteger(choice) && choice >= 0 && choice <= 3 && !late && !timedOut;
  const correct = valid && choice === correctIndex;
  pr.answers.push({ choice: valid ? choice : null, correct, correctIndex, ms: timedOut || !valid ? limit : elapsed });
  pr.index++;
  pr.sentAt = t + FEEDBACK_MS;
  if (m.players.every((x) => m.progress[x].index >= m.questionIds.length)) finalize(m);
  else touchMatch(m);
  store.save();
  return { correct, correctIndex };
}

function finalize(m) {
  const [a, b] = m.players;
  const corr = (pid) => m.progress[pid].answers.filter((x) => x.correct).length;
  const time = (pid) => m.progress[pid].answers.reduce((s, x) => s + x.ms, 0);
  const result = {
    correct: { [a]: corr(a), [b]: corr(b) },
    timeMs: { [a]: time(a), [b]: time(b) },
    winnerId: null,
  };
  if (result.correct[a] !== result.correct[b]) {
    result.winnerId = result.correct[a] > result.correct[b] ? a : b;
  } else if (m.type !== 'arena' && result.timeMs[a] !== result.timeMs[b]) {
    result.winnerId = result.timeMs[a] < result.timeMs[b] ? a : b;
    result.decidedByTime = true;
  }
  m.state = 'finished';
  m.finishedAt = new Date().toISOString();
  m.result = result;

  if (m.type === 'arena') {
    result.points = {}; result.bonus = {};
    for (const pid of m.players) {
      const p = findPart(pid);
      if (!p) continue;
      const opp = m.players.find((x) => x !== pid);
      p.played++;
      p.correct += result.correct[pid];
      p.answered += m.questionIds.length;
      let gained = 0, bonus = 0;
      if (result.winnerId === pid) {
        p.wins++; p.streak++; gained = 2;
        if (p.streak % 3 === 0) { bonus = 1; p.bonuses++; }
      } else if (result.winnerId === null) {
        p.draws++; p.streak = 0; gained = 1;
      } else {
        p.losses++; p.streak = 0;
      }
      p.points += gained + bonus;
      result.points[pid] = gained + bonus;
      result.bonus[pid] = bonus;
      p.lastOpponentId = opp;
      p.lastMatchId = m.id;
      p.awaitingReady = true;
    }
  } else if (m.type === 'duel') {
    const d = findDuel(m.duelId);
    if (d) {
      d.state = result.winnerId ? 'finished' : 'draw';
      d.winnerId = result.winnerId;
      if (result.winnerId) {
        const w = findPart(result.winnerId);
        if (w) w.duelWins = (w.duelWins || 0) + 1;
      }
    }
  } else if (m.type === 'challenge') {
    finalizeChallenge(m, result);
  } else if (hooks[m.type] && hooks[m.type].finished) {
    hooks[m.type].finished(m, result);
  }
  touchMatch(m);
}

// Elo reytingi: kutilgan natija E = 1 / (1 + 10^((Rb − Ra) / 400)), yangi R = R + K·(S − E)
function finalizeChallenge(m, result) {
  const [a, b] = m.players;
  const score = (pid) => (result.winnerId === null ? 0.5 : result.winnerId === pid ? 1 : 0);
  result.ratingDelta = {}; result.ratingAfter = {}; result.coins = {};
  const ua = findUser(a), ub = findUser(b);
  if (m.rated && ua && ub) {
    const ea = 1 / (1 + Math.pow(10, (ub.rating - ua.rating) / 400));
    const da = Math.round(ELO_K * (score(a) - ea));
    ua.rating += da; ub.rating -= da;
    result.ratingDelta[a] = da; result.ratingDelta[b] = -da;
  }
  for (const pid of m.players) {
    const u = findUser(pid);
    if (!u) continue;
    const s = score(pid);
    // Reyting jadvalidagi G/D/M faqat reytingli o'yinlar; bot bilan mashq alohida sanaladi
    if (!m.rated) u.practice = (u.practice || 0) + 1;
    else if (s === 1) u.cw++; else if (s === 0.5) u.cd++; else u.cl++;
    const coins = m.rated ? (s === 1 ? 5 : s === 0.5 ? 2 : 1) : (s === 1 ? 2 : 1);
    u.coins += coins;
    users.touchStreak(u);
    result.coins[pid] = coins;
    result.ratingAfter[pid] = Math.round(u.rating);
    if (result.ratingDelta[pid] === undefined) result.ratingDelta[pid] = 0;
    u.lastOpponentId = m.players.find((x) => x !== pid);
    u.lastChallengeId = m.id;
    u.awaitingResult = true;
  }
}

function cancelMatch(m, reason) {
  m.state = 'cancelled';
  m.cancelReason = reason;
  m.finishedAt = new Date().toISOString();
  if (m.type === 'arena') {
    for (const pid of m.players) {
      const p = findPart(pid);
      if (!p) continue;
      p.lastMatchId = m.id;
      p.awaitingReady = true;
    }
  } else if (m.type === 'duel') {
    const d = findDuel(m.duelId);
    if (d) { d.state = 'waiting'; d.matchId = null; d.ready = {}; d.note = 'Oldingi urinish bekor qilindi: ' + reason; }
  } else if (hooks[m.type] && hooks[m.type].cancelled) {
    hooks[m.type].cancelled(m, reason);
  } else if (m.type === 'challenge') {
    for (const pid of m.players) {
      const u = findUser(pid);
      if (!u) continue;
      u.lastChallengeId = m.id;
      u.awaitingResult = true;
    }
  }
  store.save();
  touchMatch(m);
}

function touchMatch(m) {
  if (m.type === 'arena') m.players.forEach(notifyParticipant);
  else if (m.type === 'challenge') m.players.forEach(notifyUser);
  else if (hooks[m.type] && hooks[m.type].touched) hooks[m.type].touched(m);
  else if (m.duelId) notifyDuel(m.duelId);
  if (m.competitionId) notifyResults(m.competitionId);
}

// ---------- Duel ----------
function publicDuels(cid) {
  return db().duels.filter((d) => d.competitionId === cid).map((d) => publicDuel(d));
}

function publicDuel(d, withCodes = false) {
  const players = d.playerIds.map((pid) => {
    const p = findPart(pid) || {};
    return { id: pid, name: p.name || '—', school: p.school || '', online: isOnline(pid), ready: !!(d.ready || {})[pid] };
  });
  const out = { id: d.id, competitionId: d.competitionId, players, state: d.state, winnerId: d.winnerId || null, createdAt: d.createdAt, note: d.note || '' };
  if (withCodes) out.codes = d.codes;
  const m = d.matchId && findMatch(d.matchId);
  if (m) {
    out.match = {
      state: m.state, total: m.questionIds.length,
      progress: Object.fromEntries(m.players.map((pid) => [pid, {
        answered: m.progress[pid].answers.length,
        correct: m.progress[pid].answers.filter((a) => a.correct).length,
        timeMs: m.progress[pid].answers.reduce((s, a) => s + a.ms, 0),
      }])),
      result: m.result || null,
    };
  }
  return out;
}

function createDuel(cid, playerIds) {
  const c = findComp(cid);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  if (!Array.isArray(playerIds) || playerIds.length !== 2 || playerIds[0] === playerIds[1]) throw httpErr(400, 'Ikki xil ishtirokchini tanlang');
  for (const pid of playerIds) {
    const p = findPart(pid);
    if (!p || p.competitionId !== cid) throw httpErr(400, 'Ishtirokchi ushbu musobaqada topilmadi');
  }
  const used = new Set(db().duels.flatMap((d) => Object.values(d.codes)));
  const code = () => { let s; do { s = String(Math.floor(1000 + Math.random() * 9000)); } while (used.has(s)); used.add(s); return s; };
  const d = {
    id: store.id(), competitionId: cid, playerIds,
    codes: { [playerIds[0]]: code(), [playerIds[1]]: code() },
    state: 'waiting', ready: {}, matchId: null, winnerId: null, createdAt: new Date().toISOString(),
  };
  db().duels.push(d);
  store.save();
  notifyResults(cid);
  return d;
}

function duelPlayerByCode(d, code) {
  return d.playerIds.find((pid) => d.codes[pid] === String(code || '').trim());
}

function duelView(d, pid) {
  const view = { duel: publicDuel(d), you: pid || null };
  const m = d.matchId && findMatch(d.matchId);
  if (pid && m) view.match = matchView(m, pid);
  return view;
}

function notifyDuel(did) {
  const d = findDuel(did);
  const subs = duelStreams.get(did);
  if (d && subs) for (const s of subs) sse(s.res, 'duel', duelView(d, s.pid));
  if (d) notifyResults(d.competitionId);
}

function duelReady(d, pid) {
  if (d.state !== 'waiting') throw httpErr(400, 'Duel kutish holatida emas');
  if (activeMatchOf(pid)) throw httpErr(400, 'Avval joriy bellashuvni yakunlang');
  d.ready = d.ready || {};
  d.ready[pid] = true;
  d.note = '';
  if (d.playerIds.every((x) => d.ready[x] && isOnline(x))) {
    const c = findComp(d.competitionId);
    const m = createMatch(c, 'duel', d.playerIds.slice(), DUEL_QUESTIONS, { duelId: d.id });
    d.state = 'active';
    d.matchId = m.id;
  }
  store.save();
  notifyDuel(d.id);
}

function resetDuel(d) {
  const m = d.matchId && findMatch(d.matchId);
  if (m && m.state === 'active') { m.state = 'cancelled'; m.cancelReason = 'admin tomonidan'; }
  if (d.winnerId && d.state === 'finished') {
    const w = findPart(d.winnerId);
    if (w && w.duelWins > 0) w.duelWins--;
  }
  d.state = 'waiting'; d.ready = {}; d.matchId = null; d.winnerId = null; d.note = '';
  store.save();
  notifyDuel(d.id);
}

// ---------- 1v1 bellashuv (Challenge) ----------
const BOT_NAMES = ['Aziz', 'Madina', 'Jasur', 'Nilufar', 'Bekzod', 'Dilnoza', 'Sardor', 'Malika', 'Otabek', 'Zarina'];
const inChallengeQueue = (uid) => challengeQueue.some((q) => q.uid === uid);
function leaveChallengeQueue(uid) {
  const i = challengeQueue.findIndex((q) => q.uid === uid);
  if (i >= 0) { challengeQueue.splice(i, 1); broadcastLobby(); }
}

function challengeComp(subjectId) {
  return { id: null, subjectId, secondsPerQuestion: CHALLENGE_SECONDS };
}

function checkSubject(subjectId) {
  const n = db().questions.filter((q) => q.subjectId === subjectId).length;
  if (!db().subjects.some((s) => s.id === subjectId)) throw httpErr(400, 'Fanni tanlang');
  if (n < CHALLENGE_QUESTIONS) throw httpErr(400, `Bu fanda savollar yetarli emas (kamida ${CHALLENGE_QUESTIONS} ta kerak)`);
}

function challengeJoin(u, subjectId) {
  checkSubject(subjectId);
  if (activeMatchOf(u.id)) throw httpErr(400, 'Sizda tugallanmagan bellashuv bor');
  if (!isOnline(u.id)) throw httpErr(400, 'Ulanish yo‘q. Sahifani yangilang.');
  leaveChallengeQueue(u.id);
  u.awaitingResult = false;
  challengeQueue.push({ uid: u.id, subjectId, since: now() });
  matchmakeChallenges();
  broadcastLobby();
  notifyUser(u.id);
}

function challengeLeave(u) {
  leaveChallengeQueue(u.id);
  notifyUser(u.id);
}

// Raqib topilmasa — bot bilan mashq (reytingga ta'sir qilmaydi)
function challengeBot(u, subjectId) {
  checkSubject(subjectId);
  if (activeMatchOf(u.id)) throw httpErr(400, 'Sizda tugallanmagan bellashuv bor');
  leaveChallengeQueue(u.id);
  const bot = {
    id: 'bot_' + store.id(4), isBot: true,
    name: 'Bot ' + BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)],
    rating: Math.round(u.rating + (Math.random() * 120 - 60)),
  };
  bots.set(bot.id, bot);
  const skill = 0.45 + Math.random() * 0.3; // to'g'ri javob ehtimoli
  const plan = Array.from({ length: CHALLENGE_QUESTIONS }, () => ({
    delay: 2500 + Math.random() * (CHALLENGE_SECONDS * 1000 * 0.6),
    correct: Math.random() < skill,
  }));
  const m = createMatch(challengeComp(subjectId), 'challenge', [u.id, bot.id], CHALLENGE_QUESTIONS, {
    rated: false, bot: { id: bot.id, plan }, ratingsBefore: { [u.id]: u.rating, [bot.id]: bot.rating },
  });
  return m;
}

function matchmakeChallenges() {
  challengeQueue.sort((x, y) => x.since - y.since);
  for (let i = challengeQueue.length - 1; i >= 0; i--) {
    const q = challengeQueue[i];
    if (!findUser(q.uid) || !isOnline(q.uid) || activeMatchOf(q.uid)) challengeQueue.splice(i, 1);
  }
  let guard = 0;
  while (guard++ < 100) {
    let made = false;
    for (const A of challengeQueue) {
      const ua = findUser(A.uid);
      const waited = (now() - A.since) / 1000;
      const window = 150 + waited * 25; // kutgan sari reyting oralig'i kengayadi
      const cands = challengeQueue.filter((B) => B !== A && B.subjectId === A.subjectId)
        .map((B) => ({ B, u: findUser(B.uid) }))
        .filter((x) => Math.abs(x.u.rating - ua.rating) <= window)
        .filter((x) => x.u.id !== ua.lastOpponentId || waited > 8); // darhol revansh emas
      if (!cands.length) continue;
      cands.sort((x, y) => Math.abs(x.u.rating - ua.rating) - Math.abs(y.u.rating - ua.rating));
      const ub = cands[0].u;
      challengeQueue.splice(challengeQueue.indexOf(A), 1);
      challengeQueue.splice(challengeQueue.findIndex((x) => x.uid === ub.id), 1);
      createMatch(challengeComp(A.subjectId), 'challenge', [ua.id, ub.id], CHALLENGE_QUESTIONS, {
        rated: true, ratingsBefore: { [ua.id]: ua.rating, [ub.id]: ub.rating },
      });
      made = true;
      break;
    }
    if (!made) break;
  }
  broadcastLobby();
}

function botMoves() {
  const t = now();
  for (const m of activeMatches()) {
    if (m.state !== 'active' || m.type !== 'challenge' || !m.bot) continue;
    const pr = m.progress[m.bot.id];
    if (!pr || pr.index >= m.questionIds.length) continue;
    const step = m.bot.plan[pr.index];
    // odam javob berib bo'lgan bo'lsa, bot uni uzoq kuttirmaydi
    const humanDone = m.players.every((pid) => pid === m.bot.id || m.progress[pid].index >= m.questionIds.length);
    if (t < pr.sentAt + (humanDone ? Math.min(step.delay, 1500) : step.delay)) continue;
    const q = db().questions.find((x) => x.id === m.questionIds[pr.index]);
    const correctIndex = q ? m.perms[pr.index].indexOf(q.correct) : 0;
    const choice = step.correct ? correctIndex : (correctIndex + 1 + Math.floor(Math.random() * 3)) % 4;
    try { recordAnswer(m, m.bot.id, pr.index, choice); } catch (_) {}
  }
}

function waitingRoom() {
  return challengeQueue.map((q) => {
    const u = findUser(q.uid) || {};
    return { id: u.id, name: u.name, rating: Math.round(u.rating || 0), subjectId: q.subjectId, subjectName: subjectName(q.subjectId), waitingMs: now() - q.since };
  });
}

function recentChallenges(limit = 12) {
  const out = [];
  for (let i = db().matches.length - 1; i >= 0 && out.length < limit; i--) {
    const m = db().matches[i];
    if (m.type !== 'challenge' || m.state !== 'finished') continue;
    out.push({
      id: m.id, subjectName: subjectName(m.subjectId), rated: !!m.rated, finishedAt: m.finishedAt,
      players: m.players.map((pid) => ({
        id: pid, name: (m.names || {})[pid] || (findPlayer(pid) || {}).name || '—',
        correct: m.result.correct[pid], delta: m.result.ratingDelta ? m.result.ratingDelta[pid] : 0,
        isBot: String(pid).startsWith('bot_'),
      })),
      winnerId: m.result.winnerId,
    });
  }
  return out;
}

function userHistory(uid, limit = 20) {
  const out = [];
  for (let i = db().matches.length - 1; i >= 0 && out.length < limit; i--) {
    const m = db().matches[i];
    if (m.type !== 'challenge' || !m.players.includes(uid) || m.state === 'active') continue;
    const r = resultFor(m, uid);
    const opp = m.players.find((x) => x !== uid);
    out.push({ id: m.id, at: m.finishedAt, subjectName: subjectName(m.subjectId), opponent: (m.names || {})[opp] || '—', isBot: String(opp).startsWith('bot_'), ...r });
  }
  return out;
}

function userState(u) {
  const st = { user: users.publicUser(u), phase: 'idle', waiting: waitingRoom(), serverNow: now() };
  const active = activeMatchOf(u.id);
  const last = u.lastChallengeId && findMatch(u.lastChallengeId);
  if (active && active.type === 'challenge') {
    st.phase = 'match';
    st.match = matchView(active, u.id);
  } else if (u.awaitingResult && last && last.type === 'challenge' && last.state !== 'active') {
    st.phase = 'result';
    st.match = matchView(last, u.id);
  } else if (inChallengeQueue(u.id)) {
    const q = challengeQueue.find((x) => x.uid === u.id);
    st.phase = 'queue';
    st.queue = { subjectId: q.subjectId, subjectName: subjectName(q.subjectId), since: q.since };
  }
  return st;
}

function challengeDone(u) {
  u.awaitingResult = false;
  store.save();
  notifyUser(u.id);
}

function notifyUser(uid) {
  const subs = userStreams.get(uid);
  if (!subs || !subs.size) return;
  const u = findUser(uid);
  if (!u) return;
  const st = userState(u);
  for (const res of subs) sse(res, 'state', st);
}

let lobbyTimer = null;
function broadcastLobby() {
  if (lobbyTimer) return;
  lobbyTimer = setTimeout(() => {
    lobbyTimer = null;
    const waiting = waitingRoom();
    for (const [uid, subs] of userStreams) {
      const u = findUser(uid);
      if (!u || !subs.size) continue;
      if (activeMatchOf(uid)) continue; // bellashuvdagilarga kerak emas
      for (const res of subs) sse(res, 'lobby', { waiting });
    }
  }, 250);
}

function subscribeUser(req, res, u) {
  openSse(req, res);
  if (!userStreams.has(u.id)) userStreams.set(u.id, new Set());
  userStreams.get(u.id).add(res);
  addPresence(u.id);
  sse(res, 'state', userState(u));
  req.on('close', () => {
    userStreams.get(u.id)?.delete(res);
    dropPresence(u.id);
    if (!isOnline(u.id)) leaveChallengeQueue(u.id);
  });
}

// ---------- Ulanishlar ----------
function openSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 20000);
  req.on('close', () => clearInterval(ping));
}

function addPresence(pid) {
  presence.set(pid, (presence.get(pid) || 0) + 1);
  lastSeen.delete(pid);
}
function dropPresence(pid) {
  const n = (presence.get(pid) || 1) - 1;
  if (n <= 0) { presence.delete(pid); lastSeen.set(pid, now()); removeFromQueue(pid); } else presence.set(pid, n);
}

function subscribeParticipant(req, res, p) {
  openSse(req, res);
  if (!participantStreams.has(p.id)) participantStreams.set(p.id, new Set());
  participantStreams.get(p.id).add(res);
  addPresence(p.id);
  sse(res, 'state', participantState(p));
  notifyResults(p.competitionId);
  req.on('close', () => {
    participantStreams.get(p.id)?.delete(res);
    dropPresence(p.id);
    notifyResults(p.competitionId);
  });
}

function subscribeResults(req, res, cid) {
  openSse(req, res);
  if (!resultStreams.has(cid)) resultStreams.set(cid, new Set());
  resultStreams.get(cid).add(res);
  const c = findComp(cid);
  sse(res, 'results', { competition: publicComp(c), rows: leaderboard(cid), duels: publicDuels(cid) });
  req.on('close', () => resultStreams.get(cid)?.delete(res));
}

function subscribeDuel(req, res, d, pid) {
  openSse(req, res);
  if (!duelStreams.has(d.id)) duelStreams.set(d.id, new Set());
  const entry = { res, pid };
  duelStreams.get(d.id).add(entry);
  if (pid) addPresence(pid);
  sse(res, 'duel', duelView(d, pid));
  if (pid) notifyDuel(d.id);
  req.on('close', () => {
    duelStreams.get(d.id)?.delete(entry);
    if (pid) {
      dropPresence(pid);
      // shu ishtirokchining boshqa ochiq oynasi qolmagan bo'lsagina "tayyor" belgisini olib tashlaymiz
      const stillOpen = Array.from(duelStreams.get(d.id) || []).some((e) => e.pid === pid);
      if (d.ready && !stillOpen && d.state === 'waiting') delete d.ready[pid];
      notifyDuel(d.id);
    }
  });
}

// ---------- Har soniyalik tekshiruv ----------
function tick() {
  const t = now();
  for (const m of activeMatches()) {
    if (m.state !== 'active') continue;
    // uzilish
    const gone = m.players.find((pid) => !isOnline(pid) && lastSeen.has(pid) && t - lastSeen.get(pid) > DISCONNECT_MS);
    if (gone) {
      const p = findPart(gone);
      cancelMatch(m, `${p ? p.name : 'Ishtirokchi'} ulanishi uzildi — bellashuv hisobga olinmadi`);
      continue;
    }
    // vaqt tugashi
    for (const pid of m.players) {
      if (m.state !== 'active') break;
      const pr = m.progress[pid];
      if (pr.index < m.questionIds.length && t > pr.sentAt + m.secondsPerQuestion * 1000 + GRACE_MS) {
        try { recordAnswer(m, pid, pr.index, null, true); } catch (_) {}
      }
    }
  }
  for (const c of db().competitions) {
    const st = compStatus(c);
    if (lastStatus.get(c.id) !== st) {
      lastStatus.set(c.id, st);
      if (st !== 'active') queues.delete(c.id);
      db().participants.filter((p) => p.competitionId === c.id).forEach((p) => notifyParticipant(p.id));
      notifyResults(c.id);
    }
    if (st === 'active') matchmake(c.id);
  }
  botMoves();
  if (challengeQueue.length > 1) matchmakeChallenges();
}

function start() {
  for (const c of db().competitions) lastStatus.set(c.id, compStatus(c));
  for (const m of db().matches) if (m.state === 'active') activeSet.add(m);
  setInterval(tick, 1000);
}

function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function resetCompetition(cid) {
  const c = findComp(cid);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  queues.delete(cid);
  for (const m of activeMatches()) if (m.competitionId === cid) { m.state = 'cancelled'; m.cancelReason = 'musobaqa qayta boshlandi'; }
  const pids = new Set(db().participants.filter((p) => p.competitionId === cid).map((p) => p.id));
  db().participants = db().participants.filter((p) => p.competitionId !== cid);
  db().matches = db().matches.filter((m) => m.competitionId !== cid);
  db().duels = db().duels.filter((d) => d.competitionId !== cid);
  for (const pid of pids) {
    const subs = participantStreams.get(pid);
    if (subs) for (const res of subs) sse(res, 'kicked', { message: 'Musobaqa qayta boshlandi. Qaytadan ro‘yxatdan o‘ting.' });
  }
  store.save();
  notifyResults(cid);
}

function removeParticipant(pid) {
  const p = findPart(pid);
  if (!p) throw httpErr(404, 'Ishtirokchi topilmadi');
  const m = activeMatchOf(pid);
  if (m) cancelMatch(m, 'ishtirokchi admin tomonidan chiqarildi');
  removeFromQueue(pid);
  const subs = participantStreams.get(pid);
  if (subs) for (const res of subs) sse(res, 'kicked', { message: 'Siz admin tomonidan musobaqadan chiqarildingiz.' });
  db().participants = db().participants.filter((x) => x.id !== pid);
  db().duels = db().duels.filter((d) => !d.playerIds.includes(pid));
  store.save();
  notifyResults(p.competitionId);
}

function adminOverview(cid) {
  const c = findComp(cid);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  const active = activeMatches().filter((m) => m.competitionId === cid).map((m) => ({
    id: m.id, type: m.type,
    players: m.players.map((pid) => ({
      name: (findPart(pid) || {}).name, answered: m.progress[pid].answers.length,
      correct: m.progress[pid].answers.filter((a) => a.correct).length,
    })),
    total: m.questionIds.length,
  }));
  const finished = db().matches.filter((m) => m.competitionId === cid && m.type === 'arena' && m.state === 'finished').length;
  const cancelled = db().matches.filter((m) => m.competitionId === cid && m.state === 'cancelled').length;
  return {
    competition: publicComp(c), rows: leaderboard(cid), activeMatches: active,
    stats: { finished, cancelled, queue: (queues.get(cid) || []).length },
    ties: tieGroups(cid),
    duels: db().duels.filter((d) => d.competitionId === cid).map((d) => publicDuel(d, true)),
  };
}

module.exports = {
  compStatus, publicComp, leaderboard, join, ready, findByToken, findComp, findMatch, findDuel, findPart,
  recordAnswer, participantState, subscribeParticipant, subscribeResults, subscribeDuel, notifyParticipant, notifyResults,
  createDuel, duelReady, duelPlayerByCode, resetDuel, publicDuels, publicDuel, notifyDuel,
  resetCompetition, removeParticipant, adminOverview, httpErr, start, matchmake, activeMatchOf,
  // 1v1 bellashuv
  CHALLENGE_QUESTIONS, CHALLENGE_SECONDS, challengeJoin, challengeLeave, challengeBot, challengeDone,
  subscribeUser, userState, notifyUser, waitingRoom, recentChallenges, userHistory, subjectName,
  // turnir moduli uchun
  hooks, createMatch, matchView, sse, openSse, addPresence, dropPresence, isOnline,
};
