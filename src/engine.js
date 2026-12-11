// ===== Backgammon engine =====
// pts[0..23]: + = White (P0) checkers, - = Black (P1). White moves 23 -> 0 (home 0..5), Black 0 -> 23 (home 18..23).
const BAR = 24, OFF = 25;

function newState() {
  const pts = new Array(24).fill(0);
  pts[23] = 2; pts[12] = 5; pts[7] = 3; pts[5] = 5;
  pts[0] = -2; pts[11] = -5; pts[16] = -3; pts[18] = -5;
  return { pts, bar: [0, 0], off: [0, 0] };
}
function cloneS(s) { return { pts: s.pts.slice(), bar: s.bar.slice(), off: s.off.slice() }; }
function skey(s) { return s.pts.join(',') + '/' + s.bar[0] + ',' + s.bar[1] + '/' + s.off[0] + ',' + s.off[1]; }
const sgn = p => (p === 0 ? 1 : -1);

// Uniform 1..6 from the browser's CSPRNG, rejection sampling (no modulo bias).
const _rb = new Uint8Array(1);
function rollDie() {
  for (;;) { crypto.getRandomValues(_rb); if (_rb[0] < 252) return (_rb[0] % 6) + 1; }
}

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

// Dice to use and number of moves required, including the "play the larger die" rule.
function turnSetup(s, p, d1, d2) {
  let rem = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
  const req = maxDepth(s, p, rem);
  if (req === 1 && d1 !== d2) {
    const hi = Math.max(d1, d2), lo = Math.min(d1, d2);
    rem = singleMoves(s, p, hi).length ? [hi] : [lo];
  }
  return { rem, req };
}

// Legal next single moves given remaining dice and moves still required.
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

// All distinct full plays for a roll: [{moves, state}]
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

function pipCount(s, p) {
  let t = s.bar[p] * 25;
  for (let k = 0; k < 24; k++) {
    const v = s.pts[k];
    if (p === 0 && v > 0) t += v * (k + 1);
    if (p === 1 && v < 0) t += -v * (24 - k);
  }
  return t;
}

// Result multiplier for winner w: 1 single, 2 gammon, 3 backgammon
function winType(s, w) {
  const l = 1 - w;
  if (s.off[l] > 0) return 1;
  if (s.bar[l] > 0) return 3;
  if (w === 0) { for (let i = 0; i < 6; i++) if (s.pts[i] < 0) return 3; }
  else { for (let i = 18; i < 24; i++) if (s.pts[i] > 0) return 3; }
  return 2;
}

// ===== Evaluation (heuristic) =====
// Perspective arrays: index 1..24 = pip distance, 25 = bar, 0 = off.
function persp(s, p) {
  const my = new Array(26).fill(0), op = new Array(26).fill(0);
  for (let k = 0; k < 24; k++) {
    const v = s.pts[k]; if (!v) continue;
    if (v > 0) { if (p === 0) my[k + 1] = v; else op[k + 1] = v; }
    else { if (p === 1) my[24 - k] = -v; else op[24 - k] = -v; }
  }
  my[25] = s.bar[p]; op[25] = s.bar[1 - p]; my[0] = s.off[p]; op[0] = s.off[1 - p];
  return { my, op };
}

function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const pr = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - pr : pr;
}

function effPip(a, pip) {
  const n = 15 - a[0];
  let w = pip + a[1] * 2 + a[2] * 1 + a[3] * 0.5 + n * 0.6;
  if (n > 6) { let g = 0; for (let i = 1; i <= 6; i++) if (!a[i]) g++; w += g * 1.2; }
  return Math.max(w, n * 4.2);
}

function raceProb(my, op, myPip, opPip) {
  const me = effPip(my, myPip), oe = effPip(op, opPip);
  const diff = oe - me - 4.1;
  const sd = Math.sqrt(me + oe) * 0.85 + 1.2;
  return normCdf(diff / sd);
}

