// ---------- online play (Supabase) ----------
const SB_URL = 'https://iymyzeraacigjbespeqb.supabase.co';
const SB_KEY = 'sb_publishable_zeb5MM7ckQ3VkCbaZcVD1Q_meM4hskz'; // public key: safe in the app
let SB = null, ME = null, MYPROF = null, ONLINE = null;
const NET = { friends: [], pending: [], profiles: {}, online: new Set(), presence: null, chSub: null, frSub: null, gameSub: null, outgoing: null, incoming: null, seenIncoming: new Set(), chIn: [], chOut: [] };

function sbReady() { return !!(window.supabase && window.supabase.createClient); }
function onlineAvailable() { return sbReady() && location.protocol === 'https:' && !/claude|localhost/.test(location.hostname) || (sbReady() && /[?&]online=1/.test(location.search)); }
const randSeed = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

// ----- ban lock: a full screen with no way past it until the owner lifts the ban -----
function banLock(why) {
  try { localStorage.setItem('bg-ban', why); } catch (e) { }
  let el = document.getElementById('banLock');
  if (!el) { el = document.createElement('div'); el.id = 'banLock'; document.body.appendChild(el); }
  el.innerHTML = `<div class="banBox"><div class="banIcon">🔒</div><h2>Temporarily banned</h2><p>${esc(why)}</p><button class="b" id="banCheck">Check again</button><small id="banNote"></small></div>`;
  document.getElementById('banCheck').onclick = async () => {
    const note = document.getElementById('banNote'); note.textContent = 'Checking…';
    try {
      const { data: s } = SB ? await SB.auth.getSession() : { data: {} };
      if (!s || !s.session) { note.textContent = 'Still banned.'; return; }
      const { data } = await SB.rpc('my_ban_reason');
      if (data) { note.textContent = 'Still banned.'; return; }
      banLift();
    } catch (e) { note.textContent = 'No connection. Try again.'; }
  };
}
function banLift() { try { localStorage.removeItem('bg-ban'); } catch (e) { } location.reload(); }

async function initOnline() {
  try { const why = localStorage.getItem('bg-ban'); if (why) banLock(why); } catch (e) { }
  if (!onlineAvailable()) return;
  setInterval(async () => { try {
    const locked = !!document.getElementById('banLock');
    if (locked) { const { data: s } = await SB.auth.getSession(); if (s && s.session) { const { data, error } = await SB.rpc('my_ban_reason'); if (!error && !data) banLift(); } }
    else if (ME) { const { data } = await SB.rpc('my_ban_reason'); if (data) banLock(data); }
  } catch (e) { } }, 60000);
  SB = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const qs = new URLSearchParams(location.search), inv = qs.get('invite'), add = qs.get('add'), gameParam = qs.get('game');
  try { if (inv) localStorage.setItem('bg-invite', inv); if (add) localStorage.setItem('bg-add', add.toLowerCase()); } catch (e) { }
  if (inv || add || gameParam) history.replaceState(null, '', location.pathname + location.hash);
  NET.openGame = gameParam;
  if (gameParam) try { sessionStorage.setItem('bg-open-game', gameParam); } catch (e) { }
  const { data } = await SB.auth.getSession();
  SB.auth.onAuthStateChange((ev, session) => { if (ev === 'PASSWORD_RECOVERY') { setTimeout(openNewPassword, 0); return; } if (ev === 'SIGNED_OUT') { ME = null; MYPROF = null; teardownNet(); showScreen(CUR); } });
  let offline = false; try { offline = !!localStorage.getItem('bg-offline'); } catch (e) { }
  if (data.session) await afterSignIn(data.session.user);
  else if (inv || !offline) openSignIn();
  showScreen(CUR);
}

// ----- sign in with a 6-digit email code -----
function authChrome() {
  $('authLogo').innerHTML = `<img src="icons/icon-192.png" width="96" height="96" alt="" onerror="this.remove()">`;
  $('authOffline').onclick = () => { try { localStorage.setItem('bg-offline', '1'); } catch (e) { } overlayOpen('authWrap', false); showScreen(CUR); };
}
function openSignIn(startMode) {
  authChrome();
  let email = '', hasInvite = false;
  try { hasInvite = !!localStorage.getItem('bg-invite'); } catch (e) { }
  let mode = (typeof startMode === 'string' && startMode) || (hasInvite ? 'up' : 'in');
  const done = async user => {
    overlayOpen('authWrap', false);
    try { localStorage.removeItem('bg-offline'); } catch (e) { }
    await afterSignIn(user);
  };
  const draw = () => {
    const up = mode === 'up';
    $('authBody').innerHTML = `
      <div class="seg" id="aMode"><button data-v="in" class="${up ? '' : 'on'}">Sign in</button><button data-v="up" class="${up ? 'on' : ''}">Create account</button></div>
      ${up ? `<p class="mnote">${hasInvite ? 'Your invite is saved. Make an account to join.' : 'You\'ll need an invite code from a friend after this.'}</p>` : ''}
      <label class="t" for="aEmail">Email</label>
      <input id="aEmail" class="tin" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="you@example.com" value="${esc(email)}">
      <label class="t" for="aPass">Password${up ? ' (8+ characters)' : ''}</label>
      <input id="aPass" class="tin" type="password" autocomplete="${up ? 'new-password' : 'current-password'}">
      <button class="b primary big" id="aGo">${up ? 'Create account' : 'Sign in'}</button>
      ${up ? '' : '<button class="rLink" id="aForgot">Forgot password?</button>'}
      <p class="mnote" id="aErr"></p>`;
    $('aMode').onclick = e => { const v = e.target.dataset.v; if (v && v !== mode) { email = $('aEmail').value.trim(); mode = v; draw(); } };
    const err = t => { $('aErr').textContent = t; $('aGo').disabled = false; };
    $('aPass').onkeydown = e => { if (e.key === 'Enter') $('aGo').click(); };
    $('aGo').onclick = async () => {
      email = $('aEmail').value.trim();
      const password = $('aPass').value;
      if (!/^\S+@\S+\.\S+$/.test(email)) return err('Enter a valid email.');
      if (up && password.length < 8) return err('Use at least 8 characters.');
      if (!password) return err('Enter your password.');
      $('aGo').disabled = true;
      if (up) {
        const { data, error } = await SB.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) return err(/registered|exists/i.test(error.message) ? 'That email already has an account. Sign in instead.' : error.message);
        if (!data.session) { $('authBody').innerHTML = `<p>Check <b>${esc(email)}</b> for a confirmation email, tap the link, then come back and sign in.</p><button class="b primary big" id="aOk">Sign in</button>`; $('aOk').onclick = () => { mode = 'in'; draw(); }; return; }
        await done(data.user);
      } else {
        const { data, error } = await SB.auth.signInWithPassword({ email, password });
        if (error) return err(/confirm/i.test(error.message) ? 'Confirm your email first (check your inbox).' : 'Wrong email or password.');
        await done(data.user);
      }
    };
    if ($('aForgot')) $('aForgot').onclick = async () => {
      email = $('aEmail').value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return err('Enter your email above first.');
      const { error } = await SB.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      $('aErr').textContent = error ? error.message : 'If that email has an account, a reset link is on its way.';
    };
  };
  draw();
  overlayOpen('authWrap', true);
}
function openNewPassword() {
  authChrome();
  $('authBody').innerHTML = `<p>Choose a new password.</p>
    <input id="nPass" class="tin" type="password" autocomplete="new-password" placeholder="8+ characters">
    <button class="b primary big" id="nGo">Save password</button><p class="mnote" id="nErr"></p>`;
  overlayOpen('authWrap', true);
  $('nGo').onclick = async () => {
    const p = $('nPass').value;
    if (p.length < 8) { $('nErr').textContent = 'Use at least 8 characters.'; return; }
    const { data, error } = await SB.auth.updateUser({ password: p });
    if (error) { $('nErr').textContent = error.message; return; }
    overlayOpen('authWrap', false); toast('Password updated');
    await afterSignIn(data.user);
  };
}

