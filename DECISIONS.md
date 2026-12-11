# Decisions

Taken by the orchestrator (Opus) on 13 October 2026, on the owner's instruction to decide quickly and reversibly.
Each says how to undo it. The owner can overrule any of them.

| #   | Decision                                                                                                                                                                                                                                                   | Reverse                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | Two folders, one package each: `finsour-sdk` (`@finsour/sdk`) and `finsour-mcp` (`@finsour/mcp`). No workspace.                                                                                                                                            | Merge into one workspace.              |
| 2   | The MCP server depends on `file:../finsour-sdk` until the SDK is published.                                                                                                                                                                                | A version range at release.            |
| 3   | The spec is copied from the platform's working tree on `feature/0.6-flows` over `7c8d51e55`, which carries the audit's uncommitted Phase 2 contract changes (`spec/SOURCE.json`). Re-run `npm run spec:sync` and `npm run generate` once it is committed.  | n/a                                    |
| 4   | The retry rules live in `src/core/retry-policy.ts`, checked against the platform's outcome table (below).                                                                                                                                                  | Read them from the platform after F-1. |
| 5   | Spec gaps are handled here: the "exactly one of" rules, the consent literal, the always-refused document JSON body, and the response headers known in code.                                                                                                | Delete the checks after F-3.           |
| 6   | No runtime dependencies; Node 20 or later; ESM and CJS via tsup; types from `openapi-typescript`, committed.                                                                                                                                               | n/a                                    |
| 7   | The SDK sends its own `X-Request-Id` and keeps it on every response and error. Staging's proxy strips it today.                                                                                                                                            | Rename the header after F-2.           |
| 8   | Webhook types are hand-written from the platform's catalogue. Signature vectors come from the platform's own signer (`test/fixtures/webhook-vectors.json`).                                                                                                | Generate from the spec after F-4.      |
| 9   | The MCP server's defaults are the safe ones: sandbox unless `--allow-production`; a ₹100 spend cap and a ₹10 confirmation in production; consent from the human only; redaction always on; DigiLocker and penny drop off; files under `--files-root` only. | Flags, later.                          |
| 10  | Closed at 1.0: the base URL defaults to `https://gateway.finsour.io`; the staging default and its warning are gone.                                                                                                                                        | Change the default.                    |
| 11  | Published publicly from 1.0.0 under Apache-2.0; `"private"` is removed. (The MCP package follows by its own release.)                                                                                                                                      | Remove the field.                      |
| 12  | No changesets and no drift job until 1.0. One `npm run verify` per folder. (The "no GitHub CI" half is superseded by decision 16: CI on pull requests and by hand, release on tags.)                                                                       | Add them at 1.0.                       |
| 13  | Python comes later, in its own folder.                                                                                                                                                                                                                     | n/a                                    |
| 14  | A consent record needs the literal `obtained: true` from the caller; the SDK fills only `at`. The SDK never writes consent for anyone.                                                                                                                     | n/a                                    |
| 15  | In the MCP server the spend cap and the price confirmation apply to PRODUCTION only. Sandbox credit is test credit.                                                                                                                                        | Apply them to sandbox too.             |

## The retry rules, as checked on 13 October 2026

Read from `services/api-edge/src/stages/09-classify/outcome-tables.ts` (`OUTCOME_ROWS`, `FLOW_ERROR_EDGE_CODE`):

- `PROVIDER_UNAVAILABLE` (`NO_PROVIDER_AVAILABLE` 503; `UPSTREAM_UNAVAILABLE` 502 when the vendor was reached and
  answered 5xx), `TIMEOUT_NOT_SENT` (`UPSTREAM_TIMEOUT` 504) and `EDGE_INTERNAL` (`INTERNAL_ERROR` 500) are all `RELEASE`
  - `FAILED_FINAL`. So the same key only replays them, and a new key is safe for money. The SDK uses a new key only when
    it chose the key itself.
- `TIMEOUT_UNCERTAIN` (`OUTCOME_UNCERTAIN` 502) is `HOLD` + `PENDING_RECONCILIATION`. It is never retried with a new
  key.
- Every DigiLocker flow refusal, `DIGILOCKER_CONSENT_PENDING` included, is a release with nothing charged, stored under
  the key. So `waitForConsent` uses a new key after each definitive "pending", and the same key after a connection
  failure.
- What a reconciled `OUTCOME_UNCERTAIN` replays was not checked. The SDK never retries it automatically, so the answer
  does not change the policy.

## Notes from the scaffold

- `npm audit` reports four issues in the development tree (vitest 3.2.7's `tinypool`, `esbuild`). They are dev-only and
  the versions match the platform's. Upgrade them together with the platform's vitest (its F516 exceptions expire 6
  November).
- The platform's webhook signer accepts a timestamp up to 300 seconds from now in either direction. t+300 is valid and
  t+301 is stale.

## Production setup (13 October 2026, later)

| #   | Decision                                                                                                                                                                                                 | Reverse                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 16  | CI workflows trigger on `pull_request` and `workflow_dispatch` only, as the owner's org keeps CI minimal. Release workflows trigger on `v*` tags and run only when the package is no longer private.     | Add a `push` trigger on the owner's word.             |
| 17  | Publishing is npm trusted publishing with provenance, and PyPI trusted publishing. No long-lived tokens in the repositories.                                                                             | A token secret, if trusted publishing is unavailable. |
| 18  | Repository URLs `github.com/finsour/finsour-sdk`, `finsour-mcp` and `finsour-python` are placeholders the owner confirms.                                                                                | Edit the metadata.                                    |
| 19  | Remote MCP authenticates with the customer's own API key as a bearer token. Sessions are keyed by its SHA-256, and a session id is useless without its key. OAuth 2.1 waits for a platform OAuth server. | Add OAuth when the platform has it.                   |
| 20  | Remote MCP sessions never read files and never take the operator consent flag. Consent-bound tools are offered only to clients that can be asked.                                                        | n/a                                                   |
| 21  | Until the SDK is on npm, the MCP Docker image builds from the parent folder (`docker build -f finsour-mcp/Dockerfile .`), with an ignore file that admits only `finsour-sdk/` and `finsour-mcp/`.        | Build from the MCP folder after the SDK is published. |
| 22  | A release refuses while the copied spec came from an uncommitted platform tree, and a 1.0 refuses while the default base URL is still the staging gateway.                                               | n/a                                                   |

## Spec sync to development 304701b8 (December 2026)

| #   | Decision                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 23  | The SDK sends `FinSour-Version: 2026-11-01`, the version the docs pin for document jobs (lean result). `2027-01-01` is in the spec but marked not yet published, and would return full identifiers under plain names, so it is not the default. A caller can still pin it with `apiVersion`. |
| 24  | The default base URL is `https://gateway.finsour.io`, as in the docs. The staging fallback and its warning are gone.                                                                                                                                                                         |
| 25  | `vehicle.ownerMobile` and `vehicle.rcByMobile` stay in the table: they are in the spec and not internal, though the docs list 79 APIs without them. Revisit if the owner wants them off.                                                                                                     |
| 26  | The `flows` routes are not implemented: they are in the spec but not in the docs. Composite run routes are, as `composite.runs`.                                                                                                                                                             |
| 27  | Run OTP and cancel calls are never retried by the SDK (a code is single-use). The spec says they take no idempotency key; the transport still sends one, which is believed harmless and was not checked against the platform.                                                                |
| 28  | Webhook event bodies for `composite.run.*` and `ocr.result` are not typed: the spec names the events but not their bodies.                                                                                                                                                                   |
