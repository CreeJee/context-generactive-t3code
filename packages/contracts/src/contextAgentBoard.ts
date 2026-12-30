/**
 * A thread's context-agent board: its Goal, the Plan's Goal tasks and the agents the board runs, one
 * snapshot per engine change. Later parts (decisions, approvals) join the snapshot as optional
 * keys, so an older client keeps decoding a newer server's snapshots.
 */
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  ForwardCompatibleNullable,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const CONTEXT_AGENT_WS_METHODS = {
  subscribeBoard: "contextAgent.subscribeBoard",
  subscribeGoalTaskAgent: "contextAgent.subscribeGoalTaskAgent",
  command: "contextAgent.command",
  readGoalTask: "contextAgent.readGoalTask",
  subscribeAttention: "contextAgent.subscribeAttention",
} as const;

export const ContextAgentSubscribeBoardInput = Schema.Struct({ threadId: ThreadId });
export type ContextAgentSubscribeBoardInput = typeof ContextAgentSubscribeBoardInput.Type;

/**
 * What a board agent does for the Goal: work on a Goal task, verify a Goal task, verify the Goal branch,
 * verify one expected result, or resolve the Goal branch's conflicts with the user's branch.
 */
export const ContextAgentBoardAgentRole = Schema.Literals([
  "goal_task",
  "goal_task_verify",
  "goal_verify",
  "goal_merge",
  "expected_result_verify",
]);
export type ContextAgentBoardAgentRole = typeof ContextAgentBoardAgentRole.Type;

/** In the words thread lineage uses, so its labels and status dots apply. */
export const ContextAgentBoardAgentStatus = Schema.Literals([
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export type ContextAgentBoardAgentStatus = typeof ContextAgentBoardAgentStatus.Type;

export const ContextAgentBoardAgent = Schema.Struct({
  /** The engine's subagent id; later steps open the agent's conversation by it. */
  id: Schema.String,
  /** The engine's name for the agent, such as `goal-task-s1-g2`. */
  name: Schema.String,
  role: ContextAgentBoardAgentRole,
  /** The Goal task it works on or verifies; null for the Goal's own agents. */
  goalTaskId: Schema.NullOr(Schema.String),
  /** Null when the Goal task is no longer on the Goal's Plan. */
  goalTaskTitle: Schema.NullOr(Schema.String),
  status: ContextAgentBoardAgentStatus,
  startedAt: IsoDateTime,
  /** Null while it runs. */
  endedAt: Schema.NullOr(IsoDateTime),
});
export type ContextAgentBoardAgent = typeof ContextAgentBoardAgent.Type;

/** A Goal task's column on the Goal's board. */
export const ContextAgentGoalTaskStatus = Schema.Literals([
  "backlog",
  "ready",
  "in_progress",
  "verify",
  "done",
  "blocked",
  "developer_decision",
]);
export type ContextAgentGoalTaskStatus = typeof ContextAgentGoalTaskStatus.Type;

/**
 * Why the board stopped or delayed a Goal task: it waits to try again after a failure, the planner
 * replaces it, it failed too often, its work conflicts with the Goal branch, its queue item could
 * not be read, the Goal changed under it, or a later verification found its finished work broken.
 */
export const ContextAgentGoalTaskPendingReason = Schema.Literals([
  "retry_backoff",
  "replan_requested",
  "repeated_failure",
  "merge_conflict",
  "unreadable",
  "goal_changed",
  "upstream_regressed",
  "decision_requested",
  "question_reconciling",
]);
export type ContextAgentGoalTaskPendingReason = typeof ContextAgentGoalTaskPendingReason.Type;

/**
 * How the Goal task's last attempt failed: its agent's run, a cut from outside the run, its worktree,
 * its verification, a Goal branch that kept moving, or a bug.
 */
export const ContextAgentGoalTaskFailure = Schema.Literals([
  "agent",
  "cut_off",
  "worktree",
  "verification",
  "goal_branch_kept_moving",
  "defect",
]);
export type ContextAgentGoalTaskFailure = typeof ContextAgentGoalTaskFailure.Type;

export const ContextAgentGoalTaskPending = Schema.Struct({
  awaitingUser: Schema.optionalKey(Schema.Boolean),
  reason: ContextAgentGoalTaskPendingReason,
  failure: ForwardCompatibleNullable(ContextAgentGoalTaskFailure),
  /** Words to show with it: a verifier's or the planner's note, or the conflicting files. */
  note: Schema.NullOr(Schema.String),
});
export type ContextAgentGoalTaskPending = typeof ContextAgentGoalTaskPending.Type;

/**
 * A Goal task the planner added while the board runs, waiting for approval. `review` is the auto
 * permission mode's reviewer's answer when it would not approve the Goal task itself: it asks the user,
 * or would block the Goal task; null when no reviewer looked.
 */
export const ContextAgentGoalTaskApproval = Schema.Struct({
  review: Schema.NullOr(
    Schema.Struct({ decision: Schema.Literals(["ask", "block"]), reason: Schema.String }),
  ),
});
export type ContextAgentGoalTaskApproval = typeof ContextAgentGoalTaskApproval.Type;

export const ContextAgentPlanStatus = Schema.Literals([
  "draft",
  "ready",
  "executing",
  "completed",
  "blocked",
  "closed",
]);
export type ContextAgentPlanStatus = typeof ContextAgentPlanStatus.Type;

export const ContextAgentGoalTask = Schema.Struct({
  id: Schema.String,
  /** Its place in the Plan from 1: the `#n` the engine's `/board` command names it by. */
  number: PositiveInt,
  title: Schema.String,
  status: ContextAgentGoalTaskStatus,
  /** Suspended: nothing runs it until it is resumed. */
  suspended: Schema.Boolean,
  /** Null unless it waits for approval. */
  approval: Schema.NullOr(ContextAgentGoalTaskApproval),
  /** How many of its attempts failed. */
  failures: NonNegativeInt,
  /** Why the board stopped or delayed it; null while nothing does. */
  pendingReason: ForwardCompatibleNullable(ContextAgentGoalTaskPending),
  /** The commit the Goal task landed on the Goal branch as; null before the Goal task merge or on older servers. */
  commitSha: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The Goal's expected results it serves, by id. */
  expectedResults: Schema.Array(Schema.String),
  /** The Goal tasks it waits for, by id. */
  dependsOn: Schema.Array(Schema.String),
});
export type ContextAgentGoalTask = typeof ContextAgentGoalTask.Type;

/**
 * Where one of the Goal's expected results stands: no Goal task serves it, its Goal tasks are not done, it
 * waits for verification, or verification judged it met or not.
 */
export const ContextAgentExpectedResultState = Schema.Literals([
  "unplanned",
  "in_progress",
  "awaiting_verification",
  "met",
  "not_met",
]);
export type ContextAgentExpectedResultState = typeof ContextAgentExpectedResultState.Type;

export const ContextAgentBoardExpectedResult = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  state: ContextAgentExpectedResultState,
  /** What the verifier said, once it judged the result met or not. */
  summary: Schema.NullOr(Schema.String),
});
export type ContextAgentBoardExpectedResult = typeof ContextAgentBoardExpectedResult.Type;

