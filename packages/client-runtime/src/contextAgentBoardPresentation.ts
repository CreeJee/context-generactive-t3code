/**
 * How web and mobile present a context-agent thread's Goal board: the cards' groups and the
 * labels of what the board holds, its agents, what becomes of a person's answer, the question
 * before a Goal stops with its thread, and which of the Goal's waits a client already told.
 */
import {
  type ContextAgentAssumptionRecorder,
  type ContextAgentAttention,
  type ContextAgentAttentionReason,
  type ContextAgentBoardAgent,
  type ContextAgentBoardAgentRole,
  type ContextAgentBoardCard,
  type ContextAgentBoardSnapshot,
  type ContextAgentCardAgentMessageDelivery,
  type ContextAgentCardFailure,
  type ContextAgentCardStatus,
  type ContextAgentCardStopReason,
  ContextAgentCommandError,
  ContextAgentCommandResult,
  type ContextAgentDecisionChoice,
  type ContextAgentDecisionKind,
  ContextAgentDecisionQuestion,
  type ContextAgentGoalBoard,
  type ContextAgentGoalMergeState,
  type ContextAgentGoalWiki,
  type ContextAgentExpectedResultState,
  type ContextAgentQuestionOrigin,
  type ContextAgentQuestionResolution,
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
 * The groups the board's cards are listed in. A card waiting for approval stands apart from its
 * column, since a person has to act on it; the others group by column.
 */
export type BoardCardGroupKey = ContextAgentCardStatus | "approval";

/** Those that wait for a person first, then the work going on, then what waits, then done. */
const GROUP_ORDER: ReadonlyArray<BoardCardGroupKey> = [
  "developer_decision",
  "approval",
  "blocked",
  "in_progress",
  "verify",
  "ready",
  "backlog",
  "done",
];

export interface BoardCardGroup {
  readonly key: BoardCardGroupKey;
  /** In Plan order. */
  readonly cards: ReadonlyArray<ContextAgentBoardCard>;
}

const boardCardGroupKey = (card: ContextAgentBoardCard): BoardCardGroupKey =>
  card.approval === null ? card.status : "approval";

/** The board's cards by group, in the groups' order; a group without cards is left out. */
export function groupBoardCards(
  cards: ReadonlyArray<ContextAgentBoardCard>,
): ReadonlyArray<BoardCardGroup> {
  const groups = Arr.groupBy(cards, boardCardGroupKey);
  return GROUP_ORDER.flatMap((key) => {
    const grouped = groups[key];
    return grouped === undefined ? [] : [{ key, cards: grouped }];
  });
}

export const BOARD_CARD_GROUP_LABELS = {
  developer_decision: msg({ context: "group of context-agent board cards" })`Needs a decision`,
  approval: msg({ context: "group of context-agent board cards" })`Waiting for approval`,
  blocked: msg({ context: "group of context-agent board cards" })`Blocked`,
  in_progress: msg({ context: "group of context-agent board cards" })`In progress`,
  verify: msg({ context: "group of context-agent board cards" })`Being verified`,
  ready: msg({ context: "group of context-agent board cards" })`Ready`,
  backlog: msg({ context: "group of context-agent board cards" })`Backlog`,
  done: msg({ context: "group of context-agent board cards" })`Done`,
} satisfies Record<BoardCardGroupKey, string | Msg>;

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
  unplanned: msg({ context: "state of a Goal's expected result" })`No card serves it yet`,
  in_progress: msg({ context: "state of a Goal's expected result" })`Its cards are not done`,
  awaiting_verification: msg({
    context: "state of a Goal's expected result",
  })`Waiting for verification`,
  met: msg({ context: "state of a Goal's expected result" })`Met`,
  not_met: msg({ context: "state of a Goal's expected result" })`Not met`,
} satisfies Record<ContextAgentExpectedResultState, string | Msg>;

