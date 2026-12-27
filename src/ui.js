// ===== UI =====
const $ = id => document.getElementById(id);
const C = 40, M = 12, TG = 8, MID = 44;
const W = M * 2 + 14 * C + TG;
// the live board grows taller to fill a portrait screen; boards drawn elsewhere (review, home, shop) keep the classic shape
let HALF = 200, H = M * 2 + HALF * 2 + MID;
function setHalf(h) { HALF = h; H = M * 2 + HALF * 2 + MID; }
const PT_LEN = () => Math.min(HALF - 14, Math.round(HALF * 0.8));
function withClassic(fn) { const keep = HALF; setHalf(200); try { return fn(); } finally { setHalf(keep); } }
const SLAB = 10.5;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

let settings = { mode: 'ai', level: 'normal', coach: false, variant: 'standard' };
let score = [0, 0];
let G = null, vis = null, token = 0, aiTok = null;
const curPos = {};

// names can end up inside HTML: never let markup characters through
function plain(t) { return String(t == null ? '' : t).replace(/[<>&"'`]/g, ''); }
function names() { return ONLINE ? (ONLINE.spectator ? [plain(ONLINE.white.display_name), plain(ONLINE.opp.display_name)] : ['You', plain(ONLINE.opp.display_name)]) : settings.mode === 'ai' ? ['You', 'Computer'] : [PROF.name, PROF.guest.name]; }
function isAI(p) { return (ONLINE && ONLINE.spectator) || ((settings.mode === 'ai' || !!ONLINE) && p === 1); }
function canDouble(p) { if (ONLINE && ONLINE.L && (ONLINE.L.crawford || ONLINE.L.matchTo === 1)) return false; return (G.cubeOwner === -1 || G.cubeOwner === p) && G.cube < 64; }
function need() { return G.required - G.played.length; }

// ---------- geometry ----------
function colX(col) { return M + col * C + C / 2 + (col === 13 ? TG : 0); }
function ptCol(k) { return k < 6 ? 12 - k : k < 12 ? 11 - k : k < 18 ? k - 12 : k - 11; }
function posFor(key, j, n) {
  if (typeof key === 'number') {
    const x = colX(ptCol(key)), sp = (n - 1) * C <= HALF - C ? C : (HALF - C) / (n - 1);
    return key >= 12 ? { x, y: M + C / 2 + j * sp } : { x, y: H - M - C / 2 - j * sp };
  }
  const bsp = (n - 1) * C <= HALF - C - 6 - MID / 2 ? C : (HALF - C - 6 - MID / 2) / (n - 1);
  if (key === 'B0') return { x: colX(6), y: H / 2 + MID / 2 + C / 2 + 4 + j * bsp };
  if (key === 'B1') return { x: colX(6), y: H / 2 - MID / 2 - C / 2 - 4 - j * bsp };
  if (key === 'O0') return { x: colX(13), y: H - M - 46 - j * SLAB, slab: true };
  return { x: colX(13), y: M + 46 + j * SLAB, slab: true };
}
function cubePos() {
  if (G.cubeOwner === 0) return { x: colX(13), y: H - M - 21 };
  if (G.cubeOwner === 1) return { x: colX(13), y: M + 21 };
  return { x: colX(6), y: H / 2 };
}

// ---------- visual checker identities ----------
function buildVis(s) {
  const loc = {}; for (let i = 0; i < 24; i++) loc[i] = [];
  loc.B0 = []; loc.B1 = []; loc.O0 = []; loc.O1 = [];
  let a = 0, b = 15;
  for (let i = 0; i < 24; i++) { const v = s.pts[i]; for (let k = 0; k < Math.abs(v); k++) loc[i].push(v > 0 ? a++ : b++); }
  for (let k = 0; k < s.bar[0]; k++) loc.B0.push(a++);
  for (let k = 0; k < s.bar[1]; k++) loc.B1.push(b++);
  for (let k = 0; k < s.off[0]; k++) loc.O0.push(a++);
  for (let k = 0; k < s.off[1]; k++) loc.O1.push(b++);
  return loc;
}
// rebuild the checker map for a new position while keeping every checker that didn't move where it is
function reconcileVis(old, s) {
  if (!old) return buildVis(s);
  const want = {}; for (let i = 0; i < 24; i++) want[i] = [s.pts[i] > 0 ? 0 : 1, Math.abs(s.pts[i])];
  want.B0 = [0, s.bar[0]]; want.B1 = [1, s.bar[1]]; want.O0 = [0, s.off[0]]; want.O1 = [1, s.off[1]];
  const out = {}, pool = [[], []];
  for (const k in want) {
    const [c, n] = want[k], cur = (old[k] || []).filter(id => (id >= 15 ? 1 : 0) === c || n === 0);
    out[k] = cur.slice(0, n);
    for (const id of (old[k] || [])) if (!out[k].includes(id)) pool[id >= 15 ? 1 : 0].push(id);
  }
  for (const k in want) { const [c, n] = want[k]; while (out[k].length < n && pool[c].length) out[k].push(pool[c].shift()); }
  let ok = true; for (const k in want) if (out[k].length !== want[k][1]) ok = false;
  return ok ? out : buildVis(s);
}
function cloneVis(v) { const o = {}; for (const k in v) o[k] = v[k].slice(); return o; }
function visMove(p, m) {
  if (m.hit) { SFX.hit(); buzz(25); } else SFX.move();
  const id = vis[m.from === BAR ? 'B' + p : m.from].pop();
  if (m.to === OFF) vis['O' + p].push(id);
  else { if (m.hit) vis['B' + (1 - p)].push(vis[m.to].pop()); vis[m.to].push(id); }
}

// ---------- board build ----------
function boardBase() { return boardBaseThemed(); }
function buildBoard() {
  const svg = $('board');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  let h = boardBase();
  h += `<g id="hlLayer"></g><g id="trailLayer"></g><g id="ckLayer">`;
  for (let id = 0; id < 30; id++) {
    const b = id >= 15;
    h += `<g class="ck" id="ck${id}"><g class="ci">${checkerShape(EQ('checkers'), b ? 1 : 0, 'cg')}</g></g>`;
  }
  h += `</g><g id="ovLayer"></g>`;
  h += `<g id="cube" style="transition:transform .35s cubic-bezier(.3,.7,.3,1)">${cubeSVG(64)}</g>`;
  h += `<g id="hitLayer" fill="transparent">`;
  for (let k = 0; k < 24; k++) {
    const x = colX(ptCol(k)) - C / 2, top = k >= 12;
    h += `<rect data-loc="${k}" x="${x}" y="${top ? M : H / 2}" width="${C}" height="${H / 2 - M}"/>`;
  }
  h += `<rect data-loc="BAR" x="${M + 6 * C}" y="${M}" width="${C}" height="${H - 2 * M}"/>`;
  h += `<rect data-loc="OFF" x="${M + 13 * C + TG - 4}" y="${M}" width="${C + 8}" height="${H - 2 * M}"/>`;
  h += `</g>`;
  svg.innerHTML = h;
}

// ---------- fit the board to the screen ----------
function fitBoard(force) {
  const main = document.querySelector('main'); if (!main || !vis) return;
  const r = main.getBoundingClientRect(); if (r.width < 50 || r.height < 50) return;
  const want = Math.round(Math.max(200, Math.min(280, ((W * r.height / r.width) - 2 * M - MID) / 2)) / 5) * 5;
  if (!force && want === HALF) { placeDice(); return; }
  setHalf(want);
  for (const k in curPos) delete curPos[k];
  buildBoard(); layoutAll(false); render();
}
// the dice sit on the board: right half on your turn, left half on the opponent's
function placeDice() {
  const box = $('dicebox'), svg = $('board'); if (!box || !svg || !G) return;
  if (settings.diceSpot === 'top') { // the original spot, top right next to the players
    const hd = document.querySelector('#app > header');
    if (box.parentNode !== hd) { hd.appendChild(box); box.style.left = box.style.top = ''; }
    return;
  }
  if (box.parentNode !== svg.parentNode) svg.parentNode.insertBefore(box, svg);
  const r = svg.getBoundingClientRect(), mr = svg.parentNode.getBoundingClientRect();
  const k = Math.min(r.width / W, r.height / H), ox = r.left - mr.left + (r.width - W * k) / 2, oy = r.top - mr.top + (r.height - H * k) / 2;
  const side = G.turn === 1 && !(G.phase === 'opening') ? 3 : 10;
  box.style.left = (ox + (M + side * C) * k) + 'px';
  box.style.top = (oy + (H / 2) * k) + 'px';
  box.style.setProperty('--ds', Math.round(C * 1.6 * k) + 'px');
}

// ---------- layout / animation ----------
let reorderTimer = null;
function tf(p) { return `translate(${p.x}px,${p.y}px) scale(1,${p.slab ? 0.3 : 1})`; }
// chalk pieces leave a dusty streak behind them that fades after a second
function chalkStreak(a, b, side, dur) {
  const layer = $('trailLayer'); if (!layer) return;
  const S = CHECKERS[EQ('checkers')], col = S.s[side].a, len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 4) return;
  const ns = 'http://www.w3.org/2000/svg', g = document.createElementNS(ns, 'g');
  g.setAttribute('filter', 'url(#cgchalk)');
  const r = seeded(Math.round(a.x * 7 + b.y));
  for (let k = 0; k < 3; k++) { // a few overlapping strokes so it looks rubbed on, not drawn with a pen
    const pth = document.createElementNS(ns, 'path'), o = (k - 1) * 5 + (r() - .5) * 3;
    const nx = -(b.y - a.y) / len * o, ny = (b.x - a.x) / len * o;
    pth.setAttribute('d', `M${(a.x + nx).toFixed(1)} ${(a.y + ny).toFixed(1)}L${(b.x + nx).toFixed(1)} ${(b.y + ny).toFixed(1)}`);
    pth.setAttribute('stroke', col); pth.setAttribute('stroke-width', (9 + r() * 6).toFixed(1)); pth.setAttribute('stroke-linecap', 'round');
    pth.setAttribute('stroke-opacity', (.25 + r() * .2).toFixed(2)); pth.setAttribute('fill', 'none');
    pth.style.strokeDasharray = len; pth.style.strokeDashoffset = len;
    pth.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: dur, easing: 'cubic-bezier(.3,.75,.3,1)', fill: 'forwards' });
    g.appendChild(pth);
  }
  layer.appendChild(g);
  g.animate([{ opacity: 1 }, { opacity: 1, offset: .35 }, { opacity: 0 }], { duration: dur + 1000, fill: 'forwards' }).onfinish = () => g.remove();
}
function layoutAll(animate) {
  const layer = $('ckLayer');
  const order = [];
  for (const key in vis) {
    const arr = vis[key], n = arr.length, k = isNaN(+key) ? key : +key;
    arr.forEach((id, j) => { const p = posFor(k, j, n); order.push({ id, j, p }); });
  }
  // checkers not in play (Hypergammon has 3 a side) stay hidden
  const used = new Set(order.map(o => o.id));
  for (let id = 0; id < 30; id++) { const el = $('ck' + id); if (el) el.style.display = used.has(id) ? '' : 'none'; }
  for (const { id, p } of order) {
    const el = $('ck' + id), old = curPos[id];
    const changed = !old || Math.abs(old.x - p.x) > 0.1 || Math.abs(old.y - p.y) > 0.1 || !!old.slab !== !!p.slab;
    if (!changed) continue;
    el.style.transform = tf(p);
    if (animate && old) {
      const dist = Math.hypot(old.x - p.x, old.y - p.y);
      layer.appendChild(el);
      const dur = Math.min(420, 200 + dist * 0.45);
      el.animate([{ transform: tf(old) }, { transform: tf(p) }], { duration: dur, easing: 'cubic-bezier(.3,.75,.3,1)' });
      if ((CHECKERS[EQ('checkers')] || {}).kind === 'chalk' && !p.slab) chalkStreak(old, p, id >= 15 ? 1 : 0, dur);
    }
    curPos[id] = p;
  }
  clearTimeout(reorderTimer);
  reorderTimer = setTimeout(() => { order.sort((a, b) => a.j - b.j).forEach(o => layer.appendChild($('ck' + o.id))); }, animate ? 480 : 0);
  $('cube').style.transform = `translate(${cubePos().x}px,${cubePos().y}px)`;
}

// ---------- rendering ----------
function dieSVG(v, dark) { return dieStyled(v, dark); }
function renderDice() {
  const d = G.dice, box = $('dice'), dots = $('dots');
  if (!d) { box.innerHTML = ''; dots.innerHTML = ''; return; }
  const cols = G.diceCols || [G.turn, G.turn];
  let used = [false, false], dotHtml = '';
  if (G.phase === 'moving') {
    const left = need();
    if (d[0] === d[1]) {
      for (let i = 0; i < 4; i++) dotHtml += `<i class="${i < left ? '' : 'used'}"></i>`;
      used = left === 0 ? [true, true] : [false, false];
    } else if (left === 0) used = [true, true];
    else {
      const pl = G.played.map(m => m.die);
      used = d.map(v => { const i = pl.indexOf(v); if (i >= 0) { pl.splice(i, 1); return true; } return false; });
    }
  } else if (G.phase !== 'opening') used = [true, true];
  const act = G.phase === 'moving' && !isAI(G.turn) && d[0] !== d[1] ? used.indexOf(false) : -1;
  box.innerHTML = d.map((v, i) => `<svg class="die${used[i] ? ' used' : ''}${i === act && !used[1 - i] ? ' next' : ''}" viewBox="0 0 28 28">${dieSVG(v, cols[i] === 1)}</svg>`).join('');
  dots.innerHTML = dotHtml;
}
function rollAnim() { SFX.roll(); const b = $('dicebox'); b.classList.remove('rolling'); void b.offsetWidth; b.classList.add('rolling'); }

function renderHeader() {
  const nm = names();
  for (const p of [0, 1]) {
    $('nm' + p).textContent = (settings.mode === 'ai' || (ONLINE && !ONLINE.spectator)) && p === 0 ? PROF.name : nm[p];
    $('av' + p).innerHTML = avatarSVG(playerAvatar(p), 30) + `<i class="side ${p ? 'cb' : 'cw'}"></i>`;
    $('sc' + p).textContent = score[p];
    $('pip' + p).textContent = pipCount(G.s, p) + ' pips';
    $('pl' + p).classList.toggle('on', G.phase !== 'opening' && G.phase !== 'over' && (G.phase === 'offer' ? 1 - G.offerFrom : G.turn) === p);
  }
  if (typeof renderWatchers === 'function') renderWatchers(); else if ($('watchChip')) $('watchChip').hidden = true;
}

function ring(p, stroke, sw, fill) { return `<circle cx="${p.x}" cy="${p.y}" r="19.5" fill="${fill || 'none'}" stroke="${stroke}" stroke-width="${sw}"/>`; }
function topPos(key) { const arr = vis[key]; return posFor(isNaN(+key) ? key : +key, arr.length - 1, arr.length); }

function renderOverlay() {
  let h = '', hl = '';
  for (const key in vis) {
    const n = vis[key].length;
    if ((!isNaN(+key) && (n - 1) * C > HALF - C) || (key[0] === 'B' && (n - 1) * C > HALF - C - 6 - MID / 2)) {
      const p = topPos(key), black = vis[key][n - 1] >= 15;
      h += `<text x="${p.x}" y="${p.y + 6}" text-anchor="middle" font-size="16" font-weight="800" fill="${black ? '#f2f2f2' : '#222'}" pointer-events="none" font-family="-apple-system,system-ui,sans-serif">${n}</text>`;
    }
  }
  if (G.phase === 'moving' && !isAI(G.turn) && need() > 0) {
    const p = G.turn, sg = p === 0 ? 1 : -1;
    if (G.sel == null) {
      const srcs = new Set(legalNextFrom(G.s, p, G.remaining, need()).map(m => m.from));
      for (const s of srcs) h += ring(topPos(s === BAR ? 'B' + p : s), 'rgba(242,193,78,.55)', 2);
    } else {
      h += ring(topPos(G.sel === BAR ? 'B' + p : G.sel), '#f2c14e', 3.5);
      for (const [to] of G.dests) {
        if (to === OFF) {
          const x = M + 13 * C + TG, y = p === 0 ? H / 2 + 4 : M + 2;
          hl += `<rect x="${x + 2}" y="${y}" width="${C - 4}" height="${H / 2 - M - 6}" rx="6" fill="rgba(242,193,78,.35)"/>`;
          h += `<rect class="pulse" x="${x + 2}" y="${y}" width="${C - 4}" height="${H / 2 - M - 6}" rx="6" fill="none" stroke="#f2c14e" stroke-width="3"/>`;
        } else {
          const cx = colX(ptCol(to)), top = to >= 12, L = PT_LEN(), y0 = top ? M : H - M, y1 = top ? M + L : H - M - L;
          hl += `<path d="M${cx - C / 2 + 1.5} ${y0}L${cx + C / 2 - 1.5} ${y0}L${cx} ${y1}Z" fill="#ffb000" fill-opacity=".9" stroke="#2a1d00" stroke-width="2.5"/>`;
          const c = G.s.pts[to] * sg, n = c > 0 ? c : 0, qq = posFor(to, n, n + 1);
          h += `<circle class="pulse" cx="${qq.x}" cy="${qq.y}" r="15" fill="#f2c14e" stroke="#2a1d00" stroke-width="3"/><circle cx="${qq.x}" cy="${qq.y}" r="5" fill="#2a1d00"/>`;
        }
      }
    }
  }
  document.querySelectorAll('.ck.lift').forEach(e => e.classList.remove('lift'));
  if (G.sel != null && G.phase === 'moving') { const arr = vis[G.sel === BAR ? 'B' + G.turn : G.sel]; if (arr && arr.length) $('ck' + arr[arr.length - 1]).classList.add('lift'); }
  if (G.hintArrows && G.phase === 'moving' && G.played.length === 0) h += arrowsSVG(G.s, G.turn, G.hintArrows, '#4ade80');
  $('hlLayer').innerHTML = hl;
  $('ovLayer').innerHTML = h;
}

function btn(act, label, cls, dis) { return `<button class="b ${cls || ''}" data-act="${act}"${dis ? ' disabled' : ''}>${label}</button>`; }
function chip(p) { return `<span class="chip ${p ? 'cb' : 'cw'}" style="display:inline-block;vertical-align:-2px;margin-right:6px"></span>`; }

function renderControls() {
  const nm = names(), p = G.turn;
  let st = '', h = '';
  switch (G.phase) {
    case 'opening':
      st = G.msg || 'Each side rolls one die. Higher number starts.';
      h = btn('roll', 'Roll', 'primary'); break;
    case 'preroll':
      if (isAI(p)) st = `${esc(names()[p])} ${ONLINE ? 'is thinking…' : 'to play…'}`;
      else {
        st = `${chip(p)}<b>${nm[p]}</b> to roll` + (G.msg ? ` · ${G.msg}` : '');
        if (coachOn()) h += btn('coachCube', 'Coach', 'coach');
        if (canDouble(p)) h += btn('double', `Double to ${G.cube * 2}`);
        h += btn('roll', 'Roll', 'primary');
      }
      break;
    case 'moving':
      if (isAI(p)) st = `${esc(names()[p])} is moving…`;
      else {
        const left = need();
        st = G.required === 0 ? `${chip(p)}No legal moves. Tap Done.` : left > 0 ? `${chip(p)}<b>${nm[p]}</b>: ${left} move${left > 1 ? 's' : ''} left` : `${chip(p)}Tap <b>Done</b> to lock in, or Undo`;
        h = (coachOn() && G.required > 0 ? btn('hint', 'Hint', 'coach') : '') + btn('undo', 'Undo', '', !G.undo.length) + btn('done', 'Done', 'primary', left > 0);
      }
      break;
    case 'offer': {
      const t = 1 - G.offerFrom;
      if (isAI(t)) st = `${esc(names()[t])} is considering the double…`;
      else {
        st = `${chip(G.offerFrom)}<b>${nm[G.offerFrom]}</b> doubles to ${G.cube * 2}. ${nm[t]}: take or drop?`;
        h = (coachOn() ? btn('coachTake', 'Coach', 'coach') : '') + btn('drop', `Drop (−${G.cube})`) + btn('take', `Take at ${G.cube * 2}`, 'primary');
      }
      break;
    }
    case 'over': {
      const r = G.result, wn = nm[r.winner];
      const how = r.type === 'drop' ? `${nm[1 - r.winner]} dropped` : ['', 'single game', 'gammon', 'backgammon'][r.type];
      const verb = settings.mode === 'ai' && r.winner === 0 ? 'win' : 'wins';
      st = `${chip(r.winner)}<b>${wn} ${verb} ${r.points} point${r.points > 1 ? 's' : ''}</b> · ${how}`;
      h = G.resultHidden ? btn('results', 'Results') + btn('new', 'New game', 'primary') : '';
      if (!G.resultHidden) st = '';
      break;
    }
  }
  if (!ONLINE && G.variant && G.variant !== 'standard' && G.phase !== 'over') st = `<span class="minfo">${VARIANTS[G.variant].name}</span> ` + st;
  if (ONLINE && ONLINE.L && G.phase !== 'over') st = `<span class="minfo">${ONLINE.spectator ? 'Watching · ' : ''}${G.variant && G.variant !== 'standard' ? VARIANTS[G.variant].name + ' · ' : ''}${ONLINE.L.matchTo ? `Match to ${ONLINE.L.matchTo}` : 'One game'}${ONLINE.L.crawford ? ' · Crawford game' : ''}${ONLINE.busy ? ' · sending…' : ''}</span> ` + st;
  $('status').innerHTML = st;
  $('controls').innerHTML = h;
  const fm = $('fairMark'); if (fm) fm.hidden = !ONLINE;
}