export const ContextAgentGoalStatus = Schema.Literals([
  "draft",
  "active",
  "paused",
  "completed",
  "failed",
]);
export type ContextAgentGoalStatus = typeof ContextAgentGoalStatus.Type;

/** Progress of the Goal merge into the Goal target branch, in the engine's words. */
export const ContextAgentGoalMergeState = Schema.Literals([
  "resolving_conflict",
  "verifying",
  "verify_failed",
  "waiting_worktree",
  "target_moving",
  "awaiting_decision",
  "merged",
  "manual_merge",
  "pull_request_pending",
  "pull_request_created",
  "pull_request_uncertain",
  "pull_request_failed",
  "stopped",
]);
export type ContextAgentGoalMergeState = typeof ContextAgentGoalMergeState.Type;

export const ContextAgentGoalMerge = Schema.Struct({
  state: ContextAgentGoalMergeState,
  /** The pull request, once one was created. */
  url: Schema.NullOr(Schema.String),
  /** The verifier's note when the Goal did not pass, or the files in conflict. */
  note: Schema.NullOr(Schema.String),
});
export type ContextAgentGoalMerge = typeof ContextAgentGoalMerge.Type;

/**
 * Whether the Goal's orchestration runs well, retries after errors, or stopped after them and waits for a
 * person to restart it.
 */
export const ContextAgentGoalOrchestration = Schema.Literals(["healthy", "retrying", "stopped"]);
export type ContextAgentGoalOrchestration = typeof ContextAgentGoalOrchestration.Type;

export const ContextAgentGoalApproval = Schema.Struct({
  goalInstanceId: Schema.NonEmptyString,
  goalVersion: Schema.Int,
  planVersion: Schema.NullOr(Schema.Int),
  specVersion: Schema.NonEmptyString,
});
export type ContextAgentGoalApproval = typeof ContextAgentGoalApproval.Type;

