// ---------- Double or not: cube drills graded by the engine ----------
// Positions are made on the spot: the computer plays both sides for a random number of turns, then the engine
// works out no double / double-take / double-pass. Only close or instructive positions are kept.
const DON_HELP = `<p>You get a real game position with you on roll and the cube in the middle.</p><ol><li><b>Your call:</b> double, or roll on?</li><li><b>Their call:</b> if you'd been doubled here, would you take or pass?</li></ol><p>The engine then shows its numbers (in points per game at the current cube):</p><ul><li><b>No double</b>: what the position is worth if you just roll</li><li><b>Double / take</b>: worth to you if you double and they take (doubled stakes)</li><li><b>Double / pass</b>: always 1.000, you win one point now</li></ul><p>Double when doubling is worth more than rolling. Take when their double/take value is below 1.000, i.e. you lose less by playing on than by passing. Each wrong call shows what it cost. Positions are generated fresh every time, so you never run out.</p>`;
const DON = (() => { try { return JSON.parse(localStorage.getItem('bg-don') || 'null') || { best: 0, streak: 0, n: 0, right: 0 }; } catch (e) { return { best: 0, streak: 0, n: 0, right: 0 }; } })();
const donSave = () => { try { localStorage.setItem('bg-don', JSON.stringify(DON)); } catch (e) { } };
async function donPosition() {
  for (let tries = 0; tries < 12; tries++) {
    let s = newState(), p = Math.random() < 0.5 ? 0 : 1;
    const plies = 8 + Math.floor(Math.random() * 30);
    for (let i = 0; i < plies; i++) {
      const d1 = 1 + Math.floor(Math.random() * 6), d2 = 1 + Math.floor(Math.random() * 6);
      const mv = await engCallBg('aiMove', { s, p, d1, d2, cube: { v: 1, o: -1 }, level: 'normal' }).catch(() => null);
      for (const m of mv || []) { const c = singleMoves(s, p, m.die).find(x => x.from === m.from && x.to === m.to); if (c) applyMove(s, p, c); }
      if (s.off[0] === 15 || s.off[1] === 15) break;
      p = 1 - p;
    }
    if (s.off[0] === 15 || s.off[1] === 15) continue;
    if (p === 1) s = mirS(s); // you're always the bottom player, on roll
    const ca = await engCallBg('cube', { s, p: 0, cube: { v: 1, o: -1 }, plies: 1 });
    const dbl = Math.min(ca.DT, ca.DP);
    const closeDouble = Math.abs(dbl - ca.ND) < 0.12, closeTake = Math.abs(ca.DT - 1) < 0.25 && ca.win > 0.6;
    if (closeDouble || closeTake || tries >= 11) return { s, ca };
  }
}
async function openDon() {
  if (!await engineOK()) { toast('The engine is still loading. Try again in a moment.'); return; }
  modal('Double or not', `<div class="pwSpin"></div><p class="mnote" style="text-align:center">Setting up a position…</p>`, [{ label: 'Close', v: 0 }]).then(v => { if (v === 0) DON.cancel = true; });
  DON.cancel = false;
  const q = await donPosition();
  if (DON.cancel || !q) return;
  const { s, ca } = q;
  const board = `<div class="donBoard">${staticBoard(s, { cube: { v: 1, o: -1 } })}</div><p class="mnote">You (white, bottom) are on roll. Pips: you ${pipCount(s, 0)}, them ${pipCount(s, 1)}.</p>`;
  $('modalWrap').classList.remove('open');
  const a1 = await modal('Your call', board + '<p><b>Double, or roll?</b></p>', [{ label: 'Roll', v: 'nd' }, { label: 'Double', v: 'd', cls: 'primary' }]);
  if (!a1) return;
  const a2 = await modal('Their call', board + '<p><b>If you were the one being doubled here, would you take or pass?</b></p>', [{ label: 'Pass', v: 'p' }, { label: 'Take', v: 't', cls: 'primary' }]);
  if (!a2) return;
  const dbl = Math.min(ca.DT, ca.DP);
  const errD = a1 === 'd' ? Math.max(0, ca.ND - dbl) : Math.max(0, dbl - ca.ND);
  const errT = a2 === 't' ? Math.max(0, ca.DT - 1) : Math.max(0, 1 - ca.DT);
  // right or wrong is the engine's answer, not a tolerance: a cheap mistake is still a mistake (its cost is shown)
  const okD = (a1 === 'd') === !!ca.shouldDouble, okT = (a2 === 't') === !!ca.shouldTake, both = okD && okT;
  DON.n++; if (both) { DON.right++; DON.streak++; DON.best = Math.max(DON.best, DON.streak); } else DON.streak = 0;
  donSave();
  const f = x => x.toFixed(3), mark = ok => ok ? '<span class="t-best">✓</span>' : '<span class="t-blunder">✗</span>';
  const tooGood = ca.ND > 1 && !ca.shouldDouble;
  const body = board + `<div class="donRes">
    <div>${mark(okD)} Your call: <b>${a1 === 'd' ? 'Double' : 'Roll'}</b>. Right answer: <b>${ca.shouldDouble ? 'Double' : tooGood ? 'Roll (too good to double: play for the gammon)' : 'Roll'}</b>${okD ? '' : ` <small>(cost ${f(errD)}${errD < 0.02 ? ', a close call' : ''})</small>`}</div>
    <div>${mark(okT)} Their call: <b>${a2 === 't' ? 'Take' : 'Pass'}</b>. Right answer: <b>${ca.shouldTake ? 'Take' : 'Pass'}</b>${okT ? '' : ` <small>(cost ${f(errT)}${errT < 0.02 ? ', a close call' : ''})</small>`}</div>
    <table class="donT"><tr><td>No double</td><td>${f(ca.ND)}</td></tr><tr><td>Double / take</td><td>${f(ca.DT)}</td></tr><tr><td>Double / pass</td><td>${f(ca.DP)}</td></tr></table>
    <p class="mnote">You win ${pct(ca.win)} (gammons ${pct(ca.wing)}), lose gammons ${pct(ca.loseg)}. Streak ${DON.streak} · best ${DON.best} · ${DON.right}/${DON.n} fully right.</p></div>`;
  const v = await modal(both ? 'Spot on' : 'Not quite', body, [{ label: 'Done', v: 0 }, { label: 'Next position', v: 'next', cls: 'primary' }]);
  if (v === 'next') openDon(); else if (CUR === 'home') renderHome();
}