function render() {
  renderHeader(); renderDice(); placeDice(); renderOverlay(); renderControls(); renderResult();
  autoTick();
  $('cubeTxt').textContent = G.cube === 1 && G.cubeOwner === -1 ? '64' : G.cube;
  $('cube').style.transform = `translate(${cubePos().x}px,${cubePos().y}px)`;
}

let toastT = null;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1500); }

// ---------- game variants ----------
const VARIANTS = {
  standard: { name: 'Backgammon', n: 15 },
  nack: { name: 'Nackgammon', n: 15, help: `<p>Normal backgammon rules, with one change to the start: each side has <b>4 checkers back</b> instead of 2.</p><ul><li>2 on the 24-point and 2 on the 23-point</li><li>4 on the mid-point (13), 3 on the 8-point, 4 on the 6-point</li></ul><p>Invented by Nick "Nack" Ballard to make games longer and more about skill: the extra back checkers mean more fighting, more hits and more priming battles. Doubling, gammons and backgammons work as usual.</p>` },
  hyper: { name: 'Hypergammon', n: 3, help: `<p>Backgammon with only <b>3 checkers each</b>, starting on your opponent's 1, 2 and 3 points (your 24, 23 and 22).</p><ul><li>All the normal rules: hitting, the bar, bearing off, doubling</li><li>First to bear off all 3 wins</li><li>Gammon if your opponent hasn't borne off any; backgammon if they still have one in your home board or on the bar</li></ul><p>Games take a few minutes and every roll matters. The computer plays it with the regular engine, which is tuned for 15 checkers, so treat its review as a rough guide.</p>` },
};
const NCH = () => (G && G.N) || 15;
function variantState(v) {
  const s = newState();
  if (v === 'nack') { s.pts.fill(0); s.pts[23] = 2; s.pts[22] = 2; s.pts[12] = 4; s.pts[7] = 3; s.pts[5] = 4; s.pts[0] = -2; s.pts[1] = -2; s.pts[11] = -4; s.pts[16] = -3; s.pts[18] = -4; }
  if (v === 'hyper') { s.pts.fill(0); s.pts[23] = 1; s.pts[22] = 1; s.pts[21] = 1; s.pts[0] = -1; s.pts[1] = -1; s.pts[2] = -1; s.off = [0, 0]; }
  return s;
}

// ---------- game flow ----------
function newGame(keepToken) {
  if (ONLINE) leaveOnline();
  token++;
  const vr = VARIANTS[settings.variant] ? settings.variant : 'standard';
  G = { s: variantState(vr), variant: vr, N: VARIANTS[vr].n, phase: 'opening', turn: 0, dice: null, diceCols: null, turnStart: null, remaining: [], required: 0, played: [], undo: [], cube: 1, cubeOwner: -1, offerFrom: null, result: null, sel: null, dests: null, msg: '', rec: [], gid: Date.now().toString(36), opening: true, couldDouble: false };
  if (LOOK && !ONLINE) { LOOK = null; buildBoard(); }
  vis = buildVis(G.s);
  layoutAll(true); render(); save();
  logEvent(settings.mode === 'pp' ? 'pp_game_start' : 'ai_game_start', settings.mode === 'ai' ? { level: settings.level } : null);
}

function beginMoving(p, d1, d2, cols) {
  G.turn = p; G.dice = [d1, d2]; G.diceCols = cols || [p, p];
  G.turnStart = cloneS(G.s);
  const { rem, req } = turnSetup(G.s, p, d1, d2);
  G.remaining = rem; G.required = req; G.played = []; G.undo = []; G.sel = null; G.dests = null; G.msg = ''; G.hintArrows = null;
  G.phase = 'moving';
  autoSelectBar();
}

function autoSelectBar() {
  G.sel = null; G.dests = null;
  if (!isAI(G.turn) && G.s.bar[G.turn] > 0 && need() > 0) {
    const d = destsFrom(BAR); if (d.size) { G.sel = BAR; G.dests = d; }
  }
}

function destsFrom(src) {
  const p = G.turn, map = new Map();
  const better = (a, b) => {
    if (!b) return true;
    if (a.path.length !== b.path.length) return a.path.length < b.path.length;
    if (a.ihit !== b.ihit) return !a.ihit;
    return a.path[0].die < b.path[0].die;
  };
  const q = [{ s: G.s, rem: G.remaining, need: need(), pos: src, path: [] }];
  while (q.length) {
    const n = q.shift();
    if (n.need <= 0) continue;
    for (const m of legalNextFrom(n.s, p, n.rem, n.need)) {
      if (m.from !== n.pos) continue;
      const path = n.path.concat([m]);
      const cand = { path, ihit: n.path.some(x => x.hit) };
      if (better(cand, map.get(m.to))) map.set(m.to, cand);
      if (m.to !== OFF) {
        const s2 = cloneS(n.s); applyMove(s2, p, m);
        const r2 = n.rem.slice(); r2.splice(r2.indexOf(m.die), 1);
        q.push({ s: s2, rem: r2, need: n.need - 1, pos: m.to, path });
      }
    }
  }
  return map;
}

function applyPath(path) {
  G.undo.push({ s: cloneS(G.s), remaining: G.remaining.slice(), played: G.played.slice(), vis: cloneVis(vis) });
  for (const m of path) {
    visMove(G.turn, m); applyMove(G.s, G.turn, m);
    G.remaining.splice(G.remaining.indexOf(m.die), 1); G.played.push(m);
  }
  autoSelectBar(); G.hintArrows = null;
  layoutAll(true); render();
}

// ---------- decided races end on the spot ----------
// Once no dice can change the result (see raceDecided), the winner's checkers come off, the game is scored,
// and a match moves on to its next game. Online the server checks the same rule before it scores anything.
let autoKey = '', autoT = null, barKey = '', barT = null;
// On the bar with nothing to decide: roll for the player, and play the entry when only one play (or none) exists.
// Any choice (a double they could offer, two ways to come in or move on) stays with the player.
function barAuto() {
  if (CUR !== 'game' || !G || isAI(G.turn) || G.offerFrom != null) return;
  if (ONLINE && (ONLINE.spectator || ONLINE.game.status !== 'active' || G.turn !== 0 || ONLINE.busy)) return;
  const p = G.turn, key = [G.phase, p, G.dice && G.dice.join(''), ONLINE ? ONLINE.game.version : G.gid, G.s.bar.join(), G.s.off.join()].join('|');
  if (key === barKey) return;
  if (G.phase === 'preroll' && G.s.bar[p] > 0 && !canDouble(p)) {
    barKey = key; clearTimeout(barT);
    barT = setTimeout(() => { if (barKey === key && G.phase === 'preroll' && G.turn === p) doRoll(); }, 700);
  } else if (G.phase === 'moving' && !G.played.length && G.turnStart && G.turnStart.bar[p] > 0) {
    const plays = allPlays(G.turnStart, p, G.dice[0], G.dice[1]);
    if (plays.length > 1) return;
    barKey = key; clearTimeout(barT);
    barT = setTimeout(() => {
      if (barKey !== key || G.phase !== 'moving' || G.played.length) return;
      if (plays.length === 1) applyPath(plays[0].moves);
      setTimeout(() => { if (G.phase === 'moving' && need() === 0) done(); }, plays.length ? 650 : 0);
    }, 900);
  }
}
function autoTick() {
  barAuto();
  if (CUR !== 'game' || !G || G.phase !== 'preroll' || G.offerFrom != null || isContact(G.s)) return;
  if (ONLINE && (ONLINE.spectator || ONLINE.game.status !== 'active')) return;
  const w = raceDecided(G.s, G.turn, NCH()); if (w < 0) return;
  const key = [G.turn, G.s.off, ONLINE ? ONLINE.game.version : G.gid].join('|');
  if (key === autoKey) return;
  autoKey = key; clearTimeout(autoT);
  toast('The game is mathematically decided');
  // online: the player to roll claims it at once; the other phone steps in if that doesn't happen
  autoT = setTimeout(() => {
    if (autoKey !== key || G.phase !== 'preroll') return;
    if (ONLINE) { if (!ONLINE.busy) onlineAct('claim'); return; }
    claimDecided(w);
  }, ONLINE && G.turn !== 0 ? 3500 : 900);
}
function claimDecided(w) {
  const l = 1 - w, type = G.s.off[l] > 0 ? 1 : 2;
  for (let i = 0; i < 24; i++) if (w === 0 ? G.s.pts[i] > 0 : G.s.pts[i] < 0) G.s.pts[i] = 0;
  G.s.off[w] = NCH();
  vis = buildVis(G.s); layoutAll(true);
  endGame(w, type, false);
}

// dice order: the leftmost die not yet played is the one a tap uses
function diceOrder() {
  const left = G.remaining.slice(), order = [];
  for (const v of G.dice) { const i = left.indexOf(v); if (i >= 0) { order.push(v); left.splice(i, 1); } }
  return order.concat(left);
}
function onDiceTap() {
  if (!G) return;
  if (G.phase === 'preroll' && !isAI(G.turn) && !G.offerFrom) { doRoll(); return; }
  if (G.phase !== 'moving' || isAI(G.turn) || !G.dice || G.dice[0] === G.dice[1] || G.played.length) return;
  G.dice = [G.dice[1], G.dice[0]]; if (G.diceCols) G.diceCols = [G.diceCols[1], G.diceCols[0]];
  SFX.move(); buzz(10); renderDice();
}
function onBoardTap(loc) {
  if (G.phase !== 'moving' || isAI(G.turn) || need() <= 0) return;
  const p = G.turn, sg = p === 0 ? 1 : -1;
  const dkey = loc === 'OFF' ? OFF : loc === 'BAR' ? null : +loc;
  if (G.sel != null && dkey != null && G.dests && G.dests.has(dkey)) { applyPath(G.dests.get(dkey).path); return; }
  if (settings.tapMove !== 'pick') {
    // one tap moves the checker by the leftmost die; if that die can't move it, the other die does
    let from = null;
    if (G.s.bar[p] > 0) from = BAR;
    else if (dkey != null && dkey !== OFF && G.s.pts[dkey] * sg > 0) from = dkey;
    if (from === null) return;
    const legal = legalNextFrom(G.s, p, G.remaining, need()).filter(m => m.from === from);
    if (!legal.length) { toast('No legal move from there'); return; }
    const m = diceOrder().map(v => legal.find(x => x.die === v)).find(Boolean);
    G.sel = null; G.dests = null;
    applyPath([m]);
    return;
  }
  let src = null;
  if (G.s.bar[p] > 0) src = BAR;
  else if (dkey != null && dkey !== OFF && G.s.pts[dkey] * sg > 0) src = dkey;
  if (src === null || (G.sel === src && src !== BAR)) { G.sel = null; G.dests = null; renderOverlay(); return; }
  const d = destsFrom(src);
  if (!d.size) { G.sel = null; G.dests = null; renderOverlay(); toast('No legal move from there'); return; }
  G.sel = src; G.dests = d;
  renderOverlay();
}

function undo() {
  const u = G.undo.pop(); if (!u) return;
  G.s = u.s; G.remaining = u.remaining; G.played = u.played; vis = u.vis;
  autoSelectBar(); layoutAll(true); render();
}

function stuckForAnyRoll(s, p) {
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) if (turnSetup(s, p, a, b).req > 0) return false;
  return true;
}
function done() {
  if (G.phase !== 'moving' || need() > 0) return;
  if (ONLINE) { const mv = G.played.map(m => ONLINE.me === 1 ? mirM(m) : m).map(m => ({ from: m.from, to: m.to, die: m.die })); onlineAct('move', { moves: mv }); return; }
  const p = G.turn;
  G.undo = []; G.sel = null; G.dests = null; G.hintArrows = null;
  G.rec.push({ t: 'turn', p, s0: G.turnStart, dice: G.dice.slice(), cube: { v: G.cube, o: G.cubeOwner }, couldDouble: !!G.couldDouble, opening: !!G.opening, s1: cloneS(G.s) });
  G.opening = false;
  if (G.s.off[p] === NCH()) { endGame(p, winType(G.s, p), false); return; }
  G.turn = 1 - p; G.phase = 'preroll'; G.turnStart = null; G.played = []; G.remaining = []; G.required = 0; G.msg = '';
  // No legal move with any roll (e.g. on the bar against a closed board): skip that player's turn.
  if (stuckForAnyRoll(G.s, G.turn) && !stuckForAnyRoll(G.s, p)) {
    const nm = names()[G.turn];
    G.rec.push({ t: 'skip', p: G.turn });
    G.msg = `${nm} can't move with any roll, turn skipped`;
    toast(`${nm} ${settings.mode === 'ai' && G.turn === 0 ? 'are' : 'is'} closed out. Turn skipped`);
    G.turn = p;
  }
  render(); save();
  if (isAI(G.turn)) aiTurn();
}

function doRoll() {
  if (ONLINE) { if (G.phase === 'preroll' && G.turn === 0 && !ONLINE.busy) { rollAnim(); $('dicebox').classList.add('waiting'); onlineAct('roll').finally(() => $('dicebox').classList.remove('waiting')); } return; }
  if (G.phase === 'opening') {
    const a = rollDie(), b = rollDie();
    G.dice = [a, b]; G.diceCols = [0, 1];
    if (a === b) { G.msg = `Both rolled ${a}. Roll again.`; rollAnim(); render(); save(); return; }
    const first = a > b ? 0 : 1;
    beginMoving(first, a, b, [0, 1]);
    rollAnim(); render(); save();
    toast(`${names()[first]} ${settings.mode === 'ai' && first === 0 ? 'go' : 'goes'} first`);
    if (isAI(first)) aiTurn();
    return;
  }
  if (G.phase !== 'preroll') return;
  G.couldDouble = canDouble(G.turn);
  beginMoving(G.turn, rollDie(), rollDie());
  rollAnim(); render(); save();
}

function offerDouble(p) {
  if (G.phase !== 'preroll' || G.turn !== p || !canDouble(p)) return;
  if (ONLINE) { onlineAct('double'); return; }
  G.rec.push({ t: 'double', p, s0: cloneS(G.s), cube: { v: G.cube, o: G.cubeOwner } });
  G.phase = 'offer'; G.offerFrom = p; G.msg = ''; SFX.cube(); buzz(30);
  render(); save();
  if (isAI(1 - p)) aiRespond();
}
function takeDouble() {
  if (G.phase !== 'offer') return;
  if (ONLINE) { onlineAct('take'); return; }
  const taker = 1 - G.offerFrom;
  G.rec.push({ t: 'take', p: taker, s0: cloneS(G.s), cube: { v: G.cube, o: G.cubeOwner } });
  G.cube *= 2; G.cubeOwner = taker; G.turn = G.offerFrom; G.phase = 'preroll'; G.offerFrom = null;
  G.msg = `${names()[taker]} took. Cube at ${G.cube}`;
  render(); save();
  if (isAI(G.turn)) aiTurn();
}
function dropDouble() {
  if (G.phase !== 'offer') return;
  if (ONLINE) { onlineAct('drop'); return; }
  G.rec.push({ t: 'drop', p: 1 - G.offerFrom, s0: cloneS(G.s), cube: { v: G.cube, o: G.cubeOwner } });
  endGame(G.offerFrom, 'drop', true);
}
function endGame(w, type, dropped) {
  const pts = dropped ? G.cube : G.cube * type;
  score[w] += pts;
  G.result = { winner: w, points: pts, type };
  G.phase = 'over';
  saveHistory();
  if (settings.mode === 'ai') logEvent('ai_game_end', { level: settings.level, won: w === 0, points: pts });
  render(); save();
  if (settings.mode !== 'ai' || w === 0) SFX.win();
  checkUnlocks();
}

// ---------- AI ----------
async function aiTurn() {
  if (ONLINE) return;
  if (aiTok === token) return;
  const tk = token; aiTok = tk;
  try {
    while (tk === token && isAI(G.turn) && (G.phase === 'preroll' || G.phase === 'moving')) {
      if (G.phase === 'preroll') {
        render(); await sleep(450); await frame(); if (tk !== token) return;
        if (canDouble(1) && await aiWantsDouble()) { if (tk !== token) return; offerDouble(1); return; }
        if (tk !== token) return;
        G.couldDouble = canDouble(1);
        beginMoving(1, rollDie(), rollDie()); rollAnim(); render(); save();
        await sleep(650); if (tk !== token) return;
      }
      if (G.phase === 'moving') {
        await frame();
        const moves = await aiChooseMoves();
        if (tk !== token) return;
        if (moves && moves.length) for (const m of moves) { applyPath([m]); await sleep(430); if (tk !== token) return; }
        else { render(); await sleep(900); if (tk !== token) return; toast('Computer has no move'); }
        await sleep(250); if (tk !== token) return;
        done();
      }
    }
  } finally { if (aiTok === tk) aiTok = null; }
}
async function aiRespond() {
  if (ONLINE) return;
  const tk = token; await sleep(700); await frame(); if (tk !== token || G.phase !== 'offer') return;
  const take = await aiWantsTake();
  if (tk !== token || G.phase !== 'offer') return;
  if (take) { toast(`Computer takes. Cube at ${G.cube * 2}`); takeDouble(); }
  else { toast('Computer drops'); dropDouble(); }
}

// ---------- analysis engine (Web Worker) ----------
const Eng = { w: null, ready: false, failed: false, id: 0, pend: new Map() };
Eng.readyP = new Promise(r => { Eng._resolve = r; });
function engCall(type, a, transfer, onProgress) {
  return new Promise((res, rej) => {
    const id = ++Eng.id; Eng.pend.set(id, { res, rej, onProgress });
    Eng.w.postMessage({ id, type, a }, transfer || []);
  });
}
// a second engine for long jobs (reviews, drills), so the computer opponent never waits behind them
const Eng2 = { w: null, id: 0, pend: new Map(), ready: null };
function engCallBg(type, a, transfer, onProgress) {
  if (!Eng2.ready) Eng2.ready = (async () => {
    Eng2.w = new Worker(URL.createObjectURL(new Blob([$('workerSrc').textContent], { type: 'text/javascript' })));
    Eng2.w.onmessage = e => {
      const d = e.data, p = Eng2.pend.get(d.id); if (!p) return;
      if (d.progress !== undefined) { if (p.onProgress) p.onProgress(d.progress); return; }
      Eng2.pend.delete(d.id);
      if (d.error) p.rej(new Error(d.error)); else p.res(d.r);
    };
    const j = await (await fetch('engine_data.json')).json();
    const dec = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
    const w = dec(j.w), b = dec(j.b);
    await new Promise((res, rej) => { const id = ++Eng2.id; Eng2.pend.set(id, { res, rej }); Eng2.w.postMessage({ id, type: 'init', a: { w, b } }, [w, b]); });
  })();
  return Eng2.ready.then(() => new Promise((res, rej) => {
    const id = ++Eng2.id; Eng2.pend.set(id, { res, rej, onProgress });
    Eng2.w.postMessage({ id, type, a }, transfer || []);
  }));
}
async function initEngine() {
  try {
    const src = $('workerSrc').textContent;
    Eng.w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    Eng.w.onmessage = e => {
      const d = e.data, p = Eng.pend.get(d.id); if (!p) return;
      if (d.progress !== undefined) { if (p.onProgress) p.onProgress(d.progress); return; }
      Eng.pend.delete(d.id);
      if (d.error) p.rej(new Error(d.error)); else p.res(d.r);
    };
    const resp = await fetch('engine_data.json');
    if (!resp.ok) throw new Error('engine data ' + resp.status);
    const j = await resp.json();
    const dec = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
    const w = dec(j.w), b = dec(j.b);
    await engCall('init', { w, b }, [w, b]);
    Eng.ready = true;
  } catch (e) { Eng.failed = true; console.warn('engine unavailable', e); }
  Eng._resolve(Eng.ready);
  render();
  pendingAnalyses();
}
async function engineOK() {
  if (Eng.ready) return true;
  if (Eng.failed) return false;
  return Promise.race([Eng.readyP, sleep(6000).then(() => false)]);
}
const cubeNow = () => ({ v: G.cube, o: G.cubeOwner });
function useEngineAI() { return settings.level !== 'easy'; }

async function aiWantsDouble() {
  if (useEngineAI() && await engineOK()) {
    try { return await engCall('aiDouble', { s: G.s, p: 1, cube: cubeNow(), level: settings.level }); } catch (e) { }
  }
  return aiShouldDouble(G.s, 1, 'normal');
}
async function aiWantsTake() {
  if (useEngineAI() && await engineOK()) {
    try { return await engCall('aiTake', { s: G.s, doubler: G.offerFrom, cube: cubeNow(), level: settings.level }); } catch (e) { }
  }
  return aiShouldTake(G.s, G.offerFrom, 'normal');
}
// returns engine move objects with hit flags, validated against the rules engine
async function aiChooseMoves() {
  if (useEngineAI() && await engineOK()) {
    try {
      const mv = await engCall('aiMove', { s: G.s, p: 1, d1: G.dice[0], d2: G.dice[1], cube: cubeNow(), level: settings.level });
      const v = validateMoves(G.s, 1, mv || []);
      if (v) return v;
    } catch (e) { console.warn(e); }
  }
  const pick = aiPick(G.s, 1, G.dice[0], G.dice[1], settings.level === 'easy' ? 'easy' : 'normal');
  return pick ? pick.moves : [];
}
function validateMoves(s0, p, list) {
  const s = cloneS(s0), out = [];
  for (const m of list) {
    const c = singleMoves(s, p, m.die).find(x => x.from === m.from && x.to === m.to);
    if (!c) return null;
    applyMove(s, p, c); out.push(c);
  }
  if (out.length !== G.required) return null;
  return out;
}

