# Context Agent vocabulary

Shared vocabulary for Context Agent's own features (the bundled `context-agent` engine, Goal board,
LLM wiki, and project vocabulary). Upstream T3 Code base terms live in
[00_glossary.md](./00_glossary.md).

## Product, engine, and storage

| Term                   | Avoid                       | Meaning                                                                                                                                                                      |
| ---------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Context Agent`        | `T3 Code` (for this app)    | The web, desktop, and mobile control plane and `ca-desktop` server built by this repository. Use `T3 Code` only when referring to the upstream project (`pingdotgg/t3code`). |
| `context-agent` engine | `T3` engine                 | The local agent, Goal, memory, and wiki runtime driven through `packages/provider-context-agent` (`CreeJee/context-generactive-ai-agent`).                                   |
| `App home`             | `T3 home`, `~/.t3/userdata` | Base data directory (`~/.context-agent-desktop`, overridden by `T3CODE_HOME` / `--base-dir`). Live data sits under `userdata/statev2.sqlite`; non-worktree dev uses `dev/`.  |

Linked Git worktree dev servers stay isolated in `<worktree>/.t3/userdata` (outranking
`T3CODE_HOME`) so they never touch the live install.

A **Subscription Account (구독 계정)** lets the user sign in to a provider such as ChatGPT or Claude to use its models. A **Compatible endpoint (호환 엔드포인트)** connects through a server address and credentials the user registers.

## Execution

| Term                   | Avoid            | Meaning                                                                                                                                                    |
| ---------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Statement`            | `Turn`           | One contribution from a user or assistant. When Context Agent wraps an ACP prompt, only the text inside `<user_request>` is the user's Statement.          |
| `Message`              | —                | One conversation record, including a Statement, tool call or tool result. An Engine Message to Model reports engine events without granting user approval. |
| `Steering message`     | `urgent message` | Redirects ongoing work. It can interrupt answer generation. A tool call already in progress finishes before the message takes effect.                      |
| `Queued message`       | `held message`   | Waits for a tool boundary or the next execution without interrupting answer generation.                                                                    |
| `Workspace Checkpoint` | —                | A snapshot of the workspace before a file change. It supports restoring files. Use Spec Approval and Goal Merge Review for decisions.                      |
| `Execution slot`       | —                | One place occupied by an active call or workflow. The concurrency limit caps active work of that kind. Queue capacity caps waiting work.                   |

In the engine chat API, `sessionId` identifies the conversation. A `runId` groups the events of
one agent response, which can span several model and tool calls. A client reconnecting to the
event log uses the same ID. When ACP answers an approval request, it starts a new execution
and passes the earlier ID as `parentRunId`.

For a Goal task, the board identifies the work it delegated separately from the subagent's event
log. Follow `activeRun.runId` as `subagentRunId`. The same attempt can start another execution
after a restart, so the attempt number alone cannot identify the live messages.

`Turn` stays only at upstream T3 Code and `ProviderAdapter` protocol boundaries.

## Goal words, in Korean and English

Each meaning has one Korean and one English word. Screens in either language show that word, and
code names follow the English one. `vp run i18n:check` fails on a Korean and English pair that does
not; add a new pair here and to [`goal-words.ts`](../../scripts/lib/goal-words.ts).

