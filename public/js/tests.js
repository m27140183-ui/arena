// Mustaqil test: fan va savollar soni tanlanadi, umumiy vaqt, oxirida tahlil
$('#top').innerHTML = topbar('tests');
$('#sub').innerHTML = sectionSwitch('tests');
const SUBJ_KEY = 'el_test_subject';
const COUNT_KEY = 'el_test_count';
let subjects = [];
let cfg = null;
let subjectId = localStorage.getItem(SUBJ_KEY) || '';
let count = Number(localStorage.getItem(COUNT_KEY)) || 10;
let test = null;     // joriy test (yechilayotgan)
let cur = 0;
let timer = null;
let filter = 'all';

const show = (id) => ['setupView', 'runView', 'doneView'].forEach((v) => $('#' + v).classList.toggle('hidden', v !== id));
// Test ishlanayotganda chiqishdan oldin so'raladi
guardLeave(() => (!$('#runView').classList.contains('hidden') ? 'Test hali topshirilmagan. Chiqsangiz, vaqt to‘xtamaydi va javobsiz savollar xato hisoblanadi.' : null));

(async function init() {
  [subjects, cfg] = await Promise.all([api('/api/subjects'), api('/api/config')]);
  subjects = subjects.filter((s) => s.questionCount > 0);
  if (!subjects.some((s) => s.id === subjectId)) subjectId = subjects[0] ? subjects[0].id : '';
  const tid = new URLSearchParams(location.search).get('t');
  if (tid) {
    const u = await requireUser();
    if (u) { try { return open(await api('/api/tests/' + tid)); } catch (e) { toast(e.message, true); } }
  }
  setup();
})();

// ---------- Sozlash ----------
async function setup() {
  clearInterval(timer);
  history.replaceState(null, '', '/tests');
  show('setupView');
  $('#subjSeg').innerHTML = subjects.map((s) => `<button data-s="${s.id}" class="${s.id === subjectId ? 'on' : ''}">${esc(s.name)}<span class="n">${s.questionCount}</span></button>`).join('')
    || '<div class="muted">Fanlar yo‘q</div>';
  renderCounts();
  $$('#subjSeg [data-s]').forEach((b) => b.onclick = () => {
    subjectId = b.dataset.s; localStorage.setItem(SUBJ_KEY, subjectId);
    $$('#subjSeg button').forEach((x) => x.classList.toggle('on', x === b));
    renderCounts();
  });
  $('#startBtn').onclick = start;
  const u = await loadUser();
  if (!u) { $('#history').innerHTML = '<div class="muted small">Test ishlaganingizdan keyin natijalar shu yerda ko‘rinadi.</div>'; return; }
  try {
    const p = await api('/api/profile');
    $('#history').innerHTML = p.tests.map((t) => `<div class="m">
        <span><b>${esc(t.subjectName)}</b> <span class="faint small">${fmtAgo(new Date(t.startedAt).toISOString())}</span></span>
        <span class="row">${t.submitted ? `<b class="${t.correct / t.total >= 0.7 ? 'w' : t.correct / t.total >= 0.4 ? '' : 'l'}">${t.correct}/${t.total}</b>` : '<span class="badge upcoming">Davom etmoqda</span>'}
          <a class="btn sm" href="/tests?t=${t.id}">${t.submitted ? 'Ko‘rish' : 'Davom'}</a></span></div>`).join('')
      || '<div class="muted small">Hali test ishlamagansiz.</div>';
  } catch (_) {}
}

function renderCounts() {
  const s = subjects.find((x) => x.id === subjectId);
  const max = s ? s.questionCount : 0;
  const counts = cfg.tests.counts.filter((n) => n <= max);
  if (!counts.length && max) counts.push(cfg.tests.counts[0]);
  if (!counts.includes(count)) count = counts.includes(10) ? 10 : counts[counts.length - 1] || 5;
  $('#countSeg').innerHTML = counts.map((n) => `<button data-c="${n}" class="${n === count ? 'on' : ''}">${n} ta</button>`).join('');
  $$('#countSeg [data-c]').forEach((b) => b.onclick = () => {
    count = Number(b.dataset.c); localStorage.setItem(COUNT_KEY, count);
    $$('#countSeg button').forEach((x) => x.classList.toggle('on', x === b));
    info();
  });
  info();
}
function info() {
  const mins = Math.round(count * cfg.tests.secondsPerQuestion / 60);
  $('#setupInfo').innerHTML = `⏱ Umumiy vaqt: <b>${mins} daqiqa</b> (har bir savolga ~${cfg.tests.secondsPerQuestion} soniya). Savollar orasida bemalol o‘tishingiz mumkin.`;
}

async function start() {
  if (!subjectId) return toast('Fanni tanlang', true);
  const u = await requireUser('Test natijalaringiz shu ism bilan saqlanadi.');
  if (!u) return;
  const btn = $('#startBtn');
  btn.disabled = true;
  try { open(await api('/api/tests/start', { body: { subjectId, count } })); }
  catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
}

function open(t) {
  syncClock(t.serverNow);
  history.replaceState(null, '', '/tests?t=' + t.id);
  if (t.submitted) return done(t);
  test = t;
  cur = Math.max(0, t.answers.findIndex((a) => a === null));
  show('runView');
  $('#runSubject').textContent = '📘 ' + t.subjectName;
  renderQ();
  clearInterval(timer);
  timer = setInterval(tickTimer, 500);
  tickTimer();
}

