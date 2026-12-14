import { raceDecided, bearReady } from './bearoff.js';
// Backgammon rules + online game logic (server). White = 0 (+, moves 23->0), Black = 1 (-, moves 0->23).
const BAR = 24, OFF = 25;
// game types: standard, nack (Nackgammon: 4 back checkers), hyper (Hypergammon: 3 checkers each)
const CHECKERS_OF = v => v === 'hyper' ? 3 : 15;
function newState(variant) {
  const pts = new Array(24).fill(0);
  if (variant === 'nack') { pts[23] = 2; pts[22] = 2; pts[12] = 4; pts[7] = 3; pts[5] = 4; pts[0] = -2; pts[1] = -2; pts[11] = -4; pts[16] = -3; pts[18] = -4; }
  else if (variant === 'hyper') { pts[23] = 1; pts[22] = 1; pts[21] = 1; pts[0] = -1; pts[1] = -1; pts[2] = -1; }
  else { pts[23] = 2; pts[12] = 5; pts[7] = 3; pts[5] = 5; pts[0] = -2; pts[11] = -5; pts[16] = -3; pts[18] = -5; }
  return { pts, bar: [0, 0], off: [0, 0] };
}
function cloneS(s) { return { pts: s.pts.slice(), bar: s.bar.slice(), off: s.off.slice() }; }
function skey(s) { return s.pts.join(',') + '/' + s.bar[0] + ',' + s.bar[1] + '/' + s.off[0] + ',' + s.off[1]; }
const sgn = p => (p === 0 ? 1 : -1);
function allHome(s, p) {
  if (s.bar[p]) return false;
  if (p === 0) { for (let i = 6; i < 24; i++) if (s.pts[i] > 0) return false; }
  else { for (let i = 0; i < 18; i++) if (s.pts[i] < 0) return false; }
  return true;
}
function singleMoves(s, p, d) {
  const res = [], sg = sgn(p);
  if (s.bar[p] > 0) {
    const to = p === 0 ? 24 - d : d - 1;
    if (s.pts[to] * sg >= -1) res.push({ from: BAR, to, die: d, hit: s.pts[to] * sg === -1 });
    return res;
  }
  const home = allHome(s, p);
  for (let i = 0; i < 24; i++) {
    if (s.pts[i] * sg <= 0) continue;
    const t = p === 0 ? i - d : i + d;
    if (t >= 0 && t < 24) {
      if (s.pts[t] * sg >= -1) res.push({ from: i, to: t, die: d, hit: s.pts[t] * sg === -1 });
    } else if (home) {
      const dist = p === 0 ? i + 1 : 24 - i;
      if (dist === d) res.push({ from: i, to: OFF, die: d, hit: false });
      else if (dist < d) {
        let further = false;
        if (p === 0) { for (let j = i + 1; j < 6; j++) if (s.pts[j] > 0) { further = true; break; } }
        else { for (let j = i - 1; j >= 18; j--) if (s.pts[j] < 0) { further = true; break; } }
        if (!further) res.push({ from: i, to: OFF, die: d, hit: false });
      }
    }
  }
  return res;
}
function applyMove(s, p, m) {
  const sg = sgn(p);
  if (m.from === BAR) s.bar[p]--; else s.pts[m.from] -= sg;
  if (m.to === OFF) s.off[p]++;
  else {
    if (s.pts[m.to] * sg === -1) { s.pts[m.to] = 0; s.bar[1 - p]++; }
    s.pts[m.to] += sg;
  }
}
function maxDepth(s, p, dice) {
  if (!dice.length) return 0;
  let best = 0; const tried = new Set();
  for (let k = 0; k < dice.length; k++) {
    const d = dice[k]; if (tried.has(d)) continue; tried.add(d);
    const rest = dice.slice(0, k).concat(dice.slice(k + 1));
    for (const m of singleMoves(s, p, d)) {
      const s2 = cloneS(s); applyMove(s2, p, m);
      const v = 1 + maxDepth(s2, p, rest);
      if (v > best) { best = v; if (best === dice.length) return best; }
    }
  }
  return best;
}
function turnSetup(s, p, d1, d2) {
  let rem = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
  const req = maxDepth(s, p, rem);
  if (req === 1 && d1 !== d2) {
    const hi = Math.max(d1, d2), lo = Math.min(d1, d2);
    rem = singleMoves(s, p, hi).length ? [hi] : [lo];
  }
  return { rem, req };
}
function legalNextFrom(s, p, rem, need) {
  if (need <= 0) return [];
  const out = [], tried = new Set();
  for (let k = 0; k < rem.length; k++) {
    const d = rem[k]; if (tried.has(d)) continue; tried.add(d);
    const rest = rem.slice(0, k).concat(rem.slice(k + 1));
    for (const m of singleMoves(s, p, d)) {
      const s2 = cloneS(s); applyMove(s2, p, m);
      if (1 + maxDepth(s2, p, rest) === need) out.push(m);
    }
  }
  return out;
}
function allPlays(s, p, d1, d2) {
  const { rem, req } = turnSetup(s, p, d1, d2);
  if (req === 0) return [];
  const out = new Map(), seen = new Set(), moves = [];
  (function rec(st, r) {
    if (moves.length === req) { const k = skey(st); if (!out.has(k)) out.set(k, { moves: moves.slice(), state: st }); return; }
    const sk = skey(st) + '|' + r.join('');
    if (seen.has(sk)) return; seen.add(sk);
    const tried = new Set();
    for (let i = 0; i < r.length; i++) {
      const d = r[i]; if (tried.has(d)) continue; tried.add(d);
      const rest = r.slice(0, i).concat(r.slice(i + 1));
      for (const m of singleMoves(st, p, d)) {
        const s2 = cloneS(st); applyMove(s2, p, m);
        moves.push(m); rec(s2, rest); moves.pop();
      }
    }
  })(s, rem);
  return [...out.values()];
}
function winType(s, w) {
  const l = 1 - w;
  if (s.off[l] > 0) return 1;
  if (s.bar[l] > 0) return 3;
  if (w === 0) { for (let i = 0; i < 6; i++) if (s.pts[i] < 0) return 3; }
  else { for (let i = 18; i < 24; i++) if (s.pts[i] > 0) return 3; }
  return 2;
}

