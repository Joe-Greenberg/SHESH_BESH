// ---------- home screen install guide + push notifications ----------
const PUSH_KEY = 'BJk76SrAKLyc2bwDjBAZ8xoBJrd_TimGTajWwXT4cWBwbvKcnJqsMvrUHxvJ6uc0Q_P-A4SZkr83dSJDXZuBTAY'; // public key
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);
const isStandalone = () => !!((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone);
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushOn = false;

// 'on' | 'off' | 'denied' | 'install' (iPhone needs the home screen app first) | 'unsupported'
function pushState() {
  if (isIOS() && !isStandalone()) return 'install';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return pushOn && Notification.permission === 'granted' ? 'on' : 'off';
}
async function refreshPushState() {
  if (!pushSupported() || !SB || !ME) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') { pushOn = true; await saveSub(sub); }
    else pushOn = false;
  } catch (e) { }
}
function b64uToBytes(s) { const p = '='.repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); }
async function saveSub(sub) {
  const j = sub.toJSON();
  await SB.rpc('save_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
}
async function enablePush() {
  const st = pushState();
  if (st === 'install') { openGuide(true); return false; }
  if (st === 'unsupported') { toast('This browser can\'t show notifications'); return false; }
  if (!ME || !MYPROF) { toast('Sign in first'); return false; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast(perm === 'denied' ? 'Notifications are blocked. See the steps to turn them back on.' : 'Notifications not turned on'); if (perm === 'denied') openGuide(true, 'blocked'); return false; }
  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) reg = await navigator.serviceWorker.register('sw.js');
    reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(PUSH_KEY) });
    await saveSub(sub);
    pushOn = true;
    SB.functions.invoke('push', { body: { type: 'test' } });
    toast('Notifications on');
    return true;
  } catch (e) { toast('Couldn\'t turn on notifications here'); return false; }
}
async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
    if (sub) { await SB.rpc('remove_push', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
  } catch (e) { }
  pushOn = false; toast('Notifications off');
}
// tell the other player about something you just did (the server checks it really happened)
// skip it when that person has the app open on screen right now: they already see it in the app
function notifyPush(type, data, toUser) {
  try {
    if (!SB || !ME || !MYPROF) return;
    if (toUser && NET.presMeta[toUser] && NET.presMeta[toUser].visible) return;
    SB.functions.invoke('push', { body: { type, ...(data || {}) } }).catch(() => { });
  } catch (e) { }
}

// open a game from a notification tap (?game=ID, a message from the service worker, or the note it leaves in the cache)
function openFromUrl(u) {
  try {
    const g = new URL(u, location.href).searchParams.get('game');
    if (g) { try { sessionStorage.setItem('bg-open-game', g); } catch (e) { } openPendingGame(); }
    else if (/#lobby/.test(u)) go('lobby');
  } catch (e) { }
}
function openPendingGame() {
  let g = null; try { g = sessionStorage.getItem('bg-open-game'); } catch (e) { }
  if (!g || !ME || !MYPROF || !SB) return;
  try { sessionStorage.removeItem('bg-open-game'); } catch (e) { }
  if (ONLINE && ONLINE.game.id === g && CUR === 'game') return;
  openOnlineGame(g);
}
async function checkTapped() {
  try {
    if (!('caches' in window)) return;
    const c = await caches.open('shesh-open'), r = await c.match('/__open');
    if (!r) return;
    const n = await r.json(); await c.delete('/__open');
    if (Date.now() - n.at < 120000) openFromUrl(n.url);
  } catch (e) { }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'open') { caches.open('shesh-open').then(c => c.delete('/__open')).catch(() => { }); openFromUrl(e.data.url); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkTapped(); });