/** The conversation's Goal and its Plan as a board. Long texts are cut short. */
export const ContextAgentGoalBoard = Schema.Struct({
  approval: Schema.optionalKey(ContextAgentGoalApproval),
  startPending: Schema.optionalKey(Schema.Boolean),
  runningUnknown: Schema.optionalKey(Schema.Boolean),
  /** Null while the conversation has no Goal, or its Goal could not be read. */
  goal: Schema.NullOr(Schema.Struct({ statement: Schema.String, status: ContextAgentGoalStatus })),
  /** The Goal runs as a Goal board: its orchestration starts and verifies Goal tasks. */
  running: Schema.Boolean,
  /** The user paused the Goal: no new Goal task starts; Goal tasks already running finish. */
  paused: Schema.Boolean,
  orchestration: ContextAgentGoalOrchestration,
  /** The board stopped waking its planner, which met no new expected result several times in a row. */
  plannerStalled: Schema.Boolean,
  /** Every unfinished Goal task is suspended or depends on a suspended one; nothing runs until one resumes. */
  allGoalTasksSuspended: Schema.optionalKey(Schema.Boolean),
  /** Verifications of Goal tasks, expected results, or the Goal that ended without a result and wait. */
  unverifiedCount: Schema.optionalKey(NonNegativeInt),
  /** The Plan stopped at `ready` (`/goal --stage`) and waits for a person to start the board. */
  stageOnly: Schema.optionalKey(Schema.Boolean),
  /** Status of the current Plan; null before one or on older servers. */
  planStatus: Schema.optionalKey(Schema.NullOr(ContextAgentPlanStatus)),
  /** The branch the Goal merges into; null when it has none. */
  targetBranch: Schema.NullOr(Schema.String),
  merge: ForwardCompatibleNullable(ContextAgentGoalMerge),
  expectedResults: ForwardCompatibleArray(ContextAgentBoardExpectedResult),
  /** In Plan order. */
  goalTasks: ForwardCompatibleArray(ContextAgentGoalTask),
});
export type ContextAgentGoalBoard = typeof ContextAgentGoalBoard.Type;

/** What a Goal task's decision asks a person about. */
export const ContextAgentDeveloperDecisionKind = Schema.Literals([
  "IntegrationConflict",
  "ImpactUnclear",
  "RetryExhausted",
  "ProtectedBranchMerge",
  "MergeConflict",
  "FileOverlap",
  "SpecVerificationRejected",
  "GoalMergeReview",
]);
export type ContextAgentDeveloperDecisionKind = typeof ContextAgentDeveloperDecisionKind.Type;

/** What a Goal task's decision asks, with the facts the engine saw. File lists are cut short. */
export const ContextAgentDeveloperDecisionQuestion = Schema.Union([
  /** A Goal task merge conflict. The engine sends the existing IntegrationConflict tag. */
  Schema.TaggedStruct("IntegrationConflict", { files: Schema.Array(Schema.String) }),
  /** The planner could not tell how a change of the Goal affects the Goal task. */
  Schema.TaggedStruct("ImpactUnclear", { fromGoalVersion: Schema.Int, toGoalVersion: Schema.Int }),
  /** Every attempt of the Goal task failed. */
  Schema.TaggedStruct("RetryExhausted", { attempts: NonNegativeInt }),
  /** The Goal would merge into a protected branch, which it never does by itself. */
  Schema.TaggedStruct("ProtectedBranchMerge", {
    targetBranch: Schema.String,
    pullRequestAvailable: Schema.Boolean,
  }),
  /** Merging the target branch into the Goal branch conflicted in these files. */
  Schema.TaggedStruct("MergeConflict", {
    targetBranch: Schema.String,
    files: Schema.Array(Schema.String),
  }),
  /** The Goal task's files overlap a Goal task of another Goal that has not merged yet. */
  Schema.TaggedStruct("FileOverlap", {
    otherGoalTaskId: Schema.String,
    files: Schema.Array(Schema.String),
  }),
  /** The Goal branch failed wiki rule verification or behavioral tests twice. */
  Schema.TaggedStruct("SpecVerificationRejected", {
    verification: Schema.Literals(["wiki_rule", "behavioral_test"]),
    rejections: NonNegativeInt,
    specSummary: Schema.String,
    extractedSignature: Schema.String,
    rejectionReason: Schema.String,
  }),
  /** Goal merge review: Goal passed verification and stops for Goal merge briefing review. */
  Schema.TaggedStruct("GoalMergeReview", {
    specVersion: Schema.optionalKey(Schema.String),
    targetBranch: Schema.String,
    protectedBranch: Schema.Boolean,
    pullRequestAvailable: Schema.Boolean,
    domainChanges: NonNegativeInt,
    adrChanges: NonNegativeInt,
    vocabularyChanges: NonNegativeInt,
    unansweredDefaults: NonNegativeInt,
    assumptions: NonNegativeInt,
  }),
]).pipe(Schema.toTaggedUnion("_tag"));
export type ContextAgentDeveloperDecisionQuestion =
  typeof ContextAgentDeveloperDecisionQuestion.Type;

/** An answer to a Goal task's decision; which ones a question takes is on the decision. */
export const ContextAgentDeveloperDecisionChoice = Schema.Literals([
  "resolved",
  "rework",
  "stop",
  "continue",
  "replace",
  "requeue",
  "create_pr",
  "manual_merge",
  "wait",
  "proceed",
  "redesign",
  "update_wiki",
  "merge",
]);
export type ContextAgentDeveloperDecisionChoice = typeof ContextAgentDeveloperDecisionChoice.Type;

