// Aqliy o'yinlar va boshqotirmalar: Tez hisob, Krossvord (yechish + yaratish), Sudoku,
// Topishmoqlar, So'z yasash (anagramma), Xotira kartalari, 15 boshqotirma.
// Har bir o'yin: Puzzles.<nom>(konteyner) → { stop() } (taymerlarni to'xtatish uchun)
(function (global) {
  const P = {};
  const rnd = (n) => Math.floor(Math.random() * n);
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pick = (arr, n) => shuffle(arr).slice(0, n);

  // Tanga berish (oncekey berilsa — shu qurilmada faqat bir marta)
  async function reward(game, onceKey) {
    const u = await loadUser();
    if (!u) return 0;
    if (onceKey) {
      const k = 'el_rw_' + onceKey;
      if (localStorage.getItem(k)) return 0;
      localStorage.setItem(k, '1');
    }
    try {
      const r = await api('/api/games/result', { body: { game, outcome: 'win' } });
      setUser(r.user);
      return r.coins || 0;
    } catch (_) { return 0; }
  }
  const coinLine = (c) => (c ? `<div class="gain">+${c} <i class="coin"></i></div>` : '');

  function resultCard(el, { icon, title, text, coins, againText = '🔄 Qayta o‘ynash', onAgain }) {
    el.innerHTML = `<div class="pz-card center pz-result">
      <div class="pz-big">${icon}</div>
      <h3>${title}</h3>
      <p class="muted">${text}</p>
      ${coinLine(coins)}
      <button class="btn primary lg" type="button" data-again>${againText}</button>
    </div>`;
    $('[data-again]', el).onclick = onAgain;
  }

  // ====================================================================
  // ⚡ TEZ HISOB
  // ====================================================================
  P.math = function (el) {
    let timer = null, active = false;
    const intro = () => {
      el.innerHTML = `<div class="pz-card center">
        <div class="pz-big">⚡</div>
        <h3>Tez hisob — 60 soniya</h3>
        <p class="muted">Iloji boricha ko‘proq misol yeching. <b>15+</b> to‘g‘ri javob uchun <b>+3 <i class="coin"></i></b>.</p>
        <button class="btn primary lg" type="button" id="mStart">▶ Boshlash</button>
      </div>`;
      $('#mStart', el).onclick = start;
    };
    function start() {
      let score = 0, total = 0, sec = 60, ans = 0, streak = 0;
      active = true;
      const next = () => {
        const op = ['+', '−', '×'][rnd(3)];
        let a = rnd(25) + 3, b = rnd(19) + 2;
        if (op === '−' && b > a) [a, b] = [b, a];
        if (op === '×') { a = rnd(11) + 2; b = rnd(11) + 2; }
        ans = op === '+' ? a + b : op === '−' ? a - b : a * b;
        const ch = new Set([ans]);
        while (ch.size < 4) { const d = (rnd(11) - 5) || 3; if (ans + d >= 0) ch.add(ans + d); }
        el.innerHTML = `<div class="pz-card center">
          <div class="pz-top"><span class="badge active">⏱ <b id="mSec">${sec}</b> s</span><span class="badge gold">✅ ${score}${streak >= 3 ? ` · 🔥${streak}` : ''}</span></div>
          <div class="timebar"><i style="width:${(sec / 60) * 100}%" id="mBar"></i></div>
          <div class="math-q">${a} ${op} ${b}</div>
          <div class="math-opts">${shuffle([...ch]).map((v) => `<button class="opt" type="button" data-v="${v}">${v}</button>`).join('')}</div>
        </div>`;
        $$('[data-v]', el).forEach((btn) => btn.onclick = () => {
          total++;
          if (Number(btn.dataset.v) === ans) { score++; streak++; haptic('light'); } else { streak = 0; haptic('error'); }
          next();
        });
      };
      next();
      clearInterval(timer);
      timer = setInterval(async () => {
        sec--;
        const s = $('#mSec', el); if (s) s.textContent = sec;
        const bar = $('#mBar', el); if (bar) bar.style.width = (sec / 60) * 100 + '%';
        if (sec > 0) return;
        clearInterval(timer);
        active = false;
        const won = score >= 15;
        const coins = won ? await reward('math') : 0;
        resultCard(el, { icon: won ? '🏆' : '⏱', title: 'Vaqt tugadi!', text: `Natija: <b>${score}</b> ta to‘g‘ri (${total} tadan)${won ? '' : ' · tanga uchun 15 ta kerak'}`, coins, onAgain: start });
      }, 1000);
    }
    intro();
    return { stop() { clearInterval(timer); }, isActive: () => active };
  };

  // ====================================================================
  // 🧩 KROSSVORD
  // ====================================================================
  const CW = {};
  CW.norm = (s) => String(s || '').normalize('NFC').toUpperCase().replace(/[^\p{L}]/gu, '');

  // So'zlarni kesishtirib joylashtiradi. Bir necha urinishdan eng ko'p so'z joylashgan va ixcham variant olinadi.
  CW.layout = function (words, tries = 60) {
    const list = words.map((w) => ({ answer: CW.norm(w.answer), clue: String(w.clue || '').trim() })).filter((w) => w.answer.length >= 2);
    if (!list.length) return { rows: 0, cols: 0, entries: [], skipped: [] };
    let best = null;
    for (let t = 0; t < tries; t++) {
      const order = list.map((w) => [w.answer.length + (t ? Math.random() * 4 : 0), w]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
      const grid = new Map();
      const placed = [], skipped = [];
      let minR = 0, maxR = 0, minC = 0, maxC = 0;
      const key = (r, c) => r + ',' + c;
      const check = (ans, r, c, dir) => {
        const dr = dir === 'd' ? 1 : 0, dc = dir === 'a' ? 1 : 0;
        if (grid.has(key(r - dr, c - dc)) || grid.has(key(r + dr * ans.length, c + dc * ans.length))) return -1;
        let inter = 0;
        for (let i = 0; i < ans.length; i++) {
          const rr = r + dr * i, cc = c + dc * i;
          const cell = grid.get(key(rr, cc));
          if (cell) {
            if (cell.ch !== ans[i] || cell[dir]) return -1;
            inter++;
          } else if (dir === 'a' ? (grid.has(key(rr - 1, cc)) || grid.has(key(rr + 1, cc))) : (grid.has(key(rr, cc - 1)) || grid.has(key(rr, cc + 1)))) {
            return -1;
          }
        }
        return inter;
      };
      const put = (w, r, c, dir) => {
        for (let i = 0; i < w.answer.length; i++) {
          const rr = r + (dir === 'd' ? i : 0), cc = c + (dir === 'a' ? i : 0);
          const cell = grid.get(key(rr, cc)) || { ch: w.answer[i] };
          cell[dir] = true;
          grid.set(key(rr, cc), cell);
          minR = Math.min(minR, rr); maxR = Math.max(maxR, rr); minC = Math.min(minC, cc); maxC = Math.max(maxC, cc);
        }
        placed.push({ ...w, row: r, col: c, dir });
      };
      put(order[0], 0, 0, t % 2 ? 'd' : 'a');
      for (const w of order.slice(1)) {
        let cand = null;
        for (const [k, cell] of grid) {
          const [r0, c0] = k.split(',').map(Number);
          for (let i = 0; i < w.answer.length; i++) {
            if (w.answer[i] !== cell.ch) continue;
            for (const dir of ['a', 'd']) {
              if (cell[dir]) continue;
              const r = dir === 'd' ? r0 - i : r0, c = dir === 'a' ? c0 - i : c0;
              const inter = check(w.answer, r, c, dir);
              if (inter < 1) continue;
              const er = dir === 'd' ? r + w.answer.length - 1 : r, ec = dir === 'a' ? c + w.answer.length - 1 : c;
              const h = Math.max(maxR, er) - Math.min(minR, r) + 1, wd = Math.max(maxC, ec) - Math.min(minC, c) + 1;
              if (h > 20 || wd > 20) continue;
              const score = inter * 1000 - h * wd - Math.abs(h - wd) * 6 + Math.random();
              if (!cand || score > cand.score) cand = { r, c, dir, score };
            }
          }
        }
        if (cand) put(w, cand.r, cand.c, cand.dir); else skipped.push(w.answer);
      }
      const area = (maxR - minR + 1) * (maxC - minC + 1);
      if (!best || placed.length > best.placed.length || (placed.length === best.placed.length && area < best.area)) {
        best = { placed, skipped, minR, minC, rows: maxR - minR + 1, cols: maxC - minC + 1, area };
      }
      if (!best.skipped.length && t > 15) break;
    }
    return {
      rows: best.rows, cols: best.cols, skipped: best.skipped,
      entries: best.placed.map((e) => ({ answer: e.answer, clue: e.clue, row: e.row - best.minR, col: e.col - best.minC, dir: e.dir })),
    };
  };

  // Raqamlash: boshlanish kataklari qator-ustun tartibida
  CW.number = function (entries) {
    const starts = [...new Set(entries.map((e) => e.row + ',' + e.col))]
      .map((k) => k.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const num = new Map(starts.map(([r, c], i) => [r + ',' + c, i + 1]));
    entries.forEach((e) => { e.num = num.get(e.row + ',' + e.col); });
    return num;
  };

  CW.cellsOf = (e) => Array.from({ length: e.answer.length }, (_, i) => [e.row + (e.dir === 'd' ? i : 0), e.col + (e.dir === 'a' ? i : 0)]);

  // Tayyor krossvordlar
  CW.PRESETS = [
    { id: 'p1', title: 'O‘zbekiston', words: [
      ['TOSHKENT', 'O‘zbekiston poytaxti'], ['SAMARQAND', 'Registon maydoni joylashgan shahar'], ['AMUDARYO', 'O‘rta Osiyodagi eng sersuv daryo'],
      ['NAVOIY', '“Xamsa” dostonlari muallifi'], ['PAXTA', '“Oq oltin” deb ataladigan ekin'], ['BUXORO', 'Ark qal’asi va Minorai Kalon shahri'],
      ['SUMALAK', 'Navro‘zda bug‘doy maysasidan pishiriladigan taom'], ['XIVA', 'Ichan qal’a joylashgan shahar'],
    ] },
    { id: 'p2', title: 'Fanlar olami', words: [
      ['KISLOROD', 'Nafas olish uchun zarur gaz'], ['FOTOSINTEZ', 'O‘simliklarning yorug‘likda oziq hosil qilishi'], ['YURAK', 'Qonni tomirlar bo‘ylab haydaydigan a’zo'],
      ['EKVATOR', 'Yerni shimoliy va janubiy yarim sharlarga ajratuvchi chiziq'], ['ALGEBRA', 'Al-Xorazmiy asari nomidan kelib chiqqan fan'],
      ['MARS', 'Qizil sayyora'], ['ATOM', 'Kimyoviy elementning eng kichik zarrasi'], ['PIFAGOR', 'To‘g‘ri burchakli uchburchak teoremasi muallifi'],
    ] },
    { id: 'p3', title: 'Tabiat va hayvonlar', words: [
      ['ASALARI', 'Asal yig‘uvchi hasharot'], ['TUYA', '“Cho‘l kemasi”'], ['QALDIRG‘OCH', 'Bahorda qaytib keladigan qush'],
      ['BAHOR', 'Yilning eng yangilanish fasli'], ['ARSLON', '“Hayvonlar shohi”'], ['DELFIN', 'Dengizda yashovchi aqlli sutemizuvchi'],
      ['CHINOR', 'Uzoq yashaydigan ulkan daraxt'], ['KAMALAK', 'Yomg‘irdan keyin osmonda paydo bo‘ladigan rangli yoy'],
    ] },
  ];

  // Krossvordni yechish oynasi
  CW.play = function (el, puzzle, { onSolved, onBack } = {}) {
    const entries = puzzle.entries.map((e) => ({ ...e }));
    CW.number(entries);
    const cells = new Map();
    entries.forEach((e, idx) => CW.cellsOf(e).forEach(([r, c], i) => {
      const k = r + ',' + c;
      const cell = cells.get(k) || { ch: e.answer[i], r, c, ents: [] };
      cell.ents.push(idx);
      cells.set(k, cell);
    }));
    const letters = {};
    const bad = new Set();
    let curEnt = entries.findIndex((e) => e.dir === 'a');
    if (curEnt < 0) curEnt = 0;
    let curKey = entries[curEnt].row + ',' + entries[curEnt].col;
    let hints = 0, solved = false;

    const order = entries.map((e, i) => i).sort((a, b) => (entries[a].dir === entries[b].dir ? entries[a].num - entries[b].num : entries[a].dir === 'a' ? -1 : 1));

    el.innerHTML = `
      <div class="row between" style="margin-bottom:10px">
        <button class="btn sm" type="button" id="cwBack">← Krossvordlar</button>
        <span class="faint small" id="cwProg"></span>
      </div>
      <div class="pz-card cw-card">
        <div class="cw-title"><b>${esc(puzzle.title)}</b>${puzzle.authorName ? `<span class="faint small"> · ${esc(puzzle.authorName)}</span>` : ''}</div>
        <div class="cw-bar"><button type="button" class="cw-nav" id="cwPrev">‹</button><div id="cwClue"></div><button type="button" class="cw-nav" id="cwNext">›</button></div>
        <div class="cw-grid-wrap"><div class="cw-grid" id="cwGrid" style="grid-template-columns:repeat(${puzzle.cols}, minmax(0, 1fr));width:min(100%, ${puzzle.cols * 44}px)"></div></div>
        <input class="cw-input" id="cwIn" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="next">
        <div class="row" style="justify-content:center;margin-top:12px">
          <button class="btn sm" type="button" id="cwCheck">✓ Tekshirish</button>
          <button class="btn sm" type="button" id="cwHint">💡 Harf ochish</button>
          <button class="btn sm ghost" type="button" id="cwClear">Tozalash</button>
        </div>
      </div>
      <div class="cw-clues">
        <div><h4>→ Gorizontal</h4><ol id="cwA"></ol></div>
        <div><h4>↓ Vertikal</h4><ol id="cwD"></ol></div>
      </div>`;
    const input = $('#cwIn', el);

    function render() {
      const e = entries[curEnt];
      const wordKeys = new Set(CW.cellsOf(e).map(([r, c]) => r + ',' + c));
      let html = '';
      for (let r = 0; r < puzzle.rows; r++) for (let c = 0; c < puzzle.cols; c++) {
        const k = r + ',' + c;
        const cell = cells.get(k);
        if (!cell) { html += '<div class="cw-cell"></div>'; continue; }
        const n = entries.find((x) => x.row === r && x.col === c);
        const cls = ['cw-cell', 'on'];
        if (wordKeys.has(k)) cls.push('word');
        if (k === curKey) cls.push('cur');
        if (bad.has(k)) cls.push('bad');
        if (solved) cls.push('ok');
        html += `<div class="${cls.join(' ')}" data-k="${k}">${n ? `<span class="n">${n.num}</span>` : ''}${esc(letters[k] || '')}</div>`;
      }
      $('#cwGrid', el).innerHTML = html;
      $$('#cwGrid [data-k]', el).forEach((d) => d.onclick = () => tap(d.dataset.k));
      $('#cwClue', el).innerHTML = `<b>${e.num} ${e.dir === 'a' ? '→' : '↓'}</b> ${esc(e.clue)} <span class="faint">(${e.answer.length})</span>`;
      const done = (x) => CW.cellsOf(x).every(([r, c]) => letters[r + ',' + c]);
      const li = (x, i) => `<li class="${i === curEnt ? 'cur' : ''} ${done(x) ? 'done' : ''}" data-e="${i}"><b>${x.num}.</b> ${esc(x.clue)}</li>`;
      $('#cwA', el).innerHTML = order.filter((i) => entries[i].dir === 'a').map((i) => li(entries[i], i)).join('');
      $('#cwD', el).innerHTML = order.filter((i) => entries[i].dir === 'd').map((i) => li(entries[i], i)).join('') || '<li class="faint">—</li>';
      $$('[data-e]', el).forEach((l) => l.onclick = () => { curEnt = Number(l.dataset.e); curKey = entries[curEnt].row + ',' + entries[curEnt].col; render(); focus(); });
      const filled = [...cells.keys()].filter((k) => letters[k]).length;
      $('#cwProg', el).textContent = `${filled} / ${cells.size} harf`;
    }
    function focus() { if (!solved) { input.value = ' '; input.focus({ preventScroll: true }); } }
    function tap(k) {
      const cell = cells.get(k);
      if (k === curKey && cell.ents.length > 1) curEnt = cell.ents.find((i) => i !== curEnt);
      else if (!cell.ents.includes(curEnt)) curEnt = cell.ents.find((i) => entries[i].dir === entries[curEnt].dir) ?? cell.ents[0];
      curKey = k;
      render(); focus();
    }
    function step(delta) {
      const ks = CW.cellsOf(entries[curEnt]).map(([r, c]) => r + ',' + c);
      const i = ks.indexOf(curKey) + delta;
      if (i >= 0 && i < ks.length) curKey = ks[i];
    }
    function type(ch) {
      if (solved) return;
      letters[curKey] = ch;
      bad.delete(curKey);
      step(1);
      afterChange();
    }
    function back() {
      if (solved) return;
      if (letters[curKey]) delete letters[curKey];
      else { step(-1); delete letters[curKey]; }
      bad.delete(curKey);
      render();
    }
    function moveEntry(d) {
      const pos = order.indexOf(curEnt);
      curEnt = order[(pos + d + order.length) % order.length];
      curKey = entries[curEnt].row + ',' + entries[curEnt].col;
      render(); focus();
    }
    async function afterChange() {
      render();
      const all = [...cells.entries()];
      if (all.some(([k]) => !letters[k])) return;
      if (all.every(([k, c]) => letters[k] === c.ch)) {
        solved = true;
        input.blur();
        render();
        haptic('success');
        const coins = onSolved ? await onSolved({ hints }) : 0;
        const box = document.createElement('div');
        box.className = 'pz-card center pz-result';
        box.innerHTML = `<div class="pz-big">🏆</div><h3>Krossvord yechildi!</h3>
          <p class="muted">${hints ? `${hints} ta harf ochildi` : 'Hech qanday yordamsiz — zo‘r!'}</p>${coinLine(coins)}
          <button class="btn primary" type="button">← Boshqa krossvord</button>`;
        $('button', box).onclick = () => onBack && onBack();
        el.insertBefore(box, el.children[1]);
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        toast('Hammasi to‘ldirildi, lekin ba’zi harflar xato. “Tekshirish”ni bosing.', true);
      }
    }

    input.addEventListener('keydown', (ev) => {
      const k = ev.key;
      if (k === 'Backspace') { ev.preventDefault(); back(); return; }
      if (k === 'Enter' || k === 'Tab') { ev.preventDefault(); moveEntry(ev.shiftKey ? -1 : 1); return; }
      const arrows = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
      if (arrows[k]) {
        ev.preventDefault();
        const [r, c] = curKey.split(',').map(Number);
        const nk = (r + arrows[k][0]) + ',' + (c + arrows[k][1]);
        if (cells.has(nk)) {
          const want = arrows[k][0] ? 'd' : 'a';
          const cell = cells.get(nk);
          curEnt = cell.ents.find((i) => entries[i].dir === want) ?? cell.ents[0];
          curKey = nk; render();
        }
      }
    });
    input.addEventListener('input', () => {
      const v = input.value;
      if (v === '') back(); // mobil klaviaturada o'chirish tugmasi
      else for (const ch of CW.norm(v)) type(ch);
      input.value = ' ';
    });
    $('#cwPrev', el).onclick = () => moveEntry(-1);
    $('#cwNext', el).onclick = () => moveEntry(1);
    const isActive = () => !solved && Object.keys(letters).length > 0;
    $('#cwBack', el).onclick = () => confirmLeave(() => onBack && onBack(), isActive() ? 'Krossvord hali yechilmagan. Chiqsangiz, yozgan harflaringiz o‘chib ketadi.' : null);
    $('#cwCheck', el).onclick = () => {
      bad.clear();
      for (const [k, c] of cells) if (letters[k] && letters[k] !== c.ch) bad.add(k);
      render();
      toast(bad.size ? `${bad.size} ta harf xato (qizil)` : 'Hozircha xato yo‘q 👍', !!bad.size);
    };
    $('#cwHint', el).onclick = () => {
      if (solved) return;
      const c = cells.get(curKey);
      if (letters[curKey] === c.ch) { toast('Bu harf allaqachon to‘g‘ri'); return; }
      hints++;
      type(c.ch);
    };
    $('#cwClear', el).onclick = () => {
      if (solved || !confirm('Barcha harflar o‘chirilsinmi?')) return;
      for (const k of Object.keys(letters)) delete letters[k];
      bad.clear(); render();
    };
    render();
    return { stop() {}, isActive };
  };

  // Krossvord yaratish oynasi
  CW.create = function (el, { onSaved, onBack } = {}) {
    let rows = [['', ''], ['', ''], ['', ''], ['', ''], ['', '']];
    let lay = null, saved = false;
    const isActive = () => !saved && rows.some(([a, c]) => a.trim() || c.trim());
    el.innerHTML = `
      <div class="row between" style="margin-bottom:10px">
        <button class="btn sm" type="button" id="ccBack">← Krossvordlar</button>
      </div>
      <div class="pz-card">
        <h3 style="margin-top:0">➕ Krossvord yaratish</h3>
        <p class="muted small" style="margin-top:0">So‘z va unga savol yozing — kataklar avtomatik joylashtiriladi. Kamida 3 ta so‘z kerak.
          <b>o‘</b> va <b>g‘</b> harflari <b>o</b> va <b>g</b> deb yoziladi.</p>
        <label>Krossvord nomi</label>
        <input id="ccTitle" maxlength="60" placeholder="Masalan: Tarix bo‘yicha krossvord">
        <label>So‘zlar va savollar</label>
        <div id="ccRows"></div>
        <button class="btn sm" type="button" id="ccAdd" style="margin-top:8px">+ So‘z qo‘shish</button>
        <div class="row" style="margin-top:16px">
          <button class="btn primary" type="button" id="ccBuild">🧩 Joylashtirish</button>
        </div>
        <div id="ccPrev"></div>
      </div>`;
    const drawRows = () => {
      $('#ccRows', el).innerHTML = rows.map(([a, c], i) => `<div class="cc-row">
        <span class="faint small">${i + 1}</span>
        <input data-a="${i}" maxlength="20" placeholder="So‘z" value="${esc(a)}" autocapitalize="characters">
        <input data-c="${i}" maxlength="150" placeholder="Savol / ta’rif" value="${esc(c)}">
        <button type="button" class="cc-del" data-del="${i}" title="O‘chirish">✕</button>
      </div>`).join('');
      $$('[data-a]', el).forEach((x) => x.oninput = () => { rows[x.dataset.a][0] = x.value; });
      $$('[data-c]', el).forEach((x) => x.oninput = () => { rows[x.dataset.c][1] = x.value; });
      $$('[data-del]', el).forEach((x) => x.onclick = () => { if (rows.length > 1) { rows.splice(Number(x.dataset.del), 1); drawRows(); } });
    };
    drawRows();
    $('#ccAdd', el).onclick = () => { if (rows.length < 30) { rows.push(['', '']); drawRows(); } };
    $('#ccBack', el).onclick = () => confirmLeave(() => onBack && onBack(), isActive() ? 'Krossvord saqlanmagan. Chiqsangiz, yozganlaringiz o‘chib ketadi.' : null);
    $('#ccBuild', el).onclick = () => {
      const words = rows.filter(([a, c]) => CW.norm(a).length >= 2 && c.trim()).map(([answer, clue]) => ({ answer, clue }));
      const noClue = rows.filter(([a, c]) => CW.norm(a).length >= 2 && !c.trim());
      if (noClue.length) { toast(`“${CW.norm(noClue[0][0])}” so‘zi uchun savol yozing`, true); return; }
      if (words.length < 3) { toast('Kamida 3 ta so‘z va savol yozing', true); return; }
      lay = CW.layout(words);
      CW.number(lay.entries);
      const map = new Map();
      lay.entries.forEach((e) => CW.cellsOf(e).forEach(([r, c], i) => map.set(r + ',' + c, e.answer[i])));
      let g = '';
      for (let r = 0; r < lay.rows; r++) for (let c = 0; c < lay.cols; c++) {
        const k = r + ',' + c;
        const n = lay.entries.find((e) => e.row === r && e.col === c);
        g += map.has(k) ? `<div class="cw-cell on">${n ? `<span class="n">${n.num}</span>` : ''}${map.get(k)}</div>` : '<div class="cw-cell"></div>';
      }
      $('#ccPrev', el).innerHTML = `
        <div class="cw-grid-wrap" style="margin-top:16px"><div class="cw-grid" style="grid-template-columns:repeat(${lay.cols}, minmax(0, 1fr));width:min(100%, ${lay.cols * 34}px)">${g}</div></div>
        ${lay.skipped.length ? `<div class="error" style="margin-top:10px">Joylashmadi: <b>${lay.skipped.map(esc).join(', ')}</b> — boshqa so‘zlar bilan umumiy harfi yo‘q. Almashtiring yoki “Joylashtirish”ni qayta bosing.</div>` : ''}
        <div class="row" style="margin-top:14px">
          <button class="btn" type="button" id="ccAgain">🔀 Boshqa variant</button>
          <button class="btn primary" type="button" id="ccSave" ${lay.entries.length < 3 ? 'disabled' : ''}>💾 Saqlash va ulashish</button>
        </div>`;
      $('#ccAgain', el).onclick = () => $('#ccBuild', el).click();
      $('#ccSave', el).onclick = async (ev) => {
        const user = await requireUser('Krossvord muallifi sifatida ismingiz ko‘rsatiladi.');
        if (!user) return;
        ev.target.disabled = true;
        try {
          const saved = await api('/api/crosswords', {
            body: { title: $('#ccTitle', el).value, entries: lay.entries.map(({ answer, clue, row, col, dir }) => ({ answer, clue, row, col, dir })) },
          });
          saved = true;
          toast('Krossvord saqlandi!');
          onSaved && onSaved(saved.id);
        } catch (e) { toast(e.message, true); ev.target.disabled = false; }
      };
    };
    return { stop() {}, isActive };
  };

  // Krossvord bo'limi: ro'yxat ↔ yechish ↔ yaratish
  P.crossword = function (el, { openId } = {}) {
    let cur = null;
    const stopCur = () => { if (cur && cur.stop) cur.stop(); cur = null; };
    const shareLink = (id) => `${location.origin}/games?g=crossword&id=${encodeURIComponent(id)}`;

    async function share(id, title) {
      const url = shareLink(id);
      const text = `🧩 “${title}” krossvordini yechib ko‘ring!`;
      const tg = tgApp();
      if (tg && tg.openTelegramLink) { tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`); return; }
      if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (_) { return; } }
      try { await navigator.clipboard.writeText(url); toast('Havola nusxalandi'); } catch (_) { prompt('Havolani nusxalang:', url); }
    }

    async function showList() {
      stopCur();
      resetLeave();
      el.innerHTML = `<div class="row between" style="margin-bottom:12px">
          <div class="muted small">Tayyor krossvordlarni yeching yoki o‘zingiz yarating</div>
          <button class="btn primary sm" type="button" id="cwNew">➕ Yaratish</button>
        </div>
        <div class="game-section-title">EasyLearn krossvordlari</div>
        <div class="cw-list">${CW.PRESETS.map((p) => `<button type="button" class="cw-item" data-p="${p.id}">
          <span class="ci">🧩</span><span><b>${esc(p.title)}</b><small>${p.words.length} ta so‘z${localStorage.getItem('el_rw_cw_' + p.id) ? ' · ✅ yechilgan' : ''}</small></span></button>`).join('')}</div>
        <div class="game-section-title">Foydalanuvchilar krossvordlari</div>
        <div class="cw-list" id="cwUsers"><div class="muted small">Yuklanmoqda…</div></div>`;
      $('#cwNew', el).onclick = showCreate;
      $$('[data-p]', el).forEach((b) => b.onclick = () => openPreset(b.dataset.p));
      try {
        const list = await api('/api/crosswords');
        $('#cwUsers', el).innerHTML = list.map((x) => `<div class="cw-item" data-id="${x.id}">
          <span class="ci">${x.done ? '✅' : '📝'}</span>
          <span style="flex:1;min-width:0"><b>${esc(x.title)}</b><small>${esc(x.authorName)} · ${x.words} ta so‘z · ${x.solved} kishi yechgan</small></span>
          <span class="row" style="gap:4px">
            <button type="button" class="btn sm ghost" data-share="${x.id}" data-t="${esc(x.title)}" title="Ulashish">↗</button>
            ${x.mine ? `<button type="button" class="btn sm ghost" data-delcw="${x.id}" title="O‘chirish">🗑</button>` : ''}
          </span></div>`).join('') || '<div class="muted small">Hali hech kim krossvord yaratmagan. Birinchi bo‘ling!</div>';
        $$('#cwUsers [data-id]', el).forEach((d) => d.onclick = (ev) => { if (!ev.target.closest('button')) openUser(d.dataset.id); });
        $$('[data-share]', el).forEach((b) => b.onclick = () => share(b.dataset.share, b.dataset.t));
        $$('[data-delcw]', el).forEach((b) => b.onclick = async () => {
          if (!confirm('Krossvord o‘chirilsinmi?')) return;
          try { await api(`/api/crosswords/${b.dataset.delcw}/delete`, { body: {} }); showList(); } catch (e) { toast(e.message, true); }
        });
      } catch (e) { $('#cwUsers', el).innerHTML = `<div class="error">${esc(e.message)}</div>`; }
    }

    function openPreset(id) {
      stopCur();
      const p = CW.PRESETS.find((x) => x.id === id);
      const lay = CW.layout(p.words.map(([answer, clue]) => ({ answer, clue })));
      cur = CW.play(el, { title: p.title, ...lay }, {
        onBack: showList,
        onSolved: ({ hints }) => (hints ? 0 : reward('crossword', 'cw_' + p.id)),
      });
    }

    async function openUser(id) {
      stopCur();
      el.innerHTML = '<div class="muted">Yuklanmoqda…</div>';
      try {
        const x = await api('/api/crosswords/' + encodeURIComponent(id));
        cur = CW.play(el, x, {
          onBack: showList,
          onSolved: async ({ hints }) => {
            if (hints) return 0;
            const u = await loadUser();
            if (!u) return 0;
            try { const r = await api(`/api/crosswords/${id}/solved`, { body: {} }); setUser(r.user); return r.coins || 0; } catch (_) { return 0; }
          },
        });
      } catch (e) {
        el.innerHTML = `<div class="pz-card center"><div class="error">${esc(e.message)}</div><button class="btn" type="button" id="cwB2" style="margin-top:12px">← Krossvordlar</button></div>`;
        $('#cwB2', el).onclick = showList;
      }
    }

    function showCreate() {
      stopCur();
      cur = CW.create(el, { onBack: showList, onSaved: (id) => openUser(id) });
    }

    if (openId) openUser(openId); else showList();
    return { stop: stopCur, isActive: () => !!(cur && cur.isActive && cur.isActive()) };
  };

  // ====================================================================
  // 🔢 SUDOKU
  // ====================================================================
  P.sudoku = function (el) {
    let timer = null, active = false;
    const LEVELS = { easy: ['Oson', 36], medium: ['O‘rta', 45], hard: ['Qiyin', 52] };

    function solvedGrid() {
      const g = Array(81).fill(0);
      const ok = (i, v) => {
        const r = Math.floor(i / 9), c = i % 9;
        for (let k = 0; k < 9; k++) if (g[r * 9 + k] === v || g[k * 9 + c] === v) return false;
        const br = r - (r % 3), bc = c - (c % 3);
        for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (g[(br + y) * 9 + bc + x] === v) return false;
        return true;
      };
      const fill = (i) => {
        if (i === 81) return true;
        for (const v of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
          if (ok(i, v)) { g[i] = v; if (fill(i + 1)) return true; g[i] = 0; }
        }
        return false;
      };
      fill(0);
      return g;
    }

    function menu() {
      clearInterval(timer);
      active = false;
      el.innerHTML = `<div class="pz-card center">
        <div class="pz-big">🔢</div><h3>Sudoku</h3>
        <p class="muted">Har bir qator, ustun va 3×3 katakda 1 dan 9 gacha raqamlar bir martadan bo‘lsin.</p>
        <div class="seg" style="justify-content:center">${Object.entries(LEVELS).map(([k, [t]]) => `<button type="button" data-l="${k}">${t}</button>`).join('')}</div>
      </div>`;
      $$('[data-l]', el).forEach((b) => b.onclick = () => start(b.dataset.l));
    }

    function start(level) {
      const sol = solvedGrid();
      const given = sol.slice();
      shuffle([...Array(81).keys()]).slice(0, LEVELS[level][1]).forEach((i) => { given[i] = 0; });
      const cur = given.slice();
      let sel = given.findIndex((v) => !v);
      let mistakesShown = false, sec = 0, done = false;
      clearInterval(timer);
      timer = setInterval(() => { sec++; const t = $('#sdT', el); if (t) t.textContent = fmtDuration(sec * 1000); }, 1000);

      const conflicts = () => {
        const bad = new Set();
        for (let i = 0; i < 81; i++) {
          if (!cur[i]) continue;
          const r = Math.floor(i / 9), c = i % 9;
          for (let j = 0; j < 81; j++) {
            if (j === i || cur[j] !== cur[i]) continue;
            const r2 = Math.floor(j / 9), c2 = j % 9;
            if (r === r2 || c === c2 || (Math.floor(r / 3) === Math.floor(r2 / 3) && Math.floor(c / 3) === Math.floor(c2 / 3))) bad.add(i);
          }
        }
        return bad;
      };

      function render() {
        const bad = conflicts();
        const sr = Math.floor(sel / 9), sc = sel % 9;
        let html = '';
        for (let i = 0; i < 81; i++) {
          const r = Math.floor(i / 9), c = i % 9;
          const cls = ['sd-cell'];
          if (given[i]) cls.push('given');
          if (i === sel) cls.push('sel');
          else if (r === sr || c === sc || (Math.floor(r / 3) === Math.floor(sr / 3) && Math.floor(c / 3) === Math.floor(sc / 3))) cls.push('rel');
          if (cur[i] && cur[sel] === cur[i] && i !== sel) cls.push('same');
          if (bad.has(i) && !given[i]) cls.push('bad');
          if (mistakesShown && cur[i] && !given[i] && cur[i] !== sol[i]) cls.push('bad');
          if (c % 3 === 2 && c < 8) cls.push('br');
          if (r % 3 === 2 && r < 8) cls.push('bb');
          html += `<div class="${cls.join(' ')}" data-i="${i}">${cur[i] || ''}</div>`;
        }
        const counts = Array(10).fill(0); cur.forEach((v) => counts[v]++);
        el.innerHTML = `<div class="pz-card">
          <div class="pz-top"><span class="badge">${LEVELS[level][0]}</span><span class="badge gold tnum">⏱ <span id="sdT">${fmtDuration(sec * 1000)}</span></span></div>
          <div class="sd-grid">${html}</div>
          <div class="sd-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-n="${n}" ${counts[n] >= 9 ? 'class="full"' : ''}>${n}</button>`).join('')}<button type="button" data-n="0" class="er">⌫</button></div>
          <div class="row" style="justify-content:center;margin-top:12px">
            <button class="btn sm" type="button" id="sdCheck">${mistakesShown ? '🙈 Xatolarni yashirish' : '✓ Xatolarni ko‘rsatish'}</button>
            <button class="btn sm ghost" type="button" id="sdNew">Yangi o‘yin</button>
          </div>
        </div>`;
        $$('[data-i]', el).forEach((d) => d.onclick = () => { sel = Number(d.dataset.i); render(); });
        $$('[data-n]', el).forEach((b) => b.onclick = () => setVal(Number(b.dataset.n)));
        $('#sdCheck', el).onclick = () => { mistakesShown = !mistakesShown; render(); };
        $('#sdNew', el).onclick = () => confirmLeave(() => { resetLeave(); menu(); }, active ? 'Sudoku yechilmagan. Yangi o‘yin boshlasangiz, hozirgisi o‘chib ketadi.' : null);
      }
      async function setVal(v) {
        if (done || given[sel]) return;
        cur[sel] = v;
        active = true;
        haptic('light');
        render();
        if (cur.every((x) => x) && conflicts().size === 0) {
          done = true;
          active = false;
          clearInterval(timer);
          haptic('success');
          const coins = await reward('sudoku');
          resultCard(el, { icon: '🏆', title: 'Sudoku yechildi!', text: `${LEVELS[level][0]} daraja · ${fmtDuration(sec * 1000)}`, coins, againText: '🔄 Yana bitta', onAgain: menu });
        }
      }
      el.onkeydown = null;
      render();
    }
    menu();
    return { stop() { clearInterval(timer); }, isActive: () => active };
  };

  // ====================================================================
  // ❓ TOPISHMOQLAR
  // ====================================================================
  const RIDDLES = [
    ['Og‘zi yo‘q — gapiradi, qulog‘i yo‘q — eshitadi.', 'Telefon', ['Radio', 'Kitob', 'Oyna']],
    ['Qancha ko‘p olsang, shuncha kattalashadi.', 'Chuqur', ['Tog‘', 'Qarz', 'Daraxt']],
    ['Tishi bor, lekin tishlamaydi.', 'Taroq', ['Arra', 'Vilka', 'Kalit']],
    ['Suvda tug‘iladi, suvdan qo‘rqadi.', 'Tuz', ['Baliq', 'Muz', 'Qum']],
    ['Teshigi ko‘p, lekin suv tutmaydi.', 'Elak', ['Chelak', 'Shisha', 'Qozon']],
    ['Yozda kiyinadi, qishda yechinadi.', 'Daraxt', ['Odam', 'Tog‘', 'Ayiq']],
    ['Qanoti yo‘q — uchadi, ko‘zi yo‘q — yig‘laydi.', 'Bulut', ['Shamol', 'Qush', 'Tutun']],
    ['Hamma ko‘radi, hech kim ushlay olmaydi.', 'Soya', ['Shamol', 'Tosh', 'Suv']],
    ['Kitob emas, varaqlari ko‘p.', 'Karam', ['Daftar', 'Gazeta', 'Daraxt']],
    ['Qavat-qavat kiyim kiyadi, yechsang — yig‘latadi.', 'Piyoz', ['Sabzi', 'Olma', 'Kartoshka']],
    ['Bir otaning o‘n ikki o‘g‘li bor, har birining o‘ttiztadan bolasi.', 'Yil', ['Hafta', 'Soat', 'Oy']],
    ['Oyog‘i yo‘q, lekin yuradi; tili yo‘q, lekin vaqtni aytadi.', 'Soat', ['Kalendar', 'Kompas', 'Radio']],
    ['Kunduzi uxlaydi, kechasi ko‘zi ochiq.', 'Boyo‘g‘li', ['Mushuk', 'Oy', 'Chiroq']],
    ['O‘zi kichkina, uyni qo‘riqlaydi.', 'Qulf', ['Mushuk', 'Kalit', 'Eshik']],
    ['Tepasi qor, ichi olov.', 'Vulqon', ['Tog‘', 'Pech', 'Quyosh']],
    ['Har kuni ertalab keladi, kechqurun ketadi.', 'Quyosh', ['Oy', 'Pochtachi', 'Shamol']],
  ];
  P.riddles = function (el) {
    const ROUNDS = 8;
    let active = false;
    function start() {
      active = true;
      const qs = pick(RIDDLES, ROUNDS);
      let i = 0, score = 0;
      const show = () => {
        const [q, a, wrong] = qs[i];
        const opts = shuffle([a, ...wrong]);
        el.innerHTML = `<div class="pz-card center">
          <div class="pz-top"><span class="badge">${i + 1} / ${ROUNDS}</span><span class="badge gold">✅ ${score}</span></div>
          <div class="pz-big" style="font-size:40px">❓</div>
          <div class="riddle-q">${esc(q)}</div>
          <div class="options">${opts.map((o) => `<button class="opt" type="button" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div>
        </div>`;
        $$('[data-o]', el).forEach((b) => b.onclick = () => {
          const right = b.dataset.o === a;
          if (right) score++;
          haptic(right ? 'success' : 'error');
          $$('[data-o]', el).forEach((x) => { x.disabled = true; if (x.dataset.o === a) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
          setTimeout(async () => {
            i++;
            if (i < ROUNDS) return show();
            active = false;
            const won = score >= 6;
            const coins = won ? await reward('riddles') : 0;
            resultCard(el, { icon: won ? '🏆' : '🤔', title: `${score} / ${ROUNDS} topildi`, text: won ? 'Ajoyib zukkolik!' : 'Tanga uchun kamida 6 ta to‘g‘ri javob kerak.', coins, onAgain: start });
          }, 900);
        });
      };
      show();
    }
    start();
    return { stop() {}, isActive: () => active };
  };

  // ====================================================================
  // 🔤 SO'Z YASASH (anagramma)
  // ====================================================================
  const WORDS = [
    ['KITOB', 'O‘qish uchun'], ['MAKTAB', 'Bilim maskani'], ['DARAXT', 'Ildizi, tanasi va shoxlari bor'], ['QALAM', 'Yozish quroli'],
    ['OSMON', 'Bulutlar shu yerda'], ['BAHOR', 'Yil fasli'], ['DENGIZ', 'Katta sho‘r suv havzasi'], ['YULDUZ', 'Kechasi osmonda porlaydi'],
    ['BAYROQ', 'Davlat ramzi'], ['TARIX', 'O‘tmish haqidagi fan'], ['SHAXMAT', 'Shoh va farzin o‘yini'], ['KAPALAK', 'Rang-barang qanotli hasharot'],
    ['TOSHBAQA', 'Uyi o‘zi bilan yuradi'], ['KOMPYUTER', 'Elektron hisoblash mashinasi'], ['GEOGRAFIYA', 'Yer haqidagi fan'], ['MATEMATIKA', 'Sonlar fani'],
    ['DO‘STLIK', 'Yaqin munosabat'], ['VATAN', 'Tug‘ilib o‘sgan yurt'], ['QUYOSH', 'Bizga yorug‘lik beradi'], ['ANOR', 'Doni ko‘p qizil meva'],
  ];
  P.anagram = function (el) {
    const ROUNDS = 8;
    let active = false;
    function start() {
      active = true;
      const qs = pick(WORDS, ROUNDS);
      let i = 0, score = 0;
      const show = () => {
        const word = CW.norm(qs[i][0]);
        let letters = shuffle(word.split('').map((ch, k) => ({ ch, k })));
        if (letters.map((x) => x.ch).join('') === word) letters = letters.reverse();
        const used = [];
        const render = () => {
          el.innerHTML = `<div class="pz-card center">
            <div class="pz-top"><span class="badge">${i + 1} / ${ROUNDS}</span><span class="badge gold">✅ ${score}</span></div>
            <div class="muted" style="margin:8px 0 4px">Harflardan so‘z yasang</div>
            <div class="ana-hint">💡 ${esc(qs[i][1])}</div>
            <div class="ana-slots">${word.split('').map((_, k) => `<span class="ana-slot ${used[k] ? 'on' : ''}" data-s="${k}">${used[k] ? used[k].ch : ''}</span>`).join('')}</div>
            <div class="ana-tiles">${letters.map((l) => `<button type="button" class="ana-tile" data-k="${l.k}" ${used.includes(l) ? 'disabled' : ''}>${l.ch}</button>`).join('')}</div>
            <div class="row" style="justify-content:center;margin-top:14px"><button class="btn sm ghost" type="button" id="anSkip">O‘tkazib yuborish →</button></div>
          </div>`;
          $$('[data-k]', el).forEach((b) => b.onclick = () => {
            used.push(letters.find((l) => String(l.k) === b.dataset.k));
            haptic('light');
            if (used.length === word.length) return finish(used.map((x) => x.ch).join('') === word);
            render();
          });
          $$('[data-s]', el).forEach((s) => s.onclick = () => { const k = Number(s.dataset.s); if (used[k]) { used.splice(k); render(); } });
          $('#anSkip', el).onclick = () => finish(false, true);
        };
        const finish = (ok, skipped) => {
          if (ok) score++;
          haptic(ok ? 'success' : 'error');
          el.querySelector('.ana-slots').outerHTML = `<div class="ana-slots ${ok ? 'good' : 'badw'}">${word.split('').map((ch) => `<span class="ana-slot on">${ch}</span>`).join('')}</div>`;
          if (!ok && !skipped) toast('Noto‘g‘ri — to‘g‘ri javob ko‘rsatildi', true);
          setTimeout(async () => {
            i++;
            if (i < ROUNDS) return show();
            active = false;
            const won = score >= 6;
            const coins = won ? await reward('anagram') : 0;
            resultCard(el, { icon: won ? '🏆' : '🔤', title: `${score} / ${ROUNDS} so‘z`, text: won ? 'So‘z ustasi!' : 'Tanga uchun kamida 6 ta so‘z kerak.', coins, onAgain: start });
          }, 1100);
        };
        render();
      };
      show();
    }
    start();
    return { stop() {}, isActive: () => active };
  };

  // ====================================================================
  // 🃏 XOTIRA KARTALARI
  // ====================================================================
  P.memory = function (el) {
    let timer = null, state = () => false;
    const ICONS = ['🍎', '🚀', '🎈', '🐢', '⚽', '🌙', '🎸', '🦋', '🍉', '🌵', '🐙', '⭐'];
    function start() {
      const deck = shuffle(pick(ICONS, 8).flatMap((ic) => [ic, ic])).map((ic, i) => ({ ic, i, open: false, done: false }));
      let first = null, lock = false, moves = 0, sec = 0, pairs = 0;
      state = () => moves > 0 && pairs < 8;
      clearInterval(timer);
      timer = setInterval(() => { sec++; const t = $('#mmT', el); if (t) t.textContent = fmtDuration(sec * 1000); }, 1000);
      const render = () => {
        el.innerHTML = `<div class="pz-card center">
          <div class="pz-top"><span class="badge">🔁 ${moves} yurish</span><span class="badge gold tnum">⏱ <span id="mmT">${fmtDuration(sec * 1000)}</span></span></div>
          <div class="mem-grid">${deck.map((c) => `<button type="button" class="mem-card ${c.open || c.done ? 'open' : ''} ${c.done ? 'done' : ''}" data-i="${c.i}"><span class="f">?</span><span class="b">${c.ic}</span></button>`).join('')}</div>
          <p class="faint small" style="margin:12px 0 0">Juftlarni toping. 24 yurishdan kam bo‘lsa — tanga.</p>
        </div>`;
        $$('[data-i]', el).forEach((b) => b.onclick = () => flip(deck[Number(b.dataset.i)]));
      };
      const flip = (c) => {
        if (lock || c.open || c.done) return;
        c.open = true;
        haptic('light');
        if (!first) { first = c; render(); return; }
        moves++;
        if (first.ic === c.ic) {
          first.done = c.done = true; first = null; pairs++;
          render();
          if (pairs === 8) finish();
          return;
        }
        lock = true;
        render();
        const a = first; first = null;
        setTimeout(() => { a.open = c.open = false; lock = false; render(); }, 750);
      };
      const finish = async () => {
        clearInterval(timer);
        haptic('success');
        const won = moves <= 24;
        const coins = won ? await reward('memory') : 0;
        resultCard(el, { icon: '🃏', title: 'Barcha juftlar topildi!', text: `${moves} yurish · ${fmtDuration(sec * 1000)}${won ? '' : ' · tanga uchun 24 yurishdan kam kerak'}`, coins, onAgain: start });
      };
      render();
    }
    start();
    return { stop() { clearInterval(timer); }, isActive: () => state() };
  };

  // ====================================================================
  // 🔲 15 BOSHQOTIRMA
  // ====================================================================
  P.fifteen = function (el) {
    let timer = null, state = () => false;
    function start() {
      const t = [...Array(15).keys()].map((x) => x + 1).concat(0);
      let empty = 15;
      const nb = (i) => [i - 4, i + 4, i % 4 ? i - 1 : -1, i % 4 < 3 ? i + 1 : -1].filter((j) => j >= 0 && j < 16);
      let prev = -1;
      for (let k = 0; k < 220; k++) { // tasodifiy, lekin har doim yechiladigan aralashtirish
        const opts = nb(empty).filter((j) => j !== prev);
        const j = opts[rnd(opts.length)];
        [t[empty], t[j]] = [t[j], t[empty]]; prev = empty; empty = j;
      }
      let moves = 0, sec = 0, solved = false;
      state = () => moves > 0 && !solved;
      clearInterval(timer);
      timer = setInterval(() => { sec++; const e = $('#ftT', el); if (e) e.textContent = fmtDuration(sec * 1000); }, 1000);
      const render = () => {
        el.innerHTML = `<div class="pz-card center">
          <div class="pz-top"><span class="badge">🔁 ${moves}</span><span class="badge gold tnum">⏱ <span id="ftT">${fmtDuration(sec * 1000)}</span></span></div>
          <div class="ft-grid">${t.map((v, i) => (v ? `<button type="button" class="ft-tile ${v === i + 1 ? 'ok' : ''}" data-i="${i}">${v}</button>` : '<span class="ft-empty"></span>')).join('')}</div>
          <p class="faint small" style="margin:12px 0 0">Raqamlarni 1 dan 15 gacha tartibga keltiring. Bo‘sh joy yonidagi katakni bosing.</p>
          <button class="btn sm ghost" type="button" id="ftNew" style="margin-top:8px">🔀 Qayta aralashtirish</button>
        </div>`;
        $$('[data-i]', el).forEach((b) => b.onclick = () => move(Number(b.dataset.i)));
        $('#ftNew', el).onclick = start;
      };
      const move = async (i) => {
        if (!nb(i).includes(empty)) { haptic('error'); return; }
        [t[empty], t[i]] = [t[i], t[empty]]; empty = i; moves++;
        haptic('light');
        render();
        if (t.slice(0, 15).every((v, k) => v === k + 1)) {
          solved = true;
          clearInterval(timer);
          haptic('success');
          const coins = await reward('fifteen');
          resultCard(el, { icon: '🏆', title: 'Yechildi!', text: `${moves} yurish · ${fmtDuration(sec * 1000)}`, coins, onAgain: start });
        }
      };
      render();
    }
    start();
    return { stop() { clearInterval(timer); }, isActive: () => state() };
  };

  global.Puzzles = P;
  global.Crossword = CW;
})(window);