// ---------- arrows & static boards ----------
function arrowsSVG(s0, p, moves, color, dash) {
  const sg = p === 0 ? 1 : -1, s = cloneS(s0);
  let h = '', k = 0;
  const cnt = key => key === 'B0' ? s.bar[0] : key === 'B1' ? s.bar[1] : key === 'O0' ? s.off[0] : key === 'O1' ? s.off[1] : Math.abs(s.pts[key]);
  for (const m of moves) {
    const fk = m.from === BAR ? 'B' + p : m.from;
    const nf = cnt(fk), a = posFor(fk, Math.max(0, nf - 1), Math.max(1, nf));
    let b;
    if (m.to === OFF) b = { x: colX(13), y: p === 0 ? H - M - 60 : M + 60 };
    else { const own = s.pts[m.to] * sg > 0 ? Math.abs(s.pts[m.to]) : 0; b = posFor(m.to, own, own + 1); }
    const c = singleMoves(s, p, m.die).find(x => x.from === m.from && x.to === m.to);
    if (c) applyMove(s, p, c);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
    const bend = Math.min(60, L * 0.25) * (k % 2 ? -1 : 1);
    const cx = mx - dy / L * bend, cy = my + dx / L * bend;
    h += `<path d="M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}" fill="none" stroke="#0b0f0d" stroke-width="8" stroke-linecap="round" opacity=".55"/>`;
    h += `<path d="M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}" fill="none" stroke="${color}" stroke-width="4.5" stroke-linecap="round" ${dash ? 'stroke-dasharray="9 7"' : ''}/>`;
    const ang = Math.atan2(b.y - cy, b.x - cx);
    const ax = b.x - Math.cos(ang) * 4, ay = b.y - Math.sin(ang) * 4;
    h += `<path d="M${ax + Math.cos(ang) * 6} ${ay + Math.sin(ang) * 6}L${ax + Math.cos(ang + 2.5) * 13} ${ay + Math.sin(ang + 2.5) * 13}L${ax + Math.cos(ang - 2.5) * 13} ${ay + Math.sin(ang - 2.5) * 13}Z" fill="${color}" stroke="#0b0f0d" stroke-width="1.5"/>`;
    k++;
  }
  return h;
}
function checkerSVG(x, y, black, slab) {
  return `<g transform="translate(${x},${y}) scale(1,${slab ? 0.3 : 1})">${checkerShape(EQ('checkers'), black ? 1 : 0, 'cg')}</g>`;
}
let staticBoardN = 0;
function staticBoard(s, opt) { return withClassic(() => staticBoardInner(s, opt)); }
function staticBoardInner(s, opt) {
  opt = opt || {};
  let h = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" class="sboard">` + boardBase();
  const lab = (x, y, n, black) => `<text x="${x}" y="${y + 6}" text-anchor="middle" font-size="16" font-weight="800" fill="${black ? '#f2f2f2' : '#222'}" font-family="-apple-system,system-ui,sans-serif">${n}</text>`;
  for (let k = 0; k < 24; k++) {
    const v = s.pts[k], n = Math.abs(v); if (!n) continue;
    for (let j = 0; j < n; j++) { const q = posFor(k, j, n); h += checkerSVG(q.x, q.y, v < 0); }
    if (n > 5) { const q = posFor(k, n - 1, n); h += lab(q.x, q.y, n, v < 0); }
  }
  for (const p of [0, 1]) {
    for (let j = 0; j < s.bar[p]; j++) { const q = posFor('B' + p, j, s.bar[p]); h += checkerSVG(q.x, q.y, p === 1); }
    for (let j = 0; j < s.off[p]; j++) { const q = posFor('O' + p, j, s.off[p]); h += checkerSVG(q.x, q.y, p === 1, true); }
  }
  if (opt.cube) {
    const c = opt.cube, q = c.o === 0 ? { x: colX(13), y: H - M - 21 } : c.o === 1 ? { x: colX(13), y: M + 21 } : { x: colX(6), y: H / 2 };
    h += `<g transform="translate(${q.x},${q.y})">${cubeSVG(c.v === 1 && c.o === -1 ? 64 : c.v).replace('id="cubeTxt"', '')}</g>`;
  }
  if (opt.dice) {
    const cx = opt.diceP === 0 ? M + 9.5 * C : M + 3 * C;
    opt.dice.forEach((v, i) => { h += `<g transform="translate(${cx - 32 + i * 36},${H / 2 - 15})"><svg width="30" height="30" viewBox="0 0 28 28">${dieSVG(v, opt.diceP === 1)}</svg></g>`; });
  }
  for (const a of opt.arrows || []) h += arrowsSVG(s, a.p, a.moves, a.color, a.dash);
  // unique ids per static board: Safari mis-resolves duplicate gradient ids across the page
  const sfx = '_s' + (++staticBoardN);
  h = h.replace(/id="(\w+)"/g, `id="$1${sfx}"`).replace(/url\(#(\w+)\)/g, `url(#$1${sfx})`);
  return h + '</svg>';
}

// ---------- coach (practice vs computer only) ----------
function coachOn() { return settings.coach && settings.mode === 'ai'; }
function modal(title, bodyHtml, buttons, collect) {
  return new Promise(res => {
    $('mTitle').textContent = title;
    $('mBody').innerHTML = bodyHtml;
    $('mBtns').innerHTML = buttons.map((b, i) => `<button class="b ${b.cls || ''}" data-i="${i}">${b.label}</button>`).join('');
    $('modalWrap').classList.add('open');
    $('mBtns').onclick = e => { const t = e.target.closest('[data-i]'); if (!t) return; modal.lastValue = collect ? collect() : undefined; $('modalWrap').classList.remove('open'); res(buttons[+t.dataset.i].v); };
  });
}
const fmtEq = e => (e >= 0 ? '+' : '−') + Math.abs(e).toFixed(3);
const pct = x => Math.round(x * 100) + '%';
const GRADE_LABEL = { best: 'Best', good: 'Good', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder', forced: 'Forced' };
function gradeChip(g) { return `<span class="gchip g-${g}">${GRADE_LABEL[g] || g}</span>`; }
// chess.com-style verdict: says plainly how bad it was and what it did to the winning chances
function coachHtml(g, P, m) {
  const you = isYou(P), w0 = m.bestWin, w1 = m.played && m.played.win;
  const tag = { blunder: ['??', 'Blunder.'], mistake: ['?', 'Mistake.'], inaccuracy: ['?!', 'Inaccuracy.'] }[g];
  if (!tag) return '';
  let line = '';
  if (w0 != null && w1 != null && w0 - w1 >= 0.01) line = `${you ? 'Your' : poss(P)} winning chances drop from ${pct(w0)} to ${pct(w1)}.`;
  else line = 'The win chances barely move, but it gives away gammons or cube value.';
  return `<div class="coach c-${g}"><span class="cIc">${tag[0]}</span><div><b>${tag[1]}</b> ${esc(line)}</div></div>`;
}
function whyHtml(why) { return why && why.length ? `<ul class="why">${why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''; }
function esc(t) { return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function coachHint() {
  if (!await engineOK()) { toast('Coach needs the analysis engine'); return; }
  const tk = token;
  $('status').innerHTML = 'Coach is thinking…';
  const r = await engCall('analyzeMove', { s: G.turnStart, p: G.turn, d1: G.dice[0], d2: G.dice[1], cube: cubeNow(), played: null, plies: 1 });
  if (tk !== token || G.phase !== 'moving') return;
  if (r.forced || !r.cands) { renderControls(); toast(r.none ? 'No legal moves' : 'Only one legal move'); return; }
  const top = r.cands[0].eq;
  const rows = r.cands.slice(0, 3).map((c, i) => `<div class="crow"><span>${i + 1}. <b>${esc(c.text)}</b></span><span>${i === 0 ? 'best' : fmtEq(c.eq - top)}</span></div>`).join('');
  const v = await modal('Coach: best moves', `${rows}<p class="mnote">Win chance with the best move: ${pct(r.cands[0].win)}.</p>`,
    [{ label: 'Close', v: 'close' }, { label: G.played.length ? 'Undo & show' : 'Show on board', v: 'show', cls: 'primary' }]);
  if (v === 'show' && tk === token && G.phase === 'moving') {
    while (G.undo.length) undo();
    G.hintArrows = r.cands[0].moves;
  }
  render();
}
async function onDone() {
  if (!(coachOn() && !isAI(G.turn) && G.required > 0)) { done(); return; }
  if (!await engineOK()) { done(); return; }
  const tk = token;
  $('status').innerHTML = 'Coach is checking your move…';
  let r;
  try { r = await engCall('analyzeMove', { s: G.turnStart, p: G.turn, d1: G.dice[0], d2: G.dice[1], cube: cubeNow(), played: G.s, plies: 1 }); } catch (e) { done(); return; }
  if (tk !== token || G.phase !== 'moving') return;
  if (!r.played || r.err < 0.06) { done(); return; }
  const body = `<p>You played <b>${esc(r.played.text)}</b>. The best move is <b>${esc(r.best.text)}</b>. Yours costs ${r.err.toFixed(3)} in equity.</p>${whyHtml(r.why)}`;
  const v = await modal(r.grade === 'blunder' ? 'Coach: that\'s a blunder' : 'Coach: that\'s a mistake', body,
    [{ label: 'Keep my move', v: 'keep' }, { label: 'Show best', v: 'show' }, { label: 'Try again', v: 'retry', cls: 'primary' }]);
  if (tk !== token || G.phase !== 'moving') return;
  if (v === 'keep') done();
  else { while (G.undo.length) undo(); if (v === 'show') G.hintArrows = r.best.moves; render(); }
}
async function coachCube() {
  if (!await engineOK()) { toast('Coach needs the analysis engine'); return; }
  const tk = token;
  const r = await engCall('cube', { s: G.s, p: G.turn, cube: cubeNow(), plies: 1 });
  if (tk !== token) return;
  const can = canDouble(G.turn);
  const adv = !can ? 'You can\'t double right now (your opponent owns the cube).' : r.shouldDouble ? (r.shouldTake ? 'Double. Your opponent should take.' : 'Double. Your opponent should drop.') : (r.ND > r.DP ? 'Don\'t double: you\'re too good. Play on for a gammon.' : 'No double yet. Just roll.');
  await modal('Coach: cube advice', `<p><b>${adv}</b></p><p class="mnote">You win ${pct(r.win)} (gammons ${pct(r.wing)}, losing gammons ${pct(r.loseg)}).</p><div class="eqt"><span>No double</span><b>${fmtEq(r.ND)}</b><span>Double, take</span><b>${fmtEq(r.DT)}</b><span>Double, pass</span><b>${fmtEq(r.DP)}</b></div>`, [{ label: 'Got it', v: 1, cls: 'primary' }]);
}
async function coachTake() {
  if (!await engineOK()) { toast('Coach needs the analysis engine'); return; }
  const tk = token;
  const r = await engCall('cube', { s: G.s, p: G.offerFrom, cube: cubeNow(), plies: 1 });
  if (tk !== token) return;
  const takeEq = -r.DT, dropEq = -r.DP;
  await modal('Coach: take or drop?', `<p><b>${takeEq >= dropEq ? 'Take.' : 'Drop.'}</b> ${takeEq >= dropEq ? 'You lose less on average by playing on at the higher cube.' : 'Playing on would cost more than giving up the current stake.'}</p><p class="mnote">Your winning chances: ${pct(1 - r.win)}.</p><div class="eqt"><span>Take</span><b>${fmtEq(takeEq)}</b><span>Drop</span><b>${fmtEq(dropEq)}</b></div>`, [{ label: 'Got it', v: 1, cls: 'primary' }]);
}

// ---------- history ----------
const HKEY = 'bg-history-v1';
let HIST = [];
function loadHistory() { try { HIST = JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (e) { HIST = []; } }
function storeHistory() {
  // keep full analysis for the latest 12 games, summaries for the rest
  HIST = HIST.slice(-60);
  HIST.forEach((h, i) => { if (i < HIST.length - 12 && h.an) { h.sum = h.an.summary; delete h.an; } });
  for (let tries = 0; tries < 5; tries++) {
    try { localStorage.setItem(HKEY, JSON.stringify(HIST)); return; }
    catch (e) { const old = HIST.find(h => h.an); if (old) { old.sum = old.an.summary; delete old.an; } else HIST.shift(); }
  }
}
function saveHistory() {
  if (HIST.some(h => h.id === G.gid)) return;
  HIST.push({ id: G.gid, date: Date.now(), mode: settings.mode, level: settings.level, variant: G.variant || 'standard', names: names(), result: G.result, rec: G.rec, an: null, sum: null, cube: G.cube });
  storeHistory();
}
const lastHistoryId = () => HIST.length ? HIST[HIST.length - 1].id : null;
const analyzing = new Map();
function analyzeEntry(h, onProgress) {
  if (h.an) return Promise.resolve(h.an);
  if (analyzing.has(h.id)) { const a = analyzing.get(h.id); if (onProgress) a.listeners.push(onProgress); return a.p; }
  const st = { listeners: onProgress ? [onProgress] : [] };
  st.p = (async () => {
    if (!await engineOK()) throw new Error('engine unavailable');
    // background reviews wait until a live online match is over, so they never compete with play
    if (!onProgress) while (ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active') await sleep(3000);
    const ctx = h.match && !(h.rec[0] && h.rec[0].t === 'gamestart');
    const an = await engCallBg('analyzeGame', { rec: ctx ? [{ t: 'ctx', match: h.match }, ...h.rec] : h.rec, plies: 1 }, null, f => st.listeners.forEach(l => l(f)));
    if (ctx) an.events = an.events.slice(1);
    h.an = an; h.sum = an.summary; storeHistory();
    if (h.onlineGame && typeof shareSummary === 'function') await shareSummary(h).catch(() => { });
    if (G && G.gid === h.id) renderResult();
    checkUnlocks();
    return an;
  })();
  analyzing.set(h.id, st);
  st.p.finally(() => analyzing.delete(h.id));
  return st.p;
}
function pendingAnalyses() { } // games are analyzed only when someone opens Review

// ---------- review ----------
const RV = { h: null, items: [], idx: 0, filter: 'all' };
function overlayOpen(id, o) { $(id).classList.toggle('open', o); }
// a multi-game match is reviewed as one: every game's turns in order, with a marker where each game starts
function matchEntry(gameId) {
  const games = HIST.filter(h => h.onlineGame === gameId && h.gameNo).sort((a, b) => a.gameNo - b.gameNo);
  if (games.length < 2) return games[0] ? games[0].id : null;
  const id = 'o-' + gameId + '-match';
  let m = HIST.find(h => h.id === id);
  const n = games.reduce((a, g) => a + g.rec.length, 0);
  const ctxKey = games.map(g => g.match ? 1 : 0).join('');
  if (!m || m.nGames !== games.length || m.nRec !== n || m.ctxKey !== ctxKey) {
    const rec = [];
    for (const g of games) { rec.push({ t: 'gamestart', n: g.gameNo, match: g.match || null }); rec.push(...g.rec); }
    const last = games[games.length - 1], won = games.reduce((a, g) => { a[g.result.winner] += g.result.points; return a; }, [0, 0]);
    if (m) HIST.splice(HIST.indexOf(m), 1);
    m = { ...last, id, gameNo: 0, nGames: games.length, nRec: n, ctxKey, match: null, rec, an: null, sum: null, matchScore: won,
      result: { winner: won[0] >= won[1] ? 0 : 1, points: Math.max(won[0], won[1]), type: 1 } };
    HIST.push(m); storeHistory();
  }
  return id;
}
async function openReview(id) {
  let h = HIST.find(x => x.id === id);
  if (h && h.onlineGame && typeof backfillMatch === 'function' && await backfillMatch(h.onlineGame)) {
    const nid = h.nGames ? matchEntry(h.onlineGame) : id; h = HIST.find(x => x.id === nid) || h;
  }
  overlayOpen('review', true);
  if (!h) { $('revBody').innerHTML = `<p class="empty">No finished game to review yet.</p>`; return; }
  RV.h = h; RV.idx = 0; logEvent('review_open', { mode: h.mode });
  if (!h.an) {
    if (!h.rec || !h.rec.length) { $('revBody').innerHTML = `<p class="empty">This game has no moves to review.</p>`; return; }
    $('revBody').innerHTML = `<div class="prog"><div class="pbar"><i id="pfill"></i></div><p id="ptext">Analyzing every move with the engine…</p></div>`;
    try {
      await analyzeEntry(h, f => { const el = $('pfill'); if (el) el.style.width = Math.round(f * 100) + '%'; });
    } catch (e) {
      $('revBody').innerHTML = `<p class="empty">The analysis engine isn't available here, so this game can't be reviewed.</p>`; return;
    }
    if (RV.h !== h) return;
  }
  buildReview();
}
const SKILL = [[2.5, 'World class'], [5, 'Expert'], [8, 'Advanced'], [12, 'Intermediate'], [18, 'Casual'], [1e9, 'Beginner']];
const skill = pr => SKILL.find(([t]) => pr <= t)[1];
const isYou = n => n === 'You';
const vb = (n, base, third) => isYou(n) ? base : third;
const poss = n => isYou(n) ? 'your' : n + '\'s';
const ptsTxt = x => x < 0.005 ? 'nothing' : `about ${x.toFixed(2)} point${x >= 0.995 && x < 1.005 ? '' : 's'}`;
function winBar(pName, p, w) {
  return `<div class="wbar ${p ? 'bb' : 'wb'}"><div class="wfill ${p ? 'b' : 'w'}" style="width:${Math.round(w * 100)}%"></div></div><div class="wlab"><span>${esc(pName)}: ${pct(w)} to win</span><span>${pct(1 - w)}</span></div>`;
}
function buildReview() {
  const h = RV.h, an = h.an, nm = h.names.map(plain);
  RV.items = [];
  let gn = 0;
  an.events.forEach((r, k) => {
    const ev = h.rec[k];
    if (ev.t === 'gamestart') { gn = ev.n; return; }
    if (h.nGames) r.gn = gn;
    if (r.cube) RV.items.push({ kind: 'cube', r, ev, g: r.cube.grade });
    if (r.move) RV.items.push({ kind: 'move', r, ev, g: r.move.forced ? 'forced' : (r.move.grade || 'good') });
  });
  const S = h.sum || an.summary;
  const luckTxt = p => { const d = S[p].luck - S[1 - p].luck; return `Dice: <b>${d > 0.3 ? 'better' : d < -0.3 ? 'worse' : 'about even'}</b>`; };
  const errs = c => [['blunder', 'blunder', 'blunders'], ['mistake', 'mistake', 'mistakes'], ['inaccuracy', 'inaccuracy', 'inaccuracies']].map(([k, one, many]) => `<span class="t-${k}">${c[k]} ${c[k] === 1 ? one : many}</span>`).join(' · ');
  const col = p => `<div class="scol"><div class="sname">${chip(p)}${esc(nm[p])}</div><div class="acc">${S[p].accuracy}${S[p].cubeN && mAcc(S[p]) != null ? `<span class="accM">(${mAcc(S[p])})</span>` : ''}<small>${S[p].cubeN && mAcc(S[p]) != null ? 'accuracy · (checkers only)' : 'accuracy'}</small></div>
    <div class="lvl">${skill(S[p].pr)}</div>
    <div class="srow"><span>Moves</span><b>${skill(S[p].moveErr)}</b></div>
    <div class="srow"><span>Cube</span><b>${S[p].cubeN ? skill(S[p].cubeErr) : 'no decisions'}</b></div>
    <div class="serrs">${errs(S[p].counts)}</div>
    <div class="sluck">${luckTxt(p)}</div></div>`;
  $('revBody').innerHTML = `<div class="summary">${col(0)}${col(1)}</div>${luckCard(h, S)}
    <details class="explain"><summary>What do these mean?</summary>
      <p><b>Accuracy</b> (0–100) scores how close each decision was to the best one, cube included. The number in brackets leaves the cube out and scores checker moves only. The <b>level</b> under it comes from the overall number.</p>
      <p><b>Grades</b> say how many points a decision cost on average, compared with the best choice: inaccuracy 0.03–0.06, mistake 0.06–0.12, blunder 0.12 or more. A game is usually worth 1 point times the cube, so a blunder throws away more than a tenth of a game.</p>
      <p><b>Dice</b>: each roll is compared with the average of all 36 possible rolls in that spot. A <b>big roll</b> gained at least a fifth of a game that way; a <b>bad roll</b> lost that much. <b>All rolls together</b> adds up every roll, small ones included, in points; the bar compares those two totals, so it can lean the other way from the big and bad roll counts. The verdict weighs how much the dice helped the winner against how many points each side gave away with mistakes.</p>
      <p><b>In a match</b> the score changes what matters: a gammon can be worth nothing (in the Crawford game when the leader only needs one point) or everything, and there is no cube in the Crawford game. Reviews weigh every move by the match score, so errors are in the same points as a money game.</p>
      <p class="mnote">Analysis by GNU Backgammon's neural nets, looking one roll ahead.</p></details>
    <div class="revMain"><div><div id="revBoard"></div><div class="legend" id="revLegend"></div></div><div id="revDetail"></div></div>
    <div class="revNav"><button class="b" id="revPrev">‹ Prev</button><div class="seg" id="revFilter"><button data-v="all">All</button><button data-v="err">Errors</button></div>${h.mode === 'pp' ? '' : `<button class="b small" id="revWho">Mine</button>`}<button class="b" id="revNext">Next ›</button></div>
    <div id="revList"></div>`;
  $('revPrev').onclick = () => stepReview(-1);
  $('revNext').onclick = () => stepReview(1);
  $('revFilter').onclick = e => { const v = e.target.dataset.v; if (!v) return; RV.filter = v; const vi = visibleItems(); if (!vi.includes(RV.idx)) RV.idx = vi[0] ?? 0; renderReview(); };
  RV.mine = h.mode !== 'pp';
  if ($('revWho')) $('revWho').onclick = () => { RV.mine = !RV.mine; $('revWho').textContent = RV.mine ? 'Mine' : 'Both'; const vi = visibleItems(); if (!vi.includes(RV.idx)) RV.idx = vi[0] ?? 0; renderReview(); };
  RV.filter = 'err';
  const vi = visibleItems();
  RV.idx = vi.length ? vi[0] : 0;
  if (!vi.length) RV.filter = 'all';
  renderReview();
}
// plain-language dice summary: who the dice favored, big/bad roll counts, and whether luck or play decided it
const signedPts = x => (x >= 0 ? '+' : '−') + Math.abs(Math.round(x * 100) / 100).toFixed(2);
const fmtPts = x => (Math.round(x * 100) / 100).toFixed(2) + ' pts';
function luckCard(h, S) {
  const nm = h.names.map(plain), an = h.an, BIG = 0.2;
  const big = [0, 0], bad = [0, 0];
  (an.events || []).forEach((r, k) => { const ev = h.rec[k]; if (!ev || r.luck === undefined || r.luck === null) return; if (r.luck >= BIG) big[ev.p]++; else if (r.luck <= -BIG) bad[ev.p]++; });
  const net = S[0].luck - S[1].luck, fav = net >= 0 ? 0 : 1, mag = Math.abs(net);
  const who = p => esc(nm[p]);
  const head = mag < 0.3 ? 'The dice were about even' : `The dice ${mag < 0.6 ? 'slightly' : mag < 1.2 ? 'clearly' : 'heavily'} favored ${who(fav) === 'You' ? 'you' : who(fav)}`;
  const pos = 50 + Math.max(-45, Math.min(45, -net / 1.5 * 45));
  let verdict = '';
  const r = h.result;
  if (r && (r.winner === 0 || r.winner === 1)) {
    const w = r.winner, l = 1 - w, wn = who(w), wv = wn === 'You' ? 'you' : wn;
    // Dice swings in one game are usually several times bigger than the points lost to mistakes, so comparing the two
    // sizes says "luck" almost every time. Instead, judge each side on its own: who played better, and who rolled better.
    const luckW = S[w].luck - S[l].luck, skillW = (S[l].totalErr || 0) - (S[w].totalErr || 0);
    const W_ = wn === 'You' ? 'You' : wn;
    const played = skillW > 0.05 ? 1 : skillW < -0.05 ? -1 : 0, diced = luckW > 0.3 ? 1 : luckW < -0.3 ? -1 : 0;
    if (played === 1 && diced <= 0) verdict = `<b>Won on skill.</b> ${W_} made fewer and smaller mistakes${diced < 0 ? ', even with worse dice' : ''}.`;
    else if (played === 1) verdict = `<b>Better play and better dice.</b> ${W_} made fewer mistakes, and the dice helped too.`;
    else if (played === 0) verdict = diced > 0 ? '<b>Even play, the dice decided it.</b> Both sides played about as well.' : '<b>Even game.</b> Both sides played about as well and the dice were close.';
    else verdict = diced > 0 ? `<b>The dice won this one.</b> ${who(l) === 'You' ? 'You' : who(l)} played better.` : `<b>A scrappy win.</b> ${who(l) === 'You' ? 'You' : who(l)} played better, but the result still went ${wv === 'you' ? 'your' : poss(wn)} way.`;
    verdict += `<div class="lcNote">Mistakes cost ${who(0)} ${fmtPts(S[0].totalErr || 0)} and ${who(1)} ${fmtPts(S[1].totalErr || 0)}. In a single game the dice usually swing more than that; skill shows over many games.</div>`;
  }
  return `<div class="luckCard"><div class="lcHead">${head}</div>
    <div class="tug"><span style="left:${pos}%"></span></div><div class="tugLab"><span>${who(0)}</span><span>${who(1)}</span></div>
    <div class="lcRows"><div class="lcH"><span></span><b>${who(0)}</b><b>${who(1)}</b></div><div><span>Big rolls</span><b>${big[0]}</b><b>${big[1]}</b></div><div><span>Bad rolls</span><b>${bad[0]}</b><b>${bad[1]}</b></div><div><span>All rolls together</span><b>${signedPts(S[0].luck)}</b><b>${signedPts(S[1].luck)}</b></div></div>
    ${verdict ? `<div class="lcVerdict">${verdict}</div>` : ''}</div>`;
}
function visibleItems() { return RV.items.map((it, i) => i).filter(i => (!RV.mine || RV.items[i].ev.p === 0) && (RV.filter === 'all' || ['inaccuracy', 'mistake', 'blunder'].includes(RV.items[i].g))); }
function stepReview(d) { const vi = visibleItems(); const k = vi.indexOf(RV.idx); const n = vi[Math.max(0, Math.min(vi.length - 1, (k < 0 ? 0 : k) + d))]; if (n !== undefined) { RV.idx = n; renderReview(); } }
function itemTitle(it, nm) {
  const ev = it.ev, who = nm[ev.p];
  const g = it.r.gn ? `G${it.r.gn} · ` : '';
  if (it.kind === 'move') return `${g}${who} rolled ${ev.dice[0]}-${ev.dice[1]}`;
  const a = it.r.cube.action;
  return `${g}${who} ${a === 'no double' ? 'didn\'t double' : a === 'double' ? `doubled to ${ev.cube.v * 2}` : a === 'take' ? vb(who, 'took', 'took') : 'dropped'}`;
}
function cubeExplain(it, nm) {
  const c = it.r.cube, ev = it.ev, p = ev.p, a = c.action;
  const doubler = a === 'take' || a === 'drop' ? 1 - p : p, D = nm[doubler], T = nm[1 - doubler];
  const ok = c.err < 0.001, cost = ptsTxt(c.err * ev.cube.v);
  let right, why;
  if (a === 'take' || a === 'drop') {
    const tw = 1 - c.win;
    right = c.shouldTake ? 'take' : 'drop';
    why = c.shouldTake
      ? `${T} ${vb(T, 'win', 'wins')} ${pct(tw)} here. That's enough to keep playing at double stakes: taking usually needs roughly 25% or more.`
      : `${T} only ${vb(T, 'win', 'wins')} ${pct(tw)}${c.wing > 0.15 ? `, and ${vb(T, 'lose', 'loses')} a gammon (double points) ${pct(c.wing)} of the time` : ''}. Playing on at double stakes loses more on average than giving up ${ev.cube.v} point${ev.cube.v > 1 ? 's' : ''} now.`;
    const did = a === 'take' ? 'took' : 'dropped';
    return { head: ok ? `Right call: ${T} ${did}.` : `${T} ${did}, but this was a ${right}.`, why, cost: ok ? '' : `Cost: ${cost}.`, win: c.win, who: D, whoP: doubler };
  }
  if (c.shouldDouble) { right = 'double'; why = `${D} ${vb(D, 'win', 'wins')} ${pct(c.win)} here, strong enough to double. ${c.shouldTake ? `${T} should take.` : `${T} should even drop.`}`; }
  else if (c.ND > c.DP) { right = 'no double'; why = `${D} ${vb(D, 'are', 'is')} too strong to double: ${T} would just drop, but playing on wins more, because ${D} ${vb(D, 'win', 'wins')} a gammon (double points) ${pct(c.wing)} of the time.`; }
  else { right = 'no double'; why = `${D} ${vb(D, 'win', 'wins')} ${pct(c.win)}. That's not enough yet: doubling usually needs roughly 70%, or a position that's about to swing.`; }
  const did = a === 'double' ? 'doubled' : 'didn\'t double';
  const head = ok ? `Right call: ${D} ${did}.` : (a === 'double' ? `${D} doubled too early.` : (c.ND > c.DP ? `${D} ${did}.` : `${D} should have doubled here.`));
  return { head, why, cost: ok ? '' : `Cost: ${cost}.`, win: c.win, who: D, whoP: doubler };
}
function renderReview() {
  const h = RV.h, nm = h.names.map(plain), it = RV.items[RV.idx];
  for (const b of $('revFilter').children) b.classList.toggle('on', b.dataset.v === RV.filter);
  const vi = visibleItems();
  $('revList').innerHTML = vi.length ? vi.map(i => { const x = RV.items[i]; return `<button class="ritem${i === RV.idx ? ' on' : ''}" data-i="${i}">${chip(x.ev.p)}<span class="rt">${esc(itemTitle(x, nm))}</span>${gradeChip(x.g)}</button>`; }).join('') : `<p class="empty">No errors in this game. Nice.</p>`;
  $('revList').onclick = e => { const t = e.target.closest('[data-i]'); if (t) { RV.idx = +t.dataset.i; renderReview(); } };
  if (!it) { $('revBoard').innerHTML = ''; $('revDetail').innerHTML = ''; $('revLegend').innerHTML = ''; return; }
  const ev = it.ev, p = ev.p, P = nm[p];
  let arrows = [], det = '', legend = '';
  if (it.kind === 'move') {
    const m = it.r.move;
    det = `<div class="dhead">${chip(p)}<b>${esc(itemTitle(it, nm))}</b>${gradeChip(it.g)}</div>`;
    if (m.none) det += `<p>No legal moves with this roll.</p>`;
    else if (m.forced) { det += `<p>Only one legal move: ${esc(m.cands[0].text)}.</p>`; arrows.push({ p, moves: m.cands[0].moves, color: '#4ade80' }); }
    else {
      const best = m.played.rank === 1;
      if (!best) arrows.push({ p, moves: m.best.moves, color: '#4ade80' });
      arrows.push({ p, moves: m.played.moves, color: best ? '#4ade80' : '#ffffff', dash: !best });
      legend = best ? `<span><i class="lg g"></i>${esc(P)}'s move (the best one)</span>` : `<span><i class="lg d"></i>${esc(isYou(P) ? 'Your' : P + '\'s')} move</span><span><i class="lg g"></i>Best move</span>`;
      if (best) det += `<p><b>${esc(P)} ${vb(P, 'found', 'found')} the best move:</b> ${esc(m.played.text)}.</p>`;
      else if (it.g === 'good') det += `<p>${esc(P)} played ${esc(m.played.text)}, nearly as good as the best move, ${esc(m.best.text)}. Cost: ${ptsTxt(m.err * ev.cube.v)}.</p>`;
      else {
        det += coachHtml(it.g, P, m);
        det += `<p>${esc(P)} played <b>${esc(m.played.text)}</b>. Better was <b class="t-best">${esc(m.best.text)}</b>.</p><p class="cost">Cost: ${ptsTxt(m.err * ev.cube.v)}.</p>`;
        det += whyHtml(m.why);
      }
      det += winBar(P, p, best ? m.best.win : m.cands.find(c => c.text === m.played.text)?.win ?? m.best.win);
      det += `<p class="mnote">Win chance after ${best ? 'this' : 'the played'} move. Moves are written from ${poss(P)} side: 13/7 means a checker from point 13 to point 7.</p>`;
      if (m.cands.length > 1) {
        const top = m.cands[0].eq;
        det += `<details class="more"><summary>Other options</summary>${m.cands.slice(0, 5).map((c, i) => `<div class="crow${c.text === m.played.text ? ' me' : ''}"><span>${i + 1}. ${esc(c.text)}</span><span>${i === 0 ? 'best' : '−' + Math.max(0, top - c.eq).toFixed(2) + ' pts'}</span></div>`).join('')}</details>`;
      }
    }
  } else {
    const x = cubeExplain(it, nm), c = it.r.cube;
    det = `<div class="dhead">${chip(p)}<b>${esc(itemTitle(it, nm))}</b>${gradeChip(it.g)}</div>`;
    det += `<p><b>${esc(x.head)}</b></p><p>${esc(x.why)}</p>${x.cost ? `<p class="cost">${esc(x.cost)}</p>` : ''}`;
    det += winBar(x.who, x.whoP, x.win);
    det += `<details class="more"><summary>Show the numbers</summary><p class="mnote">Average points per game for ${esc(x.who)}, at the current stake:</p><div class="eqt"><span>Don't double</span><b>${fmtEq(c.ND)}</b><span>Double, opponent takes</span><b>${fmtEq(c.DT)}</b><span>Double, opponent drops</span><b>${fmtEq(c.DP)}</b></div></details>`;
  }
  $('revBoard').innerHTML = staticBoard(ev.s0, { arrows, cube: ev.cube, dice: it.kind === 'move' ? ev.dice : null, diceP: p });
  $('revLegend').innerHTML = legend;
  $('revDetail').innerHTML = det;
  const L = $('revList'), on = L.querySelector('.ritem.on');
  if (on && (on.offsetTop < L.scrollTop || on.offsetTop > L.scrollTop + L.clientHeight - 50)) L.scrollTop = on.offsetTop - 40;
}

// ---------- stats & trends ----------
// error rate pooled over all decisions (a game with one cube decision shouldn't weigh as much as ten)
function pooled(sums, kind) {
  let e = 0, n = 0;
  for (const x of sums) { const s = x[0], cn = s.cubeN || 0, mn = Math.max(0, (s.decisions || 0) - cn);
    if (kind === 'cube') { e += (s.cubeErr || 0) * cn; n += cn; } else { e += (s.moveErr || 0) * mn; n += mn; } }
  return n ? e / n : 0;
}
function renderStats() {
  const games = HIST.filter(h => h.mode === 'ai' && (h.sum || h.an));
  const all = HIST.filter(h => h.mode === 'ai');
  let html = '';
  if (!all.length) { $('statsBody').innerHTML = `<div class="screenHead"><h2>Stats</h2></div><p class="empty">Play a game against the computer and your stats will show up here.</p>` + histList(); bindHist(); return; }
  const sums = games.map(h => h.sum || h.an.summary);
  const last = sums.slice(-10);
  const avg = (arr, f) => arr.length ? arr.reduce((a, x) => a + f(x), 0) / arr.length : 0;
  const wins = all.filter(h => h.result && h.result.winner === 0).length;
  const pts = all.reduce((a, h) => a + (h.result ? (h.result.winner === 0 ? 1 : -1) * h.result.points : 0), 0);
  html += `<div class="tiles">
    <div class="tile"><b>${all.length}</b><span>games vs computer</span></div>
    <div class="tile"><b>${Math.round(wins / all.length * 100)}%</b><span>won (${pts >= 0 ? '+' : ''}${pts} pts)</span></div>
    <div class="tile"><b>${last.length ? Math.round(avg(last, s => s[0].accuracy)) : '—'}</b><span>accuracy, last 10</span></div>
    <div class="tile"><b>${last.length ? avg(last, s => s[0].pr).toFixed(1) : '—'}</b><span>error rate, last 10</span></div>
    <div class="tile"><b>${last.length ? avg(last, s => s[0].counts.blunder).toFixed(1) : '—'}</b><span>blunders per game</span></div>
    <div class="tile"><b>${last.length ? fmtEq(avg(last, s => s[0].luck)) : '—'}</b><span>luck per game</span></div></div>`;
  if (sums.length >= 2) {
    html += `<h3>Accuracy over time</h3><div class="fig" id="accFig"><svg id="accSvg"></svg></div><p class="snote">Each dot is a game. The dashed line is your 5-game average.${last.length ? ` Over the last 10: checker play error rate ${pooled(last, 'move').toFixed(1)}${last.some(x => x[0].cubeN) ? `, cube ${pooled(last, 'cube').toFixed(1)} across ${last.reduce((a, x) => a + (x[0].cubeN || 0), 0)} cube decisions` : ''}.` : ''}</p>`;
  }
  html += histList();
  $('statsBody').innerHTML = '<div class="screenHead"><h2>Stats</h2></div>' + html; bindHist();
  if (sums.length >= 2) drawAcc(sums.map(s => s[0].accuracy));
}
function drawAcc(vals) {
  const s = $('accSvg'), W2 = s.clientWidth || 340, H2 = s.clientHeight || 170, pad = 28;
  const x = i => pad + (W2 - pad - 10) * (vals.length === 1 ? 0.5 : i / (vals.length - 1));
  const y = v => 10 + (H2 - 30) * (1 - v / 100);
  const ma = vals.map((v, i) => { const a = vals.slice(Math.max(0, i - 4), i + 1); return a.reduce((p, q) => p + q, 0) / a.length; });
  let h = '';
  for (const g of [25, 50, 75, 100]) h += `<line x1="${pad}" x2="${W2 - 6}" y1="${y(g)}" y2="${y(g)}" stroke="#2a3833"/><text x="${pad - 6}" y="${y(g) + 4}" text-anchor="end" font-size="11" fill="#9db0a7">${g}</text>`;
  h += `<polyline points="${vals.map((v, i) => x(i) + ',' + y(v)).join(' ')}" fill="none" stroke="#f2c14e" stroke-width="2.5" stroke-linejoin="round"/>`;
  if (vals.length >= 5) h += `<polyline points="${ma.map((v, i) => x(i) + ',' + y(v)).join(' ')}" fill="none" stroke="#9db0a7" stroke-width="1.5" stroke-dasharray="4 4"/>`;
  h += vals.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="#f2c14e" stroke="#0d1412" stroke-width="1.5"/>`).join('');
  s.setAttribute('viewBox', `0 0 ${W2} ${H2}`); s.innerHTML = h;
}
function histList() {
  if (!HIST.length) return '';
  return `<h3>Game history</h3><div class="hlist">${HIST.slice().reverse().map(h => {
    const r = h.result, sm = h.sum || (h.an && h.an.summary);
    const d = new Date(h.date), ds = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const res = h.nGames ? `Match ${h.matchScore[0]}–${h.matchScore[1]}` : r ? `${esc(h.names[r.winner])} +${r.points}` : '—';
    const acc = sm ? `${sm[0].accuracy} / ${sm[1].accuracy}` : 'not analyzed';
    return `<button class="hrow" data-id="${h.id}"><span><b>${esc(h.names[0])} vs ${esc(h.names[1])}</b><small>${ds}${h.mode === 'ai' ? ' · ' + esc(h.level) : ''}${h.nGames ? ` · whole match, ${h.nGames} games` : h.gameNo && h.mode === 'online' ? ` · game ${h.gameNo}` : ''}</small></span><span class="hres">${res}<small>accuracy ${acc}</small></span></button>`;
  }).join('')}</div>`;
}
function bindHist() { const l = $('statsBody').querySelector('.hlist'); if (l) l.onclick = e => { const t = e.target.closest('[data-id]'); if (t) openReview(t.dataset.id); }; }

// ---------- persistence ----------
const KEY = 'bg-v2';
function save() {
  if (ONLINE) return;
  try {
    const g = Object.assign({}, G, { undo: [], sel: null, dests: null });
    if (G.phase === 'moving') { g.s = G.turnStart; g.played = []; }
    localStorage.setItem(KEY, JSON.stringify({ settings, score, G: g }));
  } catch (e) { }
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!d) { const old = JSON.parse(localStorage.getItem('bg-part1-v1') || 'null'); if (old) { settings = Object.assign(settings, old.settings || {}); score = old.score || [0, 0]; } return false; }
    if (!d.G || !d.G.s) return false;
    if (!d.G.rec) d.G.rec = [];
    settings = Object.assign(settings, d.settings || {}); score = d.score || [0, 0]; G = d.G;
    if (G.phase === 'moving') beginMoving(G.turn, G.dice[0], G.dice[1], G.diceCols);
    vis = buildVis(G.s);
    return true;
  } catch (e) { return false; }
}

// ---------- themes: boards, checkers, dice, cube ----------
const BOARDS = {
  walnut: { name: 'Classic walnut', free: true, frame: ['#4f3424', '#2b1b11'], felt: ['#22523f', '#1b4434'], pa: '#d9c79f', pb: '#a54e33', bar: '#24170f', tray: '#1d130c', grain: '#7a5238', noise: .10 },
  tournament: { name: 'Tournament', free: true, frame: ['#30343c', '#15181d'], felt: ['#1f506b', '#173e55'], pa: '#ece6d8', pb: '#b8352b', bar: '#111418', tray: '#0f1215', noise: .08 },
  midnight: { name: 'Midnight', free: true, frame: ['#232a38', '#0e121a'], felt: ['#1e2636', '#171d2a'], pa: '#9fb3d6', pb: '#465674', bar: '#0b0e14', tray: '#0a0d12', noise: .05 },
  jerusalem: { name: 'Jerusalem stone', frame: ['#d8c093', '#9c7d4f'], felt: ['#ecdfc3', '#e2d2b0'], pa: '#b0814a', pb: '#6e7c55', bar: '#c9ae80', tray: '#c2a678', stone: true, noise: .09, unlock: 'owner', hint: 'Founder edition' },
  chalk: { name: 'Chalkboard', frame: ['#76543a', '#45301f'], felt: ['#2f3a36', '#26302c'], pa: '#f1efe4', pb: '#f2c86e', bar: '#5a3f2a', tray: '#1f2724', chalk: true, grain: '#a07a55', noise: .14, unlock: 'owner', hint: 'Founder edition' },
  marble: { name: 'Marble', frame: ['#efece7', '#bbb5ab'], felt: ['#f7f4ef', '#e9e4dc'], pa: '#3a3a40', pb: '#a8977c', bar: '#d6d0c6', tray: '#cfc8bd', veins: true, noise: .04, unlock: 'wins5', hint: 'Win 5 games against the computer' },
  gold: { name: 'Gold leaf', frame: ['#e7c45a', '#7a5714'], felt: ['#191512', '#0e0b09'], pa: '#d9b443', pb: '#6e5620', bar: '#2a2116', tray: '#201910', shine: true, noise: .06, unlock: 'strong3', hint: 'Beat the Strong computer 3 times' },
  neon: { name: 'Neon arcade', frame: ['#1a0b33', '#06020f'], felt: ['#0b0618', '#07030f'], pa: '#18e7ff', pb: '#ff2bd6', bar: '#05020b', tray: '#05020b', neon: true, unlock: 'games10', hint: 'Play 10 games' },
  kitchen: { name: "Grandpa's kitchen table", frame: ['#c9a27a', '#8a6643'], felt: ['#f7efe2', '#efe3cf'], pa: '#f3d9a6', pb: '#2f6f3e', bar: '#a3794f', tray: '#9b7149', cloth: true, grain: '#e0bd92', unlock: 'loss5', hint: 'Lose 5 games (consolation prize)' },
  brighton: { name: 'Brighton', frame: ['#2e5580', '#1b3552'], felt: ['#244a72', '#1d3f63'], pa: '#52c5b6', pb: '#e8f6f4', bar: '#173250', tray: '#183553', trim: '#52c5b6', brighton: 'pattern', unlock: 'brighton', hint: 'Founder edition' },
  avion: { name: 'Avion Funding', frame: ['#2b6a91', '#174563'], felt: ['#173c58', '#12324b'], pa: '#A3DEEC', pb: '#4f97c2', bar: '#123047', tray: '#123047', trim: '#A3DEEC', logo: 'avion', unlock: 'avion', hint: 'Avion Funding edition' },
  brightonlogo: { name: 'Brighton signature', frame: ['#2e5580', '#1b3552'], felt: ['#244a72', '#1d3f63'], pa: '#52c5b6', pb: '#e8f6f4', bar: '#173250', tray: '#183553', trim: '#52c5b6', brighton: 'logo', unlock: 'brighton', hint: 'Founder edition' },
  casino: { name: 'High roller', frame: ['#6b1219', '#2b0508'], felt: ['#10603a', '#0a4527'], pa: '#f1e2b0', pb: '#151515', bar: '#3a080c', tray: '#2b0508', trim: '#d4af37', noise: .08, unlock: 'cube8', hint: 'Win a game with the cube at 8 or more' },
};
const CHECKERS = {
  classic: { name: 'Ivory & onyx', free: true, kind: 'disc', s: [{ a: '#fffdf8', b: '#d3cbba', st: '#9e9787', ring: 'rgba(0,0,0,.10)' }, { a: '#5b5b65', b: '#16161a', st: '#050507', ring: 'rgba(255,255,255,.12)' }] },
  ruby: { name: 'Pearl & ruby', free: true, kind: 'disc', s: [{ a: '#fffaf2', b: '#ddd3c4', st: '#a49a88', ring: 'rgba(0,0,0,.10)' }, { a: '#d8434c', b: '#6c1016', st: '#3a0609', ring: 'rgba(255,255,255,.16)' }] },
  gold: { name: 'Solid gold', kind: 'disc', s: [{ a: '#fff2bd', b: '#c08f17', st: '#7d5a0b', ring: 'rgba(120,80,0,.35)' }, { a: '#4a4a52', b: '#0e0e12', st: '#c9a23a', ring: 'rgba(212,175,55,.55)' }], unlock: 'gammon', hint: 'Win a gammon' },
  diamond: { name: 'Diamonds', kind: 'gem', s: [{ a: '#ffffff', b: '#a9dcff', st: '#6fa7cf' }, { a: '#5a6078', b: '#0b0d14', st: '#8a93b5' }], unlock: 'bg', hint: 'Win a backgammon' },
  coins: { name: 'Quarters & pennies', kind: 'usacoin', s: [{ a: '#fbfcfd', b: '#8b96a1', st: '#59626c', mark: '#6c7782', type: 'quarter' }, { a: '#f0a877', b: '#7d3b16', st: '#4e2109', mark: '#6b3011', type: 'penny' }], unlock: 'owner', hint: 'Founder edition' },
  hewn: { name: 'Hewn stone', kind: 'hewn', s: [{ a: '#f4ead2', b: '#cdb88f', st: '#9c8460', mark: '#8a7250' }, { a: '#8b7a66', b: '#4b3f33', st: '#2c241c', mark: '#d9c9a8' }], unlock: 'owner', hint: 'Founder edition' },
  chalkpc: { name: 'Chalk', kind: 'chalk', s: [{ a: '#fbfaf3', b: '#dcd9cc', st: '#bdb9aa' }, { a: '#9cc9ec', b: '#5e95c4', st: '#3f6f99' }], unlock: 'owner', hint: 'Founder edition' },
  avion: { name: 'Avion chips', kind: 'avion', s: [{ a: '#ffffff', b: '#d9eef6', st: '#6fa9c9', spot: '#80BEDD', mark: '#4f97c2' }, { a: '#2a6d97', b: '#143e5c', st: '#0b2538', spot: '#A3DEEC', mark: '#ffffff' }], unlock: 'avion', hint: 'Avion Funding edition' },
  chips: { name: 'Poker chips', kind: 'chip', s: [{ a: '#e13b3b', b: '#a81f1f', st: '#6d0f0f' }, { a: '#2a2a2e', b: '#0d0d10', st: '#000' }], unlock: 'takewin', hint: 'Take a double and win the game' },
  caps: { name: 'Bottle caps', kind: 'cap', s: [{ a: '#f2f2f2', b: '#9c9c9c', st: '#6c6c6c', dot: '#d23a2a' }, { a: '#46b866', b: '#1d5e2f', st: '#123d1e', dot: '#f2c94c' }], unlock: 'acc80', hint: 'Score 80+ accuracy in a game' },
  ducks: { name: 'Rubber ducks', kind: 'duck', s: [{ a: '#ffe14a', b: '#f1b80c', st: '#b07f00' }, { a: '#5aa9ff', b: '#1f5fc2', st: '#123b7a' }], unlock: 'blunder3', hint: 'Make 3 blunders in one game' },
};
const DICE = {
  classic: { name: 'Classic dice', free: true },
  gold: { name: 'Gold dice', unlock: 'sixes3', hint: 'Roll double sixes 3 times in one game' },
  fuzzy: { name: 'Fuzzy dice', unlock: 'badluck', hint: 'Win a game with luck under −0.5' },
};
const CUBES = {
  classic: { name: 'Classic cube', free: true },
  gold: { name: 'Gold cube', unlock: 'redouble', hint: 'Win a game after redoubling to 4' },
};
const SHOP = { board: BOARDS, checkers: CHECKERS, dice: DICE, cube: CUBES };

// ---------- profile (on this device for now; moves to accounts later) ----------
const PKEY = 'bg-profile-v1';
let PROF = { name: 'Player', avatar: { a: 'fox' }, guest: { name: 'Guest', avatar: { a: 'owl' } }, equip: { board: 'walnut', checkers: 'classic', dice: 'classic', cube: 'classic' }, seen: [], sound: false };
function loadProfile() { try { const p = JSON.parse(localStorage.getItem(PKEY) || 'null'); if (p) PROF = Object.assign(PROF, p, { equip: Object.assign(PROF.equip, p.equip || {}) }); } catch (e) { } }
function saveProfile() { try { localStorage.setItem(PKEY, JSON.stringify(PROF)); } catch (e) { toast('Couldn\'t save: storage full'); } }
// in an online match both players see the same board and checkers (see pickLook); LOOK holds that override
let LOOK = null;
const EQ = cat => (LOOK && LOOK[cat]) || PROF.equip[cat];
const curBoard = () => BOARDS[EQ('board')] || BOARDS.walnut;
// rarity: 0 common, 1 rare, 2 epic, 3 legendary
const TIER = { board: { walnut: 0, tournament: 0, midnight: 0, neon: 1, marble: 1, kitchen: 1, gold: 2, casino: 3, brighton: 4, brightonlogo: 4, avion: 4, jerusalem: 4, chalk: 4 }, checkers: { classic: 0, ruby: 0, ducks: 1, chips: 1, gold: 1, caps: 2, diamond: 3, avion: 4, coins: 4, chalkpc: 4, hewn: 4 } };
const TIER_NAME = ['Common', 'Rare', 'Epic', 'Legendary', 'Founder'];
const ONLINE_HINT = { wins5: 'Win 5 online games', strong3: 'Win 3 online matches', games10: 'Play 10 online games', loss5: 'Lose 5 online games', cube8: 'Win an online game with the cube at 8+', gammon: 'Win a gammon online', bg: 'Win a backgammon online', takewin: 'Take a double online and win that game', acc80: '80+ accuracy in an online game', blunder3: '3 blunders in one online game', brighton: 'Owner only', avion: 'Owner only', owner: 'Owner only' };

// ---------- drawing helpers ----------
function seeded(seed) { let x = seed >>> 0 || 1; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); }
let NOISE_URL = '';
function noiseURL() {
  if (NOISE_URL) return NOISE_URL;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 96;
    const x = c.getContext('2d'), d = x.createImageData(96, 96), r = seeded(7);
    for (let i = 0; i < d.data.length; i += 4) { const v = r() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0); NOISE_URL = c.toDataURL('image/png');
  } catch (e) { NOISE_URL = ''; }
  return NOISE_URL;
}
function checkerDefs(setId, pfx) {
  const S = CHECKERS[setId] || CHECKERS.classic;
  return S.s.map((c, i) => `<radialGradient id="${pfx}${i}" cx="36%" cy="30%" r="75%"><stop offset="0" stop-color="${c.a}"/><stop offset="1" stop-color="${c.b}"/></radialGradient>`).join('')
    + (S.kind === 'chalk' || S.kind === 'hewn' ? `<filter id="${pfx}chalk" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="4" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.9 1.5" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>` : '');
}
function checkerShape(setId, side, pfx) {
  const S = CHECKERS[setId] || CHECKERS.classic, c = S.s[side], g = `url(#${pfx}${side})`;
  const shadow = `<ellipse cx="1.5" cy="3" rx="18.8" ry="18.4" fill="rgba(0,0,0,.38)"/>`;
  const shine = `<path d="M-12 -8 A14 14 0 0 1 4 -14.5" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="2.4" stroke-linecap="round"/>`;
  switch (S.kind) {
    case 'gem':
      return shadow + `<circle r="18.6" fill="${g}" stroke="${c.st}" stroke-width="1.2"/><path d="M0 -18.6L9 -6L0 -2L-9 -6ZM-9 -6L-18 -2M9 -6L18 -2M-9 -6L-11 12M9 -6L11 12M0 -2L0 18.6M-11 12L0 -2L11 12" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="1"/><circle r="18.6" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="2"/>`;
    case 'chip': {
      let h = shadow + `<circle r="18.6" fill="${g}" stroke="${c.st}" stroke-width="1.2"/>`;
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; h += `<rect x="-3" y="-18.6" width="6" height="5" fill="#f5f5f5" transform="rotate(${k * 45})"/>`; }
      return h + `<circle r="11.5" fill="none" stroke="rgba(255,255,255,.85)" stroke-width="1.4" stroke-dasharray="3 3"/><circle r="8" fill="rgba(255,255,255,.12)"/>`;
    }
    case 'chalk': { // a stick-of-chalk disc: rough edge, dusty grain, smudged rim
      const r = seeded(side + 11); let pts = [];
      for (let k = 0; k < 36; k++) { const rr = 18 + (r() - .5) * 1.6, a = k * Math.PI / 18; pts.push((rr * Math.cos(a)).toFixed(2) + ',' + (rr * Math.sin(a)).toFixed(2)); }
      return `<ellipse cx="1.5" cy="3" rx="18.4" ry="18" fill="rgba(0,0,0,.30)"/><polygon points="${pts.join(' ')}" fill="${c.b}" opacity=".9"/><g filter="url(#${pfx}chalk)"><polygon points="${pts.join(' ')}" fill="${g}"/><circle r="13.5" fill="none" stroke="${c.st}" stroke-opacity=".35" stroke-width="2.4"/><circle r="6" fill="#fff" opacity=".18"/></g>`;
    }
    case 'hewn': { // a squared block of hewn stone: chiselled edges, tooled face, carved Star of David
      const r = seeded(side * 5 + 3), j = () => ((r() - .5) * 1.4).toFixed(2);
      const sq = `M${-17 + +j()} ${-16.5 + +j()}L${-3} ${-17.4 + +j()}L${16.8 + +j()} ${-16.6 + +j()}L${17.4 + +j()} ${2}L${16.6 + +j()} ${16.8 + +j()}L${1} ${17.3 + +j()}L${-16.8 + +j()} ${16.6 + +j()}L${-17.4 + +j()} ${-1}Z`;
      let h = `<rect x="-16" y="-14.5" width="34" height="34" rx="3" fill="rgba(0,0,0,.35)"/><path d="${sq}" fill="${c.st}"/>`;
      h += `<path d="M-13.6 -13.4L13.6 -13.4L13.6 13.4L-13.6 13.4Z" fill="${g}" filter="url(#${pfx}chalk)"/><path d="M-13.6 -13.4L13.6 -13.4L13.6 13.4L-13.6 13.4Z" fill="${g}" opacity=".55"/>`;
      h += `<path d="M-13.6 13.4L-13.6 -13.4L13.6 -13.4" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1"/><path d="M13.6 -13.4L13.6 13.4L-13.6 13.4" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="1"/>`;
      for (let k = 0; k < 6; k++) { const y = -11 + k * 4.4 + +j(); h += `<path d="M-12 ${y.toFixed(1)}L12 ${(y + +j()).toFixed(1)}" stroke="${c.mark}" stroke-opacity=".18" stroke-width=".7"/>`; }
      const tri = rot => { let p = []; for (let k = 0; k < 3; k++) { const ang = (rot + k * 120 - 90) * Math.PI / 180; p.push((8 * Math.cos(ang)).toFixed(2) + ',' + (8 * Math.sin(ang)).toFixed(2)); } return p.join(' '); };
      return h + `<g fill="none" stroke-linejoin="round"><g stroke="#000" stroke-opacity=".35" stroke-width="2.1" transform="translate(.5,.6)"><polygon points="${tri(0)}"/><polygon points="${tri(60)}"/></g><g stroke="${c.mark}" stroke-opacity=".85" stroke-width="1.6"><polygon points="${tri(0)}"/><polygon points="${tri(60)}"/></g></g>`;
    }
    case 'usacoin': { // quarter (reeded edge) or penny (smooth edge), with a profile on the face
      const q = c.type === 'quarter';
      let h = shadow + `<circle r="18.8" fill="${c.st}"/>`;
      if (q) for (let k = 0; k < 60; k++) h += `<rect x="-.5" y="-18.8" width="1" height="2" fill="${c.a}" opacity=".6" transform="rotate(${k * 6})"/>`;
      h += `<circle r="${q ? 16.6 : 17.8}" fill="${g}"/><circle r="15.2" fill="none" stroke="${c.mark}" stroke-opacity=".55" stroke-width=".9"/>`;
      // rim lettering, suggested by small dashes
      for (let k = 0; k < 22; k++) { const a = -150 + k * 9.5; h += `<rect x="-.55" y="-14.2" width="1.1" height="1.9" rx=".4" fill="${c.mark}" opacity=".55" transform="rotate(${a})"/>`; }
      // a bust in profile (facing left on the quarter, right on the penny)
      const prof = `M3.8 -9.5C0.5 -10.2 -3.2 -8.4 -4 -5C-4.4 -3.4 -5.6 -2.6 -6.2 -1.4C-5.4 -1 -5 -.6 -5.2 .2C-4.6 .6 -4.8 1.4 -5 2.2C-4.4 2.8 -3.6 3.4 -2.6 3.4C-2 5 -1.4 6.4 -.6 7.6L-.2 9.4L7.6 9.4C7.2 6.6 6.8 4.6 7.4 2.4C8.6 -1.8 8 -7.4 3.8 -9.5Z`;
      h += `<path d="${prof}" fill="${c.mark}" fill-opacity=".5" stroke="#fff" stroke-opacity=".35" stroke-width=".6" ${q ? '' : 'transform="scale(-1,1)"'}/>`;
      return h + shine;
    }
    case 'coin': { // reeded edge, raised rim, embossed star
      let h = shadow + `<circle r="18.8" fill="${c.st}"/>`;
      for (let k = 0; k < 48; k++) h += `<rect x="-.6" y="-18.8" width="1.2" height="2.2" fill="${c.a}" opacity=".55" transform="rotate(${k * 7.5})"/>`;
      h += `<circle r="16.4" fill="${g}"/><circle r="13.6" fill="none" stroke="${c.mark}" stroke-opacity=".7" stroke-width="1.2"/><circle r="12.4" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width=".8"/>`;
      let pts = []; for (let k = 0; k < 10; k++) { const r = k % 2 ? 3.4 : 7.6, a = -Math.PI / 2 + k * Math.PI / 5; pts.push((r * Math.cos(a)).toFixed(2) + ',' + (r * Math.sin(a)).toFixed(2)); }
      return h + `<polygon points="${pts.join(' ')}" fill="${c.mark}" fill-opacity=".55" stroke="#fff" stroke-opacity=".4" stroke-width=".6"/>` + shine;
    }
    case 'avion': { // chip with the Avion "A": a chevron with no crossbar
      let h = shadow + `<circle r="18.6" fill="${g}" stroke="${c.st}" stroke-width="1.2"/>`;
      for (let k = 0; k < 6; k++) h += `<rect x="-3.2" y="-18.6" width="6.4" height="4.6" rx="1" fill="${c.spot}" transform="rotate(${k * 60})"/>`;
      return h + `<circle r="12.6" fill="none" stroke="${c.spot}" stroke-width="1.2" opacity=".8"/><path d="M-8.2 7.2L-2.3 -8.2H2.3L8.2 7.2H4.4L0 -4.2L-4.4 7.2Z" fill="${c.mark}"/>`;
    }
    case 'cap': {
      let pts = []; for (let k = 0; k < 42; k++) { const r = k % 2 ? 16.4 : 19; const a = k * Math.PI / 21; pts.push((r * Math.cos(a)).toFixed(2) + ',' + (r * Math.sin(a)).toFixed(2)); }
      return shadow + `<polygon points="${pts.join(' ')}" fill="${g}" stroke="${c.st}" stroke-width="1"/><circle r="12.5" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="1.5"/><circle r="6.5" fill="${c.dot}"/>` + shine;
    }
    case 'duck':
      return `<ellipse cx="1.5" cy="12" rx="16" ry="5" fill="rgba(0,0,0,.35)"/><path d="M-15 4C-15 -2 -8 -2 -2 0C4 -1 12 -6 16 -1C19 3 15 13 3 14C-9 15 -15 11 -15 4Z" fill="${g}" stroke="${c.st}" stroke-width="1.2"/><circle cx="-6" cy="-7" r="8" fill="${g}" stroke="${c.st}" stroke-width="1.2"/><path d="M-14 -7L-20 -4.5L-14 -3.5Z" fill="#ff8a1f" stroke="#b35400" stroke-width=".8"/><circle cx="-8" cy="-9" r="1.6" fill="#111"/><path d="M2 3C6 1 9 3 10 6" fill="none" stroke="${c.st}" stroke-width="1.2" stroke-linecap="round"/>`;
    default:
      return shadow + `<circle r="18.6" fill="${g}" stroke="${c.st}" stroke-width="1.2"/><circle r="15.2" fill="none" stroke="rgba(0,0,0,.10)" stroke-width="1"/><circle r="12" fill="none" stroke="${c.ring}" stroke-width="1.6"/>` + shine;
  }
}
// board base with theme
// paper finish: every board as a flat, muted print with fine grain and thin ink lines
const PAPER = () => typeof window !== 'undefined' && !!window.__PAPER;
function mixHex(a, b, t) { const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)); if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return a; const A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
function paperize(T) {
  if (T.paperNative) return T;
  const m = c => typeof c === 'string' ? mixHex(c, '#efe8da', .16) : c, f = T.felt.map(m), fr = T.frame.map(m);
  return { ...T, felt: [f[1], f[1]], frame: [fr[1], fr[1]], pa: m(T.pa), pb: m(T.pb), bar: m(T.bar), tray: m(T.tray), noise: Math.max(T.noise || 0, .1), shine: false, neon: false, grain: false, paper: true };
}
function boardBaseThemed(T) {
  T = T || curBoard();
  if (PAPER()) T = paperize(T);
  let h = `<defs>${checkerDefs(EQ('checkers'), 'cg')}
  <linearGradient id="felt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.felt[0]}"/><stop offset=".5" stop-color="${T.felt[1]}"/><stop offset="1" stop-color="${T.felt[0]}"/></linearGradient>
  <linearGradient id="wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${T.frame[0]}"/><stop offset="1" stop-color="${T.frame[1]}"/></linearGradient>
  <linearGradient id="ptsh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".18"/><stop offset=".5" stop-color="#fff" stop-opacity=".07"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></linearGradient>
  ${T.cloth ? `<pattern id="cloth" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#f7efe2"/><rect width="12" height="12" fill="#d64545" opacity=".55"/><rect x="12" y="12" width="12" height="12" fill="#d64545" opacity=".55"/><rect x="12" width="12" height="12" fill="#d64545" opacity=".22"/><rect y="12" width="12" height="12" fill="#d64545" opacity=".22"/></pattern>` : ''}
  ${T.brighton === 'pattern' ? `<pattern id="bmark" width="64" height="64" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)">${brightonMark(16, 16, 0.075, 0.3)}${brightonMark(48, 48, 0.075, 0.3)}</pattern>` : ''}
  ${T.stone ? `<pattern id="stone" width="80" height="44" patternUnits="userSpaceOnUse"><rect width="80" height="44" fill="none"/><path d="M0 0.5H80M0 22.5H80M40 0V22M0 22V44M80 22V44" stroke="#a88f66" stroke-opacity=".45" stroke-width="1.2"/><path d="M3 3H37M43 3H77M3 25H77" stroke="#fff8e8" stroke-opacity=".35" stroke-width="1"/></pattern>` : ''}
  ${T.inlay ? `<linearGradient id="pearl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbf7ee"/><stop offset=".35" stop-color="#e6e9ee"/><stop offset=".6" stop-color="#f3e6dc"/><stop offset=".8" stop-color="#e0ece6"/><stop offset="1" stop-color="#f7f1e4"/></linearGradient>` : ''}
  ${T.noise && noiseURL() ? `<pattern id="noise" width="96" height="96" patternUnits="userSpaceOnUse"><image href="${noiseURL()}" width="96" height="96"/></pattern>` : ''}
  </defs>`;
  const fx = [M, M + 7 * C];
  h += `<rect width="${W}" height="${H}" rx="14" fill="url(#wood)"/>`;
  if (T.grain) { const r = seeded(3); for (let i = 0; i < 26; i++) { const y = r() * H, a = 3 + r() * 6; h += `<path d="M0 ${y.toFixed(1)}C${W * .3} ${(y + a).toFixed(1)} ${W * .6} ${(y - a).toFixed(1)} ${W} ${(y + a / 2).toFixed(1)}" fill="none" stroke="${T.grain}" stroke-opacity="${(.08 + r() * .12).toFixed(2)}" stroke-width="${(0.6 + r() * 1.6).toFixed(1)}"/>`; } }
  if (T.veins) { const r = seeded(9); for (let i = 0; i < 9; i++) { let x = r() * W, y = r() * H, d = `M${x.toFixed(0)} ${y.toFixed(0)}`; for (let k = 0; k < 5; k++) { x += (r() - .3) * 90; y += (r() - .5) * 60; d += `L${x.toFixed(0)} ${y.toFixed(0)}`; } h += `<path d="${d}" fill="none" stroke="#8c867c" stroke-opacity=".35" stroke-width="${(0.5 + r()).toFixed(1)}"/>`; } }
  if (T.inlay) { // mother-of-pearl diamonds set into the frame
    for (let x = 18; x < W - 10; x += 26) for (const y of [M / 2 + 0.5, H - M / 2 - 0.5]) h += `<path d="M${x} ${y - 4}L${x + 6} ${y}L${x} ${y + 4}L${x - 6} ${y}Z" fill="url(#pearl)" opacity=".85"/>`;
    for (let y = 26; y < H - 20; y += 26) for (const x of [M / 2 + 0.5]) h += `<path d="M${x} ${y - 6}L${x + 4} ${y}L${x} ${y + 6}L${x - 4} ${y}Z" fill="url(#pearl)" opacity=".85"/>`;
  }
  if (T.shine) h += `<rect width="${W}" height="${H}" rx="14" fill="none" stroke="#fff3c4" stroke-opacity=".5" stroke-width="2"/>`;
  for (const x of fx) {
    h += `<rect x="${x}" y="${M}" width="${6 * C}" height="${H - 2 * M}" fill="${T.cloth ? 'url(#cloth)' : 'url(#felt)'}"/>`;
    if (T.noise && noiseURL()) h += `<rect x="${x}" y="${M}" width="${6 * C}" height="${H - 2 * M}" fill="url(#noise)" opacity="${T.noise}"/>`;
    h += `<rect x="${x}" y="${M}" width="${6 * C}" height="${H - 2 * M}" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="3"/>`;
    if (T.brighton === 'pattern') h += `<rect x="${x}" y="${M}" width="${6 * C}" height="${H - 2 * M}" fill="url(#bmark)"/>`;
    if (T.stone) h += `<rect x="${x}" y="${M}" width="${6 * C}" height="${H - 2 * M}" fill="url(#stone)"/>`;
    if (T.chalk) { const r = seeded(x); for (let i = 0; i < 7; i++) { const cx = x + r() * 6 * C, cy = M + r() * (H - 2 * M); h += `<ellipse cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" rx="${(30 + r() * 50).toFixed(0)}" ry="${(10 + r() * 18).toFixed(0)}" fill="#fff" opacity="${(.025 + r() * .03).toFixed(3)}" transform="rotate(${(r() * 40 - 20).toFixed(0)} ${cx.toFixed(0)} ${cy.toFixed(0)})"/>`; } }
  }
  h += `<rect x="${M + 6 * C + 3}" y="${M}" width="${C - 6}" height="${H - 2 * M}" rx="3" fill="${T.bar}"/>`;
  h += `<rect x="${M + 13 * C + TG}" y="${M}" width="${C}" height="${H - 2 * M}" rx="6" fill="${T.tray}"/>`;
  h += `<line x1="${M + 13 * C + TG + 6}" x2="${M + 14 * C + TG - 6}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(255,255,255,.12)" stroke-width="2"/>`;
  if (T.logo === 'avion') { const lw = 10 * C, lh = lw * AVION_AR; h += `<image href="${AVION_LOGO}" x="${M + 6.5 * C - lw / 2}" y="${H / 2 - lh / 2}" width="${lw}" height="${lh}" opacity=".38"/>`; }
  if (T.brighton === 'logo') { const lw = 11 * C, lh = lw * 176 / 640; h += `<image href="${BRIGHTON_LOGO}" x="${M + 6.5 * C - lw / 2}" y="${H / 2 - lh / 2}" width="${lw}" height="${lh}" opacity=".5"/>`; }
  if (T.trim) h += `<rect x="${M - 3}" y="${M - 3}" width="${13 * C + 6}" height="${H - 2 * M + 6}" rx="4" fill="none" stroke="${T.trim}" stroke-width="2"/>`;
  for (let k = 0; k < 24; k++) {
    const cx = colX(ptCol(k)), top = k >= 12, L = PT_LEN(), y0 = top ? M : H - M, y1 = top ? M + L : H - M - L;
    const col = k % 2 === 0 ? T.pa : T.pb, d = `M${cx - C / 2 + 1.5} ${y0}L${cx + C / 2 - 1.5} ${y0}L${cx} ${y1}Z`;
    if (T.chalk) { // hand-drawn chalk outline: a few wobbly passes and a light fill
      const r = seeded(k * 7 + 1), j = () => (r() - .5) * 2.2;
      h += `<path d="${d}" fill="${col}" fill-opacity=".10"/>`;
      for (let pass = 0; pass < 3; pass++) h += `<path d="M${(cx - C / 2 + 3 + j()).toFixed(1)} ${(y0 + j()).toFixed(1)}L${(cx + j()).toFixed(1)} ${(y1 + j()).toFixed(1)}L${(cx + C / 2 - 3 + j()).toFixed(1)} ${(y0 + j()).toFixed(1)}" fill="none" stroke="${col}" stroke-opacity="${(.45 + r() * .35).toFixed(2)}" stroke-width="${(1 + r() * 1.2).toFixed(1)}" stroke-linecap="round" stroke-dasharray="${(14 + r() * 30).toFixed(0)} ${(1 + r() * 3).toFixed(1)}"/>`;
      continue;
    }
    if (T.inlay) { h += `<path d="${d}" fill="${col}" stroke="${k % 2 ? 'url(#pearl)' : '#3a2416'}" stroke-width="1.4" stroke-opacity=".8"/>`; continue; }
    if (T.neon) h += `<path d="${d}" fill="${col}" fill-opacity=".08" stroke="${col}" stroke-opacity=".35" stroke-width="5"/><path d="${d}" fill="none" stroke="${col}" stroke-width="1.6"/>`;
    else if (T.paper) h += `<path d="${d}" fill="${col}" stroke="#22231f" stroke-opacity=".22" stroke-width=".8"/>`;
    else h += `<path d="${d}" fill="${col}"/><path d="${d}" fill="url(#ptsh)"/>`;
  }
  return h;
}
const AVION_LOGO = 'data:image/webp;base64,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', AVION_AR = 0.425;
const BRIGHTON_LOGO = 'data:image/webp;base64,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';
// the Brighton heart mark, centred at (cx, cy)
function brightonMark(cx, cy, scale, opacity) {
  return `<g transform="translate(${cx},${cy}) scale(${scale}) translate(-210,-210)" opacity="${opacity}" fill="none" stroke-linecap="butt">
    <path d="M230 148A82 82 0 0 0 66 148L66 355L255 355" stroke="#52c5b6" stroke-width="48"/>
    <path d="M255 355L272 355A82 82 0 0 0 272 190L190 190A40 40 0 1 0 230 230L230 190" stroke="#93dbd5" stroke-width="48"/></g>`;
}
function cubeSVG(txt) {
  const gold = PROF.equip.cube === 'gold';
  return `<rect x="-17" y="-17" width="34" height="34" rx="6" fill="${gold ? '#e5bf4f' : '#f6f2e8'}" stroke="${gold ? '#7d5a0b' : '#8d8577'}"/><rect x="-14" y="-14" width="28" height="12" rx="4" fill="#fff" opacity=".25"/><text id="cubeTxt" y="7" text-anchor="middle" font-size="19" font-weight="800" fill="${gold ? '#3b2a05' : '#222'}" font-family="-apple-system,system-ui,sans-serif">${txt}</text>`;
}
function dieStyled(v, dark, style) {
  style = style || PROF.equip.dice;
  const P = { 1: [[14, 14]], 2: [[8, 8], [20, 20]], 3: [[8, 8], [14, 14], [20, 20]], 4: [[8, 8], [20, 8], [8, 20], [20, 20]], 5: [[8, 8], [20, 8], [14, 14], [8, 20], [20, 20]], 6: [[8, 8], [20, 8], [8, 14], [20, 14], [8, 20], [20, 20]] }[v];
  let body, pip;
  if (style === 'gold') { body = `<rect x="1" y="1" width="26" height="26" rx="6" fill="${dark ? '#8a6a1c' : '#f0cf5f'}" stroke="${dark ? '#4d3a09' : '#9b7413'}"/>`; pip = dark ? '#fff4cc' : '#3b2a05'; }
  else if (style === 'fuzzy') { body = `<rect x="2" y="2" width="24" height="24" rx="8" fill="${dark ? '#6b3fa0' : '#ff8fc7'}" stroke="${dark ? '#c9a7f5' : '#ffd1ea'}" stroke-width="2.4" stroke-dasharray="1.2 1.6"/>`; pip = '#fff'; }
  else { body = `<rect x="1" y="1" width="26" height="26" rx="6" fill="${dark ? '#2b2b31' : '#f6f2e8'}" stroke="${dark ? '#6a6a74' : '#b9b2a2'}"/>`; pip = dark ? '#f2f2f2' : '#1c1c1c'; }
  return body + P.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="${pip}"/>`).join('');
}

// ---------- avatars (original simple animal faces) ----------
const AVATARS = {
  fox: { bg: '#f6c69a', face: '#e8743b', ear: 'tri', muzzle: '#fff4e8', nose: '#2a1a12' },
  bear: { bg: '#d8c3a5', face: '#8b5e3c', ear: 'round', muzzle: '#d9b48f', nose: '#2a1a12' },
  cat: { bg: '#cfe3f2', face: '#9aa3ad', ear: 'tri', muzzle: '#eef1f4', nose: '#e7838f' },
  owl: { bg: '#e2d4f2', face: '#8a6bb8', ear: 'tuft', muzzle: '#f3c94a', nose: '#f39c12', bigeyes: true },
  frog: { bg: '#d6f0c8', face: '#5fb85a', ear: 'none', muzzle: '#9fdc8f', nose: '#2f6b2c', topeyes: true },
  panda: { bg: '#e8eef0', face: '#ffffff', ear: 'round', earC: '#222', muzzle: '#f2f2f2', nose: '#222', patches: true },
  lion: { bg: '#f7dc9d', face: '#e3a33b', ear: 'mane', muzzle: '#f7e2b8', nose: '#5a3313' },
  rabbit: { bg: '#f7d6e3', face: '#f1eef0', ear: 'long', muzzle: '#ffffff', nose: '#e7838f' },
  penguin: { bg: '#cfe6f5', face: '#22262e', ear: 'none', muzzle: '#ffffff', nose: '#f39c12', mask: true },
  raccoon: { bg: '#dfe3e6', face: '#7c8189', ear: 'round', muzzle: '#eceff1', nose: '#222', bandit: true },
  robot: { bg: '#d4dbe6', robot: true },
};
function avatarSVG(av, size) {
  size = size || 40;
  if (av && typeof av.photo === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(av.photo)) return `<img class="avimg" src="${av.photo}" width="${size}" height="${size}" alt="">`;
  const A = AVATARS[(av && av.a) || 'fox'] || AVATARS.fox;
  let h = `<svg viewBox="0 0 64 64" width="${size}" height="${size}" class="avsvg"><circle cx="32" cy="32" r="32" fill="${A.bg}"/>`;
  if (A.robot) {
    h += `<line x1="32" y1="8" x2="32" y2="16" stroke="#5c6778" stroke-width="3"/><circle cx="32" cy="8" r="3.5" fill="#f2c14e"/><rect x="14" y="16" width="36" height="32" rx="9" fill="#8794a8"/><rect x="19" y="23" width="26" height="14" rx="6" fill="#1d2433"/><circle cx="26" cy="30" r="3.2" fill="#5ee0ff"/><circle cx="38" cy="30" r="3.2" fill="#5ee0ff"/><rect x="24" y="41" width="16" height="3" rx="1.5" fill="#1d2433"/>`;
    return h + '</svg>';
  }
  const ec = A.earC || A.face;
  if (A.ear === 'tri') h += `<path d="M14 26L16 8L28 18Z" fill="${ec}"/><path d="M50 26L48 8L36 18Z" fill="${ec}"/>`;
  if (A.ear === 'round') h += `<circle cx="17" cy="17" r="8" fill="${ec}"/><circle cx="47" cy="17" r="8" fill="${ec}"/>`;
  if (A.ear === 'long') h += `<ellipse cx="23" cy="12" rx="5" ry="13" fill="${ec}"/><ellipse cx="41" cy="12" rx="5" ry="13" fill="${ec}"/><ellipse cx="23" cy="13" rx="2.2" ry="9" fill="#f4b6c8"/><ellipse cx="41" cy="13" rx="2.2" ry="9" fill="#f4b6c8"/>`;
  if (A.ear === 'tuft') h += `<path d="M15 22L14 9L25 17Z" fill="${ec}"/><path d="M49 22L50 9L39 17Z" fill="${ec}"/>`;
  if (A.ear === 'mane') h += `<circle cx="32" cy="34" r="25" fill="#b5651d"/>`;
  h += `<ellipse cx="32" cy="35" rx="19" ry="18" fill="${A.face}"/>`;
  if (A.mask) h += `<path d="M32 22C22 22 18 30 19 38C21 48 43 48 45 38C46 30 42 22 32 22Z" fill="#fff"/>`;
  if (A.patches) h += `<ellipse cx="24.5" cy="32" rx="5.5" ry="6.5" fill="#222" transform="rotate(-20 24.5 32)"/><ellipse cx="39.5" cy="32" rx="5.5" ry="6.5" fill="#222" transform="rotate(20 39.5 32)"/>`;
  if (A.bandit) h += `<rect x="15" y="27" width="34" height="9" rx="4.5" fill="#2a2d33"/>`;
  if (A.bigeyes) h += `<circle cx="25" cy="31" r="7" fill="#fff"/><circle cx="39" cy="31" r="7" fill="#fff"/><circle cx="25" cy="31" r="3.4" fill="#222"/><circle cx="39" cy="31" r="3.4" fill="#222"/>`;
  else if (A.topeyes) h += `<circle cx="23" cy="21" r="6" fill="${A.face}"/><circle cx="41" cy="21" r="6" fill="${A.face}"/><circle cx="23" cy="21" r="3.6" fill="#fff"/><circle cx="41" cy="21" r="3.6" fill="#fff"/><circle cx="23" cy="21" r="1.8" fill="#222"/><circle cx="41" cy="21" r="1.8" fill="#222"/>`;
  else h += `<circle cx="25" cy="32" r="2.6" fill="${A.patches || A.bandit ? '#fff' : '#1d1d1d'}"/><circle cx="39" cy="32" r="2.6" fill="${A.patches || A.bandit ? '#fff' : '#1d1d1d'}"/>`;
  if (A.ear !== 'tuft') h += `<ellipse cx="32" cy="42" rx="${A.topeyes ? 11 : 8}" ry="${A.topeyes ? 4 : 6}" fill="${A.muzzle}"/>`;
  else h += `<path d="M29 37L35 37L32 43Z" fill="${A.nose}"/>`;
  if (A.ear !== 'tuft') h += A.topeyes ? `<path d="M24 41Q32 46 40 41" fill="none" stroke="${A.nose}" stroke-width="2" stroke-linecap="round"/>` : `<ellipse cx="32" cy="39.5" rx="3" ry="2.2" fill="${A.nose}"/><path d="M28.5 44Q32 46.5 35.5 44" fill="none" stroke="${A.nose}" stroke-width="1.6" stroke-linecap="round"/>`;
  return h + '</svg>';
}
function playerAvatar(p) {
  if (ONLINE) return p === 0 ? (ONLINE.spectator ? ONLINE.white.avatar : PROF.avatar) : (ONLINE.opp.avatar || { a: 'owl' });
  if (settings.mode === 'ai') return p === 0 ? PROF.avatar : { a: 'robot' };
  return p === 0 ? PROF.avatar : PROF.guest.avatar;
}

// ---------- sounds (synthesized; off by default) ----------
let AC = null;
function audio() { if (!PROF.sound) return null; try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); return AC; } catch (e) { return null; } }
function noiseHit(t, dur, freq, gain, q) {
  const a = AC, len = Math.max(1, Math.floor(a.sampleRate * dur)), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const s = a.createBufferSource(); s.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q || 1.2;
  const g = a.createGain(); g.gain.value = gain;
  s.connect(f); f.connect(g); g.connect(a.destination); s.start(t);
}
function tone(t, freq, dur, gain, type) {
  const a = AC, o = a.createOscillator(), g = a.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur);
}
const SFX = {
  move() { if (!audio()) return; const t = AC.currentTime + 0.18; noiseHit(t, 0.05, 2600, 0.5, 2); tone(t, 520, 0.06, 0.08, 'triangle'); },
  hit() { if (!audio()) return; const t = AC.currentTime + 0.18; tone(t, 150, 0.22, 0.5); noiseHit(t, 0.09, 900, 0.7, 0.8); },
  roll() { if (!audio()) return; const t = AC.currentTime; for (let i = 0; i < 6; i++) noiseHit(t + i * 0.045 + Math.random() * 0.02, 0.035, 3200 + Math.random() * 1500, 0.35, 3); },
  cube() { if (!audio()) return; const t = AC.currentTime; tone(t, 660, 0.25, 0.15, 'triangle'); tone(t + 0.12, 880, 0.3, 0.13, 'triangle'); },
  win() { if (!audio()) return; const t = AC.currentTime; [523, 659, 784, 1046].forEach((f, i) => tone(t + i * 0.11, f, 0.35, 0.12, 'triangle')); },
};
function buzz(ms) { try { if (PROF.sound && navigator.vibrate) navigator.vibrate(ms); } catch (e) { } }

// ---------- unlocks ----------
function unlockedKeys() {
  const ai = HIST.filter(h => h.mode === 'ai' && h.result);
  const won = ai.filter(h => h.result.winner === 0);
  const got = new Set();
  if (won.length >= 5) got.add('wins5');
  if (won.filter(h => h.level === 'strong').length >= 3) got.add('strong3');
  if (HIST.filter(h => h.result && !h.nGames).length >= 10) got.add('games10');
  if (ai.filter(h => h.result.winner === 1).length >= 5) got.add('loss5');
  for (const h of won) {
    const r = h.result, rec = h.rec || [];
    if ((h.cube || 1) >= 8) got.add('cube8');
    if (r.type === 2) got.add('gammon');
    if (r.type === 3) { got.add('bg'); got.add('gammon'); }
    if (rec.some(e => e.t === 'take' && e.p === 0)) got.add('takewin');
    if (rec.some(e => e.t === 'double' && e.p === 0 && e.cube.v >= 2)) got.add('redouble');
    const s = h.sum || (h.an && h.an.summary);
    if (s && s[0].luck < -0.5) got.add('badluck');
  }
  for (const h of ai) {
    const s = h.sum || (h.an && h.an.summary);
    if (s && s[0].decisions >= 8 && s[0].accuracy >= 80) got.add('acc80');
    if (s && s[0].counts.blunder >= 3) got.add('blunder3');
    if ((h.rec || []).filter(e => e.t === 'turn' && e.p === 0 && e.dice[0] === 6 && e.dice[1] === 6).length >= 3) got.add('sixes3');
  }
  if (typeof NET !== 'undefined' && NET.myUnlocks) for (const k of NET.myUnlocks) got.add(k);
  return got;
}
const gifted = (cat, id) => typeof NET !== 'undefined' && NET.myGrants && NET.myGrants.has(cat + ':' + id);
function owns(cat, id) { const it = SHOP[cat][id]; return !!it && (it.free || gifted(cat, id) || unlockedKeys().has(it.unlock)); }
function checkUnlocks() {
  const got = unlockedKeys(), fresh = [];
  for (const cat in SHOP) for (const id in SHOP[cat]) { const it = SHOP[cat][id]; if (it.unlock && got.has(it.unlock) && !PROF.seen.includes(cat + ':' + id)) { PROF.seen.push(cat + ':' + id); fresh.push(it.name); } }
  if (fresh.length) { saveProfile(); setTimeout(() => toast(`Unlocked: ${fresh.join(', ')}!`), 900); SFX.win(); }
}

// ---------- shop ----------
let shopTab = 'board';
function itemThumb(cat, id) { return withClassic(() => itemThumbInner(cat, id)); }
function itemThumbInner(cat, id) {
  if (cat === 'board') {
    const T = BOARDS[id], save = PROF.equip.board, sl = LOOK;
    PROF.equip.board = id; LOOK = null; let b = boardBaseThemed(T); PROF.equip.board = save; LOOK = sl;
    const n = ++staticBoardN;
    b = b.replace(/id="(\w+)"/g, `id="$1_${id}_${n}"`).replace(/url\(#(\w+)\)/g, `url(#$1_${id}_${n})`);
    return `<svg viewBox="${M + 7 * C - 6} 0 ${6 * C + 12} ${H / 2 + 20}" class="thumb">${b}</svg>`;
  }
  if (cat === 'checkers') { const q = 'tc_' + id + '_' + (++staticBoardN); return `<svg viewBox="-44 -24 88 48" class="thumb"><defs>${checkerDefs(id, q)}</defs><g transform="translate(-21,0)">${checkerShape(id, 0, q)}</g><g transform="translate(21,0)">${checkerShape(id, 1, q)}</g></svg>`; }
  if (cat === 'dice') return `<svg viewBox="-2 -2 64 32" class="thumb"><g>${dieStyled(5, false, id)}</g><g transform="translate(32,0)">${dieStyled(3, true, id)}</g></svg>`;
  const save = PROF.equip.cube; PROF.equip.cube = id; const c = cubeSVG(64); PROF.equip.cube = save;
  return `<svg viewBox="-30 -24 60 48" class="thumb">${c.replace('id="cubeTxt"', '')}</svg>`;
}
function renderShop() {
  const cats = [['board', 'Boards'], ['checkers', 'Checkers'], ['dice', 'Dice'], ['cube', 'Cube']];
  const items = SHOP[shopTab];
  $('shopBody').innerHTML = `<div class="screenHead"><h2>Shop</h2></div><div class="seg" id="shopTabs">${cats.map(([k, l]) => `<button data-v="${k}" class="${k === shopTab ? 'on' : ''}">${l}</button>`).join('')}</div>
   <div class="shopGrid">${Object.keys(items).map(id => {
    const it = items[id], own = owns(shopTab, id), eq = PROF.equip[shopTab] === id;
    const tier = TIER[shopTab] ? TIER[shopTab][id] : null;
    const verified = it.free || gifted(shopTab, id) || (typeof NET !== 'undefined' && NET.myUnlocks && NET.myUnlocks.has(it.unlock));
    const onl = gifted(shopTab, id) ? '<div class="onl ok">🎁 Gifted to you</div>' : tier == null || !MYPROF ? '' : verified ? '<div class="onl ok">Shows to opponents</div>' : `<div class="onl">Online: ${esc(ONLINE_HINT[it.unlock] || '')}</div>`;
    return `<div class="sitem${own ? '' : ' locked'}">${itemThumb(shopTab, id)}<div class="sname2">${esc(it.name)}${tier != null ? ` <span class="tier t${tier}">${TIER_NAME[tier]}</span>` : ''}</div>${onl}
      ${eq ? `<div class="stag">Equipped</div>` : own ? `<button class="b small" data-equip="${id}">Equip</button>` : `<div class="lockline"><svg viewBox="0 0 16 16" width="14" height="14"><rect x="3" y="7" width="10" height="8" rx="2" fill="currentColor"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg> ${esc(it.hint)}</div><button class="b small premium" data-buy="${id}">Unlock $4,999.99/mo</button>`}</div>`;
  }).join('')}</div><p class="snote">Locked items unlock by playing. In online matches both players see the rarer board and checkers (ties go to the higher rating), and only looks earned in online games count there. The store is a joke: nothing here can actually be bought.</p>`;
  $('shopTabs').onclick = e => { const v = e.target.dataset.v; if (v) openShop(v); };
  $('shopBody').querySelector('.shopGrid').onclick = e => {
    const eqb = e.target.closest('[data-equip]'), buy = e.target.closest('[data-buy]');
    if (eqb) { PROF.equip[shopTab] = eqb.dataset.equip; saveProfile(); applyTheme(); openShop(); toast('Equipped'); if (typeof syncLook === 'function') syncLook(); }
    if (buy) paywall(shopTab, buy.dataset.buy);
  };
}
let pwTimer = null;
// accuracy on checker moves alone (no cube decisions); older saved games only have the per-move error
const mAcc = s => s && s.moveAccuracy != null ? s.moveAccuracy : s && s.decisions > (s.cubeN || 0) && s.moveErr != null ? Math.round(1500 / (s.moveErr + 15)) : null;
const accTxt = s => s.cubeN && mAcc(s) != null ? `${s.accuracy} (${mAcc(s)})` : `${s.accuracy}`;
async function paywall(cat, id) {
  const it = SHOP[cat][id];
  let secs = 59;
  const body = `<div class="pw"><div class="pwBadge">PREMIUM ELITE PRO MAX</div>${itemThumb(cat, id)}
    <div class="pwPrice">$4,999<span>.99/month</span></div>
    <div class="pwOld">Was $5,000.00. You save $0.01!</div>
    <div class="pwTimer">Limited-time offer ends in <b id="pwT">0:59</b></div>
    <ul class="pwList"><li>Exclusive ${esc(it.name.toLowerCase())}</li><li>Bragging rights (non-transferable)</li><li>Does not improve your dice</li></ul>
    <p class="pwFine">Not a real store. Nothing can be bought here and no payment details are ever asked for. Billed every month forever, retroactively. Offer void where prohibited, which is everywhere. Prices may increase after each blunder. Or just ${esc(it.hint.charAt(0).toLowerCase() + it.hint.slice(1))} to unlock it for free.</p></div>`;
  clearInterval(pwTimer);
  setTimeout(() => { pwTimer = setInterval(() => { secs = secs > 1 ? secs - 1 : 59; const el = $('pwT'); if (el) el.textContent = '0:' + String(secs).padStart(2, '0'); else clearInterval(pwTimer); }, 1000); }, 50);
  const v = await modal(`Unlock ${it.name}`, body, [{ label: 'Pay with dignity', v: 'dig' }, { label: 'Buy now', v: 'buy', cls: 'primary' }]);
  clearInterval(pwTimer);
  if (v === 'buy') {
    modal('Processing…', `<div class="pwSpin"></div><p style="text-align:center">Contacting your bank…</p>`, []);
    await sleep(1600);
    await modal('Card declined', `<p><b>Try being better at backgammon.</b></p><p class="mnote">To unlock ${esc(it.name)}: ${esc(it.hint.toLowerCase())}.</p>`, [{ label: 'Fine', v: 1, cls: 'primary' }]);
  } else if (v === 'dig') {
    await modal('Payment failed', `<p><b>Insufficient dignity.</b> Your balance was used up on that last take.</p><p class="mnote">To unlock ${esc(it.name)}: ${esc(it.hint.toLowerCase())}.</p>`, [{ label: 'Fair', v: 1, cls: 'primary' }]);
  }
}
function applyTheme() {
  buildBoard();
  for (const k in curPos) delete curPos[k];
  layoutAll(false); render();
}