/** A Goal task waiting for a person's decision. */
export const ContextAgentDeveloperDecision = Schema.Struct({
  requestId: Schema.String,
  goalInstanceId: Schema.String,
  goalTaskId: Schema.String,
  /** Which facts the question shows; an answer names them, and newer facts refuse it. */
  factsSeq: NonNegativeInt,
  /** The facts changed after the request first asked. */
  factsChanged: Schema.Boolean,
  question: ContextAgentDeveloperDecisionQuestion,
  /** The answers it takes, in the order to offer them. */
  choices: Schema.Array(ContextAgentDeveloperDecisionChoice),
  askedAt: IsoDateTime,
});
export type ContextAgentDeveloperDecision = typeof ContextAgentDeveloperDecision.Type;

/**
 * A tool call of one of the Goal's agents waiting for a person: the permission review was unsure
 * of it (`review`), or the tool asks on every call (`every_call`).
 */
export const ContextAgentToolApproval = Schema.Struct({
  id: Schema.String,
  /** The board agent asking, as the snapshot's agents carry it. */
  subagentId: Schema.String,
  toolName: Schema.String,
  /** What the call would do, cut short: its command, path or address, or else its arguments. */
  detail: Schema.String,
  /** Why it asks, in the review's words; cut short. */
  reason: Schema.String,
  askedBy: Schema.Literals(["review", "every_call"]),
  askedAt: IsoDateTime,
});
export type ContextAgentToolApproval = typeof ContextAgentToolApproval.Type;

export const ContextAgentWikiOverlayStatus = Schema.Literals([
  "draft",
  "approved",
  "promoted",
  "discarded",
]);
export type ContextAgentWikiOverlayStatus = typeof ContextAgentWikiOverlayStatus.Type;

/** Who opened an Overlay: a Goal, the job that proposes entries from memory, or the user changing an entry by hand. */
export const ContextAgentWikiOverlayOrigin = Schema.Literals([
  "goal",
  "wiki_proposal",
  "user_edit",
]);
export type ContextAgentWikiOverlayOrigin = typeof ContextAgentWikiOverlayOrigin.Type;

export const ContextAgentWikiProvenanceSource = Schema.Literals([
  "user",
  "memory",
  "code_confirmed",
]);
export type ContextAgentWikiProvenanceSource = typeof ContextAgentWikiProvenanceSource.Type;

export const ContextAgentWikiProvenance = Schema.Struct({
  source: ContextAgentWikiProvenanceSource,
  quote: Schema.String,
  memoryNodeId: Schema.optionalKey(Schema.String),
});
export type ContextAgentWikiProvenance = typeof ContextAgentWikiProvenance.Type;

export const ContextAgentWikiSpecAnchor = Schema.Struct({
  specKind: Schema.Literals(["e2e", "scenario", "unit"]),
  specRef: Schema.String,
});
export type ContextAgentWikiSpecAnchor = typeof ContextAgentWikiSpecAnchor.Type;

export const ContextAgentWikiDomainRule = Schema.Struct({
  slug: Schema.String,
  ruleId: Schema.String,
  body: Schema.String,
  provenance: ContextAgentWikiProvenance,
  specAnchor: Schema.NullOr(ContextAgentWikiSpecAnchor),
});
export type ContextAgentWikiDomainRule = typeof ContextAgentWikiDomainRule.Type;

export const ContextAgentWikiDomainPage = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  rules: Schema.Array(ContextAgentWikiDomainRule),
});
export type ContextAgentWikiDomainPage = typeof ContextAgentWikiDomainPage.Type;

/** Reusable background knowledge about the domain; it sets no rule. */
export const ContextAgentWikiKnowledgeArticle = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  body: Schema.String,
  provenance: ContextAgentWikiProvenance,
  relatedDomainSlugs: Schema.Array(Schema.String),
});
export type ContextAgentWikiKnowledgeArticle = typeof ContextAgentWikiKnowledgeArticle.Type;

export const ContextAgentWikiRejectedAlternative = Schema.Struct({
  alternative: Schema.String,
  reason: Schema.String,
});
export type ContextAgentWikiRejectedAlternative = typeof ContextAgentWikiRejectedAlternative.Type;

export const ContextAgentWikiAdr = Schema.Struct({
  adrId: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["accepted", "superseded"]),
  supersededBy: Schema.NullOr(Schema.String),
  problem: Schema.String,
  decision: Schema.String,
  rejectedAlternatives: Schema.optionalKey(Schema.Array(ContextAgentWikiRejectedAlternative)),
  invariants: Schema.Array(Schema.String),
  relatedDomainSlugs: Schema.Array(Schema.String),
  modulePaths: Schema.Array(Schema.String),
});
export type ContextAgentWikiAdr = typeof ContextAgentWikiAdr.Type;

