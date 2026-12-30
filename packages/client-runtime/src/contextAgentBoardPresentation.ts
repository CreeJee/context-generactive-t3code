/**
 * How web and mobile present a context-agent thread's Goal board: the Goal tasks' groups and the
 * labels of what the board holds, its agents, what becomes of a person's answer, the question
 * before a Goal stops with its thread, and which of the Goal's waits a client already told.
 */
import {
  type ContextAgentAgentAssumptionRecorder,
  type ContextAgentAttention,
  type ContextAgentAttentionReason,
  type ContextAgentBoardAgent,
  type ContextAgentBoardAgentRole,
  type ContextAgentGoalTask,
  type ContextAgentBoardSnapshot,
  type ContextAgentGoalTaskAgentMessageDelivery,
  type ContextAgentGoalTaskFailure,
  type ContextAgentGoalTaskStatus,
  type ContextAgentGoalTaskPendingReason,
  ContextAgentCommandError,
  ContextAgentCommandResult,
  type ContextAgentDeveloperDecisionChoice,
  type ContextAgentDeveloperDecisionKind,
  ContextAgentDeveloperDecisionQuestion,
  type ContextAgentGoalBoard,
  type ContextAgentGoalMergeState,
  type ContextAgentGoalWiki,
  type ContextAgentExpectedResultState,
  type ContextAgentDomainQuestionOrigin,
  type ContextAgentDomainQuestionResolution,
  type ContextAgentTranscriptTool,
  type ContextAgentWikiEntryKind,
  type ContextAgentWikiOverlayStatus,
  type ContextAgentWikiProvenanceSource,
} from "@t3tools/contracts/contextAgentBoard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource, msg, type M, type Msg } from "gt-i18n";

import { threadKey } from "./state/entities.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";
import { type AtomCommandResult, isAtomCommandInterrupted } from "./state/runtime.ts";

/**
 * The groups the board's Goal tasks are listed in. A Goal task waiting for approval stands apart from its
 * column, since a person has to act on it; the others group by column.
 */
export type GoalTaskGroupKey = ContextAgentGoalTaskStatus | "approval";

/** Those that wait for a person first, then the work going on, then what waits, then done. */
const GROUP_ORDER: ReadonlyArray<GoalTaskGroupKey> = [
  "developer_decision",
  "approval",
  "blocked",
  "in_progress",
  "verify",
  "ready",
  "backlog",
  "done",
];

export interface GoalTaskGroup {
  readonly key: GoalTaskGroupKey;
  /** In Plan order. */
  readonly goalTasks: ReadonlyArray<ContextAgentGoalTask>;
}

const goalTaskGroupKey = (goalTask: ContextAgentGoalTask): GoalTaskGroupKey =>
  goalTask.approval === null ? goalTask.status : "approval";

/** The board's Goal tasks by group, in the groups' order; a group without Goal tasks is left out. */
export function groupGoalTasks(
  goalTasks: ReadonlyArray<ContextAgentGoalTask>,
): ReadonlyArray<GoalTaskGroup> {
  const groups = Arr.groupBy(goalTasks, goalTaskGroupKey);
  return GROUP_ORDER.flatMap((key) => {
    const grouped = groups[key];
    return grouped === undefined ? [] : [{ key, goalTasks: grouped }];
  });
}

export const GOAL_TASK_GROUP_LABELS = {
  developer_decision: msg({ context: "group of context-agent Goal tasks" })`Needs a decision`,
  approval: msg({ context: "group of context-agent Goal tasks" })`Waiting for approval`,
  blocked: msg({ context: "group of context-agent Goal tasks" })`Blocked`,
  in_progress: msg({ context: "group of context-agent Goal tasks" })`In progress`,
  verify: msg({ context: "group of context-agent Goal tasks" })`Being verified`,
  ready: msg({ context: "group of context-agent Goal tasks" })`Ready`,
  backlog: msg({ context: "group of context-agent Goal tasks" })`Backlog`,
  done: msg({ context: "group of context-agent Goal tasks" })`Done`,
} satisfies Record<GoalTaskGroupKey, string | Msg>;

/** How the Goal stands, as the board's header names it. */
export type GoalBoardState = "done" | "stopped" | "paused" | "running" | "not_running";