async function afterSignIn(user) {
  ME = user;
  const { data: prof } = await SB.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (!prof) {
    const { data: st } = await SB.rpc('my_status');
    if (st === 'removed') {
      const { data: why } = await SB.rpc('my_ban_reason');
      if (why) { banLock(why); return; }
      modal('Access removed', '<p>Your access to online play was removed by the owner. You can still play the computer and pass & play.</p>', [{ label: 'OK', v: 1, cls: 'primary' }]);
      await SB.auth.signOut(); ME = null; showScreen('home'); return;
    }
    openJoin(); return;
  }
  MYPROF = prof;
  try { if (localStorage.getItem('bg-ban')) { banLift(); return; } } catch (e) { }
  PROF.name = prof.display_name; PROF.avatar = prof.avatar || PROF.avatar; saveProfile();
  await startNet();
  render();
  showScreen(CUR);
  NET.openGame = null;
  if (typeof checkTapped === 'function') checkTapped();
  if (typeof openPendingGame === 'function') openPendingGame();
  else maybeShowGuide();
}

// first-time setup: invite code + username
function openJoin() {
  authChrome();
  let code = ''; try { code = localStorage.getItem('bg-invite') || ''; } catch (e) { }
  const suggested = (PROF.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
  $('authBody').innerHTML = `<p>Welcome! This app is invite-only. Enter the invite code a friend sent you, then pick a username.</p>
    <label class="t">Invite code</label><input id="jCode" class="tin" autocapitalize="off" value="${esc(code)}" placeholder="from your friend's link">
    <label class="t">Username (friends find you by this)</label><input id="jUser" class="tin" autocapitalize="off" maxlength="20" value="${esc(suggested.length >= 3 ? suggested : '')}" placeholder="e.g. joe_g">
    <label class="t">Display name</label><input id="jName" class="tin" maxlength="24" value="${esc(PROF.name === 'Player' ? '' : PROF.name)}" placeholder="Joe">
    <button class="b primary big" id="jGo">Join</button><button class="rLink" id="jOut">Sign out</button><p class="mnote" id="jErr"></p>`;
  overlayOpen('authWrap', true);
  $('jOut').onclick = async () => { await SB.auth.signOut(); overlayOpen('authWrap', false); };
  $('jGo').onclick = async () => {
    $('jGo').disabled = true;
    const { data, error } = await SB.rpc('redeem_invite', { p_code: $('jCode').value, p_username: $('jUser').value, p_display: plain($('jName').value), p_avatar: PROF.avatar });
    if (error) { $('jErr').textContent = error.message.replace(/^.*?:\s/, ''); $('jGo').disabled = false; return; }
    try { localStorage.removeItem('bg-invite'); } catch (e) { }
    overlayOpen('authWrap', false);
    toast(`Welcome, ${data.display_name}!`);
    await afterSignIn(ME);
  };
}

// ----- realtime: friends, presence, challenges -----
async function startNet() {
  teardownNet();
  await loadFriends();
  NET.presence = SB.channel('online', { config: { presence: { key: ME.id } } });
  NET.presence.on('presence', { event: 'sync' }, () => {
    const st = NET.presence.presenceState();
    NET.online = new Set(Object.keys(st)); NET.presMeta = {};
    for (const k in st) NET.presMeta[k] = st[k][st[k].length - 1] || {};
    refreshFriendsUI(); renderWatchers();
  }).subscribe(s => { if (s === 'SUBSCRIBED') trackPresence(); });
  NET.frSub = SB.channel('fr-' + ME.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => loadFriends().then(refreshFriendsUI))
    .subscribe();
  NET.chSub = SB.channel('ch-' + ME.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'challenges', filter: `to_user=eq.${ME.id}` }, e => { loadRequests(); onChallenge(e.new, 'in'); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'challenges', filter: `from_user=eq.${ME.id}` }, e => { loadRequests(); onChallenge(e.new, 'out'); })
    .subscribe();
  await loadRequests();
  // live updates can drop while the phone sleeps: refresh requests when the app comes back and every 30 seconds
  if (!NET.reqPoll) {
    NET.reqPoll = setInterval(() => { if (!document.hidden) { loadRequests(); if (++NET.reqTick % 2 === 0) loadFriends().then(() => refreshFriendsUI()).catch(() => { }); } }, 30000); NET.reqTick = 0;
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadRequests(); if (typeof loadGames === 'function') loadGames().catch(() => { }); } });
  }
  startCommunity(); loadGames(); repairOnlineHistory().catch(() => { }); loadMyUnlocks().catch(() => { }); startInbox().catch(() => { }); setTimeout(() => { if (typeof fairIntro === "function") fairIntro(); }, 2500);
}
function teardownNet() {
  stopCommunity();
  for (const k of ['presence', 'frSub', 'chSub', 'gameSub']) if (NET[k] && SB) { SB.removeChannel(NET[k]); NET[k] = null; }
}
async function loadFriends() {
  const { data: fr } = await SB.from('friendships').select('*');
  const ids = (fr || []).map(f => f.a === ME.id ? f.b : f.a);
  const { data: ps } = ids.length ? await SB.from('profiles').select('id,username,display_name,avatar,rating,rated_games,wins,losses,last_seen,private,equip').in('id', ids) : { data: [] };
  for (const p of ps || []) NET.profiles[p.id] = p;
  NET.friends = (fr || []).filter(f => f.status === 'accepted').map(f => NET.profiles[f.a === ME.id ? f.b : f.a]).filter(Boolean);
  NET.pending = (fr || []).filter(f => f.status === 'pending' && f.requested_by !== ME.id).map(f => NET.profiles[f.requested_by]).filter(Boolean);
  NET.sent = (fr || []).filter(f => f.status === 'pending' && f.requested_by === ME.id).map(f => NET.profiles[f.a === ME.id ? f.b : f.a]).filter(Boolean);
}
async function getProfile(id) {
  if (NET.profiles[id]) return NET.profiles[id];
  const { data } = await SB.from('profiles').select('id,username,display_name,avatar,rating,rated_games,wins,losses,last_seen,private,equip').eq('id', id).maybeSingle();
  if (data) NET.profiles[id] = data;
  return data;
}
function refreshFriendsUI() { renderTabbar(CUR); if (CUR === 'home') renderHome(); if (CUR === 'lobby' && !(NET.tab === 'players' && document.activeElement === $('dirQ'))) renderLobby(); }

