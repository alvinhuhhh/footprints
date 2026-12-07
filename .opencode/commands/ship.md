---
description: Review changes, update docs, verify build/tests, commit, and push to GitHub
---

Run a complete pre-release pipeline for the current changes:

1. Invoke `@reviewer` to inspect the current `git diff` and `git status`. If `@reviewer` flags any critical bugs or secret leaks, stop and summarize them so they can be fixed first.
2. Invoke `@documenter` to check if `README.md` or `architecture.md` need updates based on the changes, and update them if needed.
3. Invoke `@shipper` to run `npm run build`, verify tests, commit all code and documentation changes with a clean conventional commit message, and push to GitHub.