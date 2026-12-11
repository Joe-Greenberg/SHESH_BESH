// ---------- online play (Supabase) ----------
const SB_URL = 'https://iymyzeraacigjbespeqb.supabase.co';
const SB_KEY = 'sb_publishable_zeb5MM7ckQ3VkCbaZcVD1Q_meM4hskz'; // public key: safe in the app
let SB = null, ME = null, MYPROF = null, ONLINE = null;
const NET = { friends: [], pending: [], profiles: {}, online: new Set(), presence: null, chSub: null, frSub: null, gameSub: null, outgoing: null, incoming: null };

function sbReady() { return !!(window.supabase && window.supabase.createClient); }
function onlineAvailable() { return sbReady() && location.protocol === 'https:' && !/claude|localhost/.test(location.hostname) || (sbReady() && /[?&]online=1/.test(location.search)); }
const randSeed = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

async function initOnline() {
  if (!onlineAvailable()) return;
  SB = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const inv = new URLSearchParams(location.search).get('invite');
  if (inv) { try { localStorage.setItem('bg-invite', inv); } catch (e) { } history.replaceState(null, '', location.pathname); }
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
  if (!prof) { openJoin(); return; }
  MYPROF = prof;
  PROF.name = prof.display_name; PROF.avatar = prof.avatar || PROF.avatar; saveProfile();
  await startNet();
  render();
  showScreen(CUR);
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
    const { data, error } = await SB.rpc('redeem_invite', { p_code: $('jCode').value, p_username: $('jUser').value, p_display: $('jName').value, p_avatar: PROF.avatar });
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
  NET.presence.on('presence', { event: 'sync' }, () => { NET.online = new Set(Object.keys(NET.presence.presenceState())); refreshFriendsUI(); })
    .subscribe(async s => { if (s === 'SUBSCRIBED') await NET.presence.track({ at: Date.now() }); });
  NET.frSub = SB.channel('fr-' + ME.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => loadFriends().then(refreshFriendsUI))
    .subscribe();
  NET.chSub = SB.channel('ch-' + ME.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'challenges', filter: `to_user=eq.${ME.id}` }, e => onChallenge(e.new, 'in'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'challenges', filter: `from_user=eq.${ME.id}` }, e => onChallenge(e.new, 'out'))
    .subscribe();
  const { data: pend } = await SB.from('challenges').select('*').eq('to_user', ME.id).eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1);
  if (pend && pend[0]) onChallenge(pend[0], 'in');
}
function teardownNet() {
  for (const k of ['presence', 'frSub', 'chSub', 'gameSub']) if (NET[k] && SB) { SB.removeChannel(NET[k]); NET[k] = null; }
}
async function loadFriends() {
  const { data: fr } = await SB.from('friendships').select('*');
  const ids = (fr || []).map(f => f.a === ME.id ? f.b : f.a);
  const { data: ps } = ids.length ? await SB.from('profiles').select('id,username,display_name,avatar,rating,rated_games,wins,losses').in('id', ids) : { data: [] };
  for (const p of ps || []) NET.profiles[p.id] = p;
  NET.friends = (fr || []).filter(f => f.status === 'accepted').map(f => NET.profiles[f.a === ME.id ? f.b : f.a]).filter(Boolean);
  NET.pending = (fr || []).filter(f => f.status === 'pending' && f.requested_by !== ME.id).map(f => NET.profiles[f.requested_by]).filter(Boolean);
  NET.sent = (fr || []).filter(f => f.status === 'pending' && f.requested_by === ME.id).map(f => NET.profiles[f.a === ME.id ? f.b : f.a]).filter(Boolean);
}
async function getProfile(id) {
  if (NET.profiles[id]) return NET.profiles[id];
  const { data } = await SB.from('profiles').select('id,username,display_name,avatar,rating,rated_games,wins,losses').eq('id', id).maybeSingle();
  if (data) NET.profiles[id] = data;
  return data;
}
function refreshFriendsUI() { if ($('friendsList')) $('friendsList').innerHTML = friendsHTML(); renderTabbar(CUR); if (CUR === 'home') renderHome(); }