function blotRisk(my, op) {
  const blots = [];
  for (let i = 1; i <= 24; i++) if (my[i] === 1) blots.push(i);
  if (!blots.length) return 0;
  let src = [];
  if (op[25] > 0) src = [0]; else for (let j = 1; j <= 24; j++) if (op[j]) src.push(25 - j);
  const blocked = c => c >= 1 && c <= 24 && my[c] >= 2;
  let total = 0;
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) {
    const w = a === b ? 1 : 2; let best = 0;
    for (const bl of blots) {
      const loss = 25 - bl; if (loss <= best) continue;
      let hit = false;
      for (const q of src) {
        const d = bl - q; if (d <= 0) continue;
        if (a === b) {
          for (let k = 1; k <= 4; k++) {
            if (d === a * k) { let ok = true; for (let t = 1; t < k; t++) if (blocked(q + a * t)) { ok = false; break; } hit = ok; break; }
          }
        } else if (d === a || d === b) hit = true;
        else if (d === a + b && (!blocked(q + a) || !blocked(q + b))) hit = true;
        if (hit) break;
      }
      if (hit) best = loss;
    }
    total += w * best;
  }
  return total / 36;
}

const PW = [0, 0.3, 0.5, 0.7, 0.95, 1.05, 1.0, 0.75, 0.4, 0.2, 0.12, 0.08, 0.05];
const RB = [0, 0, 0, 0.25, 0.55, 1.0, 1.6];
function sideScore(A, B) {
  let s = 0, bBack = 0;
  for (let j = 25; j >= 1; j--) if (B[j]) { bBack = j; break; }
  const bMin = 25 - bBack;
  let homePts = 0;
  for (let i = 1; i <= 12; i++) if (A[i] >= 2) { if (i <= 6) homePts++; if (i > bMin) s += PW[i] * 0.45; }
  let run = 0, bestRun = 0, bestStart = 0;
  for (let i = 1; i <= 18; i++) {
    if (A[i] >= 2) { run++; if (run > bestRun) { bestRun = run; bestStart = i - run + 1; } } else run = 0;
  }
  if (bestRun >= 3) {
    let trapped = 0;
    for (let j = 1; j <= 25; j++) if (B[j] && 25 - j < bestStart) trapped += B[j];
    s += RB[Math.min(bestRun, 6)] * Math.min(1, trapped / 2);
  }
  let anchors = 0; for (let i = 19; i <= 24; i++) if (A[i] >= 2) anchors++;
  s += Math.min(anchors, 2) * 0.22 + ((A[20] >= 2 || A[21] >= 2) ? 0.1 : 0);
  for (let i = 1; i <= 24; i++) if (A[i] > 3) s -= (A[i] - 3) * 0.07;
  s += A[0] * 0.04;
  return { s, homePts };
}

// Probability that p wins; p has just moved, opponent is on roll.
function evalPos(s, p) {
  const { my, op } = persp(s, p);
  if (my[0] === 15) return 1;
  if (op[0] === 15) return 0;
  let myPip = 0, opPip = 0;
  for (let i = 1; i <= 25; i++) { myPip += i * my[i]; opPip += i * op[i]; }
  let myBack = 0, opBack = 0;
  for (let i = 25; i >= 1; i--) if (my[i]) { myBack = i; break; }
  for (let i = 25; i >= 1; i--) if (op[i]) { opBack = i; break; }
  if (myBack + opBack <= 25) return raceProb(my, op, myPip, opPip);
  const sa = sideScore(my, op), sb = sideScore(op, my);
  let sc = sa.s - sb.s;
  sc += (opPip - myPip) * 0.025;
  sc -= 0.12;
  sc += op[25] * (0.3 + 0.12 * sa.homePts) - my[25] * (0.3 + 0.12 * sb.homePts);
  sc -= blotRisk(my, op) * 0.04 * (1 + 0.15 * sb.homePts);
  // back checkers still in opponent's home: harder to extract as his board grows
  let myBackN = my[25], opBackN = op[25];
  for (let i = 19; i <= 24; i++) { myBackN += my[i]; opBackN += op[i]; }
  sc -= myBackN * (0.05 + 0.04 * sb.homePts) - opBackN * (0.05 + 0.04 * sa.homePts);
  // dead checkers buried on the 1-3 points early
  if (opBack >= 13) sc -= (my[1] * 1.0 + my[2] * 0.6 + my[3] * 0.25) * 0.08;
  if (myBack >= 13) sc += (op[1] * 1.0 + op[2] * 0.6 + op[3] * 0.25) * 0.08;
  return 1 / (1 + Math.exp(-sc));
}

