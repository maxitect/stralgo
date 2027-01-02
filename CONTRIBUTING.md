# Contributing

Thank you for looking. stralgo is maintained by one person in their spare time, so answers can take a few days.

## What is welcome

Reports of what goes wrong, questions, ideas, and word of where the documents lost you. [Open an issue](https://github.com/maxitect/stralgo/issues/new/choose). A security or privacy problem goes [in private](SECURITY.md).

**Code is welcome too. Open an issue about it before you write any,** so that nobody works for nothing.

You keep the copyright of what you contribute, and give it under the project's licence, [AGPL-3.0-only](LICENSE). For `learner/` that includes its [additional permission](learner/ADDITIONAL-PERMISSION.md). There is nothing to sign.

Issues are public. Leave out your addon's address, keys, tokens, hostname and what you watched.

Everyone who takes part keeps to the [code of conduct](CODE_OF_CONDUCT.md).

## Setting up

Follow [_Try it with made-up data_](README.md#try-it-with-made-up-data): it gives you the database, two invented viewers and the pages. No key is needed for that or for the tests. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) shows where things are.

`pnpm dev` rebuilds the front end as you change it: reload the page. Restart it after a change under `src/`.

## Checks

```sh
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

Stop `pnpm dev` first: `pnpm build` refuses while it runs. The tests need the database of `docker compose up`. They make databases of their own beside it, named after yours with `_test`, and call no outside service. The whole suite takes a few minutes; `pnpm test <path>` runs one file.

Some changes need more:

| Changed | Also |
|---|---|
| A table in `src/db/schema/` | `pnpm db:generate`, then `pnpm db:migrate`. Never edit a migration that is on `main` |
| `src/engine/` | `pnpm backtest`, which needs a real, labelled library. Say so if you have none |
| `learner/` | `pnpm learner:lint` and `pnpm learner:test`, which need [uv](https://docs.astral.sh/uv/) |

CI runs the same checks on a pull request. What is asked of the code itself is in [`CLAUDE.md`](CLAUDE.md), which holds for people as much as for agents. The rules that matter most:

- `src/engine/` is pure: it reads no database, clock or network.
- Every threshold and weight is in `src/engine/params.ts` and in [`docs/SPEC.md`](docs/SPEC.md).
- Nothing in the code is particular to one household. Examples and tests use the invented viewers Alex and Sam, and work with one viewer as with several.
- If the code comes to differ from `docs/SPEC.md`, the same pull request changes the specification.

## Tickets

The work is cut into tickets, one file each in [`docs/tickets/`](docs/tickets/README.md): why, what is in and out, and the criteria by which it is done. A commit or pull request names its ticket, such as `(T153)`. You need not write one: an issue is enough, and becomes a ticket if it is taken up.

## Made with AI

stralgo is built with [Claude Code](https://claude.com/claude-code). Agents write the code, tests and documents from the tickets, and a second agent reviews each change. `CLAUDE.md`, `.claude/` and `docs/tickets/INSTRUCTIONS.md` are their instructions, and yours may use them too.

You may use such tools for a contribution. Then:

- say which, in a line of the pull request;
- read all of it before you send it, and be ready to explain any part;
- run the checks yourself;
- keep issues and descriptions short and in your own words.

## Versions and releases

Every package and the addon have one version, which _About_ shows. [`CHANGELOG.md`](CHANGELOG.md) says what each one brought.

The title of a pull request becomes the commit on `main`, and decides the next version while the major is 0:

| Title | Version |
|---|---|
| `fix: …` | 0.4.0 to 0.4.1 |
| `feat: …` | 0.4.1 to 0.5.0 |
| `feat!: …`, `fix!: …` | 0.5.0 to 0.6.0, under _Breaking changes_ |
| `docs: …`, `chore: …`, `test: …` and the like | No release by themselves |

A change is breaking when whoever runs an instance has something to do: a setting to add or change, a step beside `update.sh`, or an addon to upgrade in Stremio. Write that step in the pull request's description, with the title again above it, and it stands in the release:

```
BEGIN_COMMIT_OVERRIDE
feat!: the title

BREAKING CHANGE: add `EXAMPLE=true` to `deploy/.env` before the update.
END_COMMIT_OVERRIDE
```

[release-please](https://github.com/googleapis/release-please) keeps a pull request open with the next version in every file and its changelog. Choose _Approve workflows to run_ on it, so that CI checks it. Merging it makes the tag and the release on GitHub. Never change a version by hand.

`.github/workflows/release.yml` needs the repository's settings (_Actions_, _General_) to allow GitHub Actions to create pull requests.