// ----- home card -----
function onlineCardHTML() {
  if (!onlineAvailable()) return `<div class="card"><div class="cardHead"><b>Play friends online</b></div><p class="mnote">Online play works in the installed app at your game's web address.</p></div>`;
  if (!ME) return `<div class="card"><div class="cardHead"><b>Play friends online</b></div><p class="mnote">Invite-only. Sign in with your email to play your friends live.</p><button class="b primary big" id="oSignIn">Sign in</button></div>`;
  if (!MYPROF) return `<div class="card"><div class="cardHead"><b>Play friends online</b></div><button class="b primary big" id="oJoin">Finish joining</button></div>`;
  return `<div class="card"><div class="cardHead"><b>Friends</b><span class="myrate">@${esc(MYPROF.username)} · ${Math.round(MYPROF.rating)}</span></div>
    ${ONLINE && ONLINE.game.status === 'active' ? `<button class="b primary big" id="oResume">Back to your match vs ${esc(ONLINE.opp.display_name)}</button>` : ''}
    <div id="friendsList">${friendsHTML()}</div>
    <div class="row2"><button class="b" id="oAdd">Add friend</button><button class="b" id="oInvite">Invite link</button></div>
    <div class="row2"><button class="b" id="oRank">Rankings</button><button class="b" id="oOut">Sign out</button></div></div>`;
}
function friendsHTML() {
  const on = id => NET.online.has(id);
  let h = '';
  for (const p of NET.pending) h += `<div class="frow"><span class="fav">${avatarSVG(p.avatar, 36)}</span><span class="fname"><b>${esc(p.display_name)}</b><small>@${esc(p.username)} wants to be friends</small></span><button class="b small" data-facc="${p.id}">Accept</button><button class="b small ghost" data-fdec="${p.id}">✕</button></div>`;
  const list = NET.friends.slice().sort((a, b) => on(b.id) - on(a.id) || a.display_name.localeCompare(b.display_name));
  if (!list.length && !NET.pending.length) h += `<p class="mnote">No friends yet. Send your invite link, or add someone by username.</p>`;
  for (const p of list) h += `<button class="frow" data-friend="${p.id}"><span class="fav">${avatarSVG(p.avatar, 36)}<i class="dot ${on(p.id) ? 'on' : ''}"></i></span><span class="fname"><b>${esc(p.display_name)}</b><small>@${esc(p.username)} · ${Math.round(p.rating)}${on(p.id) ? ' · online' : ''}</small></span><span class="fgo">Challenge</span></button>`;
  for (const p of NET.sent || []) h += `<div class="frow dim"><span class="fav">${avatarSVG(p.avatar, 36)}</span><span class="fname"><b>${esc(p.display_name)}</b><small>request sent</small></span></div>`;
  return h;
}
function bindOnlineCard() {
  const b = id => $(id);
  if (b('oSignIn')) b('oSignIn').onclick = openSignIn;
  if (b('oJoin')) b('oJoin').onclick = openJoin;
  if (b('oResume')) b('oResume').onclick = () => go('game');
  if (b('oOut')) b('oOut').onclick = async () => { if (await modal('Sign out?', '<p>You can sign back in any time with your email and password.</p>', [{ label: 'Cancel', v: false }, { label: 'Sign out', v: true, cls: 'primary' }])) await SB.auth.signOut(); };
  if (b('oAdd')) b('oAdd').onclick = addFriend;
  if (b('oInvite')) b('oInvite').onclick = shareInvite;
  if (b('oRank')) b('oRank').onclick = openRankings;
  const fl = b('friendsList');
  if (fl) fl.onclick = async e => {
    const acc = e.target.closest('[data-facc]'), dec = e.target.closest('[data-fdec]'), fr = e.target.closest('[data-friend]');
    if (acc) { await SB.rpc('friend_respond', { p_user: acc.dataset.facc, p_accept: true }); await loadFriends(); refreshFriendsUI(); }
    else if (dec) { await SB.rpc('friend_respond', { p_user: dec.dataset.fdec, p_accept: false }); await loadFriends(); refreshFriendsUI(); }
    else if (fr) openFriend(fr.dataset.friend);
  };
}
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
    await loadFriends(); refreshFriendsUI();
  };
}
async function shareInvite() {
  const { data: code, error } = await SB.rpc('create_invite');
  if (error) { toast(error.message); return; }
  const link = `${location.origin}${location.pathname}?invite=${code}`;
  const v = await modal('Invite a friend', `<p>Send this link. When they join, you're automatically friends. It works for up to 5 people and expires in 14 days.</p><div class="linkbox">${esc(link)}</div><p class="mnote">Invite code: <b>${esc(code)}</b></p>`, [{ label: 'Close', v: 0 }, { label: navigator.share ? 'Share' : 'Copy link', v: 1, cls: 'primary' }]);
  if (v === 1) {
    try { if (navigator.share) await navigator.share({ title: 'Join me for backgammon', text: 'Play backgammon with me', url: link }); else { await navigator.clipboard.writeText(link); toast('Link copied'); } } catch (e) { }
  }
}
async function openFriend(id) {
  const p = NET.profiles[id]; if (!p) return;
  const v = await modal(p.display_name, `<div class="fhead">${avatarSVG(p.avatar, 64)}<div><b>@${esc(p.username)}</b><small>Rating ${Math.round(p.rating)} · ${p.wins}W ${p.losses}L${NET.online.has(id) ? ' · online now' : ''}</small></div></div>`,
    [{ label: 'Remove', v: 'remove' }, { label: 'Challenge', v: 'ch', cls: 'primary' }]);
  if (v === 'ch') challengeSetup(p);
  if (v === 'remove' && await modal('Remove friend?', `<p>Remove ${esc(p.display_name)} from your friends?</p>`, [{ label: 'Cancel', v: false }, { label: 'Remove', v: true, cls: 'primary' }])) {
    await SB.rpc('friend_remove', { p_user: id }); await loadFriends(); refreshFriendsUI();
  }
}
async function openRankings() {
  const ids = [ME.id, ...NET.friends.map(f => f.id)];
  const { data } = await SB.from('profiles').select('id,display_name,username,avatar,rating,rated_games,wins,losses').in('id', ids).order('rating', { ascending: false });
  const rows = (data || []).map((p, i) => `<div class="rkrow${p.id === ME.id ? ' me' : ''}"><span class="rk">${i + 1}</span>${avatarSVG(p.avatar, 32)}<span class="fname"><b>${esc(p.display_name)}</b><small>${p.wins}W ${p.losses}L${p.rated_games < 10 ? ' · provisional' : ''}</small></span><b>${Math.round(p.rating)}</b></div>`).join('');
  await modal('Rankings', `<div class="rklist">${rows}</div><p class="mnote">Everyone starts at 1500. Only rated games against friends count. Longer matches move ratings more.</p>`, [{ label: 'Close', v: 1, cls: 'primary' }]);
}

