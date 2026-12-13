// Sends web push notifications. Players call it right after an action; it checks the action really happened
// and that the caller was part of it, then notifies the other person. Signing keys live in the server-only
// server_settings table (vapid_public, vapid_private, vapid_subject).
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
let vapidReady: Promise<void> | null = null;
function vapid() {
  return vapidReady ||= (async () => {
    const { data } = await admin.from('server_settings').select('name,value').in('name', ['vapid_public', 'vapid_private', 'vapid_subject']);
    const v: Record<string, string> = Object.fromEntries((data || []).map((r: any) => [r.name, r.value]));
    webpush.setVapidDetails(v.vapid_subject || 'mailto:admin@example.com', v.vapid_public, v.vapid_private);
  })();
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Note = { title: string; body: string; url?: string; tag?: string };

async function sendTo(userIds: string[], note: Note) {
  if (!userIds.length) return 0;
  await vapid();
  const { data: subs } = await admin.from('push_subscriptions').select('endpoint,p256dh,auth,user_id').in('user_id', userIds);
  let sent = 0;
  await Promise.all((subs || []).map(async (s: any) => {
    try {
      const d = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), { TTL: 3600, urgency: 'high' });
      const r = await fetch(d.endpoint, { method: d.method, headers: d.headers as Record<string, string>, body: d.body });
      if (r.status === 404 || r.status === 410) await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      else if (r.ok) { sent++; await admin.from('push_subscriptions').update({ last_ok: new Date().toISOString() }).eq('endpoint', s.endpoint); }
      else console.error('push failed', r.status, await r.text());
    } catch (e) { console.error('push error', e); }
  }));
  return sent;
}
const lenTxt = (n: number) => n ? `a ${n}-point match` : 'a game';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: 'Not signed in' }, 401);
    const me = user.id, b = await req.json();
    const { data: prof } = await admin.from('profiles').select('display_name').eq('id', me).maybeSingle();
    if (!prof) return json({ error: 'Not a member' }, 403);
    const my = prof.display_name;

    if (b.type === 'test') return json({ sent: await sendTo([me], { title: 'Notifications are on', body: 'You\'ll hear about challenges, your turn and messages.', tag: 'test' }) });

    if (b.type === 'turn') {
      const { data: g } = await admin.from('games').select('id,white,black,state,status').eq('id', b.game_id).maybeSingle();
      if (!g || (me !== g.white && me !== g.black)) return json({ sent: 0 });
      const p = me === g.white ? 0 : 1, opp = p === 0 ? g.black : g.white, st = g.state || {};
      let body = '';
      if (g.status === 'finished') body = st.matchWinner === p ? `${my} won the match ${st.score[p]}–${st.score[1 - p]}.` : `You won the match vs ${my}!`;
      else if (st.phase === 'offer' && st.offerFrom === p) body = `${my} doubles to ${st.cube.v * 2}. Take or drop?`;
      else if ((st.phase === 'preroll' || st.phase === 'moving') && st.turn === 1 - p) body = `Your turn vs ${my}.`;
      if (!body) return json({ sent: 0 });
      if (g.status !== 'finished') {
        // only nudge someone who has stepped away: skip if they made a move in the last 45 seconds,
        // and send at most one turn alert per game every 10 minutes
        const { data: lastOpp } = await admin.from('game_events').select('created_at').eq('game_id', g.id).eq('player', 1 - p).order('seq', { ascending: false }).limit(1).maybeSingle();
        if (lastOpp && Date.now() - new Date(lastOpp.created_at).getTime() < 45000) return json({ sent: 0, reason: 'active' });
        const tag = 'turn-' + g.id;
        const { data: logRow } = await admin.from('push_log').select('sent_at').eq('user_id', opp).eq('tag', tag).maybeSingle();
        if (logRow && Date.now() - new Date(logRow.sent_at).getTime() < 600000) return json({ sent: 0, reason: 'recent' });
        await admin.from('push_log').upsert({ user_id: opp, tag, sent_at: new Date().toISOString() });
      }
      return json({ sent: await sendTo([opp], { title: 'Shesh Besh', body, url: `/?game=${g.id}`, tag: 'g-' + g.id }) });
    }
    if (b.type === 'challenge') {
      const { data: c } = await admin.from('challenges').select('to_user,from_user,match_to,status').eq('id', b.challenge_id).maybeSingle();
      if (!c || c.from_user !== me || c.status !== 'pending') return json({ sent: 0 });
      return json({ sent: await sendTo([c.to_user], { title: `${my} challenges you`, body: `${lenTxt(c.match_to)[0].toUpperCase()}${lenTxt(c.match_to).slice(1)}. Open the app within 15 minutes to accept.`, url: '/#lobby', tag: 'challenge' }) });
    }
    if (b.type === 'accepted') {
      const { data: c } = await admin.from('challenges').select('to_user,from_user,status,game_id').eq('id', b.challenge_id).maybeSingle();
      if (!c || c.to_user !== me || c.status !== 'accepted' || !c.game_id) return json({ sent: 0 });
      return json({ sent: await sendTo([c.from_user], { title: 'Challenge accepted', body: `${my} accepted. Your match is starting.`, url: `/?game=${c.game_id}`, tag: 'g-' + c.game_id }) });
    }
    if (b.type === 'declined') {
      const { data: c } = await admin.from('challenges').select('to_user,from_user,status').eq('id', b.challenge_id).maybeSingle();
      if (!c || c.to_user !== me || c.status !== 'declined') return json({ sent: 0 });
      return json({ sent: await sendTo([c.from_user], { title: 'Challenge declined', body: `${my} can't play right now.`, url: '/#lobby', tag: 'challenge' }) });
    }
    if (b.type === 'friend') {
      const other = String(b.user_id || '');
      const { data: f } = await admin.from('friendships').select('status,requested_by').eq('a', me < other ? me : other).eq('b', me < other ? other : me).maybeSingle();
      if (!f) return json({ sent: 0 });
      if (f.status === 'pending' && f.requested_by === me) return json({ sent: await sendTo([other], { title: 'Friend request', body: `${my} wants to be friends.`, url: '/#lobby', tag: 'friend-' + me }) });
      if (f.status === 'accepted') return json({ sent: await sendTo([other], { title: 'New friend', body: `${my} accepted your friend request.`, url: '/#lobby', tag: 'friend-' + me }) });
      return json({ sent: 0 });
    }
    if (b.type === 'chat') {
      const { data: m } = await admin.from('game_messages').select('game_id,user_id,body,created_at').eq('id', b.message_id).maybeSingle();
      if (!m || m.user_id !== me || Date.now() - new Date(m.created_at).getTime() > 60000) return json({ sent: 0 });
      const { data: g } = await admin.from('games').select('white,black').eq('id', m.game_id).maybeSingle();
      if (!g) return json({ sent: 0 });
      const to = me === g.white ? g.black : g.white, ctag = 'chat-' + m.game_id;
      const { data: cl } = await admin.from('push_log').select('sent_at').eq('user_id', to).eq('tag', ctag).maybeSingle();
      if (cl && Date.now() - new Date(cl.sent_at).getTime() < 120000) return json({ sent: 0, reason: 'recent' });
      await admin.from('push_log').upsert({ user_id: to, tag: ctag, sent_at: new Date().toISOString() });
      return json({ sent: await sendTo([to], { title: my, body: m.body.slice(0, 120), url: `/?game=${m.game_id}`, tag: 'chat-' + m.game_id }) });
    }
    if (b.type === 'seat') {
      const { data: s } = await admin.from('open_seats').select('user_id,match_to,status,kind').eq('id', b.seat_id).maybeSingle();
      if (!s || s.user_id !== me || s.status !== 'open') return json({ sent: 0 });
      // at most one open-game alert per player every 10 minutes
      const { count } = await admin.from('open_seats').select('id', { count: 'exact', head: true }).eq('user_id', me).neq('id', b.seat_id).gt('created_at', new Date(Date.now() - 600000).toISOString());
      if ((count || 0) > 0) return json({ sent: 0 });
      // people active in the last 14 days, minus anyone with the app open right now (they see it in the app)
      const since = new Date(Date.now() - 14 * 864e5).toISOString();
      const { data: ppl } = await admin.from('profiles').select('id').eq('match_alerts', true).neq('id', me).gt('last_seen', since).lt('last_seen', new Date(Date.now() - 70000).toISOString()).limit(100);
      const { data: blocks } = await admin.from('friendships').select('a,b').eq('status', 'blocked').or(`a.eq.${me},b.eq.${me}`);
      const blocked = new Set((blocks || []).map((x: any) => x.a === me ? x.b : x.a));
      const ids = (ppl || []).map((x: any) => x.id).filter((id: string) => !blocked.has(id));
      return json({ sent: await sendTo(ids, { title: `${my} wants to play`, body: `${lenTxt(s.match_to)[0].toUpperCase()}${lenTxt(s.match_to).slice(1)} is open. First to tap Play joins.`, url: '/#lobby', tag: 'seat' }) });
    }
    return json({ error: 'Unknown type' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'Server error' }, 500);
  }
});
