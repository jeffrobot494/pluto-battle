# Pluto Battle Development Orchestration Plan

**Status** — Phase 0 audit complete. Implementation starts after the plan is approved.

**Audit date** — November 27, 2026

## Direction

Use an ordinary Codex app chat as the lead orchestrator. The game director sets features, priorities, and acceptance criteria. The lead turns these into assignments, coordinates workers, and reports progress, test results, and decisions that need the director. A local command-line tool executes Git operations and records evidence. A task registry carries the work across chats and app restarts.

Start with single-host, local Git integration into `master`. Give each active writer a dedicated worktree and send completed commits through one integration queue. Enable concurrent implementation after validating worktree permissions and recovery on Windows. Keep the first version inside this repository and keep its Git and registry logic reusable. Keep scheduling in the lead chat during the pilot.

## Phase 0 audit

### Git branches, worktrees, and status

Git identifies this directory as the repository root and primary checkout. Both the per-checkout Git directory and shared Git directory resolve to its `.git`. The audit used local Git metadata and read-only status checks with optional index writes disabled.

| Local branch | Audited tip | Commits only on `master` / only on branch | Checkout at audit |
| --- | --- | ---: | --- |
| `master` | `74fe20f6535f8e4eb3053db54348a3bb59b00127` | 0 / 0 | Primary `pluto-battle`, clean |
| `codex/jumpjet-tactics` | `33ebca44f50c` | 55 / 1 | `~/.codex/worktrees/jumpjet-tactics/pluto-battle`, clean |
| `codex/mechwalker-plan` | `11609396d001` | 17 / 0 | `~/.codex/worktrees/mechwalker/pluto-battle`, clean |
| `codex/pluto-art-milestone` | `afd01fb681f6` | 29 / 2 | Sibling `pluto-battle-art-milestone`, clean |
| `codex/squad-ui-integration` | `5ec174876a5f` | 11 / 1 | No linked checkout |
| `editor` | `41ac3dc9ea23` | 21 / 15 | No linked checkout |
| `production` | `14dfda0c2574` | 58 / 3 | No linked checkout |

All four statuses included staged changes, unstaged changes, and non-ignored untracked files. Two worktrees under `~/.codex/worktrees` required read-only sandbox approval. Check chat activity and ignored files independently of Git status before any future cleanup. Treat pre-existing task branches and worktrees as externally owned. Even the ancestor `codex/mechwalker-plan` has an existing checkout with its own lifecycle.

`master` tracks the locally recorded `origin/master` at `ced023b42c3c04dd341a3e2dbcc2e0831ea5a1cf` and is 52 commits ahead and 0 behind that ref. These values describe the local tracking ref. Use the full local `master` commit ID for assignment bases. Git history contains a merge of `codex/mechwalker-plan`, periodic merges from `master` into `editor`, and release work on `production`. Keep editor and release integration outside the pilot. Branch distance measures commit ancestry and leaves patch equivalence and feature completeness to review.

### Repository instructions and skills

- The root [AGENTS.md](AGENTS.md) governs Pluto Battle visual work. The audit found no additional applicable `AGENTS.md` or `AGENTS.override.md` in the primary checkout or its ancestor paths. Every assignment should rediscover the guidance at its own checkout and working directory.
- [CLAUDE.md](CLAUDE.md) records the repository's commit convention of staging only the author's own changes. It also names the shared collision API in `src/world-collision.ts` and the canonical soldier appearance and pose in `src/soldier-model.ts` and `src/soldier-pose.ts`. Flag work on those files as potentially overlapping with gameplay and rendering assignments.
- The repository [visual-reference skill](skills/pluto-battle-visuals/SKILL.md) contains squad, deployment, and Go-order updates absent from the installed personal copy. Use the repository copy for current guidance. Visual workers must open the relevant gameplay references before making or reviewing visuals and pass the inspected images to the image tool for generated art. Use current implementation and user direction for UI behavior.
- The [soldier AI skill](.claude/skills/soldier-ai/SKILL.md) and [AI guide](ai/README.md) give the deterministic scenario, replay, sweep, benchmark, and results-refresh workflow. Assign these instructions explicitly for behavior changes or changes to simulation code the AI reads. Confirm which weights can be edited with the lead before changing a published model. The skill documents a Windows argument-forwarding issue and directs AI workers to invoke the TypeScript tools with Node.
- The audit found no tracked GitHub Actions workflow, Codex agent definitions, or task registry on the audited `master`. This plan follows the existing root-level Markdown plan convention. The editor and AI workflows already have their own source files, scripts, and checked-in outputs.

