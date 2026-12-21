# Cross-device sync and per-user AI credentials

Updated 21 December 2026. The implementation is prepared in this repository. Applying the hosted migration, deploying the Edge Function and verifying with real accounts remain release steps.

The application continues to be served by GitHub Pages. Supabase provides authentication, shared training storage and the authenticated AI endpoint. IndexedDB holds a cache, import recovery files and unsent note drafts.

1. Shared training records

   Store profile settings, activities and samples, FTP history, sessions, plan proposals, notes, imports, AI request metadata and calendar change history under the authenticated user UUID. Email is display information.

   The implementation uses versioned JSON records in Postgres, with activity samples split into 1,000-sample rows. Writes upload only changed records in bounded batches to staging. A database function checks the expected account revision and applies the complete change in one transaction. Repeating a committed operation is safe. A later account revision invalidates stale requests, including previously completed operations.

   This preserves the current domain and application interfaces. It is a deliberate simplification of the earlier proposal for separate tables per entity, object storage and record-specific merges. Concurrent saves anywhere in one workspace can conflict. The application rejects the stale save and preserves note drafts for review. Automatic merging is deferred.

   Reads use pagination and compare revisions before and after the read. The current client assembles a complete workspace and caches it. It checks for changes every 30 seconds while visible, on focus, on reconnection and through Refresh. Lazy loading of historical samples and Realtime notifications are deferred. The server enforces a 64 MB workspace limit and 100,000 records. Large single records are rejected with an actionable message.

2. Secure AI credentials

   Users enter or replace an OpenRouter key through Settings. The form asks for consent to send the key to the authenticated AI endpoint for validation and encrypted storage. The Edge Function verifies the session through Supabase Auth, validates the key with OpenRouter, then stores it in Supabase Vault linked to that user.

   Browser roles cannot call the functions that read or write Vault secrets. They can read only their own credential status, model, last four characters and update time. The saved key is never returned to the frontend. The browser has the newly entered value only while the form is open. It is excluded from IndexedDB, application backups, URLs and logs.

   AI generation uses the saved key on the server. Each user pays through their own provider key. Supported models are GPT-4.1 mini and GPT-4.1 through OpenRouter. The server fixes the provider endpoint, bounds request size, limits requests to six per minute and permits one active AI operation per account. Requests retain their operation ID and completed output so the UI can recover a saved result without generating it again. Unknown requests require an explicit new request if no result is available.

   Existing plan and note consent remains required. Imported activity streams remain excluded from AI payloads. Removing a key deletes its Vault secret. Shared training-data deletion removes the user's credential and saved AI results atomically. Deleting a Supabase Auth user also removes their credential through a database trigger.

3. Existing browser data and recovery

   On first load, show a banner if the signed-in user has data from the earlier browser-only repository. Offer a local backup export, a reviewed upload that replaces shared training data, or keeping the current cloud workspace. Uploading requires explicit confirmation with counts and a warning that other devices will see the replacement. Local originals remain intact.

   Migration and backup restoration use the same staged transaction and stale-version protection as regular writes. Interrupted staging does not publish partial training data. A failed operation can be repeated safely. If both cloud and local data exist, automatic merging is deferred. Export and review before choosing replacement.

   Backups from the old email-based profile version are not automatically remapped to UUID accounts. A verified conversion path is deferred. Backups from the current authenticated account can be restored across devices.

   Worker parsing remains browser-based. Accepted activities and normalized samples sync to Supabase, while original recovery files remain on the importing device. An account-wide renewable lease prevents two devices from processing imports simultaneously. After a device stops, another may resume after the lease expires, with the original files if needed. Processing stops when the browser closes.

4. Offline and concurrent edits

   Cached data remains available after a transport failure. A connection is required to commit shared changes. Notes are saved as device drafts as the user types, then sent to the server after a short pause. Failed or conflicting note saves preserve the draft and show the saved text for comparison.

   Profile saves compare the settings originally opened with the latest settings. Calendar proposals retain their originating calendar version. Restore previews compare the account version. Other conflicting saves are rejected by the database revision check. Offline calendar editing and automatic merge resolution are deferred.

   Signing out disposes of the cloud repository, stops refresh listeners and clears the displayed account state. Each account's cache and drafts use separate keys. Session expiry prevents further server writes. Local browser storage is still inspectable by someone with device access.

5. Verification and deployment

   Automated tests cover synthetic FIT/TCX/GPX/ZIP parsing, domain rules, cloud record roundtrips, sample chunk completeness, account isolation, stale writes, duplicate operation retries, deletion revisions, import leases, Vault access restrictions and credential lifecycle, authenticated AI calls, response sanitization, and recovery of failed transport operations.

   SQL runs in embedded PostgreSQL for local verification. Supabase Auth identity and Vault functions are stubbed only in those database tests. Real Vault encryption, hosted function permissions and two-device behavior with live accounts must be checked on the actual Supabase project. Deno type-checks the deployed function dependency graph.

   Follow the deployment instructions in the README. Apply the migration and deploy the AI function before publishing this frontend. The existing GitHub project URL and publishable-key variables remain sufficient. No AI key belongs in GitHub variables or built assets.

   A live release is verified when a second signed-in device sees the first device's training edits and saved credential status, another account cannot access either, a failed migration leaves cloud data intact, and competing calendar edits produce a conflict instead of data loss.

References include Supabase's [Row Level Security guidance](https://supabase.com/docs/guides/database/postgres/row-level-security), [Vault documentation](https://supabase.com/docs/guides/database/vault), [database function guidance](https://supabase.com/docs/guides/database/functions), and [authenticated Edge Function guidance](https://supabase.com/docs/guides/functions/auth). The storage representation, refresh interval and conflict policy above are application decisions.
