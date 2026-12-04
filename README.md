# مغامرة الأرقام — Number Adventure (Supabase backend)

A children's handwritten-digit collection app (React + Vite + Tailwind, Arabic / RTL) backed by
**Supabase** (PostgreSQL, private Storage, Auth for admins, Edge Functions). The Figma Make frontend
design is unchanged; the mock layer was replaced with real services.

```
child's browser ──multipart──▶ Edge Function  submit-sample (public, validated, rate-limited)
                                   │  service-role key lives ONLY here
                                   ├─▶ Storage (private)  original-handwriting / processed-handwriting
                                   └─▶ Postgres  handwriting_samples  (RLS: no public access at all)

admin's browser ──Supabase Auth (email+password)──▶ RLS-protected reads/updates, signed image URLs
                 └──▶ Edge Function admin-delete (admin JWT required) for data-deletion requests
```

## 1. Credentials you must create, and where each goes

| Value | Where to get it | Where it goes | Public? |
|---|---|---|---|
| Project URL | Supabase → Project Settings → API | `VITE_SUPABASE_URL` (frontend / Cloudflare) | yes |
| anon / publishable key | same page | `VITE_SUPABASE_ANON_KEY` (frontend / Cloudflare) | yes |
| service-role (secret) key | same page | **nowhere you paste it.** Supabase injects it into Edge Functions automatically. Never put it in `.env*`, Cloudflare, or GitHub. | **NO** |
| `RATE_LIMIT_SALT` | `openssl rand -hex 32` | Supabase function secret (`supabase/.env.secrets`) | no |
| `ALLOWED_ORIGINS` | your site URL(s) | Supabase function secret | no |
| Admin e-mail + password | you choose (≥12 chars) | Supabase Auth user (step 3) | no |

See `.env.example` for the exact variable names.

## 2. Supabase setup

