# Our Notebook

Our Notebook: a simple, fast app for your phone to keep track of household spending. Add an expense in three taps (**+**, category, amount), see where
your money goes by day, week, month, quarter or year, and keep an eye on budgets and trends. It installs on an
iPhone home screen like an app, works offline, and syncs to your own free Supabase database.

## Features

- **Quick add**: built-in keypad, category grid, Today / Yesterday / any date, optional note, payment method and tags.
  "Save + next" for logging several in a row. Every change can be undone.
- **Views**: Day, Week, Month, Quarter, Year, with the total, the change against the same point of the previous
  period, a breakdown by category and the list of expenses.
- **Trends**: spending over 30 days, 12 weeks, 12 months, 8 quarters or 5 years (all or one category), where the
  money goes, what went up or down against last month or last year, daily average, projected month, biggest
  expense, busiest weekday.
- **Budgets**: a monthly total and per category limits, with warnings at 80% and 100%.
- **Categories**: 16 defaults; add, rename, change icon and colour, reorder, archive.
- **Recurring expenses**: weekly, monthly or yearly items that add themselves on their date.
- **Search and filter** by text, category, dates and amount.
- **Your data**: export to CSV, download a backup, restore it. Currency, dark mode, week start day.
- **Vercel Supabase integration**: its variable names (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and similar) work too. A "Local only" badge next to the title means the build had no Supabase settings.
- **Family household**: everyone who joins your household with its invite code sees and adds to the same
  expenses, categories, budgets and recurring items; each expense shows who added it. The theme stays per phone.
- **Split with friends** (menu ☰ > Split with friends): groups for trips, flats or dinners. Adding an expense is
  just how much, who paid, the date and who shared it (split equally; a note is optional). Balances, the fewest
  payments to settle up, mark a debt as settled, stats per group, friends across groups, activity,
  and an invite link (group > People > Share invite, or the Invite button on the group): a friend opens it,
  creates an account, enters their name and taps their own name in the group. No family household needed.
  **Activity** is a history kept by the database: every add, edit (old → new) and delete, people joining and
  leaving, and group changes. Nobody can edit or delete it; a deleted expense can be restored from it, and a group
  that has expenses can only be archived, not deleted. Kept apart from your household expenses.
- **Sync and offline**: your data lives in Supabase (private to your account by row level security) and a copy stays
  on the phone, so the app opens and records expenses without a connection and syncs when it is back.

## Setup (about 10 minutes, all free)

### 1. Supabase (the database)

1. Go to [supabase.com](https://supabase.com) and click **Start your project**. Sign up with your Gmail address
   (or **Continue with GitHub**).
2. Click **New project**: name `expense-tracker`, choose a database password (save it somewhere), pick the region
   closest to you, keep the **Free** plan, and create it. Wait a minute while it starts.
3. Open **SQL Editor**, click **New query**, paste the whole content of [`supabase/schema.sql`](supabase/schema.sql)
   and click **Run**. It should say "Success. No rows returned".
   Then do the same with [`supabase/002_households.sql`](supabase/002_households.sql) (family households) and
   [`supabase/003_split.sql`](supabase/003_split.sql) (split with friends) and
   [`supabase/004_split_activity.sql`](supabase/004_split_activity.sql) (the split history). All are safe to run again.
4. Open **Project Settings > API** (or the **Connect** button) and copy two values:
   - the **Project URL** (`https://xxxx.supabase.co`)
   - the **anon public** key (newer projects call it the **publishable** key, `sb_publishable_...`). This key is meant
     to be public; your data is protected by the row level security rules in the schema.

### 2. Vercel (the website)

1. Sign in at [vercel.com](https://vercel.com), click **Add New... > Project**, and import the `expense-tracker`
   GitHub repository (allow Vercel to access it if asked).
2. Vercel detects **Vite**. Before deploying, open **Environment Variables** and add:
   - `VITE_SUPABASE_URL` = the Project URL
   - `VITE_SUPABASE_ANON_KEY` = the anon (publishable) key
3. Click **Deploy**. You get a URL like `https://expense-tracker-xxxx.vercel.app`.
   Every push to `main` deploys again automatically.

### 3. Connect the two

In Supabase, open **Authentication > URL Configuration** and set **Site URL** to your Vercel URL. The confirmation
and password reset emails then link back to your app.

Optional: to skip the confirmation email, turn off **Confirm email** in **Authentication > Sign In / Providers > Email**.

### 4. Install on your iPhone

Open the Vercel URL in **Safari**, tap **Share**, then **Add to Home Screen**. Open it from the home screen, tap
**Create an account**, and start adding expenses.

### 5. Add your family

1. On first sign in the app asks you to **create a household** (or join one).
2. Open **More > Household** and tap **Share** to send the invite link and code.
3. Each person opens the link, taps **Create an account**, signs in, enters their name and the **invite code**,
   and taps **Join household**.

**More > Advanced** (at the very bottom) holds Restore from backup and Erase all data. Only the head of the household, the person who created it, sees them, and erasing asks you to type the household's name.

**New invite code** makes the old code stop working. **Leave household** removes you; when the last person leaves,
the household and its data are deleted.

## Good to know

- Supabase's free plan pauses a project after about a week with no activity. Using the app keeps it awake. If it
  pauses, open the Supabase dashboard and click **Restore**; nothing is lost. Your phone keeps a copy meanwhile.
- **More > Download backup** saves everything to a file at any time.
- Without the two environment variables the app runs in **local mode**: everything works, but data stays in that
  browser only.

## Development

```bash
npm install
cp .env.example .env.local   # fill in your Supabase values, or leave it out for local mode
npm run dev                  # http://localhost:5173
npm test                     # sync engine tests
npm run build
```

Code map: `src/app.js` (screens and logic), `src/syncEngine.js` (sync, tested in `test/`), `src/cloud.js`
(Supabase client), `src/style.css`, `public/sw.js` (offline), `supabase/schema.sql` (tables and security rules).
