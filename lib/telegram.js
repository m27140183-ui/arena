// Telegram bot (ixtiyoriy): /start ga Mini App tugmasi bilan javob beradi.
// Ishlashi uchun: BOT_TOKEN (BotFather'dan) va WEBAPP_URL (https:// manzil) o'zgaruvchilari kerak.
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const WEBAPP_URL = (process.env.WEBAPP_URL || '').replace(/\/+$/, '');

let botUsername = null;
let offset = 0;
let stopped = false;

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

const appButton = (text, path = '/') => ({ text, web_app: { url: WEBAPP_URL + path } });

async function onMessage(msg) {
  const text = String(msg.text || '').trim();
  const chatId = msg.chat.id;
  if (!WEBAPP_URL.startsWith('https://')) {
    await tg('sendMessage', { chat_id: chatId, text: 'Mini ilova hali sozlanmagan: serverda WEBAPP_URL (https://…) ko‘rsatilmagan.' });
    return;
  }
  if (/^\/(start|help|menu)/.test(text)) {
    await tg('sendMessage', {
      chat_id: chatId,
      text: `Salom, ${msg.from && msg.from.first_name ? msg.from.first_name : 'do‘stim'}! 👋\n\n` +
        'EasyLearn — bilimingizni sinang:\n' +
        '⚔ Bellashuv — boshqa o‘quvchi bilan 1v1, reyting uchun\n' +
        '🏟 Arena — vaqtli turnir, ko‘p raqib bilan\n' +
        '📝 Testlar — o‘zingizni sinab ko‘ring\n\n' +
        'Boshlash uchun pastdagi tugmani bosing.',
      reply_markup: {
        inline_keyboard: [
          [appButton('🚀 Ilovani ochish', '/')],
          [appButton('⚔ Bellashuv', '/challenge'), appButton('📝 Test', '/tests')],
          [appButton('🏟 Arena', '/#arenas'), appButton('🏆 Reyting', '/rating')],
        ],
      },
    });
  }
}

async function poll() {
  while (!stopped) {
    try {
      const updates = await tg('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        if (u.message) onMessage(u.message).catch((e) => console.error('  Telegram:', e.message));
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
    if (WEBAPP_URL.startsWith('https://')) {
      await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'EasyLearn', web_app: { url: WEBAPP_URL + '/' } } });
      await tg('setMyCommands', { commands: [{ command: 'start', description: 'Ilovani ochish' }] });
    } else if (WEBAPP_URL) {
      console.log('  ⚠ WEBAPP_URL https:// bilan boshlanishi kerak (Telegram talabi)');
    }
    poll();
  } catch (e) {
    console.error('  Telegram botni ishga tushirib bo‘lmadi:', e.message);
  }
}

module.exports = { start, stop: () => { stopped = true; }, get username() { return botUsername; } };
