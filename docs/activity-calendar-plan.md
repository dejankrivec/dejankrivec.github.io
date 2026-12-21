# Imported activities on the calendar

## Goal

Show accepted imported activities on their ride dates in both the dashboard calendar and the full week/month calendar. Include activities already stored in the account. An imported activity card shows the workout name, duration, TSS when available, and a source flag for Strava or MyWhoosh. Keep planned sessions and their existing actions intact.

## Findings

- The calendar currently renders `sessions` only. Imports live in `activities` and already sync through the existing Supabase workspace records.
- Activities retain a UTC start, optional source offset, elapsed/moving seconds, samples and filename. Workout names and TSS are not currently stored. A planned session may already reference an activity via `activityId`.
- The supplied Strava GPX has the track name **Morning Ride**, sport **cycling**, and timestamps from 08:18:37 to 12:32:58 UTC on 27 April 2020. The elapsed span is 4 h 14 min 21 s. It has no power or TSS fields. Moving time cannot be read directly from this file.
- FIT imports already decode session data, and the installed FIT SDK exposes `trainingStressScore`. Check actual exports for availability and units in tests. GPX and TCX may omit workout names or TSS.

## Implementation steps

1. **Preserve metadata on import.** Add optional `name` and `tss` fields to `Activity` and the backup schema. Read GPX track names, documented FIT session or workout names where present, and supported TCX names where present. Read a valid source-provided TSS from FIT session metadata and explicitly supported XML extensions only. Validate finite, nonnegative values. Use a readable filename without the extension as the name fallback, or a generic activity name for opaque filenames. Do not treat other training metrics as TSS.
2. **Resolve dates and duration.** Create a shared calendar projection helper. Place each activity on the date of its start in the profile timezone, using the existing `localDate` convention. Prefer moving seconds, otherwise elapsed seconds. Show duration as unavailable if neither is valid. For GPX, use the timestamp span as elapsed duration. Round only for display. If the profile timezone changes, the date follows that setting consistently with the dashboard.
3. **Include existing imports.** Derive calendar entries from stored activities on every render, including after cloud refresh. No synthetic planned sessions or bulk rewrites are required. Existing records use filename and stored duration; names or TSS never stored cannot be recovered from normalized samples alone. Optionally enrich an exact duplicate when its original file is reimported, preserving its ID, links and samples, and reporting the metadata update. Do not require reimport for calendar visibility.
4. **Avoid double display.** If an activity is linked to a session, render one session card on the scheduled session date, using the imported duration and TSS when present. Keep the session title and existing session details/actions. Unlinked activities appear on their actual start dates. Pending duplicates remain hidden until explicitly kept. Keep canceled sessions hidden, but show an activity independently if its only linked session is canceled. Preserve existing duplicate detection and manual linking.
5. **Update the calendar UI.** Render unlinked activity cards in week and month views, including the compact dashboard calendar. Show name, duration, optional TSS and the source flag. Omit TSS when missing. Use an accessible activity style distinct from planned sessions. Keep calendar layout usable for multiple rides on one day and long names. If cards are interactive, open a read-only activity summary; do not expose session rescheduling for imported rides.
6. **Show source flags.** Use a small Strava or MyWhoosh brand icon with an accessible text label for activities whose stored source identifies that service. Show the flag on linked session cards as well when an imported activity is attached. Use the existing import source selection and filename hints, retaining source information for future imports. Do not assign a brand flag to unknown sources. Test existing and newly imported source values, including generic Device.
7. **Keep storage compatible.** Round-trip optional metadata through backup validation and cloud record encoding/decoding. Verify old backups and existing cloud records still load. The current JSON record storage should not need a SQL migration for optional fields. Preserve account isolation and the existing rule excluding imported data from AI requests.
8. **Verify.** Add parser tests for FIT TSS, GPX name and elapsed duration, missing TSS, and malformed values. Add projection/UI tests for historical imports, timezone midnight and daylight saving boundaries, multiple activities, linked/canceled sessions, pending duplicates, missing values and both calendar views. Test backup/cloud round-trips and duplicate enrichment if implemented. Use a sanitized fixture based on the provided GPX and synthetic FIT fixtures. Run the test suite, type check and production build. Verify on two signed-in devices after release.

## Importing and matching scheduled workouts

1. **Import from a workout.** Add an **Import completed activity** action to scheduled workout details. Reuse the existing FIT, TCX and GPX importer and source selector. After parsing, show the activity name, date, duration, available TSS and source flag for confirmation. On confirmation, link the activity to that workout and mark it completed. Allow selecting an already imported activity as an alternative.
2. **Suggest matches after normal imports.** For imports from Activities, compare each accepted activity with unlinked planned workouts. Use the profile-local date, compatible activity type and duration similarity. Rank candidates using deterministic rules and show the suggested workout with a **Confirm match** action. No AI or API key is required.
3. **Handle uncertainty.** Never mark a workout completed solely because a file was imported. If several workouts fit, let the user choose or skip. If no good match exists, leave the activity visible independently. For a workout-specific import with a date, type or duration mismatch, show the discrepancy and ask the user to confirm or cancel.
4. **Save links safely.** Reuse `Session.activityId` and the existing calendar change history. Check that the activity and workout still exist and are not linked elsewhere before saving. Handle duplicates by offering the existing activity where appropriate. Preserve original activity timestamps and planned workout targets. Make unlinking available and restore the previous workout status when undoing the link.
5. **Show the result.** A linked workout appears once on the calendar with its planned title, actual duration, available TSS and source flag. Keep the workout details accessible. Unmatched activities remain on their ride dates. Test both import paths, multiple candidates, mismatches, duplicate files, already-linked activities, conflicts and undo across cloud sync.

## Acceptance criteria

- Previously imported and newly imported accepted rides appear on the correct calendar day in both views and on the dashboard.
- A ride shows its name or readable fallback, its duration if known, and TSS only when present in the source.
- Strava and MyWhoosh activities show the corresponding source flag with an accessible label. Unknown sources have no brand flag.
- The supplied GPX can appear without TSS; a valid FIT TSS is shown when present.
- Linked rides do not create a second card, and planned session actions continue to work.
- Users can import directly from a scheduled workout or confirm a suggested match after a regular import. Only confirmed links mark workouts completed.
- Older records remain readable and calendar results sync across devices without sending activity data to AI.

## Scope decisions

This plan uses the profile timezone for calendar dates and moving time in preference to elapsed time. It does not estimate TSS from average power or current FTP. If calculated TSS is desired later, define a separate labeled estimate using appropriate power data and the FTP applicable on the ride date. The supplied GPX alone cannot support that calculation.
