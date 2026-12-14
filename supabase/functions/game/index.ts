import { createClient } from 'npm:@supabase/supabase-js@2';
import { fairDice, sha256Hex, newMatchState, startGame, act, ratingDelta, GameError } from './logic.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
class HttpError extends Error { constructor(public status: number, msg: string, public extra: Record<string, unknown> = {}) { super(msg); } }
const PUBLIC_COLS = 'id,white,black,match_to,rated,clock,variant,status,state,version,seed_hash,client_seeds,server_seed,winner,result,created_at,updated_at';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    // verify the sign-in token locally (signing keys are cached), instead of a round trip to the auth server
    const { data: claims, error } = await admin.auth.getClaims(jwt);
    const user = claims && claims.claims && claims.claims.sub ? { id: claims.claims.sub as string } : null;
    if (error || !user) throw new HttpError(401, 'Not signed in');
    const body = await req.json();
    if (body.action === 'accept') return json(await accept(user.id, body));
    if (body.action === 'post_seat') return json(await postSeat(user.id, body));
    if (body.action === 'take_seat') return json(await takeSeat(user.id, body));
    return json(await play(user.id, body));
  } catch (e) {
    if (e instanceof GameError) return json({ error: e.message }, 400);
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: 'Server error' }, 500);
  }
});

function validSeed(s: unknown) { return typeof s === 'string' && s.length >= 8 && s.length <= 128; }

function eventRows(gameId: string, st: any, events: any[]) {
  st.seq = st.seq || 0;
  return events.map(e => ({ game_id: gameId, seq: ++st.seq, type: e.type, player: e.player ?? null, payload: e.payload ?? null }));
}

async function createGame(white: string, black: string, matchTo: number, rated: boolean, clock: boolean, seedHash: string, serverSeed: string, seeds: string[], variant = 'standard') {
  const gameId = crypto.randomUUID();
  const st: any = newMatchState(matchTo, variant);
  const events: any[] = [];
  await startGame(st, { roll: () => fairDice(serverSeed, gameId, seeds, st.rollN++), events });
  const rows = eventRows(gameId, st, events);
  const { data: game, error } = await admin.from('games').insert({
    id: gameId, white, black, match_to: matchTo, rated, clock, variant, state: st, version: 1, seed_hash: seedHash, client_seeds: seeds,
  }).select(PUBLIC_COLS).single();
  if (error) throw error;
  await admin.from('game_secrets').insert({ game_id: gameId, server_seed: serverSeed });
  if (rows.length) await admin.from('game_events').insert(rows);
  return game;
}

async function accept(uid: string, body: any) {
  if (!validSeed(body.seed)) throw new HttpError(400, 'Invalid seed');
  if (!await isMember(uid)) throw new HttpError(403, 'Not a member');
  const { data: ch } = await admin.from('challenges').update({ status: 'accepted' })
    .eq('id', body.challenge_id).eq('to_user', uid).eq('status', 'pending').gt('expires_at', new Date().toISOString())
    .select().maybeSingle();
  if (!ch) throw new HttpError(409, 'This challenge is no longer available');
  const { data: sec } = await admin.from('challenge_secrets').select('server_seed').eq('challenge_id', ch.id).single();
  const game = await createGame(ch.from_user, ch.to_user, ch.match_to, ch.rated, ch.clock, ch.seed_hash, sec!.server_seed, [ch.from_seed, body.seed], ch.variant || 'standard');
  await admin.from('challenges').update({ game_id: game.id }).eq('id', ch.id);
  await admin.from('open_seats').update({ status: 'cancelled' }).in('user_id', [ch.from_user, ch.to_user]).eq('status', 'open');
  return { game };
}

const LENGTHS = [0, 1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25];
async function gameFromSeat(seat: any, uid: string, seed: string) {
  const { data: sec } = await admin.from('seat_secrets').select('server_seed').eq('seat_id', seat.id).single();
  const game = await createGame(seat.user_id, uid, seat.match_to, seat.rated, false, seat.seed_hash, sec!.server_seed, [seat.from_seed, seed]);
  await admin.from('open_seats').update({ game_id: game.id }).eq('id', seat.id);
  await admin.from('open_seats').update({ status: 'cancelled' }).eq('user_id', uid).eq('status', 'open');
  await admin.from('challenges').update({ status: 'cancelled' }).in('from_user', [uid, seat.user_id]).eq('status', 'pending');
  return game;
}
async function isMember(uid: string) {
  const { data } = await admin.from('profiles').select('id').eq('id', uid).eq('banned', false).maybeSingle();
  return !!data;
}

