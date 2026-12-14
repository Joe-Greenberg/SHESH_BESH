// Server copy of the bear-off table and the "race is decided" rule (same as the app's bearoff.js).
// BEAR_W: for every home-board position, the most turns needed to bear off even with the worst dice.
// The table (54,264 characters) is served with the app; the server checks its fingerprint before trusting it.
const TABLE_URL = 'https://shesh-besh-six.vercel.app/bearoff.txt';
const TABLE_SHA256 = 'efc5c05c9151d74f05585cdc03f3cfa3772a74878c0666a5a2be15b55698a835';
let BEAR_W = null;
export async function bearReady() {
  if (BEAR_W) return;
  const t = await (await fetch(TABLE_URL)).text();
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
  const hex = [...d].map(x => x.toString(16).padStart(2, '0')).join('');
  if (hex !== TABLE_SHA256 || t.length !== 54264) throw new Error('bear-off table check failed');
  BEAR_W = t;
}
let IX = null;
function bearIndex() {
  if (IX) return IX;
  IX = new Map(); let i = 0;
  for (let a = 0; a <= 15; a++) for (let b = 0; a + b <= 15; b++) for (let c = 0; a + b + c <= 15; c++)
    for (let d = 0; a + b + c + d <= 15; d++) for (let e = 0; a + b + c + d + e <= 15; e++) for (let f = 0; a + b + c + d + e + f <= 15; f++)
      IX.set(a + ',' + b + ',' + c + ',' + d + ',' + e + ',' + f, i++);
  return IX;
}
// checkers of p on its own point k (1..24)
const on = (s, p, k) => p === 0 ? Math.max(0, s.pts[k - 1]) : Math.max(0, -s.pts[24 - k]);
function noContact(s) {
  if (s.bar[0] || s.bar[1]) return false;
  let maxW = -1, minB = 24;
  for (let i = 0; i < 24; i++) { if (s.pts[i] > 0) maxW = i; if (s.pts[i] < 0 && i < minB) minB = i; }
  return maxW < minB;
}
function home(s, p) { for (let k = 7; k <= 24; k++) if (on(s, p, k)) return false; return !s.bar[p]; }
function worstTurns(s, p) { const h = []; for (let k = 1; k <= 6; k++) h.push(on(s, p, k)); return BEAR_W.charCodeAt(bearIndex().get(h.join(','))) - 48; }
// returns { winner, type } (type 1 single, 2 gammon) when no dice can change the result, else null
export function raceDecided(s, toRoll, N) {
  N = N || 15;
  if (!noContact(s)) return null;
  for (const L of [0, 1]) {
    const T = 1 - L;
    if (!home(s, L) || s.off[L] >= N) continue;
    const W = worstTurns(s, L), turnsT = toRoll === L ? W - 1 : W;
    if (s.off[T] >= 1) { if (home(s, T) && Math.ceil((N - s.off[T]) / 4) > turnsT) return { winner: L, type: 1 }; continue; }
    let inWinnerHome = 0, outside = 0, low = 0;
    for (let k = 1; k <= 24; k++) { const n = on(s, T, k); if (!n) continue; if (k >= 19) inWinnerHome += n; if (k > 6) outside += n * (k - 6); else if (!low) low = k; }
    if (inWinnerHome) continue;
    if (Math.ceil((outside + (low || 1)) / 24) > turnsT) return { winner: L, type: 2 };
  }
  return null;
}
