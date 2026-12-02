// Foydalanuvchilar yaratgan krossvordlar: ro'yxat, yaratish, yechish (tanga), o'chirish
const store = require('./store');
const users = require('./users');

const db = () => { if (!store.db.crosswords) store.db.crosswords = []; return store.db.crosswords; };
const MAX_SIZE = 25;
const MAX_PER_USER = 50;

function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Javob: faqat harflar, katta harf bilan (o‘/g‘ dagi tutuq belgisi tashlab yuboriladi)
const normAnswer = (s) => String(s || '').normalize('NFC').toUpperCase().replace(/[^\p{L}]/gu, '');
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

function summary(x, user) {
  return {
    id: x.id, title: x.title, authorId: x.authorId, authorName: x.authorName,
    words: x.entries.length, rows: x.rows, cols: x.cols, createdAt: x.createdAt,
    solved: (x.solvedBy || []).length,
    mine: !!(user && x.authorId === user.id),
    done: !!(user && (x.solvedBy || []).includes(user.id)),
  };
}

function find(id) {
  const x = db().find((c) => c.id === id);
  if (!x) throw httpErr(404, 'Krossvord topilmadi');
  return x;
}

function list(user) {
  return db().slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100).map((x) => summary(x, user));
}

function get(id, user) {
  const x = find(id);
  return { ...summary(x, user), entries: x.entries.map(({ answer, clue, row, col, dir }) => ({ answer, clue, row, col, dir })) };
}

function create(user, b = {}) {
  const title = clean(b.title, 60);
  if (title.length < 3) throw httpErr(400, 'Krossvord nomi kamida 3 ta belgidan iborat bo‘lsin');
  const raw = Array.isArray(b.entries) ? b.entries : [];
  if (raw.length < 3 || raw.length > 30) throw httpErr(400, 'Krossvordda 3 tadan 30 tagacha so‘z bo‘lishi kerak');
  if (db().filter((x) => x.authorId === user.id).length >= MAX_PER_USER) throw httpErr(400, 'Siz juda ko‘p krossvord yaratgansiz — eskilarini o‘chiring');

  const cells = new Map();
  const seen = new Set();
  let rows = 0, cols = 0;
  const entries = raw.map((e) => {
    const answer = normAnswer(e.answer);
    const clue = clean(e.clue, 150);
    const row = Number(e.row), col = Number(e.col);
    const dir = e.dir === 'd' ? 'd' : 'a';
    if (answer.length < 2 || answer.length > 20) throw httpErr(400, 'Har bir so‘z 2–20 harfdan iborat bo‘lsin');
    if (clue.length < 2) throw httpErr(400, `“${answer}” so‘zi uchun savol yozing`);
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) throw httpErr(400, 'Joylashuv noto‘g‘ri');
    const startKey = `${row},${col},${dir}`;
    if (seen.has(startKey)) throw httpErr(400, 'Ikki so‘z bir joyda boshlanib qolgan');
    seen.add(startKey);
    for (let i = 0; i < answer.length; i++) {
      const r = row + (dir === 'd' ? i : 0), c = col + (dir === 'a' ? i : 0);
      const k = r + ',' + c;
      const prev = cells.get(k);
      if (prev && prev !== answer[i]) throw httpErr(400, `“${answer}” so‘zi boshqa so‘z bilan to‘qnashadi`);
      cells.set(k, answer[i]);
      rows = Math.max(rows, r + 1); cols = Math.max(cols, c + 1);
    }
    return { answer, clue, row, col, dir };
  });
  if (rows > MAX_SIZE || cols > MAX_SIZE) throw httpErr(400, 'Krossvord juda katta bo‘lib ketdi');

  const x = {
    id: store.id(6), title, authorId: user.id, authorName: user.name,
    rows, cols, entries, solvedBy: [], createdAt: new Date().toISOString(),
  };
  db().push(x);
  store.save();
  return get(x.id, user);
}

// Birinchi marta yechilganda tanga beriladi (o'z krossvordi uchun emas)
function solved(user, id) {
  const x = find(id);
  if (!x.solvedBy) x.solvedBy = [];
  if (x.authorId === user.id || x.solvedBy.includes(user.id)) {
    return { user: users.publicUser(user), coins: 0, first: false };
  }
  x.solvedBy.push(user.id);
  const r = users.recordGame(user, { game: 'crossword', outcome: 'win' });
  return { ...r, first: true };
}

function remove(user, id) {
  const x = find(id);
  if (x.authorId !== user.id) throw httpErr(403, 'Faqat muallif o‘chira oladi');
  db().splice(db().indexOf(x), 1);
  store.save();
  return { ok: true };
}

module.exports = { list, get, create, solved, remove, normAnswer };
