// ---------- inbox: gifts, unlocks, badges, challenges, friends, rating changes, owner messages ----------
NET.inbox = { items: [], unread: 0, sub: null };
const INBOX_ICON = { item: '🎁', badge: '🏅', challenge: '⚔️', declined: '🙅', friend: '🤝', rating: '📈', owner: '📣' };
async function startInbox() {
  if (!SB || !ME || !MYPROF) return;
  if (NET.inbox.sub) SB.removeChannel(NET.inbox.sub);
  NET.inbox.sub = SB.channel('inbox-' + ME.id)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${ME.id}` }, e => {
      NET.inbox.items.unshift(e.new); NET.inbox.unread++; bellUpdate();
      if (CUR === 'inbox') renderInbox();
      else if (e.new.kind === 'owner' || e.new.kind === 'item' || e.new.kind === 'badge') banner(`<span>${INBOX_ICON[e.new.kind]} <b>${esc(e.new.title)}</b></span>`, 'View', () => go('inbox'));
    }).subscribe();
  await SB.rpc('sync_my_notices').catch(() => { });
  await loadInbox();
}
async function loadInbox() {
  const { data } = await SB.from('notifications').select('*').order('id', { ascending: false }).limit(60);
  NET.inbox.items = data || [];
  NET.inbox.unread = NET.inbox.items.filter(n => !n.read_at).length;
  bellUpdate();
  if (CUR === 'inbox') renderInbox();
}
function bellHTML() {
  if (!MYPROF) return '';
  const n = NET.inbox.unread;
  return `<button class="iconBtn bell" data-bell aria-label="Notifications${n ? ', ' + n + ' unread' : ''}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>${n ? `<i>${n > 9 ? '9+' : n}</i>` : ''}</button>`;
}
function bellUpdate() { document.querySelectorAll('[data-bell]').forEach(b => { b.outerHTML = bellHTML(); }); bindBells(); }
function bindBells() { document.querySelectorAll('[data-bell]').forEach(b => { b.onclick = () => go('inbox'); }); }
function renderInbox() {
  const items = NET.inbox.items;
  const when = t => { const m = (Date.now() - new Date(t)) / 60000; return m < 1 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
  $('inboxBody').innerHTML = `<div class="screenHead"><button class="iconBtn" id="inBack" aria-label="Back">${icon('back', 22)}</button><h2>Notifications</h2></div>
    ${!MYPROF ? '<div class="card"><p>Sign in to get notifications.</p></div>' : items.length ? `<div class="card flush">${items.map(n => `<button class="inRow${n.read_at ? '' : ' unread'}" data-n="${n.id}">
      <span class="inIc">${INBOX_ICON[n.kind] || '•'}</span>
      <span class="inTx"><b>${esc(n.title)}</b>${n.body ? `<small>${esc(n.body)}</small>` : ''}</span><span class="inT">${when(n.created_at)}</span></button>`).join('')}</div>`
      : '<div class="card center"><p class="mnote">Nothing yet. Gifts, new badges, challenges, friend requests and rating changes show up here.</p></div>'}`;
  $('inBack').onclick = () => history.length > 1 ? history.back() : go('home');
  $('inboxBody').onclick = e => {
    const r = e.target.closest('[data-n]'); if (!r) return;
    const n = items.find(x => String(x.id) === r.dataset.n); if (!n) return;
    if (n.kind === 'challenge' || n.kind === 'declined') { NET.tab = 'play'; go('lobby'); }
    else if (n.kind === 'friend') { NET.tab = 'friends'; go('lobby'); }
    else if (n.kind === 'item') { const it = n.data && n.data.item; openShop(it ? it.split(':')[0] : 'board'); }
    else if (n.kind === 'badge') go('profile');
    else if (n.kind === 'rating') openRankings();
  };
  if (NET.inbox.unread) { NET.inbox.unread = 0; for (const n of items) n.read_at = n.read_at || new Date().toISOString(); SB.rpc('mark_notifications_read').then(() => { }, () => { }); bellUpdate(); }
}
