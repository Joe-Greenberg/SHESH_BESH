// ---------- owner dashboard (admins only; the data comes from the admin_stats() database function) ----------
const ADM = { days: 30, data: null, sort: 'last_seen', people: null };
async function renderAdmin() {
  const body = $('adminBody');
  if (!MYPROF || !MYPROF.is_admin) { body.innerHTML = `<div class="screenHead"><h2>Owner dashboard</h2></div><p class="mnote">Admins only.</p>`; return; }
  body.innerHTML = `<div class="screenHead"><button class="iconBtn" id="adBack" aria-label="Back">${icon('back', 22)}</button><h2>Owner dashboard</h2><button class="iconBtn" id="adRefresh" aria-label="Refresh">↻</button></div>
    <div class="seg" id="adDays">${[7, 30, 90].map(d => `<button data-v="${d}" class="${ADM.days === d ? 'on' : ''}">${d} days</button>`).join('')}</div>
    <div id="adPeople">${ADM.people ? peopleHTML(ADM.people) : ''}</div>
    <div id="adMain">${ADM.data ? adminHTML(ADM.data) : '<div class="pwSpin"></div>'}</div>`;
  $('adBack').onclick = () => go('profile');
  $('adRefresh').onclick = () => { loadAdmin(); loadPeople(); };
  $('adDays').onclick = e => { const v = +e.target.dataset.v; if (v && v !== ADM.days) { ADM.days = v; ADM.data = null; renderAdmin(); loadAdmin(); } };
  bindAdmin(); bindPeople();
  setTimeout(loadPeople, 300);
  if (!ADM.data) loadAdmin();
}
async function loadAdmin() {
  const { data, error } = await SB.rpc('admin_stats', { p_days: ADM.days });
  if (error) { $('adMain').innerHTML = `<p class="mnote">${esc(error.message)}</p>`; return; }
  ADM.data = data;
  if (CUR === 'admin') { $('adMain').innerHTML = adminHTML(data); bindAdmin(); }
}
const fmtN = n => n === null || n === undefined ? '–' : Number(n).toLocaleString();
const ago = t => { if (!t) return '–'; const m = (Date.now() - new Date(t)) / 60000; return m < 2 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
function barChart(vals, labels, color, h) {
  h = h || 90;
  const max = Math.max(1, ...vals), n = vals.length, W = 320, bw = W / n;
  const bars = vals.map((v, i) => { const bh = v / max * (h - 18); return `<rect x="${i * bw + bw * 0.15}" y="${h - 14 - bh}" width="${bw * 0.7}" height="${Math.max(bh, v ? 2 : 0)}" rx="${Math.min(3, bw * 0.2)}" fill="${color}"><title>${labels[i]}: ${v}</title></rect>`; }).join('');
  const step = Math.ceil(n / 6);
  const ticks = labels.map((l, i) => i % step === 0 || i === n - 1 ? `<text x="${i * bw + bw / 2}" y="${h - 2}" text-anchor="middle">${l}</text>` : '').join('');
  return `<svg class="adChart" viewBox="0 0 ${W} ${h}" preserveAspectRatio="none"><text x="0" y="9" class="mx">${max}</text>${bars}${ticks}</svg>`;
}
function adminHTML(d) {
  const T = d.totals, daily = d.daily || [], lab = daily.map(x => x.d.slice(5).replace('-', '/'));
  const sum = k => daily.reduce((a, x) => a + (x[k] || 0), 0);
  const tile = (v, l, sub) => `<div class="adTile"><b>${v}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const ch = T.challenges || {}, chTotal = Object.values(ch).reduce((a, b) => a + b, 0);
  const seats = T.seats || {};
  const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';
  const chart = (title, k, color) => `<div class="card adCard"><div class="adCT"><b>${title}</b><span>${fmtN(sum(k))} in ${d.days}d</span></div>${barChart(daily.map(x => x[k] || 0), lab, color)}</div>`;
  const hours = d.hours || [], hourLab = hours.map((_, i) => (i % 12 || 12) + (i < 12 ? 'a' : 'p'));
  const ev = d.events || {};
  const evRows = Object.entries(ev).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="adRow"><span>${esc(k.replace(/_/g, ' '))}</span><b>${fmtN(v)}</b></div>`).join('') || '<p class="mnote">No app events yet. They start counting from this update.</p>';
  const ratings = d.ratings || [];
  const members = (d.members || []).slice().sort((a, b) => ADM.sort === 'last_seen' ? new Date(b.last_seen) - new Date(a.last_seen) : (b[ADM.sort] || 0) - (a[ADM.sort] || 0));
  const th = (k, l) => `<th data-sort="${k}" class="${ADM.sort === k ? 'on' : ''}">${l}</th>`;
  return `
  ${versionsHTML()}
  <div class="adGrid">
    ${tile(fmtN(T.members), 'Members', `${fmtN(T.online_now)} online now`)}
    ${tile(fmtN(T.active_1d), 'Active today', `${fmtN(T.active_7d)} this week`)}
    ${tile(pct(T.active_7d, T.members), 'Weekly active', `${fmtN(T.active_30d)} in 30d`)}
    ${tile(fmtN(T.matches_total), 'Online matches', `${fmtN(T.matches_live)} live now`)}
    ${tile(fmtN(T.games_played), 'Online games', `${T.avg_turns_per_game || '–'} turns each`)}
    ${tile(fmtN(T.vs_computer_games), 'Vs computer', 'games finished')}
    ${tile((T.avg_match_minutes || '–') + 'm', 'Avg match time', `avg length ${T.avg_match_len || '–'}`)}
    ${tile((T.rated_share ?? '–') + '%', 'Rated matches', '')}
    ${tile(fmtN(T.friendships), 'Friendships', `${fmtN(T.pending_requests)} pending`)}
    ${tile(fmtN(T.invite_joins), 'Joined by invite', `${fmtN(T.invites_created)} links made`)}
    ${tile(fmtN(T.chat_messages), 'Chat messages', '')}
    ${tile(fmtN(T.reviews_opened), 'Reviews opened', '')}
  </div>
  ${chart('Active members', 'active', '#4ade80')}
  ${chart('New members', 'signups', '#f0c35a')}
  ${chart('Online matches started', 'matches', '#60a5fa')}
  ${chart('Online games finished', 'games', '#a78bfa')}
  ${chart('Games vs computer', 'ai_games', '#f472b6')}
  ${chart('App opens', 'opens', '#94a3b8')}
  <div class="card adCard"><div class="adCT"><b>When people play</b><span>turns by hour, New York time, last 30d</span></div>${barChart(hours, hourLab, '#f0c35a')}</div>
  <div class="card adCard"><div class="adCT"><b>Matchmaking</b></div>
    <div class="adRow"><span>Challenges sent</span><b>${fmtN(chTotal)}</b></div>
    <div class="adRow"><span>Accepted</span><b>${fmtN(ch.accepted || 0)} · ${pct(ch.accepted || 0, chTotal)}</b></div>
    <div class="adRow"><span>Declined</span><b>${fmtN(ch.declined || 0)}</b></div>
    <div class="adRow"><span>Cancelled / expired</span><b>${fmtN((ch.cancelled || 0) + (ch.expired || 0))}</b></div>
    <div class="adRow"><span>Open games posted</span><b>${fmtN(seats.posted || 0)} · ${pct(seats.filled || 0, seats.posted)} filled</b></div>
    <div class="adRow"><span>Quick match searches</span><b>${fmtN(seats.quick || 0)} · ${pct(seats.quick_filled || 0, seats.quick)} matched</b></div>
    <div class="adRow"><span>Stuck matches (idle 15m+)</span><b>${fmtN(T.matches_stale)}</b></div>
  </div>
  <div class="card adCard"><div class="adCT"><b>Settings</b></div>
    <div class="adRow"><span>Private profiles</span><b>${fmtN(T.private_members)}</b></div>
    <div class="adRow"><span>Game alerts turned off</span><b>${fmtN(T.alerts_off)}</b></div>
  </div>
  <div class="card adCard"><div class="adCT"><b>Feature use</b><span>last ${d.days}d</span></div>${evRows}</div>
  ${ratings.length ? `<div class="card adCard"><div class="adCT"><b>Ratings</b><span>ranked players</span></div>${barChart(ratings.map(r => r.n), ratings.map(r => r.b), '#4ade80')}</div>` : ''}
  <div class="card adCard flushX"><div class="adCT"><b>Members</b><span>tap a column to sort</span></div>
    <div class="adTable"><table><thead><tr><th>Player</th>${th('last_seen', 'Seen')}${th('matches', 'Online')}${th('ai_games', 'Vs AI')}${th('opens', 'Opens')}${th('rating', 'Rating')}${th('friends', 'Friends')}<th>Invited by</th><th>Joined</th></tr></thead><tbody>
    ${members.map(m => `<tr><td><b>${esc(m.name)}</b><small>@${esc(m.username)}${m.private ? ' · private' : ''}</small></td><td>${ago(m.last_seen)}</td><td>${m.matches}</td><td>${m.ai_games}</td><td>${m.opens}</td><td>${m.rated ? m.rating : '–'}</td><td>${m.friends}</td><td>${m.invited_by ? '@' + esc(m.invited_by) : 'founder'}</td><td>${new Date(m.joined).toLocaleDateString()}</td></tr>`).join('')}
    </tbody></table></div></div>
  <p class="mnote">Updated ${new Date(d.generated_at).toLocaleTimeString()}. Only admin accounts can load this.</p>`;
}
function bindAdmin() {
  const t = document.querySelector('.adTable thead');
  if (t) t.onclick = e => { const k = e.target.dataset.sort; if (k) { ADM.sort = k; $('adMain').innerHTML = adminHTML(ADM.data); bindAdmin(); } };
}

