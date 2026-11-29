// Savollarni tekshirish va matndan import qilish (veb admin panel va Telegram bot uchun umumiy)
function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

function validateQuestion(b) {
  const text = str(b.text, 1000);
  const options = Array.isArray(b.options) ? b.options.map((o) => str(o, 300)) : [];
  const correct = Number(b.correct);
  if (!text) throw httpErr(400, 'Savol matnini kiriting');
  if (options.length !== 4 || options.some((o) => !o)) throw httpErr(400, '4 ta variantning hammasini kiriting');
  if (new Set(options.map((o) => o.toLowerCase())).size !== 4) throw httpErr(400, 'Variantlar bir-biridan farq qilishi kerak');
  if (!Number.isInteger(correct) || correct < 0 || correct > 3) throw httpErr(400, 'To‘g‘ri javobni belgilang');
  return { text, options, correct };
}

// Format: savollar orasida bo'sh qator, variantlar "A) ...", to'g'ri javob oldida (yoki oxirida) "*".
// JSON massiv ham qabul qilinadi: [{"text":"…","options":["a","b","c","d"],"correct":1}]
function parseImport(text) {
  text = String(text || '').replace(/\r/g, '').trim();
  if (!text) throw httpErr(400, 'Matn bo‘sh');
  let items;
  if (text.startsWith('[')) {
    try { items = JSON.parse(text); } catch (_) { throw httpErr(400, 'JSON noto‘g‘ri'); }
    if (!Array.isArray(items)) throw httpErr(400, 'JSON massiv bo‘lishi kerak');
  } else {
    const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
    items = blocks.map((block, n) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const optRe = /^(\*?)\s*([A-Da-d]|[1-4])[\).:]\s*(.+)$/;
      const qLines = []; const options = [];
      let correct = -1;
      for (const l of lines) {
        const m = l.match(optRe);
        if (m && (options.length || qLines.length)) {
          if (m[1] === '*') correct = options.length;
          options.push(m[3].replace(/\s*\*$/, '').trim());
          if (/\*$/.test(m[3])) correct = options.length - 1;
        } else qLines.push(l);
      }
      if (options.length !== 4) throw httpErr(400, `${n + 1}-savolda 4 ta variant bo‘lishi kerak (topildi: ${options.length})`);
      if (correct < 0) throw httpErr(400, `${n + 1}-savolda to‘g‘ri javob * bilan belgilanmagan`);
      return { text: qLines.join(' '), options, correct };
    });
  }
  return items.map((it, i) => {
    try { return validateQuestion(it); } catch (e) { throw httpErr(400, `${i + 1}-savol: ${e.message}`); }
  });
}

module.exports = { validateQuestion, parseImport };