| Korean              | English                        | Code                         | Avoid                                | Meaning                                                                                                                                                                                  |
| ------------------- | ------------------------------ | ---------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Goal                | `Goal`                         | `goal`                       | 목표                                 | The work one conversation takes on. State the expected results, constraints, what is out of scope and which questions need answers before work can proceed.                              |
| Goal 보드           | `Goal board`                   | `goalBoard`, `Board…`        | 칸반, `Kanban`                       | Shows and manages the Goal tasks of one Goal by status. The model sees a summary that counts both work and verification as in progress. Use `board` for short.                           |
| Goal 태스크         | `Goal task`                    | `goalTask`                   | 카드, `Card`, `Step`, `Task` alone   | One piece of work of the `Plan`. Always with `Goal`, apart from upstream's tasks.                                                                                                        |
| Goal 태스크 규칙    | `Goal Task Rule`               | `GoalTaskRule`               | 작업 규칙, `Work rule`               | A built-in or project rule a Goal task references in `ruleRefs` for execution or verification. Rules used only to define the Goal or write the Plan stay with the planner.               |
| Goal 태스크 병합    | `Goal Task Merge`              | `GoalTaskMerge`              | 통합, `Integration`                  | Brings one verified Goal task's changes into the Goal Branch as a single commit. Combining tasks in a Plan is a Plan edit.                                                               |
| Goal 병합           | `Goal Merge`                   | `mergeGoal`                  | —                                    | Applies the verified Goal Branch to the Goal Target Branch.                                                                                                                              |
| Goal 브랜치         | `Goal Branch`                  | `goalBranch`                 | —                                    | All Goal tasks in one Goal and repository merge into this Git branch. The Goal then merges from here into the Goal Target Branch.                                                        |
| Goal 대상 브랜치    | `Goal Target Branch`           | `goalTargetBranch`           | —                                    | The user's branch that receives the completed Goal, such as `main`.                                                                                                                      |
| 모델 역할           | `Model role`                   | `ModelRole`                  | —                                    | A role with its own model and account selection. Includes the three Goal model roles, agent improvement reports and skill selection.                                                     |
| Goal 모델 역할      | `Goal model role`              | `GoalModelRole`              | —                                    | The planner, Goal task agent and verifier roles in a Goal.                                                                                                                               |
| Goal 병합 브리핑    | `Goal Merge Briefing`          | `GoalMergeBriefing`          | 배포 전 브리핑                       | The wiki changes, answers, defaults and assumptions a developer reads during Goal Merge Review.                                                                                          |
| Goal 병합 검토      | `Goal Merge Review`            | `GoalMergeReview`            | `PreReleaseReview`, 배포 전 검토     | After reading the Goal Merge Briefing, the developer can request rework or let the engine merge. For protected branches, they can merge manually or open a pull request when available.  |
| Git 워크트리        | `Git Worktree`                 | `GitWorktree`                | `workspace`, `checkout`              | A working directory with its own files and index that shares a Git repository with other working trees.                                                                                  |
| Goal 스케줄러       | `Goal Scheduler`               | `GoalScheduler`              | `Project Scheduler`                  | Selects ready Goal tasks by project order, Goal Execution Order and task order in the Plan. It checks concurrency limits, dependencies and file overlap. Goal orchestration starts them. |
| Goal 실행 순서      | `Goal Execution Order`         | `GoalExecutionOrder`         | Goal 순서, `Goal order`              | The order in which the Goal Scheduler considers ready Goals in one project. A Goal waiting on a dependency can start later than the next Goal.                                           |
| Goal 오케스트레이션 | `Goal orchestration`           | `GoalOrchestration`          | 보드 루프, `Board loop`              | The engine starting, verifying and merging the Goal tasks of an approved `Plan` by fixed rules, without a model. The server's `Orchestrator` is upstream's and unrelated.                |
| 플래너              | `Planner`                      | `planner`                    | 오케스트레이터, `Orchestrator`       | The agent that writes and changes the `Plan`.                                                                                                                                            |
| 기대 결과           | `Expected result`              | `expectedResult`             | 결과, `Outcome`                      | What must be true once the `Goal` is done.                                                                                                                                               |
| 완료 조건           | `Acceptance criteria`          | `acceptanceCriteria`         | `Done when`                          | What must hold for one Goal task to pass its verification.                                                                                                                               |
| Goal 검증           | `Goal Verification`            | `GoalVerification`           | 판정, `Verdict`                      | Checks the whole Goal Branch before Goal Merge. Verification yields Pass or Fail. A request for approval receives Approval or Rejection. An interrupted check can end without a result.  |
| Plan 승인           | `Plan Approval`                | `StartBoard`                 | —                                    | Authorizes execution of the Plan. When `stageOnly` is set, even automatic approval waits for the user.                                                                                   |
| Goal 태스크 검증    | `Goal Task Verification`       | `GoalTaskVerification`       | —                                    | Checks the acceptance criteria and Goal Task Rules. The planner and rules specify the evidence needed. Record what actually happened, such as the test command and its result.           |
| 기대 결과 검증      | `Expected Result Verification` | `ExpectedResultVerification` | —                                    | Verifies one expected result across the Goal tasks that contribute to it.                                                                                                                |
| 스펙 검증           | `Spec Verification`            | `specVerification`           | —                                    | Verifies the implementation against the Goal spec through wiki rule verification and behavioral tests.                                                                                   |
| Goal 간 의존 관계   | `Goal Dependency`              | `waitingOn`                  | —                                    | New Goal tasks wait until the earlier Goal merges or the user chooses to merge it themselves. Opening a pull request alone does not end the wait.                                        |
| Goal 일시정지       | `Goal Pause`                   | `paused`                     | —                                    | Running Goal tasks finish. New ones wait until the Goal resumes.                                                                                                                         |
| Goal 취소           | `Goal Cancellation`            | `stop`                       | Goal stop                            | Ends a Goal. Restoring its thread does not resume it.                                                                                                                                    |
| Plan 검증           | `Plan Verification`            | `verifyPlanDependencies`     | —                                    | Checks Goal task dependencies and references to expected results when a Plan is saved or edited. Approval determines whether the Plan can run.                                           |
| 미검증              | `Unverified`                   | `unverifiedCount`            | 미판정 검증, `Unjudged verification` | Verification ended without a result. Resolve the cause and retry verification alone. Waiting for verification can also mean the first check has yet to start.                            |
| Goal 태스크 재조정  | `Goal Task Reconciliation`     | `goal_task_reconciliation`   | —                                    | The planner adapts affected Goal tasks to a changed Domain Question answer while the Goal can still accept it.                                                                           |
| 검증                | `Verification`                 | `verification`               | 확인, `Check` (for this meaning)     | Compare the work with its criteria. A Goal task is checked against its acceptance criteria and the whole Goal against its expected results and constraints.                              |

