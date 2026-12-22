# Contributing to Tidy

Thanks for helping. Tidy is a VS Code formatter whose main promise is safety: before it writes anything, a guard proves that the output is equivalent to the input, and if it cannot prove that, the file is left untouched.

## Prerequisites

- Node.js 22 or later (CI runs on Node 22 and 24)
- npm (the lockfile is `package-lock.json`)
- VS Code 1.84 or later, to run the extension and the integration tests

## Setup

```sh
npm ci
npm run compile
```

`npm ci` installs exactly what the lockfile says. `npm run compile` builds the production bundle into `dist/`.

To try the extension, open the repository in VS Code and start the **Run Tidy Formatter (Extension)** launch configuration (F5).

## Tests

```sh
npm run test:unit          # mocha unit tests, no VS Code host needed
npm run test:integration   # runs in a real VS Code host (downloads VS Code on first run)
```

Other checks that CI runs:

```sh
npm run typecheck
npm run lint
npm run check:bundle
npm run check:chunks
```

Write a failing test first, then the code that makes it pass.

## Project rules

These rules are not style preferences. Changes that break them are not accepted.

- **The guard never becomes more permissive without proof.** A change to `src/safety/guard.ts` must be stricter, or must be shown to be identical in behaviour. If it accepts more input than before, the pull request must include pairs of inputs that stay refused, with tests.
- **No save hooks.** Tidy formats when the user asks it to. It does not write files on save by itself.
- **No telemetry and no network calls.**
- **No setting is written without a summary the user has confirmed.**
- **The documentation is tested.** `README.md` and `docs/*.md` are checked by `test/unit/docs`. If you change behaviour, update the page and the test together.
- **Public text is in English**, without em dashes.
- **Keep the diff small.** Do not reformat unrelated code.

## README images

The before/after images in `media/before-after/` are committed PNG files, because the Marketplace does not render SVG reliably. Regenerate them with `node scripts/build-visuals.mjs` once `samples/out/` matches the real engine output.

## Commits

Use conventional commit messages in English, with a short subject:

```
<type>: <description>
```

Types used in this repository: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.

## Proposing a change

1. Open an issue first for anything larger than a small fix, so the approach can be agreed.
2. Fork the repository and create a branch from `main`.
3. Make the change, with tests, and run the checks above.
4. Open a pull request. The template asks for a short summary and the checks you ran.

For a formatting bug, the most useful report is the smallest input that reproduces it. The **Tidy: Report an Issue** command in VS Code fills in your versions for you.

## Security

Do not report security problems in a public issue. See [SECURITY.md](SECURITY.md).

## Code of conduct

Participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
