---
id: T167
title: "The app as an image to pull"
type: feat
milestone: M7
epic: E9
depends_on: [T153]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §10.6", "SPEC §10.9"]
skills: [docker-skills:docker-build-strategies]
---

# T167: The app as an image to pull

## Context

Running stralgo means cloning the repository and building the image on the server. On a laptop the build takes 22 seconds without a cache (2 January 2027, besides the base image); a small server or a Raspberry Pi takes far longer and may lack the memory. The image is 585 MB, about 113 MB compressed. Releases have versions since T153, so an image can carry the same one.

## Scope

**In**

- A workflow that builds the app's image when a release is made, for `linux/amd64` and `linux/arm64`, and pushes it to GitHub's registry as `ghcr.io/maxitect/stralgo`, tagged with the version, the minor version and `latest`.
- `LICENSE` and the licences of the packages inside the image, and its labels for source, version and licence. Neither image copies them today (`.dockerignore` is an allow-list).
- `deploy/compose.yaml` names the image, and still builds from source for whoever asks for it.
- `deploy/update.sh` pulls instead of building, and keeps its order: pull, migrate, rebuild, restart, check.
- `deploy/README.md`: a start from three files (`compose.yaml`, `config.json`, `.env`), with the clone as the other way.
- CI starts the built image against an empty database and reads `/health` before it is pushed.

**Out**

- Images of the learner. `learner-gpu` holds NVIDIA's libraries, whose terms and the AGPL do not go together (D88), and the CPU one has its own weights and permission to settle. Both go on being built at home.
- A build for every commit on `main`.
- The steps of the curator that run on the server with Claude Code: they need the files of `curator/`, so they keep the clone.

## Notes

- **The release does not start another workflow.** `release.yml` makes it with the workflow's own token, and GitHub starts no run for what that token does. So the image is built by a job of the same workflow, after the step that says a release was made, with `packages: write` for that job alone. Show it with a dry run.
- **The version has to be right on the first try**, since a tag that was pulled should not change. Build and test first, push last; and give the workflow a way to be started by hand for a release whose image failed.
- `dist` holds four helpers of tests, as `tsconfig.build.json` leaves out neither `src/db/test-learners.ts` nor `src/sources/test-jev.ts`. They do not belong in an image: mend it here.
- **Going back a version** becomes a matter of naming an older tag, but migrations only go forward: `deploy/README.md` says what holds.
- AGPL section 6: whoever passes on the image must offer the source of that very version. The label and _About_ point to the repository; the tag of the release is that source.
- The first push makes a package that is private: the maintainer makes it public once.
- An instance that builds today must go on working after its next `update.sh` with no step by hand, or the change is a breaking one and says so.
- Sign the image or attest its provenance with GitHub's own action, if that costs no secret to keep.

## Human steps

1. Make the package public after the first push.
2. Approve the change of the instance that runs.

## Acceptance criteria

- [ ] **AC1**: A machine without the repository reaches `/health` 200 from the three files.
  - _Verify (cli):_ on a clean machine or VM, with the time, on amd64 and on arm64.
- [ ] **AC2**: The image says what it is.
  - _Verify (cli):_ `docker inspect` shows version, source and licence; the licence files are in it; the version equals the release's.
- [ ] **AC3**: An instance that was built at home updates by `update.sh` alone and keeps its data.
  - _Verify (cli):_ an install of the release before, updated; rows and accounts are still there.
- [ ] **AC4**: Nothing private is in the image.
  - _Verify (cli):_ its files are listed, and there is no `.env`, `config.json`, `.private/` or capture.
- [ ] **AC5**: The learner's images are not published.
  - _Verify (code):_ the workflow names one image.
- [ ] **AC6**: An image follows each release, and nothing else makes one.
  - _Verify (cli):_ the workflow on a fork or with a stand-in: a release, a push without one, and a build that fails, after which nothing was pushed.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2). It changes `deploy/` and a workflow, so the pull request has the label `full-ci`.
