# Product usability v1 — bounded file-service delivery

## Authorization and product boundary
User authorized local gated commit/merge into main and bounded 24h continuation on 2026-10-28. No push/deploy.
Window: 2026-10-28T08:54:43Z → 2026-10-29T08:54:43Z; preparation counts. Model/provider: openai-codex/gpt-6.1-sol, thinking=max, two isolated writers.
Goal: small-team file storage, find, controlled sharing and recovery. No Space grants, employee policy, KB/Processing/Gateway platform or new services.
Historical Wave7 source is inherited, not accepted; old red gates remain evidence. This document is requirements, not a PASS claim.

## Persistence and compatibility
Reuse existing FileService, repository, storage, authentication and frontend request fences. No new schema/migrations, dependencies, configuration names, model/Storage/Repository/spaces.Store interface changes.
Token remains memory-only. UI capability hints are not authorization. Bound/fault fails closed; unknown Blob/chunk/index ownership is never inferred or automatically deleted.
Preserve all old test oracles, values, scales, timeouts, PRAGMA/sync/connections/TMPDIR; no schema caching or fixture timing/compression changes to green.
Copy/move semantics, if selected, remain explicit; no atomic-rename claim. Downloads handed to browser are not confirmed saved. Cancellation is not rollback.

## Exact scheduled source/test slices

### Round 1: Resolve inherited acceptance uncertainty and make primary navigation accurately describe current capabilities.
- A: Bounded REST race-budget diagnosis; conditional evidence-backed repair
- `internal/api/rest/idempotency.go`
- `internal/api/rest/idempotency_boundary.go`
- `internal/api/rest/idempotency_cached_response.go`
- `internal/api/rest/router_boundary.go`
- `internal/api/rest/space_boundary_fixture_test.go`
- `internal/api/rest/space_boundary_replay_test.go`
- `internal/api/rest/idempotency_boundary_fixture_test.go`
- `internal/api/rest/idempotency_boundary_test.go`
- `internal/api/rest/rest_race_budget_test.go`
- B: Session-aware navigation and honest storage/export context
- `web/src/Shell.tsx`
- `web/src/navigation.ts`
- `web/src/navigation.test.ts`
- `web/src/Shell.navigation.test.tsx`
- `web/src/hooks/useSessionNavigation.ts`
- `web/src/hooks/useSessionNavigation.test.tsx`
- `web/src/pages/OverviewPage.tsx`
- `web/src/pages/OverviewPage.context.test.tsx`
- `web/src/pages/access/AccessPage.tsx`
- `web/src/pages/access/BackupPanel.tsx`
- `web/src/pages/access/BackupPanel.naming.test.tsx`
- Acceptance: COMMON, including independent review of the entire inherited 72-path source plus approved round deltas.
- Acceptance: REST report distinguishes cumulative package exhaustion from the interrupted test; all old thumbnail bytes and original full-race settings remain unchanged.
- Acceptance: Any repair has before/after causal evidence and preserves replay denial, provider faults, original identities, policy checks and side-effect counts.
- Acceptance: Navigation tests cover reader, writer, actual management eligibility, anonymous/unknown/error states, direct routes and stale session completion.
- Acceptance: Export wording changes preserve archive behavior and existing download/progress/error oracles.
- Acceptance: If original full race remains red, HOLD; neither B completion nor diagnosis prose permits acceptance or round 02.

