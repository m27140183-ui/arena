// Mustaqil testlar: fan tanlanadi, N ta savol, umumiy vaqt. Javoblar faqat topshirilgandan keyin ochiladi.
const store = require('./store');
const users = require('./users');

const SECONDS_PER_QUESTION = 45;
const GRACE_MS = 15000;
const COUNTS = [5, 10, 15, 20, 30];
const db = () => store.db;
const now = () => Date.now();

function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const findTest = (id) => db().tests.find((t) => t.id === id);
const qById = (id) => db().questions.find((q) => q.id === id);
const subjectName = (id) => (db().subjects.find((s) => s.id === id) || {}).name || '—';

function start(u, subjectId, count) {
  if (!db().subjects.some((s) => s.id === subjectId)) throw httpErr(400, 'Fanni tanlang');
  count = Number(count) || 10;
  if (!COUNTS.includes(count)) throw httpErr(400, 'Savollar soni noto‘g‘ri');
  const pool = db().questions.filter((q) => q.subjectId === subjectId);
  if (!pool.length) throw httpErr(400, 'Bu fanda savollar yo‘q');
  // Avval ko'rilmagan savollar
  const seen = new Set(u.seen || []);
  const fresh = shuffle(pool.filter((q) => !seen.has(q.id)));
  const old = shuffle(pool.filter((q) => seen.has(q.id)));
  const questionIds = fresh.concat(old).slice(0, count).map((q) => q.id);
  // Tugallanmagan eski testlarni yopamiz
  for (const t of db().tests) if (t.userId === u.id && !t.submittedAt) grade(t, u);
  const t = {
    id: store.id(), userId: u.id, subjectId, questionIds,
    perms: questionIds.map(() => shuffle([0, 1, 2, 3])),
    answers: questionIds.map(() => null),
    startedAt: now(), deadline: now() + questionIds.length * SECONDS_PER_QUESTION * 1000,
    submittedAt: null, correct: 0,
  };
  db().tests.push(t);
  u.seen = Array.from(new Set([...(u.seen || []), ...questionIds])).slice(-600);
  store.save();
  return view(t, u);
}

function own(u, id) {
  const t = findTest(id);
  if (!t || t.userId !== u.id) throw httpErr(404, 'Test topilmadi');
  // vaqti o'tib ketgan testni avtomatik yakunlaymiz
  if (!t.submittedAt && now() > t.deadline + GRACE_MS) grade(t, u);
  return t;
}

function view(t) {
  const base = {
    id: t.id, subjectId: t.subjectId, subjectName: subjectName(t.subjectId), total: t.questionIds.length,
    startedAt: t.startedAt, deadline: t.deadline, serverNow: now(), submitted: !!t.submittedAt,
  };
  if (!t.submittedAt) {
    base.questions = t.questionIds.map((id, i) => {
      const q = qById(id);
      return { text: q ? q.text : '(savol o‘chirilgan)', options: q ? t.perms[i].map((k) => q.options[k]) : ['—', '—', '—', '—'] };
    });
    base.answers = t.answers;
    return base;
  }
  base.correct = t.correct;
  base.timeMs = t.submittedAt - t.startedAt;
  base.coins = t.coins || 0;
  base.review = t.questionIds.map((id, i) => {
    const q = qById(id);
    const correctIndex = q ? t.perms[i].indexOf(q.correct) : -1;
    return {
      text: q ? q.text : '(savol o‘chirilgan)',
      options: q ? t.perms[i].map((k) => q.options[k]) : ['—', '—', '—', '—'],
      choice: t.answers[i], correctIndex, correct: t.answers[i] !== null && t.answers[i] === correctIndex,
    };
  });
  return base;
}

function saveAnswer(u, id, index, choice) {
  const t = own(u, id);
  if (t.submittedAt) throw httpErr(400, 'Test allaqachon topshirilgan');
  if (now() > t.deadline + GRACE_MS) throw httpErr(400, 'Vaqt tugagan');
  index = Number(index);
  if (!Number.isInteger(index) || index < 0 || index >= t.questionIds.length) throw httpErr(400, 'Savol raqami noto‘g‘ri');
  t.answers[index] = choice === null || choice === undefined ? null : Number(choice);
  if (t.answers[index] !== null && !(t.answers[index] >= 0 && t.answers[index] <= 3)) t.answers[index] = null;
  store.save();
  return { ok: true };
}

function grade(t, u) {
  if (t.submittedAt) return;
  t.submittedAt = Math.min(now(), t.deadline);
  t.correct = t.questionIds.reduce((s, id, i) => {
    const q = qById(id);
    return s + (q && t.answers[i] !== null && t.perms[i][t.answers[i]] === q.correct ? 1 : 0);
  }, 0);
  t.coins = t.correct; // har bir to'g'ri javob uchun 1 tanga
  if (u) {
    u.tests++; u.testCorrect += t.correct; u.testTotal += t.questionIds.length; u.coins += t.coins;
    users.touchStreak(u);
  }
  store.save();
}

function submit(u, id, answers) {
  const t = own(u, id);
  if (!t.submittedAt) {
    if (Array.isArray(answers) && now() <= t.deadline + GRACE_MS) {
      answers.slice(0, t.questionIds.length).forEach((a, i) => {
        const n = a === null || a === undefined ? null : Number(a);
        t.answers[i] = n !== null && n >= 0 && n <= 3 ? n : null;
      });
    }
    grade(t, u);
  }
  return view(t);
}

function get(u, id) { return view(own(u, id)); }

function history(u, limit = 20) {
  return db().tests.filter((t) => t.userId === u.id).slice(-limit).reverse().map((t) => ({
    id: t.id, subjectName: subjectName(t.subjectId), total: t.questionIds.length,
    correct: t.submittedAt ? t.correct : null, submitted: !!t.submittedAt, startedAt: t.startedAt,
    timeMs: t.submittedAt ? t.submittedAt - t.startedAt : null,
  }));
}

module.exports = { start, get, saveAnswer, submit, history, COUNTS, SECONDS_PER_QUESTION };