export const ContextAgentWikiVocabularyEntry = Schema.Struct({
  koreanName: Schema.String,
  englishName: Schema.String,
  meaning: Schema.String,
  forbiddenSynonyms: Schema.Array(Schema.String),
  provenance: Schema.optionalKey(ContextAgentWikiProvenance),
});
export type ContextAgentWikiVocabularyEntry = typeof ContextAgentWikiVocabularyEntry.Type;

export const ContextAgentWikiEntryKind = Schema.Literals([
  "domain_page",
  "domain_rule",
  "knowledge_article",
  "adr",
  "vocabulary_entry",
]);
export type ContextAgentWikiEntryKind = typeof ContextAgentWikiEntryKind.Type;

export const ContextAgentWikiConflict = Schema.TaggedUnion({
  OverlayOverlap: {
    kind: ContextAgentWikiEntryKind,
    key: Schema.String,
    otherGoalInstanceId: Schema.String,
  },
  BaseChanged: {
    kind: ContextAgentWikiEntryKind,
    key: Schema.String,
    baseRevisionAtOpen: NonNegativeInt,
    changedRevision: NonNegativeInt,
  },
});
export type ContextAgentWikiConflict = typeof ContextAgentWikiConflict.Type;

/** An entry the Goal's Overlay deletes: its key among its kind, and what a person knows it by. */
export const ContextAgentWikiRemovedEntry = Schema.Struct({
  kind: ContextAgentWikiEntryKind,
  key: Schema.String,
  name: Schema.String,
});
export type ContextAgentWikiRemovedEntry = typeof ContextAgentWikiRemovedEntry.Type;

/**
 * What a Goal's Overlay changes in the project's wiki: the entries it sets, a page with only the
 * rules it sets, and the entries it deletes.
 */
export const ContextAgentGoalWiki = Schema.Struct({
  changedRules: Schema.optionalKey(Schema.Array(Schema.String)),
  approval: Schema.optionalKey(ContextAgentGoalApproval),
  overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  hasSpec: Schema.Boolean,
  domainPages: Schema.Array(ContextAgentWikiDomainPage),
  knowledgeArticles: Schema.Array(ContextAgentWikiKnowledgeArticle),
  adrs: Schema.Array(ContextAgentWikiAdr),
  vocabularyEntries: Schema.Array(ContextAgentWikiVocabularyEntry),
  removedEntries: Schema.Array(ContextAgentWikiRemovedEntry),
  conflicts: Schema.Array(ContextAgentWikiConflict),
});
export type ContextAgentGoalWiki = typeof ContextAgentGoalWiki.Type;

export const ContextAgentDomainQuestionOrigin = Schema.Literals([
  "new_spec",
  "legacy_behavior_confirmation",
]);
export type ContextAgentDomainQuestionOrigin = typeof ContextAgentDomainQuestionOrigin.Type;

export const ContextAgentDomainQuestionResolution = Schema.Literals([
  "confirmed_default",
  "applied_pre_merge",
  "reconciling",
  "unapplied_post_merge",
]);
export type ContextAgentDomainQuestionResolution = typeof ContextAgentDomainQuestionResolution.Type;

export const ContextAgentDomainQuestionChoice = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  experience: Schema.String,
  buildCost: Schema.String,
});
export type ContextAgentDomainQuestionChoice = typeof ContextAgentDomainQuestionChoice.Type;

export const ContextAgentDomainQuestionSuggestedGoal = Schema.Struct({
  statement: Schema.String,
  rationale: Schema.String,
});
export type ContextAgentDomainQuestionSuggestedGoal =
  typeof ContextAgentDomainQuestionSuggestedGoal.Type;

export const ContextAgentDomainQuestionAnswer = Schema.Struct({
  choiceId: Schema.String,
  note: Schema.NullOr(Schema.String),
  resolution: ContextAgentDomainQuestionResolution,
  suggestedGoal: Schema.NullOr(ContextAgentDomainQuestionSuggestedGoal),
  answeredAt: Schema.String,
});
export type ContextAgentDomainQuestionAnswer = typeof ContextAgentDomainQuestionAnswer.Type;

export const ContextAgentDomainQuestion = Schema.Struct({
  questionId: Schema.String,
  number: NonNegativeInt,
  recipientRole: Schema.String,
  origin: ContextAgentDomainQuestionOrigin,
  question: Schema.String,
  context: Schema.String,
  choices: Schema.Array(ContextAgentDomainQuestionChoice),
  defaultChoiceId: Schema.String,
  defaultRationale: Schema.String,
  affectedRuleIds: Schema.Array(Schema.String),
  affectedGoalTaskIds: Schema.Array(Schema.String),
  answer: Schema.NullOr(ContextAgentDomainQuestionAnswer),
});
export type ContextAgentDomainQuestion = typeof ContextAgentDomainQuestion.Type;

