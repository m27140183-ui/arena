// Bellashuv oynasi (Arena va Duel sahifalari uchun umumiy)
class MatchUI {
  constructor(el, answerFn) {
    this.el = el;
    this.answerFn = answerFn;
    this.qKey = null;
    this.holdUntil = 0;
    this.pending = null;
    this.view = null;
    this.deadline = 0;
    this.limit = 0;
    this.answering = false;
    this.timer = setInterval(() => this.tick(), 200);
    // Klaviatura: 1–4 yoki A–D
    this.onKey = (e) => {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const k = e.key.toUpperCase();
      const i = '1234'.indexOf(k) >= 0 ? '1234'.indexOf(k) : 'ABCD'.indexOf(k);
      if (i >= 0 && this.el.querySelector('.opt:not(:disabled)')) this.choose(i);
    };
    document.addEventListener('keydown', this.onKey);
    // Bellashuv davomida sahifadan chiqishdan oldin so'raladi
    this.unguard = guardLeave(() => 'Bellashuv davom etmoqda. Hozir chiqsangiz, bu mag‘lubiyat hisoblanadi.');
  }

  destroy() { clearInterval(this.timer); document.removeEventListener('keydown', this.onKey); this.unguard(); this.el.innerHTML = ''; }

  update(view, meName) {
    this.meName = meName;
    view._recv = Date.now();
    if (Date.now() < this.holdUntil) { this.pending = view; return; }
    this.view = view;
    this.render();
  }

  pips(answers, total, answeredOnly) {
    let h = '';
    for (let i = 0; i < total; i++) {
      let cls = '';
      if (answeredOnly) cls = i < answers ? 'p-done' : '';
      else if (i < answers.length) cls = answers[i] ? 'p-ok' : 'p-bad';
      h += `<span class="pip ${cls}"></span>`;
    }
    return `<div class="pips">${h}</div>`;
  }

  versusHtml(v) {
    return `<div class="versus">
      <div class="fighter">
        <div class="sub">Siz${v.myRating ? ` · <span class="rt">${v.myRating}</span>` : ''}</div>
        <div class="name">${esc(this.meName || '')}</div>
        <div class="score">${v.myCorrect}</div>
        ${this.pips(v.myAnswers || [], v.total)}
      </div>
      <div class="vs">VS</div>
      <div class="fighter right">
        <div class="sub"><span class="dot ${v.opponent.online ? 'on' : ''}"></span>${v.opponent.isBot ? '🤖 Bot' : 'Raqib'}${v.opponent.rating ? ` · <span class="rt">${v.opponent.rating}</span>` : ''}${v.opponent.school ? ' · ' + esc(v.opponent.school) : ''}</div>
        <div class="name">${esc(v.opponent.name)}</div>
        <div class="score">${v.oppCorrect}</div>
        ${this.pips(v.oppAnswered, v.total, true)}
      </div>
    </div>`;
  }