### Test and build workflow

Pluto Battle is a Three.js and TypeScript web game with separate game and editor Vite entry points. [README.md](README.md) requires Node 22.14 or newer. This host has Node 22.14.0, npm 11.1.0, PowerShell 7.6.9, and Git for Windows 2.47.1. The installed package versions match the declared direct dependencies. Use the [lockfile](package-lock.json) and `npm ci` in new worktrees.

| Check or workflow | Actual entry point and notes |
| --- | --- |
| Deterministic tests | `npm test` runs Node's test runner on `tests/*.test.ts` with type stripping. It exercises simulation, replays, collision, AI, vehicles, squads, saves, navigation, and content. |
| Typecheck and production build | `npm run build` runs `tsc --noEmit` for `src/` and `editor/`, then `vite build` for the game. The game Vite config adds the RUN shared-library plugin and emits a library manifest. |
| Local game and editor | Game dev is on port 5181 and configured game preview is on 4181. The README lists 4180 for preview. Editor dev binds to localhost on 5182. The editor Save endpoints write shipped JSON under `content/`. Sandbox tuning can also write shipped defaults. |
| Browser checks | `npm run test:browser:all` binds a server on fixed port 5195 and runs a subset covering browser, audio, and tuning checks. Campaign, frontend, navigation, and squad checks have separate entry points. Several build a `browser-test` fixture and route its static output in Chromium. Use the exact script and fixture that cover the affected behavior. |
| AI and performance | `scripts/ai-test.ts`, `scripts/ai-sweep.ts`, and the repository's browser and simulation benchmarks provide feature-specific evidence. Some write reports under ignored `artifacts/`, and `ai:results` updates tracked `ai/results/`. Schedule these when the assignment calls for them. |
| Deployment | `npm run deploy` invokes the build and then `rundot deploy`. The repository also has RUN playground and production configuration. Deploy is a separately approved release action. |

See the [package scripts](package.json), [game Vite config](vite.config.ts), [editor Vite config](vite.editor.config.ts), [browser regression runner](scripts/browser-regressions.mjs), and [browser helper](scripts/battle-browser.mjs).

Keep scratch output under an owned temporary directory or the intended ignored build paths. The existing `dist-editor/` bundle and `out/engine.id` are tracked, as are authored content and `ai/results/`.

**Baseline on the audited `master`.** `npm test` ran 383 tests, with 376 passed and 7 failed. A rerun of the four affected files reproduced all seven failures (62 passed, 7 failed). TypeScript passed. The production Vite build passed in a fresh temporary output directory and produced both `index.html` and the RUN library manifest. Vite reported a chunk-size warning.

The browser helper's Windows Chromium process exited with access denied (`0xc0000022`) in the default sandbox. A narrowly approved retry launched Chromium 136 and loaded a local test page. Full game browser suites and hosted RUN behavior still need verification.

| Test file | Reproduced failure |
| --- | --- |
| `tests/campaign.test.ts` | A new save starts with 100 identical rifle recruits, granted once. |
| `tests/squads.test.ts` | Older saves migrate to no squads, valid rosters round-trip, and corrupt rosters fail. |
| `tests/vehicles.test.ts` | Enemy hulls intercept projectiles and stop rockets before soldiers behind them. |
| `tests/walkers.test.ts` | Shared hull rays preserve the open leg gap, walking fires physical cannon bolts, a walker crosses a low barricade with supported feet, and crowded edge-of-map destruction yields space without injury. |

The failing baseline blocks unattended feature promotion. Use disposable Git fixtures for tool development. Handle baseline repair as its own reviewed assignment and require the full suite to pass on its candidate before enabling automatic feature merges.

### Codex environment and agent capabilities

