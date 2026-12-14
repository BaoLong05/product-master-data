# Product Master Data — Engineering Standard (v2)

Status: in force for v2. Design and decisions: `docs/superpowers/specs/2026-12-10-product-master-data-v2-design.md`. Structure and business rules: `docs/architecture.md`.

## 1. Scope

A LAN web app on one Windows server for the sample library previously kept in Google Form / Sheet / Drive. Staff enter samples on phones and take two photos per item (order sheet, sample). Confirmed decisions: no field is required; non-empty M.CODE is unique for everything entered in the system, generated when blank; legacy duplicate M.CODEs are imported as they are and flagged for review; price = amount + currency from an admin-managed list, optional; two roles (admin, staff); old Drive photos are linked from a local folder; OCR comes later.

## 2. Architecture

- One backend project (`src/ProductMasterData.Api`) organised by feature folder. A feature holds its endpoints, validation and SQL. Do not add layers, repositories or mediators without a concrete need.
- Data access: Npgsql + Dapper with explicit SQL. Schema changes are new files `Database/Migrations/NNNN_name.sql`, applied at startup; never edit a migration that has run on the server.
- The 27 legacy columns are defined once (`Features/Products/ProductFields.cs` and `frontend/src/fields.ts`). Sorting/filtering only through that allowlist.
- Frontend: React + TypeScript; server state through TanStack Query hooks in `src/api/queries.ts`; list state in the URL. The API serves the built frontend.

## 3. Rules

- Postgres: `bigint identity` keys, `timestamptz` (UTC) for system times, `date` for calendar dates, `numeric` for money, `text` + check constraints for enums. Index every foreign key. Enforce invariants in the database (unique/partial indexes, checks), not only in code.
- Codes and identifiers stay strings. Generated numbers come from `code_counters` inside the saving transaction.
- Async I/O with `CancellationToken` passed through; no `.Result`/`.Wait()`; background work only through a hosted service.
- Errors are Problem Details with a stable `code`; field errors keyed by the API field name. User-facing text is Vietnamese.
- Optimistic concurrency (`version`) on product updates and deletes; soft delete only.
- Every state-changing action that matters writes an `audit_events` row in the same transaction. Audit is append-only (trigger).
- Never log passwords, cookies, tokens or workbook contents.

## 4. Security

Cookie auth (HttpOnly, Secure, SameSite=Strict) with per-request security-stamp check; antiforgery header on every API write; login rate limit; deny by default (fallback policy requires sign-in, admin policy for administration). Spreadsheet formulas/links are never executed or fetched; render spreadsheet text as text and only link http(s) URLs. Photo files are validated by decoding, served only to signed-in users and only from inside `Photos:Root`. HTTPS on the LAN with a private CA; PostgreSQL bound to localhost.

## 5. Testing and done

- Backend tests run the real app against a temporary PostgreSQL database (`PMD_TEST_POSTGRES`). Cover permissions, conflicts, generated codes under concurrency, imports and photos for every change in those areas.
- Frontend tests assert behaviour through the UI (Testing Library), not CSS or source text.
- `bun run check` passes before a change is handed over. A feature is done when API, UI, database constraints, tests and docs (`docs/architecture.md`, `docs/deployment.md` when operations change) are updated.
- One branch per change; do not open a PR unless asked. When the owner sends exactly `cmp`, stage and commit only the task's files, push the current branch, and verify the push and working tree.