// ----- provably fair dice: HMAC-SHA256(serverSeed, gameId:whiteSeed:blackSeed:n), rejection-sampled -----
const enc = new TextEncoder();
async function hmacBytes(keyHex, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(keyHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
async function sha256Hex(s) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...d].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function fairDice(serverSeed, gameId, seeds, n) {
  const out = [];
  for (let k = 0; out.length < 2; k++) {
    const bytes = await hmacBytes(serverSeed, `${gameId}:${seeds[0]}:${seeds[1]}:${n}${k ? ':' + k : ''}`);
    for (const b of bytes) { if (b < 252) { out.push((b % 6) + 1); if (out.length === 2) break; } }
  }
  return out;
}

// ----- game flow -----
function stuckForAnyRoll(s, p) {
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) if (turnSetup(s, p, a, b).req > 0) return false;
  return true;
}
const boardOf = st => ({ pts: st.pts, bar: st.bar, off: st.off });
const snap = st => ({ pts: st.pts.slice(), bar: st.bar.slice(), off: st.off.slice() });
function canDouble(st, p) {
  if (st.crawford || st.matchTo === 1) return false;
  return (st.cube.o === -1 || st.cube.o === p) && st.cube.v < 64;
}
function newMatchState(matchTo, variant) {
  const b = newState(variant);
  return { ...b, variant: variant || 'standard', n: CHECKERS_OF(variant), turn: 0, phase: 'preroll', dice: null, cube: { v: 1, o: -1 }, offerFrom: null, score: [0, 0], matchTo,
    gameNo: 0, crawford: false, postCrawford: false, rollN: 0, last: null, lastGame: null, matchWinner: null,
    required: 0, opening: false, couldDouble: false, turnStart: null, seq: 0 };
}
async function startGame(st, ctx) {
  const b = newState(st.variant);
  st.pts = b.pts; st.bar = b.bar; st.off = b.off;
  st.cube = { v: 1, o: -1 }; st.offerFrom = null; st.gameNo++;
  st.crawford = st.matchTo > 1 && !st.postCrawford && (st.score[0] === st.matchTo - 1 || st.score[1] === st.matchTo - 1);
  let d;
  do { d = await ctx.roll(); } while (d[0] === d[1]);
  const first = d[0] > d[1] ? 0 : 1;
  ctx.events.push({ type: 'gamestart', player: first, payload: { gameNo: st.gameNo, crawford: st.crawford, score: st.score.slice(), dice: d } });
  beginMoving(st, first, d, true);
}
function beginMoving(st, p, d, opening) {
  st.turn = p; st.dice = d; st.phase = 'moving'; st.opening = !!opening; st.couldDouble = false;
  st.turnStart = snap(st);
  st.required = turnSetup(boardOf(st), p, d[0], d[1]).req;
}
async function endGame(st, w, type, points, ctx) {
  st.score[w] += points;
  st.lastGame = { winner: w, type, points, gameNo: st.gameNo, cube: st.cube.v };
  ctx.events.push({ type: 'gameover', player: w, payload: st.lastGame });
  if (st.crawford) st.postCrawford = true;
  st.crawford = false;
  if (st.matchTo === 0 || st.score[w] >= st.matchTo) { st.matchWinner = w; st.phase = 'matchover'; st.dice = null; return; }
  await startGame(st, ctx);
}
class GameError extends Error {}
function need(cond, msg) { if (!cond) throw new GameError(msg); }