| Surface | Evidence and implementation consequence |
| --- | --- |
| Lead chat | This is a local Codex desktop session. The app can read chat metadata and manage worktree attachments. The current chat has an empty attachment list even though Git has four registered checkouts. Resolve worktree and commit identity through Git. Use a chat ID as a coordination reference. |
| Native subagents | This session exposes spawn, send, follow-up, wait, and interrupt tools. The live limit is four agents total including the lead, and the current spawn policy requires explicit user direction or applicable instructions. Subagents share this workspace and the spawn tool has no working-directory parameter. A separate checkout and explicit working directory are required for concurrent edits. |
| Managed worktrees | This session exposes create, status, attach, archive, and restore actions. Managed creation starts detached at the requested ref and may change the chat's working directory. The app's Worktree composer also has a path for carrying local edits into a checkout. Use Git-owned worktrees for orchestration so the registry controls their lifecycle. |
| Separate chats | The app can create, read, and wait on separate chats. Creating a separate user-owned chat through the app tool requires the user's explicit request. The routine worker path uses subagents or an approved CLI worker. |
| Local CLI | Installed `codex-cli 0.146.0` exposes `exec` with a working directory and JSONL events, explicit session resume, and an experimental app-server command. The installed feature list reports `multi_agent` enabled. CLI help ran with a warning about restricted writes to its alias directory. Worker launch, authentication, sandbox targeting, and recovery on this host require a later smoke test. |
| Sandbox | The live session allows workspace writes, restricts network access, protects Git metadata, and routes escalated commands through automatic review. The writable roots include the parent `mobile-games` directory. A subagent prompt or custom role does not provide an independent filesystem policy. |

