// Foydalanuvchilar: mehmon (ism bilan) va Telegram Mini App orqali kirish, reyting, tangalar
const crypto = require('crypto');
const store = require('./store');
const events = require('./events');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const START_RATING = 1200;
const TZ_OFFSET_MS = 5 * 3600 * 1000; // Toshkent vaqti (UTC+5)
const db = () => store.db;

function dayKey(ts = Date.now()) {
  return new Date(ts + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

function activeStreak(u) {
  if (!u || !u.lastActiveDay) return 0;
  const today = dayKey();
  const yesterday = dayKey(Date.now() - 86400000);
  if (u.lastActiveDay === today || u.lastActiveDay === yesterday) return u.streak || 0;
  return 0;
}

function touchStreak(u) {
  if (!u || u.isBot) return 0;
  const today = dayKey();
  const yesterday = dayKey(Date.now() - 86400000);
  if (!Array.isArray(u.activeDays)) u.activeDays = [];
  if (u.lastActiveDay === today) {
    if (!u.activeDays.includes(today)) {
      u.activeDays.push(today);
      if (u.activeDays.length > 90) u.activeDays = u.activeDays.slice(-90);
      store.save();
    }
    return u.streak || 1;
  }
  u.streak = u.lastActiveDay === yesterday ? (u.streak || 0) + 1 : 1;
  u.lastActiveDay = today;
  if (u.streak > (u.bestStreak || 0)) u.bestStreak = u.streak;
  if (!u.activeDays.includes(today)) u.activeDays.push(today);
  if (u.activeDays.length > 90) u.activeDays = u.activeDays.slice(-90);
  store.save();
  return u.streak;
}

const SOCIAL_KEYS = ['instagram', 'telegram', 'youtube', 'tiktok', 'website', 'bio'];
const emptySocials = () => ({ instagram: '', telegram: '', youtube: '', tiktok: '', website: '', bio: '' });

function cleanSocial(val, kind) {
  let s = String(val || '').trim().slice(0, 200);
  if (!s) return '';
  if (kind === 'instagram') {
    s = s.replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@+/, '');
    return s.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 40);
  }
  if (kind === 'telegram') {
    s = s.replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i, '').replace(/[/?#].*$/, '').replace(/^@+/, '');
    return s.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40);
  }
  if (kind === 'tiktok') {
    s = s.replace(/^(https?:\/\/)?(www\.|m\.)?tiktok\.com\//i, '').replace(/^@+/, '').replace(/[/?#].*$/, '');
    return s.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 40);
  }
  if (kind === 'youtube') {
    // "@kanal", "youtube.com/@kanal" yoki "youtube.com/channel/ID" → "kanal" yoki "channel/ID"
    s = s.replace(/^(https?:\/\/)?(www\.|m\.)?youtube\.com\//i, '').replace(/[?#].*$/, '').replace(/^@+/, '');
    const m = s.match(/^(channel|c|user)\/([A-Za-z0-9_.-]+)/);
    if (m) return `${m[1]}/${m[2]}`.slice(0, 60);
    return s.replace(/\/.*$/, '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40);
  }
  if (kind === 'website') {
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return '';
      return u.href.slice(0, 200);
    } catch (_) { return ''; }
  }
  return s.replace(/\s+/g, ' ').slice(0, 140);
}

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
  const today = dayKey();
  const u = {
    id: store.id(), token: store.id(16), name: 'Foydalanuvchi',
    tgId: null, tgUsername: '', photoUrl: '',
    rating: START_RATING, cw: 0, cd: 0, cl: 0, // bellashuv: g'alaba / durang / mag'lubiyat
    tests: 0, testCorrect: 0, testTotal: 0, coins: 0,
    streak: 1, bestStreak: 1, lastActiveDay: today, activeDays: [today],
    socials: emptySocials(),
    chessRating: START_RATING, chessWins: 0, chessDraws: 0, chessLosses: 0,
    gamePlayed: 0, gameWins: 0,
    seen: [], lastOpponentId: null, lastChallengeId: null, awaitingResult: false,
    createdAt: new Date().toISOString(), ...fields,
  };
  db().users.push(u);
  store.save();
  events.emit('user:new', u);
  return u;
}

function duelRankOf(u) {
  const played = (u.cw || 0) + (u.cd || 0) + (u.cl || 0);
  if (!played) return null;
  return db().users.filter((x) => (x.cw + x.cd + x.cl > 0) && (x.rating > u.rating || (x.rating === u.rating && x.cw > u.cw))).length + 1;
}

