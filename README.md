# Shesh Besh

Backgammon for a group of friends: play the computer, pass and play, or live matches online.
Every game gets a chess.com-style review powered by a JavaScript port of GNU Backgammon's neural nets.

## What's here

| Path | What it is |
|---|---|
| `index.html` | The whole app (built from `src/`). Static, no build step needed to deploy. |
| `engine_data.json` | GNU Backgammon network weights and one-sided bearoff database. |
| `manifest.webmanifest`, `sw.js`, `icons/` | Installable app (PWA) and offline support. |
| `src/` | App source. Run `python3 src/build.py` after editing to rebuild `index.html`. |
| `supabase/functions/game/` | Server game function: rules check, provably fair dice, cube, matches (Crawford rule), ratings. |
| `supabase/migrations/` | Database schema, security rules and the social functions (invites, friends, challenges). |

## Stack

- **Hosting:** Vercel, static files straight from this repo.
- **Supabase:** email-code sign-in, Postgres with row-level security, Realtime (live moves, online status, challenges), Edge Function `game`.
- **Analysis engine:** runs on each phone in a Web Worker.

## Fair dice

Online dice are rolled by the server with HMAC-SHA256(serverSeed, `gameId:whiteSeed:blackSeed:n`), using rejection
sampling so each face is equally likely. The server commits to its secret seed (its SHA-256 hash) when a challenge is
sent; each player's phone contributes its own random seed. When the match ends the server reveals its seed and the app
re-computes every roll to check it.

## Setup checklist

1. **Supabase → Authentication → Email templates → Magic Link:** include `{{ .Token }}` in the email so it sends a
   6-digit code (the app signs in with codes, which work inside the home-screen app on iPhone).
2. **Supabase → Authentication → URL configuration:** set the Site URL to the Vercel address.
3. **Optional, recommended:** Supabase → Authentication → SMTP: use a provider such as Resend. The built-in email
   service only allows a few emails per hour.
4. **Vercel:** import this repo as a project. No build command; output directory is the repo root.

## License

GPL-3.0-or-later, because the analysis engine is derived from GNU Backgammon (via the bgweb-api Go port).