// ---------- home & menus ----------
function profileLine() {
  const ai = HIST.filter(h => h.mode === 'ai' && h.result);
  const w = ai.filter(h => h.result.winner === 0).length;
  const sums = ai.map(h => h.sum || (h.an && h.an.summary)).filter(Boolean).slice(-10);
  const acc = sums.length ? Math.round(sums.reduce((a, s) => a + s[0].accuracy, 0) / sums.length) : null;
  return ai.length ? `${w}–${ai.length - w} vs computer${acc !== null ? ` · accuracy ${acc}` : ''}` : 'No games yet';
}
function gameInProgress() { if (ONLINE) return ONLINE.game.status === 'active'; return G && G.phase !== 'over' && (G.rec.length > 0 || G.phase === 'moving'); }
async function confirmLeave() {
  return (await modal('Start a new game?', '<p>The game in progress will be abandoned and won\'t count.</p>', [{ label: 'Keep playing', v: false }, { label: 'New game', v: true, cls: 'primary' }]));
}
// profile editor; forGuest=true sets up Black for pass & play and then starts the game
function openProfile(forGuest) {
  const P = forGuest ? PROF.guest : PROF;
  let av = Object.assign({}, P.avatar);
  const grid = () => Object.keys(AVATARS).filter(k => k !== 'robot').map(k => `<button class="avPick${!av.photo && av.a === k ? ' on' : ''}" data-a="${k}" aria-label="${k}">${avatarSVG({ a: k }, 48)}</button>`).join('');
  $('pTitle').textContent = forGuest ? 'Who\'s playing Black?' : 'Your profile';
  $('pBody').innerHTML = `<div class="pTop"><div id="pPrev">${avatarSVG(av, 72)}</div><input id="pName" maxlength="20" value="${esc(P.name)}" aria-label="Name" autocomplete="nickname"></div>
    <div class="avGrid" id="pGrid">${grid()}</div>
    <label class="b upload">Upload a photo<input type="file" accept="image/*" id="pFile" hidden></label>`;
  $('pBtns').innerHTML = `<button class="b" id="pCancel">Cancel</button><button class="b primary" id="pSave">${forGuest ? 'Start game' : 'Save'}</button>`;
  overlayOpen('profileWrap', true);
  const refresh = () => { $('pPrev').innerHTML = avatarSVG(av, 72); $('pGrid').innerHTML = grid(); };
  $('pGrid').onclick = e => { const b = e.target.closest('[data-a]'); if (b) { av = { a: b.dataset.a }; refresh(); } };
  $('pFile').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), s = Math.min(img.width, img.height); x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128); av = { photo: c.toDataURL('image/jpeg', 0.8) }; URL.revokeObjectURL(url); refresh(); };
    img.onerror = () => toast('Couldn\'t read that image');
    img.src = url;
  };
  $('pCancel').onclick = () => overlayOpen('profileWrap', false);
  $('pSave').onclick = () => {
    P.name = ($('pName').value || '').trim().slice(0, 20) || (forGuest ? 'Guest' : 'Player');
    P.avatar = av; saveProfile(); overlayOpen('profileWrap', false);
    if (forGuest) { if (settings.mode !== 'pp') score = [0, 0]; settings.mode = 'pp'; newGame(); go('game'); }
    else showScreen(CUR);
    render();
  };
}
// ---------- result card ----------
function renderOnlineResult(el) {
  const L = ONLINE.L, nm = names(), w = L.matchWinner, h = HIST.find(x => x.id === G.gid), sm = h && (h.sum || (h.an && h.an.summary));
  const rc = ONLINE.ratingChange, v = ONLINE.verify;
  if (ONLINE.spectator) {
    el.innerHTML = `<div class="rcard"><div class="rAv">${avatarSVG(playerAvatar(w), 64)}</div><div class="rTitle">${esc(nm[w])} wins</div>
      <div class="rSub">${L.matchTo ? `Match to ${L.matchTo}` : 'One game'}</div>
      <div class="rScore"><span>${avatarSVG(playerAvatar(0), 26)}${L.score[0]}</span><span class="dash">–</span><span>${L.score[1]}${avatarSVG(playerAvatar(1), 26)}</span></div>
      <div class="rBtns"><button class="b primary" data-r="home">Back to lobby</button></div><button class="rLink" data-r="board">See board</button><button class="rLink" data-r="log">Fair game™</button><button class="rLink" data-r="replay">Replay &amp; coach</button></div>`;
    el.classList.add('open');
    el.onclick = e => { const a = e.target.closest('[data-r]'); if (!a) return; if (a.dataset.r === 'log') { openGameLog(ONLINE.game.id); return; } if (a.dataset.r === 'replay') { openReplay(ONLINE.game.id); return; } if (a.dataset.r === 'home') { leaveOnline(); go('lobby'); } else { G.resultHidden = true; renderResult(); renderControls(); } };
    return;
  }
  el.innerHTML = `<div class="rcard"><div class="rAv">${avatarSVG(playerAvatar(w), 64)}</div>
    <div class="rTitle">${w === 0 ? 'You win!' : esc(nm[1]) + ' wins'}</div>
    <div class="rSub">${L.matchTo ? `Match to ${L.matchTo}` : 'One game'}${L.lastGame && L.lastGame.type === 'resign' ? ' · resigned' : ''}</div>
    <div class="rScore"><span>${avatarSVG(playerAvatar(0), 26)}${L.score[0]}</span><span class="dash">–</span><span>${L.score[1]}${avatarSVG(playerAvatar(1), 26)}</span></div>
    <div class="rAcc">${ONLINE.game.rated ? (rc !== undefined ? `Rating ${Math.round(MYPROF.rating)} (${rc >= 0 ? '+' : ''}${rc.toFixed(1)})` : 'Updating rating…') : 'Casual match'}</div>
    <div class="rAcc">${v ? `<a class="glLink" data-r="log">${v.ok ? `Fair game™ ✓ ${v.rolls} rolls verified` : 'Dice check failed: tell Joe'}</a>` : ''}</div>
    <div class="rAcc">${sm ? `Last game accuracy: <b>${accTxt(sm[0])}</b> you · <b>${accTxt(sm[1])}</b> ${esc(nm[1])}` : 'Tap Review to see accuracy and mistakes'}</div>
    ${(NET.chIn || []).some(c => c.from_user === ONLINE.opp.id) ? `<div class="rAcc"><b>${esc(nm[1])} wants a rematch</b></div>` : NET.outgoing && NET.outgoingTo && NET.outgoingTo.id === ONLINE.opp.id ? `<div class="rAcc">Rematch sent. Waiting for ${esc(nm[1])}…</div>` : ''}
    <div class="rBtns"><button class="b" data-r="review">Review</button><button class="b primary" data-r="again">${(NET.chIn || []).some(c => c.from_user === ONLINE.opp.id) ? 'Accept rematch' : 'Rematch'}</button></div>
    <button class="rLink" data-r="home">Home</button><button class="rLink" data-r="board">See board</button><button class="rLink" data-r="replay">Replay &amp; coach</button></div>`;
  el.classList.add('open');
  el.onclick = e => {
    const a = e.target.closest('[data-r]'); if (!a) return;
    const k = a.dataset.r;
    if (k === 'log') return openGameLog(ONLINE.game.id);
    if (k === 'replay') return openReplay(ONLINE.game.id);
    if (k === 'review') openReview(matchEntry(ONLINE.game.id) || G.gid);
    if (k === 'again') onlineRematch();
    if (k === 'home') { leaveOnline(); go('lobby'); }
    if (k === 'board') { G.resultHidden = true; renderResult(); renderControls(); }
  };
}

