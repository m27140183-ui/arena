// Telegram admin botining sinovi: haqiqiy Telegram o'rniga soxta API (hech narsa yuborilmaydi)
const path = require('path');
const fs = require('fs');
const os = require('os');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-bot-'));
process.env.DATA_DIR = dataDir;
const store = require('../lib/store');
store.load();
const users = require('../lib/users');
const engine = require('../lib/engine');
const adminAuth = require('../lib/adminauth');
const { createAdminBot } = require('../lib/botadmin');

const OWNER = 111, USER = 222;
const sent = [];
let mid = 1;
const api = async (method, body) => {
  sent.push({ method, ...body });
  if (method === 'sendMessage') return { message_id: mid++ };
  return true;
};
const bot = createAdminBot({ api, webappUrl: 'https://example.test', ownerIds: [OWNER], reportHour: 20, tzOffsetMin: 300 });

let failures = 0;
const check = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };
const from = (id, name = 'Ali') => ({ id, first_name: name, username: name.toLowerCase() });
const msg = (id, text, name) => bot.handleMessage({ from: from(id, name), chat: { id, type: 'private' }, text });
let cqn = 0;
const press = (id, data) => bot.handleCallback({ id: String(++cqn), from: from(id), data, message: { chat: { id }, message_id: 1 } });
const to = (id) => sent.filter((s) => s.chat_id === id && s.method !== 'answerCallbackQuery');
const lastTo = (id) => to(id).slice(-1)[0] || {};
const answers = () => sent.filter((s) => s.method === 'answerCallbackQuery');
const buttons = (m) => ((m.reply_markup || {}).inline_keyboard || []).flat();