// Conditional gammon / backgammon chances, for side A losing against B (B on roll if bOnRoll)
function sig(x) { return 1 / (1 + Math.exp(-x)); }
function gammonRisk(A, B, bOnRoll) {
  if (A[0] > 0) return [0, 0];
  let bPip = 0; for (let i = 1; i <= 25; i++) bPip += i * B[i];
  const bRolls = effPip(B, bPip) / 8.17 - (bOnRoll ? 0.5 : 0);
  let out = 0, deep = 0, anyDeep = false;
  for (let i = 7; i <= 25; i++) if (A[i]) { out += (i - 6) * A[i]; if (i >= 19) { deep += (i - 18) * A[i]; anyDeep = true; } }
  const need = out / 8.17 + 1;
  const g = sig((need - bRolls) * 1.3);
  const bg = anyDeep ? sig((deep / 8.17 + 0.5 - bRolls) * 1.3) : 0;
  return [g, bg];
}

// Cubeless equity proxy (-3..3) for p who just moved, opponent on roll.
function evalEq(s, p) {
  const pw = evalPos(s, p);
  if (pw >= 1) return winType(s, p);
  if (pw <= 0) return -winType(s, 1 - p);
  const { my, op } = persp(s, p);
  const [lg, lbg] = gammonRisk(my, op, true);
  const [wg, wbg] = gammonRisk(op, my, false);
  return pw * (1 + wg + wbg) - (1 - pw) * (1 + lg + lbg);
}

function isContact(s) {
  const { my, op } = persp(s, 0);
  let a = 0, b = 0;
  for (let i = 25; i >= 1; i--) if (my[i]) { a = i; break; }
  for (let i = 25; i >= 1; i--) if (op[i]) { b = i; break; }
  return a + b > 25;
}

// Win probability for p when p is about to roll.
function preRollProb(s, p) {
  let tot = 0;
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) {
    const w = a === b ? 1 : 2;
    const plays = allPlays(s, p, a, b);
    let best;
    if (!plays.length) best = evalPos(s, p);
    else { best = 0; for (const pl of plays) { const v = evalPos(pl.state, p); if (v > best) best = v; } }
    tot += w * best;
  }
  return tot / 36;
}

function gaussian() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

function aiPick(s, p, d1, d2, level) {
  const plays = allPlays(s, p, d1, d2);
  if (!plays.length) return null;
  let best = null, bv = -Infinity;
  for (const pl of plays) {
    let v = evalEq(pl.state, p);
    if (level === 'easy') v += gaussian() * 0.25;
    if (v > bv) { bv = v; best = pl; }
  }
  return best;
}

function aiShouldDouble(s, p, level) {
  const pr = preRollProb(s, p);
  const th = level === 'easy' ? 0.66 + Math.random() * 0.12 : (isContact(s) ? 0.70 : 0.68);
  if (pr < th) return false;
  if (pr > 0.9 && isContact(s)) {
    const { op } = persp(s, p);
    let inMyHome = op[25]; for (let j = 19; j <= 24; j++) inMyHome += op[j];
    if (op[0] === 0 && inMyHome >= 2) return false; // too good: play on for gammon
  }
  return true;
}

function aiShouldTake(s, doubler, level) {
  const pr = preRollProb(s, doubler);
  const th = level === 'easy' ? 0.2 : (isContact(s) ? 0.25 : 0.235);
  return (1 - pr) >= th;
}

if (typeof module !== 'undefined') module.exports = { BAR, OFF, newState, cloneS, skey, rollDie, singleMoves, applyMove, maxDepth, turnSetup, legalNextFrom, allPlays, pipCount, winType, evalPos, evalEq, preRollProb, aiPick, aiShouldDouble, aiShouldTake, isContact };