function renderResult() {
  const el = $('result');
  if (!G || G.phase !== 'over' || G.resultHidden) { el.classList.remove('open'); return; }
  if (ONLINE && G.result && G.result.match) { renderOnlineResult(el); return; }
  const r = G.result, nm = names(), h = HIST.find(x => x.id === G.gid), sm = h && (h.sum || (h.an && h.an.summary));
  const how = r.type === 'drop' ? `${nm[1 - r.winner]} dropped the cube` : r.type === 'resign' ? `${nm[1 - r.winner]} resigned` : (['', 'Single game', 'Gammon', 'Backgammon'][r.type] || 'Game over') + (G.cube > 1 ? ` · cube ${G.cube}` : '');
  const youWon = settings.mode === 'ai' && r.winner === 0;
  el.innerHTML = `<div class="rcard"><div class="rAv">${avatarSVG(playerAvatar(r.winner), 64)}</div>
    <div class="rTitle">${settings.mode === 'ai' ? (youWon ? 'You win!' : 'Computer wins') : esc(nm[r.winner]) + ' wins!'}</div>
    <div class="rSub">+${r.points} point${r.points > 1 ? 's' : ''} · ${esc(how)}</div>
    <div class="rScore"><span>${avatarSVG(playerAvatar(0), 26)}${score[0]}</span><span class="dash">–</span><span>${score[1]}${avatarSVG(playerAvatar(1), 26)}</span></div>
    <div class="rAcc">${sm ? `Accuracy: <b>${accTxt(sm[0])}</b> ${esc(settings.mode === 'ai' ? 'you' : nm[0])} · <b>${accTxt(sm[1])}</b> ${esc(settings.mode === 'ai' ? 'computer' : nm[1])}` : h && analyzing.has(h.id) ? 'Analyzing the game…' : 'Tap Review to see accuracy and mistakes'}</div>
    <div class="rBtns"><button class="b" data-r="review">Review</button><button class="b primary" data-r="again">Rematch</button></div>
    <button class="rLink" data-r="home">Home</button><button class="rLink" data-r="board">See board</button></div>`;
  el.classList.add('open');
  el.onclick = e => {
    const a = e.target.closest('[data-r]'); if (!a) return;
    const v = a.dataset.r;
    if (v === 'review') openReview(G.gid);
    if (v === 'again') newGame();
    if (v === 'home') openHome();
    if (v === 'board') { G.resultHidden = true; renderResult(); renderControls(); }
  };
}