async function addFriend() {
  $('pTitle').textContent = 'Add a friend';
  $('pBody').innerHTML = `<p class="mnote">Enter their username. They'll get a friend request.</p><input id="fUser" class="tin" autocapitalize="off" placeholder="username"><p class="mnote" id="fErr"></p>`;
  $('pBtns').innerHTML = `<button class="b" id="fCancel">Cancel</button><button class="b primary" id="fSend">Send request</button>`;
  overlayOpen('profileWrap', true);
  $('fCancel').onclick = () => overlayOpen('profileWrap', false);
  $('fSend').onclick = async () => {
    const { data, error } = await SB.rpc('friend_request', { p_username: $('fUser').value.replace(/^@/, '') });
    if (error) { $('fErr').textContent = error.message.replace(/^.*?:\s/, ''); return; }
    overlayOpen('profileWrap', false);
    toast(data === 'accepted' ? 'You\'re now friends' : data === 'already friends' ? 'Already friends' : 'Request sent');
    if (data === 'sent' || data === 'accepted') { const { data: pr } = await SB.from('profiles').select('id').eq('username', $('fUser').value.replace(/^@/, '').trim().toLowerCase()).maybeSingle(); if (pr) notifyPush('friend', { user_id: pr.id }); }
    await loadFriends(); refreshFriendsUI();
  };
}
// ----- challenges -----
let lastChallenge = null;
function challengeSetup(p) {
  const lens = [[0, '1 game'], [3, '3 pts'], [5, '5 pts'], [7, '7 pts'], [11, '11 pts']];
  let len = lastChallenge ? lastChallenge.len : 0, rated = lastChallenge ? lastChallenge.rated : true, variant = (lastChallenge && lastChallenge.variant) || 'standard';
  const draw = () => {
    $('pTitle').textContent = `Challenge ${p.display_name}`;
    $('pBody').innerHTML = `<label class="t">Game</label><div class="seg" id="cVar">${['standard', 'nack', 'hyper'].map(v => `<button data-v="${v}" class="${v === variant ? 'on' : ''}">${v === 'standard' ? 'Backgammon' : VARIANTS[v].name}</button>`).join('')}</div>
      <label class="t">Length</label><div class="seg" id="cLen">${lens.map(([v, l]) => `<button data-v="${v}" class="${v === len ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="mnote">${len === 0 ? 'One game, points count with the cube (gammons double).' : `First to ${len} points wins. Crawford rule applies.`}</p>
      <label class="toggle"><input type="checkbox" id="cRated" ${rated ? 'checked' : ''}><span></span>Rated (counts toward rankings)</label>`;
    $('cLen').onclick = e => { const v = e.target.dataset.v; if (v !== undefined) { len = +v; draw(); } };
    $('cRated').onchange = e => { rated = e.target.checked; };
    $('cVar').onclick = e => { const v = e.target.dataset.v; if (v) { variant = v; draw(); } };
  };
  draw();
  $('pBtns').innerHTML = `<button class="b" id="cCancel">Cancel</button><button class="b primary" id="cSend">Send challenge</button>`;
  overlayOpen('profileWrap', true);
  $('cCancel').onclick = () => overlayOpen('profileWrap', false);
  $('cSend').onclick = () => { overlayOpen('profileWrap', false); sendChallenge(p, len, rated, variant); };
}
async function sendChallenge(p, len, rated, variant) {
  variant = variant || 'standard';
  // they already challenged you: accept theirs instead of crossing challenges
  const { data: theirs } = await SB.from('challenges').select('id').eq('from_user', p.id).eq('to_user', ME.id).eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1);
  if (theirs && theirs[0]) { toast(`${p.display_name} already challenged you. Starting it.`); return acceptChallenge(theirs[0].id); }
  await loadGames(); if (!await liveMatchGuard()) return;
  lastChallenge = { opp: p.id, len, rated, variant };
  const { data: id, error } = await SB.rpc('send_challenge', { p_to: p.id, p_match_to: len, p_rated: rated, p_seed: randSeed(), p_variant: variant });
  if (error) { modal('Can\'t challenge', `<p>${esc(errMsg(error))}</p>`, [{ label: 'OK', v: 1, cls: 'primary' }]); return; }
  NET.outgoing = id; NET.outgoingTo = p; logEvent('challenge_sent', { len }); notifyPush('challenge', { challenge_id: id }, p.id);
  clearInterval(NET.chPoll);
  NET.chPoll = setInterval(async () => {
    if (NET.outgoing !== id) { clearInterval(NET.chPoll); return; }
    const { data } = await SB.from('challenges').select('*').eq('id', id).maybeSingle();
    if (data) onChallenge(data, 'out');
    if (data && data.status === 'pending' && new Date(data.expires_at) < new Date()) onChallenge({ ...data, status: 'expired' }, 'out');
  }, 3000);
  loadRequests();
  const v = await modal('Challenge sent', `<div class="fhead">${avatarSVG(p.avatar, 56)}<div><b>Waiting for ${esc(p.display_name)}…</b><small>${lenTxt(len)}${rated ? ' · rated' : ''}. Open for 15 minutes. If you leave this screen it stays in your Requests, and the match opens when they accept.</small></div></div><div class="pwSpin"></div>`, [{ label: 'Cancel challenge', v: 'cancel' }, { label: 'Wait in background', v: 'bg', cls: 'primary' }]);
  if (v === 'cancel' && NET.outgoing === id) { NET.outgoing = null; clearInterval(NET.chPoll); await SB.rpc('respond_challenge', { p_id: id, p_action: 'cancel' }); loadRequests(); }
}
async function onChallenge(c, dir) {
  if (!c) return;
  if (dir === 'out') {
    if (c.id !== NET.outgoing) return;
    const p = NET.outgoingTo, nm = esc(p ? p.display_name : 'Your opponent');
    if (c.status === 'accepted' && c.game_id) { NET.outgoing = null; clearInterval(NET.chPoll); $('modalWrap').classList.remove('open'); await openOnlineGame(c.game_id); }
    else if (c.status === 'declined' || c.status === 'expired' || c.status === 'cancelled') {
      NET.outgoing = null; clearInterval(NET.chPoll); $('modalWrap').classList.remove('open'); buzz(30);
      const msg = c.status === 'declined' ? `${nm} declined your challenge.` : c.status === 'expired' ? `${nm} didn't answer in time.` : `${nm} can't play right now.`;
      modal(c.status === 'declined' ? 'Challenge declined' : 'No answer', `<div class="fhead">${avatarSVG(p && p.avatar, 56)}<div><b>${msg}</b></div></div>`, [{ label: 'OK', v: 1, cls: 'primary' }]);
    }
    return;
  }
  if (c.status !== 'pending' || new Date(c.expires_at) < new Date()) { if (NET.incoming === c.id) { NET.incoming = null; $('modalWrap').classList.remove('open'); } return; }
  if (NET.incoming === c.id || NET.seenIncoming.has(c.id)) return;
  if (ONLINE && !ONLINE.spectator && ONLINE.game.status === 'active') { loadRequests(); return; } // mid-match: it waits in Requests
  if (ONLINE && ONLINE.game.status !== 'active' && ONLINE.opp && c.from_user === ONLINE.opp.id) { NET.seenIncoming.add(c.id); loadRequests(); SFX.cube(); buzz(60); return; } // shown on the result card
  NET.incoming = c.id; NET.seenIncoming.add(c.id);
  { const { data: fresh } = await SB.from('challenges').select('variant').eq('id', c.id).maybeSingle(); if (fresh) c.variant = fresh.variant; }
  const p = await getProfile(c.from_user);
  SFX.cube(); buzz(60);
  const v = await modal('Challenge!', `<div class="fhead">${avatarSVG(p && p.avatar, 64)}<div><b>${esc(p ? p.display_name : 'A friend')} challenges you</b><small>${varTag(c.variant)}${lenTxt(c.match_to)}${c.rated ? ' · rated' : ' · casual'}</small></div></div>`,
    [{ label: 'Later', v: 'later' }, { label: '✕ Decline', v: 'no' }, { label: '✓ Accept', v: 'yes', cls: 'primary' }]);
  if (NET.incoming !== c.id) return;
  NET.incoming = null;
  if (v === 'no') return declineChallenge(c.id);
  if (v === 'yes') return acceptChallenge(c.id);
}
async function declineChallenge(id) {
  await SB.rpc('respond_challenge', { p_id: id, p_action: 'decline' });
  notifyPush('declined', { challenge_id: id });
  loadRequests();
}
// one live match at a time: if you're in one, offer to go back to it instead
async function liveMatchGuard() {
  const now = Date.now();
  const live = (NET.myGames || []).find(g => now - new Date(g.updated_at) < 15 * 60000 && !(ONLINE && ONLINE.game.id === g.id && ONLINE.game.status !== 'active'));
  if (!live) return true;
  const opp = NET.profiles[live.white === ME.id ? live.black : live.white], st = live.state || {};
  const mine = st.turn === (live.white === ME.id ? 0 : 1) && st.phase !== 'offer';
  const v = await modal('You have a match going', `<p>Your match with ${esc(opp ? opp.display_name : 'someone')} is still open${mine ? ' and it\'s your turn' : `, waiting on ${esc(opp ? opp.display_name : 'them')}`}. You can start another one too; both stay open.</p>`,
    [{ label: 'Go to match', v: 'go' }, { label: 'Start another', v: 'new', cls: 'primary' }]);
  if (v === 'go') { openOnlineGame(live.id); return false; }
  return v === 'new';
}
async function acceptChallenge(id) {
  await loadGames();
  if (!await liveMatchGuard()) return;
  const { data, error } = await SB.functions.invoke('game', { body: { action: 'accept', challenge_id: id, seed: randSeed() } });
  loadRequests();
  if (error || !data || !data.game) { toast((data && data.error) || 'That challenge expired'); return; }
  notifyPush('accepted', { challenge_id: id });
  await openOnlineGame(data.game.id, data.game);
}
async function cancelChallenge(id) {
  if (NET.outgoing === id) { NET.outgoing = null; clearInterval(NET.chPoll); }
  await SB.rpc('respond_challenge', { p_id: id, p_action: 'cancel' });
  loadRequests();
}
// ----- requests: incoming and outgoing challenges (friend requests come from loadFriends) -----
async function loadRequests() {
  if (!SB || !ME || !MYPROF) return;
  const { data } = await SB.from('challenges').select('*').eq('status', 'pending').gt('expires_at', new Date().toISOString()).or(`to_user.eq.${ME.id},from_user.eq.${ME.id}`).order('created_at', { ascending: false }).limit(20);
  const rows = data || [];
  for (const c of rows) await getProfile(c.to_user === ME.id ? c.from_user : c.to_user);
  NET.chIn = rows.filter(c => c.to_user === ME.id);
  NET.chOut = rows.filter(c => c.from_user === ME.id);
  NET.incomingCount = NET.chIn.length;
  renderTabbar(CUR);
  if (CUR === 'lobby' && NET.tab === 'play') renderLobby();
  if (CUR === 'home') renderHome();
  if (ONLINE && G && G.phase === 'over' && !G.resultHidden) renderResult();
}

// ----- online game: the local board always shows you as White at the bottom -----
const mirS = s => ({ pts: s.pts.map((_, k) => -s.pts[23 - k]), bar: [s.bar[1], s.bar[0]], off: [s.off[1], s.off[0]] });
const mirM = m => ({ from: m.from === BAR ? BAR : 23 - m.from, to: m.to === OFF ? OFF : 23 - m.to, die: m.die, hit: m.hit });
const mirP = p => (p === -1 || p === null || p === undefined) ? p : 1 - p;
function localView(game, me) {
  const st = game.state, M = me === 1;
  const b = M ? mirS(st) : { pts: st.pts.slice(), bar: st.bar.slice(), off: st.off.slice() };
  const L = { ...st, ...b };
  if (M) {
    L.turn = mirP(st.turn); L.offerFrom = mirP(st.offerFrom); L.matchWinner = mirP(st.matchWinner);
    L.cube = { v: st.cube.v, o: mirP(st.cube.o) }; L.score = [st.score[1], st.score[0]];
    L.turnStart = st.turnStart && mirS(st.turnStart);
    if (st.last) L.last = { ...st.last, p: mirP(st.last.p), moves: st.last.moves && st.last.moves.map(mirM), from: st.last.from && mirS(st.last.from), skipped: mirP(st.last.skipped) };
    if (st.lastGame) L.lastGame = { ...st.lastGame, winner: mirP(st.lastGame.winner) };
  }
  return L;
}
const varTag = v => v && v !== 'standard' && typeof VARIANTS !== 'undefined' && VARIANTS[v] ? VARIANTS[v].name + ' · ' : '';
async function openOnlineGame(gameId, game, spectator) {
  if (!game) { const r = await SB.from('games').select('*').eq('id', gameId).single(); game = r.data; }
  if (!game) { toast('Couldn\'t load the game'); return; }
  const isPlayer = game.white === ME.id || game.black === ME.id;
  spectator = !isPlayer; // your own match always opens as a player, whichever button led here
  const me = spectator ? 0 : game.white === ME.id ? 0 : 1;
  const W = await getProfile(game.white), B = await getProfile(game.black);
  const opp = spectator ? B : me === 0 ? B : W;
  if (!opp || (spectator && !W)) { toast('Couldn\'t load the players'); return; }
  token++;
  settings.mode = 'online';
  if (NET.gameSub) SB.removeChannel(NET.gameSub);
  ONLINE = { game, me, opp, white: W, spectator, variant: game.variant || 'standard', version: game.version, busy: false, seenGameNo: 0, evSeq: 0, histDone: {} };
  G = { s: newState(), variant: game.variant || 'standard', N: (VARIANTS[game.variant || 'standard'] || VARIANTS.standard).n, phase: 'preroll', turn: 0, dice: null, diceCols: null, turnStart: null, remaining: [], required: 0, played: [], undo: [], cube: 1, cubeOwner: -1, offerFrom: null, result: null, sel: null, dests: null, msg: '', rec: [], gid: 'o-' + game.id, opening: false, couldDouble: false };
  G.resultHidden = false; $('result').classList.remove('open');
  const look = pickLook(W, B); LOOK = look.look; applyTheme();
  applyServer(game, false);
  overlayOpen('review', false); go('game');
  NET.gameSub = SB.channel('g-' + game.id)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${game.id}` }, e => { if (ONLINE && e.new.id === ONLINE.game.id && e.new.version > ONLINE.version) applyServer(e.new, true); })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_messages', filter: `game_id=eq.${game.id}` }, e => chatIncoming(e.new))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cancel_requests', filter: `game_id=eq.${game.id}` }, e => onCancelRequest(e.new))
    .subscribe(st => { if (ONLINE) ONLINE.live = st === 'SUBSCRIBED'; });
  // safety net: if live updates drop, check the server every few seconds (fast when live is down)
  clearInterval(NET.gamePoll);
  NET.gamePoll = setInterval(() => pollGame(), 2500);
  chatInit(); trackPresence();
  if (!spectator && game.status === 'active') SB.from('cancel_requests').select('*').eq('game_id', game.id).maybeSingle().then(({ data }) => { if (data) onCancelRequest(data); });
  if (spectator) toast(`Watching ${W.display_name} vs ${B.display_name}`);
  else toast(`${me === game.state.turn ? 'You go' : opp.display_name + ' goes'} first · ${look.note(ME.id)}`);
}
async function applyServer(game, animate) {
  if (game.status === 'abandoned') { matchCancelled(game); return; }
  const L = localView(game, ONLINE.me), prevVersion = ONLINE.version;
  ONLINE.game = game; ONLINE.version = game.version; ONLINE.L = L;
  // animate the opponent's checker moves from where they started
  if (animate && L.last && L.last.type === 'moves' && (L.last.p === 1 || ONLINE.spectator) && L.last.from && L.last.moves) {
    G.s = cloneS(L.last.from); vis = reconcileVis(vis, G.s); layoutAll(true); await sleep(200);
    const ap = L.last.p; G.turn = ap; G.phase = 'moving'; G.dice = L.last.dice; G.diceCols = [ap, ap]; G.required = 0; render();
    for (const m of L.last.moves) { const c = singleMoves(G.s, ap, m.die).find(x => x.from === m.from && x.to === m.to); if (!c) break; visMove(ap, c); applyMove(G.s, ap, c); layoutAll(true); await sleep(420); if (!ONLINE || ONLINE.version !== game.version) return; }
    await sleep(250);
  }
  if (ONLINE.toasted === undefined) ONLINE.toasted = L.lastGame ? L.lastGame.gameNo : 0;
  else if (L.lastGame && L.lastGame.gameNo > ONLINE.toasted) { ONLINE.toasted = L.lastGame.gameNo; if (L.phase !== 'matchover') gameFinishedToast(L.lastGame, L); }
  ONLINE.seenGameNo = L.gameNo;
  G.s = { pts: L.pts.slice(), bar: L.bar.slice(), off: L.off.slice() };
  G.turn = L.turn; G.dice = L.dice; G.diceCols = L.opening ? [L.turn, L.turn] : [L.turn, L.turn];
  G.cube = L.cube.v; G.cubeOwner = L.cube.o; G.offerFrom = L.offerFrom; G.opening = L.opening;
  G.undo = []; G.played = []; G.sel = null; G.dests = null; G.hintArrows = null;
  score = L.score.slice();
  if (L.phase === 'moving') {
    G.phase = 'moving'; G.turnStart = cloneS(L.turnStart || G.s);
    const ts = turnSetup(G.s, G.turn, G.dice[0], G.dice[1]); G.remaining = ts.rem; G.required = ts.req;
    if (G.turn === 0 && !ONLINE.spectator) autoSelectBar();
    if (prevVersion !== game.version && (G.turn === 0 || ONLINE.spectator)) { rollAnim(); }
  } else if (L.phase === 'matchover') {
    G.phase = 'over';
    const lg = L.lastGame || { winner: L.matchWinner, points: 0, type: 1 };
    G.result = { winner: L.matchWinner, points: lg.points, type: lg.type, match: true };
  } else G.phase = L.phase;
  vis = reconcileVis(vis, G.s); layoutAll(true);
  render();
  if (L.phase === 'offer' && L.offerFrom === 1 && !ONLINE.spectator) { SFX.cube(); buzz(40); }
  if (!ONLINE.spectator) syncOnlineHistory();
  if (L.phase === 'matchover') { finishOnlineMatch(); }
}
function gameFinishedToast(lg, L) {
  const nm = names();
  toast(`${nm[lg.winner]} ${lg.winner === 0 && !ONLINE.spectator ? 'win' : 'wins'} game ${lg.gameNo} (+${lg.points}). ${L.score[0]}–${L.score[1]}`);
  if (lg.winner === 0 && !ONLINE.spectator) SFX.win();
}
async function onlineAct(action, extra) {
  if (!ONLINE || ONLINE.busy) return;
  ONLINE.busy = true;
  try {
    const body = { action, game_id: ONLINE.game.id, version: ONLINE.version, ...(extra || {}) };
    const { data, error } = await SB.functions.invoke('game', { body });
    let g = data && data.game;
    if (error) {
      let msg = 'Connection problem. Try again.';
      try { const j = await error.context.json(); msg = j.error || msg; g = j.game || g; } catch (e) { }
      if (msg !== 'Out of date') toast(msg);
    }
    if (g && g.version >= ONLINE.version) await applyServer(g, false);
    if (!error && g && ONLINE) notifyPush('turn', { game_id: g.id }, g.white === ME.id ? g.black : g.white);
  } finally { ONLINE.busy = false; render(); }
}
async function resyncOnline() {
  if (!ONLINE) return;
  const { data } = await SB.from('games').select('*').eq('id', ONLINE.game.id).single();
  if (data && data.version !== ONLINE.version) applyServer(data, false);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) resyncOnline(); });