// ----- the guide -----
const GKEY = 'bg-guide-off';
const ICO_SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const ICO_DOTS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
function guideSteps(os) {
  const installed = isStandalone(), st = pushState();
  const step = (n, html, done) => `<li class="${done ? 'done' : ''}"><span class="gn">${done ? '✓' : n}</span><span>${html}</span></li>`;
  if (os === 'ios') return `<ol class="gsteps">
      ${step(1, `Open this page in <b>Safari</b> (other iPhone browsers can't install it).`, installed)}
      ${step(2, `Tap the <b>Share</b> button ${ICO_SHARE} at the bottom of the screen (top right on iPad).`, installed)}
      ${step(3, `Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.`, installed)}
      ${step(4, `Open <b>Shesh Besh</b> from your home screen.`, installed)}
      ${step(5, `Tap <b>Turn on notifications</b> below and choose <b>Allow</b>.`, st === 'on')}
    </ol><p class="mnote">iPhone only allows notifications for apps added to the home screen (iOS 16.4 or newer).</p>`;
  return `<ol class="gsteps">
      ${step(1, `Open this page in <b>Chrome</b>.`, installed)}
      ${step(2, `Tap the menu ${ICO_DOTS} at the top right.`, installed)}
      ${step(3, `Tap <b>Install app</b> (or <b>Add to Home screen</b>), then <b>Install</b>.`, installed)}
      ${step(4, `Open <b>Shesh Besh</b> from your home screen or app drawer.`, installed)}
      ${step(5, `Tap <b>Turn on notifications</b> below and choose <b>Allow</b>.`, st === 'on')}
    </ol>`;
}
function blockedHelp(os) {
  return os === 'ios'
    ? `<p class="mnote"><b>Blocked notifications earlier?</b> Open iPhone <b>Settings → Notifications → Shesh Besh</b> and turn on <b>Allow Notifications</b>.</p>`
    : `<p class="mnote"><b>Blocked notifications earlier?</b> Long-press the Shesh Besh icon → <b>App info → Notifications</b> and turn them on. In Chrome: tap the lock next to the address → <b>Permissions → Notifications → Allow</b>.</p>`;
}
function openGuide(fromSettings, focus) {
  let os = isIOS() ? 'ios' : 'android';
  const draw = () => {
    const st = pushState();
    $('mTitle').textContent = 'Get the full app';
    $('mBody').innerHTML = `<p>Add Shesh Besh to your home screen so it opens full screen like an app, and turn on notifications so you hear when a friend challenges you or it's your turn.</p>
      <div class="seg" id="gOS"><button data-v="ios" class="${os === 'ios' ? 'on' : ''}">iPhone</button><button data-v="android" class="${os === 'android' ? 'on' : ''}">Android</button></div>
      ${guideSteps(os)}
      ${st === 'on' ? '<p class="gok">Notifications are on.</p>' : ''}
      ${focus === 'blocked' || st === 'denied' ? blockedHelp(os) : `<details class="explain"><summary>Turned them off by mistake?</summary>${blockedHelp(os)}</details>`}`;
    const btns = [];
    if (!fromSettings) btns.push({ label: 'Don\'t remind me again', v: 'never' });
    btns.push({ label: fromSettings ? 'Close' : 'Later', v: 'later' });
    if (st === 'off' || st === 'denied') btns.push({ label: 'Turn on notifications', v: 'push', cls: 'primary' });
    $('mBtns').innerHTML = btns.map((b, i) => `<button class="b ${b.cls || ''}" data-i="${i}">${b.label}</button>`).join('');
    $('gOS').onclick = e => { const v = e.target.dataset.v; if (v && v !== os) { os = v; draw(); } };
    $('mBtns').onclick = async e => {
      const t = e.target.closest('[data-i]'); if (!t) return;
      const v = btns[+t.dataset.i].v;
      if (v === 'push') { await enablePush(); draw(); return; }
      $('modalWrap').classList.remove('open');
      if (v === 'never') { try { localStorage.setItem(GKEY, '1'); } catch (er) { } toast('You can find this any time in Profile → App & notifications'); }
      if (CUR === 'profile') renderProfileScreen();
    };
  };
  draw();
  $('modalWrap').classList.add('open');
}
let guideShown = false;
async function maybeShowGuide() {
  if (guideShown) return;
  try { if (localStorage.getItem(GKEY)) return; } catch (e) { }
  await refreshPushState();
  const st = pushState();
  if (isStandalone() && (st === 'on' || st === 'unsupported')) return;
  if (!isIOS() && !isAndroid() && st !== 'off') return; // desktop: only offer notifications
  guideShown = true;
  setTimeout(() => { if (!$('modalWrap').classList.contains('open')) openGuide(false); else guideShown = false; }, 1200);
}
function appSettingsHTML() {
  const st = pushState();
  const label = { on: 'On', off: 'Off', denied: 'Blocked in your phone settings', install: 'Add to home screen first', unsupported: 'Not available in this browser' }[st];
  return `<div class="sect"><h3>App &amp; notifications</h3><div class="card">
    <div class="srow2"><span>Installed on home screen</span><b>${isStandalone() ? 'Yes' : 'No'}</b></div>
    <div class="srow2"><span>Notifications</span><b>${label}</b></div>
    <button class="listBtn" id="sGuide"><span>How to add to home screen &amp; turn on notifications</span>${icon('chev', 18)}</button>
    ${st === 'off' ? `<button class="listBtn" id="sPushOn"><span>Turn on notifications</span>${icon('chev', 18)}</button>` : ''}
    ${st === 'on' ? `<button class="listBtn" id="sPushTest"><span>Send a test notification</span></button><button class="listBtn" id="sPushOff"><span>Turn off notifications on this device</span></button>` : ''}
  </div></div>`;
}
function bindAppSettings() {
  const on = (id, f) => { if ($(id)) $(id).onclick = f; };
  on('sGuide', () => openGuide(true));
  on('sPushOn', async () => { await enablePush(); renderProfileScreen(); });
  on('sPushTest', () => { SB.functions.invoke('push', { body: { type: 'test' } }); toast('Test sent'); });
  on('sPushOff', async () => { await disablePush(); renderProfileScreen(); });
}
