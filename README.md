# CyclingGoats

A cycling training workspace built with React, TypeScript and Vite. GitHub Pages serves the frontend. Supabase provides authentication, shared training storage and secure per-user AI credentials.

## Local setup

Use Node.js 24 and pnpm 11.25.0.

```sh
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm dev
```

Configure Supabase Auth before signing in.

1. Create a Supabase project and enable email/password authentication.
2. Disable public sign-ups in Authentication settings if access should be limited to invited users. Create the two users in Supabase Auth and set their passwords securely there.
3. Copy the project URL and **publishable** key from Supabase into a local `.env.local` file:

   ```text
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
   ```

4. Restart the Vite server, sign in, complete the onboarding form and review the strength preferences.

The publishable key is intended for browser use. Do not use a Supabase secret or service-role key. Authentication requires network access. Apply the database migration and deploy the AI function using the steps below before using this version. Training records sync across devices using the same account. IndexedDB caches records and stores local drafts and original import recovery files.

```sh
pnpm test
pnpm build
pnpm verify:static
pnpm preview
```

The preview command serves the production output locally. Use HTTPS in production or localhost for browser cryptography and worker support.

## AI setup

In Settings, choose OpenAI or Groq, select a model, and enter your own API key. OpenAI supports GPT-4.1 mini and GPT-4.1. Groq supports GPT-OSS 120B and 20B. Create a key in [OpenAI](https://platform.openai.com/api-keys) or [Groq](https://console.groq.com/keys). Validation checks the key and, for Groq, the selected model. Billing and generation availability are confirmed by the first generation request.

The authenticated Supabase AI function validates the key and stores it encrypted in Vault, linked to your account and selected model. Other devices can use it after signing in. The saved key is never returned to the browser. Replace a legacy OpenRouter key with an OpenAI or Groq key. Settings can replace or remove credentials. Application backups, logs, URLs and IndexedDB contain no saved credential. Project administrators retain administrative access to the project and its Vault.

Plan generation and note analysis ask for consent before sending selected information through the Supabase AI function to the selected provider. Planning sends goal and availability information, with details depending on the plan type. Note analysis sends the selected note, challenge and summaries of up to 30 future sessions. Imported files, sensor streams, profile email, weight and age are excluded.

Providers may charge for requests. Consumer chat subscriptions and API billing can be separate. A timeout or interrupted request can have an unknown outcome. Check the saved result before explicitly generating again, which may incur another charge. The server permits one active AI operation per account and six operations per minute. Requests use structured output.

## Supabase backend deployment

Use the existing Supabase project that contains your user accounts. The project URL and publishable key already configured in GitHub remain unchanged.

With the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) installed, authenticate and link the project, then apply the tracked migration and deploy the function:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push --remote
supabase functions deploy ai
```

The migrations are in `supabase/migrations/`. They configure Vault, cloud tables, Row Level Security, transactional writes, import leases, selective reads and server-only credential functions. Apply `202612220001_groq.sql` before deploying the Groq-enabled function and frontend. Run migrations on a test project first if your project already contains production data. The function reads Supabase's server-side credentials supplied by the platform. No shared provider secret needs to be added to project settings because users enter their own keys.

The `ai` function configuration disables the legacy gateway JWT check and verifies every bearer token itself using `auth.getUser`. This supports asymmetric signing keys. Do not remove the authentication check in the handler. Anonymous users cannot use the endpoint or read training records.

Deploy this backend before publishing the updated frontend. Without the migration, the app displays a setup error and does not fall back to device-only writes. These commands require access to your Supabase project. They have not been run against the hosted project in this workspace.

Verify after deployment using two browser sessions. Sign in as the same user, save a profile or note in one, then Refresh the other. Add an AI key on one and verify Connected status on the other. Use a second account to verify isolation. Generate a one-week preview only if you consent to a billable API request.

```sh
DENO_NO_PACKAGE_JSON=1 deno check --no-config --node-modules-dir=none --frozen --lock=supabase/functions/deno.lock supabase/functions/ai/index.ts
```

This type-checks the Edge Function with the pinned dependency lockfile. Automated database tests run in embedded PostgreSQL. Their Auth and Vault stubs test permissions and lifecycle, not Supabase's encryption implementation.

## Importing rides

Export files using [Strava’s instructions](https://support.strava.com/en-us/articles/15401919-how-do-i-export-my-strava-data) or [MyWhoosh’s instructions](https://mywhoosh.com/docs/how-do-i-view-my-past-rides-on-mywhoosh/). Select Import files, identify the source, then select FIT, TCX, GPX or ZIP files. ZIP files can contain nested activity files and unrelated metadata. Each file receives a result. Review possible duplicates in Activities before counting them.

Imports run in a worker while the tab is open. Closing the browser can interrupt processing. Reopen Activities to resume from saved checkpoints. If recovery files could not be retained, reselect the original batch in the same order. File names and sizes are checked on reselection, and activity fingerprints prevent repeated imports from being counted twice. Completed batches release their recovery files.

Limits are 80 MB per batch, 200 files or archive entries, 100 MB expanded per ZIP, a maximum 100:1 expansion ratio and 30 seconds per uploaded file. Up to three unfinished batches can be retained per account. Unsafe archive paths, XML document types and entity declarations are rejected. Browser storage quotas can be lower than these limits. Export backups regularly.

## Shared data, cache and privacy

Records belong to the authenticated user UUID in Supabase. Data refreshes on sign-in, focus, reconnection, manual Refresh and every 30 seconds while the app is visible. Concurrent saves use a server revision. If another device changes the workspace first, refresh and review before retrying. Notes keep local drafts on failed saves. General offline editing is not supported.

Changed JSON records are stored transactionally in Postgres, including samples in bounded chunks. Activity history fetches 20 summaries per page and import history fetches 10 jobs per page. The calendar loads the previous, current and next weeks, or the visible month grid. Sensor samples load on request from activity details. The dashboard loads its current-week summaries and recent imports. Explicit backup export and restore read the full workspace. A workspace remains limited to 64 MB and 100,000 records.

Core workspace changes use a revision journal retained for 1,000 revisions. Older clients refresh the core projection when the journal cannot cover their revision. Visible pages and calendar ranges refresh after a revision changes. Automatic conflict merging remains unsupported.

The upgrade detects records from the earlier authenticated browser-only version. Export a backup and review the upload before confirming replacement of shared data. Original local records remain until you explicitly delete them. Earlier email-based local-profile backups require a separate conversion and are not automatically reassigned.

Export backup includes shared training records and samples, excluding saved API keys and original import recovery files. Restore previews the replacement and requires confirmation against the current server version. Shared deletion removes records, saved AI results and the encrypted AI key, with a retained revision preventing stale devices from recreating deleted data.

Browser caches and drafts can be inspected by someone with access to the device. Clearing browser data removes local caches and recovery files; cloud training records remain available after signing in again. Account deletion in Supabase is separate from the app's shared training-data deletion.

See [the sync and key-storage plan](docs/cloud-sync-plan.md) for implemented scope, limitations and release verification.

## GitHub Pages

The included `.github/workflows/pages.yml` is **manual only**. No deployment occurs on push. When ready, enable GitHub Pages with GitHub Actions as its source in repository Settings, set the repository Actions variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the project URL and publishable key, then explicitly run the Publish to GitHub Pages workflow from Actions. This requires appropriate repository and Pages permissions.

Vite uses the repository name for project Pages and the root for a `<owner>.github.io` repository. Set the non-secret build variable `PAGES_BASE_PATH` to an explicit path such as `/training/` or `/` when building for another host or custom domain. The local default uses relative assets. Navigation uses in-app views with no server routes, so refreshing the root or project URL works without a 404 rewrite. The application restores the authenticated session on refresh.

See [architecture and policies](docs/architecture.md) for calculation details, scheduling behavior and deferred work.
