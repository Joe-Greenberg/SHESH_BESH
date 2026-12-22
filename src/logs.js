// ---------- game log & dice proof (read only) ----------
// Anyone who can see a match (its players and watchers) can open its full move log and check every roll: on the phone,
// and with any outside SHA-256 / HMAC-SHA256 calculator, so nobody has to take the app's word for it.
const GLOG = { game: null, events: [], names: ['', ''], rolls: [] };
async function hmacHex(seed, msg) {
  const key = await crypto.subtle.importKey('raw', encC.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, encC.encode(msg)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
// one roll worked out step by step: the messages signed, their hex output, and which bytes became the dice
async function rollProof(game, n) {
  const s = game.client_seeds, steps = [], dice = [];
  for (let k = 0; dice.length < 2; k++) {
    const msg = `${game.id}:${s[0]}:${s[1]}:${n}${k ? ':' + k : ''}`, hex = await hmacHex(game.server_seed, msg), used = [];
    for (let i = 0; i < 64 && dice.length < 2; i += 2) {
      const b = parseInt(hex.slice(i, i + 2), 16);
      if (b < 252) { dice.push(b % 6 + 1); used.push({ i, b, d: b % 6 + 1 }); } else used.push({ i, b, skip: true });
    }
    steps.push({ msg, hex, used });
  }
  return { n, dice, steps };
}
const ptNum = (x, p) => x === 24 ? 'bar' : x === 25 ? 'off' : String(p === 0 ? x + 1 : 24 - x);
function moveText(ms, p) {
  if (!ms || !ms.length) return 'no move';
  const parts = ms.map(m => `${ptNum(m.from, p)}/${ptNum(m.to, p)}${m.hit ? '*' : ''}`), c = {};
  parts.forEach(x => c[x] = (c[x] || 0) + 1);
  return Object.keys(c).map(k => c[k] > 1 ? `${k}(${c[k]})` : k).join(' ');
}
async function openGameLog(gameId) {
  overlayOpen('glog', true);
  const body = $('glogBody');
  body.innerHTML = `<p class="empty">Loading the log…</p>`;
  const [{ data: game, error }, { data: evs }] = await Promise.all([
    SB.from('games').select('id,white,black,match_to,variant,status,created_at,updated_at,seed_hash,client_seeds,server_seed').eq('id', gameId).single(),
    SB.from('game_events').select('seq,type,player,payload,created_at').eq('game_id', gameId).order('seq')]);
  if (error || !game) { body.innerHTML = `<p class="empty">This match's log isn't available to you.</p>`; return; }
  const [w, b] = await Promise.all([getProfile(game.white), getProfile(game.black)]);
  Object.assign(GLOG, { game, events: evs || [], names: [w ? w.display_name : 'White', b ? b.display_name : 'Black'], rolls: [] });
  // which roll number each dice event used (the opening roll re-rolls doubles, so it can use several)
  let n = 0;
  for (const e of GLOG.events) {
    if (e.type === 'gamestart') { e.rollNs = []; let d; do { e.rollNs.push(n); d = game.server_seed ? (await rollProof(game, n)).dice : null; n++; } while (d && d[0] === d[1]); }
    else if (e.type === 'turn' && !e.payload.opening) e.rollNs = [n++];
  }
  let ok = 0, bad = 0, hashOk = null;
  if (game.server_seed) {
    hashOk = (await sha256HexC(game.server_seed)) === game.seed_hash;
    for (const e of GLOG.events) if (e.rollNs) {
      const last = await rollProof(game, e.rollNs[e.rollNs.length - 1]);
      e.check = last.dice[0] === e.payload.dice[0] && last.dice[1] === e.payload.dice[1];
      e.check ? ok++ : bad++;
    }
  }
  renderGameLog({ ok, bad, hashOk });
}
function renderGameLog(v) {
  const g = GLOG.game, nm = GLOG.names, revealed = !!g.server_seed;
  const t = d => new Date(d).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const copyRow = (label, val, key) => `<div class="glKV"><span>${label}</span><code>${esc(val || '—')}</code>${val ? `<button class="b small" data-copy="${key}">Copy</button>` : ''}</div>`;
  const status = !revealed ? `<div class="glBadge wait">Match in progress. The secret seed is revealed when it ends, and then every roll can be checked.</div>`
    : (v.hashOk && !v.bad ? `<div class="glBadge ok">✓ All ${v.ok} rolls verified</div>`
      : `<div class="glBadge bad">✗ Check failed: ${v.hashOk ? '' : 'the seed doesn\'t match its fingerprint. '}${v.bad ? v.bad + ' roll(s) don\'t match.' : ''}</div>`);
  const rows = GLOG.events.map(e => {
    const who = e.player === 0 || e.player === 1 ? esc(nm[e.player]) : '';
    let what = '';
    if (e.type === 'gamestart') what = `<b>Game ${e.payload.gameNo} starts</b> · score ${e.payload.score.join('–')}${e.payload.crawford ? ' · Crawford' : ''} · opening roll ${e.payload.dice.join('-')}`;
    else if (e.type === 'turn') what = `rolled <b>${e.payload.dice.join('-')}</b> · ${esc(moveText(e.payload.moves, e.player))}`;
    else if (e.type === 'double') what = `doubles to ${(e.payload.cube && e.payload.cube.v || 1) * 2}`;
    else if (e.type === 'take') what = 'takes'; else if (e.type === 'drop') what = 'passes';
    else if (e.type === 'skip') what = 'can\'t move';
    else if (e.type === 'decided') what = 'game decided: the rest is borne off automatically';
    else if (e.type === 'gameover') what = `<b>${esc(nm[e.payload.winner])} wins game ${e.payload.gameNo}</b> · ${e.payload.points} pt${e.payload.points > 1 ? 's' : ''}`;
    else what = esc(e.type);
    const mark = e.rollNs ? (e.check === true ? '<i class="ok">✓</i>' : e.check === false ? '<i class="bad">✗</i>' : '') : '';
    return `<div class="glRow"><span class="glSeq">${e.seq}</span><div class="glTxt">${e.type === 'gamestart' || e.type === 'gameover' ? '' : `<b>${who}</b> `}${what}${mark}
      <small>${t(e.created_at)}${e.rollNs && revealed ? ` · <a data-roll="${e.seq}">roll #${e.rollNs[e.rollNs.length - 1] + 1}: show the math</a>` : ''}</small><div class="glMath" id="glm${e.seq}"></div></div></div>`;
  }).join('');
  $('glogBody').innerHTML = `
    <div class="card">${status}
      <button class="b small primary glReplay" onclick="openReplay('${g.id}')">Replay with coach</button>
      <small class="muted">${esc(nm[0])} vs ${esc(nm[1])} · ${g.match_to ? `match to ${g.match_to}` : 'one game'} · ${t(g.created_at)}. Every roll comes from a secret seed locked in before the match, mixed with a seed from each player's phone. Your phone just rechecked all of them. Read only.</small>
      <details class="glHow"><summary>The seeds</summary>
        ${copyRow('Fingerprint, locked before the first roll', g.seed_hash, 'hash')}
        ${copyRow('Secret seed, revealed at the end', g.server_seed, 'seed')}
        ${copyRow(`${esc(nm[0])}'s phone seed`, g.client_seeds && g.client_seeds[0], 's0')}
        ${copyRow(`${esc(nm[1])}'s phone seed`, g.client_seeds && g.client_seeds[1], 's1')}
        ${copyRow('Match ID', g.id, 'gid')}
      </details>
      <details class="glHow"><summary>Check it yourself</summary>
        <p>Search "SHA256 online" and "HMAC SHA256 online" and use any free calculator.</p>
        <p><b>1.</b> Paste the secret seed into SHA-256. You should get the fingerprint, which was fixed before the first roll.</p>
        <p><b>2.</b> Tap "show the math" on any roll below and copy its message. In HMAC-SHA256, use the secret seed as the key and that message as the text.</p>
        <p><b>3.</b> Read the result two characters at a time as numbers (00 = 0 … ff = 255), skipping fc–ff. Each number's remainder after dividing by 6, plus 1, is a die. The first two are the roll.</p>
        <p class="mnote">The secret seed was locked in before the second player's phone sent its seed, so the server couldn't aim the rolls, and neither player knew the secret seed. Computer: <code>printf '%s' "MESSAGE" | openssl dgst -sha256 -hmac "SECRET SEED"</code></p>
        <button class="b small" id="glCopy">Copy the full log</button>
      </details></div>
    <div class="glList">${rows}</div>`;
  $('glogBody').onclick = async e => {
    const c = e.target.closest('[data-copy]');
    if (c) { const k = c.dataset.copy, val = { hash: g.seed_hash, seed: g.server_seed, s0: g.client_seeds[0], s1: g.client_seeds[1], gid: g.id }[k]; try { await navigator.clipboard.writeText(val); toast('Copied'); } catch (_) { } return; }
    const r = e.target.closest('[data-roll]');
    if (r) {
      const ev = GLOG.events.find(x => String(x.seq) === r.dataset.roll), box = $('glm' + ev.seq);
      if (box.innerHTML) { box.innerHTML = ''; return; }
      const proofs = await Promise.all(ev.rollNs.map(n => rollProof(g, n)));
      box.innerHTML = proofs.map((p, j) => `${ev.rollNs.length > 1 ? `<p class="mnote">${j < proofs.length - 1 ? `Roll #${p.n + 1} came out ${p.dice.join('-')}, a double, so the opening roll was rolled again.` : `Roll #${p.n + 1}:`}</p>` : ''}
        ${p.steps.map(s => `<div class="glKV"><span>Message</span><code>${esc(s.msg)}</code><button class="b small" data-msg="${esc(s.msg)}">Copy</button></div>
        <div class="glKV"><span>HMAC output</span><code class="glHex">${s.hex.slice(0, 16)}…</code></div>
        <p class="mnote">${s.used.map(u => `${s.hex.slice(u.i, u.i + 2)} = ${u.b}${u.skip ? ' (skipped, 252+)' : ` → ${u.b} mod 6 = ${u.b % 6} → die ${u.d}`}`).join('<br>')}</p>`).join('')}
        <p class="mnote"><b>Result ${p.dice.join('-')}</b></p>`).join('');
      return;
    }
    const m = e.target.closest('[data-msg]');
    if (m) { try { await navigator.clipboard.writeText(m.dataset.msg); toast('Message copied'); } catch (_) { } return; }
    if (e.target.id === 'glCopy') {
      const out = { match: { id: g.id, white: nm[0], black: nm[1], match_to: g.match_to, status: g.status, seed_hash: g.seed_hash, server_seed: g.server_seed, client_seeds: g.client_seeds },
        dice_rule: 'HMAC-SHA256(key=server_seed, msg=`${id}:${client_seeds[0]}:${client_seeds[1]}:${n}` [+ `:${k}` if more bytes are needed]); bytes < 252 → b % 6 + 1; n counts rolls from 0, opening doubles are re-rolled',
        events: GLOG.events.map(e => ({ seq: e.seq, at: e.created_at, type: e.type, player: e.player, roll_n: e.rollNs, payload: e.payload })) };
      try { await navigator.clipboard.writeText(JSON.stringify(out, null, 1)); toast('Full log copied'); } catch (_) { toast('Couldn\'t copy'); }
    }
  };
}
window.openGameLog = openGameLog;
document.addEventListener('click', e => { if (e.target.id === 'fairMark' && ONLINE) openGameLog(ONLINE.game.id); });
// one-time banner introducing Fair game™
function fairIntro() {
  try { if (localStorage.getItem('bg-fair-intro')) return newsIntro(); localStorage.setItem('bg-fair-intro', '1'); } catch (e) { return; }
  setTimeout(newsIntro, 31000);
  banner(`<span>🎲 <b>New: Fair game™.</b> Tap it under the board in any online match to check every roll yourself.</span>`, 'How', () =>
    modal('Fair game™', `<p>Every online roll comes from a secret seed locked in before the match, mixed with a seed from each player's phone.</p>
      <p>Tap <b>Fair game™</b> under the board, or on the end-of-match card. Your phone rechecks every roll and shows a ✓.</p>
      <p>Want to check it without trusting the app? Open <b>Check it yourself</b> there and use any free SHA-256 calculator online.</p>`, [{ label: 'Got it', v: 1, cls: 'primary' }]), 30000);
}

// one-time announcement: idle matches and the new-year reset
function newsIntro() {
  try { if (localStorage.getItem('bg-news-1219')) return; localStorage.setItem('bg-news-1219', '1'); } catch (e) { return; }
  banner(`<span>📣 <b>Heads up.</b> Matches now stay open 3 days without a move (was 6 hours). All stats and scores reset at the start of the new year.</span>`, 'OK', () => { }, 30000);
}
