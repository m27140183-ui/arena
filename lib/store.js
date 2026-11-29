// JSON-faylga asoslangan oddiy ma'lumotlar ombori (tashqi kutubxonalarsiz)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const seed = require('./seed-data');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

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

let db;
function load() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try {
      db = Object.assign(emptyDb(), JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
    } catch (e) {
      console.error('db.json o‘qilmadi, zaxira nusxa olinib yangisi yaratiladi:', e.message);
      fs.copyFileSync(DB_FILE, DB_FILE + '.broken-' + Date.now());
      db = seedDb(emptyDb());
    }
  } else {
    db = seedDb(emptyDb());
  }
  // Server qayta ishga tushganda tugallanmagan bellashuvlar bekor qilinadi
  for (const m of db.matches) {
    if (m.state === 'active') { m.state = 'cancelled'; m.cancelReason = 'server qayta ishga tushdi'; }
  }
  for (const d of db.duels) {
    if (d.state === 'active') { d.state = 'waiting'; d.matchId = null; d.ready = {}; }
  }
  saveNow();
  return db;
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, 400);
}
function saveNow() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}

module.exports = { load, save, saveNow, id, get db() { return db; } };