// ---------- screens & navigation (hash routes: #home #lobby #profile #stats #shop #game) ----------
const ROUTES = ['home', 'lobby', 'profile', 'stats', 'shop', 'game', 'admin', 'inbox'];
let CUR = 'home';
function go(name) {
  if (location.hash === '#' + name) showScreen(name);
  else location.hash = name;
}
function showScreen(name) {
  try { if (updateReady && name !== 'game') setTimeout(() => applyUpdate(), 400); } catch (e) { }
  if (!ROUTES.includes(name)) name = 'home';
  CUR = name;
  for (const s of ['home', 'lobby', 'profile', 'stats', 'shop', 'admin', 'inbox']) overlayOpen(s, s === name);
  if (name === 'home') renderHome();
  else if (name === 'lobby') renderLobby();
  else if (name === 'profile') renderProfileScreen();
  else if (name === 'stats') { renderStats(); logEvent('stats_open'); }
  else if (name === 'shop') { renderShop(); logEvent('shop_open'); }
  else if (name === 'admin') renderAdmin();
  else if (name === 'inbox') renderInbox();
  else render();
  renderTabbar(name);
  if (name !== 'game') { const sc = $(name === 'home' ? 'homeBody' : name + 'Body'); if (sc) sc.scrollTop = 0; }
}
window.addEventListener('hashchange', () => showScreen(location.hash.slice(1) || 'home'));
function openHome() { go('home'); }
function openStats() { go('stats'); }
function openShop(tab) { if (tab) shopTab = tab; go('shop'); }
function openSettings() { go('profile'); }