export const CARD_STOP_LABELS = {
  retry_backoff: msg({ context: "why a context-agent card stopped" })`Trying again soon`,
  replan_requested: msg({ context: "why a context-agent card stopped" })`Being replanned`,
  repeated_failure: msg({ context: "why a context-agent card stopped" })`Failed repeatedly`,
  merge_conflict: msg({ context: "why a context-agent card stopped" })`Merge conflict`,
  unreadable: msg({ context: "why a context-agent card stopped" })`Could not be read`,
  goal_changed: msg({ context: "why a context-agent card stopped" })`The Goal changed`,
  upstream_regressed: msg({ context: "why a context-agent card stopped" })`Found broken later`,
  yielded: msg({ context: "why a context-agent card stopped" })`Paused by card agent`,
  question_reconciling: msg({
    context: "why a context-agent card stopped",
  })`Waiting for answer reconciliation`,
} satisfies Record<ContextAgentCardStopReason, string | Msg>;

export const CARD_FAILURE_LABELS = {
  agent: msg("The agent's run failed."),
  cut_off: msg("The agent's run was cut off."),
  worktree: msg("Its worktree could not be prepared."),
  verification: msg("It did not pass verification."),
  goal_branch_kept_moving: msg("The Goal branch kept moving during verification."),
  defect: msg("A bug stopped it."),
} satisfies Record<ContextAgentCardFailure, string | Msg>;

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
 * The agent working on or verifying the card now, or else the last one that did; null before any.
 * The Goal's own verifications and merges belong to no card.
 */
export function cardCurrentAgent(
  card: ContextAgentBoardCard,
  agents: ReadonlyArray<ContextAgentBoardAgent>,
): ContextAgentBoardAgent | null {
  const own = agents
    .filter((agent) => agent.cardId === card.id)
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
  vocabulary_term: msg({ context: "kind of wiki entry in conflict" })`Vocabulary term`,
} satisfies Record<ContextAgentWikiEntryKind, string | Msg>;

export const QUESTION_ORIGIN_LABELS = {
  new_spec: msg({ context: "origin of a domain question" })`New spec`,
  legacy_behavior_confirmation: msg({
    context: "origin of a domain question",
  })`Existing behavior`,
} satisfies Record<ContextAgentQuestionOrigin, string | Msg>;

export const QUESTION_RESOLUTION_LABELS = {
  confirmed_default: msg({
    context: "4-A resolution status of a question answer",
  })`Confirmed default`,
  applied_pre_merge: msg({
    context: "4-A resolution status of a question answer",
  })`Applied before merge`,
  reconciling: msg({ context: "4-A resolution status of a question answer" })`Reconciling cards`,
  unapplied_post_merge: msg({
    context: "4-A resolution status of a question answer",
  })`Arrived after merge`,
} satisfies Record<ContextAgentQuestionResolution, string | Msg>;

export const ASSUMPTION_RECORDER_LABELS = {
  planner: msg({ context: "who recorded a Goal assumption" })`Planner`,
  card_agent: msg({ context: "who recorded a Goal assumption" })`Card agent`,
} satisfies Record<ContextAgentAssumptionRecorder, string | Msg>;

/** Whether Checkpoint ① spec review is ready for the user to approve before cards run. */
export function isWikiSpecWaiting(wiki: ContextAgentGoalWiki | null | undefined): boolean {
  return wiki?.overlayStatus === "draft" && wiki.hasSpec;
}

/** Whether a staged Plan is ready for the user to review and start the board. */
export function isStagedPlanWaiting(board: ContextAgentGoalBoard | null | undefined): boolean {
  return board?.stageOnly === true && board.planStatus === "ready" && !board.running;
}

/** Whether the board is running with every remaining card on hold. */
export function isAllHeldWaiting(board: ContextAgentGoalBoard | null | undefined): boolean {
  return board?.running === true && board.allHeld === true;
}

/** How many verifications ended without a verdict on a running board and wait to run again. */
export function unjudgedVerificationCount(board: ContextAgentGoalBoard | null | undefined): number {
  return board?.running === true ? Math.max(0, board.unjudgedVerifications ?? 0) : 0;
}

/** Whether a person can put this card on hold or release its hold from the board. */
export function canToggleCardHold(
  board: ContextAgentGoalBoard,
  card: ContextAgentBoardCard,
): boolean {
  if (card.approval !== null) return false;
  if (card.status !== "backlog" && card.status !== "ready") return false;
  if (board.goal?.status === "completed" || board.goal?.status === "failed") return false;
  return board.running || board.planStatus === "draft" || board.planStatus === "ready";
}