async function act(st, p, action, data, ctx) {
  need(st.phase !== 'matchover', 'The match is over');
  switch (action) {
    case 'roll': {
      need(st.phase === 'preroll' && st.turn === p, 'Not your roll');
      const cd = canDouble(st, p);
      const d = await ctx.roll();
      beginMoving(st, p, d, false);
      st.couldDouble = cd;
      st.last = { type: 'roll', p, dice: d };
      return;
    }
    case 'move': {
      need(st.phase === 'moving' && st.turn === p, 'Not your move');
      const moves = Array.isArray(data.moves) ? data.moves : [];
      const s = boardOf(st);
      const rem = turnSetup(s, p, st.dice[0], st.dice[1]).rem.slice();
      let left = st.required;
      const applied = [];
      for (const m of moves) {
        const legal = legalNextFrom(s, p, rem, left).find(x => x.from === m.from && x.to === m.to && x.die === m.die);
        need(legal, 'Illegal move');
        applyMove(s, p, legal); applied.push(legal);
        rem.splice(rem.indexOf(legal.die), 1); left--;
      }
      need(left === 0, 'You must play all of your dice that can be played');
      ctx.events.push({ type: 'turn', player: p, payload: { s0: st.turnStart, dice: st.dice, cube: { ...st.cube }, couldDouble: !!st.couldDouble, opening: st.opening, moves: applied, s1: snap(st) } });
      st.last = { type: 'moves', p, moves: applied, dice: st.dice, from: st.turnStart };
      st.opening = false;
      if (st.off[p] === (st.n || 15)) { const t = winType(s, p); await endGame(st, p, t, st.cube.v * t, ctx); return; }
      st.turn = 1 - p; st.phase = 'preroll'; st.dice = null; st.required = 0;
      if (stuckForAnyRoll(s, st.turn) && !stuckForAnyRoll(s, p)) {
        ctx.events.push({ type: 'skip', player: st.turn, payload: {} });
        st.last.skipped = st.turn;
        st.turn = p;
      }
      return;
    }
    case 'double': {
      need(st.phase === 'preroll' && st.turn === p, 'You can only double before rolling');
      need(canDouble(st, p), st.crawford ? 'No doubling in the Crawford game' : 'You can\'t double now');
      ctx.events.push({ type: 'double', player: p, payload: { s0: snap(st), cube: { ...st.cube } } });
      st.phase = 'offer'; st.offerFrom = p; st.last = { type: 'double', p };
      return;
    }
    case 'take': {
      need(st.phase === 'offer' && st.offerFrom === 1 - p, 'Nothing to take');
      ctx.events.push({ type: 'take', player: p, payload: { s0: snap(st), cube: { ...st.cube } } });
      st.cube = { v: st.cube.v * 2, o: p }; st.phase = 'preroll'; st.turn = st.offerFrom; st.offerFrom = null; st.last = { type: 'take', p };
      return;
    }
    case 'drop': {
      need(st.phase === 'offer' && st.offerFrom === 1 - p, 'Nothing to drop');
      ctx.events.push({ type: 'drop', player: p, payload: { s0: snap(st), cube: { ...st.cube } } });
      st.last = { type: 'drop', p };
      const w = st.offerFrom; st.offerFrom = null;
      await endGame(st, w, 'drop', st.cube.v, ctx);
      return;
    }
    case 'claim': { // the race is mathematically decided: bear the winner off and score it
      need(st.phase === 'preroll' && st.offerFrom == null, 'Only before rolling');
      await bearReady();
      const r = raceDecided(boardOf(st), st.turn, st.n || 15);
      need(r, 'The race is not decided yet');
      for (let i = 0; i < 24; i++) if (r.winner === 0 ? st.pts[i] > 0 : st.pts[i] < 0) st.pts[i] = 0;
      st.off[r.winner] = st.n || 15;
      ctx.events.push({ type: 'decided', player: r.winner, payload: { type: r.type } });
      st.last = { type: 'decided', p: r.winner };
      await endGame(st, r.winner, r.type, st.cube.v * r.type, ctx);
      return;
    }
    case 'resign': {
      ctx.events.push({ type: 'resign', player: p, payload: { match: !!(data && data.match) } });
      st.last = { type: 'resign', p };
      if (data && data.match && st.matchTo > 0) {
        st.lastGame = { winner: 1 - p, type: 'resign', points: 0, gameNo: st.gameNo, cube: st.cube.v };
        st.matchWinner = 1 - p; st.phase = 'matchover'; st.dice = null;
        return;
      }
      await endGame(st, 1 - p, 'resign', st.cube.v, ctx);
      return;
    }
  }
  throw new GameError('Unknown action');
}

// FIBS-style rating change for a finished match: [deltaWhite, deltaBlack]
function ratingDelta(rW, rB, winner, matchTo, gamesW, gamesB) {
  const N = Math.max(1, matchTo);
  const diff = winner === 0 ? rW - rB : rB - rW;
  const pWinnerExpected = 1 - 1 / (Math.pow(10, diff * Math.sqrt(N) / 2000) + 1);
  const base = 4 * Math.sqrt(N) * (1 - pWinnerExpected);
  const boost = g => (g < 10 ? 2 : 1);
  const dW = winner === 0 ? base * boost(gamesW) : -base * boost(gamesW);
  const dB = winner === 1 ? base * boost(gamesB) : -base * boost(gamesB);
  return [Math.round(dW * 100) / 100, Math.round(dB * 100) / 100];
}

export { BAR, OFF, newState, cloneS, singleMoves, applyMove, turnSetup, legalNextFrom, allPlays, winType,
  sha256Hex, fairDice, canDouble, newMatchState, startGame, act, ratingDelta, GameError };