When a user edits or cancels a Goal task in progress, the planner reviews the request. It can
apply or reject the change, or reassign an edited Goal task. Moving a Goal task to another Plan
in the same project leaves its dependencies and expected result references behind.

The Goal and Plan each have a version. One pair of versions can appear in many saved Goal
states. For example, closing a Plan records a new revision while keeping the Plan version.
Completed Goal tasks keep their evidence, remaining work stops and a running Goal returns
to planning. The Goal phase describes progress. Goal orchestration health tells you whether
the engine is working normally, retrying or stopped.

A completed Goal can still have an open pull request or a branch the user chose to merge
manually. Check the merge result before saying that the target branch contains the changes.

A subagent can try the same delegated work more than once. Use `GoalTask` for planned
work and `GoalTaskAttempt` for each time the board assigns it. Avoid treating `Run` or
`Step` as additional units of work (`GoalRun`, `GoalTaskRun`, `PlanStep`). Use `GoalOrchestration`
for coordination and a durable workflow for recovery. Avoid `RunLoop` for either.
Use `ExpectedResult` for a Goal requirement and `Result` for how a command or attempt ended.
Avoid `Outcome` except where an external protocol requires it. Ordinary language such as
“run tests”, “step by step” and “resume” is fine.

## Two-layer wiki, questions, and decisions

The project wiki separates product behavior (no repository paths, file extensions, or commit hashes)
from developer architecture decisions, and bridges the two with a shared vocabulary.

| Layer     | Term                 | Avoid                      | Meaning                                                                                                                                                                                 |
| --------- | -------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain    | `Domain Page`        | —                          | A code-free topic page holding a Korean concept summary and its `Domain Rule` entries.                                                                                                  |
| Domain    | `Domain Rule`        | —                          | A product or business rule on a Domain Page, with its source. Keep paths and code extensions out of the rule body and the page title and summary.                                       |
| Domain    | `Knowledge Article`  | —                          | Reusable, non-normative background context. Distinct from normative `Domain Rule` entries and technical `ADR` records.                                                                  |
| Domain    | `Domain Question`    | `Stakeholder question`     | A role-grouped, code-free product behavior question with a default choice and rationale. Answers back `Domain Rule` provenance.                                                         |
| Domain    | `Agent Assumption`   | —                          | A minor assumption recorded by the planner or a Goal task agent instead of blocking on a `Domain Question`.                                                                             |
| Developer | `ADR`                | —                          | An architecture decision record with module paths, invariants, and rejected alternatives.                                                                                               |
| Developer | `Developer Decision` | `HumanDecision`            | A choice the developer makes on the Goal board, including conflict resolution and Goal Merge Review. A Goal task agent can trigger a Planner request. The planner handles that request. |
| Bridge    | `Vocabulary`         | `Glossary`, `ProjectTerms` | The project's list of `Vocabulary entry` records, read by engine runs and Claude/Codex threads with MCP.                                                                                |
| Bridge    | `Vocabulary entry`   | `Term`, `ProjectTerm`      | One word or phrase: its `koreanName`, the optional `englishName` code uses, its `meaning` and `forbiddenSynonyms`.                                                                      |