// ----- challenges -----
let lastChallenge = null;
function challengeSetup(p) {
  const lens = [[0, '1 game'], [3, '3 pts'], [5, '5 pts'], [7, '7 pts'], [11, '11 pts']];
  let len = lastChallenge ? lastChallenge.len : 0, rated = lastChallenge ? lastChallenge.rated : true;
  const draw = () => {
    $('pTitle').textContent = `Challenge ${p.display_name}`;
    $('pBody').innerHTML = `<label class="t">Length</label><div class="seg" id="cLen">${lens.map(([v, l]) => `<button data-v="${v}" class="${v === len ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="mnote">${len === 0 ? 'One game, points count with the cube (gammons double).' : `First to ${len} points wins. Crawford rule applies.`}</p>
      <label class="toggle"><input type="checkbox" id="cRated" ${rated ? 'checked' : ''}><span></span>Rated (counts toward rankings)</label>`;
    $('cLen').onclick = e => { const v = e.target.dataset.v; if (v !== undefined) { len = +v; draw(); } };
    $('cRated').onchange = e => { rated = e.target.checked; };
  };
  draw();
  $('pBtns').innerHTML = `<button class="b" id="cCancel">Cancel</button><button class="b primary" id="cSend">Send challenge</button>`;
  overlayOpen('profileWrap', true);
  $('cCancel').onclick = () => overlayOpen('profileWrap', false);
  $('cSend').onclick = () => { overlayOpen('profileWrap', false); sendChallenge(p, len, rated); };
}
async function sendChallenge(p, len, rated) {
  lastChallenge = { opp: p.id, len, rated };
  const { data: id, error } = await SB.rpc('send_challenge', { p_to: p.id, p_match_to: len, p_rated: rated, p_seed: randSeed() });
  if (error) { toast(error.message.replace(/^.*?:\s/, '')); return; }
  NET.outgoing = id;
  const v = await modal('Challenge sent', `<div class="fhead">${avatarSVG(p.avatar, 56)}<div><b>Waiting for ${esc(p.display_name)}…</b><small>${len ? `Match to ${len}` : 'One game'}${rated ? ' · rated' : ''}. Expires in 2 minutes.</small></div></div><div class="pwSpin"></div>`, [{ label: 'Cancel challenge', v: 'cancel' }]);
  if (v === 'cancel' && NET.outgoing === id) { NET.outgoing = null; await SB.rpc('respond_challenge', { p_id: id, p_action: 'cancel' }); }
}
async function onChallenge(c, dir) {
  if (!c) return;
  if (dir === 'out') {
    if (c.id !== NET.outgoing) return;
    if (c.status === 'accepted' && c.game_id) { NET.outgoing = null; $('modalWrap').classList.remove('open'); await openOnlineGame(c.game_id); }
    else if (c.status === 'declined') { NET.outgoing = null; $('modalWrap').classList.remove('open'); toast('Challenge declined'); }
    return;
  }
  if (c.status !== 'pending' || new Date(c.expires_at) < new Date()) { if (NET.incoming === c.id) { NET.incoming = null; $('modalWrap').classList.remove('open'); } return; }
  if (NET.incoming === c.id) return;
  NET.incoming = c.id;
  const p = await getProfile(c.from_user);
  SFX.cube(); buzz(60);
  const v = await modal('Challenge!', `<div class="fhead">${avatarSVG(p && p.avatar, 64)}<div><b>${esc(p ? p.display_name : 'A friend')} challenges you</b><small>${c.match_to ? `Match to ${c.match_to}` : 'One game'}${c.rated ? ' · rated' : ' · casual'}</small></div></div>`,
    [{ label: 'Decline', v: 'no' }, { label: 'Accept', v: 'yes', cls: 'primary' }]);
  if (NET.incoming !== c.id) return;
  NET.incoming = null;
  if (v === 'no') { await SB.rpc('respond_challenge', { p_id: c.id, p_action: 'decline' }); return; }
  const { data, error } = await SB.functions.invoke('game', { body: { action: 'accept', challenge_id: c.id, seed: randSeed() } });
  if (error || !data || !data.game) { toast((data && data.error) || 'That challenge expired'); return; }
  await openOnlineGame(data.game.id, data.game);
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
async function openOnlineGame(gameId, game) {
  if (!game) { const r = await SB.from('games').select('*').eq('id', gameId).single(); game = r.data; }
  if (!game) { toast('Couldn\'t load the game'); return; }
  const me = game.white === ME.id ? 0 : 1;
  const opp = await getProfile(me === 0 ? game.black : game.white);
  token++;
  settings.mode = 'online';
  ONLINE = { game, me, opp, version: game.version, busy: false, seenGameNo: 0, evSeq: 0, histDone: {} };
  G = { s: newState(), phase: 'preroll', turn: 0, dice: null, diceCols: null, turnStart: null, remaining: [], required: 0, played: [], undo: [], cube: 1, cubeOwner: -1, offerFrom: null, result: null, sel: null, dests: null, msg: '', rec: [], gid: 'o-' + game.id, opening: false, couldDouble: false };
  applyServer(game, false);
  overlayOpen('review', false); go('game');
  if (NET.gameSub) SB.removeChannel(NET.gameSub);
  NET.gameSub = SB.channel('g-' + game.id)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${game.id}` }, e => { if (ONLINE && e.new.id === ONLINE.game.id && e.new.version > ONLINE.version) applyServer(e.new, true); })
    .subscribe();
  toast(`${me === 0 ? 'You' : opp.display_name} ${ONLINE.game.state.turn === me ? 'go' : 'goes'} first`);
}
async function applyServer(game, animate) {
  const L = localView(game, ONLINE.me), prevVersion = ONLINE.version;
  ONLINE.game = game; ONLINE.version = game.version; ONLINE.L = L;
  // animate the opponent's checker moves from where they started
  if (animate && L.last && L.last.type === 'moves' && L.last.p === 1 && L.last.from && L.last.moves) {
    G.s = cloneS(L.last.from); vis = buildVis(G.s); layoutAll(false);
    G.turn = 1; G.phase = 'moving'; G.dice = L.last.dice; G.diceCols = [1, 1]; G.required = 0; render();
    for (const m of L.last.moves) { const c = singleMoves(G.s, 1, m.die).find(x => x.from === m.from && x.to === m.to); if (!c) break; visMove(1, c); applyMove(G.s, 1, c); layoutAll(true); await sleep(420); if (!ONLINE || ONLINE.version !== game.version) return; }
    await sleep(250);
  }
  if (L.lastGame && L.lastGame.gameNo !== ONLINE.seenGameNo && ONLINE.seenGameNo !== 0) gameFinishedToast(L.lastGame, L);
  ONLINE.seenGameNo = L.gameNo;
  G.s = { pts: L.pts.slice(), bar: L.bar.slice(), off: L.off.slice() };
  G.turn = L.turn; G.dice = L.dice; G.diceCols = L.opening ? [L.turn, L.turn] : [L.turn, L.turn];
  G.cube = L.cube.v; G.cubeOwner = L.cube.o; G.offerFrom = L.offerFrom; G.opening = L.opening;
  G.undo = []; G.played = []; G.sel = null; G.dests = null; G.hintArrows = null;
  score = L.score.slice();
  if (L.phase === 'moving') {
    G.phase = 'moving'; G.turnStart = cloneS(L.turnStart || G.s);
    const ts = turnSetup(G.s, G.turn, G.dice[0], G.dice[1]); G.remaining = ts.rem; G.required = ts.req;
    if (G.turn === 0) autoSelectBar();
    if (prevVersion !== game.version && G.turn === 0) { rollAnim(); }
  } else if (L.phase === 'matchover') {
    G.phase = 'over';
    const lg = L.lastGame || { winner: L.matchWinner, points: 0, type: 1 };
    G.result = { winner: L.matchWinner, points: lg.points, type: lg.type, match: true };
  } else G.phase = L.phase;
  vis = buildVis(G.s); layoutAll(!animate);
  render();
  if (L.phase === 'offer' && L.offerFrom === 1) { SFX.cube(); buzz(40); }
  syncOnlineHistory();
  if (L.phase === 'matchover') { finishOnlineMatch(); }
}
function gameFinishedToast(lg, L) {
  const nm = names();
  toast(`${nm[lg.winner]} ${lg.winner === 0 ? 'win' : 'wins'} game ${lg.gameNo} (+${lg.points}). ${L.score[0]}–${L.score[1]}`);
  if (lg.winner === 0) SFX.win();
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
  } finally { ONLINE.busy = false; render(); }
}
async function resyncOnline() {
  if (!ONLINE) return;
  const { data } = await SB.from('games').select('*').eq('id', ONLINE.game.id).single();
  if (data && data.version !== ONLINE.version) applyServer(data, false);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) resyncOnline(); });