const ICONS = {
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  home: '<path d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1Z"/>',
  lobby: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6"/><circle cx="17" cy="8" r="2.4"/><path d="M15.5 13.6c2.6-.3 4.6 1.2 5.1 4"/>',
  stats: '<path d="M5 20V11M11 20V5M17 20v-7"/>',
  shop: '<path d="M4.5 8.5h15l-1.3 10.6a2 2 0 0 1-2 1.9H7.8a2 2 0 0 1-2-1.9Z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  back: '<path d="M14.5 5 7.5 12l7 7"/>',
  chev: '<path d="m9.5 6 6 6-6 6"/>',
  swords: '<path d="M14.5 4H20v5.5L9 20.5l-5.5-5.5Z"/><path d="m5 13 6 6M3.5 20.5l2-2"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5s1.1-5.9 3.6-8.5Z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9.5 10.5h.01M14.5 10.5h.01M9.5 14.5h5M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0Z"/><path d="M16 6h2.5a.5.5 0 0 1 .5.5V8a3 3 0 0 1-3 3M8 6H5.5a.5.5 0 0 0-.5.5V8a3 3 0 0 0 3 3M12 13v3.5M8.5 20h7M9.5 20l.5-3.5h4l.5 3.5"/>',
  pass: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M10 17.5h4"/>',
};
const icon = (k, s) => `<svg viewBox="0 0 24 24" width="${s || 24}" height="${s || 24}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;

function renderTabbar(name) {
  const tb = $('tabbar');
  const show = ['home', 'lobby', 'stats', 'shop'].includes(name);
  tb.classList.toggle('open', show);
  if (!show) return;
  const badge = (NET.pending || []).length + (NET.incomingCount || 0);
  tb.innerHTML = [['home', 'Home'], ['lobby', 'Online'], ['stats', 'Stats'], ['shop', 'Shop']].map(([k, l]) =>
    `<button class="tab${k === name ? ' on' : ''}" data-go="${k}">${icon(k, 24)}<span>${l}</span>${k === 'lobby' && badge ? `<i class="badge">${badge}</i>` : ''}</button>`).join('');
  tb.onclick = e => { const t = e.target.closest('[data-go]'); if (t) go(t.dataset.go); };
}
function meSub() {
  if (MYPROF) return `@${MYPROF.username}`;
  return profileLine();
}

// ----- main menu -----
function renderHomePaper(reqLine, inProg, lv, onlineCount) {
  const hr = new Date().getHours(), greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  $('homeBody').innerHTML = `<div class="pHome">
    <div class="pMast"><span class="wm">Shesh Besh</span><span class="acts">${typeof bellHTML === 'function' ? bellHTML() : ''}<button class="meBtn" id="hMe" aria-label="Profile">${avatarSVG(PROF.avatar, 34)}</button></span></div>
    ${MYPROF && reqLine ? `<button class="pReq" id="hReq"><span>${reqLine.replace(/[⚔️🤝]\uFE0F?\s?/gu, '')}</span><span>→</span></button>` : ''}
    <div class="pKick">${greet}, ${esc(PROF.name)}</div>
    <h1 class="pHead">A game of<br><em>chance &amp; skill.</em></h1>
    <div class="pBoard">${staticBoard(newState(), {})}</div>
    ${inProg ? `<button class="pBtn" id="hContinue">${ONLINE ? `Back to your match vs ${esc(ONLINE.opp.display_name)}` : 'Continue your game'}<span>→</span></button>` : ''}
    <button class="pBtn ink" id="hOnline"><span>Play online<small>${onlineCount ? onlineCount + ' friend' + (onlineCount > 1 ? 's' : '') + ' online' : 'Live matches with friends'}</small></span><span>→</span></button>
    <div class="pList">
      <button id="hPlayAI"><span class="no">01</span><span><b>Computer</b><small>${lv[0].toUpperCase() + lv.slice(1)} difficulty</small></span><span>→</span></button>
      <button id="hPlayPP"><span class="no">02</span><span><b>Pass &amp; play</b><small>Two players, one phone</small></span><span>→</span></button>
      <div id="hModes">
      <button data-mode="nack"><span class="no">03</span><span><b>Nackgammon</b><small>Four back checkers each</small></span><span>→</span></button>
      <button data-mode="hyper"><span class="no">04</span><span><b>Hypergammon</b><small>Three checkers each, quick games</small></span><span>→</span></button>
      <button data-mode="don"><span class="no">05</span><span><b>Double or not</b><small>Cube drills graded by the engine</small></span><span>→</span></button>
      </div>
    </div></div>`;
}
function renderHome() {
  const lv = settings.level, inProg = gameInProgress();
  const onlineCount = NET.friends ? NET.friends.filter(f => NET.online.has(f.id)).length : 0;
  const nIn = (NET.chIn || []).length, nFr = (NET.pending || []).length;
  const reqLine = [nIn ? `⚔️ ${nIn} challenge${nIn > 1 ? 's' : ''}` : '', nFr ? `🤝 ${nFr} friend request${nFr > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  if (PAPER()) renderHomePaper(reqLine, inProg, lv, onlineCount);
  else $('homeBody').innerHTML = `
    <div class="homeTop">
      <button class="meBtn" id="hMe" aria-label="Your profile and settings">${avatarSVG(PROF.avatar, 46)}<span><b>${esc(PROF.name)}</b><small>${esc(meSub())}</small></span></button>
      ${typeof bellHTML === 'function' ? bellHTML() : ''}
      ${MYPROF ? `<button class="rankChip" id="hRank" aria-label="Rankings">${icon('trophy', 18)}<b>${Math.round(MYPROF.rating)}</b></button>` : ''}
    </div>
    <div class="brand slim"><div class="hero">${staticBoard(newState(), {})}</div><h1>Shesh Besh</h1></div>
    ${MYPROF && reqLine ? `<button class="reqPill" id="hReq"><span>${reqLine}</span>${icon('chev', 18)}</button>` : ''}
    ${inProg ? `<button class="contCard" id="hContinue"><span class="pulseDot"></span><span><b>${ONLINE ? `Back to your match vs ${esc(ONLINE.opp.display_name)}` : 'Continue your game'}</b><small>${ONLINE ? 'Online' : settings.mode === 'ai' ? 'vs Computer' : 'Pass & play'} · ${score[0]}–${score[1]}</small></span>${icon('chev', 20)}</button>` : ''}
    <button class="modeCard gold" id="hOnline"><span class="mIcon">${icon('globe', 26)}</span><span class="mText"><b>Play online</b><small>${!onlineAvailable() ? 'Available in the installed app' : !ME ? 'Live matches with friends · invite only' : onlineCount ? `${onlineCount} friend${onlineCount > 1 ? 's' : ''} online now` : 'Live matches with friends'}</small></span>${icon('chev', 20)}</button>
    <div class="homeTiles">
      <button class="modeCard tileBtn" id="hPlayAI"><span class="mIcon">${icon('cpu', 24)}</span><b>Computer</b><small>${lv[0].toUpperCase() + lv.slice(1)}</small></button>
      <button class="modeCard tileBtn" id="hPlayPP"><span class="mIcon">${icon('pass', 24)}</span><b>Pass &amp; play</b><small>One phone</small></button>
    </div>
    <div class="sect"><h3>Modes</h3><div class="card flush" id="hModes">
      <div class="frow modeRow" data-mode="nack"><span class="mEmoji">⚔️</span><span class="fname"><b>Nackgammon</b><small>4 back checkers each · longer, tougher games</small></span><button class="b small ghost qBtn" data-help="nack" aria-label="How to play Nackgammon">?</button></div>
      <div class="frow modeRow" data-mode="hyper"><span class="mEmoji">⚡</span><span class="fname"><b>Hypergammon</b><small>3 checkers each · games in minutes</small></span><button class="b small ghost qBtn" data-help="hyper" aria-label="How to play Hypergammon">?</button></div>
      <div class="frow modeRow" data-mode="don"><span class="mEmoji">🎲</span><span class="fname"><b>Double or not</b><small>Cube drills graded by the engine${DON.best ? ` · best streak ${DON.best}` : ''}</small></span><button class="b small ghost qBtn" data-help="don" aria-label="How Double or not works">?</button></div>
    </div></div>`;
  $('hMe').onclick = () => go('profile');
  if ($('hReq')) $('hReq').onclick = () => { NET.tab = 'play'; go('lobby'); };
  if ($('hRank')) $('hRank').onclick = () => openRankings();
  bindBells();
  if ($('hContinue')) $('hContinue').onclick = () => go('game');
  $('hOnline').onclick = () => { if (onlineAvailable() && !ME) openSignIn(); else go('lobby'); };
  $('hPlayAI').onclick = async () => {
    const v = await modal('Play the computer', `<p class="mnote">GNU Backgammon engine. Coach mode and more are in Settings.</p>`,
      [['easy', 'Easy'], ['normal', 'Normal'], ['strong', 'Strong']].map(([k, l]) => ({ label: l, v: k, cls: k === settings.level ? 'primary' : '' })));
    if (!v) return;
    if (inProg && !ONLINE && !await confirmLeave()) return;
    settings.level = v; if (settings.mode !== 'ai' || settings.variant !== 'standard') score = [0, 0]; settings.mode = 'ai'; settings.variant = 'standard'; save(); newGame(); go('game');
  };
  $('hPlayPP').onclick = async () => { if (inProg && !ONLINE && !await confirmLeave()) return; settings.variant = 'standard'; openProfile(true); };
  $('hModes').onclick = async e => {
    const q = e.target.closest('[data-help]');
    if (q) { e.stopPropagation(); const k = q.dataset.help; await modal(k === 'don' ? 'Double or not' : VARIANTS[k].name, k === 'don' ? DON_HELP : VARIANTS[k].help, [{ label: 'Got it', v: 0, cls: 'primary' }]); return; }
    const r = e.target.closest('[data-mode]'); if (!r) return;
    const k = r.dataset.mode;
    if (k === 'don') return openDon();
    const v = await modal(VARIANTS[k].name, `<p class="mnote">Who do you want to play?</p>`, [{ label: 'Pass & play', v: 'pp' }, { label: 'Computer', v: 'ai', cls: 'primary' }]);
    if (!v) return;
    if (inProg && !ONLINE && !await confirmLeave()) return;
    settings.variant = k; score = [0, 0];
    if (v === 'pp') { openProfile(true); return; }
    settings.mode = 'ai'; save(); newGame(); go('game');
  };
}