export function goalBoardState(board: ContextAgentGoalBoard): GoalBoardState {
  if (board.goal?.status === "completed") return "done";
  if (board.goal?.status === "failed") return "stopped";
  if (board.paused || board.goal?.status === "paused") return "paused";
  return board.running ? "running" : "not_running";
}

export const GOAL_BOARD_STATE_LABELS = {
  done: msg({ context: "state of a context-agent Goal" })`Done`,
  stopped: msg({ context: "state of a context-agent Goal" })`Stopped`,
  paused: msg({ context: "state of a context-agent Goal" })`Paused`,
  running: msg({ context: "state of a context-agent Goal" })`Running`,
  not_running: msg({ context: "state of a context-agent Goal" })`Not running`,
} satisfies Record<GoalBoardState, string | Msg>;

export const EXPECTED_RESULT_STATE_LABELS = {
  unplanned: msg({ context: "state of a Goal's expected result" })`No Goal task serves it yet`,
  in_progress: msg({ context: "state of a Goal's expected result" })`Its Goal tasks are not done`,
  awaiting_verification: msg({
    context: "state of a Goal's expected result",
  })`Waiting for verification`,
  met: msg({ context: "state of a Goal's expected result" })`Met`,
  not_met: msg({ context: "state of a Goal's expected result" })`Not met`,
} satisfies Record<ContextAgentExpectedResultState, string | Msg>;

export const GOAL_TASK_PENDING_REASON_LABELS = {
  retry_backoff: msg({ context: "why a context-agent Goal task stopped" })`Trying again soon`,
  replan_requested: msg({ context: "why a context-agent Goal task stopped" })`Being replanned`,
  repeated_failure: msg({ context: "why a context-agent Goal task stopped" })`Failed repeatedly`,
  merge_conflict: msg({ context: "why a context-agent Goal task stopped" })`Merge conflict`,
  unreadable: msg({ context: "why a context-agent Goal task stopped" })`Could not be read`,
  goal_changed: msg({ context: "why a context-agent Goal task stopped" })`The Goal changed`,
  upstream_regressed: msg({ context: "why a context-agent Goal task stopped" })`Found broken later`,
  decision_requested: msg({
    context: "why a context-agent Goal task stopped",
  })`Waiting for the planner's decision`,
  question_reconciling: msg({
    context: "why a context-agent Goal task stopped",
  })`Waiting for Goal task reconciliation`,
} satisfies Record<ContextAgentGoalTaskPendingReason, string | Msg>;

export const GOAL_TASK_FAILURE_LABELS = {
  agent: msg("The agent's run failed."),
  cut_off: msg("The agent's run was cut off."),
  worktree: msg("Its worktree could not be prepared."),
  verification: msg("It did not pass verification."),
  goal_branch_kept_moving: msg("The Goal branch kept moving during verification."),
  defect: msg("A bug stopped it."),
} satisfies Record<ContextAgentGoalTaskFailure, string | Msg>;

export const MERGE_STATE_LABELS = {
  resolving_conflict: msg("Resolving merge conflicts"),
  verifying: msg("Verifying the Goal branch"),
  verify_failed: msg("The Goal branch did not pass verification"),
  waiting_worktree: msg("Waiting for uncommitted changes in the target branch"),
  target_moving: msg("The target branch kept moving; trying again"),
  awaiting_decision: msg("Waiting for your decision to merge"),
  merged: msg("Merged"),
  manual_merge: msg("Left for you to merge"),
  pull_request_pending: msg("Opening a pull request"),
  pull_request_created: msg("Pull request opened"),
  pull_request_uncertain: msg("Unknown whether the pull request was opened"),
  pull_request_failed: msg("The pull request could not be opened"),
  stopped: msg("The merge stopped"),
} satisfies Record<ContextAgentGoalMergeState, string | Msg>;

/**
 * The agent working on or verifying the Goal task now, or else the last one that did; null before any.
 * The Goal's own verifications and merges belong to no Goal task.
 */
export function goalTaskCurrentAgent(
  goalTask: ContextAgentGoalTask,
  agents: ReadonlyArray<ContextAgentBoardAgent>,
): ContextAgentBoardAgent | null {
  const own = agents
    .filter((agent) => agent.goalTaskId === goalTask.id)
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
  return own.find((agent) => agent.status === "running") ?? own[0] ?? null;
}