export const ContextAgentDomainQuestionBundle = Schema.Struct({
  recipientRole: Schema.String,
  questionIds: Schema.Array(Schema.String),
  copyText: Schema.String,
});
export type ContextAgentDomainQuestionBundle = typeof ContextAgentDomainQuestionBundle.Type;

export const ContextAgentDomainQuestions = Schema.Struct({
  questions: Schema.Array(ContextAgentDomainQuestion),
  reconcilingCount: NonNegativeInt,
  bundles: Schema.Array(ContextAgentDomainQuestionBundle),
  allCopyText: Schema.String,
});
export type ContextAgentDomainQuestions = typeof ContextAgentDomainQuestions.Type;

export const ContextAgentAgentAssumptionRecorder = Schema.Literals(["planner", "goal_task_agent"]);
export type ContextAgentAgentAssumptionRecorder = typeof ContextAgentAgentAssumptionRecorder.Type;

export const ContextAgentAgentAssumption = Schema.Struct({
  assumptionId: Schema.String,
  summary: Schema.String,
  rationale: Schema.String,
  goalTaskId: Schema.NullOr(Schema.String),
  recordedBy: ContextAgentAgentAssumptionRecorder,
  createdAt: Schema.String,
});
export type ContextAgentAgentAssumption = typeof ContextAgentAgentAssumption.Type;

export const ContextAgentGoalMergeBriefing = Schema.Struct({
  specVersion: Schema.optionalKey(Schema.String),
  overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  summaryMarkdown: Schema.String,
  assumptions: Schema.Array(ContextAgentAgentAssumption),
  canRelease: Schema.Boolean,
});
export type ContextAgentGoalMergeBriefing = typeof ContextAgentGoalMergeBriefing.Type;

export const ContextAgentBoardSnapshot = Schema.Struct({
  /** The engine conversation the thread runs as. */
  sessionId: Schema.String,
  /**
   * The Goal the agents belong to: the one running as a board, or else the latest Goal that ran
   * agents. Null before any.
   */
  goalInstanceId: Schema.NullOr(Schema.String),
  /** The Goal's agents, oldest first. */
  agents: Schema.Array(ContextAgentBoardAgent),
  /**
   * The Goal and its Goal tasks; null while the conversation has neither a Goal nor a Plan. Left out
   * until the board was first read, and by servers older than it.
   */
  board: Schema.optionalKey(Schema.NullOr(ContextAgentGoalBoard)),
  /** The Goal tasks' open decisions, oldest first. Left out until read, and by older servers. */
  decisions: Schema.optionalKey(ForwardCompatibleArray(ContextAgentDeveloperDecision)),
  /**
   * The Goal's agents' tool calls waiting for a person, oldest first. Left out until read, and by
   * older servers.
   */
  approvals: Schema.optionalKey(ForwardCompatibleArray(ContextAgentToolApproval)),
  /** The Goal's wiki view, Overlay diff and conflicts. Left out on older servers or without a Goal. */
  wiki: Schema.optionalKey(ContextAgentGoalWiki),
  /** The Goal's domain questions, copy bundles and answers. Left out on older servers or without a Goal. */
  questions: Schema.optionalKey(ContextAgentDomainQuestions),
  /** The Goal merge briefing without code diffs. Left out on older servers or without a Goal. */
  briefing: Schema.optionalKey(ContextAgentGoalMergeBriefing),
});
export type ContextAgentBoardSnapshot = typeof ContextAgentBoardSnapshot.Type;

/** Null when the thread is not a context-agent thread, or its engine conversation is unknown. */
export const ContextAgentBoardUpdate = Schema.NullOr(ContextAgentBoardSnapshot);
export type ContextAgentBoardUpdate = typeof ContextAgentBoardUpdate.Type;

/** The most messages one view of an agent's conversation asks for: the engine's page limit. */
export const CONTEXT_AGENT_TRANSCRIPT_MAX_LIMIT = 500;

export const ContextAgentSubscribeGoalTaskAgentInput = Schema.Struct({
  threadId: ThreadId,
  /** The engine's subagent id, as the board's agents carry it. */
  subagentId: Schema.String,
  /** The newest this many messages; a client asks for more to read further back. */
  limit: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: CONTEXT_AGENT_TRANSCRIPT_MAX_LIMIT }),
  ),
});
export type ContextAgentSubscribeGoalTaskAgentInput =
  typeof ContextAgentSubscribeGoalTaskAgentInput.Type;

/** A tool the agent called in a message, without its arguments or result. */
export const ContextAgentTranscriptTool = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  state: Schema.Literals(["running", "done", "failed"]),
});
export type ContextAgentTranscriptTool = typeof ContextAgentTranscriptTool.Type;

/**
 * One message of a board agent's conversation. `user` messages are its task and what it was sent
 * since, from the board or a person; `assistant` messages are the agent's own.
 */
export const ContextAgentTranscriptMessage = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  /** Markdown; a very long message is cut short. */
  text: Schema.String,
  tools: Schema.Array(ContextAgentTranscriptTool),
});
export type ContextAgentTranscriptMessage = typeof ContextAgentTranscriptMessage.Type;

