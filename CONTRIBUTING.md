# Contributing to @finsour/sdk

This is the TypeScript SDK for the FinSour verification API. The Python SDK, `finsour`, is its twin: the same retry rules, the same error codes, the same refusals and the same webhook test vectors. A change in behaviour lands in both. `DECISIONS.md` holds the decisions taken and how to reverse each.

Contributions are accepted under the project's licence, which the owner adds before the first release (see `RELEASING.md`). Report a vulnerability as `SECURITY.md` says, never in a public issue.

## Set up

Node 20 or later (`.nvmrc` names the version development uses):

```bash
npm ci
npm run verify
```

`npm run verify` is the whole gate: generate check, typecheck, lint, format check, tests and build. A pull request runs it on Node 20, 22 and 24.

## How a change is made

- **Run `verify` once per change set, not after every edit.** Write the code and its tests, then run it. A change is not done until its tests exist.
- **`spec/` and `src/generated/` are generated.** Never edit them by hand. `spec/` is a copy of the platform's published API description, and `src/generated/` is written from it. Regenerate in this order: `npm run spec:sync`, then `npm run generate`. `spec:sync` reads the platform checkout beside this folder (`../finsour`), so it is a job for the FinSour team. `npm run generate:check` fails when the two disagree.
- **The retry policy is changed only together with the platform.** `src/core/retry-policy.ts` is the one place the rules live, and it is checked against the platform's outcome table. `OUTCOME_UNCERTAIN` is never retried with a new key: that is how a customer is charged twice. If a rule is unsure, the SDK does not retry.
- **Branch on `error.code`, never on the HTTP status.** `found: false` is a 200, not an error.
- **Money is a decimal string in paise.** Never use `Number()` or a float on it.
- **Keep personal data out of everything.** Never log an input, an answer's data, an API key or a webhook secret. Tests and examples use the spec's sandbox values (for example `MH12AB1234`), or values made at run time that fail the checksum. Never write a checksum-valid Aadhaar, GSTIN or PAN as a literal.
- **No runtime dependencies.** The package uses Node's own `fetch`, `FormData` and Web Crypto.
- **Do not name a vendor** (a provider behind an API) in code, comments, docs or errors. The customer sees FinSour only.
- **Style is the house prettier** (no semicolons, single quotes, width 100): `npm run format` writes it. Comments say why, and record what was rejected when the choice was not obvious.

## Pull requests

- Say what was wrong and what the change establishes, not a list of the files it touched.
- Add a line to `CHANGELOG.md` under `Unreleased` for anything a user of the package can see.
- CI runs on pull requests and by hand. It has no push trigger, on purpose.