// ----- people & invites: who invited whom, remove access, invite switches -----
async function loadPeople() {
  let data, error;
  for (let i = 0; i < 4; i++) {  // iPhone sometimes drops one of two requests sent together; try again
    ({ data, error } = await SB.rpc('owner_roster'));
    if (!error && typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { error = { message: 'Bad reply' }; } }
    if (!error || !/load failed|fetch|network/i.test(error.message || '')) break;
    await new Promise(r => setTimeout(r, 700 * (i + 1)));
  }
  if (error) { if ($('adPeople')) $('adPeople').innerHTML = `<div class="card adCard"><div class="adCT"><b>People</b></div><p class="mnote">Couldn't load people: ${esc(error.message || 'unknown error')}. Tap ↻ to try again.</p></div>`; return; }
  ADM.people = data;
  if (CUR === 'admin' && $('adPeople')) { $('adPeople').innerHTML = peopleHTML(data); bindPeople(); }
}
function peopleHTML(P) {
  const tag = (t, cls) => `<span class="ptag ${cls || ''}">${t}</span>`;
  const mem = P.members.map(m => `<div class="pRow" data-mid="${m.id}"><div class="pMain"><b>${esc(m.name)}</b><small>@${esc(m.username)} · ${m.invited_by ? 'invited by @' + esc(m.invited_by) : 'founder'}${m.invited.length ? ` · invited ${m.invited.length}: ${m.invited.map(u => '@' + esc(u)).join(', ')}` : ''}</small></div>
      <div class="pTags">${m.admin ? tag('admin', 'gold') : ''}${m.banned ? tag('removed', 'red') : ''}${!m.can_invite && !m.banned ? tag('no invites') : ''}</div>
      ${m.admin ? '' : `<button class="b small" data-manage="${m.id}">Manage</button>`}</div>`).join('');
  const links = P.links.map(l => `<div class="pRow"><div class="pMain"><b class="mono">${esc(l.code)}</b><small>${l.by ? '@' + esc(l.by) : 'founder code'} · ${l.uses}/${l.max} used · ${l.disabled ? 'turned off' : l.usable ? 'expires ' + new Date(l.expires).toLocaleDateString() : 'not usable'}</small></div>
      ${l.by ? `<button class="b small" data-link="${esc(l.code)}" data-off="${l.disabled ? 0 : 1}">${l.disabled ? 'Turn on' : 'Turn off'}</button>` : ''}</div>`).join('') || '<p class="mnote">No invite links yet.</p>';
  return `<div class="card adCard"><div class="adCT"><b>Invites</b></div>
      <label class="toggle"><input type="checkbox" id="adInv" ${P.invites_enabled ? 'checked' : ''}><span></span>Members can invite people</label>
      <p class="mnote">Off: nobody can join with any invite link, yours included, and members can't make new links. Turn it back on any time.</p></div>
    <div class="card adCard"><div class="adCT"><b>People</b><span>${P.members.length} accounts</span></div>${mem}</div>
    <div class="card adCard"><div class="adCT"><b>Invite links</b></div>${links}</div>`;
}
function bindPeople() {
  const box = $('adPeople'); if (!box) return;
  if ($('adInv')) $('adInv').onchange = async e => {
    const { error } = await SB.rpc('admin_set_invites', { p_enabled: e.target.checked });
    toast(error ? 'Couldn\'t change it' : e.target.checked ? 'Invites on' : 'Invites off'); loadPeople();
  };
  box.onclick = async e => {
    const l = e.target.closest('[data-link]');
    if (l) { await SB.rpc('admin_disable_invite', { p_code: l.dataset.link, p_disabled: l.dataset.off === '1' }); loadPeople(); return; }
    const m = e.target.closest('[data-manage]'); if (!m) return;
    const p = ADM.people.members.find(x => x.id === m.dataset.manage); if (!p) return;
    const { data: reason } = await SB.rpc('admin_get_ban', { p_user: p.id });
    const defMsg = 'Unauthorized invite to the system. To be taken off this temporary ban, talk to the owner in the Shesh Besh WhatsApp group.';
    setTimeout(() => {
      const t = $('tbOn'), m = $('tbMsg'), s = $('tbSave'); if (!t) return;
      const save = async on => {
        const { error } = await SB.rpc('admin_temp_ban', { p_user: p.id, p_on: on, p_reason: m.value });
        toast(error ? error.message : on ? 'Banned' : 'Ban lifted'); if (error) t.checked = !on; else { p.banned = on; loadPeople(); }
      };
      t.onchange = () => save(t.checked);
      s.onclick = () => save(t.checked);
    }, 0);
    const btns = [{ label: 'Close', v: 0 }];
    btns.push({ label: p.can_invite ? 'Turn off their invites' : 'Allow their invites', v: 'inv' });
    btns.push({ label: p.banned ? 'Restore access' : 'Remove access', v: 'ban', cls: 'primary' });
    const v = await modal(p.name, `<p>@${esc(p.username)} · joined ${new Date(p.joined).toLocaleDateString()} · last seen ${ago(p.last_seen) === 'now' ? 'just now' : ago(p.last_seen) + ' ago'}</p>
      <p>${p.invited_by ? 'Invited by @' + esc(p.invited_by) : 'Founder account'}. ${p.invited.length ? 'They invited ' + p.invited.map(u => '@' + esc(u)).join(', ') + '.' : 'They haven\'t invited anyone.'}</p>
      <div class="tbBox"><label class="toggle"><input type="checkbox" id="tbOn" ${p.banned ? 'checked' : ''}><span></span><b>Temporary ban</b></label>
      <textarea id="tbMsg" rows="3" placeholder="Message they'll see">${esc(reason || defMsg)}</textarea>
      <div class="tbRow"><small>They stay signed in but only see a lock screen with this message. Flip it off and they're back in right away.</small><button class="b small" id="tbSave">Save message</button></div></div>
      <p class="mnote"><b>Remove access</b> signs them out, blocks sign-in, cancels their open games and challenges, turns off their invite links and hides them from the player list. Their past matches and ratings stay. You can restore them any time.</p>`, btns);
    if (v === 'inv') { const { error } = await SB.rpc('admin_set_member', { p_user: p.id, p_banned: null, p_can_invite: !p.can_invite }); toast(error ? error.message : 'Saved'); loadPeople(); }
    if (v === 'ban') {
      if (!p.banned && !await modal('Remove access?', `<p>Remove @${esc(p.username)} from online play?</p>`, [{ label: 'Cancel', v: false }, { label: 'Remove', v: true, cls: 'primary' }])) return;
      const { error } = await SB.rpc('admin_set_member', { p_user: p.id, p_banned: !p.banned, p_can_invite: null });
      toast(error ? error.message : p.banned ? 'Access restored' : 'Access removed'); loadPeople();
    }
  };
}

// who has the app open right now, and whether they're on the latest version
function versionsHTML() {
  const ids = Object.keys(NET.presMeta || {});
  if (!ids.length) return '';
  const rows = ids.map(id => { const m = NET.presMeta[id], p = NET.profiles[id];
    const cur = m.build === APP_BUILD;
    return `<div class="frow"><span class="fname"><b>${esc(p ? p.display_name : id === ME.id ? 'You' : 'Player')}</b><small>${m.build ? 'version ' + esc(m.build.slice(0, 6)) : 'old version (before auto-update)'}</small></span><span class="st ${cur ? 'on' : 'play'}">${cur ? 'Up to date' : 'Out of date'}</span></div>`; }).join('');
  return `<div class="sect"><h3>Online now · app versions</h3><div class="card flush">${rows}</div><p class="mnote">Everyone on the auto-updating version gets new releases on their own within a few minutes (after any game in progress).</p></div>`;
}