### Round 2: Preserve file-navigation context and make read failures actionable without replaying writes.
- A: Directory/view/recycle routes and exact object return navigation
- `web/src/Shell.tsx`
- `web/src/router.ts`
- `web/src/router.context.test.ts`
- `web/src/Shell.filesNavigation.test.tsx`
- `web/src/pages/FilesPage.tsx`
- `web/src/pages/FilesPage.location.test.tsx`
- `web/src/pages/files/fileLocation.ts`
- `web/src/pages/files/fileLocation.test.ts`
- `web/src/pages/files/FolderBrowser.tsx`
- `web/src/pages/files/literalFolderPath.ts`
- `web/src/pages/files/literalFolderPath.test.ts`
- B: Readable API failures with request-ID support
- `web/src/api/transport.ts`
- `web/src/api/transport.test.ts`
- `web/src/api/errorPresentation.ts`
- `web/src/api/errorPresentation.test.ts`
- `web/src/components/Page.tsx`
- `web/src/components/PageError.test.tsx`
- Acceptance: COMMON on the serial integrated candidate based on accepted round 01.
- Acceptance: Tests cover nested paths, Unicode, literal percent, plus, question/hash characters, whitespace Keys, malformed route payloads and legacy links.
- Acceptance: Enter directory, select mine/recycle, open object, return, Back/Forward and restore retain the intended context without stale rows/actions.
- Acceptance: Existing folder-input normalization and all previous cancellation, download, sharing, recovery and version tests remain unchanged and pass.
- Acceptance: Error tests cover envelope/header request IDs, malformed/non-JSON errors, plain network errors, cancellation and no automatic write retry.

### Round 3: Find files beyond the first loaded page and verify authenticated storage/sharing/recovery loops in a real local browser.
- A: Non-AI, server-paged literal Key-prefix find
- `web/src/Shell.tsx`
- `web/src/router.ts`
- `web/src/router.find.test.ts`
- `web/src/Shell.filesFindNavigation.test.tsx`
- `web/src/pages/FilesPage.tsx`
- `web/src/pages/FilesPage.find.test.tsx`
- `web/src/pages/files/fileLocation.ts`
- `web/src/pages/files/fileLocation.test.ts`
- `web/src/pages/files/FileFindPanel.tsx`
- `web/src/pages/files/FileFindPanel.test.tsx`
- `web/src/pages/files/FileFindResults.tsx`
- `web/src/hooks/useFileFind.ts`
- `web/src/hooks/useFileFind.test.tsx`
- B: Hermetic authenticated browser business E2E
- `scripts/web-product-e2e.mjs`
- `scripts/web-product-e2e-cdp.mjs`
- `scripts/web-product-e2e-flow.mjs`
- `scripts/web-product-e2e-server.mjs`
- `scripts/web-product-e2e.test.mjs`
- `scripts/web-product-e2e-server.test.mjs`
- Acceptance: COMMON on the final integrated candidate; previous Shell/file-location paths are intentionally extended only after round 02 acceptance.
- Acceptance: Find tests prove discovery after the first 200 objects, exact backend prefix/marker propagation, empty continuations, exhaustion, bad cursors and stale-client/query fencing.
- Acceptance: Find is accurately labeled prefix-only and works without AI; opening and returning preserves its scope.
- Acceptance: Run node --test scripts/web-product-e2e.test.mjs scripts/web-product-e2e-server.test.mjs.
- Acceptance: Controller runs node scripts/web-product-e2e.mjs --bin bin/aero-vault --chrome <installed-browser> --report-dir <R>/rounds/03/e2e after the controlled build.
- Acceptance: Browser evidence uses real local responses and bytes, checks permissions and share-use effects, retains failures, and explicitly excludes real OIDC/provider validation.
- Acceptance: After acceptance, queue is exhausted: idle/observe until deadline, with no additional feature rounds.

## Validation and controlled integration
Each writer has exact disjoint paths, independent worktree, actual source snapshot and report; no model Git writes. Controller alone assembles and merges.
Before source acceptance: controlled UI build, make check, python3 cli.py accept, original full make test-race, make web-check → make build → make web-smoke, diff/scope/hash and a fresh adapter-enforced read-only review.
Go uses GOMAXPROCS=4 GOFLAGS=-p=1, tests umask022, original package300s race budget. No test skips, weakened assertions or larger budgets.
Vite-generated embedded UI artifacts are controller build outputs under internal/webui/static/app, never hand-edited by writers; their exact add/delete/hash manifest is captured.
Failed work/source/branches stay preserved. Only source with green current gates and review is committed and fast-forward merged into local main. No force/reset/clean/stash or remote fetch/push.
Watcher may recover verified process crashes with bounded backoff, not deterministic gate/auth/scope failures. It never extends the deadline or refills invocation budget.
External PG/Qdrant/identity/storage/KMS, production, sustained real users and business browser E2E are unverified unless explicitly recorded. Costs unknown. Full B/Space product is not claimed.

