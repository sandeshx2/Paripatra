# Paripatra

## Before running commands

- Use Node 26 from the project root. The default shell may have Node 18 and no npm. Run `bash scripts/preflight.sh` to inspect the environment. Use `bash scripts/preflight.sh -- <command> [args...]` on **each** invocation, or put an installed Node 26 bin directory on PATH and verify `node -v`. A diagnostic subprocess cannot update its parent shell.
- Check local dependencies before invoking TypeScript, Vite or npm tests. In a fresh locked checkout use `bash scripts/preflight.sh -- npm ci --no-audit`. If reusing a verified installation, match the lockfile, runtime and platform. Remove only temporary symlinks you created and never stage them.
- Use Node's test runner, never Bun. For one test use `bash scripts/preflight.sh -- node --import ./tests/register-ts.mjs --test tests/<name>.test.mjs` when the resolver exists. Check actual files before choosing commands in reduced fixtures.
- Use available tools. Check installed skill paths, binaries, browser executables and CI action tags before referencing them. Use `grep -rn` if ripgrep is missing, `rc=$?` in zsh, `git diff --cached` for staged changes, and `./.venv/bin/python -m pytest` in Python projects with that environment.

## Project workflows

When present, read [.agents/skills/paripatra-dev/SKILL.md](.agents/skills/paripatra-dev/SKILL.md) for the relevant change before editing. It owns the coupled file lists, runtime troubleshooting and targeted verification commands. Preserve these invariants even on small changes.

- Cloudflare Workers serves the site. Keep clean routes with and without a trailing slash aligned across development, preview, production and offline navigation. Never restore legacy hosting config. Use only dry runs to verify deployment.
- For Worker changes run `bash scripts/preflight.sh --check worker`. For routes run `bash scripts/preflight.sh --check routes`. Rebuild before checking HTML, routing, service-worker, SEO and bundle contracts with `npm run test:build` or `PERF_SKIP_REAL=1 npm test`. The full fast check including typecheck is `bash scripts/preflight.sh --check fast`.
- Keep strict TypeScript settings, TLS verification and the existing UI accessibility and theme contracts. Preserve private search queries at the CDN and reader-local offline caching.
- Work within the requested scope. Report commands actually executed, their outcomes and any unverified behavior. Separate a tool or login failure from a failed test.