// ----- reviews, verification and finishing online matches -----
// runs one at a time: overlapping calls used to append the same events twice, which broke the dice check and reviews
let histChain = Promise.resolve();
function syncOnlineHistory() { const run = histChain.then(syncOnlineHistoryNow, syncOnlineHistoryNow); histChain = run.catch(() => { }); return run; }
// match score at the start of a game, from this player's side (reviews weigh gammons and the cube by it)
function matchCtx(pl, me) {
  const to = ONLINE && ONLINE.game ? ONLINE.game.match_to : 0;
  if (!to || !pl || !pl.score) return null;
  return { to, score: me === 1 ? [pl.score[1], pl.score[0]] : pl.score.slice(), crawford: !!pl.crawford };
}
// reviews of matches saved before they carried the score: fetch it once from the server
async function backfillMatch(gameId) {
  const games = HIST.filter(h => h.onlineGame === gameId && h.gameNo && !h.match && !h.matchChecked);
  if (!games.length || !SB || !ME) return false;
  try {
    const [{ data: g }, { data: evs }] = await Promise.all([
      SB.from('games').select('match_to').eq('id', gameId).single(),
      SB.from('game_events').select('payload').eq('game_id', gameId).eq('type', 'gamestart')]);
    if (!g) return false;
    let changed = false;
    for (const h of games) {
      h.matchChecked = true;
      const pl = (evs || []).map(e => e.payload).find(p => p && p.gameNo === h.gameNo);
      if (g.match_to && pl && pl.score) { h.match = { to: g.match_to, score: h.me === 1 ? [pl.score[1], pl.score[0]] : pl.score.slice(), crawford: !!pl.crawford }; h.an = null; h.sum = null; changed = true; }
    }
    storeHistory();
    return changed;
  } catch (e) { return false; }
}
async function syncOnlineHistoryNow() {
  if (!ONLINE || ONLINE.spectator) return;
  const O = ONLINE;
  const { data: evs } = await SB.from('game_events').select('seq,type,player,payload').eq('game_id', O.game.id).gt('seq', O.evSeq).order('seq');
  if (ONLINE !== O || !evs || !evs.length) return;
  const fresh = evs.filter(e => e.seq > O.evSeq);
  if (!fresh.length) return;
  O.evSeq = fresh[fresh.length - 1].seq;
  O.events = (O.events || []).concat(fresh);
  const me = ONLINE.me, mp = p => (me === 1 && (p === 0 || p === 1)) ? 1 - p : p, ms = s => me === 1 ? mirS(s) : s;
  let cur = null;
  for (const e of ONLINE.events) {
    if (e.type === 'gamestart') cur = { gameNo: e.payload.gameNo, rec: [], match: matchCtx(e.payload, me) };
    else if (!cur) continue;
    else if (e.type === 'turn') cur.rec.push({ t: 'turn', p: mp(e.player), s0: ms(e.payload.s0), dice: e.payload.dice, cube: { v: e.payload.cube.v, o: mp(e.payload.cube.o) }, couldDouble: e.payload.couldDouble, opening: e.payload.opening, s1: ms(e.payload.s1) });
    else if (e.type === 'double' || e.type === 'take' || e.type === 'drop') cur.rec.push({ t: e.type, p: mp(e.player), s0: ms(e.payload.s0), cube: { v: e.payload.cube.v, o: mp(e.payload.cube.o) } });
    else if (e.type === 'skip') cur.rec.push({ t: 'skip', p: mp(e.player) });
    else if (e.type === 'gameover') {
      const id = 'o-' + ONLINE.game.id + '-' + cur.gameNo;
      const old = HIST.find(h => h.id === id);
      // games saved before reviews knew the match score: add it and analyze again
      if (old && cur.match && !old.match) { old.match = cur.match; old.an = null; old.sum = null; storeHistory(); }
      if (!old) {
        const lg = e.payload;
        HIST.push({ id, v2: true, onlineGame: ONLINE.game.id, gameNo: cur.gameNo, variant: ONLINE.variant, me, date: Date.now(), mode: 'online', level: ONLINE.game.rated ? 'rated' : 'casual', names: ['You', ONLINE.opp.display_name], result: { winner: mp(lg.winner), points: lg.points, type: lg.type }, rec: cur.rec, match: cur.match, an: null, sum: null, cube: lg.cube });
        storeHistory();
      }
      G.gid = id;
      cur = null;
    }
  }
}
async function verifyDice(game, events) {
  if (!game.server_seed) return null;
  const okHash = (await sha256HexC(game.server_seed)) === game.seed_hash;
  let n = 0, ok = okHash;
  const next = () => fairDiceC(game.server_seed, game.id, game.client_seeds, n++);
  for (const e of events) {
    if (e.type === 'gamestart') { let d; do { d = await next(); } while (d[0] === d[1]); if (d[0] !== e.payload.dice[0] || d[1] !== e.payload.dice[1]) ok = false; }
    if (e.type === 'turn' && !e.payload.opening) { const d = await next(); if (d[0] !== e.payload.dice[0] || d[1] !== e.payload.dice[1]) ok = false; }
  }
  return { ok, rolls: n };
}
const encC = new TextEncoder();
async function sha256HexC(s) { const d = new Uint8Array(await crypto.subtle.digest('SHA-256', encC.encode(s))); return [...d].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function fairDiceC(seed, gid, seeds, n) {
  const key = await crypto.subtle.importKey('raw', encC.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const out = [];
  for (let k = 0; out.length < 2; k++) {
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encC.encode(`${gid}:${seeds[0]}:${seeds[1]}:${n}${k ? ':' + k : ''}`)));
    for (const b of bytes) if (b < 252) { out.push((b % 6) + 1); if (out.length === 2) break; }
  }
  return out;
}
async function finishOnlineMatch() {
  if (ONLINE.finished) return; ONLINE.finished = true;
  NET.cards = {}; setTimeout(() => { loadMyUnlocks().catch(() => { }); SB.rpc('sync_my_notices').catch(() => { }); }, 4000);
  trackPresence();
  if (ONLINE.spectator) { render(); return; }
  await syncOnlineHistory();
  // the server writes the last events just after the final board update: wait for the closing gameover
  for (let i = 0; i < 6 && ONLINE && !(ONLINE.events || []).some(e => e.type === 'gameover' && e.payload && e.payload.gameNo === ONLINE.L.gameNo); i++) { await sleep(500); await syncOnlineHistory(); }
  if (!ONLINE) return;
  ONLINE.verify = await verifyDice(ONLINE.game, ONLINE.events || []);
  if (ONLINE.verify && !ONLINE.verify.ok) {
    // recheck once against a fresh copy of the full event log
    const { data: all } = await SB.from('game_events').select('seq,type,player,payload').eq('game_id', ONLINE.game.id).order('seq');
    if (ONLINE && all) ONLINE.verify = await verifyDice(ONLINE.game, all);
  }
  const { data: me } = await SB.from('profiles').select('*').eq('id', ME.id).single();
  if (me) { ONLINE.ratingChange = Number(me.rating) - Number(MYPROF.rating); MYPROF = me; }
  if (ONLINE.L.matchWinner === 0) SFX.win();
  render();
}
async function onlineRematch() {
  if (!ONLINE) return;
  const g = ONLINE.game, opp = ONLINE.opp;
  // the rematch may already have started (they accepted ours, or both of us pressed at once): just go to it
  await loadGames().catch(() => { });
  const started = (NET.myGames || []).find(x => x.id !== g.id && (x.white === opp.id || x.black === opp.id));
  if (started) { $('modalWrap').classList.remove('open'); return openOnlineGame(started.id); }
  // if they already asked for a rematch, pressing Rematch accepts theirs instead of sending a second request
  const { data: theirs } = await SB.from('challenges').select('id').eq('from_user', opp.id).eq('to_user', ME.id).eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1);
  if (theirs && theirs[0]) { NET.incoming = null; $('modalWrap').classList.remove('open'); return acceptChallenge(theirs[0].id); }
  await sendChallenge(opp, g.match_to, g.rated);
}
async function resignOnline() {
  if (!ONLINE || ONLINE.spectator || ONLINE.game.status !== 'active') return;
  const multi = ONLINE.game.match_to > 1;
  const v = await modal('Resign?', `<p>${multi ? 'Resign just this game (your opponent scores the cube value) or the whole match?' : 'Your opponent wins this game at the current cube value.'}</p>`,
    [{ label: 'Cancel', v: 0 }, ...(multi ? [{ label: 'Resign match', v: 2 }] : []), { label: multi ? 'Resign game' : 'Resign', v: 1, cls: 'primary' }]);
  if (v) onlineAct('resign', { match: v === 2 });
}
function leaveOnline() {
  if (NET.gameSub) { SB.removeChannel(NET.gameSub); NET.gameSub = null; }
  clearInterval(NET.gamePoll);
  ONLINE = null; settings.mode = 'ai';
  if (LOOK) { LOOK = null; applyTheme(); }
  if ($('chatBtn')) $('chatBtn').hidden = true;
  $('chatWrap').classList.remove('open');
  trackPresence(); loadGames();
}