export const WIKI_OVERLAY_STATUS_LABELS = {
  draft: msg({ context: "status of a Goal's wiki spec overlay" })`Draft`,
  approved: msg({ context: "status of a Goal's wiki spec overlay" })`Spec locked`,
  promoted: msg({ context: "status of a Goal's wiki spec overlay" })`Promoted`,
  discarded: msg({ context: "status of a Goal's wiki spec overlay" })`Discarded`,
} satisfies Record<ContextAgentWikiOverlayStatus, string | Msg>;

export const WIKI_PROVENANCE_LABELS = {
  user: msg({ context: "source of a wiki domain rule" })`User`,
  memory: msg({ context: "source of a wiki domain rule" })`Memory`,
  code_confirmed: msg({ context: "source of a wiki domain rule" })`Confirmed from code`,
} satisfies Record<ContextAgentWikiProvenanceSource, string | Msg>;

export const WIKI_ENTRY_KIND_LABELS = {
  domain_page: msg({ context: "kind of wiki entry in conflict" })`Domain page`,
  domain_rule: msg({ context: "kind of wiki entry in conflict" })`Domain rule`,
  knowledge_article: msg({ context: "kind of wiki entry in conflict" })`Background knowledge`,
  adr: msg({ context: "kind of wiki entry in conflict" })`ADR`,
  vocabulary_entry: msg({ context: "kind of wiki entry in conflict" })`Vocabulary entry`,
} satisfies Record<ContextAgentWikiEntryKind, string | Msg>;

export const QUESTION_ORIGIN_LABELS = {
  new_spec: msg({ context: "origin of a domain question" })`New spec`,
  legacy_behavior_confirmation: msg({
    context: "origin of a domain question",
  })`Existing behavior`,
} satisfies Record<ContextAgentDomainQuestionOrigin, string | Msg>;

export const QUESTION_RESOLUTION_LABELS = {
  confirmed_default: msg({
    context: "4-A resolution status of a question answer",
  })`Confirmed default`,
  applied_pre_merge: msg({
    context: "4-A resolution status of a question answer",
  })`Applied before merge`,
  reconciling: msg({
    context: "4-A resolution status of a question answer",
  })`Reconciling Goal tasks`,
  unapplied_post_merge: msg({
    context: "4-A resolution status of a question answer",
  })`Not applied to this Goal`,
} satisfies Record<ContextAgentDomainQuestionResolution, string | Msg>;

export const ASSUMPTION_RECORDER_LABELS = {
  planner: msg({ context: "who recorded a Goal assumption" })`Planner`,
  goal_task_agent: msg({ context: "who recorded a Goal assumption" })`Goal task agent`,
} satisfies Record<ContextAgentAgentAssumptionRecorder, string | Msg>;

/** Whether Goal spec review is ready for the user to approve before Goal tasks run. */
function isWikiSpecWaiting(wiki: ContextAgentGoalWiki | null | undefined): boolean {
  return wiki?.overlayStatus === "draft" && wiki.hasSpec;
}

/** An approved Plan can still need a board start, but never a second approval. */
export function isAwaitingPlanApproval(board: ContextAgentGoalBoard | null | undefined): boolean {
  return (
    board?.stageOnly === true &&
    board.planStatus === "ready" &&
    !board.running &&
    !board.runningUnknown &&
    !board.startPending
  );
}

/** A draft spec must be approved before the board can start with the reviewed spec version. */
export function boardStartPrompt(
  board: ContextAgentGoalBoard | null | undefined,
  wiki: ContextAgentGoalWiki | null | undefined,
) {
  if (isWikiSpecWaiting(wiki)) return "spec";
  if (isAwaitingPlanApproval(board)) return "plan";
  if (board?.startPending && !board.running && !board.runningUnknown) return "retryStart";
  return null;
}

/** The board needs a Goal task resumed. Other Goal tasks may be waiting on that one. */
export function isWaitingForGoalTaskResume(
  board: ContextAgentGoalBoard | null | undefined,
): boolean {
  return board?.running === true && board.allGoalTasksSuspended === true;
}

