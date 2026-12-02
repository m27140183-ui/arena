// Mini o'yinlar: 2048, Tetris, Flappy Bird
(function (global) {
  function rewardOnce(game, ok) {
    if (!ok || !global.currentUser) return;
    global.api('/api/games/result', { body: { game, outcome: 'win' } })
      .then((r) => {
        global.setUser(r.user);
        if (r.coins) global.toast(`🏆 +${r.coins} tanga qo‘shildi!`);
      })
      .catch(() => {});
  }

  // ==================== 2048 ====================
  function init2048(root) {
    let grid = [];
    let score = 0;
    let best = Number(localStorage.getItem('el_best_2048') || 0);
    let rewarded = false;
    let over = false;

    const emptyCells = () => {
      const out = [];
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (!grid[r][c]) out.push([r, c]);
      return out;
    };
    const spawn = () => {
      const cells = emptyCells();
      if (!cells.length) return;
      const [r, c] = cells[Math.floor(Math.random() * cells.length)];
      grid[r][c] = Math.random() < 0.9 ? 2 : 4;
    };
    const canMove = () => {
      if (emptyCells().length) return true;
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        if (r < 3 && grid[r][c] === grid[r + 1][c]) return true;
        if (c < 3 && grid[r][c] === grid[r][c + 1]) return true;
      }
      return false;
    };

    function slideLine(line) {
      const arr = line.filter(Boolean);
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        if (i + 1 < arr.length && arr[i] === arr[i + 1]) {
          const val = arr[i] * 2;
          out.push(val);
          score += val;
          i++;
        } else out.push(arr[i]);
      }
      while (out.length < 4) out.push(0);
      return out;
    }

    function move(dir) {
      if (over) return;
      const before = JSON.stringify(grid);
      if (dir === 'left') {
        for (let r = 0; r < 4; r++) grid[r] = slideLine(grid[r]);
      } else if (dir === 'right') {
        for (let r = 0; r < 4; r++) grid[r] = slideLine(grid[r].slice().reverse()).reverse();
      } else if (dir === 'up') {
        for (let c = 0; c < 4; c++) {
          const col = slideLine([grid[0][c], grid[1][c], grid[2][c], grid[3][c]]);
          for (let r = 0; r < 4; r++) grid[r][c] = col[r];
        }
      } else if (dir === 'down') {
        for (let c = 0; c < 4; c++) {
          const col = slideLine([grid[3][c], grid[2][c], grid[1][c], grid[0][c]]).reverse();
          for (let r = 0; r < 4; r++) grid[r][c] = col[r];
        }
      }
      if (JSON.stringify(grid) === before) return;
      if (score > best) { best = score; localStorage.setItem('el_best_2048', best); }
      if (!rewarded && score >= 1000) { rewarded = true; rewardOnce('2048', true); }
      spawn();
      if (!canMove()) over = true;
      render();
    }

    function reset() {
      grid = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
      score = 0;
      rewarded = false;
      over = false;
      spawn(); spawn();
      render();
    }

    function render() {
      root.innerHTML = `
        <div class="row between" style="max-width:340px;margin:0 auto 12px">
          <div class="row" style="gap:8px">
            <span class="badge gold">Ball: <b>${score}</b></span>
            <span class="badge">Rekord: <b>${best}</b></span>
          </div>
          <button class="btn sm primary" id="g2048New" type="button">🔄 Yangi</button>
        </div>
        <div class="g2048-board" id="g2048Board">
          ${grid.flat().map((v) => `<div class="g2048-cell" data-v="${v}">${v || ''}</div>`).join('')}
        </div>
        ${over ? '<div class="center" style="margin-top:10px;color:var(--red);font-weight:800">O‘yin tugadi!</div>' : ''}
        <div class="dpad" style="margin-top:12px">
          <span></span><button type="button" data-d="up">▲</button><span></span>
          <button type="button" data-d="left">◀</button><button type="button" data-d="down">▼</button><button type="button" data-d="right">▶</button>
        </div>
        <p class="faint small center" style="margin:8px 0 0">1000+ ball to‘plang — +3 <i class="coin"></i> tanga!</p>`;
      root.querySelector('#g2048New').onclick = reset;
      root.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => move(b.dataset.d); });

      const board = root.querySelector('#g2048Board');
      let sx = 0, sy = 0;
      board.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      board.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
        if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 'right' : 'left');
        else move(dy > 0 ? 'down' : 'up');
      }, { passive: true });
    }

    global.addEventListener('keydown', (e) => {
      if (root.closest('.hidden')) return;
      const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      if (map[e.key]) { e.preventDefault(); move(map[e.key]); }
    });
    reset();
  }

  // ==================== TETRIS ====================
  function initTetris(root) {
    const COLS = 10, ROWS = 20, SZ = 22;
    const COLORS = [null, '#2fe0d2', '#f5b83d', '#a855f7', '#34d399', '#f0625d', '#6b8cff', '#ff9f43'];
    const SHAPES = [
      null,
      [[1, 1, 1, 1]],
      [[2, 2], [2, 2]],
      [[0, 3, 0], [3, 3, 3]],
      [[0, 4, 4], [4, 4, 0]],
      [[5, 5, 0], [0, 5, 5]],
      [[6, 0, 0], [6, 6, 6]],
      [[0, 0, 7], [7, 7, 7]],
    ];

    root.innerHTML = `
      <div class="game-canvas-wrap">
        <div class="row between" style="width:100%;max-width:300px">
          <span class="badge gold">Ball: <b id="tetScore">0</b></span>
          <span class="badge">Rekord: <b id="tetBest">${Number(localStorage.getItem('el_best_tet') || 0)}</b></span>
          <button class="btn sm primary" id="tetNew" type="button">🔄</button>
        </div>
        <canvas class="game-canvas" id="tetCanvas" width="${COLS * SZ}" height="${ROWS * SZ}"></canvas>
        <div class="row" style="gap:8px">
          <button class="btn sm" id="tLeft" type="button">◀</button>
          <button class="btn sm" id="tRot" type="button">⟳</button>
          <button class="btn sm" id="tDown" type="button">▼</button>
          <button class="btn sm" id="tDrop" type="button">⤓</button>
          <button class="btn sm" id="tRight" type="button">▶</button>
        </div>
        <p class="faint small center" style="margin:0">500+ ball to‘plang — +3 <i class="coin"></i> tanga!</p>
      </div>`;

    const canvas = root.querySelector('#tetCanvas');
    const ctx = canvas.getContext('2d');
    let board, piece, px, py, score, over, rewarded, timer = null;
    let best = Number(localStorage.getItem('el_best_tet') || 0);

    const collide = (b, p, ox, oy) => {
      for (let r = 0; r < p.length; r++) for (let c = 0; c < p[r].length; c++) {
        if (!p[r][c]) continue;
        const nr = oy + r, nc = ox + c;
        if (nc < 0 || nc >= COLS || nr >= ROWS) return true;
        if (nr >= 0 && b[nr][nc]) return true;
      }
      return false;
    };

    function spawn() {
      const id = Math.floor(Math.random() * 7) + 1;
      piece = SHAPES[id].map((r) => r.slice());
      px = Math.floor((COLS - piece[0].length) / 2);
      py = 0;
      if (collide(board, piece, px, py)) over = true;
    }

    function merge() {
      for (let r = 0; r < piece.length; r++) for (let c = 0; c < piece[r].length; c++) {
        if (piece[r][c] && py + r >= 0) board[py + r][px + c] = piece[r][c];
      }
      let lines = 0;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (board[r].every((v) => v > 0)) {
          board.splice(r, 1);
          board.unshift(Array(COLS).fill(0));
          lines++;
          r++;
        }
      }
      if (lines) {
        score += [0, 100, 300, 500, 800][lines] || lines * 200;
        root.querySelector('#tetScore').textContent = score;
        if (score > best) { best = score; localStorage.setItem('el_best_tet', best); root.querySelector('#tetBest').textContent = best; }
        if (!rewarded && score >= 500) { rewarded = true; rewardOnce('tetris', true); }
      }
    }

    function rotate() {
      if (over) return;
      const rot = piece[0].map((_, i) => piece.map((row) => row[i]).reverse());
      for (const kick of [0, -1, 1, -2, 2]) {
        if (!collide(board, rot, px + kick, py)) { piece = rot; px += kick; draw(); return; }
      }
    }

    function stepDown() {
      if (over) return;
      if (!collide(board, piece, px, py + 1)) py++;
      else { merge(); spawn(); }
      draw();
    }

    function hardDrop() {
      if (over) return;
      while (!collide(board, piece, px, py + 1)) py++;
      merge(); spawn(); draw();
    }

    function draw() {
      ctx.fillStyle = '#0b101b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        if (board[r][c]) {
          ctx.fillStyle = COLORS[board[r][c]];
          ctx.fillRect(c * SZ + 1, r * SZ + 1, SZ - 2, SZ - 2);
        }
      }
      if (!over && piece) {
        for (let r = 0; r < piece.length; r++) for (let c = 0; c < piece[r].length; c++) {
          if (piece[r][c]) {
            ctx.fillStyle = COLORS[piece[r][c]];
            ctx.fillRect((px + c) * SZ + 1, (py + r) * SZ + 1, SZ - 2, SZ - 2);
          }
        }
      }
      if (over) {
        ctx.fillStyle = 'rgba(10,13,20,.75)';
        ctx.fillRect(0, canvas.height / 2 - 30, canvas.width, 60);
        ctx.fillStyle = '#f0625d';
        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('O‘YIN TUGADI', canvas.width / 2, canvas.height / 2 + 7);
      }
    }

    function reset() {
      board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
      score = 0; over = false; rewarded = false;
      root.querySelector('#tetScore').textContent = '0';
      spawn(); draw();
      clearInterval(timer);
      timer = setInterval(() => { if (!root.closest('.hidden') && !over) stepDown(); }, 480);
    }

    root.querySelector('#tetNew').onclick = reset;
    root.querySelector('#tLeft').onclick = () => { if (!over && !collide(board, piece, px - 1, py)) { px--; draw(); } };
    root.querySelector('#tRight').onclick = () => { if (!over && !collide(board, piece, px + 1, py)) { px++; draw(); } };
    root.querySelector('#tRot').onclick = rotate;
    root.querySelector('#tDown').onclick = stepDown;
    root.querySelector('#tDrop').onclick = hardDrop;

    global.addEventListener('keydown', (e) => {
      if (root.closest('.hidden') || over) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); if (!collide(board, piece, px - 1, py)) { px--; draw(); } }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (!collide(board, piece, px + 1, py)) { px++; draw(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); rotate(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); stepDown(); }
      else if (e.key === ' ') { e.preventDefault(); hardDrop(); }
    });
    reset();
  }

  // ==================== FLAPPY BIRD ====================
  function initFlappy(root) {
    const W = 320, H = 420;
    root.innerHTML = `
      <div class="game-canvas-wrap">
        <div class="row between" style="width:100%;max-width:320px">
          <span class="badge gold">Ball: <b id="flScore">0</b></span>
          <span class="badge">Rekord: <b id="flBest">${Number(localStorage.getItem('el_best_fl') || 0)}</b></span>
          <button class="btn sm primary" id="flNew" type="button">🔄 Yangi</button>
        </div>
        <canvas class="game-canvas" id="flCanvas" width="${W}" height="${H}"></canvas>
        <p class="faint small center" style="margin:0">Bosing yoki Bo‘shliq (Space) tugmasini bosing. 10+ ball — +3 <i class="coin"></i> tanga!</p>
      </div>`;

    const canvas = root.querySelector('#flCanvas');
    const ctx = canvas.getContext('2d');
    let by, bv, pipes, score, state, frame = 0, rewarded = false;
    let best = Number(localStorage.getItem('el_best_fl') || 0);

    function reset() {
      by = H / 2; bv = 0; pipes = []; score = 0; state = 'ready'; rewarded = false; frame = 0;
      root.querySelector('#flScore').textContent = '0';
    }

    function flap() {
      if (state === 'over') { reset(); return; }
      if (state === 'ready') state = 'play';
      bv = -6.4;
    }

    function loop() {
      if (!root.closest('.hidden')) {
        if (state === 'play') {
          frame++;
          bv += 0.34;
          by += bv;
          if (frame % 95 === 0) {
            const gap = 118;
            const top = Math.floor(Math.random() * (H - gap - 100)) + 45;
            pipes.push({ x: W, top, gap, passed: false });
          }
          for (const p of pipes) {
            p.x -= 2.4;
            if (!p.passed && p.x + 48 < 76) {
              p.passed = true;
              score++;
              root.querySelector('#flScore').textContent = score;
              if (score > best) { best = score; localStorage.setItem('el_best_fl', best); root.querySelector('#flBest').textContent = best; }
              if (!rewarded && score >= 10) { rewarded = true; rewardOnce('flappy', true); }
            }
            if (76 + 12 > p.x && 76 - 12 < p.x + 48 && (by - 12 < p.top || by + 12 > p.top + p.gap)) state = 'over';
          }
          pipes = pipes.filter((p) => p.x + 48 > -10);
          if (by + 12 > H || by - 12 < 0) state = 'over';
        }

        // Draw
        ctx.fillStyle = '#0c1322';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#26a678';
        for (const p of pipes) {
          ctx.fillRect(p.x, 0, 48, p.top);
          ctx.fillRect(p.x, p.top + p.gap, 48, H - (p.top + p.gap));
        }
        // Bird
        ctx.fillStyle = '#ffd47a';
        ctx.beginPath();
        ctx.arc(76, by, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#241703';
        ctx.beginPath();
        ctx.arc(81, by - 3, 2.5, 0, Math.PI * 2);
        ctx.fill();

        if (state !== 'play') {
          ctx.fillStyle = 'rgba(10,13,20,.6)';
          ctx.fillRect(0, H / 2 - 34, W, 68);
          ctx.fillStyle = state === 'over' ? '#f0625d' : '#ffd47a';
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(state === 'over' ? 'Yiqildingiz! Qayta bosing' : 'Boshlash uchun bosing', W / 2, H / 2 + 6);
        }
      }
      requestAnimationFrame(loop);
    }

    canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); flap(); });
    root.querySelector('#flNew').onclick = reset;
    global.addEventListener('keydown', (e) => {
      if (root.closest('.hidden')) return;
      if (e.key === ' ' || e.key === 'ArrowUp') { e.preventDefault(); flap(); }
    });
    reset();
    requestAnimationFrame(loop);
  }

  // ==================== GEOMETRY DASH ====================
  function initGeoDash(root) {
    const W = 520, H = 260, GROUND = 210, SZ = 26;
    root.innerHTML = `
      <div class="game-canvas-wrap">
        <div class="row between" style="width:100%;max-width:520px">
          <span class="badge gold">Masofa: <b id="gdScore">0 m</b></span>
          <span class="badge">Rekord: <b id="gdBest">${Number(localStorage.getItem('el_best_gd') || 0)} m</b></span>
          <button class="btn sm primary" id="gdNew" type="button">🔄 Yangi</button>
        </div>
        <canvas class="game-canvas" id="gdCanvas" width="${W}" height="${H}" style="width:100%;max-width:520px"></canvas>
        <p class="faint small center" style="margin:0">Sakrash uchun bosing yoki Space / ▲ tugmasini bosing. 250 m+ — +3 <i class="coin"></i> tanga!</p>
      </div>`;

    const canvas = root.querySelector('#gdCanvas');
    const ctx = canvas.getContext('2d');
    let py, pvy, rot, onGround, speed, dist, obs, parts, state, holding = false, rewarded = false, nextSpawn = 0;
    let best = Number(localStorage.getItem('el_best_gd') || 0);

    function reset() {
      py = GROUND - SZ; pvy = 0; rot = 0; onGround = true;
      speed = 4.6; dist = 0; obs = []; parts = []; state = 'ready'; rewarded = false; nextSpawn = 260;
      root.querySelector('#gdScore').textContent = '0 m';
    }

    function jump() {
      if (state === 'over') { reset(); state = 'play'; return; }
      if (state === 'ready') state = 'play';
      if (onGround) {
        pvy = -10.4;
        onGround = false;
      }
    }

    function spawnObstacle() {
      const r = Math.random();
      if (r < 0.45) {
        obs.push({ kind: 'spike', x: W + 20, w: 24, h: 28, y: GROUND - 28 });
      } else if (r < 0.72) {
        obs.push({ kind: 'spike', x: W + 20, w: 22, h: 26, y: GROUND - 26 });
        obs.push({ kind: 'spike', x: W + 42, w: 22, h: 26, y: GROUND - 26 });
      } else if (r < 0.9) {
        const bw = 48, bh = 30;
        obs.push({ kind: 'block', x: W + 20, w: bw, h: bh, y: GROUND - bh });
        if (Math.random() < 0.5) obs.push({ kind: 'spike', x: W + 20 + bw + 34, w: 22, h: 26, y: GROUND - 26 });
      } else {
        obs.push({ kind: 'block', x: W + 20, w: 54, h: 36, y: GROUND - 36 });
        obs.push({ kind: 'block', x: W + 115, w: 54, h: 64, y: GROUND - 64 });
      }
      nextSpawn = 165 + Math.random() * 130;
    }

    function loop() {
      if (!root.closest('.hidden')) {
        if (state === 'play') {
          if (holding && onGround) jump();
          speed = Math.min(7.4, 4.6 + dist / 450);
          dist += speed * 0.12;
          const mDist = Math.floor(dist);
          root.querySelector('#gdScore').textContent = mDist + ' m';
          if (mDist > best) { best = mDist; localStorage.setItem('el_best_gd', best); root.querySelector('#gdBest').textContent = best + ' m'; }
          if (!rewarded && mDist >= 250) { rewarded = true; rewardOnce('geodash', true); }

          const prevY = py;
          pvy += 0.62;
          py += pvy;
          onGround = false;

          if (py + SZ >= GROUND) {
            py = GROUND - SZ;
            pvy = 0;
            onGround = true;
          }

          nextSpawn -= speed;
          if (nextSpawn <= 0) spawnObstacle();

          const px = 84;
          for (const o of obs) {
            o.x -= speed;
            if (o.kind === 'block') {
              if (px + SZ - 4 > o.x && px + 4 < o.x + o.w) {
                if (prevY + SZ <= o.y + 6 && py + SZ >= o.y && pvy >= 0) {
                  py = o.y - SZ;
                  pvy = 0;
                  onGround = true;
                } else if (py + SZ > o.y + 5 && py < o.y + o.h) {
                  state = 'over';
                }
              }
            } else if (o.kind === 'spike') {
              // Forgiving triangle hitbox
              if (px + SZ - 6 > o.x + 5 && px + 6 < o.x + o.w - 5 && py + SZ - 3 > o.y + 7 && py < o.y + o.h) {
                state = 'over';
              }
            }
          }
          obs = obs.filter((o) => o.x + o.w > -20);

          if (onGround) rot = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);
          else rot += 0.14;

          if (Math.random() < 0.6) parts.push({ x: px, y: py + SZ - 4, vx: -speed * 0.6, vy: (Math.random() - 0.5) * 1.2, life: 16 });
          for (const pt of parts) { pt.x += pt.vx; pt.y += pt.vy; pt.life--; }
          parts = parts.filter((pt) => pt.life > 0);
        }

        // Render
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, '#0a1026');
        grad.addColorStop(1, '#141b38');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // Grid bg lines
        ctx.strokeStyle = 'rgba(47, 224, 210, 0.06)';
        ctx.lineWidth = 1;
        const off = (dist * 8) % 40;
        for (let x = -off; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, GROUND); ctx.stroke(); }

        // Ground
        ctx.fillStyle = '#0f1630';
        ctx.fillRect(0, GROUND, W, H - GROUND);
        ctx.strokeStyle = '#2fe0d2';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0, GROUND); ctx.lineTo(W, GROUND); ctx.stroke();

        // Particles
        for (const pt of parts) {
          ctx.fillStyle = `rgba(47, 224, 210, ${pt.life / 20})`;
          ctx.fillRect(pt.x, pt.y, 4, 4);
        }

        // Obstacles
        for (const o of obs) {
          if (o.kind === 'spike') {
            ctx.fillStyle = '#ff4fa3';
            ctx.beginPath();
            ctx.moveTo(o.x, o.y + o.h);
            ctx.lineTo(o.x + o.w / 2, o.y);
            ctx.lineTo(o.x + o.w, o.y + o.h);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#ffd47a';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          } else {
            ctx.fillStyle = '#1f2b4d';
            ctx.fillRect(o.x, o.y, o.w, o.h);
            ctx.strokeStyle = '#6b8cff';
            ctx.lineWidth = 2;
            ctx.strokeRect(o.x, o.y, o.w, o.h);
          }
        }

        // Player cube
        ctx.save();
        ctx.translate(84 + SZ / 2, py + SZ / 2);
        ctx.rotate(rot);
        ctx.fillStyle = '#2fe0d2';
        ctx.fillRect(-SZ / 2, -SZ / 2, SZ, SZ);
        ctx.strokeStyle = '#052a1c';
        ctx.lineWidth = 2;
        ctx.strokeRect(-SZ / 2 + 3, -SZ / 2 + 3, SZ - 6, SZ - 6);
        ctx.fillStyle = '#052a1c';
        ctx.fillRect(2, -5, 5, 5);
        ctx.fillRect(2, 2, 5, 5);
        ctx.restore();

        if (state !== 'play') {
          ctx.fillStyle = 'rgba(10,13,20,.62)';
          ctx.fillRect(0, H / 2 - 30, W, 60);
          ctx.fillStyle = state === 'over' ? '#f0625d' : '#ffd47a';
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(state === 'over' ? 'Urilish! Qayta boshlash uchun bosing' : 'Boshlash uchun bosing', W / 2, H / 2 + 6);
        }
      }
      requestAnimationFrame(loop);
    }

    canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); holding = true; jump(); });
    global.addEventListener('pointerup', () => { holding = false; });
    root.querySelector('#gdNew').onclick = reset;
    global.addEventListener('keydown', (e) => {
      if (root.closest('.hidden')) return;
      if (e.key === ' ' || e.key === 'ArrowUp') { e.preventDefault(); holding = true; jump(); }
    });
    global.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'ArrowUp') holding = false;
    });
    reset();
    requestAnimationFrame(loop);
  }

  global.MiniGames = { init2048, initTetris, initFlappy, initGeoDash };
})(window);