// both players show the same summary: the first one to finish analysing a game stores it (white/black order)
async function shareSummary(h) {
  if (!SB || !ME || !h.onlineGame || !h.an) return;
  const flip = s => [s[1], s[0]];
  const mine = h.me === 1 ? flip(h.an.summary) : h.an.summary;
  let { data } = await SB.from('game_reviews').select('summary').eq('game_id', h.onlineGame).eq('game_no', h.gameNo).maybeSingle();
  if (!data) {
    const ins = await SB.from('game_reviews').insert({ game_id: h.onlineGame, game_no: h.gameNo, summary: mine, created_by: ME.id });
    if (ins.error) ({ data } = await SB.from('game_reviews').select('summary').eq('game_id', h.onlineGame).eq('game_no', h.gameNo).maybeSingle());
    else data = { summary: mine };
  }
  if (data && data.summary) { h.sum = h.me === 1 ? flip(data.summary) : data.summary; storeHistory(); }
}

// One-time repair of online games saved before the duplicate-event fix: rebuild each game's moves from a clean copy
// of the server log and throw away the old analysis, so accuracy and reviews are recalculated from correct data.
function recsFromEvents(events, me) {
  const mp = p => (me === 1 && (p === 0 || p === 1)) ? 1 - p : p, ms = s => me === 1 ? mirS(s) : s;
  const out = {}, seen = new Set(); let cur = null;
  for (const e of events) {
    if (seen.has(e.seq)) continue; seen.add(e.seq);
    if (e.type === 'gamestart') cur = { gameNo: e.payload.gameNo, rec: [] };
    else if (!cur) continue;
    else if (e.type === 'turn') cur.rec.push({ t: 'turn', p: mp(e.player), s0: ms(e.payload.s0), dice: e.payload.dice, cube: { v: e.payload.cube.v, o: mp(e.payload.cube.o) }, couldDouble: e.payload.couldDouble, opening: e.payload.opening, s1: ms(e.payload.s1) });
    else if (e.type === 'double' || e.type === 'take' || e.type === 'drop') cur.rec.push({ t: e.type, p: mp(e.player), s0: ms(e.payload.s0), cube: { v: e.payload.cube.v, o: mp(e.payload.cube.o) } });
    else if (e.type === 'skip') cur.rec.push({ t: 'skip', p: mp(e.player) });
    else if (e.type === 'gameover') { out[cur.gameNo] = cur.rec; cur = null; }
  }
  return out;
}
async function repairOnlineHistory() {
  const old = HIST.filter(h => /^o-/.test(h.id) && !h.v2);
  if (!old.length || !SB || !ME) return;
  const byGame = {};
  for (const h of old) { const gid = h.onlineGame || h.id.slice(2, 38); (byGame[gid] = byGame[gid] || []).push(h); }
  for (const gid in byGame) {
    let recs = null, me = null;
    try {
      const { data: g } = await SB.from('games').select('white,black').eq('id', gid).maybeSingle();
      if (g) {
        me = g.white === ME.id ? 0 : 1;
        const { data: evs } = await SB.from('game_events').select('seq,type,player,payload').eq('game_id', gid).order('seq');
        if (evs && evs.length) recs = recsFromEvents(evs, me);
      }
    } catch (e) { }
    for (const h of byGame[gid]) {
      const no = h.gameNo || +h.id.slice(39);
      if (recs && recs[no]) { h.rec = recs[no]; h.onlineGame = gid; h.gameNo = no; h.me = me; }
      h.an = null; h.sum = null; h.v2 = true;
    }
  }
  storeHistory();
  pendingAnalyses();
}

