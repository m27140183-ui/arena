// To'liq Shaxmat dvigateli (qonuniy yurishlar, rokirovka, en passant, mot/pat, alpha-beta bot)
(function (global) {
  const GLYPH = {
    K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
    k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
  };
  const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
  const PST_P = [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ];
  const PST_N = [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ];

  const isWhite = (p) => p && p === p.toUpperCase();
  const colorOf = (p) => (p ? (isWhite(p) ? 'w' : 'b') : null);
  const enemy = (c) => (c === 'w' ? 'b' : 'w');
  const sqName = (r, c) => 'abcdefgh'[c] + (8 - r);

  function createGame() {
    const b = [
      ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
      ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
      [null, null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null, null],
      ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
      ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'],
    ];
    return {
      board: b,
      turn: 'w',
      castling: { K: true, Q: true, k: true, q: true },
      ep: null, // [r, c]
      history: [],
      captured: { w: [], b: [] },
    };
  }

  function cloneState(s) {
    return {
      board: s.board.map((row) => row.slice()),
      turn: s.turn,
      castling: { ...s.castling },
      ep: s.ep ? [s.ep[0], s.ep[1]] : null,
      history: s.history.slice(),
      captured: { w: s.captured.w.slice(), b: s.captured.b.slice() },
    };
  }

  function findKing(board, c) {
    const k = c === 'w' ? 'K' : 'k';
    for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) if (board[r][col] === k) return [r, col];
    return null;
  }

  function isAttacked(board, tr, tc, byColor) {
    const pDir = byColor === 'w' ? 1 : -1;
    const pawn = byColor === 'w' ? 'P' : 'p';
    for (const dc of [-1, 1]) {
      const r = tr + pDir, c = tc + dc;
      if (r >= 0 && r < 8 && c >= 0 && c < 8 && board[r][c] === pawn) return true;
    }
    const kn = byColor === 'w' ? 'N' : 'n';
    for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      const r = tr + dr, c = tc + dc;
      if (r >= 0 && r < 8 && c >= 0 && c < 8 && board[r][c] === kn) return true;
    }
    const kg = byColor === 'w' ? 'K' : 'k';
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const r = tr + dr, c = tc + dc;
      if (r >= 0 && r < 8 && c >= 0 && c < 8 && board[r][c] === kg) return true;
    }
    const rk = byColor === 'w' ? 'R' : 'r';
    const qn = byColor === 'w' ? 'Q' : 'q';
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let r = tr + dr, c = tc + dc;
      while (r >= 0 && r < 8 && c >= 0 && c < 8) {
        const p = board[r][c];
        if (p) { if (p === rk || p === qn) return true; break; }
        r += dr; c += dc;
      }
    }
    const bs = byColor === 'w' ? 'B' : 'b';
    for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let r = tr + dr, c = tc + dc;
      while (r >= 0 && r < 8 && c >= 0 && c < 8) {
        const p = board[r][c];
        if (p) { if (p === bs || p === qn) return true; break; }
        r += dr; c += dc;
      }
    }
    return false;
  }

  function inCheck(board, c) {
    const k = findKing(board, c);
    return k ? isAttacked(board, k[0], k[1], enemy(c)) : false;
  }

  function pseudoMoves(s, r, c) {
    const b = s.board;
    const p = b[r][c];
    if (!p) return [];
    const col = colorOf(p);
    const type = p.toLowerCase();
    const moves = [];
    const add = (tr, tc, extra) => moves.push({ fr: r, fc: c, tr, tc, ...extra });

    if (type === 'p') {
      const dir = col === 'w' ? -1 : 1;
      const startRow = col === 'w' ? 6 : 1;
      const promoRow = col === 'w' ? 0 : 7;
      if (r + dir >= 0 && r + dir < 8 && !b[r + dir][c]) {
        add(r + dir, c, { promo: r + dir === promoRow });
        if (r === startRow && !b[r + 2 * dir][c]) add(r + 2 * dir, c, { dbl: true });
      }
      for (const dc of [-1, 1]) {
        const nr = r + dir, nc = c + dc;
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        if (b[nr][nc] && colorOf(b[nr][nc]) !== col) add(nr, nc, { cap: true, promo: nr === promoRow });
        if (s.ep && s.ep[0] === nr && s.ep[1] === nc) add(nr, nc, { ep: true, cap: true });
      }
    } else if (type === 'n') {
      for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && colorOf(b[nr][nc]) !== col) add(nr, nc, { cap: !!b[nr][nc] });
      }
    } else if (type === 'k') {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && colorOf(b[nr][nc]) !== col) add(nr, nc, { cap: !!b[nr][nc] });
      }
      // Rokirovka
      if (!inCheck(b, col)) {
        const row = col === 'w' ? 7 : 0;
        if (r === row && c === 4) {
          if (s.castling[col === 'w' ? 'K' : 'k'] && !b[row][5] && !b[row][6] && !isAttacked(b, row, 5, enemy(col)) && !isAttacked(b, row, 6, enemy(col))) {
            add(row, 6, { castle: 'K' });
          }
          if (s.castling[col === 'w' ? 'Q' : 'q'] && !b[row][3] && !b[row][2] && !b[row][1] && !isAttacked(b, row, 3, enemy(col)) && !isAttacked(b, row, 2, enemy(col))) {
            add(row, 2, { castle: 'Q' });
          }
        }
      }
    } else {
      const dirs = type === 'r' ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
        : type === 'b' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]]
        : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (const [dr, dc] of dirs) {
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          const t = b[nr][nc];
          if (!t) add(nr, nc, {});
          else {
            if (colorOf(t) !== col) add(nr, nc, { cap: true });
            break;
          }
          nr += dr; nc += dc;
        }
      }
    }
    return moves;
  }

  function applyMove(s, m, promoPiece = 'q') {
    const ns = cloneState(s);
    const b = ns.board;
    const p = b[m.fr][m.fc];
    const col = colorOf(p);
    let target = b[m.tr][m.tc];

    if (m.ep) {
      const capR = col === 'w' ? m.tr + 1 : m.tr - 1;
      target = b[capR][m.tc];
      b[capR][m.tc] = null;
    }
    if (target) ns.captured[col].push(target);

    b[m.tr][m.tc] = m.promo ? (col === 'w' ? promoPiece.toUpperCase() : promoPiece.toLowerCase()) : p;
    b[m.fr][m.fc] = null;

    if (m.castle === 'K') { b[m.tr][5] = b[m.tr][7]; b[m.tr][7] = null; }
    if (m.castle === 'Q') { b[m.tr][3] = b[m.tr][0]; b[m.tr][0] = null; }

    // Rokirovka huquqlari
    if (p === 'K') { ns.castling.K = false; ns.castling.Q = false; }
    if (p === 'k') { ns.castling.k = false; ns.castling.q = false; }
    if (m.fr === 7 && m.fc === 7 || m.tr === 7 && m.tc === 7) ns.castling.K = false;
    if (m.fr === 7 && m.fc === 0 || m.tr === 7 && m.tc === 0) ns.castling.Q = false;
    if (m.fr === 0 && m.fc === 7 || m.tr === 0 && m.tc === 7) ns.castling.k = false;
    if (m.fr === 0 && m.fc === 0 || m.tr === 0 && m.tc === 0) ns.castling.q = false;

    ns.ep = m.dbl ? [(m.fr + m.tr) / 2, m.fc] : null;
    ns.turn = enemy(col);

    const notation = m.castle === 'K' ? 'O-O' : m.castle === 'Q' ? 'O-O-O'
      : `${p.toLowerCase() === 'p' ? '' : p.toUpperCase()}${m.cap ? 'x' : ''}${sqName(m.tr, m.tc)}${m.promo ? '=' + promoPiece.toUpperCase() : ''}`;
    ns.history.push({ ...m, piece: p, notation });
    return ns;
  }

  function legalMoves(s, col = s.turn) {
    const out = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (colorOf(s.board[r][c]) !== col) continue;
        for (const m of pseudoMoves(s, r, c)) {
          const ns = applyMove(s, m);
          if (!inCheck(ns.board, col)) out.push(m);
        }
      }
    }
    return out;
  }

  function gameStatus(s) {
    const moves = legalMoves(s, s.turn);
    const chk = inCheck(s.board, s.turn);
    if (!moves.length) {
      return chk ? { over: true, winner: enemy(s.turn), reason: 'checkmate' } : { over: true, winner: 'draw', reason: 'stalemate' };
    }
    return { over: false, check: chk };
  }

  function evaluate(b) {
    let score = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        const w = isWhite(p);
        const t = p.toLowerCase();
        let v = VAL[t] || 0;
        const idx = (w ? r : 7 - r) * 8 + c;
        if (t === 'p') v += PST_P[idx];
        else if (t === 'n') v += PST_N[idx];
        score += w ? v : -v;
      }
    }
    return score;
  }

  function bestBotMove(s, level = 'medium') {
    const moves = legalMoves(s, s.turn);
    if (!moves.length) return null;
    if (level === 'easy') {
      const caps = moves.filter((m) => m.cap);
      if (caps.length && Math.random() < 0.55) return caps[Math.floor(Math.random() * caps.length)];
      return moves[Math.floor(Math.random() * moves.length)];
    }
    const depth = level === 'hard' ? 3 : 2;
    const maximizing = s.turn === 'w';
    moves.sort((a, b) => (b.cap ? 1 : 0) - (a.cap ? 1 : 0));

    function alphabeta(st, d, alpha, beta, maxing) {
      const movesN = legalMoves(st, st.turn);
      if (d === 0 || !movesN.length) {
        if (!movesN.length) {
          if (inCheck(st.board, st.turn)) return st.turn === 'w' ? -99999 - d : 99999 + d;
          return 0;
        }
        return evaluate(st.board);
      }
      movesN.sort((a, b) => (b.cap ? 1 : 0) - (a.cap ? 1 : 0));
      if (maxing) {
        let val = -Infinity;
        for (const m of movesN) {
          val = Math.max(val, alphabeta(applyMove(st, m), d - 1, alpha, beta, false));
          alpha = Math.max(alpha, val);
          if (alpha >= beta) break;
        }
        return val;
      } else {
        let val = Infinity;
        for (const m of movesN) {
          val = Math.min(val, alphabeta(applyMove(st, m), d - 1, alpha, beta, true));
          beta = Math.min(beta, val);
          if (alpha >= beta) break;
        }
        return val;
      }
    }

    let best = moves[0];
    let bestVal = maximizing ? -Infinity : Infinity;
    for (const m of moves) {
      const val = alphabeta(applyMove(s, m), depth - 1, -Infinity, Infinity, !maximizing);
      if (maximizing ? val > bestVal : val < bestVal) {
        bestVal = val;
        best = m;
      }
    }
    return best;
  }

  global.ChessEngine = {
    GLYPH, isWhite, colorOf, createGame, cloneState, legalMoves, applyMove, gameStatus, inCheck, findKing, bestBotMove,
  };
})(window);