/**
 * How many things wait for a person on the board: open decisions, cards waiting for approval,
 * the agents' tool calls, Checkpoint ① draft spec approval, staged Plan start, and all-held
 * pauses. Zero before the board was read.
 */
export function boardWaitingCount(snapshot: ContextAgentBoardSnapshot | null | undefined): number {
  if (snapshot == null) return 0;
  const approvalCards = snapshot.board?.cards.filter((card) => card.approval !== null).length ?? 0;
  return (
    (snapshot.decisions?.length ?? 0) +
    approvalCards +
    (snapshot.approvals?.length ?? 0) +
    (isWikiSpecWaiting(snapshot.wiki) ? 1 : 0) +
    (isStagedPlanWaiting(snapshot.board) ? 1 : 0) +
    (isAllHeldWaiting(snapshot.board) ? 1 : 0)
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
  PreReleaseReview: () => "PreReleaseReview",
} satisfies { readonly [Kind in ContextAgentDecisionKind]: () => Kind };

/** The kind of decision a question asks, as an answer names it. */
export const decisionKind = (question: ContextAgentDecisionQuestion): ContextAgentDecisionKind =>
  ContextAgentDecisionQuestion.match(question, DECISION_KINDS);

/** Narrows to `SpecVerificationRejected` without React Compiler uppercase-guard warnings. */
export const specVerificationQuestion = (question: ContextAgentDecisionQuestion) =>
  ContextAgentDecisionQuestion.guards.SpecVerificationRejected(question) ? question : null;

/** Narrows a decision question to `PreReleaseReview` without React Compiler uppercase-guard warnings. */
export const preReleaseReviewQuestion = (question: ContextAgentDecisionQuestion) =>
  ContextAgentDecisionQuestion.guards.PreReleaseReview(question) ? question : null;

const DECISION_TITLES = {
  IntegrationConflict: msg("The card conflicts with the Goal branch"),
  ImpactUnclear: msg("The Goal changed; does the card still fit?"),
  RetryExhausted: msg("Every attempt of the card failed"),
  ProtectedBranchMerge: msg("The Goal would merge into a protected branch"),
  MergeConflict: msg("Merging your branch into the Goal branch conflicted"),
  FileOverlap: msg("Another Goal changed the same files"),
  SpecVerificationRejected: msg("The blind spec verification rejected the Goal branch twice."),
  PreReleaseReview: msg("Review the pre-release briefing before merging."),
} satisfies Record<ContextAgentDecisionKind, string | Msg>;

/** Heading of a developer decision, naming what was verified or the target branch when present. */
export function decisionTitle(
  question: ContextAgentDecisionQuestion,
  resolve: M = mSource,
): string {
  if (ContextAgentDecisionQuestion.guards.SpecVerificationRejected(question)) {
    return question.verification === "interface"
      ? resolve(msg("The blind interface verification rejected the Goal branch twice."))
      : resolve(msg("The behavioral spec verification rejected the Goal branch twice."));
  }
  if (ContextAgentDecisionQuestion.guards.PreReleaseReview(question)) {
    return resolve(
      msg`Review the pre-release briefing before merging into ${{ targetBranch: question.targetBranch }}.`,
    );
  }
  return resolve(DECISION_TITLES[decisionKind(question)]);
}

/** What each answer does, as the engine's own page words it. */
const DECISION_CHOICE_LABELS = {
  resolved: msg({ context: "answer: the person resolved a conflict" })`I resolved it`,
  rework: msg({ context: "answer to a context-agent card's decision" })`Redo the card`,
  stop: msg({ context: "answer to a context-agent card's decision" })`Stop the card`,
  continue: msg({ context: "answer: the card still fits the changed Goal" })`Keep the card`,
  replace: msg({
    context: "answer to a context-agent card's decision",
  })`Replace it with a new card`,
  requeue: msg({ context: "answer: put a failed context-agent card back in line" })`Try again`,
  create_pr: msg({ context: "answer to a context-agent merge decision" })`Open a pull request`,
  manual_merge: msg({ context: "answer to a context-agent merge decision" })`I'll merge it myself`,
  wait: msg({
    context: "answer: run the card after the other Goal merges",
  })`Wait for the other Goal`,
  proceed: msg({ context: "answer: run the card despite the overlap" })`Go ahead now`,
  redesign: msg({
    context: "answer to a context-agent spec verification decision",
  })`Redesign the code`,
  update_wiki: msg({
    context: "answer to a context-agent spec verification decision",
  })`Update the wiki spec`,
  merge: msg({ context: "answer to a context-agent pre-release review" })`Merge now`,
} satisfies Record<ContextAgentDecisionChoice, string | Msg>;

/** Where an answer does something else for one kind of decision. */
const KIND_CHOICE_LABELS: Partial<
  Record<ContextAgentDecisionKind, Partial<Record<ContextAgentDecisionChoice, string | Msg>>>
> = {
  IntegrationConflict: {
    resolved: msg({
      context: "answer: the person resolved the card's conflict",
    })`I resolved it; verify again`,
  },
  MergeConflict: {
    resolved: msg({
      context: "answer: the person resolved the merge conflict",
    })`I resolved it; merge again`,
    stop: msg({ context: "answer to a context-agent merge decision" })`Stop merging by itself`,
  },
  PreReleaseReview: {
    rework: msg({ context: "answer to a context-agent pre-release review" })`Send back for rework`,
  },
};

export function decisionChoiceLabel(
  kind: ContextAgentDecisionKind,
  choice: ContextAgentDecisionChoice,
): string | Msg {
  return KIND_CHOICE_LABELS[kind]?.[choice] ?? DECISION_CHOICE_LABELS[choice];
}

/** A file list the board shows in a line; the board cuts long ones short. */
const fileList = (files: ReadonlyArray<string>) => files.join(", ");

/** What a card's decision asks, from the facts the board read. */
export function decisionDetailText(
  question: ContextAgentDecisionQuestion,
  resolve: M = mSource,
): string {
  return Match.valueTags(question, {
    IntegrationConflict: ({ files }) =>
      resolve(
        msg`Its work kept conflicting with the Goal branch in ${{ files: fileList(files) }}. The merge is left in progress in the card's folder.`,
      ),
    ImpactUnclear: ({ fromGoalVersion, toGoalVersion }) =>
      resolve(
        msg`The planner could not tell what the change from Goal v${{ from: fromGoalVersion }} to v${{ to: toGoalVersion }} means for this card.`,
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
    FileOverlap: ({ otherCardId, files }) =>
      resolve(
        msg`Card ${{ card: otherCardId }} of another Goal changed ${{ files: fileList(files) }} and has not merged yet. Choose which goes first.`,
      ),
    SpecVerificationRejected: ({ rejections, rejectionReason }) =>
      resolve(
        msg`Rejected ${{ rejections }} times without passing spec verification: ${{ reason: rejectionReason }}`,
      ),
    PreReleaseReview: ({ protectedBranch, pullRequestAvailable, targetBranch }) =>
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
export type BoardCommandOutcome = Data.TaggedEnum<{
  Done: { readonly result: ContextAgentCommandResult };
  Failed: { readonly reason: ContextAgentCommandError["reason"] | null };
}>;
export const BoardCommandOutcome = Data.taggedEnum<BoardCommandOutcome>();

const isCommandError = Schema.is(ContextAgentCommandError);

/** What became of a command sent to the board; null when it was interrupted. */
export function boardCommandOutcome(
  result: AtomCommandResult<ContextAgentCommandResult, unknown>,
): BoardCommandOutcome | null {
  if (AsyncResult.isSuccess(result)) return BoardCommandOutcome.Done({ result: result.value });
  if (isAtomCommandInterrupted(result)) return null;
  const error = Option.getOrNull(Cause.findErrorOption(result.cause));
  return BoardCommandOutcome.Failed({ reason: isCommandError(error) ? error.reason : null });
}

/** What became of an answer, in a line; null when it needs no words. */
export function boardCommandOutcomeText(
  outcome: BoardCommandOutcome,
  resolve: M = mSource,
): string | null {
  return BoardCommandOutcome.$match(outcome, {
    Done: ({ result }) =>
      ContextAgentCommandResult.guards.CardCancelled(result) && result.requested
        ? resolve(msg("The card is running; the Goal's planner will cancel it."))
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

/** What the agent is for: the card it works on, or what it verifies or resolves. */
export function cardAgentTitle(agent: ContextAgentBoardAgent, resolve: M = mSource): string {
  const card = agent.cardTitle ?? agent.cardId ?? agent.name;
  return Match.value(agent.role).pipe(
    Match.when("card", () => card),
    Match.when("card_verify", () =>
      resolve(msg({ context: "a context-agent agent verifying a card" })`Verify ${{ card }}`),
    ),
    Match.whenOr("expected_result_verify", "goal_verify", "goal_merge", (role) =>
      cardAgentRoleLabel(role, resolve),
    ),
    Match.exhaustive,
  );
}

/** The agent's role alone, without the card it belongs to. */
export function cardAgentRoleLabel(role: ContextAgentBoardAgentRole, resolve: M = mSource): string {
  return Match.value(role).pipe(
    Match.when("card", () =>
      resolve(msg({ context: "a context-agent agent doing a card's work" })`Card agent`),
    ),
    Match.when("card_verify", () =>
      resolve(msg({ context: "a context-agent agent verifying a card" })`Card verification`),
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

// The order agents take within a group: the agents doing a card's work first.
const ROLE_ORDER = {
  card: 0,
  card_verify: 1,
  expected_result_verify: 2,
  goal_verify: 3,
  goal_merge: 4,
} satisfies Record<ContextAgentBoardAgentRole, number>;

const byRoleThenNewest = (left: ContextAgentBoardAgent, right: ContextAgentBoardAgent) =>
  ROLE_ORDER[left.role] - ROLE_ORDER[right.role] ||
  Date.parse(right.startedAt) - Date.parse(left.startedAt);

/** The board's agents, running ones apart from finished ones, each by role and then newest first. */
export function cardAgentsByState(agents: ReadonlyArray<ContextAgentBoardAgent>): {
  readonly running: ReadonlyArray<ContextAgentBoardAgent>;
  readonly finished: ReadonlyArray<ContextAgentBoardAgent>;
} {
  const { running = [], finished = [] } = Arr.groupBy([...agents].sort(byRoleThenNewest), (agent) =>
    agent.status === "running" ? "running" : "finished",
  );
  return { running, finished };
}

/** A card's agent wakes on a message after it ends; a verification or a merge does not. */
export function cardAgentTakesMessages(agent: ContextAgentBoardAgent): boolean {
  return agent.role === "card" || agent.status === "running";
}

const MESSAGE_DELIVERY_LABELS = {
  queued: msg("Queued. The agent reads it when its current tool call returns."),
  card_reopened: msg("The card was reopened. The agent continues from your message."),
  sent_to_planner: msg("The card cannot reopen, so your message went to the Goal's planner."),
} satisfies Record<ContextAgentCardAgentMessageDelivery, string | Msg>;

/** Where a message to a board agent went, or why it was not sent; null for any other command. */
export function cardAgentMessageOutcomeText(
  outcome: BoardCommandOutcome,
  resolve: M = mSource,
): string | null {
  return BoardCommandOutcome.$match(outcome, {
    Done: ({ result }) =>
      ContextAgentCommandResult.guards.CardAgentMessageSent(result)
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
        msg(
          "This also stops its Goal. Unarchiving the thread later brings the thread back, but not its Goal.",
        ),
      ),
    })),
    Match.when("settle", () => ({
      title: resolve(msg`Settle thread "${{ title }}"?`),
      message: resolve(
        msg(
          "This also stops its Goal. Un-settling the thread later brings the thread back, but not its Goal.",
        ),
      ),
    })),
    Match.when("delete", () => ({
      title: resolve(msg`Delete thread "${{ title }}"?`),
      message: resolve(msg("This also stops its Goal.")),
    })),
    Match.exhaustive,
  );
}

/** The sentence a delete confirmation adds when deleting `count` threads stops a Goal. */
export function goalStopDeleteSentence(count: number, resolve: M = mSource): string {
  return count === 1
    ? resolve(msg("This also stops its Goal."))
    : resolve(msg("This also stops the Goals running in these threads."));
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
