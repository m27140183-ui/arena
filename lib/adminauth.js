// Veb admin panel sessiyalari (parol bilan kirish yoki Telegram botdan bir martalik havola)
const crypto = require('crypto');

const tokens = new Map(); // token -> amal qilish muddati (ms)
const TTL = 12 * 3600 * 1000;

function issue(ttl = TTL) {
  const t = crypto.randomBytes(24).toString('hex');
  tokens.set(t, Date.now() + ttl);
  for (const [k, exp] of tokens) if (exp < Date.now()) tokens.delete(k);
  return t;
}
function valid(t) {
  const exp = t && tokens.get(t);
  return !!exp && exp > Date.now();
}

module.exports = { issue, valid };
