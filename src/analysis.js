// Analysis layer on top of GNUBG: move grading, cube decisions, luck, AI choices, coach reasons.
// Runs inside a Web Worker. Uses the game's state format: {pts[24] (+White/-Black), bar[2], off[2]}.
const AN = (() => {
  'use strict';
  const G = GNUBG;
  const BAR = 24, OFF = 25;
  // thresholds from GNU Backgammon's skill levels (doubtful .03, bad .06, very bad .12)
  const GRADES = [[0.12, 'blunder'], [0.06, 'mistake'], [0.03, 'inaccuracy'], [0.001, 'good']];
  function grade(err, isBest) { if (isBest || err < 0.001) return 'best'; for (const [t, g] of GRADES) if (err >= t) return g; return 'good'; }

  function tan(s, p) {
    const b = [new Array(25).fill(0), new Array(25).fill(0)];
    for (let k = 0; k < 24; k++) {
      const v = s.pts[k];
      if (v > 0) { if (p === 0) b[1][k] = v; else b[0][k] = v; }
      else if (v < 0) { if (p === 1) b[1][23 - k] = -v; else b[0][23 - k] = -v; }
    }
    b[1][24] = s.bar[p]; b[0][24] = s.bar[1 - p];
    return b;
  }
  const toIdx = (x, p) => x === 24 ? BAR : x < 0 ? OFF : (p === 0 ? x : 23 - x);
  const conv = (m, p) => m.map(([f, t]) => ({ from: toIdx(f, p), to: toIdx(t, p), die: f - t }));
  function notation(m) { // gnubg moves from mover's view
    const parts = m.map(([f, t]) => (f === 24 ? 'bar' : f + 1) + '/' + (t < 0 ? 'off' : t + 1));
    const cnt = {}; parts.forEach(x => cnt[x] = (cnt[x] || 0) + 1);
    return Object.keys(cnt).map(k => cnt[k] > 1 ? `${k}(${cnt[k]})` : k).join(' ') || 'no move';
  }
  const ciFor = (cube, fMove) => G.ciMoney(cube.v || 1, cube.o, fMove, false);

  // ---- match play ----
  // Match winning chances from a simple model: each game is won 50/50; before the Crawford game a game is worth 1, 2, 4 or 8
  // points about as often as in real cube play, the Crawford game has no cube (a fifth of wins are gammons), and after it the
  // trailer doubles at once. An approximation of published match equity tables, enough to weigh gammons and the score.
  const GAM = 0.2, SPREAD = [[1, 0.45], [2, 0.37], [4, 0.13], [8, 0.05]];
  const PC = [1]; // PC[n]: chance that the side n points away wins against a side 1 away, after the Crawford game
  for (let n = 1; n <= 30; n++) PC[n] = n === 1 ? 0.5 : 0.5 * (GAM * (PC[Math.max(0, n - 4)]) + (1 - GAM) * PC[Math.max(0, n - 2)]);
  const pcx_ = n => n <= 0 ? 1 : PC[Math.min(n, 30)];
  const CR = [0]; // CR[n]: chance the side 1 away wins the Crawford game and match against a side n away
  for (let n = 1; n <= 30; n++) CR[n] = n === 1 ? 0.5 : 0.5 + 0.5 * (1 - GAM) * (1 - pcx_(n - 1)) + 0.5 * GAM * (1 - pcx_(n - 2));
  const MT = {};
  // chance that the side x away beats the side y away, before the next game starts; post: Crawford already played
  function met(x, y, post) {
    if (x <= 0) return 1; if (y <= 0) return 0;
    if (x === 1 && y === 1) return 0.5;
    if (y === 1) return post ? pcx_(x) : 1 - CR[Math.min(x, 30)];
    if (x === 1) return post ? 1 - pcx_(y) : CR[Math.min(y, 30)];
    const k = x + ',' + y; if (MT[k] !== undefined) return MT[k];
    let v = 0; for (const [pts, pr] of SPREAD) v += pr * 0.5 * (met(x - pts, y) + met(x, y - pts));
    return (MT[k] = v);
  }
  let MATCH = null; // {to, score:[p0,p1], crawford} while analyzing a match game; null for money play
  const away = p => MATCH.to - MATCH.score[p];
  const postCrawford = () => !MATCH.crawford && (away(0) === 1 || away(1) === 1);
  // match chances for mover p if this game ends with mover winning (k>0) or losing (k<0) k*cube points
  function after(p, k, v) {
    const post = MATCH.crawford || postCrawford();
    return k > 0 ? met(away(p) - k * v, away(1 - p), post) : met(away(p), away(1 - p) + k * v, post);
  }
  // cubeless outcome odds (mover's view) -> equivalent money-game equity, so errors stay on the usual scale
  function emg(out, p, v) {
    const ws = out[0] - out[1], wg = out[1] - out[2], wb = out[2], lb = out[4], lg = out[3] - out[4], ls = 1 - out[0] - out[3];
    const W1 = after(p, 1, v), L1 = after(p, -1, v);
    const mwc = ws * W1 + wg * after(p, 2, v) + wb * after(p, 3, v) + ls * L1 + lg * after(p, -2, v) + lb * after(p, -3, v);
    if (W1 - L1 < 1e-6) return null;
    return 2 * (mwc - L1) / (W1 - L1) - 1;
  }

  // equity of a post-move board (b[1] = mover, not swapped) from mover's view, cubeful (money) or by match score
  function moveEq(bAfter, p, cube, plies) {
    const r = G.evalCubeful(G.swapB(bAfter), [ciFor(cube, 1 - p)], plies, false);
    const out = G.invert(r.out);
    if (MATCH) { const e = emg(out, p, cube.v || 1); if (e !== null) return { eq: e, out }; }
    return { eq: -r.cf[0], out };
  }

  // features for plain-language reasons (from mover's view, board after move, mover = b[1])
  function features(bA) {
    const me = bA[1], op = bA[0];
    let blots = 0, made = [], back = 0, off = 15, opBar = op[24], stack = 0, prime = 0, run = 0, homeMade = 0, anchors = 0, homeBlots = 0;
    for (let i = 0; i < 24; i++) {
      off -= me[i];
      if (me[i] === 1) { blots++; if (i < 6) homeBlots++; }
      if (me[i] >= 2) { made.push(i + 1); run++; prime = Math.max(prime, run); if (i < 6) homeMade++; if (i >= 18) anchors++; } else run = 0;
      if (i >= 18) back += me[i];
      if (i < 12) stack = Math.max(stack, me[i]);
    }
    off -= me[24]; back += me[24];
    let shots = 0;
    const sb = G.swapB(bA);
    if (G.classify(sb) >= G.C.CLASS_CRASHED) shots = Math.round(G.shotsFor(sb) * 36);
    let myPip = 0, opPip = 0; for (let i = 0; i < 25; i++) { myPip += me[i] * (i + 1); opPip += op[i] * (i + 1); }
    return { blots, made, back, off, opBar, shots, myPip, opPip, stack, prime, homeMade, anchors, homeBlots, contact: G.classify(sb) >= G.C.CLASS_CRASHED };
  }
  const ptName = n => n === 7 ? 'bar point' : n === 25 ? 'bar' : `${n}-point`;
  const pcx = x => Math.round(x * 100) + '%';
  // plain-language coaching: what the better move does that the played one doesn't. fp = played, fb = best, op/ob = outcome odds
  function reasons(fp, fb, op, ob) {
    const out = [];
    if (fb.opBar > fp.opBar) out.push(fb.opBar - fp.opBar > 1 ? 'You missed a double hit: the better move sends two checkers back.' : 'You missed a hit. Sending a checker back costs your opponent pips and tempo, and they have to come in before doing anything else.');
    else if (fp.opBar > fb.opBar) out.push(`The hit wasn't worth it here. It leaves you exposed${fp.shots ? ` (${fp.shots} of 36 rolls hit you back)` : ''}, while the better move builds or stays safe.`);
    const newB = fb.made.filter(x => x <= 8 && !fp.made.includes(x)).sort((a, b) => Math.abs(a - 5) - Math.abs(b - 5));
    if (newB.length) out.push(`The better move makes your ${ptName(newB[0])}${newB[0] === 5 ? ', the most valuable point on the board: it blocks escape and is a landing spot for builders' : newB[0] === 4 || newB[0] === 7 ? ', a key blocking point' : ''}.`);
    if (fb.prime >= 4 && fb.prime > fp.prime) out.push(`It builds a ${fb.prime}-point prime. A wall of ${fb.prime} points in a row is very hard for a trapped checker to jump.`);
    if (fp.contact && fp.shots - fb.shots >= 4) out.push(`Your move leaves ${fp.shots} of 36 rolls that hit you (${pcx(fp.shots / 36)}). The better move leaves ${fb.shots}.`);
    else if (fp.contact && fp.blots > fb.blots) out.push(`Your move leaves ${fp.blots} loose checker${fp.blots > 1 ? 's' : ''}; the better move leaves ${fb.blots}.`);
    if (fp.opBar > 0 && fp.homeBlots > fb.homeBlots) out.push('With an opponent on the bar, a loose checker in your home board can be hit as they come in. Cover it or keep it out of reach.');
    if (fb.back < fp.back && fp.contact) out.push('The better move runs a back checker. Leaving them deep in the opponent\'s board risks getting primed and stuck.');
    if (fb.anchors > fp.anchors) out.push('The better move makes an anchor (a point in your opponent\'s home board), a safe base that can\'t be attacked.');
    if (fp.stack >= 6 && fp.stack > fb.stack) out.push(`Piling ${fp.stack} checkers on one point wastes them. Spread out so they can make new points.`);
    if (!fp.contact && fb.off > fp.off) out.push(`In a race, bearing off counts most: the better move takes off ${fb.off - fp.off} more checker${fb.off - fp.off > 1 ? 's' : ''}.`);
    if (op && ob && op[3] - ob[3] >= 0.05) out.push(`It also raises your gammon risk: you lose a double game ${pcx(op[3])} of the time instead of ${pcx(ob[3])}.`);
    else if (op && ob && ob[1] - op[1] >= 0.05) out.push(`The better move wins a gammon (double points) ${pcx(ob[1])} of the time instead of ${pcx(op[1])}.`);
    const lostP = fp.made.length < fb.made.length && !newB.length;
    if (lostP && out.length < 2) out.push('Your move breaks a point you had made.');
    if (!out.length) out.push('The difference is in the structure: the better move keeps more flexible builders and better timing for the rolls that come next.');
    return out.slice(0, 3);
  }

  // Full checker-play analysis for one roll.
  function analyzeMove(s, p, d1, d2, cube, playedState, plies) {
    const b = tan(s, p);
    const ml = G.generateMoves(b, d1, d2);
    if (ml.length === 0) return { forced: true, none: true };
    const playedKey = playedState ? G.keyB(tan(playedState, p)) : null;
    const cands = ml.map(mv => ({ mv, key: G.keyB(mv.b), e0: moveEq(mv.b, p, cube, 0).eq }));
    cands.sort((a, c) => c.e0 - a.e0);
    if (ml.length === 1) {
      const c = cands[0];
      return { forced: true, cands: [{ moves: conv(c.mv.m, p), text: notation(c.mv.m), eq: c.e0 }], played: 0, err: 0, grade: 'forced' };
    }
    // gnubg NORMAL filter for 1-ply: keep up to 8 within 0.16 of the best
    let keep = cands.filter((c, i) => i < 8 && c.e0 >= cands[0].e0 - 0.16);
    const pc = cands.find(c => c.key === playedKey);
    if (pc && !keep.includes(pc)) keep.push(pc);
    for (const c of keep) { const r = moveEq(c.mv.b, p, cube, plies); c.eq = r.eq; c.out = r.out; c.ply = plies; }
    keep.sort((a, c) => c.eq - a.eq);
    const best = keep[0];
    let res = { forced: false, plies, n: ml.length };
    res.cands = keep.slice(0, 6).map(c => ({ moves: conv(c.mv.m, p), text: notation(c.mv.m), eq: c.eq, win: c.out[0] }));
    if (pc) {
      const pi = keep.indexOf(pc);
      res.played = { moves: conv(pc.mv.m, p), text: notation(pc.mv.m), eq: pc.eq, rank: pi + 1 };
      res.best = res.cands[0];
      res.err = Math.max(0, best.eq - pc.eq);
      res.grade = grade(res.err, pi === 0);
      res.played.win = pc.out[0]; res.played.gam = pc.out[3]; res.bestWin = best.out[0];
      if (res.err >= 0.03) res.why = reasons(features(pc.mv.b), features(best.mv.b), pc.out, best.out);
    }
    return res;
  }

  // Cube action for player p before rolling. Returns equities normalized to the current cube.
  function cubeAction(s, p, cube, plies) {
    const b = tan(s, p);
    const ci = G.ciMoney(cube.v, cube.o, p, false), ciD = G.ciMoney(cube.v * 2, 1 - p, p, false);
    const r = G.evalCubeful(b, [ci, ciD], plies, true);
    const ND = r.cf[0], DT = 2 * r.cf[1], DP = 1;
    const dbl = Math.min(DT, DP), best = Math.max(ND, dbl);
    const shouldDouble = dbl > ND, shouldTake = DT < DP;
    let verdict;
    if (shouldDouble) verdict = shouldTake ? 'Double, take' : 'Double, pass';
    else verdict = ND > DP ? (shouldTake ? 'No double (too good), take' : 'Too good to double, play on for a gammon') : (shouldTake ? 'No double, take' : 'No double, pass');
    return { ND, DT, DP, best, shouldDouble, shouldTake, verdict, win: r.out[0], wing: r.out[1] + r.out[2], loseg: r.out[3] + r.out[4], plies };
  }

  // Luck of a roll: equity with this roll minus average over all rolls (0-ply, quick)
  function rollEq(b, p, cube, d1, d2) {
    const nb = G.bestMoveInEval(b, d1, d2);
    return moveEq(nb, p, cube, 0).eq;
  }
  function luck(s, p, cube, d1, d2) {
    const b = tan(s, p); let avg = 0, mine = 0;
    for (let a = 1; a <= 6; a++) for (let c = 1; c <= a; c++) {
      const e = rollEq(b, p, cube, a, c); avg += (a === c ? 1 : 2) * e;
      if ((a === d1 && c === d2) || (a === d2 && c === d1)) mine = e;
    }
    return mine - avg / 36;
  }

  // Analyze a whole game record.
  function analyzeGame(rec, plies, progress) {
    const out = [], acc = [{ err: 0, n: 0, cErr: 0, cN: 0, mErr: 0, mN: 0, luck: 0, counts: { blunder: 0, mistake: 0, inaccuracy: 0 } }, null];
    acc[1] = JSON.parse(JSON.stringify(acc[0]));
    const add = (p, err, kind, g) => {
      const a = acc[p]; a.err += err; a.n++;
      if (kind === 'cube') { a.cErr += err; a.cN++; } else { a.mErr += err; a.mN++; }
      if (a.counts[g] !== undefined) a.counts[g]++;
    };
    MATCH = null;
    rec.forEach((ev, i) => {
      const r = { i, t: ev.t, p: ev.p };
      if (ev.t === 'gamestart' || ev.t === 'ctx') { MATCH = ev.match && ev.match.to > 0 ? ev.match : null; out.push(r); return; }
      // in a match the cube is out of play in the Crawford game, after it (the trailer doubles at once), and once a
      // win at the current cube already takes the doubler to the end of the match
      const cubeLive = p => !MATCH || (!MATCH.crawford && !postCrawford() && (ev.cube.v || 1) < away(p));
      if (ev.t === 'turn') {
        if (ev.couldDouble && cubeLive(ev.p)) {
          const ca = cubeAction(ev.s0, ev.p, ev.cube, plies);
          const err = Math.max(0, ca.best - ca.ND);
          const close = err > 0 || Math.abs(Math.min(ca.DT, ca.DP) - ca.ND) < 0.15; // only count relevant cube decisions
          if (close) { r.cube = Object.assign(ca, { action: 'no double', err, grade: grade(err, err < 0.001) }); add(ev.p, err, 'cube', r.cube.grade); }
        }
        if (!ev.opening || true) {
          r.luck = luck(ev.s0, ev.p, ev.cube, ev.dice[0], ev.dice[1]);
          acc[ev.p].luck += r.luck;
        }
        const ma = analyzeMove(ev.s0, ev.p, ev.dice[0], ev.dice[1], ev.cube, ev.s1, plies);
        r.move = ma;
        if (!ma.forced && ma.played) add(ev.p, ma.err, 'move', ma.grade);
      } else if (ev.t === 'double' && cubeLive(ev.p)) {
        const ca = cubeAction(ev.s0, ev.p, ev.cube, plies);
        const err = Math.max(0, ca.best - Math.min(ca.DT, ca.DP));
        r.cube = Object.assign(ca, { action: 'double', err, grade: grade(err, err < 0.001) });
        add(ev.p, err, 'cube', r.cube.grade);
      } else if (ev.t === 'take' || ev.t === 'drop') {
        const d = 1 - ev.p; // doubler
        const ca = cubeAction(ev.s0, d, ev.cube, plies);
        let takeEq = -ca.DT, dropEq = -ca.DP;
        // by match score when the taker can't use the cube afterwards (a win at the doubled cube ends the match for them);
        // otherwise owning the cube matters and the money analysis is the better guide
        if (MATCH && 2 * (ev.cube.v || 1) >= away(ev.p)) { // dropping gives up the current cube, taking plays on for twice as much
          const v = ev.cube.v || 1;
          const rd = G.evalCubeful(tan(ev.s0, d), [G.ciMoney(1, -1, d, false)], plies, false), od = rd.out;
          const tk = [1 - od[0], od[3], od[4], od[1], od[2]]; // taker's view: win, winG, winBG, loseG, loseBG
          const W1 = after(ev.p, 1, v), L1 = after(ev.p, -1, v);
          if (W1 - L1 > 1e-6) {
            // put both on the taker's scale at the current cube
            const ws = tk[0] - tk[1], wg = tk[1] - tk[2], wb = tk[2], lb = tk[4], lg = tk[3] - tk[4], ls = 1 - tk[0] - tk[3];
            const mT = ws * after(ev.p, 2, v) + wg * after(ev.p, 4, v) + wb * after(ev.p, 6, v) + ls * after(ev.p, -2, v) + lg * after(ev.p, -4, v) + lb * after(ev.p, -6, v);
            takeEq = 2 * (mT - L1) / (W1 - L1) - 1; dropEq = -1;
            ca.shouldTake = takeEq > dropEq; ca.verdict = ca.shouldDouble ? (ca.shouldTake ? 'Double, take' : 'Double, pass') : ca.verdict;
            ca.matchTake = true;
          }
        }
        const bestT = Math.max(takeEq, dropEq);
        const err = Math.max(0, bestT - (ev.t === 'take' ? takeEq : dropEq));
        r.cube = Object.assign(ca, { action: ev.t, err, grade: grade(err, err < 0.001) });
        add(ev.p, err, 'cube', r.cube.grade);
      }
      out.push(r);
      if (progress) progress((i + 1) / rec.length);
    });
    MATCH = null;
    const summary = acc.map(a => {
      const pr = a.n ? 500 * a.err / a.n : 0;
      return { pr, accuracy: Math.round(1500 / (pr + 15)), moveAccuracy: a.mN ? Math.round(1500 / (500 * a.mErr / a.mN + 15)) : null, decisions: a.n, moveErr: a.mN ? 500 * a.mErr / a.mN : 0, cubeErr: a.cN ? 500 * a.cErr / a.cN : 0, cubeN: a.cN, luck: a.luck, counts: a.counts, totalErr: a.err };
    });
    return { events: out, summary, plies };
  }

  // ---- AI ----
  function aiMove(s, p, d1, d2, cube, level) {
    const b = tan(s, p);
    const ml = G.generateMoves(b, d1, d2);
    if (!ml.length) return null;
    if (ml.length === 1) return conv(ml[0].m, p);
    let c = ml.map(mv => ({ mv, e: moveEq(mv.b, p, cube, 0).eq }));
    if (level === 'strong') {
      c.sort((a, d) => d.e - a.e);
      c = c.filter((x, i) => i < 6 && x.e >= c[0].e - 0.12);
      for (const x of c) x.e = moveEq(x.mv.b, p, cube, 1).eq;
    } else { // normal: small noise so it plays like a solid club player
      for (const x of c) x.e += gauss() * 0.02;
    }
    c.sort((a, d) => d.e - a.e);
    return conv(c[0].mv.m, p);
  }
  function aiDouble(s, p, cube, level) {
    const ca = cubeAction(s, p, cube, level === 'strong' ? 1 : 0);
    return level === 'strong' ? ca.shouldDouble : ca.best - ca.ND > -0.02 && ca.shouldDouble || (ca.shouldDouble && Math.random() < 0.9);
  }
  function aiTake(s, doubler, cube, level) {
    const ca = cubeAction(s, doubler, cube, level === 'strong' ? 1 : 0);
    if (level === 'strong') return ca.shouldTake;
    return ca.DT < ca.DP + 0.03 * gauss();
  }
  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  const _met = met;
  return { _met, analyzeMove, cubeAction, luck, analyzeGame, aiMove, aiDouble, aiTake, tan, grade };
})();
if (typeof module !== 'undefined') module.exports = AN;