/** How many verifications ended without a result on a running board and wait to run again. */
export function unverifiedItemCount(board: ContextAgentGoalBoard | null | undefined): number {
  return board?.running === true ? Math.max(0, board.unverifiedCount ?? 0) : 0;
}

/** Whether a person can suspend or resume this Goal task from the board. */
export function canToggleGoalTaskSuspension(
  board: ContextAgentGoalBoard,
  goalTask: ContextAgentGoalTask,
): boolean {
  if (goalTask.approval !== null) return false;
  if (goalTask.status !== "backlog" && goalTask.status !== "ready") return false;
  if (board.goal?.status === "completed" || board.goal?.status === "failed") return false;
  return board.running || board.planStatus === "draft" || board.planStatus === "ready";
}

/**
 * How many things wait for a person on the board: open decisions, Goal tasks waiting for approval,
 * the agents' tool calls, spec or Plan approval, a start retry, and a board waiting for a Goal task
 * to resume. Zero before the board was read.
 */
export function boardWaitingCount(snapshot: ContextAgentBoardSnapshot | null | undefined): number {
  if (snapshot == null) return 0;
  const goalTasksAwaitingApproval =
    snapshot.board?.goalTasks.filter((goalTask) => goalTask.approval !== null).length ?? 0;
  return (
    (snapshot.decisions?.length ?? 0) +
    goalTasksAwaitingApproval +
    (snapshot.board?.goalTasks.some((t) => t.pendingReason?.awaitingUser) ? 1 : 0) +
    (snapshot.approvals?.length ?? 0) +
    (boardStartPrompt(snapshot.board, snapshot.wiki) === null ? 0 : 1) +
    (isWaitingForGoalTaskResume(snapshot.board) ? 1 : 0)
  );
}

const DECISION_KINDS = {
  IntegrationConflict: () => "IntegrationConflict",
  ImpactUnclear: () => "ImpactUnclear",
  RetryExhausted: () => "RetryExhausted",
  ProtectedBranchMerge: () => "ProtectedBranchMerge",
  MergeConflict: () => "MergeConflict",
  FileOverlap: () => "FileOverlap",
  SpecVerificationRejected: () => "SpecVerificationRejected",
  GoalMergeReview: () => "GoalMergeReview",
} satisfies { readonly [Kind in ContextAgentDeveloperDecisionKind]: () => Kind };

/** The kind of decision a question asks, as an answer names it. */
export const decisionKind = (
  question: ContextAgentDeveloperDecisionQuestion,
): ContextAgentDeveloperDecisionKind =>
  ContextAgentDeveloperDecisionQuestion.match(question, DECISION_KINDS);

/** Narrows to `SpecVerificationRejected` without React Compiler uppercase-guard warnings. */
export const specVerificationQuestion = (question: ContextAgentDeveloperDecisionQuestion) =>
  ContextAgentDeveloperDecisionQuestion.guards.SpecVerificationRejected(question) ? question : null;

/** Narrows a decision question to `GoalMergeReview` without React Compiler uppercase-guard warnings. */
export const goalMergeReviewQuestion = (question: ContextAgentDeveloperDecisionQuestion) =>
  ContextAgentDeveloperDecisionQuestion.guards.GoalMergeReview(question) ? question : null;

/** Heading of a developer decision, naming what was verified or the target branch when present. */
export const decisionTitle = (
  question: ContextAgentDeveloperDecisionQuestion,
  resolve: M = mSource,
): string =>
  ContextAgentDeveloperDecisionQuestion.match(question, {
    IntegrationConflict: () => resolve(msg("The Goal task conflicts with the Goal branch")),
    ImpactUnclear: () => resolve(msg("The Goal changed; does the Goal task still fit?")),
    RetryExhausted: () => resolve(msg("Every attempt of the Goal task failed")),
    ProtectedBranchMerge: () => resolve(msg("The Goal would merge into a protected branch")),
    MergeConflict: () => resolve(msg("Merging your branch into the Goal branch conflicted")),
    FileOverlap: () => resolve(msg("Another Goal changed the same files")),
    SpecVerificationRejected: ({ verification }) =>
      verification === "wiki_rule"
        ? resolve(msg("The Goal branch failed wiki rule verification twice."))
        : resolve(msg("The Goal branch failed behavioral tests twice.")),
    GoalMergeReview: ({ targetBranch }) => resolve(msg`Goal Merge Review (${{ targetBranch }})`),
  });

