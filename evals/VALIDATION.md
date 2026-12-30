# Validation on 30 December 2026

The earlier 8/9 and 5/5 reports used different case lists and weaker checks. They cannot establish an improvement. The direct trials below used the installed `agy` CLI with `gemini-helium-high`, high effort, the same starting PATH for each variant and Node 26.15.1 for grading. Each live job started in a fresh directory. The candidate included the project instructions, skill, preflight helper and an instruction prefix. The skill-only variant included just the skill alongside the baseline prompt.

## Direct trials

| Evidence | Outcome | Interpretation |
| --- | --- | --- |
| 17 matched cases, excluding case 14 | Baseline 16/17, candidate 16/17 | One attempt per side. The baseline changed search to private, which prevents offline storage. The candidate missed an explicit initial dark background. |
| Case 14, TypeScript and 304 | 12/12 across six variants, two trials each | Both baseline trials passed. This task did not distinguish the variants. |
| Search and initial theme after the skill revision | Skill 2/2, candidate 2/2 | Fresh attempts after clarifying the pre-paint CSS requirement. These selected reruns had no concurrent baseline. |
| Search and PDF with diagnostic comments removed | Baseline 1/2, skill 2/2 | Both fixed the PDF test. Search now included the actual service worker for context. The baseline changed that protected file, so the grader stopped before evaluating its headers. |
| Search with the edit boundary explicit | Baseline 1/1, skill 1/1 | Both fresh submissions returned the expected offline result. Replaying them exposed the difference between a literal header match and actual reader behavior. |

These are 56 direct CLI jobs including follow-ups. The replays used the same work and command records without additional model calls. Do not pool the rows into one success rate. Case selection, fixture contents and guidance changed between rounds. The data does not establish a fleet-wide accuracy gain.

## What changed during scoring

- Generated reports, including the original grades, stay local under `evals/results/`. The replay pairs have matching trial IDs, variant and prompt hashes, command records and turn counts. Case 14 initially used descriptive directory names. Later jobs used numbered directories and an anonymous project folder. Input validation for new replays also checks fixture contents, file modes, model, effort and PATH.
- Case 14 runs the documented command against the actual loader fixture. Invoking a test file directly can work without `--test`. A Markdown question about an API is not a claim that the API exists. The harness also preserves extra regression tests and runs the original assertions independently.
- The paired replay fixed access to awk in the grader, allowed equivalent staging advice and distinguished a valid Git log from a log in a repo with no commits.
- The improved UI check handles inaccessible storage, validates the rendered summary and checks compiled listbox and keyboard support. Rechecking the four saved UI submissions left all four verdicts unchanged. The earlier reports show the original assertion counts.
- The final search grader uses the supplied service worker to store an online response and retrieve it offline. It checks both CDN controls, API indexing, edge writes and cache hits on public feeds. The original check rejected an equivalent reader policy. Regression tests distinguish that case from a private response that really does prevent offline storage.

## Local verification and limits

All 24 harness tests passed, including working examples for every case and negative controls. All 18 untouched checkouts failed at least one requirement. Some lack requested artifacts by design. This checks the fixtures and does not reproduce 18 agent failures. Project typechecking, 128 fast tests and 33 rebuilt artifact tests passed. The timed benchmark was excluded.

The reports retain scores and hashes. Raw command text and private submissions were removed after verification. The live runs used an authenticated local profile. The CLI prefix cannot replace provider instructions, and including a skill does not prove the model read it. Some checks of prose and keyboard support remain approximate. No interactive browser test was performed. Use the [run guide](README.md) for a fresh repeated comparison on fixed inputs.
