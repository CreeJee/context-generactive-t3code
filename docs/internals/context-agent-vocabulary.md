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

## Execution

| Term        | Avoid  | Meaning                                                                                                                                            |
| ----------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Run`       | `Turn` | One execution of the agent loop until it finishes, stops, or waits for user input. Steering, tool calls, and subagents happen inside a single run. |
| `Statement` | `Turn` | One user or assistant message recorded in a conversation and its memory graph.                                                                     |

`Turn` stays only at upstream T3 Code and `ProviderAdapter` protocol boundaries.

## Two-layer wiki, questions, and decisions

The project wiki separates product behavior (no repository paths, file extensions, or commit hashes)
from developer architecture decisions, and bridges the two with a shared vocabulary.

| Layer     | Term                 | Avoid                      | Meaning                                                                                                                                       |
| --------- | -------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain    | `Domain Page`        | —                          | A code-free topic page holding a Korean concept summary and its `Domain Rule` entries.                                                        |
| Domain    | `Domain Rule`        | —                          | A normative product or business rule on a `Domain Page`, backed by provenance.                                                                |
| Domain    | `Knowledge Article`  | —                          | Reusable, non-normative background context. Distinct from normative `Domain Rule` entries and technical `ADR` records.                        |
| Domain    | `Domain Question`    | `Stakeholder question`     | A role-grouped, code-free product behavior question with a default choice and rationale. Answers back `Domain Rule` provenance.               |
| Domain    | `Agent Assumption`   | —                          | A minor assumption recorded by the planner or a card agent instead of blocking on a `Domain Question`.                                        |
| Developer | `ADR`                | —                          | An architecture decision record with module paths, invariants, and rejected alternatives.                                                     |
| Developer | `Developer Decision` | `HumanDecision`            | A Goal-board choice a developer resolves when execution hits a runtime, conflict, spec-check, retry, or protected-branch gate.                |
| Bridge    | `Vocabulary`         | `Glossary`, `ProjectTerms` | Shared terms and phrases (`term`, optional `codeTerm`, `meaning`, `forbiddenSynonyms`) read by engine runs and Claude/Codex threads with MCP. |

### Wiki lifecycle

| Term           | Avoid                               | Meaning                                                                                                                       |
| -------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `Goal`         | —                                   | A goal attached to one engine conversation, executed by an approved `Plan` (kanban board of cards in isolated Git worktrees). |
| `Wiki Base`    | —                                   | The project's single canonical LLM wiki ledger (`baseRevision`).                                                              |
| `Wiki Overlay` | —                                   | Per-`Goal` spec changes layered onto `Wiki Base` (`draft` → `approved` lock → `promoted` on merge or `discarded` on stop).    |
| `WikiProposal` | `distilled overlay`, `wiki-distill` | Batch-extracted wiki changes (`pendingWikiProposals`) waiting for approval or discard before touching `Wiki Base`.            |

### Engine wire boundary

`packages/provider-context-agent` speaks the canonical engine wire names first
(`/api/projects/vocabulary`, `/api/projects/:id/vocabulary`, `vocabulary`, `vocabularyTerms`,
`vocabularyChanges`, `"vocabulary_term"`, `"developer_decision"`, `"vocabulary_term_*"`,
`"request_resolved"`, `"developer_decision_refused"`), and falls back to the `0.11.4` engine wire
keys (`/api/projects/glossary`, `/api/projects/:id/glossary`, `glossary`, `glossaryTerms`,
`glossaryChanges`, `"glossary_term"`, `"human_decision"`, `"glossary_word_*"`) until a newer
bundled engine release replaces `0.11.4`.

## Naming discipline (`settle` in fork code)

Upstream T3 Code owns `thread.settle`, `thread.settled`, and `ThreadSettlementService` for sidebar
thread organization. In fork-owned code and docs, avoid vague `settle` / `settled` / `settlement`
names and name the concrete transition instead: `decide`, `resolve`, `cleanup`, `complete`,
`finishLogin`, `pollUntilReady`, or `waitForIdle`.