/** What each answer does, as the engine's own page words it. */
const DECISION_CHOICE_LABELS = {
  resolved: msg({ context: "answer: the person resolved a conflict" })`I resolved it`,
  rework: msg({ context: "answer to a context-agent Goal task's decision" })`Redo the Goal task`,
  stop: msg({ context: "answer to a context-agent Goal task's decision" })`Stop the Goal task`,
  continue: msg({
    context: "answer: the Goal task still fits the changed Goal",
  })`Keep the Goal task`,
  replace: msg({
    context: "answer to a context-agent Goal task's decision",
  })`Replace it with a new Goal task`,
  requeue: msg({ context: "answer: put a failed context-agent Goal task back in line" })`Try again`,
  create_pr: msg({ context: "answer to a context-agent merge decision" })`Open a pull request`,
  manual_merge: msg({ context: "answer to a context-agent merge decision" })`I'll merge it myself`,
  wait: msg({
    context: "answer: run the Goal task after the other Goal merges",
  })`Wait for the other Goal`,
  proceed: msg({ context: "answer: run the Goal task despite the overlap" })`Go ahead now`,
  redesign: msg({
    context: "answer to a context-agent spec verification decision",
  })`Redesign the code`,
  update_wiki: msg({
    context: "answer to a context-agent spec verification decision",
  })`Update the wiki spec`,
  merge: msg({ context: "answer to a context-agent Goal merge review" })`Merge now`,
} satisfies Record<ContextAgentDeveloperDecisionChoice, string | Msg>;

/** Where an answer does something else for one kind of decision. */
const KIND_CHOICE_LABELS: Partial<
  Record<
    ContextAgentDeveloperDecisionKind,
    Partial<Record<ContextAgentDeveloperDecisionChoice, string | Msg>>
  >
> = {
  IntegrationConflict: {
    resolved: msg({
      context: "answer: the person resolved the Goal task's conflict",
    })`I resolved it; verify again`,
  },
  MergeConflict: {
    resolved: msg({
      context: "answer: the person resolved the merge conflict",
    })`I resolved it; merge again`,
    stop: msg({ context: "answer to a context-agent merge decision" })`Stop merging by itself`,
  },
  GoalMergeReview: {
    rework: msg({ context: "answer to a context-agent Goal merge review" })`Send back for rework`,
  },
};

export function decisionChoiceLabel(
  kind: ContextAgentDeveloperDecisionKind,
  choice: ContextAgentDeveloperDecisionChoice,
): string | Msg {
  return KIND_CHOICE_LABELS[kind]?.[choice] ?? DECISION_CHOICE_LABELS[choice];
}

/** A file list the board shows in a line; the board cuts long ones short. */
const fileList = (files: ReadonlyArray<string>) => files.join(", ");