Prerequisites: a Supabase project, the [Supabase CLI](https://supabase.com/docs/guides/cli), Node 22 + pnpm.

```bash
supabase login
supabase link --project-ref <YOUR-PROJECT-REF>
supabase db push                       # applies supabase/migrations/*.sql (tables, RLS, buckets, policies)

cat > supabase/.env.secrets <<'ENV'    # git-ignored
ALLOWED_ORIGINS=https://YOUR-SITE.pages.dev,http://localhost:5173
RATE_LIMIT_SALT=<output of openssl rand -hex 32>
ENV
supabase secrets set --env-file supabase/.env.secrets
supabase functions deploy submit-sample --no-verify-jwt   # public, anonymous endpoint
supabase functions deploy admin-delete                    # requires an admin session
```

**Dashboard settings (config.toml only affects local dev):**
1. Authentication → Sign In / Providers → **disable "Allow new users to sign up"**. Children never register.
   (Even if someone did, they could not read anything: access requires being listed in `admin_users`.)
2. Authentication → Policies → minimum password length 12 (recommended), enable leaked-password protection if available.
3. Storage: confirm both buckets exist and show **Private** (the migration creates them with a 12 MB / 2 MB limit and JPEG/PNG/WebP only).

### Migrations
| File | Purpose |
|---|---|
| `20260101000001_schema.sql` | `handwriting_samples` (+constraints, indexes), `admin_users`, `is_admin()`, rate-limit table/function, `deletion_log` |
| `20260101000002_security_rls.sql` | RLS on every table, privilege revokes, admin-only policies, review trigger, `get_admin_statistics()`, private buckets + storage policies |

Fields added beyond the brief (and why): `submission_key` (idempotency → retries can't duplicate), `reviewed_at`/`reviewed_by`
(audit of who reviewed), `submission_rate_limits` (abuse protection), `deletion_log` (audit of deletions), `admin_users` (admin allow-list).
Challenge types `free` and `scale` were added to the enum because the existing game levels use them (`scale` = one image with a small and a big digit).

## 3. Create an administrator
1. Supabase → Authentication → Users → **Add user** (tick *Auto Confirm*), strong password.
2. SQL editor:
   ```sql
   insert into public.admin_users (user_id)
   select id from auth.users where email = 'admin@yourdomain.com';
   ```
Remove an admin with `delete from public.admin_users where user_id = '…'`. Login: `/admin` on the site.

## 4. Local development
```bash
pnpm install
cp .env.example .env.local     # fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
pnpm dev                       # http://localhost:5173  (port can differ; add it to ALLOWED_ORIGINS)
pnpm typecheck && pnpm test    # 73 automated tests (see §8)
```
Without the two env vars the game refuses to "save" (friendly Arabic message) — it never pretends to.

## 5. Deploy: GitHub → Cloudflare Pages
1. Push this folder to GitHub (`.env*` is git-ignored; only `.env.example` is committed).
2. Cloudflare → Workers & Pages → Create → Pages → connect the repo.
   Build command `pnpm build`, output directory `dist`, env var `NODE_VERSION=22`.
3. Add environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (production **and** preview).
4. `public/_redirects` (SPA routing) and `public/_headers` (security headers) are already included.
5. Add the final `https://….pages.dev` / custom domain to `ALLOWED_ORIGINS` (re-run `supabase secrets set`) and to Supabase Auth → URL Configuration.

## 6. Admin features
Statistics (total / approved / pending / rejected / unique anonymous writers / paper / digital), zero-filled digit 0–9 and challenge
distributions, gallery (pagination, filters: digit, challenge, method, status; sort by date), cropped + original via **10-minute signed URLs**,
approve / reject / back-to-pending with reviewer note, permanent deletion with a logged reason.

### Dataset export (admin screen → معرض العينات)
* **CSV** — approved samples only, current digit/challenge/method filters applied. Columns: sample id, digit, challenge, method, anonymous writer id, character, hands, date, image size, storage paths.
* **ZIP** — approved cropped images as `dataset/<digit>/<sample-id>.<ext>` plus `dataset/metadata.csv` (paper/digital kept in metadata).
  Tick **تضمين الصور الأصلية** to also add `dataset/originals/<digit>/…` (off by default).
  Images are fetched in batches of 50 and streamed through `client-zip`. In Chrome/Edge it streams **directly to disk** (flat memory use);
  other browsers must build the file in memory, so they are capped at 1,500 samples and show a message to use Chrome/Edge beyond that.
* A failed image download aborts the export with an error — you never get a silently incomplete dataset.
* Review status is **never assumed**: only samples you approved are exported. The requested digit is a label to verify, not ground truth.

## 7. Privacy & child protection
* No names, phone, e-mail, location or faces are collected. The nickname typed on the first screen is kept **in memory only and is never sent**.
* `writer_id` is a random UUID generated per play session (not persisted, not derived from anything). Consequence: the same child playing twice counts as two writers.
* Rate-limit keys are salted hashes of the IP; raw IPs are never stored.
* Images are private; only paths are stored; every view uses a short-lived signed URL for an authorized admin.
* **Deletion requests:** in the review dialog use «حذف العينة نهائياً» (needs a reason; recorded in `deletion_log`). To delete everything for one session id, call `admin-delete` with `{ "writer_id": "<uuid>", "reason": "…" }` from an admin session
  (`supabase.functions.invoke('admin-delete', …)`). Files are removed first, rows second, so a failure can be retried safely.
  Because no identity is collected, a parent can only be matched to samples by details they can supply (approximate date/time, character, digit); decide this procedure with your legal adviser.
* **Not legal advice / not a compliance guarantee.** The existing consent checkbox alone does not make the service compliant. Before public launch have the
  school/organisation confirm: lawful basis and parental-consent wording for your jurisdiction, a privacy notice, data-retention period, who may access the dataset, and where the Supabase region is hosted.

## 8. What is tested (and how)
`pnpm test` → 73 tests, all passing:
* **Database (real Postgres engine via PGlite, our migrations applied, Supabase roles emulated):** constraints (digit 0–9, enums, paper⇒original, unique key/paths), indexes, anon denied on every table/function/storage, authenticated-non-admin sees nothing and cannot get stats, admin can read/review but cannot alter data columns/insert/delete, trigger stamps reviewer, statistics zero-filling, rate-limit function.
* **submit-sample logic against that database:** digital/paper happy paths and storage paths, real-format detection from bytes (fake PNG/HTML/GIF/SVG rejected), oversize 413, bad dimensions 422, bad metadata, mass-assignment ignored, upload failure / insert failure clean-up, retry, double-submit, concurrent same-key submits, rate limiting, origin allow-list.
* **admin-delete:** 401/403, deletion order and retry safety, audit log, input validation.
* **Frontend services:** field mapping, Arabic error mapping, no fake success, CSV escaping/formula safety, a real ZIP built and unzipped.
* **Browser end-to-end** (`tests/e2e`, needs Python Playwright; run manually): the child flow in Chromium against the real handler + Postgres (draw → save → outage → friendly error, no stars → retry → one record; paper photo), and the admin panel against a mocked Supabase HTTP API (wrong password, non-admin rejection, stats, filter, approve+note, CSV, ZIP).
* Edge Function entry points type-check under Deno 2.

### NOT yet verified — needs your real Supabase project
- [ ] `supabase db push` succeeds on the hosted project; both buckets show *Private*
- [ ] Deployed `submit-sample`: submit once from the live site; check a row (status `pending`) and the files in both buckets
- [ ] With the anon key only (curl or browser console): `select` on `handwriting_samples` → 401/empty; a storage object URL → denied; `rpc/get_admin_statistics` → denied
- [ ] Admin login with your account; a second, non-admin Auth user cannot see any data
- [ ] Signed URLs actually display images; ZIP streaming to disk in Chrome with a large set
- [ ] `admin-delete` end-to-end on a test sample (storage objects really disappear)
- [ ] `ALLOWED_ORIGINS` works from the Cloudflare domain (CORS)
- [ ] Image size limits on your Supabase plan (global storage limit may be lower than 12 MB on the free plan)

## 9. Known limitations / decisions
* The UI does not ask which hand a child uses, so `dominant_hand` and `writing_hand` are stored as `unknown` (never guessed). Add UI later and send the values from `collectionService.ts`.
* Origin allow-listing only deters casual browser abuse; real protection is validation + per-IP (default 1,500/h, shared school IPs) + per-session (120/h) limits. If the counter RPC itself fails, submissions are allowed (kids are not blocked by an outage). For stronger bot protection add Cloudflare Turnstile.
* If an upload succeeds, the DB insert fails **and** the clean-up fails, an orphan file can remain: run `supabase/scripts/find_orphans.sql` occasionally.
* Photos over 12 MB are re-encoded as JPEG (max side 3200 px) in the browser before upload.

## 10. Frontend files changed
Modified: `src/app/routes.tsx` (real save with retry-safe error state; Admin moved out; missing `ArrowRight` import fixed), `src/app/gameContext.tsx` (anonymous `writerId`), `src/types/game.ts` (`rejected` replaces `needs-review`, `SubmissionInput`, repository contract), `src/services/collectionService.ts` (mock → real), `src/index.css` (appended styles for new elements only), `src/vite-env.d.ts`, `package.json`, `.gitignore`.
Added: `src/app/AdminPanel.tsx`, `src/lib/supabase.ts`, `src/services/{adminService,datasetExport,mappers}.ts`, `src/data/labels.ts`, `public/_redirects`, `public/_headers`, `supabase/**`, `tests/**`, `.env.example`, `vitest.config.ts`.
Removed: `src/data/mockData.ts` (fake statistics/samples).
