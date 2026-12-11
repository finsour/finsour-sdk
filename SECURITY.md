# Security policy

## Reporting a vulnerability

Email **security@finsour.io**. This address is a placeholder that the owner confirms before the first release.

Please do not open a public issue or pull request for a vulnerability. Tell us:

- the version of `@finsour/sdk` (`npm ls @finsour/sdk`) and the Node version;
- what you found, and the smallest steps that show it;
- what you think an attacker gains.

Do not send an API key, a webhook secret or anyone's personal data. A sandbox key (it starts with `fs_test_`) that you created for the purpose is the most we ever need, and usually we need none. If you did send a real key by mistake, revoke it in the FinSour console first, then tell us.

We will acknowledge the report, keep you informed while we fix it, and credit you in the release notes if you want that.

A weakness in the FinSour platform itself (the gateway, the console, the wallet) belongs at the same address. This policy covers the SDK, but we would rather receive it twice than not at all.

## Supported versions

While the SDK is in beta (versions below 1.0), only the **latest release** receives fixes. Upgrade to it. From 1.0, the latest minor version of the latest major receives security fixes, and the policy is restated here.

## What the SDK never logs

The SDK logs error codes, attempt counts and delays, and nothing else. It **never** logs, and never puts in an error message:

- the `input` of a call;
- the `data` of an answer, which holds personal data;
- your API key, or any part of it;
- a webhook secret.

`JSON.stringify(error)` lists a fixed set of fields (the code, the request ids, the idempotency key and similar), and never your input, the answer's data or your key. The messages for a missing or malformed key never contain the key.

This is a rule the code keeps, not a promise about your code. Your own logging is yours: log `error.code`, `error.requestId` and `error.clientRequestId`, and keep inputs and answers out of logs, because they are personal data.

## Server-only use

An API key is a secret that spends money. **Use the SDK on your backend only.**

- The platform refuses a key sent from a browser, and the SDK refuses to start where `window` exists (`UNSUPPORTED_RUNTIME`). Do not work around either.
- Read the key from the environment (`FINSOUR_API_KEY`) or a secret manager. Never write it in code, in a repository, in a build script or in a front-end bundle.
- Use a sandbox key (`fs_test_`) for development and tests, and a production key (`fs_live_`) only in production.
- Verify every webhook with `verifyWebhook` on the **raw** body, answer 400 to a refused delivery, and process each `event.id` once.
- Record the person's consent yourself. The SDK passes your statement on (`obtained: true`) and cannot check it.

## Supply chain

- The package has **no runtime dependencies**, so installing it adds nothing else to your tree.
- Releases are published from GitHub Actions with npm provenance and trusted publishing, and the repository holds no npm token. `npm audit signatures`, run in your project, verifies the registry signature and the provenance of each version. A version that was published by hand has no provenance, and its release notes say so.
- A release is built from a committed copy of the platform's API description (`spec/SOURCE.json` records the platform commit), and the build refuses a tree where that copy was not committed.
