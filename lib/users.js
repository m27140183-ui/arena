// Foydalanuvchilar: mehmon (ism bilan) va Telegram Mini App orqali kirish, reyting, tangalar
const crypto = require('crypto');
const store = require('./store');
const events = require('./events');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const START_RATING = 1200;
const db = () => store.db;

function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const findUser = (id) => db().users.find((u) => u.id === id);
const findUserByToken = (t) => (t ? db().users.find((u) => u.token === String(t)) : undefined);

function cleanName(name) {
  name = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (name.length < 2) throw httpErr(400, 'Ism kamida 2 ta belgidan iborat bo‘lsin');
  return name;
}

function newUser(fields) {
  const u = {
    id: store.id(), token: store.id(16), name: 'Foydalanuvchi',
    tgId: null, tgUsername: '', photoUrl: '',
    rating: START_RATING, cw: 0, cd: 0, cl: 0, // bellashuv: g'alaba / durang / mag'lubiyat
    tests: 0, testCorrect: 0, testTotal: 0, coins: 0,
    seen: [], lastOpponentId: null, lastChallengeId: null, awaitingResult: false,
    createdAt: new Date().toISOString(), ...fields,
  };
  db().users.push(u);
  store.save();
  events.emit('user:new', u);
  return u;
}

function publicUser(u) {
  if (!u) return null;
  const played = u.cw + u.cd + u.cl;
  return {
    id: u.id, name: u.name, tgUsername: u.tgUsername || '', photoUrl: u.photoUrl || '', telegram: !!u.tgId,
    rating: Math.round(u.rating), cw: u.cw, cd: u.cd, cl: u.cl, played, practice: u.practice || 0,
    tests: u.tests, testCorrect: u.testCorrect, testTotal: u.testTotal, coins: u.coins,
    rank: played ? db().users.filter((x) => x.cw + x.cd + x.cl > 0 && x.rating > u.rating).length + 1 : null,
  };
}

function guestLogin(name) {
  return newUser({ name: cleanName(name) });
}

// Telegram WebApp initData tekshiruvi: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
function verifyInitData(initData, botToken = BOT_TOKEN, maxAgeSec = 24 * 3600) {
  if (!botToken) throw httpErr(503, 'Telegram orqali kirish sozlanmagan (BOT_TOKEN yo‘q)');
  const params = new URLSearchParams(String(initData || ''));
  const hash = params.get('hash');
  if (!hash) throw httpErr(401, 'Telegram ma’lumotlari topilmadi');
  params.delete('hash');
  const check = Array.from(params.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(check).digest('hex');
  const a = Buffer.from(calc, 'hex'); const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw httpErr(401, 'Telegram ma’lumotlari tasdiqlanmadi');
  const authDate = Number(params.get('auth_date') || 0);
  if (maxAgeSec && (!authDate || Date.now() / 1000 - authDate > maxAgeSec)) throw httpErr(401, 'Telegram sessiyasi eskirgan. Mini ilovani qayta oching.');
  let user;
  try { user = JSON.parse(params.get('user') || 'null'); } catch (_) { user = null; }
  if (!user || !user.id) throw httpErr(401, 'Telegram foydalanuvchisi topilmadi');
  return user;
}

function telegramLogin(initData) {
  const tu = verifyInitData(initData);
  const name = [tu.first_name, tu.last_name].filter(Boolean).join(' ').trim().slice(0, 40) || tu.username || 'Telegram';
  let u = db().users.find((x) => x.tgId === tu.id);
  if (!u) u = newUser({ tgId: tu.id, name });
  u.tgUsername = tu.username || '';
  u.photoUrl = tu.photo_url || '';
  if (!u.customName) u.name = name.length >= 2 ? name : u.name;
  store.save();
  return u;
}

function rename(u, name) {
  u.name = cleanName(name);
  u.customName = true;
  store.save();
  return u;
}

function ratingList(limit = 100) {
  return db().users
    .filter((u) => u.cw + u.cd + u.cl > 0)
    .sort((a, b) => b.rating - a.rating || b.cw - a.cw)
    .slice(0, limit)
    .map((u, i) => ({ ...publicUser(u), rank: i + 1 }));
}

module.exports = {
  START_RATING, findUser, findUserByToken, publicUser, guestLogin, telegramLogin, verifyInitData, rename, ratingList,
};