/** What a Goal task's decision asks, from the facts the board read. */
export function decisionDetailText(
  question: ContextAgentDeveloperDecisionQuestion,
  resolve: M = mSource,
): string {
  return Match.valueTags(question, {
    IntegrationConflict: ({ files }) =>
      resolve(
        msg`Its work kept conflicting with the Goal branch in ${{ files: fileList(files) }}. The merge is left in progress in the Goal task's folder.`,
      ),
    ImpactUnclear: ({ fromGoalVersion, toGoalVersion }) =>
      resolve(
        msg`The planner could not tell what the change from Goal v${{ from: fromGoalVersion }} to v${{ to: toGoalVersion }} means for this Goal task.`,
      ),
    RetryExhausted: ({ attempts }) =>
      resolve(msg`It failed ${{ attempts }} times without finishing.`),
    ProtectedBranchMerge: ({ targetBranch, pullRequestAvailable }) =>
      pullRequestAvailable
        ? resolve(
            msg`${{ branch: targetBranch }} is protected, so the Goal never merges into it by itself. Open a pull request, or merge it yourself.`,
          )
        : resolve(
            msg`${{ branch: targetBranch }} is protected, so the Goal never merges into it by itself. No pull request can be opened without the GitHub CLI; the Goal branch stays for you to merge.`,
          ),
    MergeConflict: ({ targetBranch, files }) =>
      resolve(
        msg`Merging ${{ branch: targetBranch }} into the Goal branch conflicted in ${{ files: fileList(files) }}.`,
      ),
    FileOverlap: ({ otherGoalTaskId, files }) =>
      resolve(
        msg`Goal task ${{ goalTask: otherGoalTaskId }} of another Goal changed ${{ files: fileList(files) }} and has not merged yet. Choose which goes first.`,
      ),
    SpecVerificationRejected: ({ rejections, rejectionReason }) =>
      resolve(
        msg`Spec verification failed ${{ rejections }} times. ${{ reason: rejectionReason }}`,
      ),
    GoalMergeReview: ({ protectedBranch, pullRequestAvailable, targetBranch }) =>
      protectedBranch
        ? pullRequestAvailable
          ? resolve(
              msg`${{ branch: targetBranch }} is protected. Review the wiki changes, default answers, and assumptions below before opening a pull request or merging yourself.`,
            )
          : resolve(
              msg`${{ branch: targetBranch }} is protected. Review the wiki changes, default answers, and assumptions below before merging yourself.`,
            )
        : resolve(
            msg`Review the wiki changes, default answers, and assumptions below before merging into ${{ branch: targetBranch }}.`,
          ),
  });
}

/** What became of a person's answer on the board, or why it did nothing. */
export type BoardCommandResult = Data.TaggedEnum<{
  Done: { readonly result: ContextAgentCommandResult };
  Failed: { readonly reason: ContextAgentCommandError["reason"] | null };
}>;
export const BoardCommandResult = Data.taggedEnum<BoardCommandResult>();

const isCommandError = Schema.is(ContextAgentCommandError);

/** What became of a command sent to the board; null when it was interrupted. */
export function boardCommandResult(
  result: AtomCommandResult<ContextAgentCommandResult, unknown>,
): BoardCommandResult | null {
  if (AsyncResult.isSuccess(result)) return BoardCommandResult.Done({ result: result.value });
  if (isAtomCommandInterrupted(result)) return null;
  const error = Option.getOrNull(Cause.findErrorOption(result.cause));
  return BoardCommandResult.Failed({ reason: isCommandError(error) ? error.reason : null });
}

/** What became of an answer, in a line; null when it needs no words. */
export function boardCommandResultText(
  commandResult: BoardCommandResult,
  resolve: M = mSource,
): string | null {
  return BoardCommandResult.$match(commandResult, {
    Done: ({ result }) =>
      ContextAgentCommandResult.guards.GoalTaskCancelled(result) && result.requested
        ? resolve(msg("The Goal task is running; the Goal's planner will cancel it."))
        : null,
    Failed: ({ reason }) =>
      Match.value(reason).pipe(
        Match.when("unreachable", () => resolve(msg("context-agent did not answer. Try again."))),
        Match.when("facts_changed", () =>
          resolve(msg("The situation changed while you looked. Read it again and choose.")),
        ),
        Match.when("answer_conflict", () => resolve(msg("Another answer was recorded first."))),
        Match.when("not_waiting", () => resolve(msg("This no longer waits for you."))),
        Match.when("goal_missing", () => resolve(msg("This conversation has no active Goal."))),
        Match.when("spec_empty", () =>
          resolve(msg("Add at least one domain rule or ADR before locking the spec.")),
        ),
        Match.when("domain_impure", () =>
          resolve(msg("Domain pages and rules cannot name code paths or file extensions.")),
        ),
        Match.when("overlay_not_active", () =>
          resolve(msg("This Goal's spec overlay is already closed.")),
        ),
        Match.when("overlay_not_found", () =>
          resolve(msg("This Goal has no wiki spec to lock yet.")),
        ),
        Match.when("question_not_found", () =>
          resolve(msg("That question is no longer on this Goal.")),
        ),
        Match.when("choice_invalid", () => resolve(msg("Choose one of the listed options."))),
        Match.orElse(() => resolve(msg("context-agent refused the answer."))),
      ),
  });
}

