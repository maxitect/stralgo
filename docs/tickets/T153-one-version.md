---
id: T153
title: "Every package has a version, and a release says what changed"
type: chore
milestone: M7
epic: E9
depends_on: [T152]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §8.2", "SPEC §8.3", "SPEC §10.6", "SPEC §11"]
skills: []
---

# T153: Every package has a version, and a release says what changed

## Context

The maintainer asked on 2 January 2027 for semantic versions on all packages. Today `package.json` and `learner/pyproject.toml` say `0.0.0`, `web/package.json` has no version, the addon's manifest has a `0.3.0` written by hand, and the repository has no tag and no release. Nobody can say which version an instance runs, or what an update brings.

## Scope

**In**

- One semantic version for `stralgo`, `@stralgo/web`, `stralgo-learner` and the addon's manifest.
- Releases made from the commit titles on `main`: the version, a `CHANGELOG.md`, a tag `vX.Y.Z` and a release on GitHub.
- The version shown on _About_ and printed by `deploy/update.sh`.
- What counts as a breaking change, written down.

**Out**

- Publishing to npm or PyPI, and prebuilt images.
- Versions of the engine's strategies, the learners and the dossiers, which count something else.
- Updating an instance from a tag instead of `main`, and telling an admin that a new version is out.

## How it is built

1. **One version for all.** The three packages are built from one commit and deployed together, so separate numbers would only raise the question of which go together. Every package still carries it in its own file.
2. **It starts at `0.4.0`.** The manifest is at `0.3.0` and must not go back, and _Status_ and `deploy/README.md` name `0.3.0` as the version from which the addon reports the player's events. That stays true.
3. **What a number means** while the major is 0: a fix raises the patch; a feature or a breaking change raises the minor. A breaking change is one that asks something of whoever runs an instance: a setting to add or change, a step beside `update.sh`, or an addon to upgrade in Stremio. It is marked with `!` in the commit title, and its step stands in the release. `1.0.0` is the maintainer's to call.
4. **The tool.** `release-please` is proposed: squash-merged titles already follow Conventional Commits. It keeps one pull request open with the next version and its changelog, and merging that pull request is the release. Read its current documentation first. If it cannot keep all the files of step 5 at one version, say so in the report and take the smallest thing that does.
5. **Every place that holds the version moves in the same commit**: the two `package.json` files, `learner/pyproject.toml`, and the project's own entry in `learner/uv.lock`, or a locked install of the learner may fail.
6. **The server reads it from `package.json`**, which the image already holds, in one place. The manifest and _About_ take it from there, and the `0.3.0` in `src/addon/manifest.ts` goes.
7. **The manifest's version changes with every release from now on.** Check in `stremio-core` what a client does with an installed addon whose version differs. If it asks the household for anything, leave the manifest a version of its own, which changes when the manifest does, and record that in the decision.
8. **Rights.** The release workflow is a file of its own, with the rights it needs and no more; `ci.yml` keeps its read rights. A pull request opened with the workflow's own token starts no run of CI: say in the workflow's comment how the release pull request is checked.
9. **The changelog is public.** It is made of commit titles, so the rules of `INSTRUCTIONS.md` §4 hold for it. It begins at `0.4.0`, with one line for what came before.
10. **Documents.** The README says how a title becomes a version; SPEC §8.2 and §8.3 name the version; §11 gets a decision.

## Human steps

1. In the repository's settings on GitHub, under _Actions_, _General_, allow GitHub Actions to create pull requests (only if the tool chosen needs it).
2. Merge the first release pull request, or tell the orchestrator to.

## Acceptance criteria

- [ ] **AC1**: Every package has the same version.
  - _Verify (unit):_ a test reads the files of step 5 and fails when one differs. Change one by hand to see it fail.
- [ ] **AC2**: The running instance says its version.
  - _Verify (api, browser):_ `/manifest.json` and _About_ show the version of `package.json`, from a local run and from the built image. If step 7 gave the manifest its own, it shows that one.
- [ ] **AC3**: The next version follows from the commits.
  - _Verify (cli):_ a dry run over made-up commits: a `fix` gives a patch, a `feat` a minor, a `feat!` a minor with its step in the notes, and `docs` alone no release.
- [ ] **AC4**: An installed addon goes on working.
  - _Verify (code):_ the report quotes the lines of `stremio-core` that step 7 rests on.
- [ ] **AC5**: The learner installs from its lock after a change of version.
  - _Verify (cli):_ `uv sync --locked` in `learner/` exits 0.
- [ ] **AC6**: An update says where it went.
  - _Verify (cli):_ `deploy/update.sh` ends with the version that now runs.
- [ ] **AC7**: The first release exists.
  - _Verify (human):_ the tag `v0.4.0` and its release are on GitHub. Handed back.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2). It changes `deploy/` and a workflow, so the pull request has the label `full-ci`.
