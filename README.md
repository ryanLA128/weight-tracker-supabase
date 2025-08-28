# Weight Tracker (Supabase, Vercel-ready)

Multi-user weight tracking with React + Vite + Tailwind + Supabase.
- Auth (email magic link, Google, GitHub)
- Profiles: unit/height/goal
- Weights: date, kg, note (shows chart + 7-day avg)
- CSV import/export
- RLS policies so users see only their data

## Quick start (local)
1. `npm i`
2. Copy `.env.example` to `.env` and fill:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. In Supabase → SQL Editor: run `supabase.sql`
4. `npm run dev`

## Deploy on Vercel
- Add the same two env vars in Vercel Project Settings
- Build command: `npm run build`
- Output directory: `dist`

## Notes
- All weights stored in kg internally; unit toggle affects display/input.
- Add your production domain to Supabase → Authentication → URL Configuration → Additional Redirect URLs.