/** What the agent is for: the Goal task it works on, or what it verifies or resolves. */
export function goalTaskAgentTitle(agent: ContextAgentBoardAgent, resolve: M = mSource): string {
  const goalTask = agent.goalTaskTitle ?? agent.goalTaskId ?? agent.name;
  return Match.value(agent.role).pipe(
    Match.when("goal_task", () => goalTask),
    Match.when("goal_task_verify", () =>
      resolve(
        msg({ context: "a context-agent agent verifying a Goal task" })`Verify ${{ goalTask }}`,
      ),
    ),
    Match.whenOr("expected_result_verify", "goal_verify", "goal_merge", (role) =>
      goalTaskAgentRoleLabel(role, resolve),
    ),
    Match.exhaustive,
  );
}

/** The agent's role alone, without the Goal task it belongs to. */
export function goalTaskAgentRoleLabel(
  role: ContextAgentBoardAgentRole,
  resolve: M = mSource,
): string {
  return Match.value(role).pipe(
    Match.when("goal_task", () =>
      resolve(msg({ context: "a context-agent agent doing a Goal task's work" })`Goal task agent`),
    ),
    Match.when("goal_task_verify", () =>
      resolve(
        msg({ context: "a context-agent agent verifying a Goal task" })`Goal task verification`,
      ),
    ),
    Match.when("expected_result_verify", () =>
      resolve(
        msg({
          context: "a context-agent agent verifying a Goal's expected result",
        })`Expected result verification`,
      ),
    ),
    Match.when("goal_verify", () =>
      resolve(
        msg({ context: "a context-agent agent verifying the Goal branch" })`Goal verification`,
      ),
    ),
    Match.when("goal_merge", () =>
      resolve(
        msg({
          context: "a context-agent agent resolving the Goal branch's merge conflicts",
        })`Branch conflicts`,
      ),
    ),
    Match.exhaustive,
  );
}

// The order agents take within a group: the agents doing a Goal task's work first.
const ROLE_ORDER = {
  goal_task: 0,
  goal_task_verify: 1,
  expected_result_verify: 2,
  goal_verify: 3,
  goal_merge: 4,
} satisfies Record<ContextAgentBoardAgentRole, number>;

const byRoleThenNewest = (left: ContextAgentBoardAgent, right: ContextAgentBoardAgent) =>
  ROLE_ORDER[left.role] - ROLE_ORDER[right.role] ||
  Date.parse(right.startedAt) - Date.parse(left.startedAt);

/** The board's agents, running ones apart from finished ones, each by role and then newest first. */
export function goalTaskAgentsByState(agents: ReadonlyArray<ContextAgentBoardAgent>): {
  readonly running: ReadonlyArray<ContextAgentBoardAgent>;
  readonly finished: ReadonlyArray<ContextAgentBoardAgent>;
} {
  const { running = [], finished = [] } = Arr.groupBy([...agents].sort(byRoleThenNewest), (agent) =>
    agent.status === "running" ? "running" : "finished",
  );
  return { running, finished };
}

/** A Goal task's agent wakes on a message after it ends; a verification or a merge does not. */
export function goalTaskAgentTakesMessages(agent: ContextAgentBoardAgent): boolean {
  return agent.role === "goal_task" || agent.status === "running";
}

const MESSAGE_DELIVERY_LABELS = {
  queued: msg("Queued. The agent reads it when its current tool call returns."),
  goal_task_reopened: msg("The Goal task was reopened. The agent continues from your message."),
  sent_to_planner: msg("The Goal task cannot reopen, so your message went to the Goal's planner."),
} satisfies Record<ContextAgentGoalTaskAgentMessageDelivery, string | Msg>;

