// ----- analytics: a few anonymous-to-others usage events, readable only through the owner dashboard -----
function logEvent(name, props) {
  try { if (typeof SB !== 'undefined' && SB && ME && MYPROF) SB.from('app_events').insert({ user_id: ME.id, name, props: props || null }).then(() => { }, () => { }); } catch (e) { }
}
// ---------- community: lobby (Play / Friends / Players), open games, quick match, watching, chat ----------
const LENS = [[0, '1 game'], [3, '3 pts'], [5, '5 pts'], [7, '7 pts'], [11, '11 pts']];
const lenTxt = n => n ? `${n}-point match` : 'One game';
Object.assign(NET, { tab: 'play', seats: [], myGames: [], live: [], dir: { q: '', scope: 'all', rows: null }, mySeat: null, presMeta: {}, quickLen: 0, beat: null, seatSub: null, seatPoll: null });
const isOn = id => NET.online.has(id);
const isPlaying = id => !!(NET.presMeta[id] && NET.presMeta[id].playing);
// your own live match against this player, if any (so we offer "Go to match", never "Watch")
const vsMe = id => { const g = (NET.myGames || []).find(x => x.status !== 'finished' && x.status !== 'abandoned' && (x.white === id || x.black === id)); return g ? g.id : null; };
function statusTxt(p) {
  if (vsMe(p.id)) return '<span class="st play">Playing you</span>';
  if (isPlaying(p.id)) return '<span class="st play">In a match</span>';
  if (isOn(p.id)) return '<span class="st on">Online</span>';
  if (p.last_seen) { const m = (Date.now() - new Date(p.last_seen)) / 60000; return `<span class="st">${m < 2 ? 'active just now' : m < 60 ? Math.round(m) + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'}</span>`; }
  return '';
}
const errMsg = (e, d) => { const m = (e && e.message) || d || 'Something went wrong'; return m.replace(/^.*?:\s(?=[A-Z])/, ''); };
async function fnErr(error) { try { const j = await error.context.json(); return j.error || 'Connection problem'; } catch (e) { return 'Connection problem'; } }

// ----- presence and heartbeat -----
function trackPresence() {
  if (!NET.presence || !ME) return;
  NET.presence.track({ at: Date.now(), visible: !document.hidden, playing: ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active' ? ONLINE.game.id : null, watching: ONLINE && ONLINE.spectator ? ONLINE.game.id : null, build: APP_BUILD }).catch(() => { });
}
document.addEventListener('visibilitychange', () => trackPresence());
function startCommunity() {
  clearInterval(NET.beat);
  SB.rpc('touch').then(() => { }, () => { });
  logEvent('app_open', { standalone: !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches) });
  NET.beat = setInterval(() => { if (!document.hidden && ME) SB.rpc('touch').then(() => { }, () => { }); }, 45000);
  NET.seatSub = SB.channel('seats')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'open_seats' }, e => onSeatChange(e))
    .subscribe();
  loadSeats();
  const add = (() => { try { return localStorage.getItem('bg-add'); } catch (e) { return null; } })();
  if (add) { try { localStorage.removeItem('bg-add'); } catch (e) { } if (add !== MYPROF.username) offerAdd(add); }
}
function stopCommunity() {
  clearInterval(NET.beat); clearInterval(NET.seatPoll);
  if (NET.seatSub && SB) { SB.removeChannel(NET.seatSub); NET.seatSub = null; }
}
async function offerAdd(username) {
  const { data } = await SB.from('profiles').select('id,username,display_name,avatar,rating,wins,losses').eq('username', username).maybeSingle();
  const ok = await modal('Add friend?', `<div class="fhead">${avatarSVG(data && data.avatar, 56)}<div><b>${esc(data ? data.display_name : '@' + username)}</b><small>@${esc(username)} shared their link with you</small></div></div>`,
    [{ label: 'Not now', v: false }, { label: 'Add friend', v: true, cls: 'primary' }]);
  if (!ok) return;
  const { data: r, error } = await SB.rpc('friend_request', { p_username: username });
  if (error) { toast(errMsg(error)); return; }
  toast(r === 'accepted' || r === 'already friends' ? 'You\'re friends' : 'Friend request sent');
  if (data && (r === 'sent' || r === 'accepted')) notifyPush('friend', { user_id: data.id });
  await loadFriends(); refreshFriendsUI();
}