Codex documents its managed worktree lifecycle, inherited subagent permissions, repository skills under `.agents/skills/`, and project-scoped custom agents under `.codex/agents/`. Use the installed tool contracts to determine which operations the actual chat can call. [Codex worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees), [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [Codex skills](https://learn.chatgpt.com/docs/build-skills), [Codex security](https://learn.chatgpt.com/docs/security).

The CLI provides a later option for a separately launched worker with a verified directory and explicit session ID. Evaluate the App Server only if workers need to keep running independently of the lead chat. Phase 0 verified CLI help and current tool availability. Persistence guarantees for running workers require a separate launch and restart trial. [Codex CLI commands](https://learn.chatgpt.com/docs/developer-commands?surface=cli), [Codex App Server](https://learn.chatgpt.com/docs/app-server).

## Operating model

| Role | Responsibility |
| --- | --- |
| Game director | Sets scope, priorities, and game behavior. Can pause the queue, redirect or cancel work, and decide changes to scope, architecture, or release policy. |
| Lead in Codex | Reconciles tasks at startup, plans assignments and dependencies, approves submissions for review, and owns the integration queue. Reports outcomes in the same chat. |
| Implementer | Works within its assigned checkout and agreed paths. Reports unexpected overlap and commits only task changes. Hands back the exact commit ID, files, test results, and any remaining issues. |
| Reviewer | Checks the frozen change against acceptance criteria and repository guidance, reports actionable findings, and identifies gaps in coverage. The lead controls any resulting edits and integration. |
| Local tool | Validates repository, path, task ownership, state, and commit preconditions. Runs fixed Git operations, captures evidence, and returns a structured result. Only the integration operation may advance the target branch. |

Give each assignment a task ID, objective, acceptance criteria, owned paths, required guidance and checks, dependency IDs, base commit, and worktree path. The lead schedules independently editable changes together and waits for a dependency to land before creating the dependent checkout. Reserve shared paths such as `src/simulation.ts`, the collision API, navigation state, `content/library.json`, `ai/results/`, and package files. Schedule one editor for each binary art asset. Recheck overlap when a worker reports a scope change.

### Deterministic Git operations

Implement a small Node ESM CLI under `scripts/orchestration/`. Use the existing Node runtime and `node:test`. Begin with inventory, allocate, inspect, checkpoint, prepare candidate, promote, and cleanup operations. Accept typed fields such as task ID, expected state, exact commit IDs, and check selection. Return status, reason, observed refs and paths, operation ID, exit code, and evidence paths. Keep internal calls in argument arrays with explicit working directories and validated refs. Scope the Git environment to the intended repo and index.

- Resolve the configured primary path and `git rev-parse --git-common-dir`, then match the canonical repository identity on every call. Parse NUL-delimited Git porcelain output. On Windows, validate drive, case-insensitive path boundaries, reparse points, reserved names, and existing ancestors before creating or removing paths. Stop on inaccessible or ambiguous paths.
- Allocate `codex/task-<id>-<slug>` and an exact path below a configured Git-owned worktree root. The proposed default is a dedicated sibling directory under `mobile-games`. Use a full verified base ID and fail on an existing unowned path or ref. Check `git worktree list` and the branch tip after creation. Supply that path to the worker and at every shell call or edit. Git permits only one checkout of a branch in the normal worktree workflow. [Git worktree](https://git-scm.com/docs/git-worktree).
- Record an operation ID and the intended effect before changing Git state. Repeating a successful operation returns its existing result after checking actual Git state. After an interruption, reconcile before retrying. Require scoped staging and inspection of the staged diff at checkpoint. Reject a different checkout, branch, unexpected path, or an in-progress change operation. Submit a clean checkout and freeze its tip for review.
- Keep setup and verification local to each checkout. Install from the lockfile with an approved cache or registry access. Provision browser tooling independently through approved paths. Use loopback and a distinct port for live-browser checks, or serialize suites with hardcoded ports. Copy only approved setup inputs. Retain logs and QA artifacts needed for acceptance before cleanup.

### Persistent task registry

Use a local SQLite database and evidence directory under a stable, ignored `.orchestration/` directory in the primary checkout. Key records by canonical Git common directory and task ID. Keep state on a local disk and outside worker checkouts. The host Node version exposes `node:sqlite` as experimental. Phase 2 should probe its transaction and backup options on the minimum supported Node version and use a consistent offline backup when the runtime lacks an online backup API.

| Record | Required fields |
| --- | --- |
| Task and dependencies | ID, original request, plan and acceptance criteria, scope and paths, priority, dependency IDs, requested checks, current status and reason, revision, timestamps. |
| Assignment | Task ID and attempt, role, owning chat or CLI session ID when available, canonical checkout and common directory, branch, base ID, last verified tip, heartbeat and process identity where available. |
| Review and verification | Task and attempt, reviewed commit or candidate, acceptance decision, check commands, tool versions, exit statuses, timestamps, evidence locations. |
| Integration and cleanup | Target ref, expected old target, submitted tip, candidate and promoted commit IDs, approvals, worktree/branch ownership, retained artifacts or recovery refs, operation outcomes. |

Start at `queued`, then move through `assigned`, `in progress`, `in review`, `ready to integrate`, `integrating`, and `integrated`. Record `blocked` with a reason and the stage to resume. A review that needs changes returns the task to implementation with a new attempt. A canceled task retains its worktree and recovery information until the lead confirms disposition. Track cleanup separately so a pending removal does not obscure a successful merge.

Use transactional updates with an expected task revision and append an event in the same transaction. Use a repository-wide integration lock from Phase 1 and keep an owner, nonce, and operation journal for reconciliation. Enforce one active writer per checkout. A lock expiry or missing session signal triggers investigation. A replacement lead must establish that the old operation and child processes are inactive and reconcile disk state before reclaiming the lock.

At the start of a new chat, read outstanding tasks and compare the operation journal against Git refs, worktrees, checkout status, and worker status where available. Restore access to a live session only when its identity and checkout match. If a session ended, resume from the last checkpoint and inspect any unstaged work before reassigning. If promotion succeeded before its registry write, recover the recorded result from the candidate, target, and journal. Any unexpected ref movement, missing checkout, or dirty state becomes a reviewable blocker. Verify a database backup and live Git reconciliation during the restart drill.

### Serialized, verified integration

1. The lead takes the integration lock, confirms ownership and dependencies, and records the expected target tip and frozen worker tip. Inspect the diff against the recorded base and check the target checkout's clean status and in-progress operation markers. If the worker tip is already an ancestor of the target, reconcile the existing integration before doing any Git write.
2. Create a detached candidate worktree at the exact target commit. Merge the submitted commit into it and create a merge commit with the target as first parent and the submitted tip as second parent. Use that parentage to verify what is being promoted and to make later ancestry-based cleanup possible.
3. Resolve mechanical conflicts in the candidate only when the lead and reviewer can show that both intended changes survive. For example, retain both independent additions to a documentation index after checking their link targets. Preserve unresolved state for overlapping behavior changes, authored content, binary assets, or uncertain semantics. Have the lead or author resolve the design question before review restarts.
4. Review and run checks on the final candidate commit. Require the same clean Git status and commit after setup and checks, with any expected generated output in ignored directories. Record both parents, review decision, build and test evidence, and scope-specific results. A changed candidate or input tip invalidates approval and evidence for promotion. Use an independently reviewed candidate for the multi-agent pilot.
5. Confirm the same symbolic target branch, expected old commit, exact candidate, and clean primary checkout again just before promotion. The pilot requires a quiescent primary checkout and coordinated access by other chats and developer tools. From that checkout, use `git merge --ff-only --no-overwrite-ignore <candidate>`, then verify the new `HEAD` and ref equal the tested commit and the checkout is clean. The orchestration lock serializes cooperating callers. If another writer owns or modifies the checkout, stop and reschedule. [Git merge](https://git-scm.com/docs/git-merge).
6. Record the verified target and finalize the task before cleanup. If an external writer moved the target, build and verify a fresh candidate from the new tip. If verification or the post-promotion check fails, preserve both recorded tips and checkouts and surface the mismatch for recovery. Later, if the target is deliberately left unchecked-out, an expected-old `git update-ref` can give atomic ref comparison. That mechanism requires an unoccupied ref because it does not synchronize a checked-out index or working tree. [Git update-ref](https://git-scm.com/docs/git-update-ref).

**Candidate gates.** Require `npm test` and `npm run build` for game code, content, and shared tooling changes. Add the relevant campaign/navigation/squad checks for UI or content, walker and collision checks for vehicles, and deterministic digests and the applicable skills for AI and visual tasks. Require explicit device or visual acceptance when the task calls for it. For a docs-only change, inspect the diff and links. Require independent review for pilot promotions and keep build credentials and release operations outside verification.

### Safe cleanup and recovery

Preview cleanup by task ID and show the intended path, ref, and retained evidence. Require a registered orchestration-owned checkout in the configured root with the expected branch and tip, verified integration ancestry, and an inactive worker. Inspect tracked, untracked, and ignored files, including in-progress Git state and browser artifacts. Save required artifacts to the evidence directory and verify the copy. Retain the checkout if it has unknown ignored files, modified or untracked files, an active process, submodules, a locked registration, or an identity mismatch.

Remove an eligible worktree with plain `git worktree remove`. Verify that its registration is gone before considering `git branch -d`, which also requires an owned branch and a fresh ancestry check against the integration target. Keep branch removal independent of checkout removal and retry safely if either stops. The candidate worktree gets the same checks, with its tested commit retained in the target history or a verified recovery ref. Keep failed, canceled, and unmerged work on an owned branch or a verified recovery ref and retain any uncommitted files for review. [Git worktree](https://git-scm.com/docs/git-worktree), [Git branch](https://git-scm.com/docs/git-branch).

Use a new verified revert commit for rollback on shared history. Pause the queue on a bad landing, preserve the evidence, and agree on the rollback when it affects delivered behavior. Treat lost files, failing postconditions, stale locks, and app-owned worktrees as recovery cases with a specific recorded action. A locked or unavailable path stays in place for reconciliation.

### Authorization and isolation

| Action | Approval and enforcement |
| --- | --- |
| Local task allocation, scoped commits, and approved checks | Routine after the phase and task are authorized. Run under worker or lead permissions and require the local tool's path and Git preconditions. |
| Promotion and verified cleanup | Lead-owned in the approved pilot, with the applicable gates satisfied. Promote the tested candidate. Clean up only an owned, inactive, recoverable checkout. |
| Requirements, cross-feature design choices, and major architecture changes | Get the game director's decision and record the resulting task revision before crossing scope. |
| Pushes, PRs or other external publication, release branches, tags, and RUN deployment | Require explicit authorization for the specific action and destination. |
| Deleting unique work, touching existing unowned worktrees, or rewriting shared history | Block routine execution. Any exceptional recovery needs the user's explicit authorization and a verified recovery point. |
| Git metadata writes, external paths, and restricted network or tools | Respect platform sandbox approvals in addition to project authorization. Treat approval denials as operation outcomes and leave the task in a recoverable state. |

A common Git directory makes worktrees useful for separating edits. It also means the shared metadata needs a lead-owned write path. Validate that a Windows worker can edit its own worktree and cannot write the primary checkout, another worker's checkout, the registry, or protected refs before granting parallel write access. Run the probe on disposable checkouts. Native subagents inherit the parent profile, so use them for review or sequencing if their effective write roots are too broad. Evaluate a separately sandboxed CLI worker for writes only with an authorized launch and verified roots. Keep a sequential fallback under the same registry and integration rules.

Allowlist specific Git and verification operations. Run build and test commands under ordinary sandbox permissions, including commands whose definitions come from worker code. If a privileged executor is needed, restrict it to a reviewed tool version, validated arguments, and the specific task and ref. Never grant blanket approval to a mutable worker script or an arbitrary shell. Record the approval, actor, and scope separately from the exit status. Keep credentials and ignored environment files out of assignment payloads, test evidence, and archives.

## Implementation phases and exit tests

### Phase 0 — Audit and plan

Deliver this plan using the audited branch and worktree inventory, repository guidance, verified local capabilities, and game baseline. The authorized Git write is the plan-only commit. Review this plan before starting Phase 1.

### Phase 1 — Git tooling

Implement read-only inventory, then worktree allocation, scoped checkpoint, candidate integration, and checked cleanup. Use disposable local fixture repositories for mutation tests. Add machine-readable output, a dry run, a lock, and a small operation journal. Prove the Windows sandbox and Git approval path with the fixture before attempting live promotion.

**Exit tests.** Allocation uses the requested commit and repeats without duplicating worktrees. Path collisions, dirty primary state, occupied refs, and unowned worktrees are refused. A clean candidate advances the fixture target by the exact tested commit. A failed check, conflict, or stale target leaves promotion pending. Concurrent promotion requests serialize. Snapshot the fixture's user files and other refs before testing cleanup and verify their integrity afterward.

### Phase 2 — Persistent task management

Add task intake, dependency validation, assignments, attempt history, approval records, check evidence, and reconciliation. Move operation history into the registry once recovery is verified. Add a report that a fresh lead chat can request from the same host.

**Exit tests.** Recover queued and active tasks from a fresh chat and after an app restart. Simulate interruptions after creating a branch, preparing a candidate, updating the target, and removing a worktree. Reconciliation recognizes each completed effect and exposes ambiguous state. Conflicting registry updates fail cleanly, duplicate assignment is prevented, and backup restoration retains enough evidence to resume.

### Phase 3 — Lead orchestrator skill

Add `.agents/skills/pluto-battle-orchestration/SKILL.md` for the lead and minimal project-scoped implementer and reviewer definitions under `.codex/agents/` where supported. Reference repository and domain guidance from the skill. Document how the lead enters or resumes a task, presents approvals, verifies submissions, and reports blockers. Start with a sequential task and verify discovery in a fresh Codex chat.

**Exit tests.** From plain-language prompts, the lead records a scoped assignment, reports status using the registry, incorporates a steering change, and carries the result through verified fixture integration. A new chat can answer what is running and resume the work. Stop, reprioritize, and cancellation commands preserve user control and recovery evidence.

### Phase 4 — Concurrent workers and one integration queue

Enable two independent implementation tasks and a reviewer within the live agent limit. Establish the worker launch and worktree permission boundary before concurrent writes. Reuse native agents where the effective isolation passes the probe. Test the approved CLI fallback when native workers share broad write access.

**Exit tests.** Two workers start from recorded bases and edit only their assigned checkouts. Overlap and unmet dependencies defer dispatch. The reviewer checks each submitted revision, and the lead integrates in order. The second candidate is built and verified against the first promoted commit. Force a conflict, failed check, and interrupted worker in fixtures to demonstrate safe recovery. Prove that a resume uses the recorded session or checkpoint, and confirm no worktree with incomplete work is removed.

### Phase 5 — Real Pluto Battle pilot

Confirm or restore the green baseline and verify the browser toolchain. Choose one small, independently reviewable change first. Follow it with two non-overlapping tasks and a dependent follow-up. Apply the relevant game checks and record lead-visible status, approvals, candidate results, and cleanup. Use local integration, with external release steps subject to the approval table.

**Exit tests.** The director uses the lead chat for features, status, and steering while the lead handles Git mechanics. The integrated game passes the required checks on the actual promoted commit. A fresh chat can report what landed, what is queued, and what was preserved. The director can pause or redirect the queue and recover a canceled task. Evaluate a persistent service only if the pilot shows a need for execution while the lead chat or app is closed.

## Decisions to confirm before rollout

- Use local `master` as the pilot target and the primary checkout as the promotion site. Phase 1 must prove the approved Git write path and a coordinated, clean primary checkout. Any change of target or hosting policy requires a project decision.
- The registry and worktree roots assume one Windows host and local disk. Use the existing Node version if its SQLite and process behavior pass the fixture tests. Treat worktree setup, CLI launch, and effective worker permissions as unverified until their respective exit tests pass.
- Defer unattended feature promotion until the seven baseline failures are resolved, browser checks can launch for tasks that require them, and the isolated-worker and recovery drills pass.