// post an open game to the lobby, or quick match: join the closest-rated waiting player, else wait
async function postSeat(uid: string, body: any) {
  if (!validSeed(body.seed)) throw new HttpError(400, 'Invalid seed');
  if (!LENGTHS.includes(body.match_to)) throw new HttpError(400, 'Invalid match length');
  if (!await isMember(uid)) throw new HttpError(403, 'Not a member');
  const kind = body.kind === 'quick' ? 'quick' : 'open';
  const rated = body.rated !== false;
  if (kind === 'quick') {
    const { data: seat } = await admin.rpc('claim_quick', { p_user: uid, p_match: body.match_to });
    if (seat && seat.id) return { game: await gameFromSeat(seat, uid, body.seed) };
  }
  await admin.from('open_seats').update({ status: 'cancelled' }).eq('user_id', uid).eq('status', 'open');
  const secret = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
  const minutes = kind === 'quick' ? 3 : 15;
  const { data: seat, error } = await admin.from('open_seats').insert({
    user_id: uid, kind, match_to: body.match_to, rated, seed_hash: await sha256Hex(secret), from_seed: body.seed,
    expires_at: new Date(Date.now() + minutes * 60000).toISOString(),
  }).select().single();
  if (error) throw error;
  await admin.from('seat_secrets').insert({ seat_id: seat.id, server_seed: secret });
  return { seat };
}

async function takeSeat(uid: string, body: any) {
  if (!validSeed(body.seed)) throw new HttpError(400, 'Invalid seed');
  if (!await isMember(uid)) throw new HttpError(403, 'Not a member');
  const { data: seat } = await admin.rpc('claim_seat', { p_seat: body.seat_id, p_user: uid });
  if (!seat || !seat.id) throw new HttpError(409, 'Someone else took that game, or it expired');
  return { game: await gameFromSeat(seat, uid, body.seed) };
}

async function play(uid: string, body: any) {
  const [{ data: game }, { data: sec }] = await Promise.all([
    admin.from('games').select(PUBLIC_COLS).eq('id', body.game_id).maybeSingle(),
    admin.from('game_secrets').select('server_seed').eq('game_id', body.game_id).maybeSingle(),
  ]);
  if (!game || !sec) throw new HttpError(404, 'Game not found');
  const p = uid === game.white ? 0 : uid === game.black ? 1 : -1;
  if (p < 0) throw new HttpError(403, 'Not your game');
  if (game.status !== 'active') throw new HttpError(409, 'This game is over', { game });
  if (body.version !== game.version) throw new HttpError(409, 'Out of date', { game });
  const st: any = game.state;
  const events: any[] = [];
  await act(st, p, body.action, { moves: body.moves, match: !!body.match }, { roll: () => fairDice(sec!.server_seed, game.id, game.client_seeds, st.rollN++), events });
  const rows = eventRows(game.id, st, events);
  const over = st.phase === 'matchover';
  const patch: any = { state: st, version: game.version + 1, updated_at: new Date().toISOString() };
  if (over) { patch.status = 'finished'; patch.winner = st.matchWinner; patch.result = { score: st.score, last: st.lastGame }; patch.server_seed = sec!.server_seed; }
  const { data: upd } = await admin.from('games').update(patch).eq('id', game.id).eq('version', game.version).select(PUBLIC_COLS).maybeSingle();
  if (!upd) {
    const { data: cur } = await admin.from('games').select(PUBLIC_COLS).eq('id', game.id).single();
    throw new HttpError(409, 'Out of date', { game: cur });
  }
  // answer the player right away and write the move log just after (the match's last move waits, for ratings)
  const after = (async () => {
    if (rows.length) await admin.from('game_events').insert(rows);
    if (over) await finishMatch(upd);
  })();
  // @ts-ignore EdgeRuntime is provided by Supabase's runtime
  if (!over && typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(after); else await after;
  return { game: upd };
}

async function finishMatch(g: any) {
  const { data: ps } = await admin.from('profiles').select('id,rating,rated_games,wins,losses').in('id', [g.white, g.black]);
  const W = ps!.find((x: any) => x.id === g.white), B = ps!.find((x: any) => x.id === g.black);
  if (!W || !B) return;
  const w = g.winner;
  const upd = (prof: any, won: boolean, delta: number) => ({
    rating: g.rated ? Number(prof.rating) + delta : prof.rating,
    rated_games: prof.rated_games + (g.rated ? 1 : 0),
    wins: prof.wins + (won ? 1 : 0), losses: prof.losses + (won ? 0 : 1),
  });
  let dW = 0, dB = 0;
  if (g.rated) [dW, dB] = ratingDelta(Number(W.rating), Number(B.rating), w, g.match_to, W.rated_games, B.rated_games);
  await admin.from('profiles').update(upd(W, w === 0, dW)).eq('id', W.id);
  await admin.from('profiles').update(upd(B, w === 1, dB)).eq('id', B.id);
  if (g.rated) await admin.from('rating_history').insert([
    { user_id: W.id, game_id: g.id, before: W.rating, after: Number(W.rating) + dW },
    { user_id: B.id, game_id: g.id, before: B.rating, after: Number(B.rating) + dB },
  ]);
}