export const ContextAgentGoalTaskAgentSnapshot = Schema.Struct({
  /** The engine conversation the thread runs as. */
  sessionId: Schema.String,
  agent: ContextAgentBoardAgent,
  /** The newest messages the view asked for, oldest first. */
  messages: Schema.Array(ContextAgentTranscriptMessage),
  /** Whether the conversation has messages before these. */
  hasOlder: Schema.Boolean,
});
export type ContextAgentGoalTaskAgentSnapshot = typeof ContextAgentGoalTaskAgentSnapshot.Type;

/** Null when the thread is not a context-agent thread, or the engine does not know the agent. */
export const ContextAgentGoalTaskAgentUpdate = Schema.NullOr(ContextAgentGoalTaskAgentSnapshot);
export type ContextAgentGoalTaskAgentUpdate = typeof ContextAgentGoalTaskAgentUpdate.Type;

export const ContextAgentReadGoalTaskInput = Schema.Struct({
  threadId: ThreadId,
  goalTaskId: Schema.String,
});
export type ContextAgentReadGoalTaskInput = typeof ContextAgentReadGoalTaskInput.Type;

/** A Goal task's details beyond the board: its task, and where its work is on disk. */
export const ContextAgentGoalTaskDetails = Schema.Struct({
  goalTaskId: Schema.String,
  /** A very long one is cut short. */
  description: Schema.String,
  acceptanceCriteria: Schema.Array(Schema.String),
  /** The folder the Goal task's tools run in, and its branch; null while the Goal task has no folder. */
  folder: Schema.NullOr(
    Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) }),
  ),
});
export type ContextAgentGoalTaskDetails = typeof ContextAgentGoalTaskDetails.Type;

/** Null when the thread is not a context-agent thread, or its board has no such Goal task. */
export const ContextAgentGoalTaskDetailsResult = Schema.NullOr(ContextAgentGoalTaskDetails);
export type ContextAgentGoalTaskDetailsResult = typeof ContextAgentGoalTaskDetailsResult.Type;

/** The context-agent app did not answer a read, or answered something unusable. */
export class ContextAgentReadError extends Schema.TaggedError<ContextAgentReadError>()(
  "ContextAgentReadError",
  { message: Schema.String },
) {}

/**
 * What a client asks of a thread's context-agent board. One RPC carries them all, so each later
 * one is a new case, not a new method to register and authorize.
 */
export const ContextAgentCommand = Schema.Union([
  /**
   * A person's message to a board agent. A running agent reads it when one of its tool calls
   * returns; an ended Goal task agent is woken in its conversation, or the message goes to the Goal's
   * planner when its Goal task cannot reopen.
   */
  Schema.TaggedStruct("SendGoalTaskAgentMessage", {
    subagentId: Schema.String,
    text: Schema.String,
  }),
  /** Answers a Goal task's decision for the facts the person saw, as the decision names them. */
  Schema.TaggedStruct("AnswerDeveloperDecision", {
    specVersion: Schema.optionalKey(Schema.String),
    requestId: Schema.String,
    goalInstanceId: Schema.String,
    goalTaskId: Schema.String,
    factsSeq: NonNegativeInt,
    kind: ContextAgentDeveloperDecisionKind,
    choice: ContextAgentDeveloperDecisionChoice,
  }),
  /** Lets a Goal task the planner added while the board ran start. */
  Schema.TaggedStruct("ApproveGoalTask", { goalTaskId: Schema.String }),
  /** Takes a Goal task off the Plan; refusing a Goal task that waits for approval is cancelling it. */
  Schema.TaggedStruct("CancelGoalTask", { goalTaskId: Schema.String }),
  /** Answers a board agent's tool call that waits for a person. */
  Schema.TaggedStruct("AnswerApproval", { approvalId: Schema.String, approved: Schema.Boolean }),
  /** Runs Goal orchestration again after it stopped on repeated errors. */
  Schema.TaggedStruct("RestartOrchestration", {}),
  /** Runs again the verifications that ended without a result. */
  Schema.TaggedStruct("RetryVerification", {}),
  /** Suspends a backlog or ready Goal task so nothing starts it until it is resumed. */
  Schema.TaggedStruct("SuspendGoalTask", { goalTaskId: Schema.String }),
  /** Resumes a suspended Goal task so the board can run it again. */
  Schema.TaggedStruct("ResumeGoalTask", { goalTaskId: Schema.String }),
  /** Approves a staged `ready` Plan (`/goal --stage`) and starts the Goal board. */
  Schema.TaggedStruct("StartBoard", { approval: ContextAgentGoalApproval, retry: Schema.Boolean }),
  /** Goal spec approval locks the Goal's draft wiki Overlay (`draft` -> `approved`). */
  Schema.TaggedStruct("ApproveWikiOverlay", { approval: ContextAgentGoalApproval }),
  /** Reopens an approved wiki Overlay back to `draft`. */
  Schema.TaggedStruct("ReopenWikiOverlay", { approval: ContextAgentGoalApproval }),
  /** Records an answer to a Goal domain question (Goal Task Reconciliation). */
  Schema.TaggedStruct("AnswerDomainQuestion", {
    questionId: Schema.String,
    choiceId: TrimmedNonEmptyString,
    note: Schema.optionalKey(Schema.String),
  }),
]).pipe(Schema.toTaggedUnion("_tag"));
export type ContextAgentCommand = typeof ContextAgentCommand.Type;