// ----- profile & settings (under your avatar) -----
function renderProfileScreen() {
  let av = Object.assign({}, PROF.avatar), gridOpen = false;
  const seg = (id, opts, cur) => `<div class="seg" id="${id}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(cur) === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const grid = () => Object.keys(AVATARS).filter(k => k !== 'robot').map(k => `<button class="avPick${!av.photo && av.a === k ? ' on' : ''}" data-a="${k}" aria-label="${k}">${avatarSVG({ a: k }, 48)}</button>`).join('');
  const body = $('profileBody');
  body.innerHTML = `
    <div class="screenHead"><button class="iconBtn" id="prBack" aria-label="Back">${icon('back', 22)}</button><h2>Profile &amp; settings</h2></div>
    <div class="profHero">
      <button class="bigAv" id="prAv" aria-label="Change avatar">${avatarSVG(av, 96)}<span class="avEdit">Change</span></button>
      ${MYPROF ? `<div class="statline"><span><b>${Math.round(MYPROF.rating)}</b>rating</span><span><b>${NET.cards && NET.cards[ME.id] && NET.cards[ME.id].skill != null ? NET.cards[ME.id].skill : '–'}</b>skill</span><span><b>${MYPROF.wins}</b>wins</span><span><b>${MYPROF.losses}</b>losses</span></div>` : ''}
    </div>
    ${MYPROF ? `<div class="card myBadges">${NET.cards[ME.id] ? badgeList(ME.id, 'me') : '<p class="mnote">Loading your badges…</p>'}</div>` : ''}
    <div class="card" id="prGridCard" hidden><div class="avGrid" id="pGrid">${grid()}</div><label class="b upload">Upload a photo<input type="file" accept="image/*" id="pFile" hidden></label></div>
    <div class="card">
      <label class="t" for="prName">Display name</label><input id="prName" class="tin" maxlength="24" value="${esc(PROF.name)}" autocomplete="nickname">
      ${MYPROF ? `<label class="t" for="prUser">Username</label><div class="atwrap"><span>@</span><input id="prUser" class="tin" maxlength="20" autocapitalize="off" value="${esc(MYPROF.username)}"></div>` : ''}
      <button class="b primary big" id="prSave">Save profile</button><p class="mnote" id="prErr"></p>
    </div>
    <div class="sect"><h3>Game</h3><div class="card">
      <label class="t">Computer strength</label>${seg('sLevel', [['easy', 'Easy'], ['normal', 'Normal'], ['strong', 'Strong']], settings.level)}
      <label class="toggle"><input type="checkbox" id="sCoach" ${settings.coach ? 'checked' : ''}><span></span>Coach vs the computer</label>
      <label class="t">Dice</label><div class="seg" id="sDice"><button data-v="board" class="${settings.diceSpot !== 'top' ? 'on' : ''}">On the board</button><button data-v="top" class="${settings.diceSpot === 'top' ? 'on' : ''}">Top corner</button></div>
      <label class="toggle"><input type="checkbox" id="sTapMove" ${settings.tapMove !== 'pick' ? 'checked' : ''}><span></span>One-tap moves (tap a checker to move it by the left die; tap the dice to swap)</label>
      <label class="toggle"><input type="checkbox" id="sSound" ${PROF.sound ? 'checked' : ''}><span></span>Sound and vibration</label>
      <button class="listBtn" id="sLook"><span>Board, checkers &amp; dice</span>${icon('chev', 18)}</button>
      <button class="listBtn" id="sReset"><span>Reset score vs computer (${score[0]}–${score[1]})</span></button>
    </div></div>
    ${onlineAvailable() ? appSettingsHTML() : ''}
    ${MYPROF ? `<div class="sect"><h3>Online</h3><div class="card">
      <label class="toggle"><input type="checkbox" id="sPrivate" ${MYPROF.private ? 'checked' : ''}><span></span>Private profile</label>
      <p class="mnote">Hidden from the player list and search. Only friends can challenge or watch you. People can still add you with your exact username or your link.</p>
      <label class="toggle"><input type="checkbox" id="sAlerts" ${MYPROF.match_alerts ? 'checked' : ''}><span></span>Game alerts</label>
      <p class="mnote">Pop up when someone posts an open game while you're in the app.</p>
    </div></div>` : ''}
    ${MYPROF && MYPROF.is_admin ? `<button class="listBtn adminBtn" id="sAdmin"><span>Owner dashboard</span>${icon('chev', 18)}</button>` : ''}
    <div class="sect"><h3>Account</h3><div class="card">
      ${ME ? `<p class="mnote">Signed in as ${esc(ME.email || '')}</p><button class="listBtn danger" id="sOut"><span>Sign out</span></button>` : onlineAvailable() ? `<button class="listBtn" id="sIn"><span>Sign in to play online</span>${icon('chev', 18)}</button>` : `<p class="mnote">Online accounts work in the installed app.</p>`}
    </div></div>
    <div class="sect"><h3>About</h3><div class="card"><p class="mnote">${esc(Eng.ready ? 'Analysis engine ready: GNU Backgammon neural nets (GPL).' : Eng.failed ? 'Analysis engine couldn\'t load here. Play still works; reviews and the coach need it.' : 'Analysis engine loading…')}</p><p class="mnote">Offline dice use your browser's cryptographic random generator. Online dice are rolled by the server and can be verified after every match. Scoring: single 1, gammon 2, backgammon 3, times the cube.</p></div></div>`;
  const refreshAv = () => { $('prAv').innerHTML = avatarSVG(av, 96) + '<span class="avEdit">Change</span>'; $('pGrid').innerHTML = grid(); };
  if (MYPROF && !NET.cards[ME.id]) wantCards([ME.id]);
  $('prBack').onclick = () => history.length > 1 ? history.back() : go('home');
  $('prAv').onclick = () => { gridOpen = !gridOpen; $('prGridCard').hidden = !gridOpen; };
  $('pGrid').onclick = e => { const b = e.target.closest('[data-a]'); if (b) { av = { a: b.dataset.a }; refreshAv(); } };
  $('pFile').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), s = Math.min(img.width, img.height); x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128); av = { photo: c.toDataURL('image/jpeg', 0.8) }; URL.revokeObjectURL(url); refreshAv(); };
    img.onerror = () => toast('Couldn\'t read that image');
    img.src = url;
  };
  $('prSave').onclick = async () => {
    const name = plain(($('prName').value || '').trim()).slice(0, 24) || 'Player';
    $('prErr').textContent = '';
    if (MYPROF) {
      const uname = ($('prUser').value || '').trim().toLowerCase();
      if (uname !== MYPROF.username) {
        const { error } = await SB.rpc('update_username', { p_username: uname });
        if (error) { $('prErr').textContent = error.message.replace(/^.*?:\s/, ''); return; }
        MYPROF.username = uname;
      }
      const { error } = await SB.from('profiles').update({ display_name: name, avatar: av }).eq('id', ME.id);
      if (error) { $('prErr').textContent = 'Couldn\'t save to your account. Try again.'; return; }
      MYPROF.display_name = name; MYPROF.avatar = av;
    }
    PROF.name = name; PROF.avatar = av; saveProfile();
    toast('Profile saved'); render();
  };
  $('sLevel').onclick = e => { const v = e.target.dataset.v; if (v) { settings.level = v; save(); for (const b of $('sLevel').children) b.classList.toggle('on', b.dataset.v === v); } };
  $('sCoach').onchange = e => { settings.coach = e.target.checked; save(); render(); };
  $('sDice').onclick = e => { const v = e.target.dataset.v; if (!v) return; settings.diceSpot = v; save(); for (const b of $('sDice').children) b.classList.toggle('on', b.dataset.v === v); if (G) placeDice(); };
  $('sTapMove').onchange = e => { settings.tapMove = e.target.checked ? 'auto' : 'pick'; save(); };
  $('sSound').onchange = e => { PROF.sound = e.target.checked; saveProfile(); if (PROF.sound) SFX.cube(); };
  $('sLook').onclick = () => openShop('board');
  $('sReset').onclick = () => { if (ONLINE) return; score = [0, 0]; save(); render(); renderProfileScreen(); };
  if ($('sOut')) $('sOut').onclick = async () => { if (await modal('Sign out?', '<p>You can sign back in any time with your email and password.</p>', [{ label: 'Cancel', v: false }, { label: 'Sign out', v: true, cls: 'primary' }])) { await SB.auth.signOut(); go('home'); } };
  if ($('sIn')) $('sIn').onclick = () => openSignIn();
  if ($('sAdmin')) $('sAdmin').onclick = () => go('admin');
  bindAppSettings();
  const setOnline = async (col, val, el) => {
    const { error } = await SB.from('profiles').update({ [col]: val }).eq('id', ME.id);
    if (error) { el.checked = !val; toast('Couldn\'t save. Try again.'); return; }
    MYPROF[col] = val; toast('Saved');
  };
  if ($('sPrivate')) $('sPrivate').onchange = e => setOnline('private', e.target.checked, e.target);
  if ($('sAlerts')) $('sAlerts').onchange = e => setOnline('match_alerts', e.target.checked, e.target);
}

// ----- in-game menu -----
function openMenu() {
  const items = [['resume', 'Resume game']];
  if (ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active') { items.push(['resign', 'Resign']); items.push(['cancelreq', 'Ask to cancel match']); }
  if (ONLINE && ONLINE.spectator) items.push(['stopwatch', 'Stop watching']);
  items.push(['home', 'Main menu']);
  if (ONLINE) items.push(['lobby', 'Lobby']); else items.push(['new', 'New game']);
  items.push(['settings', 'Settings']);
  $('menuBody').innerHTML = items.map(([k, l]) => `<button class="mItem" data-m="${k}">${l}</button>`).join('');
  overlayOpen('menuWrap', true);
  $('menuBody').onclick = async e => {
    const m = e.target.dataset.m; if (!m) return;
    overlayOpen('menuWrap', false);
    if (m === 'home') go('home');
    if (m === 'lobby') go('lobby');
    if (m === 'resign') resignOnline();
    if (m === 'cancelreq') askCancel();
    if (m === 'stopwatch') { leaveOnline(); go('lobby'); }
    if (m === 'new') { if (!gameInProgress() || await confirmLeave()) newGame(); }
    if (m === 'settings') go('profile');
  };
}

// ---------- boot ----------
{
  loadProfile();
  buildBoard();
  $('board').addEventListener('click', e => { const t = e.target.closest('[data-loc]'); if (t) onBoardTap(t.dataset.loc); });
  $('dicebox').addEventListener('click', onDiceTap);
  let fitT = null; const refit = () => { clearTimeout(fitT); fitT = setTimeout(() => fitBoard(), 120); };
  addEventListener('resize', refit); addEventListener('orientationchange', refit);
  new ResizeObserver(refit).observe(document.querySelector('main'));
  loadHistory();
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => overlayOpen(b.dataset.close, false));
  $('controls').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const a = b.dataset.act;
    if (a === 'roll') doRoll();
    else if (a === 'undo') undo();
    else if (a === 'done') onDone();
    else if (a === 'hint') coachHint();
    else if (a === 'coachCube') coachCube();
    else if (a === 'coachTake') coachTake();
    else if (a === 'review') openReview(lastHistoryId());
    else if (a === 'results') { G.resultHidden = false; render(); }
    else if (a === 'double') offerDouble(G.turn);
    else if (a === 'take') takeDouble();
    else if (a === 'drop') dropDouble();
    else if (a === 'new') newGame();
  });
  $('menuBtn').onclick = () => openMenu();
  bindChat();
  document.querySelectorAll('.sheetW').forEach(w => w.addEventListener('click', e => { if (e.target === w) w.classList.remove('open'); }));
  document.addEventListener('keydown', e => {
    if (e.key === 'z' && (e.metaKey || e.ctrlKey)) undo();
  });
  if (load()) {
    layoutAll(false); render();
    if (isAI(G.turn) && (G.phase === 'preroll' || G.phase === 'moving')) aiTurn();
    if (G.phase === 'offer' && isAI(1 - G.offerFrom)) aiRespond();
  } else newGame();
  showScreen(location.hash.slice(1) || 'home');
  initEngine();
  initOnline().catch(e => console.warn('online unavailable', e));
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !/claude/.test(location.hostname)) navigator.serviceWorker.register('sw.js').catch(() => { });
  startUpdater();
}

// ---------- staying up to date ----------
// The installed app can sit in memory for days. It checks for a newer version when it comes back to the screen and
// every 5 minutes. A new version loads right away unless you're mid-game; then it waits until the game is over.
const APP_BUILD = '__APP_BUILD__';
let updateReady = false;
function busyPlaying() {
  if (ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active') return true;
  // don't pull the rug while someone is looking at a result, a review, a replay or the dice proof
  if (CUR === 'game' || ['result', 'review', 'replay', 'glog', 'modal'].some(id => { const el = $(id); return el && el.classList.contains('open'); })) return true;
  return CUR === 'game' && G && G.phase !== 'over' && !ONLINE && G.rec && G.rec.length > 0;
}
async function checkUpdate() {
  if (APP_BUILD.startsWith('__') || document.hidden) return;
  try {
    const r = await fetch('/version.json?t=' + Date.now(), { cache: 'no-store' });
    const v = await r.json();
    if (v.build && v.build !== APP_BUILD) { updateReady = true; applyUpdate(); }
  } catch (e) { }
}
function applyUpdate() {
  if (!updateReady) return;
  if (busyPlaying()) { if (!applyUpdate.told) { applyUpdate.told = true; toast('An update is ready. It installs when this game ends.'); } return; }
  try { sessionStorage.setItem('bg-updated', '1'); } catch (e) { }
  location.reload();
}
function startUpdater() {
  try { if (sessionStorage.getItem('bg-updated')) { sessionStorage.removeItem('bg-updated'); setTimeout(() => toast('Updated to the latest version'), 800); } } catch (e) { }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
  setInterval(checkUpdate, 5 * 60000);
  setInterval(applyUpdate, 5000);
  setTimeout(checkUpdate, 3000);
}
