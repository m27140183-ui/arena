// Fayldan (.txt, .docx, .pdf) testlarni ajratib olish va AI orqali yaratish (tashqi kutubxonalarsiz)
const zlib = require('zlib');
const { validateQuestion } = require('./questions');

// ---------- DOCX (ZIP -> word/document.xml) ----------
function extractDocxText(buf) {
  // ZIP markaziy katalogi (End of Central Directory: 0x06054b50)
  let eocd = -1;
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('DOCX fayl tuzilmasi noto‘g‘ri');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const totalEntries = buf.readUInt16LE(eocd + 10);

  let pos = cdOffset;
  for (let n = 0; n < totalEntries && pos + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;

    if (name === 'word/document.xml') {
      if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('DOCX lokal sarlavha xatosi');
      const lNameLen = buf.readUInt16LE(localOffset + 26);
      const lExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const raw = buf.subarray(dataStart, dataStart + compSize);
      const xml = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
      return xml
        .replace(/<\/w:p>/g, '\n')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<w:tab[^>]*\/>/g, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\r/g, '');
    }
  }
  throw new Error('DOCX ichida word/document.xml topilmadi');
}

// ---------- PDF matn ajratish ----------
function decodePdfString(s) {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractPdfText(buf) {
  const rawStr = buf.toString('latin1');
  const chunks = [];
  const streamRe = /stream[\r\n]+([\s\S]*?)[\r\n]*endstream/g;
  let m;
  while ((m = streamRe.exec(rawStr)) !== null) {
    const start = m.index + m[0].indexOf(m[1]);
    const slice = buf.subarray(start, start + m[1].length);
    let text = '';
    try { text = zlib.inflateSync(slice).toString('latin1'); }
    catch (_) {
      try { text = zlib.inflateRawSync(slice).toString('latin1'); }
      catch (_) { text = slice.toString('latin1'); }
    }
    // BT ... ET bloklaridan Tj / TJ matnlarini olish
    const tjRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ/g;
    let tm;
    while ((tm = tjRe.exec(text)) !== null) {
      if (tm[1] !== undefined) {
        chunks.push(decodePdfString(tm[1]));
      } else if (tm[2] !== undefined) {
        const inner = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
        let im;
        let line = '';
        while ((im = inner.exec(tm[2])) !== null) line += decodePdfString(im[1]);
        if (line) chunks.push(line);
      }
    }
  }
  return chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractTextFromFile(buffer, filename = '') {
  const ext = String(filename).toLowerCase().split('.').pop();
  if (ext === 'docx') return extractDocxText(buffer);
  if (ext === 'pdf') return extractPdfText(buffer);
  if (ext === 'doc') throw new Error('Eski .doc formati qo‘llab-quvvatlanmaydi. Iltimos .docx, .pdf yoki .txt yuboring.');
  return buffer.toString('utf8');
}

// ---------- Har qanday shablondagi testlarni ajratish (AI yo'q bo'lganda zaxira) ----------
function parseAnyTemplate(text) {
  const cleaned = String(text || '').replace(/\r/g, '').trim();
  if (!cleaned) return [];

  // JSON massiv bo'lsa
  if (cleaned.startsWith('[')) {
    try {
      const arr = JSON.parse(cleaned);
      if (Array.isArray(arr)) return arr.map((it) => validateQuestion(it));
    } catch (_) {}
  }

  // Oxiridagi umumiy javoblar kalitini ajratib olish (masalan: "Javoblar: 1-B, 2-A" yoki "1. B 2. C")
  const keyMap = new Map();
  const keyLineRe = /(?:^|\n)(?:javoblar|kalit|answers|keys)\s*:?[\s\S]*$/i;
  let bodyText = cleaned;
  const keyMatch = cleaned.match(keyLineRe);
  if (keyMatch) {
    const pairRe = /(\d+)\s*[-.):]\s*([A-Da-d])/g;
    let pm;
    while ((pm = pairRe.exec(keyMatch[0])) !== null) {
      keyMap.set(Number(pm[1]), 'ABCD'.indexOf(pm[2].toUpperCase()));
    }
    if (keyMap.size > 0) bodyText = cleaned.slice(0, keyMatch.index).trim();
  }

  // Qatorlar bo'yicha ajratish: har qanday A)/A./a)/1) variantlar va * / + / (to'g'ri) / Javob: X belgilarini taniydi
  const lines = bodyText.split('\n').map((l) => l.trim());
  const questions = [];
  let cur = null;

  const flush = () => {
    if (!cur) return;
    if (cur.options.length === 4) {
      if (cur.correct < 0 && cur.num && keyMap.has(cur.num)) cur.correct = keyMap.get(cur.num);
      if (cur.correct >= 0 && cur.text.trim()) {
        try { questions.push(validateQuestion({ text: cur.text.trim(), options: cur.options, correct: cur.correct })); }
        catch (_) {}
      }
    }
    cur = null;
  };

  const optRe = /^([*+]?)\s*([A-Da-d])\s*[).:\]]\s*(.+)$/;
  const ansRe = /^(?:to['‘’]?g['‘’]?ri\s*javob|javob|answer|ans)\s*[:=-]\s*([A-Da-d])/i;
  const qNumRe = /^(\d+)\s*[).:-]\s+(.+)$/;

  for (const line of lines) {
    if (!line) {
      if (cur && cur.options.length === 4) flush();
      continue;
    }
    const am = line.match(ansRe);
    if (am && cur) {
      cur.correct = 'ABCD'.indexOf(am[1].toUpperCase());
      continue;
    }
    const om = line.match(optRe);
    if (om) {
      if (!cur) continue;
      let optText = om[3].trim();
      const isRight = !!om[1] || /\*$/.test(optText) || /\((?:to['‘’]?g['‘’]?ri|correct|\+)\)\s*$/i.test(optText);
      optText = optText.replace(/\*$/, '').replace(/\((?:to['‘’]?g['‘’]?ri|correct|\+)\)\s*$/i, '').trim();
      cur.options.push(optText);
      if (isRight) cur.correct = cur.options.length - 1;
      continue;
    }
    if (cur && cur.options.length === 4) flush();
    if (!cur) {
      const qm = line.match(qNumRe);
      cur = { num: qm ? Number(qm[1]) : questions.length + 1, text: qm ? qm[2] : line, options: [], correct: -1 };
    } else {
      cur.text += ' ' + line;
    }
  }
  flush();
  return questions;
}