## Round03 explicit continuation — 2026-10-30

- User explicitly requested continuation after the original window ended. This separate bounded window is 2026-10-30T01:23:26Z → 09:23:26Z; preparation counts. Original failures, deadline, reports and accepted rounds01/02 remain history, not rewritten.
- Retain the 19 round03 source paths and previous regression oracles; do not redo accepted main `aa60f7601ab48293dfec7b9d826b28dcb1da3ef2`. Codex/max roles remain isolated; no remote fetch/push/deployment.
- Repository diagnostic: one unchanged full-package race passed at 275.171s, plus one focused profile. Neither establishes the old 300.022s failure cause or a fix. No removable required migration fixture was identified; repository code/tests, migration semantics, physical SQLite, input/timing/PRAGMA/sync/connection/TMPDIR and original budgets stay frozen.
- The readonly script audit report was schema-rejected and is retained as such. Controller source inspection independently identified a direct-child-only shutdown/unbounded pipe-close lead; actual process regressions must prove it before any fix claim.
- Only new correction: the already-listed `scripts/web-product-e2e-{server,cdp}.mjs`, `scripts/web-product-e2e.mjs`, and the two existing Node test files. No edit to business flow, frontend/find or Go. Existing test files remain exact byte prefixes; append regressions/imports/helpers only.
- Require real owned parent/descendant fixtures for inherited pipes, ignored stdio and TERM resistance, plus an independent owned sentinel. Preserve the five-second TERM grace; terminate only known owned groups, bound terminal cleanup, record uncertain outcomes and retain redacted failure evidence. Do not claim all processes stopped without observed cleanup outcomes or universal containment of escaped descendants.
- Fresh controlled assets, all original seven full gates, rebuilt-current-browser business E2E, independent readonly acceptance, actual precommit and exact-tree local ff-only merge remain mandatory. No same-source failed-gate fishing or performance-fix claim from a green repeat.
- A live main lock is never broken. Analysis/implementation may only use independent owned worktrees; main integration separately requires its native lock and unchanged baseline. Any drift, exhausted budget, unresolved gate or provider fault holds delivery.
- These continuation requirements and diagnostics are not round03 acceptance. Final integrated browser checks, all current full gates, review and merge remain pending at this checkpoint.

## Approved thumbnail fixture cleanup exception — 2026-10-30

- User approved one additional bounded corrective allowance, not resetting earlier2/2 corrections,16 model calls or the09:23:26Z deadline. Only `internal/api/rest/thumbnail_test.go` may change beyond the held slice, plus append-only entries in this spec and CURRENT_SPRINT.
- Only `TestThumbnailMidDecodeCancelWritesNothing`, `TestThumbnailMidDecodePostReadCancelWritesNothing`, `TestThumbnailMidDecodePostReadDeadlineIs504` and indispensable small `thumbnailTestFixture*` helpers may change. All other declarations and original assertion/timer/input contracts stay frozen.
- Register repository cleanup immediately after successful Open, before Migrate; cancel/unblock/join the request worker before Close. Observe Close errors and prove the actual closed state after cleanup with an uncanceled context; canceled/deadline/I/O errors are not closure proof. Preserve original success-path handshakes,64×64 inputs, physical independent t.TempDir/Open/full Migrate,5s/100ms/300s budgets and every response/header/cause assertion.
- Attach closure observation to the three existing useful lifecycles; no extra empty full-migration fixture. Suppress only Close for a real assertion-red, finally restore exact bytes/hash and obtain the same regression green. Keep command/exit/diff/hash evidence. No schema-cache/PRAGMA/sync/connection/TMPDIR/compression/input or production changes.
- Prior REST trace300.416s and focused observation are diagnostics, not repair evidence for the historical timeout. Existing schema seeds were inherited from7dabe7f; real Migrate invocation on seeded files does not mean fresh per-fixture full application. These three direct fixtures remain uncached and unchanged in preparation semantics.
- Only actual new-source original seven complete gates, current rebuilt authenticated business E2E, fresh readonly product review and real precommit can permit a local ff-only merge. No same-source failed-gate retry, push or deploy. Implementation and all new-source checks are pending at this contract checkpoint.

