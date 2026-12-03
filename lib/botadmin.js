// Telegram orqali boshqaruv: adminlar, kunlik hisobot, yangi foydalanuvchi xabari,
// savol/fan qo'shish, turnir va arenalarni boshqarish, veb panelga kirish havolasi.
//
// Rollar:  owner — ADMIN_IDS da ko'rsatilgan Telegram ID'lar (adminlarni tasdiqlaydi/olib tashlaydi)
//          admin — owner tasdiqlagan foydalanuvchi (kontent va musobaqalarni boshqaradi)
const store = require('./store');
const engine = require('./engine');
const users = require('./users');
const tournament = require('./tournament');
const events = require('./events');
const adminAuth = require('./adminauth');
const { parseImport } = require('./questions');
const { generateQuestionsFromFile } = require('./ai-import');

const DAY = 24 * 3600 * 1000;
const db = () => store.db;
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

const IMPORT_EXAMPLE =
  '2 + 2 = ?\nA) 3\n*B) 4\nC) 5\nD) 6\n\n' +
  'Uchburchak burchaklari yig‘indisi?\nA) 90°\n*B) 180°\nC) 270°\nD) 360°';

function createAdminBot({ api, downloadFile, webappUrl = '', ownerIds = [], reportHour = 20, tzOffsetMin = 300 }) {
  webappUrl = String(webappUrl || '').replace(/\/+$/, '');
  const conv = new Map(); // chatId -> {step, ...} (ko'p bosqichli amallar)

  // ---------- Adminlar ----------
  const adminOf = (id) => db().botAdmins.find((a) => a.tgId === id);
  const isAdmin = (id) => !!adminOf(id);
  const isOwner = (id) => ownerIds.includes(id);

  function syncOwners() {
    for (const id of ownerIds) {
      const a = adminOf(id);
      if (a) a.role = 'owner';
      else db().botAdmins.push({ tgId: id, name: '', username: '', role: 'owner', notify: true, report: true, addedAt: new Date().toISOString() });
    }
    // ADMIN_IDS dan olib tashlangan owner — oddiy admin bo'lib qoladi
    for (const a of db().botAdmins) if (a.role === 'owner' && !ownerIds.includes(a.tgId)) a.role = 'admin';
    store.save();
  }
  syncOwners();

  function rememberName(from) {
    const a = adminOf(from.id);
    if (!a) return;
    const name = [from.first_name, from.last_name].filter(Boolean).join(' ');
    if (a.name !== name || a.username !== (from.username || '')) { a.name = name; a.username = from.username || ''; store.save(); }
  }
  const who = (x) => `${esc(x.name || 'Nomsiz')}${x.username ? ' (@' + esc(x.username) + ')' : ''} — <code>${x.tgId}</code>`;

  // ---------- Yuborish ----------
  const send = (chatId, text, rows) => api('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
    ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
  }).catch((e) => console.error('  Telegram send:', e.message));

  // Tugma bosilganda xabarni tahrirlaymiz (chat to'lib ketmasin); bo'lmasa yangi xabar
  async function show(ctx, text, rows) {
    if (ctx.messageId) {
      try {
        await api('editMessageText', {
          chat_id: ctx.chatId, message_id: ctx.messageId, text, parse_mode: 'HTML', disable_web_page_preview: true,
          reply_markup: { inline_keyboard: rows || [] },
        });
        return;
      } catch (e) {
        if (/not modified/.test(e.message)) return;
      }
    }
    await send(ctx.chatId, text, rows);
  }
  const btn = (text, data) => ({ text, callback_data: data });
  const urlBtn = (text, path) => ({ text, url: webappUrl + path });
  const appBtn = (text, path) => ({ text, web_app: { url: webappUrl + path } }); // bot ichida ochiladi
  const back = [btn('⬅ Menyu', 'a:menu')];

  function notifyAdmins(text, kind = 'notify', rows) {
    for (const a of db().botAdmins) if (a[kind] !== false) send(a.tgId, text, rows);
  }

  // ---------- Statistika va hisobot ----------
  function statsText() {
    const u = db().users;
    const ch = db().matches.filter((m) => m.type === 'challenge' && m.state === 'finished');
    const tests = db().tests.filter((t) => t.submittedAt);
    const testAcc = pct(tests.reduce((s, t) => s + t.correct, 0), tests.reduce((s, t) => s + t.questionIds.length, 0));
    const tours = db().tournaments;
    const comps = db().competitions;
    const online = u.filter((x) => engine.isOnline(x.id)).length;
    return '📊 <b>Statistika</b>\n\n' +
      `👥 Foydalanuvchilar: <b>${u.length}</b> (✈ Telegram: ${u.filter((x) => x.tgId).length}, 🌐 mehmon: ${u.filter((x) => !x.tgId).length})\n` +
      `🟢 Hozir onlayn: <b>${online}</b>\n` +
      `⚔ Bellashuvlar: <b>${ch.filter((m) => m.rated).length}</b> reytingli, ${ch.filter((m) => !m.rated).length} bot bilan\n` +
      `📝 Testlar: <b>${tests.length}</b> (o‘rtacha ${testAcc}%)\n` +
      `🏆 Turnirlar: <b>${tours.length}</b> (faol: ${tours.filter((t) => t.state !== 'finished').length})\n` +
      `🏟 Arenalar: <b>${comps.length}</b> (davom etmoqda: ${comps.filter((c) => engine.compStatus(c) === 'active').length})\n` +
      `❓ Savollar: <b>${db().questions.length}</b> ta, ${db().subjects.length} ta fan`;
  }

  function reportText(now = Date.now()) {
    const since = now - DAY;
    const inDay = (iso) => { const t = typeof iso === 'number' ? iso : Date.parse(iso || ''); return t >= since && t <= now; };
    const newUsers = db().users.filter((x) => inDay(x.createdAt));
    const ch = db().matches.filter((m) => m.type === 'challenge' && m.state === 'finished' && inDay(m.finishedAt));
    const tests = db().tests.filter((t) => t.submittedAt && inDay(t.submittedAt));
    const testAcc = pct(tests.reduce((s, t) => s + t.correct, 0), tests.reduce((s, t) => s + t.questionIds.length, 0));
    const tours = db().tournaments.filter((t) => t.state === 'finished' && inDay(t.finishedAt));
    const comps = db().competitions.filter((c) => engine.compStatus(c) === 'finished' && inDay(c.endAt));
    // eng faol: shu kunda eng ko'p bellashgan + test ishlagan
    const act = new Map();
    for (const m of ch) for (const pid of m.players) if (users.findUser(pid)) act.set(pid, (act.get(pid) || 0) + 1);
    for (const t of tests) act.set(t.userId, (act.get(t.userId) || 0) + 1);
    const top = [...act.entries()].sort((a, b) => b[1] - a[1])[0];
    const local = new Date(now + tzOffsetMin * 60000);
    const date = `${String(local.getUTCDate()).padStart(2, '0')}.${String(local.getUTCMonth() + 1).padStart(2, '0')}.${local.getUTCFullYear()}`;
    let s = `📋 <b>Kunlik hisobot — ${date}</b>\n<i>so‘nggi 24 soat</i>\n\n`;
    s += `👤 Yangi foydalanuvchilar: <b>${newUsers.length}</b> (jami ${db().users.length})\n`;
    if (newUsers.length) s += '   ' + newUsers.slice(0, 10).map((x) => esc(x.name)).join(', ') + (newUsers.length > 10 ? ` va yana ${newUsers.length - 10} ta` : '') + '\n';
    s += `⚔ Bellashuvlar: <b>${ch.filter((m) => m.rated).length}</b> reytingli, ${ch.filter((m) => !m.rated).length} bot bilan\n`;
    s += `📝 Testlar: <b>${tests.length}</b>${tests.length ? ` (o‘rtacha ${testAcc}%)` : ''}\n`;
    if (tours.length) s += '🏆 Turnirlar:\n' + tours.map((t) => `   ${esc(t.name)} — 🥇 ${esc((users.findUser(t.championId) || {}).name || '—')}`).join('\n') + '\n';
    if (comps.length) {
      s += '🏟 Arenalar:\n' + comps.map((c) => {
        const lb = engine.leaderboard(c.id);
        return `   ${esc(c.name)} — ${lb.length} ishtirokchi${lb[0] && lb[0].played ? `, 🥇 ${esc(lb[0].name)} (${lb[0].points} ball)` : ''}`;
      }).join('\n') + '\n';
    }
    if (top) s += `🔥 Eng faol: <b>${esc((users.findUser(top[0]) || {}).name || '—')}</b> (${top[1]} ta o‘yin/test)\n`;
    const rating = users.ratingList(5);
    if (rating.length) s += '\n🏅 <b>Top-5 reyting</b>\n' + rating.map((r) => `${r.rank}. ${esc(r.name)} — ${r.rating}`).join('\n');
    return s;
  }

  // Har daqiqada chaqiriladi: belgilangan soatda (Toshkent vaqti) bir marta hisobot yuboradi
  function tick(now = Date.now()) {
    const local = new Date(now + tzOffsetMin * 60000);
    const day = local.toISOString().slice(0, 10);
    if (local.getUTCHours() !== reportHour || db().meta.lastReportDay === day) return false;
    db().meta.lastReportDay = day;
    store.save();
    notifyAdmins(reportText(now), 'report', [[btn('📊 Statistika', 'a:st'), btn('🛠 Menyu', 'a:menu')]]);
    return true;
  }

  // ---------- Hodisalar ----------
  const onUser = (u) => {
    const total = db().users.length;
    const links = [];
    if (u.tgUsername) links.push(`<a href="https://t.me/${esc(u.tgUsername)}">@${esc(u.tgUsername)}</a>`);
    if (u.tgId) links.push(`<a href="tg://user?id=${u.tgId}">Telegram profil</a>`);
    const idLine = `ID: <code>${esc(u.id)}</code>${u.tgId ? ` · TG ID: <code>${u.tgId}</code>` : ''}`;
    const linkLine = links.length ? `\nHavola: ${links.join(' · ')}` : '';
    // Profil bot ichida (Mini App) ochiladi, brauzerda emas
    const rows = webappUrl ? [[appBtn('👤 Profilni ko‘rish', `/profile?id=${encodeURIComponent(u.id)}`)]] : undefined;
    notifyAdmins(
      `👤 <b>Yangi foydalanuvchi</b>\n${esc(u.name)}${u.tgUsername ? ' (@' + esc(u.tgUsername) + ')' : ''}\n${idLine}${linkLine}\n${u.tgId ? '✈ Telegram orqali' : '🌐 Veb-sayt orqali'} · jami: ${total}`,
      'notify',
      rows,
    );
  };
  const onTour = (t) => {
    notifyAdmins(`🏆 <b>Turnir yakunlandi:</b> ${esc(t.name)}\n🥇 Champion: <b>${esc((users.findUser(t.championId) || {}).name || '—')}</b>`);
  };
  events.on('user:new', onUser);
  events.on('tournament:finished', onTour);

  async function broadcast(text) {
    const tgUsers = db().users.filter((u) => u.tgId);
    let sent = 0;
    let failed = 0;
    const rows = webappUrl ? [[{ text: '🚀 Ilovani ochish', web_app: { url: webappUrl + '/' } }]] : undefined;
    for (const u of tgUsers) {
      try {
        await api('sendMessage', {
          chat_id: u.tgId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
        });
        sent++;
      } catch (_) {
        failed++;
      }
    }
    return { total: tgUsers.length, sent, failed };
  }

  // ---------- Menyular ----------
  function menu(ctx, from) {
    const a = adminOf(from.id);
    const rows = [
      [btn('📊 Statistika', 'a:st'), btn('📋 Hisobot', 'a:rp')],
      [btn('❓ Savol qo‘shish', 'a:q'), btn('📚 Fanlar', 'a:sj')],
      [btn('🏆 Turnirlar', 'a:tr'), btn('🏟 Arenalar', 'a:ar')],
      [btn('📢 Xabar yuborish', 'a:bc'), btn('🔔 Sozlamalar', 'a:set')],
      [btn('👥 Adminlar', 'a:ad')],
    ];
    if (webappUrl) rows.push([btn('🔐 Veb admin panelga kirish', 'a:web')]);
    return show(ctx, `🛠 <b>Admin panel</b>\nSiz: ${a.role === 'owner' ? 'bosh admin' : 'admin'}`, rows);
  }

  function subjectsView(ctx, prefix, title) {
    const subs = db().subjects.map((s) => ({ ...s, n: db().questions.filter((q) => q.subjectId === s.id).length }));
    const rows = subs.map((s) => [btn(`${s.name} (${s.n})`, `${prefix}${s.id}`)]);
    rows.push([btn('➕ Yangi fan', 'sj:new')], back);
    return show(ctx, title, rows);
  }

  function tournamentsView(ctx) {
    const list = tournament.list().slice(0, 8);
    const L = { registration: '📝', running: '▶', finished: '🏁' };
    const rows = list.map((t) => [btn(`${L[t.state]} ${t.name} (${t.playersCount}/${t.maxPlayers})`, `tr:v:${t.id}`)]);
    rows.push([btn('➕ Yangi turnir', 'tr:new')], back);
    return show(ctx, `🏆 <b>Turnirlar</b>\n📝 ro‘yxatdan o‘tish · ▶ davom etmoqda · 🏁 yakunlangan${list.length ? '' : '\n\nHali turnir yo‘q.'}`, rows);
  }

  function tournamentView(ctx, id) {
    const t = tournament.findT(id);
    if (!t) return show(ctx, 'Turnir topilmadi.', [[btn('⬅ Turnirlar', 'a:tr')]]);
    const v = tournament.view(t);
    const L = { registration: 'Ro‘yxatdan o‘tish', running: 'Davom etmoqda', finished: 'Yakunlangan' };
    let s = `🏆 <b>${esc(v.name)}</b>\n📘 ${esc(v.subjectName)} · ${v.questionsPerMatch} savol · ${v.secondsPerQuestion} s\nHolat: <b>${L[v.state]}</b>\n👥 ${v.playersCount}/${v.maxPlayers}: ${v.players.map((p) => esc(p.name)).join(', ') || '—'}`;
    if (v.champion) s += `\n🥇 Champion: <b>${esc(v.champion.name)}</b>`;
    if (v.state === 'running') {
      const waiting = v.rounds.flatMap((r) => r.slots.filter((x) => x.state === 'waiting' || x.state === 'active').map((x) => `   ${r.name}: ${esc(x.a.name)} — ${esc(x.b.name)}${x.state === 'active' ? ' (LIVE)' : ''}`));
      if (waiting.length) s += '\n\nJoriy juftliklar:\n' + waiting.join('\n');
    }
    const rows = [];
    if (v.state === 'registration') rows.push([btn(`▶ Boshlash (${v.playersCount})`, `tr:go:${id}`)]);
    if (webappUrl) rows.push([urlBtn('🔗 Turnir sahifasi', `/tournament?t=${id}`)]);
    rows.push([btn('🔄 Yangilash', `tr:v:${id}`), btn('⬅ Turnirlar', 'a:tr')]);
    if (webappUrl) s += `\n\nHavola: ${webappUrl}/tournament?t=${id}`;
    return show(ctx, s, rows);
  }

  function arenasView(ctx) {
    const list = db().competitions.slice().sort((a, b) => b.startAt.localeCompare(a.startAt)).slice(0, 8);
    const L = { upcoming: '⏳', active: '▶', finished: '🏁' };
    const rows = list.map((c) => [btn(`${L[engine.compStatus(c)]} ${c.name}`, `ar:v:${c.id}`)]);
    rows.push([btn('➕ Tezkor arena', 'ar:new')], back);
    return show(ctx, `🏟 <b>Arenalar</b>\n⏳ kutilmoqda · ▶ davom etmoqda · 🏁 yakunlangan${list.length ? '' : '\n\nHali arena yo‘q.'}`, rows);
  }

  function arenaView(ctx, id) {
    const c = engine.findComp(id);
    if (!c) return show(ctx, 'Arena topilmadi.', [[btn('⬅ Arenalar', 'a:ar')]]);
    const st = engine.compStatus(c);
    const lb = engine.leaderboard(c.id);
    const fmt = (iso) => { const d = new Date(Date.parse(iso) + tzOffsetMin * 60000); return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
    const L = { upcoming: 'Kutilmoqda', active: 'Davom etmoqda', finished: 'Yakunlangan' };
    let s = `🏟 <b>${esc(c.name)}</b>\n📘 ${esc(engine.subjectName(c.subjectId))} · ${fmt(c.startAt)} – ${fmt(c.endAt)}\nHolat: <b>${L[st]}</b> · 👥 ${lb.length}`;
    if (lb.length) s += '\n\n' + lb.slice(0, 10).map((r) => `${r.rank}. ${esc(r.name)} — <b>${r.points}</b> (${r.wins}G ${r.draws}D ${r.losses}M)`).join('\n');
    const rows = [];
    const act = [];
    if (st !== 'active') act.push(btn('▶ Hozir boshlash', `ar:go:${id}`));
    if (st !== 'finished') act.push(btn('■ Yakunlash', `ar:st:${id}`));
    if (act.length) rows.push(act);
    if (webappUrl) rows.push([urlBtn('🔗 Kirish sahifasi', `/arena?c=${id}`), urlBtn('📊 Natijalar', `/results?c=${id}`)]);
    rows.push([btn('🔄 Yangilash', `ar:v:${id}`), btn('⬅ Arenalar', 'a:ar')]);
    if (webappUrl) s += `\n\nIshtirokchilar havolasi: ${webappUrl}/arena?c=${id}`;
    return show(ctx, s, rows);
  }

  function settingsView(ctx, from) {
    const a = adminOf(from.id);
    return show(ctx, `🔔 <b>Sozlamalar</b>\n\nKunlik hisobot har kuni soat <b>${String(reportHour).padStart(2, '0')}:00</b> da (Toshkent vaqti) keladi.`, [
      [btn(`${a.notify !== false ? '✅' : '⬜'} Yangi foydalanuvchi xabarlari`, 'set:n')],
      [btn(`${a.report !== false ? '✅' : '⬜'} Kunlik hisobot`, 'set:r')],
      back,
    ]);
  }

  function adminsView(ctx, from) {
    const owner = isOwner(from.id);
    let s = '👥 <b>Adminlar</b>\n\n' + db().botAdmins.map((a) => `${a.role === 'owner' ? '👑' : '🛠'} ${who(a)}`).join('\n');
    const rows = [];
    if (owner) {
      rows.push([btn('➕ Admin qo‘shish (ID orqali)', 'ad:add')]);
      for (const a of db().botAdmins) if (a.role !== 'owner') rows.push([btn(`❌ Olib tashlash: ${a.name || a.tgId}`, `ad:rm:${a.tgId}`)]);
      const req = db().adminRequests;
      if (req.length) {
        s += '\n\n⏳ <b>So‘rovlar</b>\n' + req.map(who).join('\n');
        for (const r of req) rows.push([btn(`✅ ${r.name || r.tgId}`, `ad:ok:${r.tgId}`), btn('❌ Rad etish', `ad:no:${r.tgId}`)]);
      }
    } else {
      s += '\n\nAdmin qo‘shish va olib tashlashni faqat bosh admin (👑) qila oladi.';
    }
    s += '\n\nYangi admin botga /adminlik yozadi — so‘rov bosh adminga keladi. Yoki bosh admin “➕ Admin qo‘shish” orqali foydalanuvchi ID sini kiritadi.';
    rows.push(back);
    return show(ctx, s, rows);
  }

  // ---------- Amallar ----------
  function addSubject(name) {
    name = String(name || '').trim().slice(0, 80);
    if (name.length < 2) throw new Error('Fan nomi juda qisqa');
    if (db().subjects.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new Error('Bunday fan mavjud');
    const s = { id: store.id(), name, createdAt: new Date().toISOString() };
    db().subjects.push(s);
    store.save();
    return s;
  }

  function importQuestions(subjectId, text) {
    const items = parseImport(text);
    const at = new Date().toISOString();
    for (const it of items) db().questions.push({ id: store.id(), subjectId, ...it, createdAt: at });
    store.save();
    return items.length;
  }

  function createArena(subjectId, minutes, name) {
    const n = db().questions.filter((q) => q.subjectId === subjectId).length;
    if (n < 5) throw new Error(`Fanda kamida 5 ta savol bo‘lishi kerak (hozir ${n} ta)`);
    const c = {
      id: store.id(), name: String(name).trim().slice(0, 120), subjectId,
      startAt: new Date().toISOString(), endAt: new Date(Date.now() + minutes * 60000).toISOString(),
      questionsPerMatch: 5, secondsPerQuestion: 20, createdAt: new Date().toISOString(),
    };
    if (c.name.length < 2) throw new Error('Nom juda qisqa');
    db().competitions.push(c);
    store.save();
    engine.notifyResults(c.id);
    return c;
  }

  function arenaStart(c) {
    const dur = Math.max(Date.parse(c.endAt) - Date.parse(c.startAt), 10 * 60000);
    c.startAt = new Date().toISOString();
    c.endAt = new Date(Date.now() + dur).toISOString();
    store.save();
  }
  function arenaStop(c) {
    c.endAt = new Date().toISOString();
    if (Date.parse(c.startAt) > Date.now()) c.startAt = c.endAt;
    store.save();
  }

  async function approve(ctx, from, tgId, ok) {
    const i = db().adminRequests.findIndex((r) => r.tgId === tgId);
    if (i < 0) return show(ctx, 'So‘rov topilmadi (allaqachon ko‘rib chiqilgan bo‘lishi mumkin).', [back]);
    const [r] = db().adminRequests.splice(i, 1);
    if (ok && !adminOf(tgId)) {
      db().botAdmins.push({ tgId, name: r.name, username: r.username, role: 'admin', notify: true, report: true, addedBy: from.id, addedAt: new Date().toISOString() });
    }
    store.save();
    send(tgId, ok ? '✅ Adminlik so‘rovingiz tasdiqlandi! Boshqaruv uchun /admin yozing.' : '❌ Adminlik so‘rovingiz rad etildi.');
    for (const a of db().botAdmins) {
      if (a.role === 'owner' && a.tgId !== from.id) send(a.tgId, `${ok ? '✅' : '❌'} ${who(r)} — ${ok ? 'admin qilindi' : 'rad etildi'} (${esc(from.first_name || '')})`);
    }
    return show(ctx, `${ok ? '✅ Admin qilindi' : '❌ Rad etildi'}: ${who(r)}`, [[btn('👥 Adminlar', 'a:ad')], back]);
  }

  // Bosh admin foydalanuvchini ID orqali admin qiladi.
  // ID: ilovadagi foydalanuvchi ID (profilda ko'rinadi, masalan c994eb31f5ce8a7c) yoki Telegram ID (raqam)
  function addAdminById(from, raw) {
    const id = String(raw || '').trim().replace(/^@/, '');
    let tgId = null, name = '', username = '';
    if (/^\d{4,15}$/.test(id)) {
      tgId = Number(id);
      const u = db().users.find((x) => x.tgId === tgId);
      if (u) { name = u.name; username = u.tgUsername || ''; }
    } else {
      const u = users.findUser(id);
      if (!u) throw new Error('Bunday ID li foydalanuvchi topilmadi. Profildagi ID yoki Telegram ID ni yuboring.');
      if (!u.tgId) throw new Error(`“${u.name}” Telegram orqali kirmagan — admin bo‘lishi uchun ilovani Telegram’da ochishi kerak.`);
      tgId = u.tgId; name = u.name; username = u.tgUsername || '';
    }
    if (adminOf(tgId)) throw new Error('Bu foydalanuvchi allaqachon admin.');
    const a = { tgId, name, username, role: 'admin', notify: true, report: true, addedBy: from.id, addedAt: new Date().toISOString() };
    db().botAdmins.push(a);
    const ri = db().adminRequests.findIndex((r) => r.tgId === tgId);
    if (ri >= 0) db().adminRequests.splice(ri, 1);
    store.save();
    send(tgId, '✅ Siz EasyLearn adminlari ro‘yxatiga qo‘shildingiz! Boshqaruv uchun /admin yozing.');
    return a;
  }

  // ---------- Buyruqlar va matnlar ----------
  async function handleMessage(msg) {
    if (!msg || !msg.from || !msg.chat || msg.chat.type !== 'private') return false;
    const from = msg.from;
    const text = String(msg.text || '').trim();
    const ctx = { chatId: msg.chat.id };
    const cmd = (text.match(/^\/(\w+)/) || [])[1];
    rememberName(from);

    if (cmd === 'myid' || cmd === 'id') {
      await send(ctx.chatId, `🆔 Sizning Telegram ID: <code>${from.id}</code>\n\nBosh admin bo‘lish uchun shu raqamni serverdagi <code>ADMIN_IDS</code> ga yozing.`);
      return true;
    }
    if (cmd === 'adminlik') {
      if (isAdmin(from.id)) { await send(ctx.chatId, 'Siz allaqachon adminsiz. /admin'); return true; }
      if (!ownerIds.length) { await send(ctx.chatId, 'Bosh admin sozlanmagan (serverda ADMIN_IDS yo‘q).'); return true; }
      if (!db().adminRequests.some((r) => r.tgId === from.id)) {
        const r = { tgId: from.id, name: [from.first_name, from.last_name].filter(Boolean).join(' '), username: from.username || '', at: new Date().toISOString() };
        db().adminRequests.push(r);
        store.save();
        for (const a of db().botAdmins) {
          if (a.role === 'owner') send(a.tgId, `🙋 <b>Adminlik so‘rovi</b>\n${who(r)}`, [[btn('✅ Tasdiqlash', `ad:ok:${r.tgId}`), btn('❌ Rad etish', `ad:no:${r.tgId}`)]]);
        }
      }
      await send(ctx.chatId, '⏳ So‘rovingiz bosh adminga yuborildi. Tasdiqlansa, xabar keladi.');
      return true;
    }
    if (!isAdmin(from.id)) {
      if (cmd === 'admin') { await send(ctx.chatId, 'Siz admin emassiz. Adminlik so‘rash uchun: /adminlik'); return true; }
      return false; // oddiy foydalanuvchi — /start ni telegram.js o'zi ko'radi
    }

    if (cmd === 'bekor' || cmd === 'cancel') { conv.delete(ctx.chatId); await send(ctx.chatId, 'Bekor qilindi.', [[btn('🛠 Menyu', 'a:menu')]]); return true; }
    if (cmd === 'admin' || cmd === 'menu') { conv.delete(ctx.chatId); await menu(ctx, from); return true; }
    if (cmd === 'stat' || cmd === 'stats') { await send(ctx.chatId, statsText(), [[btn('🛠 Menyu', 'a:menu')]]); return true; }
    if (cmd === 'hisobot' || cmd === 'report') { await send(ctx.chatId, reportText(), [[btn('🛠 Menyu', 'a:menu')]]); return true; }
    if (cmd) return false;

    // Ko'p bosqichli amallar
    const c = conv.get(ctx.chatId);
    if (!c) return false;
    if (c.step === 'questions' && msg.document) {
      try {
        if (!downloadFile) throw new Error('Fayl yuklab olish sozlanmagan');
        const doc = msg.document;
        if (doc.file_size && doc.file_size > 8 * 1024 * 1024) throw new Error('Fayl hajmi 8 MB dan oshmasin');
        await send(ctx.chatId, '🤖 Fayl tahlil qilinmoqda…');
        const buffer = await downloadFile(doc.file_id);
        const { items, usedAI } = await generateQuestionsFromFile({
          buffer,
          filename: doc.file_name || 'file.txt',
          instruction: msg.caption || '',
        });
        const nowIso = new Date().toISOString();
        for (const it of items) db().questions.push({ id: store.id(), subjectId: c.subjectId, ...it, createdAt: nowIso });
        store.save();
        const total = db().questions.filter((q) => q.subjectId === c.subjectId).length;
        await send(ctx.chatId, `✅ ${usedAI ? '🤖 AI yordamida' : '📄 Fayldan'} <b>${items.length}</b> ta savol qo‘shildi (${esc(engine.subjectName(c.subjectId))}: jami ${total} ta).\n\nYana fayl yoki matn yuborishingiz mumkin.`, [[btn('✅ Tugatish', 'x:done')]]);
      } catch (e) {
        await send(ctx.chatId, `⚠ ${esc(e.message)}\n\nQayta urinib ko‘ring yoki /bekor`);
      }
      return true;
    }
    if (!text) return false;
    try {
      if (c.step === 'questions') {
        const n = importQuestions(c.subjectId, text);
        const total = db().questions.filter((q) => q.subjectId === c.subjectId).length;
        await send(ctx.chatId, `✅ <b>${n}</b> ta savol qo‘shildi (${esc(engine.subjectName(c.subjectId))}: jami ${total} ta).\n\nYana fayl (.docx, .pdf, .txt) yoki matn yuborishingiz mumkin.`, [[btn('✅ Tugatish', 'x:done')]]);
      } else if (c.step === 'subjectName') {
        const s = addSubject(text);
        conv.set(ctx.chatId, { step: 'questions', subjectId: s.id });
        await send(ctx.chatId, `✅ “${esc(s.name)}” fani qo‘shildi.\n\nEndi savollarni yuboring (format pastda):\n\n<pre>${esc(IMPORT_EXAMPLE)}</pre>`, [[btn('✅ Tugatish', 'x:done')]]);
      } else if (c.step === 'tourName') {
        const t = tournament.create({ name: text, subjectId: c.subjectId, maxPlayers: c.size, questionsPerMatch: 5, secondsPerQuestion: 20 });
        conv.delete(ctx.chatId);
        await tournamentView(ctx, t.id);
      } else if (c.step === 'arenaName') {
        const a = createArena(c.subjectId, c.minutes, text);
        conv.delete(ctx.chatId);
        await arenaView(ctx, a.id);
      } else if (c.step === 'adminAdd') {
        if (!isOwner(from.id)) throw new Error('Faqat bosh admin qo‘sha oladi');
        const a = addAdminById(from, text);
        conv.delete(ctx.chatId);
        await send(ctx.chatId, `✅ Admin qo‘shildi: ${who(a)}`, [[btn('👥 Adminlar', 'a:ad')], back]);
      } else if (c.step === 'broadcast') {
        conv.delete(ctx.chatId);
        const r = await broadcast(text);
        await send(ctx.chatId, `✅ Xabar yuborildi: <b>${r.sent}</b> ta foydalanuvchiga (xato: ${r.failed}, jami TG: ${r.total}).`, [back]);
      } else return false;
    } catch (e) {
      await send(ctx.chatId, `⚠ ${esc(e.message)}\n\nQayta urinib ko‘ring yoki /bekor`);
    }
    return true;
  }

  async function handleCallback(cq) {
    const from = cq.from;
    const data = String(cq.data || '');
    const ctx = { chatId: cq.message ? cq.message.chat.id : from.id, messageId: cq.message ? cq.message.message_id : null };
    const answer = (text) => api('answerCallbackQuery', { callback_query_id: cq.id, ...(text ? { text } : {}) }).catch(() => {});
    if (!/^(a|q|sj|tr|ar|ad|set|x):/.test(data)) return false;
    if (!isAdmin(from.id)) { await answer('Siz admin emassiz'); return true; }
    rememberName(from);
    const [k, op, arg] = data.split(':');
    try {
      if (k === 'a') {
        if (op === 'menu') { conv.delete(ctx.chatId); await menu(ctx, from); }
        else if (op === 'st') await show(ctx, statsText(), [[btn('🔄 Yangilash', 'a:st')], back]);
        else if (op === 'rp') await show(ctx, reportText(), [back]);
        else if (op === 'q') await subjectsView(ctx, 'q:s:', '❓ <b>Savol qo‘shish</b>\nQaysi fanga?');
        else if (op === 'sj') await subjectsView(ctx, 'sj:v:', '📚 <b>Fanlar</b> (qavsda — savollar soni)');
        else if (op === 'tr') await tournamentsView(ctx);
        else if (op === 'ar') await arenasView(ctx);
        else if (op === 'set') await settingsView(ctx, from);
        else if (op === 'ad') await adminsView(ctx, from);
        else if (op === 'bc') {
          conv.set(ctx.chatId, { step: 'broadcast' });
          await show(ctx, `📢 <b>Barcha foydalanuvchilarga xabar yuborish</b>\n\nHozirgi TG foydalanuvchilar soni: <b>${db().users.filter((u) => u.tgId).length}</b> ta.\nYubormoqchi bo‘lgan matningizni yozing (HTML mumkin):`, [[btn('Bekor qilish', 'x:done')]]);
        }
        else if (op === 'web') {
          const token = adminAuth.issue(30 * 60000);
          await send(ctx.chatId, '🔐 Veb admin panelga kirish havolasi (30 daqiqa amal qiladi, hech kimga yubormang):', [[urlBtn('🔐 Admin panelni ochish', `/admin#t=${token}`)]]);
        }
      } else if (k === 'q' && op === 's') {
        conv.set(ctx.chatId, { step: 'questions', subjectId: arg });
        await show(ctx, `❓ <b>${esc(engine.subjectName(arg))}</b> — savollarni matn ko‘rinishida yoki <b>Word (.docx), PDF (.pdf), TXT (.txt)</b> fayl sifatida yuboring!\n\nIstalgan shablondagi testlar avtomatik taniladi (AI sozlangan bo‘lsa oddiy matndan ham test tuzadi).\n\nNamuna:\n<pre>${esc(IMPORT_EXAMPLE)}</pre>`, [[btn('✅ Tugatish', 'x:done')]]);
      } else if (k === 'sj') {
        if (op === 'new') { conv.set(ctx.chatId, { step: 'subjectName' }); await show(ctx, '📚 Yangi fan nomini yozing (masalan: <i>Fizika</i>):', [[btn('Bekor qilish', 'x:done')]]); }
        else if (op === 'v') {
          const n = db().questions.filter((q) => q.subjectId === arg).length;
          await show(ctx, `📚 <b>${esc(engine.subjectName(arg))}</b> — ${n} ta savol`, [[btn('❓ Savol qo‘shish', `q:s:${arg}`)], [btn('🗑 Fanni o‘chirish', `sj:d:${arg}`)], [btn('⬅ Fanlar', 'a:sj')]]);
        } else if (op === 'd') {
          const n = db().questions.filter((q) => q.subjectId === arg).length;
          await show(ctx, `⚠ “${esc(engine.subjectName(arg))}” fani va uning <b>${n}</b> ta savoli butunlay o‘chiriladi. Ishonchingiz komilmi?`, [[btn('🗑 Ha, o‘chirish', `sj:D:${arg}`), btn('Yo‘q', `sj:v:${arg}`)]]);
        } else if (op === 'D') {
          if (db().competitions.some((c) => c.subjectId === arg)) throw new Error('Bu fan arenada ishlatilmoqda. Avval arenani veb panelda o‘chiring.');
          if (db().tournaments.some((t) => t.subjectId === arg && t.state !== 'finished')) throw new Error('Bu fan turnirda ishlatilmoqda.');
          const name = engine.subjectName(arg);
          db().subjects = db().subjects.filter((s) => s.id !== arg);
          db().questions = db().questions.filter((q) => q.subjectId !== arg);
          store.save();
          await answer(`“${name}” o‘chirildi`);
          await subjectsView(ctx, 'sj:v:', '📚 <b>Fanlar</b>');
        }
      } else if (k === 'tr') {
        if (op === 'v') await tournamentView(ctx, arg);
        else if (op === 'go') {
          const t = tournament.findT(arg);
          if (!t) throw new Error('Turnir topilmadi');
          tournament.start(t);
          await answer('Turnir boshlandi');
          await tournamentView(ctx, arg);
        }
        else if (op === 'new') await subjectsView(ctx, 'tr:s:', '🏆 <b>Yangi turnir</b>\nFanni tanlang:');
        else if (op === 's') {
          conv.set(ctx.chatId, { step: 'tourSize', subjectId: arg });
          await show(ctx, '🏆 Necha kishilik?', [[4, 8, 16, 32].map((n) => btn(`${n} kishi`, `tr:z:${n}`)), [btn('Bekor qilish', 'x:done')]]);
        } else if (op === 'z') {
          const c = conv.get(ctx.chatId) || {};
          conv.set(ctx.chatId, { step: 'tourName', subjectId: c.subjectId, size: Number(arg) });
          await show(ctx, `🏆 ${arg} kishilik turnir. Endi turnir nomini yozing (masalan: <i>Matematika kubogi</i>):`, [[btn('Bekor qilish', 'x:done')]]);
        }
      } else if (k === 'ar') {
        const c = arg && engine.findComp(arg);
        if (op === 'v') await arenaView(ctx, arg);
        else if (op === 'go') { if (!c) throw new Error('Arena topilmadi'); arenaStart(c); await answer('Arena boshlandi'); await arenaView(ctx, arg); }
        else if (op === 'st') { if (!c) throw new Error('Arena topilmadi'); arenaStop(c); await answer('Arena yakunlandi'); await arenaView(ctx, arg); }
        else if (op === 'new') await subjectsView(ctx, 'ar:s:', '🏟 <b>Tezkor arena</b> (hozirdan boshlanadi)\nFanni tanlang:');
        else if (op === 's') {
          conv.set(ctx.chatId, { step: 'arenaMin', subjectId: arg });
          await show(ctx, '🏟 Arena qancha davom etsin?', [[30, 60, 90, 120].map((m) => btn(`${m} daq`, `ar:d:${m}`)), [btn('Bekor qilish', 'x:done')]]);
        } else if (op === 'd') {
          const cv = conv.get(ctx.chatId) || {};
          conv.set(ctx.chatId, { step: 'arenaName', subjectId: cv.subjectId, minutes: Number(arg) });
          await show(ctx, `🏟 ${arg} daqiqalik arena. Nomini yozing (masalan: <i>9-sinf matematika</i>):`, [[btn('Bekor qilish', 'x:done')]]);
        }
      } else if (k === 'set') {
        const a = adminOf(from.id);
        if (op === 'n') a.notify = a.notify === false;
        if (op === 'r') a.report = a.report === false;
        store.save();
        await settingsView(ctx, from);
      } else if (k === 'ad') {
        if (!isOwner(from.id)) { await answer('Faqat bosh admin'); return true; }
        const id = Number(arg);
        if (op === 'add') {
          conv.set(ctx.chatId, { step: 'adminAdd' });
          await show(ctx, '➕ <b>Admin qo‘shish</b>\n\nFoydalanuvchi ID sini yuboring:\n• ilovadagi ID (profilda ko‘rinadi, masalan <code>c994eb31f5ce8a7c</code>)\n• yoki Telegram ID (raqam, masalan <code>5393636771</code>)', [[btn('Bekor qilish', 'x:done')]]);
        }
        else if (op === 'ok' || op === 'no') await approve(ctx, from, id, op === 'ok');
        else if (op === 'rm') {
          const a = adminOf(id);
          if (a && a.role !== 'owner') {
            db().botAdmins = db().botAdmins.filter((x) => x.tgId !== id);
            store.save();
            send(id, 'ℹ Siz adminlar ro‘yxatidan chiqarildingiz.');
          }
          await adminsView(ctx, from);
        }
      } else if (k === 'x') {
        conv.delete(ctx.chatId);
        await menu(ctx, from);
      }
      await answer();
    } catch (e) {
      await answer(String(e.message).slice(0, 190));
      await send(ctx.chatId, `⚠ ${esc(e.message)}`);
    }
    return true;
  }

  function stop() {
    events.off('user:new', onUser);
    events.off('tournament:finished', onTour);
  }

  return { handleMessage, handleCallback, tick, isAdmin, statsText, reportText, notifyAdmins, broadcast, stop };
}

module.exports = { createAdminBot };