// ----- open games -----
let seatT = null;
function onSeatChange(e) {
  const n = e.new || {};
  if (n.user_id === ME.id && n.game_id && NET.mySeat && NET.mySeat.id === n.id) { seatTaken(n); return; }
  if (e.eventType === 'INSERT' && n.user_id !== ME.id && MYPROF && MYPROF.match_alerts && !ONLINE) seatAlert(n);
  clearTimeout(seatT); seatT = setTimeout(loadSeats, 300);
}
async function loadSeats() {
  if (!ME || !MYPROF) return;
  const { data } = await SB.from('open_seats').select('*').eq('status', 'open').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(40);
  const rows = data || [];
  for (const s of rows) await getProfile(s.user_id);
  NET.seats = rows.filter(s => s.user_id !== ME.id && NET.profiles[s.user_id]);
  const mine = rows.find(s => s.user_id === ME.id);
  if (mine && !NET.mySeat) watchMySeat(mine);
  if (!mine && NET.mySeat && !NET.mySeat.quick) { NET.mySeat = null; clearInterval(NET.seatPoll); }
  if (CUR === 'lobby' && NET.tab === 'play') renderLobby();
  renderTabbar(CUR);
}
async function seatAlert(s) {
  const p = await getProfile(s.user_id); if (!p) return;
  banner(`${avatarSVG(p.avatar, 28)}<span><b>${esc(p.display_name)}</b> wants a ${s.match_to ? s.match_to + '-point match' : 'game'}</span>`, 'Play', () => takeSeat(s.id));
}
function banner(html, label, fn, ms) {
  let b = $('banner');
  if (!b) { b = document.createElement('div'); b.id = 'banner'; document.body.appendChild(b); }
  b.innerHTML = `<div class="bnText">${html}</div><button class="b small primary" id="bnGo">${label}</button><button class="bnX" id="bnX" aria-label="Dismiss">✕</button>`;
  b.classList.add('show');
  clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('show'), ms || 12000);
  $('bnGo').onclick = () => { b.classList.remove('show'); fn(); };
  $('bnX').onclick = () => b.classList.remove('show');
}
function watchMySeat(seat) {
  NET.mySeat = { id: seat.id, quick: seat.kind === 'quick', len: seat.match_to, expires: new Date(seat.expires_at) };
  clearInterval(NET.seatPoll);
  NET.seatPoll = setInterval(async () => {
    if (!NET.mySeat) { clearInterval(NET.seatPoll); return; }
    const { data } = await SB.from('open_seats').select('*').eq('id', NET.mySeat.id).maybeSingle();
    if (!data) return;
    if (data.game_id) seatTaken(data);
    else if (data.status !== 'open' || new Date(data.expires_at) < new Date()) seatGone();
  }, 3000);
}
function seatGone() {
  const q = NET.mySeat && NET.mySeat.quick;
  NET.mySeat = null; clearInterval(NET.seatPoll);
  if (q && $('modalWrap').classList.contains('open')) {
    $('modalWrap').classList.remove('open');
    modal('No one found', '<p>Nobody was looking for the same game right now. Post an open game so friends can join when they see it?</p>', [{ label: 'Not now', v: 0 }, { label: 'Post open game', v: 1, cls: 'primary' }])
      .then(v => { if (v) postSeat('open', NET.quickLen, true); });
  }
  if (CUR === 'lobby') renderLobby();
}
async function seatTaken(seat) {
  if (!NET.mySeat || NET.mySeat.id !== seat.id) return;
  NET.mySeat = null; clearInterval(NET.seatPoll);
  $('modalWrap').classList.remove('open');
  const p = await getProfile(seat.taken_by);
  SFX.cube(); buzz(60);
  toast(`${p ? p.display_name : 'Someone'} joined your game`);
  await openOnlineGame(seat.game_id);
}
async function postSeat(kind, len, rated) {
  await loadGames(); if (!await liveMatchGuard()) return;
  NET.quickLen = len; logEvent(kind === 'quick' ? 'quick_match' : 'post_game', { len });
  const { data, error } = await SB.functions.invoke('game', { body: { action: 'post_seat', kind, match_to: len, rated, seed: randSeed() } });
  if (error) { toast(await fnErr(error)); return; }
  if (data.game) { SFX.cube(); await openOnlineGame(data.game.id, data.game); return; }
  watchMySeat(data.seat); notifyPush('seat', { seat_id: data.seat.id });
  if (kind === 'quick') {
    const v = await modal('Finding an opponent', `<div class="pwSpin"></div><p class="center">${lenTxt(len)}${rated ? ' · rated' : ''}. You'll be matched with the closest rating that's looking right now.</p>`, [{ label: 'Cancel', v: 'cancel' }]);
    if (v === 'cancel' && NET.mySeat) { NET.mySeat = null; clearInterval(NET.seatPoll); await SB.rpc('cancel_seat'); }
  } else { toast('Posted. You\'ll jump in when someone joins'); loadSeats(); }
  if (CUR === 'lobby') renderLobby();
}
async function cancelMySeat() { NET.mySeat = null; clearInterval(NET.seatPoll); await SB.rpc('cancel_seat'); loadSeats(); }
async function takeSeat(id) {
  await loadGames(); if (!await liveMatchGuard()) return;
  if (ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active') { toast('Finish your current match first'); return; }
  logEvent('take_game');
  const { data, error } = await SB.functions.invoke('game', { body: { action: 'take_seat', seat_id: id, seed: randSeed() } });
  if (error) { toast(await fnErr(error)); loadSeats(); return; }
  SFX.cube(); await openOnlineGame(data.game.id, data.game);
}
function postSetup() {
  let len = NET.quickLen || 0, rated = true;
  const draw = () => {
    $('pTitle').textContent = 'Post an open game';
    $('pBody').innerHTML = `<p class="mnote">It shows in everyone's lobby. The first person to tap Play joins you.</p><label class="t">Length</label><div class="seg" id="psLen">${LENS.map(([v, l]) => `<button data-v="${v}" class="${v === len ? 'on' : ''}">${l}</button>`).join('')}</div>
      <label class="toggle"><input type="checkbox" id="psRated" ${rated ? 'checked' : ''}><span></span>Rated</label>`;
    $('psLen').onclick = e => { const v = e.target.dataset.v; if (v !== undefined) { len = +v; draw(); } };
    $('psRated').onchange = e => { rated = e.target.checked; };
  };
  draw();
  $('pBtns').innerHTML = `<button class="b" id="psCancel">Cancel</button><button class="b primary" id="psGo">Post</button>`;
  overlayOpen('profileWrap', true);
  $('psCancel').onclick = () => overlayOpen('profileWrap', false);
  $('psGo').onclick = () => { overlayOpen('profileWrap', false); postSeat('open', len, rated); };
}

// ----- matches: mine and live -----
async function loadGames() {
  if (!ME || !MYPROF) return;
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const [mine, live] = await Promise.all([
    SB.from('games').select('id,white,black,match_to,rated,variant,state,updated_at').eq('status', 'active').or(`white.eq.${ME.id},black.eq.${ME.id}`).order('updated_at', { ascending: false }).limit(5),
    SB.from('games').select('id,white,black,match_to,rated,variant,state,updated_at').eq('status', 'active').gt('updated_at', since).not('white', 'eq', ME.id).not('black', 'eq', ME.id).order('updated_at', { ascending: false }).limit(10),
  ]);
  NET.myGames = mine.data || []; NET.live = live.data || [];
  for (const g of [...NET.myGames, ...NET.live]) { await getProfile(g.white); await getProfile(g.black); }
  if (CUR === 'lobby' && NET.tab === 'play') renderLobby();
}

// ----- lobby screen -----
function renderLobby() {
  const body = $('lobbyBody');
  const head = `<div class="screenHead"><h2>Play online</h2>${MYPROF ? bellHTML() + `<button class="rankChip" id="lMe" aria-label="Rankings">${icon('trophy', 18)}<b>${Math.round(MYPROF.rating)}</b></button>` : ''}</div>`;
  if (!onlineAvailable()) { body.innerHTML = head + `<div class="card"><p>Online play works in the installed app at your game's web address.</p></div>`; return; }
  if (!ME) { body.innerHTML = head + `<div class="card center"><p>Invite only. Sign in to play your friends live.</p><button class="b primary big" id="oSignIn">Sign in</button></div>`; $('oSignIn').onclick = () => openSignIn(); return; }
  if (!MYPROF) { body.innerHTML = head + `<div class="card center"><p>You're signed in. Enter your invite code to finish joining.</p><button class="b primary big" id="oJoin">Finish joining</button></div>`; $('oJoin').onclick = openJoin; return; }
  const reqN = NET.pending.length;
  const tabs = `<div class="seg ltabs" id="lTabs">${[['play', 'Play'], ['friends', 'Friends' + (reqN ? ` <i class="cnt">${reqN}</i>` : '')], ['players', 'Players']].map(([k, l]) => `<button data-t="${k}" class="${NET.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const keepQ = NET.tab === 'players' && $('dirQ') && document.activeElement === $('dirQ');
  body.innerHTML = head + tabs + `<div id="lPane">${NET.tab === 'play' ? playPane() : NET.tab === 'friends' ? friendsPane() : playersPane()}</div>`;
  $('lTabs').onclick = e => { const t = e.target.closest('[data-t]'); if (!t) return; NET.tab = t.dataset.t; renderLobby(); if (NET.tab === 'play') { loadSeats(); loadGames(); } if (NET.tab === 'players') loadDir(); };
  if ($('lMe')) $('lMe').onclick = openRankings;
  bindBells();
  bindLobby();
  if (keepQ) { const q = $('dirQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}
function gameRow(g, mineView) {
  const W = NET.profiles[g.white], B = NET.profiles[g.black], st = g.state || {};
  if (mineView) {
    const me = g.white === ME.id ? 0 : 1, opp = me === 0 ? B : W, sc = me === 0 ? st.score : [st.score[1], st.score[0]];
    const myTurn = (st.phase === 'offer' ? 1 - st.offerFrom : st.turn) === me;
    return `<button class="frow" data-game="${g.id}"><span class="fav">${avatarSVG(opp && opp.avatar, 40)}</span><span class="fname"><b>vs ${esc(opp ? opp.display_name : 'Friend')}</b><small>${varTag(g.variant)}${lenTxt(g.match_to)} · ${sc[0]}–${sc[1]}</small></span><span class="fgo ${myTurn ? '' : 'dim'}">${myTurn ? 'Your turn' : 'Their turn'}</span></button>`;
  }
  return `<button class="frow" data-watch="${g.id}"><span class="fav duo">${avatarSVG(W && W.avatar, 30)}${avatarSVG(B && B.avatar, 30)}</span><span class="fname"><b>${esc(W ? W.display_name : '?')} vs ${esc(B ? B.display_name : '?')}</b><small>${lenTxt(g.match_to)} · ${st.score ? st.score[0] + '–' + st.score[1] : ''}</small></span><span class="fgo">Watch</span></button>`;
}
function requestsHTML(compact) {
  const left = t => { const m = Math.max(0, Math.round((new Date(t) - Date.now()) / 60000)); return m < 1 ? '<1m left' : m + 'm left'; };
  const len = n => n ? n + '-pt' : '1 game';
  const rows = [];
  for (const c of NET.chIn || []) { const p = NET.profiles[c.from_user]; if (!p) continue;
    rows.push(`<div class="frow req"><span class="fav">${avatarSVG(p.avatar, 40)}<i class="dot ${isOn(p.id) ? 'on' : ''}"></i></span><span class="fname" data-player="${p.id}"><b>⚔️ ${esc(p.display_name)}</b><small>Challenges you · ${varTag(c.variant)}${len(c.match_to)}${c.rated ? '' : ' casual'} · ${left(c.expires_at)}</small></span><button class="b small ghost rq" data-chno="${c.id}" aria-label="Decline">✕</button><button class="b small primary rq" data-chyes="${c.id}" aria-label="Accept">✓</button></div>`); }
  for (const p of NET.pending || []) rows.push(`<div class="frow req"><span class="fav">${avatarSVG(p.avatar, 40)}</span><span class="fname" data-player="${p.id}"><b>🤝 ${esc(p.display_name)}</b><small>Friend request · ${Math.round(p.rating)}</small></span><button class="b small ghost rq" data-fdec="${p.id}" aria-label="Decline">✕</button><button class="b small primary rq" data-facc="${p.id}" aria-label="Accept">✓</button></div>`);
  if (!compact) {
    for (const c of NET.chOut || []) { const p = NET.profiles[c.to_user]; if (!p) continue;
      rows.push(`<div class="frow req out"><span class="fav">${avatarSVG(p.avatar, 40)}</span><span class="fname" data-player="${p.id}"><b>${esc(p.display_name)}</b><small>You challenged · ${varTag(c.variant)}${len(c.match_to)} · ${left(c.expires_at)}</small></span><button class="b small ghost" data-chcancel="${c.id}">Cancel</button></div>`); }
    for (const p of NET.sent || []) rows.push(`<div class="frow req out"><span class="fav">${avatarSVG(p.avatar, 40)}</span><span class="fname" data-player="${p.id}"><b>${esc(p.display_name)}</b><small>You sent a friend request</small></span><button class="b small ghost" data-funsend="${p.id}">Cancel</button></div>`);
  }
  return rows;
}
// finished matches anyone here can replay with the coach
async function loadRecent() {
  if (!SB || !ME || NET.recentLoading || (NET.recentAt && Date.now() - NET.recentAt < 60000)) return;
  NET.recentLoading = true;
  try {
    const { data } = await SB.from('games').select('id,white,black,match_to,variant,state,updated_at').eq('status', 'finished').neq('variant', 'hyper').order('updated_at', { ascending: false }).limit(8);
    NET.recentAt = Date.now(); NET.recent = data || [];
    await Promise.all(NET.recent.flatMap(g => [g.white, g.black]).filter((v, i, a) => a.indexOf(v) === i && !NET.profiles[v]).map(id => getProfile(id).catch(() => null)));
    if (NET.recent.length && CUR === 'lobby' && NET.tab === 'play') renderLobby();
  } catch (e) { } finally { NET.recentLoading = false; }
}
function playPane() {
  const len = n => n ? n + '-pt' : '1 game';
  const left = t => { const m = Math.max(0, Math.round((new Date(t) - Date.now()) / 60000)); return m < 1 ? '<1m left' : m + 'm left'; };
  const av = (p, on) => `<span class="fav">${avatarSVG(p && p.avatar, 40)}${on !== undefined ? `<i class="dot ${on ? 'on' : ''}"></i>` : ''}</span>`;
  const turnOf = g => { const st = g.state || {}, me = g.white === ME.id ? 0 : 1; return (st.phase === 'offer' ? 1 - st.offerFrom : st.turn) === me; };
  const matchRow = g => {
    const W = NET.profiles[g.white], B = NET.profiles[g.black], st = g.state || {}, me = g.white === ME.id ? 0 : 1, opp = me === 0 ? B : W;
    const sc = st.score ? (me === 0 ? st.score : [st.score[1], st.score[0]]) : [0, 0], cur = ONLINE && ONLINE.game.id === g.id;
    return `<button class="frow" data-game="${g.id}">${av(opp, isOn(opp && opp.id))}<span class="fname"><b>${esc(opp ? opp.display_name : 'Friend')}</b><small>${varTag(g.variant)}${lenTxt(g.match_to)} · you ${sc[0]}–${sc[1]}${cur ? ' · open now' : ''}</small></span><span class="fgo ${turnOf(g) ? '' : 'dim'}">${turnOf(g) ? 'Play' : 'View'}</span></button>`;
  };
  const games = NET.myGames || [], mine = games.filter(turnOf), theirs = games.filter(g => !turnOf(g));
  const inRows = (NET.chIn || []).map(c => { const p = NET.profiles[c.from_user]; return !p ? '' :
    `<div class="frow req">${av(p, isOn(p.id))}<span class="fname" data-player="${p.id}"><b>${esc(p.display_name)}</b><small>Challenges you · ${varTag(c.variant)}${len(c.match_to)}${c.rated ? '' : ' casual'} · ${left(c.expires_at)}</small></span><button class="b small ghost rq" data-chno="${c.id}" aria-label="Decline">✕</button><button class="b small primary rq" data-chyes="${c.id}" aria-label="Accept">✓</button></div>`; }).join('');
  const outRows = (NET.chOut || []).map(c => { const p = NET.profiles[c.to_user]; return !p ? '' :
    `<div class="frow req out">${av(p, isOn(p.id))}<span class="fname" data-player="${p.id}"><b>${esc(p.display_name)}</b><small>You challenged · ${varTag(c.variant)}${len(c.match_to)} · ${left(c.expires_at)}</small></span><button class="b small ghost" data-chcancel="${c.id}">Cancel</button></div>`; }).join('');
  const mySeat = NET.mySeat && !NET.mySeat.quick ? `<div class="frow">${av(PROF)}<span class="fname"><b>Your open game</b><small>${lenTxt(NET.mySeat.len)} · waiting for someone to join</small></span><button class="b small ghost" id="lUnpost">Cancel</button></div>` : '';
  let h = `<div class="pActs"><button class="pAct gold" id="pChal">${icon('swords', 22)}<b>Challenge a friend</b></button><button class="pAct ${NET.qOpen ? 'on' : ''}" id="pQuick">${icon('globe', 22)}<b>Quick match</b></button></div>`;
  if (NET.pickOpen) {
    const fr = NET.friends.slice().sort((a, b) => isOn(b.id) - isOn(a.id) || a.display_name.localeCompare(b.display_name));
    h += `<div class="card flush pDrop">${fr.length ? fr.map(p => `<button class="frow" data-chal="${p.id}">${av(p, isOn(p.id))}<span class="fname"><b>${esc(p.display_name)}</b><small>${isPlaying(p.id) ? 'In a match' : isOn(p.id) ? 'Online' : 'Offline'} · ${Math.round(p.rating)}</small></span><span class="fgo">Challenge</span></button>`).join('') : '<p class="mnote pad">Add friends in the Friends tab first.</p>'}</div>`;
  }
  if (NET.qOpen) h += `<div class="card pDrop"><div class="seg" id="qLen">${LENS.map(([v, l]) => `<button data-v="${v}" class="${v === NET.quickLen ? 'on' : ''}">${l}</button>`).join('')}</div><button class="b primary big" id="qGo">Find a game</button><small class="muted">Paired with someone looking right now, closest rating first.</small></div>`;
  const yours = inRows + mine.map(matchRow).join('');
  h += `<div class="sect"><h3>Your move${mine.length + (NET.chIn || []).length ? ` <i class="cnt">${mine.length + (NET.chIn || []).length}</i>` : ''}</h3>`;
  h += yours ? `<div class="card flush">${yours}</div>` : `<p class="mnote pad">Nothing waiting on you.</p>`;
  h += `</div>`;
  const waiting = theirs.map(matchRow).join('') + outRows + mySeat;
  if (waiting) h += `<div class="sect"><h3>Waiting on them</h3><div class="card flush">${waiting}</div></div>`;
  if (NET.live.length) h += `<div class="sect"><h3>Live now</h3><div class="card flush">${NET.live.map(g => gameRow(g, false)).join('')}</div></div>`;
  const seats = NET.seats.filter(s => isOn(s.user_id) || Date.now() - new Date(s.created_at) < 60000);
  if (seats.length) h += `<div class="sect"><h3>Open games</h3><div class="card flush">${seats.map(s => { const p = NET.profiles[s.user_id]; return `<div class="frow">${av(p, isOn(p.id))}<span class="fname" data-player="${p.id}"><b>${esc(p.display_name)}</b><small>${Math.round(p.rating)} · ${lenTxt(s.match_to)}${s.rated ? '' : ' · casual'}</small></span><button class="b small primary" data-seat="${s.id}">Play</button></div>`; }).join('')}</div></div>`;
  if (NET.recent && NET.recent.length) h += `<div class="sect"><h3>Recent matches</h3><div class="card flush">${NET.recent.map(g => { const W = NET.profiles[g.white], B = NET.profiles[g.black], sc = (g.state && g.state.score) || [0, 0];
    return `<button class="frow" data-replay="${g.id}"><span class="fname"><b>${esc(W ? W.display_name : '?')} vs ${esc(B ? B.display_name : '?')}</b><small>${varTag(g.variant)}${lenTxt(g.match_to)} · ${sc[0]}–${sc[1]} · ${new Date(g.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</small></span><span class="fgo">Replay</span></button>`; }).join('')}</div></div>`;
  else loadRecent();
  if (!mySeat) h += `<button class="rLink pPost" id="lPost">Post an open game anyone can join</button>`;
  return h;
}
// ----- skill score and badges (computed by the server from recent games) -----
NET.cards = NET.cards || {};
let cardsT = null, cardsWant = new Set();
function wantCards(ids) {
  for (const id of ids) if (id && !NET.cards[id]) cardsWant.add(id);
  if (!cardsWant.size) return;
  clearTimeout(cardsT);
  cardsT = setTimeout(async () => {
    const ids2 = [...cardsWant].slice(0, 60); cardsWant = new Set();
    const { data } = await SB.rpc('player_cards', { p_ids: ids2 });
    for (const id of ids2) NET.cards[id] = { skill: null, badges: [] };
    for (const r of data || []) NET.cards[r.user_id] = r;
    if (CUR === 'lobby') renderLobby();
    if (CUR === 'profile') renderProfileScreen();
  }, 150);
}
function badgeIcons(id) { const c = NET.cards[id]; return c && c.badges && c.badges.length ? `<span class="bdg">${c.badges.map(b => `<i title="${esc(b.name)}">${b.icon}</i>`).join('')}</span>` : ''; }
function badgeList(id, who) {
  const c = NET.cards[id]; if (!c) return '';
  const sk = c.skill != null ? `<div class="skillLine">Skill <b>${c.skill}</b> <small>average accuracy over the last ${c.skill_games} reviewed games, luck doesn't count</small></div>` : `<div class="skillLine"><small>Skill score appears after 3 reviewed online games.</small></div>`;
  const bs = c.badges && c.badges.length ? c.badges.map(b => `<div class="bdgRow"><span class="bi">${b.icon}</span><span><b>${esc(b.name)}</b><small>${esc(b.desc.replace(/them/g, who === 'me' ? 'you' : 'them'))}</small></span></div>`).join('') : '<p class="mnote">No badges right now. Badges come from the last 5 games.</p>';
  return sk + `<div class="bdgList">${bs}</div>`;
}
function personRow(p, right, sub) {
  wantCards([p.id]);
  return `<div class="frow" data-player="${p.id}"><span class="fav">${avatarSVG(p.avatar, 40)}<i class="dot ${isOn(p.id) ? 'on' : ''}"></i></span><span class="fname"><b>${esc(p.display_name)}${badgeIcons(p.id)}</b><small>@${esc(p.username)} · ${Math.round(p.rating)} ${sub || statusTxt(p)}</small></span>${right || ''}</div>`;
}
function friendsPane() {
  let h = '';
  const fr = requestsHTML(false);
  if (fr.length) h += `<div class="sect"><h3>Requests</h3><div class="card flush">${fr.join('')}</div></div>`;
  const list = NET.friends.slice().sort((a, b) => (isPlaying(b.id) || isOn(b.id)) - (isPlaying(a.id) || isOn(a.id)) || a.display_name.localeCompare(b.display_name));
  h += `<div class="sect"><h3>Friends${list.length ? ` · ${list.filter(p => isOn(p.id)).length} online` : ''}</h3><div class="card flush">`;
  h += list.length ? list.map(p => personRow(p, vsMe(p.id) ? `<button class="b small primary" data-game="${vsMe(p.id)}">Go to match</button>` : isPlaying(p.id) ? `<button class="b small" data-watchp="${p.id}">Watch</button>` : `<button class="b small primary" data-chal="${p.id}">Challenge</button>`)).join('') : `<p class="mnote pad">No friends yet. Find people in Players, or send your link.</p>`;
  h += `</div></div>`;
  h += `<div class="row3"><button class="b" id="oAdd">Add by username</button><button class="b" id="oLink">Share my link</button><button class="b" id="oRank">Rankings</button></div>`;
  return h;
}
function playersPane() {
  const d = NET.dir;
  let h = `<input id="dirQ" class="tin search" type="search" placeholder="Search name or @username" autocapitalize="off" value="${esc(d.q)}">
    <div class="seg" id="dirScope"><button data-v="all" class="${d.scope === 'all' ? 'on' : ''}">Everyone</button><button data-v="fof" class="${d.scope === 'fof' ? 'on' : ''}">Friends of friends</button></div>
    <div class="card flush">`;
  if (!d.rows) h += `<div class="pwSpin"></div>`;
  else if (!d.rows.length) h += `<p class="mnote pad">${d.scope === 'fof' ? 'No friends of friends yet.' : 'No players found.'}</p>`;
  else for (const p of d.rows) {
    const act = p.rel === 'friend' ? `<span class="fgo dim">Friends</span>` : p.rel === 'sent' ? `<span class="fgo dim">Requested</span>` : p.rel === 'received' ? `<button class="b small primary" data-facc="${p.id}">Accept</button>` : `<button class="b small" data-fadd="${p.id}">Add</button>`;
    h += personRow(p, act, (p.mutual ? `· ${p.mutual} mutual ` : '') + statusTxt(p));
  }
  h += `</div><p class="mnote">Private players don't appear here. Turn it on in your profile if you want to stay hidden.</p>`;
  return h;
}
let dirT = null;
async function loadDir() {
  const d = NET.dir, q = d.q, scope = d.scope;
  const { data, error } = await SB.rpc('player_directory', { p_q: q, p_scope: scope, p_limit: 60 });
  if (q !== NET.dir.q || scope !== NET.dir.scope) return;
  d.rows = error ? [] : (data || []);
  for (const p of d.rows) NET.profiles[p.id] = Object.assign(NET.profiles[p.id] || {}, p);
  if (CUR === 'lobby' && NET.tab === 'players') renderLobby();
}
function bindLobby() {
  const pane = $('lPane'); if (!pane) return;
  const on = (id, f) => { if ($(id)) $(id).onclick = f; };
  on('lResume', () => go('game'));
  const lb = $('lobbyBody'); if (lb && !lb._rp) { lb._rp = 1; lb.addEventListener('click', e => { const r = e.target.closest('[data-replay]'); if (r) openReplay(r.dataset.replay); }); }
  on('pChal', () => { NET.pickOpen = !NET.pickOpen; NET.qOpen = false; renderLobby(); });
  on('pQuick', () => { NET.qOpen = !NET.qOpen; NET.pickOpen = false; renderLobby(); });
  on('qGo', () => postSeat('quick', NET.quickLen, true));
  on('lPost', postSetup);
  on('lUnpost', cancelMySeat);
  on('oAdd', addFriend);
  on('oLink', shareMyLink);
  on('oRank', openRankings);
  if ($('qLen')) $('qLen').onclick = e => { const v = e.target.dataset.v; if (v !== undefined) { NET.quickLen = +v; renderLobby(); } };
  if ($('dirQ')) $('dirQ').oninput = e => { NET.dir.q = e.target.value.trim().replace(/^@/, ''); clearTimeout(dirT); dirT = setTimeout(loadDir, 250); };
  if ($('dirScope')) $('dirScope').onclick = e => { const v = e.target.dataset.v; if (v && v !== NET.dir.scope) { NET.dir.scope = v; NET.dir.rows = null; renderLobby(); loadDir(); } };
  pane.onclick = async e => {
    const t = k => e.target.closest('[data-' + k + ']');
    let el;
    if ((el = t('chyes'))) { el.disabled = true; return acceptChallenge(el.dataset.chyes); }
    if ((el = t('chno'))) { el.disabled = true; return declineChallenge(el.dataset.chno); }
    if ((el = t('chcancel'))) { el.disabled = true; return cancelChallenge(el.dataset.chcancel); }
    if ((el = t('seat'))) return takeSeat(el.dataset.seat);
    if ((el = t('game'))) return openOnlineGame(el.dataset.game);
    if ((el = t('watch'))) return openWatch(el.dataset.watch);
    if ((el = t('watchp'))) return watchPlayer(el.dataset.watchp);
    if ((el = t('chal'))) return challengeSetup(NET.profiles[el.dataset.chal]);
    if ((el = t('facc'))) { el.disabled = true; await SB.rpc('friend_respond', { p_user: el.dataset.facc, p_accept: true }); toast('You\'re friends'); notifyPush('friend', { user_id: el.dataset.facc }); return afterFriendChange(); }
    if ((el = t('fdec'))) { await SB.rpc('friend_respond', { p_user: el.dataset.fdec, p_accept: false }); return afterFriendChange(); }
    if ((el = t('funsend'))) { await SB.rpc('friend_remove', { p_user: el.dataset.funsend }); return afterFriendChange(); }
    if ((el = t('fadd'))) { el.disabled = true; const { data, error } = await SB.rpc('friend_request_id', { p_user: el.dataset.fadd }); toast(error ? errMsg(error) : data === 'accepted' ? 'You\'re friends' : 'Request sent'); if (!error) notifyPush('friend', { user_id: el.dataset.fadd }); return afterFriendChange(); }
    if ((el = t('player'))) return openPlayer(el.dataset.player);
  };
}
async function afterFriendChange() { await loadFriends(); if (NET.tab === 'players') await loadDir(); refreshFriendsUI(); }
async function shareMyLink() {
  const { data: code, error } = await SB.rpc('create_invite');
  if (error) { toast(errMsg(error)); return; }
  const link = `${location.origin}${location.pathname}?invite=${code}&add=${encodeURIComponent(MYPROF.username)}`;
  logEvent('friend_link');
  const v = await modal('Your friend link', `<p>Anyone who opens it can add you. Members get a one-tap friend request to you. New people can join with it and start as your friend. When a link fills up or expires, tapping here gives you a fresh one.</p><div class="linkbox">${esc(link)}</div>`, [{ label: 'Close', v: 0 }, { label: navigator.share ? 'Share' : 'Copy link', v: 1, cls: 'primary' }]);
  if (v === 1) { try { if (navigator.share) await navigator.share({ title: 'Play backgammon with me', text: `Add me on Shesh Besh: @${MYPROF.username}`, url: link }); else { await navigator.clipboard.writeText(link); toast('Link copied'); } } catch (e) { } }
}
async function openRankings() {
  const { data } = await SB.rpc('player_directory', { p_q: '', p_scope: 'all', p_limit: 200 });
  const meRow = { ...MYPROF, id: ME.id };
  // only players with at least one rated match are ranked
  const full = [...(data || []), meRow].filter(p => p.rated_games > 0).sort((a, b) => b.rating - a.rating), all = full.slice(0, 50);
  const pos = full.findIndex(p => p.id === ME.id) + 1;
  const { data: cards } = await SB.rpc('player_cards', { p_ids: all.map(p => p.id) });
  for (const r of cards || []) NET.cards[r.user_id] = r;
  const sk = id => NET.cards[id] && NET.cards[id].skill != null ? NET.cards[id].skill : '–';
  const row = (p, i) => `<div class="rkrow${p.id === ME.id ? ' me' : ''}"><span class="rk">${i + 1}</span>${avatarSVG(p.avatar, 30)}<span class="fname"><b class="rkName">${esc(p.display_name)}</b><small>${badgeIcons(p.id)}${p.rated_games < 10 ? ' provisional' : ''}</small></span><span class="rkn">${p.wins + p.losses}</span><span class="rkn w">${p.wins}</span><span class="rkn l">${p.losses}</span><span class="rkn">${sk(p.id)}</span><b class="rkr">${Math.round(p.rating)}</b></div>`;
  const head = `<div class="rkrow rkhead"><span class="rk">#</span><span class="fname">Player</span><span class="rkn">GP</span><span class="rkn">W</span><span class="rkn">L</span><span class="rkn">Skill</span><span class="rkr">Rating</span></div>`;
  const note = pos ? `You're <b>#${pos}</b> of ${full.length}.` : `You'll be ranked after your first rated match.`;
  await modal('Rankings', `<p class="mnote">${note}</p>${all.length ? head + `<div class="rklist">${all.map(row).join('')}</div>` : '<p class="mnote pad">No one has played a rated match yet.</p>'}
    <p class="mnote">GP = matches played, W = won, L = lost. Skill = average accuracy in recent reviewed games (luck doesn't count). Everyone starts at 1500 and is provisional for their first 10 rated matches. Games against the computer don't count. Longer matches move ratings more.</p>`, [{ label: 'Close', v: 1, cls: 'primary' }]);
}

// ----- player card -----
async function openPlayer(id) {
  if (id === ME.id) { go('profile'); return; }
  delete NET.profiles[id]; // fresh rating and record
  await loadGames().catch(() => { });
  const p = await getProfile(id); if (!p) { toast('Player not found'); return; }
  const mine = vsMe(id);
  if (!NET.cards[id]) { const { data } = await SB.rpc('player_cards', { p_ids: [id] }); NET.cards[id] = (data && data[0]) || { skill: null, badges: [] }; }
  const dirRow = (NET.dir.rows || []).find(r => r.id === id);
  const isFriend = NET.friends.some(f => f.id === id), sent = (NET.sent || []).some(f => f.id === id), recv = NET.pending.some(f => f.id === id);
  const { data: h2h } = await SB.from('games').select('white,winner').eq('status', 'finished').or(`and(white.eq.${ME.id},black.eq.${id}),and(white.eq.${id},black.eq.${ME.id})`);
  let w = 0, l = 0; for (const g of h2h || []) { const meIdx = g.white === ME.id ? 0 : 1; if (g.winner === meIdx) w++; else l++; }
  const live = !mine && isPlaying(id) ? NET.presMeta[id].playing : null;
  const btns = [];
  if (isFriend) btns.push({ label: 'Remove', v: 'remove' }); else if (recv) btns.push({ label: 'Accept request', v: 'accept' }); else if (!sent) btns.push({ label: 'Add friend', v: 'add' });
  if (mine) btns.push({ label: 'Go to match', v: 'go', cls: 'primary' });
  if (live) btns.push({ label: 'Watch', v: 'watch' });
  if (!live && !mine && (isFriend || !p.private)) btns.push({ label: 'Challenge', v: 'ch', cls: 'primary' });
  if (MYPROF && MYPROF.is_admin && id !== ME.id) btns.push({ label: '🎁 Gift', v: 'gift' });
  btns.push({ label: 'Close', v: 0 });
  const v = await modal(p.display_name, `<div class="fhead">${avatarSVG(p.avatar, 72)}<div><b>@${esc(p.username)}</b><small>Rating ${Math.round(p.rating)} · ${p.wins}W ${p.losses}L${p.rated_games < 10 ? ' · provisional' : ''}</small><small>${statusTxt(p)}${dirRow && dirRow.mutual ? ` · ${dirRow.mutual} mutual friend${dirRow.mutual > 1 ? 's' : ''}` : ''}</small></div></div>
    <div class="h2h">${w + l ? `You vs ${esc(p.display_name)}: <b>${w}–${l}</b>` : 'You haven\'t played each other yet'}</div>
    ${badgeList(id, 'them')}
    ${sent ? '<p class="mnote">Friend request sent.</p>' : ''}<button class="rLink" id="pBlock">Block @${esc(p.username)}</button>`, btns);
  if (v === 'ch') challengeSetup(p);
  if (v === 'watch') openWatch(live);
  if (v === 'go') openOnlineGame(mine);
  if (v === 'gift') giftTo(p);
  if (v === 'add') { const { data, error } = await SB.rpc('friend_request_id', { p_user: id }); toast(error ? errMsg(error) : data === 'accepted' ? 'You\'re friends' : 'Request sent'); if (!error) notifyPush('friend', { user_id: id }); afterFriendChange(); }
  if (v === 'accept') { await SB.rpc('friend_respond', { p_user: id, p_accept: true }); toast('You\'re friends'); notifyPush('friend', { user_id: id }); afterFriendChange(); }
  if (v === 'remove' && await modal('Remove friend?', `<p>Remove ${esc(p.display_name)} from your friends?</p>`, [{ label: 'Cancel', v: false }, { label: 'Remove', v: true, cls: 'primary' }])) { await SB.rpc('friend_remove', { p_user: id }); afterFriendChange(); }
}
document.addEventListener('click', async e => {
  if (e.target.id !== 'pBlock') return;
  const name = e.target.textContent.replace(/^Block /, '');
  $('modalWrap').classList.remove('open');
  const p = Object.values(NET.profiles).find(x => '@' + x.username === name); if (!p) return;
  if (await modal('Block?', `<p>${esc(p.display_name)} won't be able to find, add, challenge or watch you.</p>`, [{ label: 'Cancel', v: false }, { label: 'Block', v: true, cls: 'primary' }])) {
    await SB.rpc('friend_block', { p_user: p.id }); toast('Blocked'); afterFriendChange();
  }
});

// ----- watching -----
async function watchPlayer(id) {
  const g = NET.presMeta[id] && NET.presMeta[id].playing;
  if (g) return openWatch(g);
  const { data } = await SB.from('games').select('id').eq('status', 'active').or(`white.eq.${id},black.eq.${id}`).order('updated_at', { ascending: false }).limit(1);
  if (data && data[0]) openWatch(data[0].id); else toast('That match just ended');
}
async function openWatch(gameId) {
  if ((NET.myGames || []).some(g => g.id === gameId)) return openOnlineGame(gameId); // it's your own match
  if (ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active') {
    // your match keeps going on the server; you can come back to it from Your matches or the player's card
    const v = await modal('Watch another match?', `<p>Your match with ${esc(ONLINE.opp.display_name)} stays open. Come back to it any time from Online → Your matches.</p>`, [{ label: 'Stay', v: 0 }, { label: 'Watch', v: 'go', cls: 'primary' }]);
    if (v !== 'go') return;
  }
  logEvent('watch');
  await openOnlineGame(gameId, null, true);
}

// ----- in-game chat -----
const QUICK = ['Good luck!', 'Nice roll', 'Unlucky', 'Well played', 'Wow', 'gg'];
function chatInit() {
  ONLINE.chat = []; ONLINE.unread = 0;
  $('chatBtn').hidden = false; chatBadge();
  SB.from('game_messages').select('*').eq('game_id', ONLINE.game.id).order('id', { ascending: false }).limit(50).then(({ data }) => {
    if (!ONLINE) return; ONLINE.chat = (data || []).reverse(); renderChat();
  });
}
function chatIncoming(m) {
  if (!ONLINE || m.game_id !== ONLINE.game.id || ONLINE.chat.some(x => x.id === m.id)) return;
  ONLINE.chat.push(m); renderChat();
  if (m.user_id !== ME.id && !$('chatWrap').classList.contains('open')) {
    ONLINE.unread++; chatBadge();
    const show = p => { bubble(`${p ? p.display_name : 'Someone'}${watcherTag(m.user_id)}: ${m.body}`); renderChat(); };
    const p = NET.profiles[m.user_id];
    if (p) show(p); else getProfile(m.user_id).then(show, () => show(null));
    buzz(20);
  }
}
function watcherTag(uid) { return ONLINE && uid !== ONLINE.game.white && uid !== ONLINE.game.black ? ' (watching)' : ''; }
function chatBadge() { const b = $('chatBadge'); if (!b) return; b.textContent = ONLINE && ONLINE.unread ? ONLINE.unread : ''; b.hidden = !(ONLINE && ONLINE.unread); }
function bubble(t) { const b = $('chatBubble'); b.textContent = t; b.classList.add('show'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('show'), 4000); }
function renderChat() {
  const L = $('chatList'); if (!L || !ONLINE) return;
  L.innerHTML = ONLINE.chat.length ? ONLINE.chat.map(m => { const mine = m.user_id === ME.id, p = NET.profiles[m.user_id]; return `<div class="msg${mine ? ' me' : ''}">${mine ? '' : `<small>${esc((p ? p.display_name : '') + watcherTag(m.user_id))}</small>`}${esc(m.body)}</div>`; }).join('') : '<p class="mnote center">Say hi.</p>';
  L.scrollTop = L.scrollHeight;
}
function openChat() {
  if (!ONLINE) return;
  const spec = ONLINE.spectator, quick = spec ? ['Nice roll', 'Wow', 'Good game', '🔥', '😂'] : QUICK;
  $('chatQuick').innerHTML = quick.map(q => `<button class="b small" data-q="${esc(q)}">${esc(q)}</button>`).join('');
  $('chatIn').hidden = false; $('chatNote').hidden = !spec;
  $('chatNote').textContent = 'Watching: both players and other watchers see what you write.';
  ONLINE.unread = 0; chatBadge(); renderChat();
  $('chatWrap').classList.add('open');
}
async function sendChat(text) {
  text = (text || '').trim().slice(0, 200);
  if (!text || !ONLINE) return;
  const { data, error } = await SB.from('game_messages').insert({ game_id: ONLINE.game.id, user_id: ME.id, body: text }).select().single();
  if (error) { toast(errMsg(error, 'Message not sent')); return; }
  logEvent(ONLINE.spectator ? 'chat_watch' : 'chat_sent');
  if (!ONLINE.spectator) notifyPush('chat', { message_id: data.id }, ONLINE.game.white === ME.id ? ONLINE.game.black : ONLINE.game.white);
  chatIncoming(data);
}
function bindChat() {
  $('chatBtn').onclick = openChat;
  $('chatQuick').onclick = e => { const q = e.target.dataset.q; if (q) sendChat(q); };
  $('chatSend').onclick = () => { sendChat($('chatInput').value); $('chatInput').value = ''; };
  $('chatInput').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('chatSend').click(); } };
}

// ----- who is watching this match -----
function watchersOf(gameId) { return Object.keys(NET.presMeta || {}).filter(id => NET.presMeta[id].watching === gameId && id !== (ME && ME.id)); }
function renderWatchers() {
  const el = $('watchChip'); if (!el) return;
  const ids = ONLINE ? watchersOf(ONLINE.game.id) : [], meToo = !!(ONLINE && ONLINE.spectator);
  const n = ids.length + (meToo ? 1 : 0);
  el.hidden = !n;
  if (!n) return;
  el.innerHTML = `${icon('eye', 14)}<span>${meToo ? (ids.length ? `You + ${ids.length} watching` : 'Only you watching') : `${n} watching`}</span>`;
  el.onclick = async () => {
    const ps = [...(meToo ? [MYPROF] : []), ...await Promise.all(ids.map(id => getProfile(id)))];
    modal('Watching this match', `<div class="card flush">${ps.filter(Boolean).map(p => `<div class="frow"><span class="fav">${avatarSVG(p.avatar, 36)}</span><span class="fname"><b>${esc(p.display_name)}</b><small>@${esc(p.username)}</small></span></div>`).join('')}</div>`, [{ label: 'Close', v: 0 }]);
  };
}

// ----- owner: gift any board, checkers, dice or cube -----
async function giftTo(p) {
  const { data: has } = await SB.from('item_grants').select('item').eq('user_id', p.id);
  const owned = new Set((has || []).map(x => x.item));
  const cats = [['board', 'Boards'], ['checkers', 'Checkers'], ['dice', 'Dice'], ['cube', 'Cube']];
  const list = cats.map(([cat, lab]) => `<h3 class="gH">${lab}</h3>` + Object.entries(SHOP[cat]).filter(([, it]) => !it.free).map(([id, it]) => {
    const k = cat + ':' + id, got = owned.has(k);
    return `<label class="gRow${got ? ' got' : ''}"><input type="radio" name="gift" value="${k}" ${got ? 'disabled' : ''}><span>${esc(it.name)}</span><small>${got ? 'already gifted' : ''}</small></label>`;
  }).join('')).join('');
  const v = await modal(`Gift to ${p.display_name}`, `<div class="gList">${list}</div><input id="giftNote" class="tin" maxlength="80" placeholder="Note (optional), e.g. Happy Hanukkah">`,
    [{ label: 'Cancel', v: 0 }, { label: 'Send gift', v: 'send', cls: 'primary' }], () => {
      const r = document.querySelector('input[name=gift]:checked');
      return r ? { item: r.value, note: $('giftNote').value } : null;
    });
  if (v !== 'send') return;
  const pick = modal.lastValue;
  if (!pick) { toast('Pick something to gift'); return giftTo(p); }
  const { data, error } = await SB.rpc('owner_gift', { p_to: p.id, p_item: pick.item, p_note: pick.note || null });
  if (error) { toast(errMsg(error, 'Couldn\'t send the gift')); return; }
  toast(data ? `Gift sent to ${p.display_name}` : `${p.display_name} already has that`);
}