### Cleanup implementation evidence — 2026-10-30 06:43 UTC

- Implemented the three approved lifecycles only, with `thumbnailTestFixtureRepository` (33 lines) and `thumbnailTestFixtureWorker` (21 lines). Registration after Open and before Migrate is observer then Close; LIFO executes request cancel/unblock/join, actual Close, then observation. Original explicit release remains; cleanup checks whether that channel is already closed. A failed cleanup join records an error and keeps the database alive while waiting under the unchanged package alarm.
- The sole added import, `database/sql`, obtains its unexported closed sentinel by identity from a lazy reference handle closed before any connection or migration. `errors.Is` compares the real repository Ping against that sentinel, using independent `context.Background()` contexts after Close, not error text or generic nonnil errors. This adds no connected/physical/full-migration fixture. Close errors fail; the missing-Close assertion is recorded before fallback Close.
- Mechanical AST/byte guard `03-ast-guard` exit 0: removing only the two helpers, six registration calls and added import restores the original file byte-for-byte. Every original statement/comment, 64×64 pngBytes call, fresh t.TempDir/dl.db/Open/full Migrate/local store, handshake, response/header/Timeout/504 assertion and 5s/100ms budget is unchanged; no schema-seed/cache helper changed.
- The initial regression red IS the real Close-suppression experiment: `05-close-suppressed-red` exit 1, all three original tests fail specifically with `thumbnail fixture missing Close: Ping=<nil>`, not compilation, timeout or skip. Only the owning Close callback was suppressed; observer/fallback and request cleanup were unchanged. Exact inverse restoration immediately followed, with byte comparison and empty restored-vs-before diff. Before/restored SHA256 `aea27a0c6c536f4765415697ed0ccba3b5ab4e46ea1d244a793308970de759de`; injected `a8161b35160fe9a2d306e1dc78ebfed7b60fa5b4d90a967c7bfd8109f779e90d`. No redundant injection run was needed.
- Identical original-three selector after restoration: `06-close-restored-normal` exit 0 (package 0.790s), `07-close-restored-race` exit 0 (3.276s), all three PASS, no race report; logs show join → Close → closed-state Ping in each case. Both use `go test [-race] -v -count=1 -timeout 300s ./internal/api/rest/ -run <exact anchored three-test selector>`, GOMAXPROCS=4, GOFLAGS=-p=1, GOPROXY=off, GOSUMDB=off, subprocess umask 022. `01-gofmt` on the sole allowed Go file and `08-rest-vet` (`go vet ./internal/api/rest/`) both exit 0.
- Exact argv/exit/log, original/before/injected/restored bytes, injection diff and hash/restoration proof are under `/home/u1/.abr/projects/aero-vault-5c281c8a1991a53d/runs/product-round03-resume-codex2-20261030T012326Z/cleanup-fix-001/writer/evidence/`, especially `05-close-suppression.diff`, `06-fault-injection-restoration.json` and the named command artifacts.
- These are bounded cleanup/regression results, not a historical timeout/performance fix or product acceptance. Full package/macros, current business browser, independent review, precommit and merge were not run by this writer. Initialization-Fatal/failed-join/driver-Close-error paths have structural cleanup/error handling but were not separately fault-injected. Real external/production verification remains absent; earlier failures, approved corrections and deadline remain unchanged.

- DELIVERY24 b01-b: Preserve manually entered share-target identity; spec `docs/requirements/product-delivery24-v1.spec.md`, old ROUND04 remains separately held until actual complete acceptance.