// ----- reviews, verification and finishing online matches -----
async function syncOnlineHistory() {
  const { data: evs } = await SB.from('game_events').select('seq,type,player,payload').eq('game_id', ONLINE.game.id).gt('seq', ONLINE.evSeq).order('seq');
  if (!evs || !evs.length) return;
  ONLINE.evSeq = evs[evs.length - 1].seq;
  ONLINE.events = (ONLINE.events || []).concat(evs);
  const me = ONLINE.me, mp = p => me === 1 ? 1 - p : p, ms = s => me === 1 ? mirS(s) : s;
  let cur = null;
  for (const e of ONLINE.events) {
    if (e.type === 'gamestart') cur = { gameNo: e.payload.gameNo, rec: [] };
    else if (!cur) continue;
    else if (e.type === 'turn') cur.rec.push({ t: 'turn', p: mp(e.player), s0: ms(e.payload.s0), dice: e.payload.dice, cube: { v: e.payload.cube.v, o: mp(e.payload.cube.o) }, couldDouble: e.payload.couldDouble, opening: e.payload.opening, s1: ms(e.payload.s1) });
    else if (e.type === 'double' || e.type === 'take' || e.type === 'drop') cur.rec.push({ t: e.type, p: mp(e.player), s0: ms(e.payload.s0), cube: { v: e.payload.cube.v, o: mp(e.payload.cube.o) } });
    else if (e.type === 'skip') cur.rec.push({ t: 'skip', p: mp(e.player) });
    else if (e.type === 'gameover') {
      const id = 'o-' + ONLINE.game.id + '-' + cur.gameNo;
      if (!HIST.some(h => h.id === id)) {
        const lg = e.payload;
        HIST.push({ id, date: Date.now(), mode: 'online', level: ONLINE.game.rated ? 'rated' : 'casual', names: ['You', ONLINE.opp.display_name], result: { winner: mp(lg.winner), points: lg.points, type: lg.type }, rec: cur.rec, an: null, sum: null, cube: lg.cube });
        storeHistory();
        analyzeEntry(HIST[HIST.length - 1]).catch(() => { });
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
  await syncOnlineHistory();
  ONLINE.verify = await verifyDice(ONLINE.game, ONLINE.events || []);
  const { data: me } = await SB.from('profiles').select('*').eq('id', ME.id).single();
  if (me) { ONLINE.ratingChange = Number(me.rating) - Number(MYPROF.rating); MYPROF = me; }
  if (ONLINE.L.matchWinner === 0) SFX.win();
  render();
}
async function onlineRematch() {
  if (!ONLINE) return;
  const g = ONLINE.game, opp = ONLINE.opp;
  await sendChallenge(opp, g.match_to, g.rated);
}
async function resignOnline() {
  if (!ONLINE || ONLINE.game.status !== 'active') return;
  const multi = ONLINE.game.match_to > 1;
  const v = await modal('Resign?', `<p>${multi ? 'Resign just this game (your opponent scores the cube value) or the whole match?' : 'Your opponent wins this game at the current cube value.'}</p>`,
    [{ label: 'Cancel', v: 0 }, ...(multi ? [{ label: 'Resign match', v: 2 }] : []), { label: multi ? 'Resign game' : 'Resign', v: 1, cls: 'primary' }]);
  if (v) onlineAct('resign', { match: v === 2 });
}
function leaveOnline() {
  if (NET.gameSub) { SB.removeChannel(NET.gameSub); NET.gameSub = null; }
  ONLINE = null; settings.mode = 'ai';
}
async function findActiveGame() {
  if (!ME || !MYPROF || ONLINE) return null;
  const { data } = await SB.from('games').select('id,white,black,updated_at').eq('status', 'active').or(`white.eq.${ME.id},black.eq.${ME.id}`).order('updated_at', { ascending: false }).limit(1);
  return data && data[0];
}