// ---------- AI orqali test ajratish / yaratish ----------
const SYSTEM_PROMPT =
  'Siz test tuzuvchi va matndan test ajratuvchi yordamchisiz. ' +
  'Berilgan hujjat/matndan 4 variantli (A, B, C, D) test savollarini ajratib oling; ' +
  'agar matn oddiy konspekt/mavzu bo‘lsa, shu mavzu asosida sifatli test savollarini tuzing. ' +
  'Faqat JSON massiv qaytaring: [{"text":"Savol matni","options":["A","B","C","D"],"correct":0}]. ' +
  'correct — 0 dan 3 gacha indeks (0=A, 1=B, 2=C, 3=D). Boshqa hech qanday izoh yozmang.';

async function callGemini({ text, buffer, mimeType, instruction }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const parts = [{ text: SYSTEM_PROMPT + (instruction ? `\nAdmin ko‘rsatmasi: ${instruction}` : '') }];
  if (buffer && mimeType === 'application/pdf') {
    parts.push({ inline_data: { mime_type: 'application/pdf', data: buffer.toString('base64') } });
  }
  if (text && text.trim()) {
    parts.push({ text: 'Hujjat matni:\n' + text.slice(0, 45000) });
  }
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data.error && data.error.message) || 'Gemini API xatosi');
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  return JSON.parse(raw);
}

async function callOpenAI({ text, instruction }) {
  const key = process.env.OPENAI_API_KEY || process.env.AI_API_KEY;
  if (!key) return null;
  const base = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: (instruction ? `Ko‘rsatma: ${instruction}\n\n` : '') + text.slice(0, 45000) },
      ],
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data.error && data.error.message) || 'AI API xatosi');
  let raw = data.choices?.[0]?.message?.content || '[]';
  raw = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  return JSON.parse(raw);
}

async function generateQuestionsFromFile({ buffer, filename = 'file.txt', instruction = '' }) {
  const ext = String(filename).toLowerCase().split('.').pop();
  let text = '';
  try { text = extractTextFromFile(buffer, filename); }
  catch (e) {
    if (ext !== 'pdf' || !process.env.GEMINI_API_KEY) throw e;
  }

  let items = null;
  let usedAI = false;

  if (process.env.GEMINI_API_KEY) {
    const arr = await callGemini({
      text,
      buffer: ext === 'pdf' ? buffer : null,
      mimeType: ext === 'pdf' ? 'application/pdf' : null,
      instruction,
    });
    if (Array.isArray(arr)) { items = arr; usedAI = true; }
  } else if (process.env.OPENAI_API_KEY || process.env.AI_API_KEY) {
    if (!text.trim()) throw new Error('Fayldan matn ajratib bo‘lmadi');
    const arr = await callOpenAI({ text, instruction });
    if (Array.isArray(arr)) { items = arr; usedAI = true; }
  }

  if (!items) {
    if (!text.trim()) throw new Error('Fayl bo‘sh yoki matn ajratib bo‘lmadi (skanerlangan PDF uchun GEMINI_API_KEY kerak)');
    items = parseAnyTemplate(text);
  }

  const valid = [];
  for (const it of items) {
    try { valid.push(validateQuestion(it)); } catch (_) {}
  }
  if (!valid.length) {
    throw new Error(usedAI
      ? 'AI bu fayldan yaroqli 4 variantli savollar tuza olmadi'
      : 'Fayldan savollar ajratib bo‘lmadi. AI uchun GEMINI_API_KEY/OPENAI_API_KEY sozlang yoki A) B) C) D) shablonidan foydalaning.');
  }
  return { items: valid, usedAI };
}

module.exports = { extractTextFromFile, parseAnyTemplate, generateQuestionsFromFile };