// ----- shared look for online matches: rarer item wins, ties go to the higher-rated player -----
function pickLook(W, B) {
  const look = {}, by = {};
  for (const cat of ['board', 'checkers']) {
    const def = cat === 'board' ? 'walnut' : 'classic';
    const a = (W.equip && W.equip[cat]) || def, b = (B.equip && B.equip[cat]) || def;
    const ta = TIER[cat][a] ?? 0, tb = TIER[cat][b] ?? 0;
    const winW = ta !== tb ? ta > tb : Number(W.rating) >= Number(B.rating);
    look[cat] = winW ? a : b; by[cat] = winW ? W : B;
  }
  const name = (cat, id) => (cat === 'board' ? BOARDS : CHECKERS)[id] ? (cat === 'board' ? BOARDS : CHECKERS)[id].name : id;
  return { look, by, note: myId => ['board', 'checkers'].map(c => `${name(c, look[c])} (${by[c].id === myId ? 'yours' : plain(by[c].display_name) + "'s"})`).join(' · ') };
}
async function loadMyUnlocks() {
  const [{ data }, { data: g }] = await Promise.all([SB.rpc('my_unlocks'), SB.rpc('my_grants')]);
  NET.myUnlocks = new Set(data || []); NET.myGrants = new Set(g || []);
  checkUnlocks();
  syncLook();
}
async function syncLook() {
  if (!SB || !ME || !MYPROF) return;
  const { data } = await SB.rpc('set_equip', { p_board: PROF.equip.board, p_checkers: PROF.equip.checkers });
  if (data) MYPROF.equip = data;
}

