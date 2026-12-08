# Instructions for AI agents

## Commands

Use the scripts in `package.json`, not the tools directly. The repository uses Yarn 1 (classic). The Node version is in `.node-version`.

* Format: `yarn format` (Prettier over `src`).
* Lint: `yarn eslint`
* Test: `yarn test` (Jest), e.g. `yarn jest src/compiler` for one folder. The Conductor build has its own: `yarn build:conductor`, `yarn typecheck:conductor` and `yarn test:conductor`, which CI runs too.
* Build: `yarn build` (tsc); `yarn build:lib-info` also regenerates the library information. `dist/` and `dist-conductor/` are the output; they are not committed.
* In a git worktree, run `yarn install` there first.

## Comments

* Write no comment by default. Add one only to say why: a constraint, a non-obvious decision, a workaround, an invariant, or a trap.
* Never say what the code already says. Never tell history: no issue or pull request numbers (a TODO is the exception, below), review findings, "used to" or "previously". That belongs in the commit message and the pull request.
* No commented-out code. Delete it; git remembers.
* A TODO links an issue: `TODO(#123): ...`. This is the one place for an issue number in a comment, because the link is what keeps the TODO from rotting.
* When you change or delete code, fix or delete the comments about it.
* Documentation comments only on exported API (`yarn jsdoc` builds the API documentation from them), one to three lines unless they state a contract.
* Generated, never hand-edited: `dist/` and `dist-conductor/` (not committed).
* To clean up existing comments, follow the guide <https://docs.sourceacademy.org/developer/comment-cleanup> (source: `app/developer/comment-cleanup.md` in the `docs` repository).