function publicUser(u) {
  if (!u) return null;
  const played = (u.cw || 0) + (u.cd || 0) + (u.cl || 0);
  const socials = u.socials || {};
  const tgHandle = socials.telegram || u.tgUsername || '';
  const chessPlayed = (u.chessWins || 0) + (u.chessDraws || 0) + (u.chessLosses || 0);
  return {
    id: u.id, name: u.name, tgId: u.tgId || null, tgUsername: u.tgUsername || '', photoUrl: u.photoUrl || '', telegram: !!u.tgId,
    rating: Math.round(u.rating), cw: u.cw, cd: u.cd, cl: u.cl, played, practice: u.practice || 0,
    tests: u.tests, testCorrect: u.testCorrect, testTotal: u.testTotal, coins: u.coins,
    streak: activeStreak(u), bestStreak: u.bestStreak || 0, activeDays: Array.isArray(u.activeDays) ? u.activeDays : [],
    socials: { ...emptySocials(), ...socials, telegram: tgHandle },
    chessRating: Math.round(u.chessRating || START_RATING), chessPlayed,
    chessWins: u.chessWins || 0, chessDraws: u.chessDraws || 0, chessLosses: u.chessLosses || 0,
    gamePlayed: u.gamePlayed || 0, gameWins: u.gameWins || 0,
    rank: duelRankOf(u),
    createdAt: u.createdAt,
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
  touchStreak(u);
  store.save();
  return u;
}

function rename(u, name) {
  u.name = cleanName(name);
  u.customName = true;
  store.save();
  return u;
}

function updateSocials(u, data = {}) {
  u.socials = { ...emptySocials(), ...(u.socials || {}) };
  for (const k of SOCIAL_KEYS) if (data[k] !== undefined) u.socials[k] = cleanSocial(data[k], k);
  store.save();
  return u;
}

function recordGame(u, { game = 'chess', outcome = 'win', level = 'medium' } = {}) {
  touchStreak(u);
  u.gamePlayed = (u.gamePlayed || 0) + 1;
  if (outcome === 'win') u.gameWins = (u.gameWins || 0) + 1;
  let coins = 0;
  let ratingDelta = 0;
  if (game === 'chess') {
    if (u.chessRating == null) u.chessRating = START_RATING;
    const lvlBonus = level === 'hard' ? 24 : level === 'medium' ? 14 : 8;
    if (outcome === 'win') {
      u.chessWins = (u.chessWins || 0) + 1;
      ratingDelta = lvlBonus;
      coins = level === 'hard' ? 10 : level === 'medium' ? 6 : 4;
    } else if (outcome === 'draw') {
      u.chessDraws = (u.chessDraws || 0) + 1;
      ratingDelta = 2;
      coins = 2;
    } else {
      u.chessLosses = (u.chessLosses || 0) + 1;
      ratingDelta = -Math.max(4, Math.round(lvlBonus / 2));
    }
    u.chessRating = Math.max(400, (u.chessRating || START_RATING) + ratingDelta);
  } else {
    if (outcome === 'win') coins = 3;
  }
  u.coins = (u.coins || 0) + coins;
  store.save();
  return { user: publicUser(u), coins, ratingDelta };
}

function ratingList(limit = 100) {
  return db().users
    .filter((u) => u.cw + u.cd + u.cl > 0)
    .sort((a, b) => b.rating - a.rating || b.cw - a.cw)
    .slice(0, limit)
    .map((u, i) => ({ ...publicUser(u), rank: i + 1 }));
}

function chessRatingList(limit = 100) {
  return db().users
    .filter((u) => (u.chessWins || 0) + (u.chessDraws || 0) + (u.chessLosses || 0) > 0)
    .sort((a, b) => (b.chessRating || START_RATING) - (a.chessRating || START_RATING) || (b.chessWins || 0) - (a.chessWins || 0))
    .slice(0, limit)
    .map((u, i) => ({ ...publicUser(u), chessRank: i + 1 }));
}

function listUsers({ q = '', sort = 'rating', limit = 100 } = {}) {
  const query = String(q || '').trim().toLowerCase().replace(/^@/, '');
  let list = db().users.slice();
  if (query) {
    list = list.filter((u) =>
      String(u.name || '').toLowerCase().includes(query) ||
      String(u.tgUsername || '').toLowerCase().includes(query) ||
      String((u.socials && u.socials.telegram) || '').toLowerCase().includes(query) ||
      String((u.socials && u.socials.instagram) || '').toLowerCase().includes(query) ||
      String(u.id || '').toLowerCase().includes(query) ||
      (u.tgId && String(u.tgId).includes(query))
    );
  }
  if (sort === 'coins') list.sort((a, b) => (b.coins || 0) - (a.coins || 0) || b.rating - a.rating);
  else if (sort === 'streak') list.sort((a, b) => activeStreak(b) - activeStreak(a) || (b.bestStreak || 0) - (a.bestStreak || 0) || b.coins - a.coins);
  else if (sort === 'new') list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  else list.sort((a, b) => b.rating - a.rating || b.cw - a.cw || (b.coins || 0) - (a.coins || 0));
  return list.slice(0, limit).map((u) => publicUser(u));
}

module.exports = {
  START_RATING, findUser, findUserByToken, publicUser, guestLogin, telegramLogin,
  verifyInitData, rename, updateSocials, recordGame, ratingList, chessRatingList, listUsers, touchStreak,
};