export const ContextAgentCommandInput = Schema.Struct({
  threadId: ThreadId,
  command: ContextAgentCommand,
});
export type ContextAgentCommandInput = typeof ContextAgentCommandInput.Type;

/**
 * What became of a message to a board agent: queued for the running agent, its Goal task reopened in
 * the ended agent's conversation, or handed to the Goal's planner.
 */
export const ContextAgentGoalTaskAgentMessageDelivery = Schema.Literals([
  "queued",
  "goal_task_reopened",
  "sent_to_planner",
]);
export type ContextAgentGoalTaskAgentMessageDelivery =
  typeof ContextAgentGoalTaskAgentMessageDelivery.Type;

/** One case per command, so a client reads what its command did. */
export const ContextAgentCommandResult = Schema.Union([
  Schema.TaggedStruct("GoalTaskAgentMessageSent", {
    delivery: ContextAgentGoalTaskAgentMessageDelivery,
  }),
  Schema.TaggedStruct("DeveloperDecisionAnswered", {}),
  Schema.TaggedStruct("GoalTaskApproved", {}),
  /** `requested`: the Goal task was running, so its cancel waits for the Goal's planner. */
  Schema.TaggedStruct("GoalTaskCancelled", { requested: Schema.Boolean }),
  Schema.TaggedStruct("ApprovalAnswered", {}),
  Schema.TaggedStruct("OrchestrationRestarted", {}),
  Schema.TaggedStruct("VerificationRetryRequested", {}),
  Schema.TaggedStruct("GoalTaskSuspensionChanged", { suspended: Schema.Boolean }),
  Schema.TaggedStruct("BoardStarted", {}),
  Schema.TaggedStruct("WikiOverlayChanged", {
    overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  }),
  Schema.TaggedStruct("DomainQuestionAnswered", {
    resolution: ContextAgentDomainQuestionResolution,
  }),
]).pipe(Schema.toTaggedUnion("_tag"));
export type ContextAgentCommandResult = typeof ContextAgentCommandResult.Type;

/**
 * Why a command did nothing. `unknown_thread`: the thread does not run on context-agent, or not
 * yet. `unreachable`: the app did not answer. The rest are the app's refusals; `refused` is any
 * other.
 */
export class ContextAgentCommandError extends Schema.TaggedError<ContextAgentCommandError>()(
  "ContextAgentCommandError",
  {
    reason: Schema.Literals([
      "unknown_thread",
      "unreachable",
      "agent_not_found",
      // A verification or merge that ended, which a message does not wake.
      "agent_finished",
      "empty_message",
      // The decision has newer facts, which the board has read again; the person answers again.
      "facts_changed",
      // Another answer was recorded first.
      "answer_conflict",
      // The decision, Goal task or tool call no longer waits for a person.
      "not_waiting",
      "goal_missing",
      "spec_empty",
      "domain_impure",
      "overlay_not_active",
      // The Goal never wrote to the wiki, so it has no spec to lock.
      "overlay_not_found",
      "question_not_found",
      "choice_invalid",
      "refused",
    ]),
    message: Schema.String,
  },
) {}

export const ContextAgentSubscribeAttentionInput = Schema.Struct({});
export type ContextAgentSubscribeAttentionInput = typeof ContextAgentSubscribeAttentionInput.Type;

/**
 * Why a context-agent thread's Goal needs the user: a Goal task's new decision, a new Goal task or tool call
 * to approve, or the Goal ended done or failed.
 */
export const ContextAgentAttentionReason = Schema.Literals([
  "decision",
  "approval",
  "completed",
  "failed",
]);
export type ContextAgentAttentionReason = typeof ContextAgentAttentionReason.Type;

/**
 * A context-agent Goal started waiting for the user. The server tells each wait once, as it
 * appears, and brings the thread back from settled first; a client tells the user.
 */
export const ContextAgentAttention = Schema.Struct({
  threadId: ThreadId,
  /** The thread's title when it was told. */
  threadTitle: Schema.String,
  /** The most pressing of the waits it tells, when several appeared at once. */
  reason: ContextAgentAttentionReason,
  /** Names the waits it tells; a client that already told the user about them does not again. */
  key: Schema.String,
});
export type ContextAgentAttention = typeof ContextAgentAttention.Type;
