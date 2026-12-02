// Telegram bot (ixtiyoriy). /start — Mini App tugmalari; adminlar uchun boshqaruv (botadmin.js).
// O'zgaruvchilar:
//   BOT_TOKEN    — @BotFather tokeni
//   WEBAPP_URL   — saytning https:// manzili (Mini App va havolalar uchun)
//   ADMIN_IDS    — bosh adminlarning Telegram ID'lari, vergul bilan: 123456789,987654321
//   REPORT_HOUR  — kunlik hisobot soati (Toshkent vaqti), standart 20
const { createAdminBot } = require('./botadmin');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const WEBAPP_URL = (process.env.WEBAPP_URL || '').replace(/\/+$/, '');
const ADMIN_IDS = String(process.env.ADMIN_IDS || '').split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
const REPORT_HOUR = Math.min(23, Math.max(0, Number(process.env.REPORT_HOUR ?? 20) || 0));

let botUsername = null;
let offset = 0;
let stopped = false;
let admin = null;

async function tg(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description || res.status}`);
  return data.result;
}

async function downloadFile(fileId) {
  const f = await tg('getFile', { file_id: fileId });
  const res = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.file_path}`);
  if (!res.ok) throw new Error('Faylni yuklab bo‘lmadi');
  return Buffer.from(await res.arrayBuffer());
}

const hasApp = () => WEBAPP_URL.startsWith('https://');
const appButton = (text, path = '/') => ({ text, web_app: { url: WEBAPP_URL + path } });

async function onMessage(msg) {
  if (admin && await admin.handleMessage(msg)) return;
  const text = String(msg.text || '').trim();
  if (!/^\/(start|help|menu)/.test(text)) return;
  const chatId = msg.chat.id;
  const isAdm = admin && admin.isAdmin(msg.from.id);
  if (!hasApp()) {
    await tg('sendMessage', {
      chat_id: chatId,
      text: 'Mini ilova hali sozlanmagan: serverda WEBAPP_URL (https://…) ko‘rsatilmagan.' + (isAdm ? '\n\nAdmin boshqaruvi: /admin' : ''),
    });
    return;
  }
  const rows = [
    [appButton('🚀 Ilovani ochish', '/')],
    [appButton('⚔ Bellashuv', '/challenge'), appButton('📝 Test', '/tests')],
    [appButton('🏟 Arena', '/#arenas'), appButton('🏆 Turnirlar', '/tournament')],
  ];
  if (isAdm) rows.push([{ text: '🛠 Admin panel', callback_data: 'a:menu' }]);
  await tg('sendMessage', {
    chat_id: chatId,
    text: `Salom, ${msg.from && msg.from.first_name ? msg.from.first_name : 'do‘stim'}! 👋\n\n` +
      'EasyLearn — bilimingizni sinang:\n' +
      '⚔ Bellashuv — boshqa o‘quvchi bilan 1v1, reyting uchun\n' +
      '🏆 Turnir — pley-off, g‘olib CHAMPION bo‘ladi\n' +
      '🏟 Arena — vaqtli turnir, ko‘p raqib bilan\n' +
      '📝 Testlar — o‘zingizni sinab ko‘ring\n\n' +
      'Boshlash uchun pastdagi tugmani bosing.',
    reply_markup: { inline_keyboard: rows },
  });
}

async function poll() {
  while (!stopped) {
    try {
      const updates = await tg('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        if (u.message) onMessage(u.message).catch((e) => console.error('  Telegram:', e.message));
        else if (u.callback_query && admin) {
          admin.handleCallback(u.callback_query)
            .then((handled) => { if (!handled) return tg('answerCallbackQuery', { callback_query_id: u.callback_query.id }); })
            .catch((e) => console.error('  Telegram:', e.message));
        }
      }
    } catch (e) {
      console.error('  Telegram bot xatosi:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function start() {
  if (!BOT_TOKEN) return;
  if (typeof fetch !== 'function') { console.log('  ⚠ Telegram bot uchun Node.js 18+ kerak'); return; }
  try {
    const me = await tg('getMe');
    botUsername = me.username;
    console.log(`  Telegram bot:  @${botUsername}${WEBAPP_URL ? '  →  ' + WEBAPP_URL : '  (⚠ WEBAPP_URL ko‘rsatilmagan)'}`);
    console.log(`  Bot adminlari: ${ADMIN_IDS.length ? ADMIN_IDS.join(', ') : '⚠ ADMIN_IDS ko‘rsatilmagan'} · kunlik hisobot ${String(REPORT_HOUR).padStart(2, '0')}:00`);
    admin = createAdminBot({ api: tg, downloadFile, webappUrl: hasApp() ? WEBAPP_URL : '', ownerIds: ADMIN_IDS, reportHour: REPORT_HOUR });
    setInterval(() => { try { admin.tick(); } catch (e) { console.error('  Hisobot:', e.message); } }, 60 * 1000);
    if (hasApp()) {
      await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'EasyLearn', web_app: { url: WEBAPP_URL + '/' } } });
    } else if (WEBAPP_URL) {
      console.log('  ⚠ WEBAPP_URL https:// bilan boshlanishi kerak (Telegram talabi)');
    }
    await tg('setMyCommands', {
      commands: [
        { command: 'start', description: 'Ilovani ochish' },
        { command: 'admin', description: 'Admin panel (adminlar uchun)' },
        { command: 'adminlik', description: 'Adminlik so‘rash' },
        { command: 'myid', description: 'Telegram ID’imni ko‘rsatish' },
      ],
    });
    poll();
  } catch (e) {
    console.error('  Telegram botni ishga tushirib bo‘lmadi:', e.message);
  }
}

module.exports = {
  start,
  stop: () => { stopped = true; },
  broadcast: (text) => (admin ? admin.broadcast(text) : Promise.resolve({ total: 0, sent: 0, failed: 0 })),
  get username() { return botUsername; },
};