// ---------- Test ishlash ----------
function renderQ() {
  const q = test.questions[cur];
  $('#runTitle').textContent = `Savol ${cur + 1} / ${test.total}`;
  $('#qText').textContent = q.text;
  $('#qOpts').innerHTML = q.options.map((o, i) =>
    `<button class="opt ${test.answers[cur] === i ? 'picked' : ''}" data-i="${i}"><span class="letter">${LETTERS[i]}</span><span>${esc(o)}</span></button>`).join('');
  $$('#qOpts .opt').forEach((b) => b.onclick = () => pick(Number(b.dataset.i)));
  $('#prevBtn').disabled = cur === 0;
  $('#nextBtn').textContent = cur === test.total - 1 ? 'Oxirgi savol' : 'Keyingi →';
  $('#nextBtn').disabled = cur === test.total - 1;
  renderNav();
}
function renderNav() {
  const n = test.answers.filter((a) => a !== null).length;
  $('#answeredCount').textContent = `${n} / ${test.total} javob`;
  $('#qNav').innerHTML = test.questions.map((_, i) =>
    `<button class="${test.answers[i] !== null ? 'ans' : ''} ${i === cur ? 'cur' : ''}" data-q="${i}">${i + 1}</button>`).join('');
  $$('#qNav [data-q]').forEach((b) => b.onclick = () => { cur = Number(b.dataset.q); renderQ(); });
}
function pick(i) {
  test.answers[cur] = test.answers[cur] === i ? null : i;
  haptic('light');
  api(`/api/tests/${test.id}/answer`, { body: { index: cur, choice: test.answers[cur] } }).catch((e) => toast(e.message, true));
  // javob berilgach keyingi javobsiz savolga o'tamiz
  if (test.answers[cur] !== null && cur < test.total - 1) setTimeout(() => { cur++; renderQ(); }, 220);
  else renderQ();
}
$('#prevBtn').onclick = () => { if (cur > 0) { cur--; renderQ(); } };
$('#nextBtn').onclick = () => { if (cur < test.total - 1) { cur++; renderQ(); } };
document.addEventListener('keydown', (e) => {
  if ($('#runView').classList.contains('hidden') || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key.toUpperCase();
  const i = '1234'.indexOf(k) >= 0 ? '1234'.indexOf(k) : 'ABCD'.indexOf(k);
  if (i >= 0) pick(i);
  else if (e.key === 'ArrowRight') $('#nextBtn').click();
  else if (e.key === 'ArrowLeft') $('#prevBtn').click();
});

function tickTimer() {
  if (!test) return;
  const left = test.deadline - serverTime();
  const totalMs = test.deadline - test.startedAt;
  $('#runTimer').textContent = '⏱ ' + fmtDuration(left);
  $('#runTimer').className = 'badge tnum ' + (left < 60000 ? 'red' : 'gold');
  $('#runBar').style.width = Math.max(0, Math.min(100, (left / totalMs) * 100)) + '%';
  if (left <= 0) { clearInterval(timer); submit(true); }
}

$('#submitBtn').onclick = () => {
  const empty = test.answers.filter((a) => a === null).length;
  if (empty && !confirm(`${empty} ta savolga javob berilmagan. Baribir topshirasizmi?`)) return;
  submit(false);
};
async function submit(auto) {
  clearInterval(timer);
  $('#submitBtn').disabled = true;
  try {
    const r = await api(`/api/tests/${test.id}/submit`, { body: { answers: test.answers } });
    if (auto) toast('Vaqt tugadi — test avtomatik topshirildi');
    test = null;
    done(r);
    userPromise = null; renderUserChip(); // tangalar yangilansin
  } catch (e) { toast(e.message, true); }
  finally { $('#submitBtn').disabled = false; }
}

// ---------- Natija ----------
function done(r) {
  show('doneView');
  const pct = Math.round((r.correct / r.total) * 100);
  $('#doneSubject').textContent = '📘 ' + r.subjectName;
  $('#doneRing').style.setProperty('--p', pct);
  $('#doneRing').style.background = `conic-gradient(${pct >= 70 ? 'var(--green)' : pct >= 40 ? 'var(--gold)' : 'var(--red)'} ${pct}%, #222a3d 0)`;
  $('#donePct').textContent = pct + '%';
  $('#doneScore').textContent = `${r.correct} / ${r.total}`;
  $('#doneMeta').innerHTML = `${pct >= 85 ? 'Ajoyib natija! 🔥' : pct >= 60 ? 'Yaxshi! Yana biroz mashq 💪' : 'Xatolaringizni ko‘rib chiqing va qayta urinib ko‘ring 📚'}<br>
    <span class="small">⏱ ${fmtDuration(r.timeMs)} · +${r.coins} <i class="coin"></i></span>`;
  haptic(pct >= 60 ? 'success' : 'warning');
  $('#retryBtn').onclick = setup;
  $$('#reviewFilter button').forEach((b) => b.onclick = () => {
    filter = b.dataset.f;
    $$('#reviewFilter button').forEach((x) => x.classList.toggle('on', x === b));
    renderReview(r);
  });
  renderReview(r);
}
function renderReview(r) {
  $('#review').innerHTML = r.review.map((q, i) => (filter === 'bad' && q.correct ? '' : `
    <div class="review-item">
      <div class="row between" style="align-items:flex-start"><b style="flex:1">${i + 1}. ${esc(q.text)}</b>
        ${q.correct ? '<span class="badge active">To‘g‘ri</span>' : q.choice === null ? '<span class="badge">Javobsiz</span>' : '<span class="badge red">Xato</span>'}</div>
      <div class="opts2">${q.options.map((o, k) => `<div class="o ${k === q.correctIndex ? 'c' : k === q.choice ? 'x' : ''}">${LETTERS[k]}) ${esc(o)}${k === q.correctIndex ? ' ✓' : k === q.choice ? ' ✗' : ''}</div>`).join('')}</div>
    </div>`)).join('') || '<div class="card muted center">Xato yo‘q — barchasi to‘g‘ri! 🎉</div>';
}
