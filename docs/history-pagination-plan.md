# Pagination for activity and import history

## Goal

Keep the Activities page easy to browse as the account grows. Add independent pagination to **Activity history** and **Import history**. Preserve import recovery, duplicate review, workout matching and calendar behavior.

## Current behavior

- Activity history renders every activity, ordered by ride start descending.
- Import history renders every import job and all its file results, with the most recently added jobs first.
- The workspace is already loaded from Supabase into the client. The cloud repository paginates its own reads and reconstructs the complete workspace.

## Proposed implementation

1. **Add a reusable pagination helper and controls.** Use a one-based page number, page size, total count and a bounded slice. Display “Showing 1–20 of 123”, Previous, Next and the current page. Disable buttons at the boundaries. Hide controls when the list fits on one page. Provide accessible labels and announce page changes.
2. **Paginate Activity history.** Start with 20 activities per page, sorted by start time descending with ID as a stable tie-breaker. Show the total count in the heading. Keep the existing source flags, linked workout labels and match actions on each row. Use an independent page state.
3. **Paginate Import history.** Start with 10 import jobs per page, sorted by creation time descending with ID as a stable tie-breaker. Keep resume, reselect and discard actions available for each job. Collapse file results by default with a summary showing result and file counts. Expand on demand and paginate expanded file results separately if a job has many files, using 20 results per page.
4. **Keep navigation predictable.** Reset the relevant history to page 1 after the user starts a new import. On background sync, keep the current page where possible and clamp it if the list shrinks. Keep both histories independent. Scroll to the relevant section heading when navigating pages. Add an active/interrupted import notice with a way to jump to the job’s page so recovery stays discoverable.
5. **Preserve other views.** Keep suggested workout matches independent of the current activity page, and retain access to remaining suggestions through Activity history. Calendar and dashboard calculations continue using the full workspace. Leave possible duplicate review separate from history pagination.
6. **Verify.** Test empty lists, exact page boundaries, final partial pages, stable ordering for equal timestamps, independent navigation, refresh after imports, page clamping and recovery of older jobs. Add UI tests for keyboard navigation and expanding file results. Run the test suite and production build.

## Scope and future scaling

Start with client-side pagination. This reduces rendered rows and browser work without changing Supabase storage or requiring a migration. The existing workspace still downloads all activities and samples. If account size makes loading slow, evaluate server-side queries for summaries and import jobs, cursor pagination, and on-demand sample loading as a separate change. Preserve account isolation and cross-device consistency in that design.

## Acceptance criteria

- Activity history displays at most 20 rows per page and Import history at most 10 jobs per page.
- Each section shows its total and current range, and navigation works independently.
- Large imports remain usable through collapsed, paginated file results.
- New imports and cloud updates do not leave either section on an invalid page.
- Older interrupted jobs remain recoverable, and matching and calendar entries remain available.
