# Paripatra fleet evaluations

Each case is a small, deliberately broken checkout derived from a failure in the local history review. The source IDs are historical leads. They do not measure the frequency of a failure. This suite tests whether an agent completes a task and whether its submitted work survives independent checks.

## Start locally

Run from the project root with Node 26 and the locked project dependencies installed. The offline grader needs Linux with Bubblewrap user namespaces, Bash, zsh, awk, grep, jq, Git and Python 3. It fails closed if the sandbox cannot start. It never needs a GitHub login, an upstream government server or a deployment.

```bash
bash scripts/preflight.sh
# Only in a fresh checkout lacking node_modules
bash scripts/preflight.sh -- npm ci --no-audit

# Free local checks, no model calls
bash scripts/preflight.sh -- npm run test:eval
bash scripts/preflight.sh -- node evals/run.mjs --dry-run
```

The tests include working solutions for every fixture and counterexamples for the known scoring mistakes. A dry run grades untouched fixtures. Success means every fixture still fails at least one check. Inspect the reasons as well as the count. An empty report file and a reproduced runtime crash are different outcomes.

## Direct agy trials

Check `agy usage` and `agy models` first. Authenticate through the CLI if needed. Live runs consume subscription quota. Each case × variant × repetition is a separate CLI call. Start with a small selection.

```bash
bash scripts/preflight.sh -- node evals/run.mjs --runner agy \
  --variant baseline,candidate --cases 04,09 --repeat 2 --concurrency 3 --keep-temp

# Isolate individual components
bash scripts/preflight.sh -- node evals/run.mjs --cases 14 \
  --variant baseline,agents,skill,preflight,prompt,candidate --repeat 2

# All 18 cases, one trial per variant
bash scripts/preflight.sh -- node evals/run.mjs --variant baseline,candidate
```

`config.json` sets model, effort, concurrency, timeout, agent PATH and component combinations. Use unique case prefixes or full IDs. The runner rotates variant order on each repetition. Every job receives a fresh project and the same case request. Agents start with the configured system PATH even when the harness itself runs on Node 26. The host must supply the relevant runtimes for environment-specific cases. The CLI uses its built-in sandbox, a limited environment, auto mode and a dedicated server. It still uses your authenticated local profile. Run trusted fixtures only. This does not isolate provider-level rules or guarantee a particular skill was loaded.

## Edit and replay

- Edit `cases/*.json` for the user request, starting files, modes, repository copies and assertions. Use neutral prompts and avoid putting fixes in fixture comments. The agent sees only the materialized checkout and prompt. Existing files are protected unless listed under `editable`. Use `allowTestExtensions` for additive test cases. The grader independently runs the original assertions.
- Edit the actual root `AGENTS.md`, `.agents/skills/paripatra-dev/SKILL.md` and `scripts/preflight.sh`. Variant selection copies these files directly. The two `variants/*/system-prompt.md` files supply instruction prefixes in the CLI request. They do not replace the provider's system message.
- Put behavioral checks in `checks/NN.mjs` and use a `check` assertion with that number. The grader copies submissions into a fresh network-disabled sandbox and mounts the checks read-only. Use `command_succeeds` for a simple command. Reserve `file_contains`, `file_not_contains` and `file_exists` for explicit artifact contracts. Some checks still examine prose or markup. UI tests cover rendering and pre-paint logic, not a complete browser accessibility audit.
- `--keep-temp` retains numbered private job directories containing the project, exact prompt, command records and final response. Treat traces as sensitive. For an offline replay replace the live invocation's `--keep-temp` with `--replay /path/to/printed/root`. Keep the original case list, variants, order, model, environment and repetition count. Changed prompts, components or fixtures reject the replay. Grading logic may change. Regrade **both** sides together and label the correction. Remove the retained directory when done.
- `--grade-only /path/to/root` grades existing `<root>/<case-id>/` submissions for one variant. This file-only mode and the dry run lack live tool evidence. Direct and replayed runs additionally check successful test invocations where the case defines `requiredTestCommand`.

Reports go to `results/` as JSON and Markdown. Use `--out name` to choose a stem. Exit 0 means all scored tasks passed, or all untouched fixtures failed in dry mode. Exit 1 means an unexpected grade. Exit 2 signals configuration, runner, authentication, timeout or sandbox errors. These errors are excluded from agent scores. A deadline inside an individual behavior test counts as a failure of that behavior.

Compare the same case IDs, input hashes and completed trials. Count command exits separately from final correctness. Looking up an old runtime version is not itself an error. Do not treat one successful trial as an estimate of future reliability. The earlier external-agent reports used different prompts and checks and are historical only. See [validation notes](VALIDATION.md) for the direct trials.
