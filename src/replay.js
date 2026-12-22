// ---------- replay with coach: every turn of a match, pieces moving, a coach note on each decision ----------
const RP = { gid: null, game: null, names: ['', ''], games: [], gi: 0, i: 0, playing: false, showBest: true, timer: null, busy: false };
// split the event log into games, with the score at the start of each (reviews weigh moves by the match score)
function rpGames(game, evs) {
  const out = []; let cur = null;
  for (const e of evs) {
    const p = e.payload || {};
    if (e.type === 'gamestart') {
      cur = { n: p.gameNo, score: p.score || [0, 0], crawford: !!p.crawford, rec: [], moves: [], over: null };
      cur.rec.push({ t: 'gamestart', n: p.gameNo, match: game.match_to ? { to: game.match_to, score: p.score || [0, 0], crawford: !!p.crawford } : { to: 1, score: [0, 0], crawford: false } });
      cur.moves.push(null); out.push(cur);
    } else if (!cur) continue;
    else if (e.type === 'turn') { cur.rec.push({ t: 'turn', p: e.player, s0: p.s0, dice: p.dice, cube: p.cube, couldDouble: p.couldDouble, opening: p.opening, s1: p.s1 }); cur.moves.push(p.moves || []); }
    else if (e.type === 'double' || e.type === 'take' || e.type === 'drop') { cur.rec.push({ t: e.type, p: e.player, s0: p.s0, cube: p.cube }); cur.moves.push(null); }
    else if (e.type === 'gameover') cur.over = p;
  }
  return out.filter(g => g.rec.length > 1);
}
async function openReplay(gameId) {
  overlayOpen('replay', true);
  const body = $('replayBody');
  body.innerHTML = `<p class="empty">Loading the match…</p>`;
  const [{ data: game }, { data: evs }] = await Promise.all([
    SB.from('games').select('id,white,black,match_to,variant,status,created_at').eq('id', gameId).single(),
    SB.from('game_events').select('seq,type,player,payload').eq('game_id', gameId).order('seq')]);
  if (!game || !evs || !evs.length) { body.innerHTML = `<p class="empty">This match's moves aren't available to you.</p>`; return; }
  if (game.variant === 'hyper') { body.innerHTML = `<p class="empty">Replays with coaching work for regular backgammon and Nackgammon, not Hypergammon.</p>`; return; }
  const [w, b] = await Promise.all([getProfile(game.white), getProfile(game.black)]);
  Object.assign(RP, { gid: gameId, game, names: [w ? w.display_name : 'White', b ? b.display_name : 'Black'], games: rpGames(game, evs), gi: 0, i: 0, playing: false });
  if (!RP.games.length) { body.innerHTML = `<p class="empty">No moves played yet.</p>`; return; }
  rpLoad(0);
}
async function rpLoad(gi) {
  rpStop(); RP.gi = gi; RP.i = 0;
  const g = RP.games[gi];
  if (!g.an) {
    $('replayBody').innerHTML = `${rpHeader()}<p class="empty" id="rpProg">Coach is analyzing game ${g.n}…</p>`;
    rpBindHeader();
    try {
      const an = await engCallBg('analyzeGame', { rec: g.rec, plies: 1 }, null, f => { const el = $('rpProg'); if (el) el.textContent = `Coach is analyzing game ${g.n}… ${Math.round(f * 100)}%`; });
      g.an = an;
    } catch (e) { $('replayBody').innerHTML = `${rpHeader()}<p class="empty">Couldn't analyze this game.</p>`; rpBindHeader(); return; }
    if (RP.gi !== gi) return;
  }
  // one step per turn or cube action; the board shows the position before it, then the move plays out
  g.steps = [];
  g.an.events.forEach((r, k) => { const ev = g.rec[k]; if (ev.t !== 'gamestart') g.steps.push({ r, ev, moves: g.moves[k] }); });
  rpRender();
}
function rpHeader() {
  const g = RP.games[RP.gi], nm = RP.names, M = RP.game.match_to;
  const tabs = RP.games.length > 1 ? `<div class="seg rpTabs">${RP.games.map((x, i) => `<button data-g="${i}" class="${i === RP.gi ? 'on' : ''}">G${x.n}</button>`).join('')}</div>` : '';
  const sc = g ? `${g.score[0]}–${g.score[1]}${g.crawford ? ' · Crawford' : ''}` : '';
  return `<div class="rpTop"><div class="rpNames">${chip(0)}<b>${esc(nm[0])}</b><span class="muted"> vs </span>${chip(1)}<b>${esc(nm[1])}</b></div>
    <small class="muted">${M ? `Match to ${M}` : 'One game'}${g ? ` · Game ${g.n} · score ${sc}` : ''}</small></div>${tabs}`;
}
function rpBindHeader() {
  const t = $('replayBody').querySelector('.rpTabs');
  if (t) t.onclick = e => { const b = e.target.closest('[data-g]'); if (b && +b.dataset.g !== RP.gi) rpLoad(+b.dataset.g); };
}
// winning chances for the first player after each step, from the coach's numbers
function rpCurve(g) {
  let last = 0.5;
  return g.steps.map(s => {
    const r = s.r, p = s.ev.p, ok = v => typeof v === 'number' && isFinite(v);
    const mw = r.move && (r.move.played && ok(r.move.played.win) ? r.move.played.win : r.move.cands && r.move.cands[0] && ok(r.move.cands[0].win) ? r.move.cands[0].win : null);
    if (mw !== null && mw !== undefined) last = p === 0 ? mw : 1 - mw;
    else if (r.cube && ok(r.cube.win)) { const d = s.ev.t === 'take' || s.ev.t === 'drop' ? 1 - p : p; last = d === 0 ? r.cube.win : 1 - r.cube.win; }
    return last;
  });
}
const RP_BAD = ['inaccuracy', 'mistake', 'blunder'];
function rpGrade(s) { const r = s.r; return r.cube && r.cube.err > 0.001 ? r.cube.grade : r.move && !r.move.forced ? r.move.grade || 'good' : ''; }
function rpGraph(g) {
  const cv = rpCurve(g), n = cv.length, W2 = 340, H2 = 70, x = i => 6 + i * (W2 - 12) / Math.max(1, n - 1), y = v => 6 + (1 - v) * (H2 - 12);
  let d = cv.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const marks = g.steps.map((s, i) => { const gr = rpGrade(s); if (!RP_BAD.includes(gr)) return ''; const cube = s.r.cube && s.r.cube.err > 0.001;
    return cube ? `<rect x="${x(i) - 3.5}" y="${y(cv[i]) - 3.5}" width="7" height="7" transform="rotate(45 ${x(i)} ${y(cv[i])})" class="gm-${gr}"/>` : `<circle cx="${x(i)}" cy="${y(cv[i])}" r="3.6" class="gm-${gr}"/>`; }).join('');
  return `<svg class="rpGraph" viewBox="0 0 ${W2} ${H2}" preserveAspectRatio="none"><line x1="0" x2="${W2}" y1="${H2 / 2}" y2="${H2 / 2}" class="mid"/>
    <path d="${d}" class="ln"/>${marks}<line class="cur" x1="${x(RP.i)}" x2="${x(RP.i)}" y1="0" y2="${H2}"/></svg>
    <div class="rpGLab"><span>${esc(RP.names[0])} winning ↑</span><span><i class="dotc"></i>move error <i class="dotd"></i>cube error</span></div>`;
}
function rpNote(s) {
  const nm = RP.names, ev = s.ev, p = ev.p, P = nm[p], r = s.r, cv = ev.cube && ev.cube.v || 1;
  const title = ev.t === 'turn' ? `${esc(P)} rolled ${ev.dice[0]}-${ev.dice[1]}` : ev.t === 'double' ? `${esc(P)} doubled to ${cv * 2}` : ev.t === 'take' ? `${esc(P)} took` : `${esc(P)} passed`;
  let h = '';
  if (r.cube && (ev.t !== 'turn' || r.cube.err > 0.001)) { // a cube decision: the double, take or pass itself, or a missed double before the roll
    const x = cubeExplain({ r, ev }, nm), c = r.cube;
    const label = ev.t === 'turn' ? 'Before rolling' : '';
    h += `<div class="rpCube ${c.err > 0.001 ? 'bad' : ''}">${label ? `<small class="muted">${label}</small>` : ''}<p><b>${esc(x.head)}</b>${c.err > 0.001 ? ' ' + gradeChip(c.grade) : ''}</p><p>${esc(x.why)}</p>${x.cost ? `<p class="cost">${esc(x.cost)}</p>` : ''}</div>`;
  }
  if (ev.t === 'turn' && r.move) {
    const m = r.move;
    if (m.none) h += `<p>No legal move with this roll.</p>`;
    else if (m.forced) h += `<p>Only one legal move: ${esc(m.cands[0].text)}.</p>`;
    else {
      const best = m.played.rank === 1, g = m.grade || 'good', pw = m.played.win ?? ((m.cands || []).find(c => c.text === m.played.text) || {}).win ?? m.best.win, wb = best ? m.best.win : pw;
      h += `<p>${gradeChip(best ? 'best' : g)} Played <b>${esc(m.played.text)}</b>${best ? ', the best move.' : `. Best was <b class="t-best">${esc(m.best.text)}</b>.`}</p>`;
      if (!best) h += `<p class="cost">Equity lost: ${(m.err * cv).toFixed(3)} · winning chances ${pct(m.best.win)} → ${pct(pw)}</p>`;
      if (!best && RP_BAD.includes(g)) h += whyHtml(m.why);
      h += winBar(P, p, wb);
    }
  }
  return `<div class="dhead">${chip(p)}<b>${title}</b></div>${h || '<p class="muted">—</p>'}`;
}
function rpBoard(s, state, arrows) {
  const ev = s.ev;
  return staticBoard(state, { arrows: arrows || [], cube: ev.cube, dice: ev.t === 'turn' ? ev.dice : null, diceP: ev.p });
}
function rpArrows(s) {
  const m = s.r.move; if (!m || !m.played || m.forced || !RP.showBest) return [];
  if (m.played.rank === 1) return [];
  return [{ p: s.ev.p, moves: m.best.moves, color: '#4ade80' }, { p: s.ev.p, moves: m.played.moves, color: '#ffffff', dash: true }];
}
function rpRender() {
  const g = RP.games[RP.gi], s = g.steps[RP.i], n = g.steps.length;
  const errIdx = g.steps.map((x, i) => RP_BAD.includes(rpGrade(x)) ? i : -1).filter(i => i >= 0);
  $('replayBody').innerHTML = `${rpHeader()}
    <div class="rpGWrap" id="rpGraph">${rpGraph(g)}</div>
    <div class="rpBoard" id="rpBoard">${rpBoard(s, s.ev.s0, rpArrows(s))}</div>
    <div class="rpCtl">
      <button class="b small" id="rpFirst" aria-label="First">⏮</button><button class="b small" id="rpPrev" aria-label="Previous">‹</button>
      <button class="b small primary" id="rpPlay">${RP.playing ? '❚❚ Pause' : '▶ Play'}</button>
      <button class="b small" id="rpNext" aria-label="Next">›</button><button class="b small" id="rpErr" aria-label="Next error">Next error</button>
    </div>
    <div class="rpStep muted">Turn ${RP.i + 1} of ${n} · ${errIdx.length} error${errIdx.length === 1 ? '' : 's'} in this game</div>
    <div class="card rpNote" id="rpNote">${rpNote(s)}</div>
    <label class="rpOpt"><input type="checkbox" id="rpBest" ${RP.showBest ? 'checked' : ''}> Show the best move (green) against the move played (white dashes)</label>
    ${g.over ? `<p class="mnote">Game ${g.n}: ${esc(RP.names[g.over.winner])} won ${g.over.points} point${g.over.points > 1 ? 's' : ''}${g.over.type === 'drop' ? ' (double passed)' : g.over.type === 2 ? ' (gammon)' : g.over.type === 3 ? ' (backgammon)' : ''}.</p>` : ''}`;
  rpBindHeader();
  $('rpFirst').onclick = () => rpGo(0);
  $('rpPrev').onclick = () => rpGo(RP.i - 1);
  $('rpNext').onclick = () => rpGo(RP.i + 1, true);
  $('rpErr').onclick = () => { const k = errIdx.find(i => i > RP.i); if (k !== undefined) rpGo(k); else toast('No more errors in this game'); };
  $('rpPlay').onclick = () => RP.playing ? rpStop(true) : rpPlay();
  $('rpBest').onchange = e => { RP.showBest = e.target.checked; rpRender(); };
  $('rpGraph').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); rpGo(Math.round((e.clientX - r.left) / r.width * (n - 1))); };
}
function rpGo(i, animate) {
  const g = RP.games[RP.gi]; i = Math.max(0, Math.min(g.steps.length - 1, i));
  if (!animate) { if (!RP.playing) rpStop(); RP.i = i; rpRender(); return; }
  // play the current turn's checkers out, then land on the next step
  const s = g.steps[RP.i];
  if (s.ev.t !== 'turn' || !s.moves || !s.moves.length || i === RP.i) { RP.i = i; rpRender(); return; }
  rpAnimate(s, () => { RP.i = i; rpRender(); });
}
function rpAnimate(s, done) {
  const st = cloneS(s.ev.s0), p = s.ev.p, ms = s.moves.slice(); let k = 0;
  const tick = () => {
    if (k >= ms.length) { RP.timer = setTimeout(done, 420); return; }
    applyMove(st, p, ms[k++]);
    const el = $('rpBoard'); if (!el) return;
    el.innerHTML = rpBoard(s, st, []);
    RP.timer = setTimeout(tick, 360);
  };
  RP.timer = setTimeout(tick, 250);
}
function rpPlay() {
  RP.playing = true; const btn = $('rpPlay'); if (btn) btn.textContent = '❚❚ Pause';
  const step = () => {
    if (!RP.playing) return;
    const g = RP.games[RP.gi];
    if (RP.i >= g.steps.length - 1) { rpStop(true); return; }
    const s = g.steps[RP.i];
    const go = () => { if (!RP.playing) return; RP.i++; rpRender(); RP.timer = setTimeout(step, RP_BAD.includes(rpGrade(g.steps[RP.i])) ? 2600 : 900); };
    if (s.ev.t === 'turn' && s.moves && s.moves.length) rpAnimate(s, go); else RP.timer = setTimeout(go, 500);
  };
  step();
}
function rpStop(rerender) { RP.playing = false; clearTimeout(RP.timer); if (rerender && $('rpPlay')) $('rpPlay').textContent = '▶ Play'; }
window.openReplay = openReplay;
