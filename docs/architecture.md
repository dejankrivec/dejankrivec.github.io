# Architecture and policies

## Boundaries

| Layer | Location | Responsibilities |
| --- | --- | --- |
| Domain | `src/domain` | Profile constraints, dates, session scheduling, FTP assessment and repository/provider contracts |
| Application | `src/application` | Profile-scoped serialized updates, imports, AI requests, proposals and acceptance |
| Infrastructure | `src/infrastructure` | IndexedDB, FIT/XML/ZIP parsing, worker, backups and OpenRouter transport |
| View | `src/view` | Responsive workspace, forms, calendar and accessible review dialogs |

Supabase Auth verifies email and password. SupabaseRepository implements the domain repository contract using account-owned versioned cloud records. Activity samples are split into bounded rows. The client uploads changed records to staging and commits the complete delta in one database transaction against an expected account revision. Row Level Security isolates reads, and direct client writes are revoked. Privileged mutation functions derive the account from auth.uid() and validate ownership.

IndexedDB schema version 3 adds cloud-cache and draft stores while preserving old workspaces and import blobs. The cache uses server versions. The legacy workspace remains available for reviewed migration. Per-device note drafts survive offline failures. Supabase refreshes are serialized with application updates so a background read cannot race a local write.

AI keys are stored in Supabase Vault through a server-authenticated Edge Function. Only service-role functions can read or mutate credentials. Public credential metadata is scoped to the signed-in user. Generated results are retained per operation for recovery. See the [sync and key-storage plan](cloud-sync-plan.md) for the transaction protocol, limits and release steps.

## Dates and imports

Activity timestamps are UTC ISO strings with the original offset retained when supplied. Scheduled sessions use local date strings and an IANA timezone. Calendar arithmetic uses UTC noon solely for date-only calculations, avoiding daylight-saving hour shifts. Files without a timestamp with a known offset cannot be imported.

FIT is decoded with Garmin’s SDK and checksum validation. TCX and GPX use fast-xml-parser with document types and entity declarations rejected. ZIP uses fflate with entry and expansion limits. Distances and elevations are meters, durations seconds, power watts, heart rate beats per minute and cadence revolutions per minute. Missing readings remain absent. GPX distance and ascent are calculated from available track points. GPX moving time is left unknown.

Source is selected at import, with filename hints as a fallback. Numeric Strava filenames can provide a source identifier. SHA-256 fingerprints and matching source IDs identify repeats. Start times within two seconds, durations within three seconds and distances within 50 meters identify a likely cross-source duplicate. Less certain matches within two minutes and approximately 3% of duration are held for review. Indoor rides without distance can require manual duplicate review.

Cloud-imported data is marked cloud-no-ai. The legacy local-only value remains accepted for older backups. No imported samples, filenames or derived activity summaries are sent to AI. This avoids assuming that an export grants permission for AI use. Review the applicable provider terms before adding any future data sharing, including the [Strava API agreement](https://www.strava.com/legal/api) and [MyWhoosh terms](https://mywhoosh.com/terms-and-conditions/). The [MyWhoosh export guide](https://mywhoosh.com/docs/how-do-i-view-my-past-rides-on-mywhoosh/) describes FIT downloads.

Processing checkpoints are saved after file results and at batch-file boundaries. Interrupted work is resumed explicitly. Closing the browser stops execution. Web Locks prevent simultaneous local processing in supported browsers. A renewable 60-second Supabase lease prevents competing devices from importing simultaneously, and server version checks protect writes. Browser quota and eviction remain outside the application’s control.

## FTP

The assessment searches cycling power samples from the last 42 days for approximately continuous 20-minute windows, with gaps no greater than five seconds and at least 240 samples. It uses 95% of the best mean power in each ride and proposes the lower of the best two estimates from distinct UTC dates. Only plausible power values are considered. No estimate is returned without two qualifying days. The result has moderate confidence because recorded efforts may not be maximal, devices may differ and sample rates may vary.

The 95% convention is a rough field estimate. It is not a physiological diagnosis or a laboratory threshold. See [the FTP20 study](https://pmc.ncbi.nlm.nih.gov/articles/PMC7862708/) for limitations. A user must explicitly confirm a value. FTP history is dated in the profile timezone. Future targets can be updated after a preview; historical sessions retain their original FTP.

## Plans and scheduling

A saved OpenRouter key is required for generation and note analysis. The model proposes structured prescriptions. The application validates durations, availability, strength counts, RPE and intensity, then places sessions on preferred days. It allows one session per day, avoids adjacent hard rides and lower-body strength next to hard rides, and requires at least one rest day per seven-day block. Weekly load is duration times RPE. Growth is capped at 20% above the preceding three-week peak and every fourth week must reduce load to 85% of that peak or less. Plans of at least three weeks must show some progression. Invalid results are rejected with a retry option.

The selected start must be today or later in the profile timezone. A preview shows the sessions, weekly totals, constraints and replacement scope. Replacement removes all uncompleted sessions on or after the start, including those beyond the new plan’s end. Completed sessions remain. Skipped and canceled sessions in the replacement range are archived with the replaced sessions. The change is saved atomically after confirmation and a calendar version check. Previous sessions remain in change history for undo.

Rescheduling searches forward up to 90 days per following session, honoring preferred days, weekly limits, order and recovery. Conflicts stop the preview and suggest choosing another date or changing availability. Completed sessions and activity timestamps remain unchanged. Undo is available in Calendar when no later calendar edits invalidate the snapshot.

Session notes save immediately. AI suggestions can reduce future session durations to 50–100% of their original values. They cannot increase intensity. Revisions preserve challenge history. Canceling keeps the note; accepting checks the calendar version and applies the changes atomically. Stale suggestions require a new request. Concerning pain or illness warrants stopping exercise and seeking qualified advice.

## Verification and limitations

Vitest covers account and cache separation, timezone boundaries, generated FIT/TCX/GPX and ZIP fixtures, malformed files, duplicate handling, recovery state, FTP evidence, plan replacement, rescheduling, undo, AI error handling and revisions, backup validation, migration, quota messages and stale storage writes. Fixtures are synthetic. Provider requests are mocked in tests.

For an optional live smoke test, create a limited OpenRouter key, enter it in Settings, validate it, and consent to a one-week plan preview. This makes a billable request. Review or cancel the preview. No credential is needed for automated tests.

Direct Strava and MyWhoosh connections and durable background jobs are deferred. Cross-device training sync and encrypted per-user keys are implemented and require the Supabase migration and Edge Function deployment. A future integration needs official API access and terms review, secure credential storage, pagination, stream support, edit/deletion handling and rate-limit management. Incremental sync should use the last successful sync marker with an overlapping lookback, advancing it only after successful processing. No connection or sync controls are exposed today.
