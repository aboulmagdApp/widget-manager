# Contributing

Open an issue before starting a large change. New runtime dependencies need agreement first.

## Setup

Node 24.15 or newer within the 24 line.

```sh
npm ci
npm run verify         # build, typecheck, lint, test, pack, consumer install
npm run test:react18   # needs the network
npm run build:examples && npm run test:e2e   # needs Google Chrome
```

## Rules

- The core owns all widget state and has no runtime dependencies and no DOM access. Adapters only render snapshots and call operations.
- A UI behaviour change in the DOM adapter usually needs the matching change in the React adapter.
- Update the matching page in [guides](guides/) when behaviour changes.
- Public type changes need a case in `scripts/consumer-test.mjs`.
- Comments explain why, not what.

Contributions are accepted under the [MIT license](LICENSE).