// ----- mutual cancel: one player asks, the other ticks or crosses. A cancelled match counts for nothing -----
async function askCancel() {
  if (!ONLINE || ONLINE.spectator || ONLINE.game.status !== 'active') return;
  const ok = await modal('Cancel this match?', `<p>${esc(ONLINE.opp.display_name)} has to agree. If they do, the match is wiped: no rating change, no win or loss, and it won't count toward stats or badges.</p>`,
    [{ label: 'Keep playing', v: false }, { label: 'Ask to cancel', v: true, cls: 'primary' }]);
  if (!ok) return;
  const { data, error } = await SB.rpc('request_cancel', { p_game: ONLINE.game.id });
  if (error) { toast(errMsg(error)); return; }
  if (data === 'requested') toast(`Asked ${ONLINE.opp.display_name} to cancel`);
}
let cancelAsked = null;
async function onCancelRequest(r) {
  if (!r || !ONLINE || ONLINE.spectator || r.game_id !== ONLINE.game.id) return;
  if (r.status === 'declined' && r.from_user === ME.id) { toast(`${ONLINE.opp.display_name} wants to keep playing`); return; }
  if (r.status !== 'pending' || r.from_user === ME.id || cancelAsked === r.created_at) return;
  cancelAsked = r.created_at; buzz(40);
  const v = await modal('Cancel the match?', `<div class="fhead">${avatarSVG(ONLINE.opp.avatar, 56)}<div><b>${esc(ONLINE.opp.display_name)} wants to cancel this match.</b><small>It won't count: no rating change, no win or loss, no stats.</small></div></div>`,
    [{ label: '✕ Keep playing', v: 'no' }, { label: '✓ Cancel match', v: 'yes', cls: 'primary' }]);
  if (!ONLINE || ONLINE.game.id !== r.game_id || (v !== 'yes' && v !== 'no')) return;
  const { error } = await SB.rpc('respond_cancel', { p_game: r.game_id, p_accept: v === 'yes' });
  if (error) toast(errMsg(error));
}
function matchCancelled(game) {
  if (!ONLINE || ONLINE.cancelledShown) return;
  ONLINE.cancelledShown = true;
  // drop any games from this match that were saved to history, so they don't count in stats
  const before = HIST.length;
  HIST = HIST.filter(h => h.onlineGame !== game.id);
  if (HIST.length !== before) storeHistory();
  $('modalWrap').classList.remove('open');
  leaveOnline(); go('lobby');
  modal('Match cancelled', '<p>Both players agreed. The match doesn\'t count toward ratings, records or stats.</p>', [{ label: 'OK', v: 1, cls: 'primary' }]);
}

let pollN = 0;
async function pollGame() {
  if (!ONLINE || document.hidden || ONLINE.busy) return;
  pollN++;
  // when live updates are working, only double-check every ~10s; otherwise every tick
  if (ONLINE.live && pollN % 4) return;
  const { data } = await SB.from('games').select('version,status').eq('id', ONLINE.game.id).maybeSingle();
  if (!ONLINE || !data) return;
  if (data.version > ONLINE.version || (data.status !== ONLINE.game.status)) {
    const { data: g } = await SB.from('games').select('*').eq('id', ONLINE.game.id).single();
    if (ONLINE && g && g.version > ONLINE.version) applyServer(g, true);
  }
  if (!ONLINE.live && ONLINE.chat) {
    const last = ONLINE.chat.length ? ONLINE.chat[ONLINE.chat.length - 1].id : 0;
    const { data: msgs } = await SB.from('game_messages').select('*').eq('game_id', ONLINE.game.id).gt('id', last).order('id');
    for (const m of msgs || []) chatIncoming(m);
  }
}