### Wiki lifecycle

| Term              | Avoid                               | Meaning                                                                                                                                                |
| ----------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Goal`            | —                                   | A Goal belongs to one engine conversation. Once the Plan is approved, Goal tasks use separate Git Worktrees when available.                            |
| `Wiki Base`       | —                                   | The project's single canonical LLM wiki ledger (`baseRevision`).                                                                                       |
| `Wiki Overlay`    | —                                   | Wiki changes over Wiki Base. A Goal locks its draft spec on approval and promotes it on merge. Wiki proposals and direct user edits also use overlays. |
| `WikiProposal`    | `distilled overlay`, `wiki-distill` | Batch-extracted wiki changes (`pendingWikiProposals`) waiting for approval or discard before touching `Wiki Base`.                                     |
| `Wiki Promotion`  | —                                   | Applies the changes in a Wiki Overlay to Wiki Base. Approving a Goal spec locks the draft. Merging the Goal applies it.                                |
| `Skill Promotion` | —                                   | Registers a reviewed skill candidate for all conversations and Goal tasks in the project.                                                              |

### Memory and wiki drafting

- **Memory Node (메모리 노드)** is one record in the memory graph, such as a Statement, tool call, tool result, note, topic or Plan version.
- **Memory Edge (메모리 엣지)** is a directed relationship between two nodes. A correction points to the Statement it corrects.
- **Memory Search Index (메모리 검색 색인)** lets the engine find memory nodes by matching words in the text index or by comparing meanings in the vector index.
- **Memory Batch Wiki Drafting (메모리 배치 위키 초안 작성)** gathers memory nodes into a WikiProposal. Indexing and tracking topics and corrections run separately. Only approval applies the proposal to Wiki Base.

A **Statement Correction (발언 정정)** replaces a previous decision. A **Statement Retraction (발언 철회)** withdraws it without a replacement. Correcting a memory edge fixes the relationship between records. Excluding a record from search leaves the original available as evidence.

### Names on the wire

- `unapplied_post_merge` means **Not Applied to Current Goal (현재 Goal에 미반영)**. This can also happen when the Plan closes, the user chooses to merge the branch themselves, or the engine tries to open a pull request, even if that fails. Never infer that the branch merged from this value.
- `allGoalTasksSuspended` means the board needs a suspended Goal task to resume. Other Goal tasks may be waiting on that dependency.

The contracts send the words above. When a word changes, change it on the wire too, even if a release
already sent the old one: no old name stays behind an encoding, where the next reader finds two words
for one meaning. A client and a server of different releases then lose the Goal board or the
knowledge settings until both are updated; the connection and every other screen keep working.

The engine adapter (`packages/provider-context-agent`) reads the engine's names as they are, paths and
refusal codes included. A name the engine changes therefore changes here together with the pin in
[`engineRelease.ts`](../../packages/provider-context-agent/src/server/engineRelease.ts), never before
a release sends it.

## Naming rules

Give a concept its own entry when the project gives it a distinct meaning. Describe ordinary
actions directly. Keep a field, status or example with the concept it explains.

For engine tools that access stored data, use `read` to retrieve it, `write` to replace the whole value
and `edit` to change part of it, including adding or deleting an item. Avoid `save`, `change` and
`update` when they leave the scope unclear. Keep the protocol names of upstream tools.

Upstream T3 Code owns `thread.settle`, `thread.settled`, and `ThreadSettlementService` for sidebar
thread organization. In fork-owned code and docs, avoid vague `settle` / `settled` / `settlement`
names and name the concrete transition instead: `decide`, `resolve`, `cleanup`, `complete`,
`finishLogin`, `pollUntilReady`, or `waitForIdle`.
