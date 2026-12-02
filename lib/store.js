// Ma'lumotlar ombori: hamma narsa xotirada turadi, fonda saqlanadi.
//  - DATABASE_URL berilgan bo'lsa → Neon Postgres (app_state jadvali, har bir bo'lim alohida qatorda)
//  - aks holda → JSON-fayl (DATA_DIR/db.json), avvalgidek
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const seed = require('./seed-data');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const DATABASE_URL = process.env.DATABASE_URL || '';
const mode = DATABASE_URL ? 'postgres' : 'file';

const id = (n = 8) => crypto.randomBytes(n).toString('hex');

function emptyDb() {
  return {
    subjects: [],      // {id, name, createdAt}
    questions: [],     // {id, subjectId, text, options[4], correct, createdAt}
    competitions: [],  // {id, name, subjectId, startAt, endAt, questionsPerMatch, secondsPerQuestion, status, createdAt}
    participants: [],  // {id, token, competitionId, name, school, played, wins, draws, losses, points, streak, bonuses, correct, answered, duelWins, joinedAt}
    matches: [],       // {id, competitionId, type, players[2], questionIds, state, result, createdAt, finishedAt, ...}
    duels: [],         // {id, competitionId, playerIds[2], codes{}, state, matchId, winnerId, createdAt}
    users: [],         // {id, token, name, tgId, rating, cw, cd, cl, tests, coins, ...} — 1v1 bellashuv va testlar uchun
    tests: [],         // {id, userId, subjectId, questionIds, perms, answers, startedAt, deadline, submittedAt, correct}
    botAdmins: [],     // Telegram adminlar: {tgId, name, username, role: 'owner'|'admin', notify, report, addedAt}
    adminRequests: [], // adminlik so'rovlari: {tgId, name, username, at}
    meta: {},          // {lastReportDay}
    tournaments: [],   // {id, name, subjectId, maxPlayers, state, players[], rounds[][], championId, ...} — pley-off turniri
    crosswords: [],    // foydalanuvchilar yaratgan krossvordlar: {id, title, authorId, authorName, rows, cols, entries[], solvedBy[], createdAt}
  };
}

function seedDb(db) {
  const now = new Date().toISOString();
  for (const s of seed.subjects) {
    const subj = { id: id(), name: s.name, createdAt: now };
    db.subjects.push(subj);
    for (const [text, options, correct] of s.questions) {
      db.questions.push({ id: id(), subjectId: subj.id, text, options, correct, createdAt: now });
    }
  }
  return db;
}

// Server qayta ishga tushganda tugallanmagan bellashuvlar bekor qilinadi
function resetActive(db) {
  for (const m of db.matches) {
    if (m.state === 'active') { m.state = 'cancelled'; m.cancelReason = 'server qayta ishga tushdi'; }
  }
  for (const d of db.duels) {
    if (d.state === 'active') { d.state = 'waiting'; d.matchId = null; d.ready = {}; }
  }
}

function readFileDb() {
  if (!fs.existsSync(DB_FILE)) return null;
  try {
    return Object.assign(emptyDb(), JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (e) {
    console.error('db.json o‘qilmadi, zaxira nusxa olinib yangisi yaratiladi:', e.message);
    fs.copyFileSync(DB_FILE, DB_FILE + '.broken-' + Date.now());
    return null;
  }
}

let db;

// ---------- JSON-fayl ----------
function fileLoad() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  db = readFileDb() || seedDb(emptyDb());
  resetActive(db);
  fileSave();
  return db;
}
function fileSave() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}

// ---------- Postgres (Neon) ----------
// Uzoq ishlaydigan Node server uchun node-postgres Pool + pooled DATABASE_URL.
let pool = null;
const lastSaved = {};          // bo'lim → oxirgi saqlangan JSON (faqat o'zgarganlari yoziladi)
let chain = Promise.resolve(); // yozuvlar ketma-ket bajariladi

async function pgLoad() {
  const { Pool } = require('pg');
  // Neon sertifikati to'liq tekshiriladi (pg'ning hozirgi xatti-harakati; kelgusi versiya ogohlantirishini o'chiradi)
  const url = DATABASE_URL.replace(/([?&]sslmode=)(prefer|require|verify-ca)\b/, '$1verify-full');
  pool = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
  pool.on('error', (e) => console.error('Postgres ulanishida xato:', e.message));
  await pool.query(`create table if not exists app_state (
    key text primary key,
    data jsonb not null,
    updated_at timestamptz not null default now()
  )`);
  const { rows } = await pool.query('select key, data from app_state');
  if (rows.length) {
    db = emptyDb();
    for (const r of rows) db[r.key] = r.data;
    console.log('  Ma’lumotlar Postgres’dan yuklandi');
  } else {
    // Birinchi ishga tushish: mavjud db.json bo'lsa — ko'chiriladi, aks holda boshlang'ich ma'lumot
    const fromFile = readFileDb();
    db = fromFile || seedDb(emptyDb());
    console.log(fromFile ? `  ${DB_FILE} Postgres’ga ko‘chirildi` : '  Postgres bo‘sh edi — boshlang‘ich ma’lumot yozildi');
  }
  resetActive(db);
  await pgFlush();
  return db;
}

function pgFlush() {
  chain = chain.then(async () => {
    const keys = [], datas = [];
    for (const k of Object.keys(db)) {
      const s = JSON.stringify(db[k]);
      if (s !== lastSaved[k]) { keys.push(k); datas.push(s); }
    }
    if (!keys.length) return;
    await pool.query(
      `insert into app_state (key, data, updated_at)
       select k, d::jsonb, now() from unnest($1::text[], $2::text[]) as t(k, d)
       on conflict (key) do update set data = excluded.data, updated_at = now()`,
      [keys, datas],
    );
    keys.forEach((k, i) => { lastSaved[k] = datas[i]; });
  }).catch((e) => {
    console.error('Postgres’ga saqlab bo‘lmadi, 5 soniyadan keyin qayta uriniladi:', e.message);
    setTimeout(save, 5000);
  });
  return chain;
}

// ---------- Umumiy ----------
function load() {
  return mode === 'postgres' ? pgLoad() : fileLoad();
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, mode === 'postgres' ? 1000 : 400);
}
function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  return mode === 'postgres' ? pgFlush() : fileSave();
}
async function close() {
  await saveNow();
  if (pool) await pool.end();
}

module.exports = { load, save, saveNow, close, id, mode, get db() { return db; } };
