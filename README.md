# VeloFlow

A browser-local cycling training workspace built with React, TypeScript and Vite. It runs on static hosting and requires no application server.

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

The publishable key is intended for browser use. Do not use a Supabase secret or service-role key. Authentication requires network access. The first version still stores training data in IndexedDB on this browser. Sign-in does not provide cross-device training data access.

```sh
pnpm test
pnpm build
pnpm verify:static
pnpm preview
```

The preview command serves the production output locally. Use HTTPS in production or localhost for browser cryptography and worker support.

## AI setup

In Settings, configure an OpenRouter API key and choose GPT-4.1 mini or GPT-4.1. Create a key in [OpenRouter](https://openrouter.ai/settings/keys), preferably with a spending limit. Validation checks the key; model availability and billing are confirmed by the first generation request. The key exists only in memory and must be entered again after signing out or reopening the app.

Plan generation and note analysis ask for consent before sending selected information to OpenRouter and its upstream model provider. Planning sends goals, availability, experience, FTP, strength preferences, profile notes, dates and up to 12 recent completed sessions that are not linked to imported activities. Note analysis sends the selected note, challenge and summaries of up to 30 future sessions. Imported files, sensor streams, profile email, weight and age are excluded. Avoid pasting private provider data or credentials into notes.

OpenRouter may charge for requests. Consumer chat subscriptions and API billing can be separate. A timeout or interrupted request can have an unknown outcome, and retrying may incur another charge. The adapter retries one server error once. It requests structured output and denies provider data collection where supported through OpenRouter routing preferences.

The OpenRouter chat-completions endpoint returned a successful CORS preflight for a GitHub Pages origin on 21 December 2026. A live authenticated generation was not performed. Verify current [authentication](https://openrouter.ai/docs/api_reference/authentication), [structured output](https://openrouter.ai/docs/guides/features/structured-outputs), [privacy controls](https://openrouter.ai/blog/insights/ai-data-residency/) and [terms](https://openrouter.ai/terms) before use. Browser-held keys can be inspected by anyone with access to the browser or its extensions. Do not use shared or unrestricted production credentials.

## Importing rides

Export files using [Strava’s instructions](https://support.strava.com/en-us/articles/15401919-how-do-i-export-my-strava-data) or [MyWhoosh’s instructions](https://mywhoosh.com/docs/how-do-i-view-my-past-rides-on-mywhoosh/). Select Import files, identify the source, then select FIT, TCX, GPX or ZIP files. ZIP files can contain nested activity files and unrelated metadata. Each file receives a result. Review possible duplicates in Activities before counting them.

Imports run in a worker while the tab is open. Closing the browser can interrupt processing. Reopen Activities to resume from saved checkpoints. If recovery files could not be retained, reselect the original batch in the same order. File names and sizes are checked on reselection, and activity fingerprints prevent repeated imports from being counted twice. Completed batches release their recovery files.

Limits are 80 MB per batch, 200 files or archive entries, 100 MB expanded per ZIP, a maximum 100:1 expansion ratio and 30 seconds per uploaded file. Up to three unfinished batches can be retained per profile. Unsafe archive paths, XML document types and entity declarations are rejected. Browser storage quotas can be lower than these limits. Export backups regularly.

## Local data and privacy

Supabase authenticates accounts and maintains the browser session. Training records are stored separately under the authenticated account ID on this browser and device. Local browser storage is not encrypted by account login, so someone with access to the browser or device may be able to inspect it. Signing out clears the session and in-memory AI key while preserving local records.

Records created by the earlier local-profile version use different identifiers and are not automatically transferred. Keep an export of any previous data before switching versions. Backup restore requires the same account identity.

Settings provides profile-specific export, validated restore and confirmed deletion. Restore replaces that profile’s records after a preview. Backups exclude keys and raw import recovery files. An interrupted import restored from backup may require the original files. Clearing browser data, private browsing cleanup, device changes or storage eviction can remove access to records. Keep backups in a safe location.

## GitHub Pages

The included `.github/workflows/pages.yml` is **manual only**. No deployment occurs on push. When ready, enable GitHub Pages with GitHub Actions as its source in repository Settings, set the repository Actions variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the project URL and publishable key, then explicitly run the Publish to GitHub Pages workflow from Actions. This requires appropriate repository and Pages permissions.

Vite uses the repository name for project Pages and the root for a `<owner>.github.io` repository. Set the non-secret build variable `PAGES_BASE_PATH` to an explicit path such as `/training/` or `/` when building for another host or custom domain. The local default uses relative assets. Navigation uses in-app views with no server routes, so refreshing the root or project URL works without a 404 rewrite. The application restores the authenticated session on refresh.

See [architecture and policies](docs/architecture.md) for calculation details, scheduling behavior and deferred work.