/** Where a message to a board agent went, or why it was not sent; null for any other command. */
export function goalTaskAgentMessageResultText(
  commandResult: BoardCommandResult,
  resolve: M = mSource,
): string | null {
  return BoardCommandResult.$match(commandResult, {
    Done: ({ result }) =>
      ContextAgentCommandResult.guards.GoalTaskAgentMessageSent(result)
        ? resolve(MESSAGE_DELIVERY_LABELS[result.delivery])
        : null,
    Failed: ({ reason }) =>
      Match.value(reason).pipe(
        Match.when("unknown_thread", () =>
          resolve(msg("This thread does not run on context-agent yet.")),
        ),
        Match.when("unreachable", () => resolve(msg("context-agent did not answer. Try again."))),
        Match.when("agent_not_found", () =>
          resolve(msg("context-agent no longer knows this agent.")),
        ),
        Match.when("agent_finished", () =>
          resolve(msg("This agent has ended, and a message does not wake it.")),
        ),
        Match.when("empty_message", () => resolve(msg("Write a message first."))),
        // Refusals of answers, which a message does not get.
        Match.whenOr(
          "facts_changed",
          "answer_conflict",
          "not_waiting",
          "goal_missing",
          "spec_empty",
          "domain_impure",
          "overlay_not_active",
          "overlay_not_found",
          "question_not_found",
          "choice_invalid",
          "refused",
          () => resolve(msg("context-agent refused the message.")),
        ),
        Match.when(null, () => resolve(msg("Could not send the message."))),
        Match.exhaustive,
      ),
  });
}

export function transcriptToolStateLabel(
  state: ContextAgentTranscriptTool["state"],
  resolve: M = mSource,
): string {
  return Match.value(state).pipe(
    Match.when("running", () => resolve(msg({ context: "state of a tool call" })`Running`)),
    Match.when("done", () => resolve(msg({ context: "state of a tool call" })`Done`)),
    Match.when("failed", () => resolve(msg({ context: "state of a tool call" })`Failed`)),
    Match.exhaustive,
  );
}

/**
 * Whether a person archiving, settling or deleting the thread stops a Goal that has not finished.
 * Only context-agent stops its Goal then (the server's ThreadClosedReactor), so a thread on any
 * other provider is never asked about. `driver` reads the thread's provider, only for a thread
 * whose Goal has not finished.
 */
export function goalStopsWithThread(
  thread: Pick<EnvironmentThreadShell, "goal">,
  driver: () => ServerProvider["driver"] | undefined,
): boolean {
  if (thread.goal == null || thread.goal.status === "complete") return false;
  return driver() === "contextAgent";
}

/** What a person does that puts a thread away and stops its Goal. */
export type GoalStopAction = "archive" | "settle" | "delete";

/** The question to ask before an archive, settle or delete stops the thread's Goal. */
export function goalStopQuestion(
  threadTitle: string,
  action: GoalStopAction,
  resolve: M = mSource,
): { readonly title: string; readonly message: string } {
  const title = threadTitle;
  return Match.value(action).pipe(
    Match.when("archive", () => ({
      title: resolve(msg`Archive thread "${{ title }}"?`),
      message: resolve(
        msg("This also cancels its Goal. Restoring the thread will not resume the Goal."),
      ),
    })),
    Match.when("settle", () => ({
      title: resolve(msg`Settle thread "${{ title }}"?`),
      message: resolve(
        msg("This also cancels its Goal. Restoring the thread will not resume the Goal."),
      ),
    })),
    Match.when("delete", () => ({
      title: resolve(msg`Delete thread "${{ title }}"?`),
      message: resolve(msg("This also cancels its Goal.")),
    })),
    Match.exhaustive,
  );
}

/** The sentence a delete confirmation adds when deleting `count` threads stops a Goal. */
export function goalStopDeleteSentence(count: number, resolve: M = mSource): string {
  return count === 1
    ? resolve(msg("This also cancels its Goal."))
    : resolve(msg("This also cancels the Goals running in these threads."));
}

export const GOAL_ATTENTION_TITLES = {
  decision: msg({ context: "notification: a context-agent Goal asks a person" })`Decision needed`,
  approval: msg("Approval needed"),
  completed: msg({ context: "notification about a context-agent Goal" })`Goal completed`,
  failed: msg({ context: "notification about a context-agent Goal" })`Goal failed`,
} satisfies Record<ContextAgentAttentionReason, string | Msg>;

/**
 * Whether an attention is new to this app: the same waits of a thread are told once, even when
 * the subscription reads its last value again after a reconnect.
 */
export function createGoalAttentionGate() {
  const told = new Set<string>();
  return (environmentId: EnvironmentId, attention: ContextAgentAttention): boolean => {
    const key = `${threadKey({ environmentId, threadId: attention.threadId })}:${attention.key}`;
    if (told.has(key)) return false;
    told.add(key);
    return true;
  };
}