  render() {
    const v = this.view;
    if (!v) return;
    // Boshlanishdan oldingi oyna
    const elapsed = Date.now() - (v._recv || Date.now());
    const startsIn = v.startsInMs - elapsed;
    if (startsIn > 0 && v.myIndex === 0) {
      if (this.qKey === 'intro-' + v.id) { const vs = this.el.querySelector('.versus'); if (vs) vs.outerHTML = this.versusHtml(v); return; }
      this.qKey = 'intro-' + v.id;
      this.introEnd = Date.now() + startsIn;
      this.el.innerHTML = `<div class="big-center">
          <div class="icon">⚔</div>
          <h2>Raqib topildi!</h2>
          ${this.versusHtml(v)}
          <div class="muted">${v.subjectName ? esc(v.subjectName) + ' · ' : ''}${v.total} ta savol · har biriga ${v.secondsPerQuestion} soniya</div>
          <div class="countdown" id="introCd">${Math.ceil(startsIn / 1000)}</div>
        </div>`;
      return;
    }
    if (v.done) {
      this.qKey = 'done-' + v.id;
      this.el.innerHTML = `${this.versusHtml(v)}
        <div class="big-center"><div class="spinner"></div>
          <h2>Javoblaringiz qabul qilindi</h2>
          <div class="muted">Raqib javob berishini kutyapmiz… (${v.oppAnswered}/${v.total})</div>
        </div>`;
      return;
    }
    const q = v.question;
    if (!q) return;
    const key = v.id + ':' + q.index;
    if (key === this.qKey) {
      // faqat raqib holatini yangilaymiz
      const vs = this.el.querySelector('.versus');
      if (vs) vs.outerHTML = this.versusHtml(v);
      return;
    }
    this.qKey = key;
    this.answering = false;
    this.limit = v.secondsPerQuestion * 1000;
    this.deadline = Date.now() + q.remainingMs - elapsed;
    this.el.innerHTML = `${this.versusHtml(v)}
      <div class="qbox">
        <div class="qhead"><span>Savol ${q.index + 1} / ${v.total}</span><span id="qsec">${Math.ceil(Math.min(q.remainingMs, this.limit) / 1000)} s</span></div>
        <div class="timebar"><i id="qbar"></i></div>
        <div class="qtext">${esc(q.text)}</div>
        <div class="options">${q.options.map((o, i) =>
          `<button class="opt" data-i="${i}"><span class="letter">${LETTERS[i]}</span><span>${esc(o)}</span></button>`).join('')}
        </div>
        <div class="kbd-hint">Klaviatura: 1–4 yoki A–D</div>
      </div>`;
    haptic('light');
    this.el.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => this.choose(Number(b.dataset.i))));
    this.tick();
  }

  async choose(i) {
    const v = this.view;
    if (this.answering || !v || !v.question) return;
    this.answering = true;
    const btns = this.el.querySelectorAll('.opt');
    btns.forEach((b) => { b.disabled = true; });
    if (i !== null && btns[i]) btns[i].classList.add('picked');
    this.holdUntil = Date.now() + 5000; // javob kelguncha yangilanishni ushlab turamiz
    try {
      const r = await this.answerFn(v.id, v.question.index, i);
      if (i !== null && btns[i]) btns[i].classList.remove('picked');
      if (btns[r.correctIndex]) btns[r.correctIndex].classList.add('right');
      haptic(r.correct ? 'success' : 'error');
      if (i !== null && i !== r.correctIndex && btns[i]) btns[i].classList.add('wrong');
      const sec = this.el.querySelector('#qsec');
      if (sec) sec.textContent = r.correct ? '✓ To‘g‘ri' : (i === null ? '⏱ Vaqt tugadi' : '✗ Noto‘g‘ri');
    } catch (e) {
      if (e.status !== 409) toast(e.message, true);
    }
    this.holdUntil = Date.now() + 900;
    setTimeout(() => {
      this.holdUntil = 0;
      if (this.pending) { this.view = this.pending; this.pending = null; }
      this.render();
    }, 900);
  }

  tick() {
    const cd = this.el.querySelector('#introCd');
    if (cd) {
      if (Date.now() >= this.introEnd) { this.render(); return; }
      cd.textContent = Math.max(1, Math.ceil((this.introEnd - Date.now()) / 1000));
    }
    if (!this.qKey || this.qKey.startsWith('intro') || this.qKey.startsWith('done') || this.answering) return;
    const left = this.deadline - Date.now();
    const bar = this.el.querySelector('#qbar');
    const sec = this.el.querySelector('#qsec');
    if (bar) {
      const frac = Math.max(0, Math.min(1, left / this.limit));
      bar.style.width = (frac * 100) + '%';
      bar.style.backgroundPosition = ((1 - frac) * 100) + '% 0';
    }
    if (sec) sec.textContent = Math.max(0, Math.ceil(Math.min(left, this.limit) / 1000)) + ' s';
    if (left <= 0) this.choose(null);
  }
}

function outcomeHtml(r, extra = '') {
  if (r.cancelled) {
    return `<div class="result-hero"><div class="icon" style="font-size:48px">⚠</div>
      <div class="outcome" style="font-size:28px;color:var(--muted)">Bellashuv hisobga olinmadi</div>
      <p class="muted">${esc(r.reason || '')}</p>${extra}</div>`;
  }
  const label = { win: 'G‘ALABA!', draw: 'DURANG', loss: 'MAG‘LUBIYAT' }[r.outcome];
  const icon = { win: '🏆', draw: '🤝', loss: '💪' }[r.outcome];
  return `<div class="result-hero">
    <div style="font-size:52px">${icon}</div>
    <div class="outcome ${r.outcome}">${label}</div>
    <div class="score-line">${r.myCorrect} : ${r.oppCorrect}</div>
    ${r.decidedByTime ? `<div class="muted">To‘g‘ri javoblar teng — tezlik hal qildi: ${fmtSec(r.myTimeMs)} va ${fmtSec(r.oppTimeMs)}</div>` : ''}
    ${extra}
  </div>`;
}