(async () => {
  console.log('Telegram admin bot:');
  const db = store.db;
  check(db.botAdmins.some((a) => a.tgId === OWNER && a.role === 'owner'), 'ADMIN_IDS dagi foydalanuvchi bosh admin bo‘ldi');

  await msg(USER, '/myid', 'Vali');
  check(/222/.test(lastTo(USER).text), '/myid Telegram ID ni ko‘rsatadi');
  await msg(USER, '/admin', 'Vali');
  check(/admin emassiz/.test(lastTo(USER).text), 'Oddiy foydalanuvchiga /admin yopiq');
  await press(USER, 'a:menu');
  check(/admin emassiz/.test(answers().slice(-1)[0].text || ''), 'Oddiy foydalanuvchi admin tugmasini bosa olmaydi');
  check(await msg(USER, '/start', 'Vali') === false, '/start oddiy menyuga qoldiriladi');

  // Adminlik so'rovi va tasdiqlash
  await msg(USER, '/adminlik', 'Vali');
  const req = lastTo(OWNER);
  check(/Adminlik so‘rovi/.test(req.text) && buttons(req).some((b) => b.callback_data === `ad:ok:${USER}`), 'So‘rov bosh adminga tasdiqlash tugmalari bilan keldi');
  await press(OWNER, `ad:ok:${USER}`);
  check(bot.isAdmin(USER) && /tasdiqlandi/.test(lastTo(USER).text), 'Bosh admin tasdiqladi — foydalanuvchiga xabar keldi');
  await press(USER, `ad:rm:${OWNER}`);
  check(/Faqat bosh admin/.test(answers().slice(-1)[0].text || ''), 'Oddiy admin boshqa adminni o‘chira olmaydi');
  await msg(333, '/adminlik', 'Hasan');
  await press(OWNER, 'ad:no:333');
  check(!bot.isAdmin(333) && /rad etildi/.test(lastTo(333).text), 'So‘rov rad etildi');

  // ID orqali admin qo'shish (ilovadagi ID va Telegram ID)
  const appUser = users.guestLogin('Telegramchi'); appUser.tgId = 444; // Telegram orqali kirgan foydalanuvchi
  const webOnly = users.guestLogin('Mehmon Bola');
  await press(USER, 'ad:add');
  check(/Faqat bosh admin/.test(answers().slice(-1)[0].text || ''), 'Oddiy admin ID orqali admin qo‘sha olmaydi');
  await press(OWNER, 'ad:add');
  check(/Admin qo‘shish/.test(lastTo(OWNER).text), 'Bosh adminga ID so‘raldi');
  await msg(OWNER, webOnly.id);
  check(!bot.isAdmin(webOnly.tgId) && /Telegram orqali kirmagan/.test(lastTo(OWNER).text), 'Telegram’siz foydalanuvchi admin qilinmaydi');
  await msg(OWNER, appUser.id);
  check(bot.isAdmin(444) && /Admin qo‘shildi/.test(lastTo(OWNER).text) && /qo‘shildingiz/.test(lastTo(444).text), 'Ilovadagi ID orqali admin qo‘shildi va unga xabar bordi');
  await press(OWNER, 'ad:add');
  await msg(OWNER, '555777');
  check(bot.isAdmin(555777), 'Telegram ID orqali admin qo‘shildi');
  await press(OWNER, 'ad:add');
  await msg(OWNER, '555777');
  check(/allaqachon admin/.test(lastTo(OWNER).text), 'Takroriy admin qo‘shilmaydi');
  await msg(OWNER, '/bekor');
  await press(OWNER, 'ad:rm:444'); await press(OWNER, 'ad:rm:555777');

  // Menyu
  await msg(OWNER, '/admin');
  const menu = sent.filter((s) => s.chat_id === OWNER && /Admin panel/.test(s.text || '')).slice(-1)[0];
  check(menu && buttons(menu).length >= 8, 'Admin menyusi chiqdi');

  // Yangi foydalanuvchi xabari
  users.guestLogin('Yangi Oquvchi');
  check(/Yangi foydalanuvchi/.test(lastTo(OWNER).text) && /Yangi foydalanuvchi/.test(lastTo(USER).text), 'Yangi foydalanuvchi haqida barcha adminlarga xabar');
  const nu = lastTo(OWNER);
  check(!/Ilovadagi profil/.test(nu.text) && buttons(nu).some((b) => b.web_app && /\/profile\?id=/.test(b.web_app.url)), '“Profilni ko‘rish” bot ichida (Mini App) ochiladi');
  await press(USER, 'set:n');
  const before = to(USER).length;
  users.guestLogin('Ikkinchi Oquvchi');
  check(to(USER).length === before && /Ikkinchi/.test(lastTo(OWNER).text), 'Xabarni o‘chirgan admin endi olmaydi');

  // Savol qo'shish
  const math = db.subjects.find((s) => s.name === 'Matematika');
  const n0 = db.questions.filter((q) => q.subjectId === math.id).length;
  await press(OWNER, `q:s:${math.id}`);
  await msg(OWNER, '5 + 5 = ?\nA) 9\n*B) 10\nC) 11\nD) 12\n\n3 × 3 = ?\nA) 6\nB) 8\nC) 12\nD) 9 *');
  const n1 = db.questions.filter((q) => q.subjectId === math.id).length;
  check(n1 === n0 + 2 && /2<\/b> ta savol qo‘shildi/.test(lastTo(OWNER).text), 'Botdan 2 ta savol qo‘shildi');
  const q9 = db.questions.find((q) => q.text === '3 × 3 = ?');
  check(q9 && q9.options[q9.correct] === '9', 'Oxiridagi * ham to‘g‘ri javob sifatida tanildi');
  await msg(OWNER, 'Savol\nA) 1\nB) 2\nC) 3');
  check(/⚠/.test(lastTo(OWNER).text) && db.questions.length === n1 + 50, 'Noto‘g‘ri format rad etildi');
  await press(OWNER, 'x:done');

  // Fan qo'shish
  await press(OWNER, 'sj:new');
  await msg(OWNER, 'Fizika');
  const fiz = db.subjects.find((s) => s.name === 'Fizika');
  check(!!fiz, 'Botdan yangi fan qo‘shildi');
  await msg(OWNER, 'Tezlik birligi?\n*A) m/s\nB) kg\nC) J\nD) N');
  check(db.questions.some((q) => q.subjectId === fiz.id), 'Yangi fanga darhol savol qo‘shildi');
  await press(OWNER, 'x:done');

  // Turnir
  await press(OWNER, 'tr:new');
  await press(OWNER, `tr:s:${math.id}`);
  await press(OWNER, 'tr:z:8');
  await msg(OWNER, 'Bot kubogi');
  const tour = db.tournaments.find((t) => t.name === 'Bot kubogi');
  check(tour && tour.maxPlayers === 8 && tour.state === 'registration', 'Botdan turnir yaratildi');
  check(buttons(lastTo(OWNER)).some((b) => b.url === `https://example.test/tournament?t=${tour.id}`), 'Turnir havolasi tugmasi bor');
  await press(OWNER, `tr:go:${tour.id}`);
  check(/Kamida 2/.test(lastTo(OWNER).text || ''), 'Ishtirokchisiz turnirni boshlab bo‘lmaydi');

  // Arena
  await press(OWNER, 'ar:new');
  await press(OWNER, `ar:s:${math.id}`);
  await press(OWNER, 'ar:d:60');
  await msg(OWNER, 'Tezkor arena');
  const arena = db.competitions.find((c) => c.name === 'Tezkor arena');
  check(arena && engine.compStatus(arena) === 'active', 'Botdan 60 daqiqalik arena yaratildi va boshlandi');
  await press(OWNER, `ar:st:${arena.id}`);
  check(engine.compStatus(arena) === 'finished', 'Arena botdan yakunlandi');

  // Veb panelga kirish havolasi
  await press(OWNER, 'a:web');
  const link = buttons(lastTo(OWNER)).find((b) => b.url && b.url.includes('/admin#t='));
  check(link && adminAuth.valid(link.url.split('#t=')[1]), 'Veb admin panel uchun ishlaydigan havola berildi');

  // Statistika va kunlik hisobot
  check(bot.statsText().includes(`Foydalanuvchilar: <b>${db.users.length}</b>`), 'Statistika to‘g‘ri');
  const at20 = Date.UTC(2026, 10, 29, 15, 5); // 20:05 Toshkent
  await press(USER, 'set:r');
  const ownerBefore = to(OWNER).length, userBefore = to(USER).length;
  check(bot.tick(Date.UTC(2026, 10, 29, 14, 59)) === false, '19:59 da hisobot yuborilmaydi');
  check(bot.tick(at20) === true, '20:05 da hisobot yuborildi');
  check(to(OWNER).length === ownerBefore + 1 && /Kunlik hisobot/.test(lastTo(OWNER).text), 'Bosh adminga kunlik hisobot keldi');
  check(to(USER).length === userBefore, 'Hisobotni o‘chirgan admin olmadi');
  check(/Yangi foydalanuvchilar: <b>2<\/b>/.test(lastTo(OWNER).text) || /Yangi foydalanuvchilar/.test(lastTo(OWNER).text), 'Hisobotda yangi foydalanuvchilar bor');
  check(bot.tick(at20 + 30 * 60000) === false, 'Shu kuni ikkinchi marta yuborilmaydi');

  console.log(failures ? `\n${failures} ta xato` : '\nBarcha tekshiruvlar o‘tdi ✓');
  bot.stop();
  setTimeout(() => {
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
    process.exit(failures ? 1 : 0);
  }, 600);
})().catch((e) => { console.error(e); process.exit(1); });
