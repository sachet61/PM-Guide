# JCG PM Command

Personal Construction Project Manager daily logbook, routine checklist, SOP hold-point sign-off tracker (`HP-01`–`HP-12`), curing/de-shuttering timer, and persistent blocker carry-forward PWA built for managing 15 active residential sites across 4 site engineers (**Prabin R.**, **Rojal**, **Basu**, **Milan**).

> **Stack Note:** This workspace runs **Vite + React 19 + TypeScript + Tailwind CSS v4 + `vite-plugin-pwa` + `@supabase/supabase-js`**, ready to preview immediately and deploy to Vercel. All Supabase tables, constraints, RLS policies, and seed data live in `supabase/schema.sql`.

---

## Features

- **Global "JCG Specs" Reference Drawer:** Concrete/mortar ratios (`1:4:4`, `1:2:3`, `1:5`, `1:4`, `1:3:3`), approved materials (OPC/PPC cement, Fe500 rebar, waterproofing, plumbing, electrical, doors/windows/paint), and curing/de-shuttering rules.
- **Tab 1 — Routine & Daily Log:** Date picker, `X / 16 Done` progress bar, active due/overdue curing alerts strip, 4 collapsible time-blocked checklists (`8:30 AM`, `12:00 PM`, `2:30 PM`, `6:30 PM`), 3 debounced auto-saving daily PM textareas, and **Copy Daily Report for WhatsApp**.
- **Tab 2 — Sites (15 Active Sites):** Engineer filter buttons, `Incomplete Today` toggle, search, grouped cards with focus tags, 6 one-tap toggle buttons, expandable PM log & bill/transfer notes, `+ Add Blocker`, and `Open SOP & Timers →`.
- **Tab 3 — SOP & Timers:** Site selector with 3 sub-views:
  1. **Mandatory Hold Points (`HP-01`–`HP-12`)** with floor/stage selectors on `HP-06` and `HP-07`, inspection checklists, `Photos Verified`, PM notes, and dated approval sign-off.
  2. **Curing & De-shuttering Timers** (`Slab`, `Staircase`, `Column/Beam`, `Wall/Plaster`, `Beam-Wall Joint`) with live progress bars and exact target dates (`Ponding Ends`, `De-shutter Ready`, `Curing Complete`).
  3. **22 Major Milestones** per site with status (`Pending` / `In Progress` / `Done`) and completion dates.
- **Tab 4 — Blockers:** Persistent carry-forward blocker list with Site/Category/Status filters, `+ New Blocker` modal, and one-tap status transitions.
- **Tab 5 — History & Search:** Chronological timeline searchable by keyword, site, or date across daily summaries, site logs, and approved hold points.
- **PWA Installable:** Compliant `public/manifest.json`, SVG & PNG icons (`192x192`, `512x512`, `maskable`, `apple-touch-icon`), iOS meta tags, offline banner, and in-app **Install App** button.

---

## 1. Set Up Supabase Database

1. Create a new Supabase project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** in your Supabase dashboard.
3. Paste the full contents of [`supabase/schema.sql`](supabase/schema.sql) and run it. This creates:
   - `sites` (seeded with all 15 active sites across Prabin R., Rojal, Basu, and Milan)
   - `daily_routine_checks`
   - `pm_daily_summaries`
   - `pm_site_logs`
   - `blockers`
   - `site_hold_points`
   - `site_curing_timers`
   - `site_milestones` (seeded with all 22 milestones per site)
   - Row-Level Security policies restricting access to authenticated users.
4. In **Authentication → Users**, create your personal PM email & password login (disable public signups so your logs stay private).

---

## 2. Configure Environment Variables

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Set your Supabase project values (public URL and **anon** or **publishable** key only — never commit service-role keys):

```env
VITE_SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
VITE_SUPABASE_ANON_KEY="YOUR_SUPABASE_ANON_KEY"
```

The app also recognizes `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` injected automatically by the Vercel Supabase integration. **Important:** After connecting or changing environment variables in Vercel, trigger a **Redeploy** so Vite bakes the public config into the production build.

When these variables are unset, the app automatically runs in **Local Device Mode** using browser `localStorage` so you can explore or use it offline immediately.

---

## 3. Run Locally & Test

```bash
npm install
npm run dev
```

Run unit tests for date math, curing alerts, completion counts, and WhatsApp formatting:

```bash
npx tsx --test src/lib/domain-utils.test.ts
```

Type-check and build:

```bash
npm run lint
npm run build
```

---

## 4. Deploy to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket.
2. Import the project in Vercel (**Framework Preset:** Vite, **Build Command:** `npm run build`, **Output Directory:** `dist`).
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Project Settings → Environment Variables**.
4. Deploy. Open the deployed URL on Android (Chrome) or iOS (Safari) and tap **Install App** / **Add to Home Screen**.
