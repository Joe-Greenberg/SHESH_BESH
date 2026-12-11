// JavaScript port of the GNU Backgammon evaluator (neural nets, one-sided bearoff database,
// n-ply lookahead, cubeful equities). Ported from bgweb-api (Go port of GNU Backgammon). GPL-3.0.
// Board ("TanBoard"): b[0] = side NOT on roll, b[1] = side on roll. Index 0..23 = that side's
// points 1..24 counted from its own home, 24 = bar.
const GNUBG = (() => {
  'use strict';
  const NUM_OUTPUTS = 5, WIN = 0, WING = 1, WINBG = 2, LOSEG = 3, LOSEBG = 4;
  const CLASS_OVER = 0, CLASS_BEAROFF1 = 6, CLASS_RACE = 8, CLASS_CRASHED = 9, CLASS_CONTACT = 10;
  const CLASS_GOOD = 7; // CLASS_BEAROFF_OS
  const CLASS_PERFECT = 5; // CLASS_BEAROFF_TS

  // ---------- sigmoid (gnubg table approximation) ----------
  const E = new Float64Array(101);
  for (let k = 0; k <= 100; k++) E[k] = Math.exp(k / 10) / 10;
  E[100] = E[99];
  E[99] = Math.exp(9.9) / 10;
  function sigmoid(x) {
    if (x >= 0) {
      if (x < 10) { const x1 = 10 * x, i = x1 | 0; return 1 / (1 + E[i] * ((10 - i) + x1)); }
      return 1 / 19931.370438230298;
    }
    if (x > -10) { const x1 = -10 * x, i = x1 | 0; return 1 - 1 / (1 + E[i] * ((10 - i) + x1)); }
    return 19930.370438230298 / 19931.370438230298;
  }

  // ---------- neural nets ----------
  const nets = {};
  function loadWeights(buf) {
    const dv = new DataView(buf); let o = 0;
    for (const nm of ['contact', 'race', 'crashed', 'pcontact', 'pcrashed', 'prace']) {
      const ci = dv.getInt32(o, true), ch = dv.getInt32(o + 4, true), co = dv.getInt32(o + 8, true);
      const bh = dv.getFloat32(o + 12, true), bo = dv.getFloat32(o + 16, true); o += 20;
      const n = ci * ch + ch * co + ch + co;
      const all = new Float32Array(buf.slice(o, o + n * 4)); o += n * 4;
      let p = 0;
      const hw = all.subarray(p, p += ci * ch), ow = all.subarray(p, p += ch * co);
      const ht = all.subarray(p, p += ch), ot = all.subarray(p, p += co);
      nets[nm] = { ci, ch, co, bh, bo, hw, ow, ht, ot, ar: new Float64Array(ch) };
    }
  }
  function nnEval(nn, inp, out) {
    const H = nn.ch, ar = nn.ar, hw = nn.hw;
    for (let j = 0; j < H; j++) ar[j] = nn.ht[j];
    for (let i = 0; i < nn.ci; i++) {
      const x = inp[i]; if (x === 0) continue;
      const base = i * H;
      if (x === 1) for (let j = 0; j < H; j++) ar[j] += hw[base + j];
      else for (let j = 0; j < H; j++) ar[j] += hw[base + j] * x;
    }
    for (let j = 0; j < H; j++) ar[j] = sigmoid(-nn.bh * ar[j]);
    for (let o = 0; o < nn.co; o++) {
      let r = nn.ot[o]; const b = o * H;
      for (let j = 0; j < H; j++) r += ar[j] * nn.ow[b + j];
      out[o] = sigmoid(-nn.bo * r);
    }
  }

  // ---------- combinatorics / bearoff ----------
  const COMB = [];
  for (let i = 0; i < 40; i++) { COMB.push(new Array(25).fill(0)); COMB[i][0] = i + 1; }
  for (let i = 1; i < 40; i++) for (let j = 1; j < 25; j++) COMB[i][j] = COMB[i - 1][j - 1] + COMB[i - 1][j];
  const combination = (n, r) => COMB[n - 1][r - 1];
  function positionF(fBits, n, r) {
    if (n === r) return 0;
    return (fBits & (1 << (n - 1))) ? combination(n - 1, r) + positionF(fBits, n - 1, r - 1) : positionF(fBits, n - 1, r);
  }
  function positionBearoff(b, nPoints, nChequers) {
    let j = nPoints - 1;
    for (let i = 0; i < nPoints; i++) j += b[i];
    let fBits = 1 << j;
    for (let i = 0; i < nPoints - 1; i++) { j -= b[i] + 1; fBits |= (1 << j); }
    return positionF(fBits, nChequers + nPoints, nPoints);
  }
  let BO = null; // one-sided db bytes
  const BO_NPOS = combination(21, 6);
  function loadBearoff(buf) {
    BO = new Uint8Array(buf);
    const hdr = String.fromCharCode(...BO.slice(0, 20));
    if (!hdr.startsWith('gnubg-OS-06-15-1-1-0')) throw new Error('unexpected bearoff db ' + hdr);
  }
  function boDist(id, prob, gprob) { // fills Float64Array(32) x2 with probabilities
    const e = 40 + id * 8;
    const iOffset = BO[e] | (BO[e + 1] << 8) | (BO[e + 2] << 16) | (BO[e + 3] << 24);
    const nz = BO[e + 4], ioff = BO[e + 5], nzg = BO[e + 6], ioffg = BO[e + 7];
    let p = 40 + BO_NPOS * 8 + 2 * iOffset;
    prob.fill(0); if (gprob) gprob.fill(0);
    for (let j = 0; j < nz; j++, p += 2) prob[ioff + j] = (BO[p] | (BO[p + 1] << 8)) / 65535;
    if (gprob) for (let j = 0; j < nzg; j++, p += 2) gprob[ioffg + j] = (BO[p] | (BO[p + 1] << 8)) / 65535;
  }
  function boDistRaw(id) {
    const e = 40 + id * 8;
    const iOffset = BO[e] | (BO[e + 1] << 8) | (BO[e + 2] << 16) | (BO[e + 3] << 24);
    const nz = BO[e + 4], ioff = BO[e + 5];
    let p = 40 + BO_NPOS * 8 + 2 * iOffset; const aus = new Array(32).fill(0);
    for (let j = 0; j < nz; j++, p += 2) aus[ioff + j] = BO[p] | (BO[p + 1] << 8);
    return aus;
  }
  function maxTurns(id) { const a = boDistRaw(id); for (let i = 31; i >= 0; i--) if (a[i] > 0) return i; return -1; }
  const _pa = [new Float64Array(32), new Float64Array(32)], _pg = [new Float64Array(32), new Float64Array(32)];
  function bearoffEvalOneSided(b, out) {
    for (let i = 0; i < 2; i++) boDist(positionBearoff(b[i], 6, 15), _pa[i], _pg[i]);
    let r = 0;
    for (let i = 0; i < 32; i++) for (let j = i; j < 32; j++) r += _pa[1][i] * _pa[0][j];
    out[WIN] = r;
    let on0 = 0, on1 = 0; for (let j = 0; j < 25; j++) { on0 += b[0][j]; on1 += b[1][j]; }
    if (on0 === 15 || on1 === 15) {
      r = 0; for (let i = 0; i < 32; i++) for (let j = i; j < 32; j++) r += _pa[1][i] * _pg[0][j];
      out[WING] = r;
      r = 0; for (let i = 0; i < 32; i++) for (let j = i + 1; j < 32; j++) r += _pa[0][i] * _pg[1][j];
      out[LOSEG] = r;
    } else { out[WING] = 0; out[LOSEG] = 0; }
    out[WINBG] = 0; out[LOSEBG] = 0;
  }

  // ---------- classification ----------
  function isBearoff(b) {
    let nOppBack, nBack;
    for (nOppBack = 24; nOppBack > 0; nOppBack--) if (b[0][nOppBack]) break;
    for (nBack = 24; nBack > 0; nBack--) if (b[1][nBack]) break;
    if (!b[0][nOppBack] || !b[1][nBack]) return false;
    if (nBack + nOppBack > 22) return false;
    return nBack < 6 && nOppBack < 6;
  }
  function classify(b) {
    let nOppBack, nBack;
    for (nOppBack = 24; nOppBack >= 0; nOppBack--) if (b[0][nOppBack]) break;
    for (nBack = 24; nBack >= 0; nBack--) if (b[1][nBack]) break;
    if (nBack < 0 || nOppBack < 0) return CLASS_OVER;
    if (nBack + nOppBack > 22) {
      const N = 6;
      for (let side = 0; side < 2; side++) {
        const bd = b[side]; let tot = 0;
        for (let i = 0; i < 25; i++) tot += bd[i];
        if (tot <= N) return CLASS_CRASHED;
        if (bd[0] > 1) {
          if (tot <= N + bd[0]) return CLASS_CRASHED;
          if (1 + tot - (bd[0] + bd[1]) <= N && bd[1] > 1) return CLASS_CRASHED;
        } else if (tot <= N + (bd[1] - 1)) return CLASS_CRASHED;
      }
      return CLASS_CONTACT;
    }
    if (isBearoff(b)) return CLASS_BEAROFF1;
    return CLASS_RACE;
  }

  // ---------- inputs ----------
  const INPV = [[0, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  for (let n = 4; n < 16; n++) INPV.push([0, 0, 1, (n - 3) / 2]);
  const INPVB = [[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [1, 1, 1, 0]];
  for (let n = 4; n < 16; n++) INPVB.push([1, 1, 1, (n - 3) / 2]);
  function baseInputs(b, inp) {
    for (let j = 0; j < 2; j++) {
      const o = j * 100, bd = b[j];
      for (let i = 0; i < 24; i++) { const v = INPV[bd[i]]; inp[o + i * 4] = v[0]; inp[o + i * 4 + 1] = v[1]; inp[o + i * 4 + 2] = v[2]; inp[o + i * 4 + 3] = v[3]; }
      const v = INPVB[bd[24]]; inp[o + 96] = v[0]; inp[o + 97] = v[1]; inp[o + 98] = v[2]; inp[o + 99] = v[3];
    }
  }
  function raceInputs(b, inp) {
    for (let side = 0; side < 2; side++) {
      const bd = b[side], o = side * 107; let menOff = 15;
      for (let i = 0; i < 23; i++) {
        const nc = bd[i], k = o + i * 4; menOff -= nc;
        inp[k] = nc === 1 ? 1 : 0; inp[k + 1] = nc === 2 ? 1 : 0; inp[k + 2] = nc >= 3 ? 1 : 0; inp[k + 3] = nc > 3 ? (nc - 3) / 2 : 0;
      }
      for (let k = 0; k < 14; k++) inp[o + 92 + k] = menOff === k + 1 ? 1 : 0;
      let nCross = 0;
      for (let k = 1; k < 4; k++) for (let i = 6 * k; i < 6 * k + 6; i++) if (bd[i] > 0) nCross += bd[i] * k;
      inp[o + 106] = nCross / 10;
    }
  }
  function menOffNonCrashed(bd, inp, o) {
    let m = 15; for (let i = 0; i < 25; i++) m -= bd[i];
    if (m <= 2) { inp[o] = m > 0 ? m / 3 : 0; inp[o + 1] = 0; inp[o + 2] = 0; }
    else if (m <= 5) { inp[o] = 1; inp[o + 1] = (m - 3) / 3; inp[o + 2] = 0; }
    else { inp[o] = 1; inp[o + 1] = 1; inp[o + 2] = (m - 6) / 3; }
  }
  function menOffAll(bd, inp, o) {
    let m = 15; for (let i = 0; i < 25; i++) m -= bd[i];
    if (m <= 5) { inp[o] = m > 0 ? m / 5 : 0; inp[o + 1] = 0; inp[o + 2] = 0; }
    else if (m <= 10) { inp[o] = 1; inp[o + 1] = (m - 5) / 5; inp[o + 2] = 0; }
    else { inp[o] = 1; inp[o + 1] = 1; inp[o + 2] = (m - 10) / 5; }
  }
  const I_OFF1 = 0, I_BREAK_CONTACT = 3, I_BACK_CHEQUER = 4, I_BACK_ANCHOR = 5, I_FORWARD_ANCHOR = 6, I_PIPLOSS = 7,
    I_P1 = 8, I_P2 = 9, I_BACKESCAPES = 10, I_ACONTAIN = 11, I_ACONTAIN2 = 12, I_CONTAIN = 13, I_CONTAIN2 = 14,
    I_MOBILITY = 15, I_MOMENT2 = 16, I_ENTER = 17, I_ENTER2 = 18, I_TIMING = 19, I_BACKBONE = 20, I_BACKG = 21,
    I_BACKG1 = 22, I_FREEPIP = 23, I_BACKRESCAPES = 24;

  const anEscapes = new Int32Array(0x1000), anEscapes1 = new Int32Array(0x1000);
  for (let i = 0; i < 0x1000; i++) {
    let c = 0;
    for (let n0 = 0; n0 <= 5; n0++) for (let n1 = 0; n1 <= n0; n1++)
      if ((i & (1 << (n0 + n1 + 1))) === 0 && !((i & (1 << n0)) && (i & (1 << n1)))) c += n0 === n1 ? 1 : 2;
    anEscapes[i] = c;
  }
  for (let i = 1; i < 0x1000; i++) {
    let c = 0, low = 0;
    while ((i & (1 << low)) === 0) low++;
    for (let n0 = 0; n0 <= 5; n0++) for (let n1 = 0; n1 <= n0; n1++)
      if (n0 + n1 + 1 > low && !(i & (1 << (n0 + n1 + 1))) && !((i & (1 << n0)) && (i & (1 << n1)))) c += n0 === n1 ? 1 : 2;
    anEscapes1[i] = c;
  }
  function escapesAf(bd, n) { const m = n < 12 ? n : 12; let af = 0; for (let i = 0; i < m; i++) af |= (bd[24 + i - n] >= 2 ? 1 : 0) << i; return af; }
  const escapes = (bd, n) => anEscapes[escapesAf(bd, n)];
  const escapes1 = (bd, n) => anEscapes1[escapesAf(bd, n)];
  const msb32 = n => 31 - Math.clz32(n);

  const aanCombination = [[0, -1, -1, -1, -1], [1, 2, -1, -1, -1], [3, 4, 5, -1, -1], [6, 7, 8, 9, -1], [10, 11, 12, -1, -1], [13, 14, 15, 16, 17], [18, 19, 20, -1, -1], [21, 22, 23, 24, -1], [25, 26, 27, -1, -1], [28, 29, -1, -1, -1], [30, -1, -1, -1, -1], [31, 32, 33, -1, -1], [-1, -1, -1, -1, -1], [-1, -1, -1, -1, -1], [34, -1, -1, -1, -1], [35, -1, -1, -1, -1], [-1, -1, -1, -1, -1], [36, -1, -1, -1, -1], [-1, -1, -1, -1, -1], [37, -1, -1, -1, -1], [-1, -1, -1, -1, -1], [-1, -1, -1, -1, -1], [-1, -1, -1, -1, -1], [38, -1, -1, -1, -1]];
  // [fAll, [intermediates], nFaces, nPips]
  const aInter = [[1, [0, 0, 0], 1, 1], [1, [0, 0, 0], 1, 2], [1, [1, 0, 0], 2, 2], [1, [0, 0, 0], 1, 3], [0, [1, 2, 0], 2, 3], [1, [1, 2, 0], 3, 3], [1, [0, 0, 0], 1, 4], [0, [1, 3, 0], 2, 4], [1, [2, 0, 0], 2, 4], [1, [1, 2, 3], 4, 4], [1, [0, 0, 0], 1, 5], [0, [1, 4, 0], 2, 5], [0, [2, 3, 0], 2, 5], [1, [0, 0, 0], 1, 6], [0, [1, 5, 0], 2, 6], [0, [2, 4, 0], 2, 6], [1, [3, 0, 0], 2, 6], [1, [2, 4, 0], 3, 6], [0, [1, 6, 0], 2, 7], [0, [2, 5, 0], 2, 7], [0, [3, 4, 0], 2, 7], [0, [2, 6, 0], 2, 8], [0, [3, 5, 0], 2, 8], [1, [4, 0, 0], 2, 8], [1, [2, 4, 6], 4, 8], [0, [3, 6, 0], 2, 9], [0, [4, 5, 0], 2, 9], [1, [3, 6, 0], 3, 9], [0, [4, 6, 0], 2, 10], [1, [5, 0, 0], 2, 10], [0, [5, 6, 0], 2, 11], [1, [6, 0, 0], 2, 12], [1, [4, 8, 0], 3, 12], [1, [3, 6, 9], 4, 12], [1, [5, 10, 0], 3, 15], [1, [4, 8, 12], 4, 16], [1, [6, 12, 0], 3, 18], [1, [5, 10, 15], 4, 20], [1, [6, 12, 18], 4, 24]];
  const aaRoll = [[0, 2, 5, 9], [1, 8, 17, 24], [3, 16, 27, 33], [6, 23, 32, 35], [10, 29, 34, 37], [13, 31, 36, 38], [0, 1, 4, -1], [0, 3, 7, -1], [1, 3, 12, -1], [0, 6, 11, -1], [1, 6, 15, -1], [3, 6, 20, -1], [0, 10, 14, -1], [1, 10, 19, -1], [3, 10, 22, -1], [6, 10, 26, -1], [0, 13, 18, -1], [1, 13, 21, -1], [3, 13, 25, -1], [6, 13, 28, -1], [10, 13, 30, -1]];
  const BACKBONE_AC = [11, 11, 11, 11, 11, 11, 11, 6, 5, 4, 3, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const aHit = new Int32Array(39), rCh = new Int32Array(21), rPip = new Int32Array(21);

  function halfInputs(B, O, inp, o) {
    let nOppBack;
    for (nOppBack = 24; nOppBack >= 0; nOppBack--) if (O[nOppBack] > 0) break;
    nOppBack = 23 - nOppBack;
    {
      let np = 0;
      for (let i = nOppBack + 1; i < 25; i++) if (B[i] > 0) np += (i + 1 - nOppBack) * B[i];
      inp[o + I_BREAK_CONTACT] = np / (15 + 152);
    }
    {
      let p = 0;
      for (let i = 0; i < nOppBack; i++) if (B[i] > 0) p += (i + 1) * B[i];
      inp[o + I_FREEPIP] = p / 100;
    }
    {
      let t = 0, no = 0, i;
      const m = nOppBack >= 11 ? nOppBack : 11;
      t += 24 * B[24]; no += B[24];
      for (i = 23; i > m; i--) if (B[i] > 0 && B[i] !== 2) { const ns = B[i] > 2 ? B[i] - 2 : 1; no += ns; t += i * ns; }
      for (; i >= 6; i--) if (B[i] > 0) { no += B[i]; t += i * B[i]; }
      for (i = 5; i >= 0; i--) {
        if (B[i] > 2) { t += i * (B[i] - 2); no += B[i] - 2; }
        else if (B[i] < 2) { const nm = 2 - B[i]; if (no >= nm) { t -= i * nm; no -= nm; } }
      }
      inp[o + I_TIMING] = t / 100;
    }
    {
      let nBack, i, j, n;
      for (nBack = 24; nBack >= 0; nBack--) if (B[nBack] > 0) break;
      inp[o + I_BACK_CHEQUER] = nBack / 24;
      for (i = nBack === 24 ? 23 : nBack; i >= 0; i--) if (B[i] >= 2) break;
      inp[o + I_BACK_ANCHOR] = i / 24;
      n = 0;
      for (j = 18; j <= i; j++) if (B[j] >= 2) { n = 24 - j; break; }
      if (n === 0) for (j = 17; j >= 12; j--) if (B[j] >= 2) { n = 24 - j; break; }
      inp[o + I_FORWARD_ANCHOR] = n === 0 ? 2 : n / 6;
    }
    let nBoard = 0;
    for (let i = 0; i < 6; i++) if (B[i] > 0) nBoard++;
    aHit.fill(0);
    for (let i = nBoard > 2 ? 23 : 21; i >= 0; i--) {
      if (O[i] !== 1) continue;
      for (let j = 24 - i; j < 25; j++) {
        if (!(B[j] > 0 && !(j < 6 && B[j] === 2))) continue;
        const combo = aanCombination[j - 24 + i];
        for (let n = 0; n < 5; n++) {
          const ci = combo[n]; if (ci === -1) break;
          const pi = aInter[ci]; let ok = true;
          if (pi[0] > 0) {
            if (pi[2] > 1) for (let k = 0; k < 3 && pi[1][k] > 0; k++) if (O[i - pi[1][k]] > 1) { ok = false; break; }
          } else if (O[i - pi[1][0]] > 1 && O[i - pi[1][1]] > 1) ok = false;
          if (ok) aHit[ci] |= 1 << j;
        }
      }
    }
    rCh.fill(0); rPip.fill(0);
    if (B[24] === 0) {
      for (let i = 0; i < 21; i++) {
        let n = -1;
        for (let j = 0; j < 4; j++) {
          const r = aaRoll[i][j]; if (r < 0) break;
          if (aHit[r] === 0) continue;
          const pi = aInter[r];
          if (pi[2] === 1) {
            const k = msb32(aHit[r]);
            if (n !== k || B[k] > 1) rCh[i]++;
            n = k;
            if (k - pi[3] + 1 > rPip[i]) rPip[i] = k - pi[3] + 1;
            if (aaRoll[i][3] >= 0 && (aHit[r] & ~(1 << k)) > 0) rCh[i]++;
          } else {
            if (rCh[i] === 0) rCh[i] = 1;
            const k = msb32(aHit[r]);
            if (k - pi[3] + 1 > rPip[i]) rPip[i] = k - pi[3] + 1;
            for (let l = 0; l < 3 && pi[1][l] > 0; l++) if (O[23 - k + pi[1][l]] === 1) { rCh[i]++; break; }
          }
        }
      }
    } else if (B[24] === 1) {
      for (let i = 0; i < 21; i++) {
        let n = 0;
        for (let j = 0; j < 4; j++) {
          const r = aaRoll[i][j]; if (r < 0) break;
          if (aHit[r] === 0) continue;
          const pi = aInter[r];
          if (pi[2] === 1) {
            for (let k = msb32(aHit[r]); k > 0; k--) {
              if (!(aHit[r] & (1 << k))) continue;
              if (n > 0 && k !== 24) break;
              if (k !== 24) {
                const npip = aInter[aaRoll[i][1 - j]][3];
                if (O[npip - 1] > 1) break;
                n = 1;
              }
              rCh[i]++;
              if (k - pi[3] + 1 > rPip[i]) rPip[i] = k - pi[3] + 1;
            }
          } else {
            if ((aHit[r] & (1 << 24)) === 0) continue;
            if (rCh[i] === 0) rCh[i] = 1;
            if (25 - pi[3] > rPip[i]) rPip[i] = 25 - pi[3];
            for (let k = 0; k < 3 && pi[1][k] > 0; k++) if (O[pi[1][k] + 1] === 1) { rCh[i]++; break; }
          }
        }
      }
    } else {
      for (let i = 0; i < 21; i++) for (let j = 0; j < 2; j++) {
        const r = aaRoll[i][j];
        if ((aHit[r] & (1 << 24)) === 0) continue;
        const pi = aInter[r];
        if (pi[2] !== 1) continue;
        rCh[i]++;
        if (25 - pi[3] > rPip[i]) rPip[i] = 25 - pi[3];
      }
    }
    {
      let np = 0, n1 = 0, n2 = 0, i;
      for (i = 0; i < 6; i++) { np += rPip[i]; if (rCh[i] > 0) { n1++; if (rCh[i] > 1) n2++; } }
      for (; i < 21; i++) { np += rPip[i] * 2; if (rCh[i] > 0) { n1 += 2; if (rCh[i] > 1) n2 += 2; } }
      inp[o + I_PIPLOSS] = np / (12 * 36);
      inp[o + I_P1] = n1 / 36; inp[o + I_P2] = n2 / 36;
    }
    inp[o + I_BACKESCAPES] = escapes(B, 23 - nOppBack) / 36;
    inp[o + I_BACKRESCAPES] = escapes1(B, 23 - nOppBack) / 36;
    let n = 36, i = 15, j, k;
    for (; i < 24 - nOppBack; i++) if ((j = escapes(B, i)) < n) n = j;
    inp[o + I_ACONTAIN] = (36 - n) / 36;
    inp[o + I_ACONTAIN2] = inp[o + I_ACONTAIN] * inp[o + I_ACONTAIN];
    if (nOppBack < 0) { i = 15; n = 36; }
    for (; i < 24; i++) if ((j = escapes(B, i)) < n) n = j;
    inp[o + I_CONTAIN] = (36 - n) / 36;
    inp[o + I_CONTAIN2] = inp[o + I_CONTAIN] * inp[o + I_CONTAIN];
    n = 0;
    for (i = 6; i < 25; i++) if (B[i] > 0) n += (i - 5) * B[i] * escapes(O, i);
    inp[o + I_MOBILITY] = n / 3600;
    j = 0; n = 0;
    for (i = 0; i < 25; i++) if (B[i] > 0) { j += B[i]; n += i * B[i]; }
    n = Math.trunc((n + j - 1) / j);
    j = 0; k = 0;
    for (i = n + 1; i < 25; i++) if (B[i] > 0) { j += B[i]; k += B[i] * (i - n) * (i - n); }
    if (j > 0) k = Math.trunc((k + j - 1) / j);
    inp[o + I_MOMENT2] = k / 400;
    if (B[24] > 0) {
      let loss = 0; const two = B[24] > 1;
      for (i = 0; i < 6; i++) {
        if (O[i] > 1) {
          loss += 4 * (i + 1);
          for (j = i + 1; j < 6; j++) { if (O[j] > 1) loss += 2 * (i + j + 2); else if (two) loss += 2 * (i + 1); }
        } else if (two) for (j = i + 1; j < 6; j++) if (O[j] > 1) loss += 2 * (j + 1);
      }
      inp[o + I_ENTER] = loss / (36 * (49 / 6));
    } else inp[o + I_ENTER] = 0;
    n = 0; for (i = 0; i < 6; i++) if (O[i] > 1) n++;
    inp[o + I_ENTER2] = (36 - (n - 6) * (n - 6)) / 36;
    {
      let pa = -1, w = 0, tot = 0;
      for (let np = 23; np > 0; np--) {
        if (B[np] >= 2) {
          if (pa === -1) { pa = np; continue; }
          const d = pa - np; w += BACKBONE_AC[d] * B[pa]; tot += B[pa];
        }
      }
      inp[o + I_BACKBONE] = tot > 0 ? 1 - w / (tot * 11) : 0;
    }
    {
      let nAc = 0; for (i = 18; i < 24; i++) if (B[i] > 1) nAc++;
      inp[o + I_BACKG] = 0; inp[o + I_BACKG1] = 0;
      if (nAc >= 1) {
        let tot = 0; for (i = 18; i < 25; i++) tot += B[i];
        if (nAc > 1) inp[o + I_BACKG] = (tot - 3) / 4;
        else inp[o + I_BACKG1] = tot / 8;
      }
    }
  }
  const cInp = new Float64Array(250), rInp = new Float64Array(214), pInp = new Float64Array(200);
  function contactInputs(b) {
    baseInputs(b, cInp);
    menOffNonCrashed(b[0], cInp, 200 + I_OFF1); halfInputs(b[1], b[0], cInp, 200);
    menOffNonCrashed(b[1], cInp, 225 + I_OFF1); halfInputs(b[0], b[1], cInp, 225);
    return cInp;
  }
  function crashedInputs(b) {
    baseInputs(b, cInp);
    menOffAll(b[1], cInp, 200 + I_OFF1); halfInputs(b[1], b[0], cInp, 200);
    menOffAll(b[0], cInp, 225 + I_OFF1); halfInputs(b[0], b[1], cInp, 225);
    return cInp;
  }

  // ---------- static evaluation ----------
  function evalOver(b, out) {
    let i, c;
    for (i = 0; i < 25; i++) if (b[0][i] > 0) break;
    if (i === 25) {
      out[WIN] = 0; out[WING] = 0; out[WINBG] = 0;
      for (i = 0, c = 0; i < 25; i++) c += b[1][i];
      if (c === 15) {
        out[LOSEG] = 1;
        for (i = 18; i < 25; i++) if (b[1][i] > 0) { out[LOSEBG] = 1; return; }
        out[LOSEBG] = 0; return;
      }
      out[LOSEG] = 0; out[LOSEBG] = 0; return;
    }
    for (i = 0; i < 25; i++) if (b[1][i] > 0) break;
    if (i === 25) {
      out[WIN] = 1; out[LOSEG] = 0; out[LOSEBG] = 0;
      for (i = 0, c = 0; i < 25; i++) c += b[0][i];
      if (c === 15) {
        out[WING] = 1;
        for (i = 18; i < 25; i++) if (b[0][i] > 0) { out[WINBG] = 1; return; }
        out[WINBG] = 0; return;
      }
      out[WING] = 0; out[WINBG] = 0;
    }
  }
  function sanityCheck(b, out) {
    const ac = [0, 0], anBack = [0, 0], anCross = [0, 0], anGC = [1, 1], anMax = [0, 0];
    for (let j = 0; j < 2; j++) {
      let nciq = 0;
      for (let i = 0; i < 6; i++) if (b[j][i] > 0) { anBack[j] = i; nciq += b[j][i]; }
      ac[j] = nciq; anCross[j] = nciq;
      nciq = 0; for (let i = 6; i < 12; i++) if (b[j][i] > 0) { anBack[j] = i; nciq += b[j][i]; }
      ac[j] += nciq; anCross[j] += 2 * nciq; anGC[j] += nciq;
      nciq = 0; for (let i = 12; i < 18; i++) if (b[j][i] > 0) { anBack[j] = i; nciq += b[j][i]; }
      ac[j] += nciq; anCross[j] += 3 * nciq; anGC[j] += 2 * nciq;
      nciq = 0; for (let i = 18; i < 24; i++) if (b[j][i] > 0) { anBack[j] = i; nciq += b[j][i]; }
      ac[j] += nciq; anCross[j] += 4 * nciq; anGC[j] += 3 * nciq;
      if (b[j][24] > 0) { anBack[j] = 24; ac[j] += b[j][24]; anCross[j] += 5 * b[j][24]; anGC[j] += 4 * b[j][24]; }
    }
    const fContact = anBack[0] + anBack[1] >= 24;
    if (!fContact) {
      for (let i = 0; i < 2; i++) anMax[i] = anBack[i] < 6 ? maxTurns(positionBearoff(b[i], 6, 15)) : anCross[i] * 2;
      if (anMax[1] === 0) anMax[1] = 1;
    }
    if (!fContact && anCross[0] > 4 * (anMax[1] - 1)) out[WIN] = 1;
    if (ac[0] < 15) { out[WING] = 0; out[WINBG] = 0; }
    else if (!fContact) {
      if (anCross[1] > 8 * anGC[0]) out[WING] = 0;
      else if (anGC[0] > 4 * (anMax[1] - 1)) out[WING] = 1;
      if (anBack[0] < 18) out[WINBG] = 0;
    }
    if (!fContact && anCross[1] > 4 * anMax[0]) out[WIN] = 0;
    if (ac[1] < 15) { out[LOSEG] = 0; out[LOSEBG] = 0; }
    else if (!fContact) {
      if (anCross[0] > 8 * anGC[1] - 4) out[LOSEG] = 0;
      else if (anGC[1] > 4 * anMax[0]) out[LOSEG] = 1;
      if (anBack[1] < 18) out[LOSEBG] = 0;
    }
    if (out[WING] > out[WIN]) out[WING] = out[WIN];
    const lose = 1 - out[WIN];
    if (out[LOSEG] > lose) out[LOSEG] = lose;
    if (out[WINBG] > out[WING]) out[WINBG] = out[WING];
    if (out[LOSEBG] > out[LOSEG]) out[LOSEBG] = out[LOSEG];
    if (fContact) for (let i = WING; i < NUM_OUTPUTS; i++) if (out[i] < 1e-4) out[i] = 0;
  }
  function staticEval(b, out, pc) {
    if (pc === undefined) pc = classify(b);
    switch (pc) {
      case CLASS_OVER: evalOver(b, out); break;
      case CLASS_BEAROFF1: bearoffEvalOneSided(b, out); break;
      case CLASS_RACE: raceInputs(b, rInp); nnEval(nets.race, rInp, out); break;
      case CLASS_CRASHED: nnEval(nets.crashed, crashedInputs(b), out); break;
      default: nnEval(nets.contact, contactInputs(b), out);
    }
    if (pc > CLASS_GOOD) sanityCheck(b, out);
    return out;
  }

  // ---------- board helpers & move generation ----------
  const cloneB = b => [b[0].slice(), b[1].slice()];
  const swapB = b => [b[1], b[0]];
  const keyB = b => b[0].join(',') + '|' + b[1].join(',');
  function legalMove(b, iSrc, n) {
    const iDest = iSrc - n;
    if (iDest >= 0) return b[0][23 - iDest] < 2;
    let nBack; for (nBack = 24; nBack > 0; nBack--) if (b[1][nBack] > 0) break;
    return nBack <= 5 && (iSrc === nBack || iDest === -1);
  }
  function applySub(b, iSrc, n) {
    const iDest = iSrc - n;
    b[1][iSrc]--;
    if (iDest < 0) return;
    if (b[0][23 - iDest] > 0) { b[1][iDest] = 1; b[0][23 - iDest] = 0; b[0][24]++; }
    else b[1][iDest]++;
  }
  // Returns [{b, m:[[from,to],...]}] for side b[1]; boards NOT swapped.
  function generateMoves(b, d0, d1) {
    const roll = d0 === d1 ? [d0, d0, d0, d0] : [d0, d1];
    const list = new Map(); let maxM = 0, maxP = 0;
    const moves = [];
    function save(bd, cm, cp) {
      if (cm < maxM || cp < maxP) return;
      if (cm > maxM || cp > maxP) list.clear();
      maxM = cm; maxP = cp;
      const k = keyB(bd);
      if (!list.has(k)) list.set(k, { b: bd, m: moves.slice(0, cm) });
    }
    function sub(r, depth, iPip, cPip, bd) {
      if (depth >= r.length) return true;
      const n = r[depth];
      if (bd[1][24] > 0) {
        if (bd[0][n - 1] >= 2) return true;
        const nb = cloneB(bd); applySub(nb, 24, n); moves[depth] = [24, 24 - n];
        if (sub(r, depth + 1, 23, cPip + n, nb)) save(nb, depth + 1, cPip + n);
        return false;
      }
      let used = false;
      for (let i = iPip; i >= 0; i--) {
        if (bd[1][i] > 0 && legalMove(bd, i, n)) {
          const nb = cloneB(bd); applySub(nb, i, n); moves[depth] = [i, i - n];
          if (sub(r, depth + 1, d0 === d1 ? i : 23, cPip + n, nb)) save(nb, depth + 1, cPip + n);
          used = true;
        }
      }
      return !used;
    }
    sub(roll, 0, 23, 0, b);
    if (d0 !== d1) sub([d1, d0], 0, 23, 0, b);
    return [...list.values()];
  }

  // ---------- cube info ----------
  // ci: {nCube, fCubeOwner, fMove, nMatchTo:0, gp:[...4]}
  function ciMoney(nCube, owner, fMove, jacoby) {
    const gp = jacoby && owner === -1 ? 0 : 1; // gnubg: Jacoby applies with centered cube (see note)
    return { nCube, fCubeOwner: owner, fMove, nMatchTo: 0, gp: [gp, gp, gp, gp], jacoby: !!jacoby };
  }
  function utility(ar, ci) {
    return ar[WIN] * 2 - 1 + (ar[WING] - ar[LOSEG]) * ci.gp[0] + (ar[WINBG] - ar[LOSEBG]) * ci.gp[1];
  }
  function utilityME(ar) { return ar[WIN] * 2 - 1 + (ar[WING] - ar[LOSEG]) + (ar[WINBG] - ar[LOSEBG]); }
  function invert(ar) {
    const o = new Float64Array(5);
    o[WIN] = 1 - ar[WIN]; o[WING] = ar[LOSEG]; o[LOSEG] = ar[WING]; o[WINBG] = ar[LOSEBG]; o[LOSEBG] = ar[WINBG];
    return o;
  }

  // ---------- n-ply cubeless evaluation ----------
  const cache = new Map(); let cacheHits = 0;
  function cacheGet(k) { const v = cache.get(k); if (v) cacheHits++; return v; }
  function cachePut(k, v) { if (cache.size > 200000) cache.clear(); cache.set(k, v); }

  // best move for side on roll b[1] (b NOT swapped) using pruning nets, as gnubg's FindBestMoveInEval
  function bestMoveInEval(b, d0, d1) {
    const ml = generateMoves(b, d0, d1);
    if (!ml.length) return b;
    if (ml.length === 1) return ml[0].b;
    const prune = 5 + Math.floor(Math.log2(ml.length));
    const score0 = mv => { const o = eval0(swapB(mv.b)); return -utilityME(o); };
    if (ml.length <= prune) {
      let best = null, bs = -1e9;
      for (const mv of ml) { const s = score0(mv); if (s > bs) { bs = s; best = mv; } }
      return best.b;
    }
    let evalClass = -1, ok = true;
    const scored = [];
    for (let i = 0; i < ml.length; i++) {
      const sb = swapB(ml[i].b), pc = classify(sb);
      if (i === 0) { if (pc < CLASS_RACE) { ok = false; break; } evalClass = pc; }
      else if (pc !== evalClass) { ok = false; break; }
      const k = 'p' + keyB(sb);
      let o = cacheGet(k);
      if (!o) {
        baseInputs(sb, pInp); o = new Float64Array(5);
        nnEval(pc === CLASS_RACE ? nets.prace : pc === CLASS_CRASHED ? nets.pcrashed : nets.pcontact, pInp, o);
        sanityCheck(sb, o); cachePut(k, o);
      }
      scored.push({ mv: ml[i], s: utilityME(o) }); // opponent's view: lower is better for us
    }
    let cand;
    if (ok) { scored.sort((a, c) => a.s - c.s); cand = scored.slice(0, prune).map(x => x.mv); }
    else cand = ml;
    let best = null, bs = -1e9;
    for (const mv of cand) { const s = score0(mv); if (s > bs) { bs = s; best = mv; } }
    return best.b;
  }

  function eval0(b) {
    const k = '0' + keyB(b);
    let o = cacheGet(k); if (o) return o;
    o = staticEval(b, new Float64Array(5));
    cachePut(k, o); return o;
  }
  // cubeless evaluation for side on roll b[1] with n plies of lookahead
  function evalPlied(b, nPlies) {
    const pc = classify(b);
    if (nPlies <= 0 || pc <= CLASS_PERFECT) return eval0(b);
    const k = nPlies + keyB(b);
    let o = cacheGet(k); if (o) return o;
    o = new Float64Array(5);
    for (let n0 = 1; n0 <= 6; n0++) for (let n1 = 1; n1 <= n0; n1++) {
      const w = n0 === n1 ? 1 : 2;
      const nb = swapB(bestMoveInEval(b, n0, n1));
      const r = evalPlied(nb, nPlies - 1);
      for (let i = 0; i < 5; i++) o[i] += w * r[i];
    }
    for (let i = 0; i < 5; i++) o[i] /= 36;
    const t = invert(o); cachePut(k, t); return t;
  }

  // ---------- cubeful (money) ----------
  const rOSCubeX = 0.6, rRaceFactorX = 0.00125, rRaceCoefficientX = 0.55, rRaceMax = 0.7, rRaceMin = 0.6, rCrashedX = 0.68, rContactX = 0.68;
  function evalEfficiency(b, pc) {
    switch (pc) {
      case CLASS_OVER: return 0;
      case CLASS_BEAROFF1: return rOSCubeX;
      case CLASS_RACE: {
        let pips = 0; for (let i = 0; i < 25; i++) pips += b[1][i] * (i + 1);
        const e = pips * rRaceFactorX + rRaceCoefficientX;
        return e > rRaceMax ? rRaceMax : e < rRaceMin ? rRaceMin : e;
      }
      case CLASS_CRASHED: return rCrashedX;
      default: return rContactX;
    }
  }
  function moneyLive(rW, rL, p, ci) {
    if (ci.fCubeOwner === -1) {
      const rTP = (rL - 0.5) / (rW + rL + 0.5), rCP = (rL + 1) / (rW + rL + 0.5);
      if (p < rTP) return ci.jacoby ? -1 : -rL + (-1 + rL) * p / rTP;
      if (p < rCP) return -1 + 2 * (p - rTP) / (rCP - rTP);
      return ci.jacoby ? 1 : 1 + (rW - 1) * (p - rCP) / (1 - rCP);
    } else if (ci.fCubeOwner === ci.fMove) {
      const rCP = (rL + 1) / (rW + rL + 0.5);
      if (p < rCP) return -rL + (1 + rL) * p / rCP;
      return 1 + (rW - 1) * (p - rCP) / (1 - rCP);
    } else {
      const rTP = (rL - 0.5) / (rW + rL + 0.5);
      if (p < rTP) return -rL + (-1 + rL) * p / rTP;
      return -1 + (rW + 1) * (p - rTP) / (1 - rTP);
    }
  }
  function cl2cfMoney(ar, ci, x) {
    if (!(ar[WIN] > 1e-7)) return utility(ar, ci);
    const rW = 1 + (ar[WING] + ar[WINBG]) / ar[WIN];
    if (!(ar[WIN] < 0.9999999)) return utility(ar, ci);
    const rL = 1 + (ar[LOSEG] + ar[LOSEBG]) / (1 - ar[WIN]);
    return utility(ar, ci) * (1 - x) + moneyLive(rW, rL, ar[WIN], ci) * x;
  }
  function canDoubleCI(ci) { return ci.fCubeOwner === -1 || ci.fCubeOwner === ci.fMove; }
  function makeCubePos(cps, fTop, fInvert) {
    const aci = [];
    for (const c of cps) {
      if (c && c.nCube > 0) aci.push(ciMoney(c.nCube, c.fCubeOwner, fInvert ? 1 - c.fMove : c.fMove, c.jacoby));
      else aci.push(null);
      if (!fTop && c && c.nCube > 0 && canDoubleCI(c)) aci.push(ciMoney(2 * c.nCube, 1 - c.fMove, fInvert ? 1 - c.fMove : c.fMove, c.jacoby));
      else aci.push(null);
    }
    return aci;
  }
  function getECF3(cci, arCf, aci) {
    const res = new Float64Array(cci);
    for (let ici = 0, i = 0; ici < cci; ici++, i += 2) {
      if (aci[i + 1]) {
        const rND = arCf[i], rDT = 2 * arCf[i + 1], rDP = 1;
        if (rDT >= rND && rDP >= rND) res[ici] = rDT >= rDP ? rDP : rDT;
        else res[ici] = rND;
      } else res[ici] = arCf[i];
    }
    return res;
  }
  // Returns {out (cubeless outputs for side on roll), cf: Float64Array(cci) cubeful equities}
  function evalCubeful(b, cps, nPlies, fTop) {
    const pc = classify(b), cci = cps.length;
    if (pc > CLASS_OVER && nPlies > 0) {
      const aci = makeCubePos(cps, fTop, true);
      const out = new Float64Array(5), arCf = new Float64Array(2 * cci);
      for (let n0 = 1; n0 <= 6; n0++) for (let n1 = 1; n1 <= n0; n1++) {
        const w = n0 === n1 ? 1 : 2;
        const nb = swapB(bestMoveInEval(b, n0, n1));
        const r = evalCubeful(nb, aci, nPlies - 1, false);
        for (let i = 0; i < 5; i++) out[i] += w * r.out[i];
        for (let i = 0; i < 2 * cci; i++) arCf[i] += w * r.cf[i];
      }
      const o = invert(out.map(v => v / 36));
      for (let i = 0; i < 2 * cci; i++) arCf[i] = -arCf[i] / 36;
      for (const c of aci) if (c) c.fMove = 1 - c.fMove;
      return { out: o, cf: getECF3(cci, arCf, aci) };
    }
    const out = eval0(b);
    const x = evalEfficiency(b, pc);
    const aci = makeCubePos(cps, fTop, false);
    const arCf = new Float64Array(2 * cci);
    for (let i = 0; i < 2 * cci; i++) if (aci[i]) arCf[i] = cl2cfMoney(out, aci[i], x);
    return { out, cf: getECF3(cci, arCf, aci) };
  }

  const sInp = new Float64Array(25);
  function shotsFor(b) { halfInputs(b[1], b[0], sInp, 0); return sInp[I_P1]; }

  return {
    shotsFor, loadWeights, loadBearoff, classify, staticEval, evalPlied, evalCubeful, generateMoves, swapB, cloneB, keyB,
    utility, utilityME, invert, ciMoney, eval0, bestMoveInEval, cl2cfMoney, evalEfficiency,
    clearCache: () => cache.clear(), cacheStats: () => ({ size: cache.size, hits: cacheHits }),
    C: { WIN, WING, WINBG, LOSEG, LOSEBG, CLASS_OVER, CLASS_BEAROFF1, CLASS_RACE, CLASS_CRASHED, CLASS_CONTACT },
  };
})();
if (typeof module !== 'undefined') module.exports = GNUBG;
