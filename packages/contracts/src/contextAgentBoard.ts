/**
 * A thread's context-agent board: its Goal, the Plan's cards and the agents the board runs, one
 * snapshot per engine change. Later parts (decisions, approvals) join the snapshot as optional
 * keys, so an older client keeps decoding a newer server's snapshots.
 */
import * as Effect from "effect/Effect";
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
  subscribeCardAgent: "contextAgent.subscribeCardAgent",
  command: "contextAgent.command",
  readCard: "contextAgent.readCard",
  subscribeAttention: "contextAgent.subscribeAttention",
} as const;

export const ContextAgentSubscribeBoardInput = Schema.Struct({ threadId: ThreadId });
export type ContextAgentSubscribeBoardInput = typeof ContextAgentSubscribeBoardInput.Type;

/**
 * What a board agent does for the Goal: work on a card, verify a card, verify the Goal branch,
 * verify one expected result, or resolve the Goal branch's conflicts with the user's branch. A name
 * that changed after v0.11.0, here and below, still goes over the wire as v0.11.0 knows it, so a
 * client and a server of different releases read each other.
 */
export const ContextAgentBoardAgentRole = Schema.Union([
  Schema.Literals(["card", "card_verify", "goal_verify", "goal_merge"]),
  Schema.Literal("outcome_verify").transform("expected_result_verify"),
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
  /** The engine's name for the agent, such as `card-s1-g2`. */
  name: Schema.String,
  role: ContextAgentBoardAgentRole,
  /** The card it works on or verifies; null for the Goal's own agents. */
  cardId: Schema.NullOr(Schema.String),
  /** Null when the card is no longer on the Goal's Plan. */
  cardTitle: Schema.NullOr(Schema.String),
  status: ContextAgentBoardAgentStatus,
  startedAt: IsoDateTime,
  /** Null while it runs. */
  endedAt: Schema.NullOr(IsoDateTime),
});
export type ContextAgentBoardAgent = typeof ContextAgentBoardAgent.Type;

/** A card's column on the Goal's board, in the engine's words. */
export const ContextAgentCardStatus = Schema.Union([
  Schema.Literals(["backlog", "ready", "in_progress", "verify", "done", "blocked"]),
  Schema.Literal("human_decision").transform("developer_decision"),
]);
export type ContextAgentCardStatus = typeof ContextAgentCardStatus.Type;

/** A case v0.11.0 knows by the tag `released`. */
const releasedCase = <
  const Released extends string,
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
>(
  released: Released,
  tag: Tag,
  fields: Fields,
) =>
  Schema.Struct({
    _tag: Schema.Literal(released)
      .transform(tag)
      .pipe(Schema.withConstructorDefault(Effect.succeed(tag))),
    ...fields,
  });

/**
 * Why the board stopped or delayed a card: it waits to try again after a failure, the planner
 * replaces it, it failed too often, its work conflicts with the Goal branch, its queue item could
 * not be read, the Goal changed under it, or a later verification found its finished work broken.
 */
export const ContextAgentCardStopReason = Schema.Literals([
  "retry_backoff",
  "replan_requested",
  "repeated_failure",
  "merge_conflict",
  "unreadable",
  "goal_changed",
  "upstream_regressed",
  "yielded",
  "question_reconciling",
]);
export type ContextAgentCardStopReason = typeof ContextAgentCardStopReason.Type;

/**
 * How the card's last attempt failed: its agent's run, a cut from outside the run, its worktree,
 * its verification, a Goal branch that kept moving, or a bug.
 */
export const ContextAgentCardFailure = Schema.Literals([
  "agent",
  "cut_off",
  "worktree",
  "verification",
  "goal_branch_kept_moving",
  "defect",
]);
export type ContextAgentCardFailure = typeof ContextAgentCardFailure.Type;

export const ContextAgentCardStop = Schema.Struct({
  reason: ContextAgentCardStopReason,
  failure: ForwardCompatibleNullable(ContextAgentCardFailure),
  /** Words to show with it: a verifier's or the planner's note, or the conflicting files. */
  note: Schema.NullOr(Schema.String),
});
export type ContextAgentCardStop = typeof ContextAgentCardStop.Type;

/**
 * A card the planner added while the board runs, waiting for approval. `review` is the auto
 * permission mode's reviewer's answer when it would not approve the card itself: it asks the user,
 * or would block the card; null when no reviewer looked.
 */
export const ContextAgentCardApproval = Schema.Struct({
  review: Schema.NullOr(
    Schema.Struct({ decision: Schema.Literals(["ask", "block"]), reason: Schema.String }),
  ),
});
export type ContextAgentCardApproval = typeof ContextAgentCardApproval.Type;

export const ContextAgentPlanStatus = Schema.Literals([
  "draft",
  "ready",
  "executing",
  "completed",
  "closed",
]);
export type ContextAgentPlanStatus = typeof ContextAgentPlanStatus.Type;

export const ContextAgentBoardCard = Schema.Struct({
  id: Schema.String,
  /** Its place in the Plan from 1: the `#n` the engine's `/board` command names it by. */
  number: PositiveInt,
  title: Schema.String,
  status: ContextAgentCardStatus,
  /** Put on hold: nothing runs it until it is released. */
  held: Schema.Boolean,
  /** Null unless it waits for approval. */
  approval: Schema.NullOr(ContextAgentCardApproval),
  /** How many of its attempts failed. */
  failures: NonNegativeInt,
  /** Why the board stopped or delayed it; null while nothing does. */
  stop: ForwardCompatibleNullable(ContextAgentCardStop),
  /** The commit the card landed on the Goal branch as; null before integration or on older servers. */
  commitSha: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The Goal's expected results it serves, by id. */
  expectedResults: Schema.Array(Schema.String),
  /** The cards it waits for, by id. */
  dependsOn: Schema.Array(Schema.String),
}).pipe(Schema.encodeKeys({ expectedResults: "outcomes" }));
export type ContextAgentBoardCard = typeof ContextAgentBoardCard.Type;

/**
 * Where one of the Goal's expected results stands: no card serves it, its cards are not done, it
 * waits for verification, or verification judged it met or not.
 */
export const ContextAgentExpectedResultState = Schema.Union([
  Schema.Literals(["unplanned", "in_progress", "met", "not_met"]),
  Schema.Literal("awaiting_check").transform("awaiting_verification"),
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

/** Where the Goal's merge into its target branch stands, in the engine's words. */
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
 * Whether the board's loop runs well, retries after errors, or stopped after them and waits for a
 * person to restart it.
 */
export const ContextAgentBoardLoop = Schema.Literals(["healthy", "retrying", "stopped"]);
export type ContextAgentBoardLoop = typeof ContextAgentBoardLoop.Type;

/** The conversation's Goal and its Plan as a board. Long texts are cut short. */
export const ContextAgentGoalBoard = Schema.Struct({
  /** Null while the conversation has no Goal, or its Goal could not be read. */
  goal: Schema.NullOr(Schema.Struct({ statement: Schema.String, status: ContextAgentGoalStatus })),
  /** The Goal runs as a kanban board: its loop starts and verifies cards. */
  running: Schema.Boolean,
  /** The user paused the Goal: no new card starts; cards already running finish. */
  paused: Schema.Boolean,
  loop: ContextAgentBoardLoop,
  /** The board stopped waking its planner, which met no new expected result several times in a row. */
  plannerStalled: Schema.Boolean,
  /** Every unfinished card is held or waits on a held dependency; nothing can run until released. */
  allHeld: Schema.optionalKey(Schema.Boolean),
  /** Verifications of cards, expected results, or the Goal that ended without a verdict and wait. */
  unjudgedVerifications: Schema.optionalKey(NonNegativeInt),
  /** The Plan stopped at `ready` (`/goal --stage`) and waits for a person to start the board. */
  stageOnly: Schema.optionalKey(Schema.Boolean),
  /** Status of the current Plan; null before one or on older servers. */
  planStatus: Schema.optionalKey(Schema.NullOr(ContextAgentPlanStatus)),
  /** The branch the Goal merges into; null when it has none. */
  targetBranch: Schema.NullOr(Schema.String),
  merge: ForwardCompatibleNullable(ContextAgentGoalMerge),
  expectedResults: ForwardCompatibleArray(ContextAgentBoardExpectedResult),
  /** In Plan order. */
  cards: ForwardCompatibleArray(ContextAgentBoardCard),
}).pipe(Schema.encodeKeys({ expectedResults: "outcomes" }));
export type ContextAgentGoalBoard = typeof ContextAgentGoalBoard.Type;

/** What a card's decision asks a person about, by the engine's kinds. */
export const ContextAgentDecisionKind = Schema.Union([
  Schema.Literals([
    "IntegrationConflict",
    "ImpactUnclear",
    "RetryExhausted",
    "ProtectedBranchMerge",
    "MergeConflict",
    "FileOverlap",
    "PreReleaseReview",
  ]),
  Schema.Literal("SpecCheckRejected").transform("SpecVerificationRejected"),
]);
export type ContextAgentDecisionKind = typeof ContextAgentDecisionKind.Type;

/** What a card's decision asks, with the facts the engine saw. File lists are cut short. */
export const ContextAgentDecisionQuestion = Schema.Union([
  /** Taking the card into the Goal branch kept conflicting in these files. */
  Schema.TaggedStruct("IntegrationConflict", { files: Schema.Array(Schema.String) }),
  /** The planner could not tell how a change of the Goal affects the card. */
  Schema.TaggedStruct("ImpactUnclear", { fromGoalVersion: Schema.Int, toGoalVersion: Schema.Int }),
  /** Every attempt of the card failed. */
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
  /** The card's files overlap a card of another Goal that has not merged yet. */
  Schema.TaggedStruct("FileOverlap", {
    otherCardId: Schema.String,
    files: Schema.Array(Schema.String),
  }),
  /** Goal-level blind interface or behavioral spec verification rejected the Goal branch twice. */
  releasedCase("SpecCheckRejected", "SpecVerificationRejected", {
    verification: Schema.Literals(["interface", "behavioral_spec"]),
    rejections: NonNegativeInt,
    specSummary: Schema.String,
    extractedSignature: Schema.String,
    rejectionReason: Schema.String,
  }).pipe(Schema.encodeKeys({ verification: "check" })),
  /** Checkpoint ②: Goal passed verification and stops for pre-release briefing review. */
  Schema.TaggedStruct("PreReleaseReview", {
    targetBranch: Schema.String,
    protectedBranch: Schema.Boolean,
    pullRequestAvailable: Schema.Boolean,
    domainChanges: NonNegativeInt,
    adrChanges: NonNegativeInt,
    vocabularyChanges: NonNegativeInt,
    unansweredDefaults: NonNegativeInt,
    assumptions: NonNegativeInt,
  }).pipe(Schema.encodeKeys({ vocabularyChanges: "glossaryChanges" })),
]).pipe(Schema.toTaggedUnion("_tag"));
export type ContextAgentDecisionQuestion = typeof ContextAgentDecisionQuestion.Type;

/** An answer to a card's decision; which ones a question takes is on the decision. */
export const ContextAgentDecisionChoice = Schema.Literals([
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
export type ContextAgentDecisionChoice = typeof ContextAgentDecisionChoice.Type;

/** A card waiting for a person's decision. */
export const ContextAgentDecision = Schema.Struct({
  requestId: Schema.String,
  goalInstanceId: Schema.String,
  cardId: Schema.String,
  /** Which facts the question shows; an answer names them, and newer facts refuse it. */
  factsSeq: NonNegativeInt,
  /** The facts changed after the request first asked. */
  factsChanged: Schema.Boolean,
  question: ContextAgentDecisionQuestion,
  /** The answers it takes, in the order to offer them. */
  choices: Schema.Array(ContextAgentDecisionChoice),
  askedAt: IsoDateTime,
});
export type ContextAgentDecision = typeof ContextAgentDecision.Type;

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
  nodeId: Schema.optionalKey(Schema.String),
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
  fromOverlay: Schema.Boolean,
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
  fromOverlay: Schema.Boolean,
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
  fromOverlay: Schema.Boolean,
});
export type ContextAgentWikiAdr = typeof ContextAgentWikiAdr.Type;

export const ContextAgentWikiVocabularyTerm = Schema.Struct({
  domainTerm: Schema.String,
  codeTerm: Schema.String,
  meaning: Schema.String,
  forbiddenSynonyms: Schema.Array(Schema.String),
  provenance: Schema.optionalKey(ContextAgentWikiProvenance),
  fromOverlay: Schema.Boolean,
});
export type ContextAgentWikiVocabularyTerm = typeof ContextAgentWikiVocabularyTerm.Type;

export const ContextAgentWikiEntryKind = Schema.Union([
  Schema.Literals(["domain_page", "domain_rule", "knowledge_article", "adr"]),
  Schema.Literal("glossary_term").transform("vocabulary_term"),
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
 * rules it sets, and the entries it deletes. Servers up to v0.11.0 send the project's other entries
 * too, without `fromOverlay`, and neither `knowledgeArticles` nor `removedEntries`.
 */
export const ContextAgentGoalWiki = Schema.Struct({
  overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  baseRevision: NonNegativeInt,
  hasSpec: Schema.Boolean,
  domainPages: Schema.Array(ContextAgentWikiDomainPage),
  knowledgeArticles: Schema.Array(ContextAgentWikiKnowledgeArticle).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  adrs: Schema.Array(ContextAgentWikiAdr),
  vocabularyTerms: Schema.Array(ContextAgentWikiVocabularyTerm),
  removedEntries: Schema.Array(ContextAgentWikiRemovedEntry).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  diffSummaryMarkdown: Schema.String,
  conflicts: Schema.Array(ContextAgentWikiConflict),
}).pipe(Schema.encodeKeys({ vocabularyTerms: "glossaryTerms" }));
export type ContextAgentGoalWiki = typeof ContextAgentGoalWiki.Type;

export const ContextAgentQuestionOrigin = Schema.Literals([
  "new_spec",
  "legacy_behavior_confirmation",
]);
export type ContextAgentQuestionOrigin = typeof ContextAgentQuestionOrigin.Type;

export const ContextAgentQuestionResolution = Schema.Literals([
  "confirmed_default",
  "applied_pre_merge",
  "reconciling",
  "unapplied_post_merge",
]);
export type ContextAgentQuestionResolution = typeof ContextAgentQuestionResolution.Type;

export const ContextAgentQuestionChoice = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  experience: Schema.String,
  buildCost: Schema.String,
});
export type ContextAgentQuestionChoice = typeof ContextAgentQuestionChoice.Type;

export const ContextAgentQuestionSuggestedGoal = Schema.Struct({
  statement: Schema.String,
  rationale: Schema.String,
});
export type ContextAgentQuestionSuggestedGoal = typeof ContextAgentQuestionSuggestedGoal.Type;

export const ContextAgentQuestionAnswer = Schema.Struct({
  choiceId: Schema.String,
  note: Schema.NullOr(Schema.String),
  resolution: ContextAgentQuestionResolution,
  suggestedGoal: Schema.NullOr(ContextAgentQuestionSuggestedGoal),
  answeredAt: Schema.String,
});
export type ContextAgentQuestionAnswer = typeof ContextAgentQuestionAnswer.Type;

export const ContextAgentDomainQuestion = Schema.Struct({
  questionId: Schema.String,
  number: NonNegativeInt,
  recipientRole: Schema.String,
  origin: ContextAgentQuestionOrigin,
  question: Schema.String,
  context: Schema.String,
  choices: Schema.Array(ContextAgentQuestionChoice),
  defaultChoiceId: Schema.String,
  defaultRationale: Schema.String,
  affectedRuleIds: Schema.Array(Schema.String),
  affectedCardIds: Schema.Array(Schema.String),
  answer: Schema.NullOr(ContextAgentQuestionAnswer),
});
export type ContextAgentDomainQuestion = typeof ContextAgentDomainQuestion.Type;

export const ContextAgentQuestionBundle = Schema.Struct({
  recipientRole: Schema.String,
  questionIds: Schema.Array(Schema.String),
  copyText: Schema.String,
});
export type ContextAgentQuestionBundle = typeof ContextAgentQuestionBundle.Type;

export const ContextAgentGoalQuestions = Schema.Struct({
  questions: Schema.Array(ContextAgentDomainQuestion),
  reconcilingCount: NonNegativeInt,
  bundles: Schema.Array(ContextAgentQuestionBundle),
  allCopyText: Schema.String,
});
export type ContextAgentGoalQuestions = typeof ContextAgentGoalQuestions.Type;

export const ContextAgentAssumptionRecorder = Schema.Literals(["planner", "card_agent"]);
export type ContextAgentAssumptionRecorder = typeof ContextAgentAssumptionRecorder.Type;

export const ContextAgentAssumption = Schema.Struct({
  assumptionId: Schema.String,
  summary: Schema.String,
  rationale: Schema.String,
  cardId: Schema.NullOr(Schema.String),
  recordedBy: ContextAgentAssumptionRecorder,
  createdAt: Schema.String,
});
export type ContextAgentAssumption = typeof ContextAgentAssumption.Type;

export const ContextAgentPreReleaseBriefing = Schema.Struct({
  overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  summaryMarkdown: Schema.String,
  assumptions: Schema.Array(ContextAgentAssumption),
  canRelease: Schema.Boolean,
});
export type ContextAgentPreReleaseBriefing = typeof ContextAgentPreReleaseBriefing.Type;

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
   * The Goal and its cards; null while the conversation has neither a Goal nor a Plan. Left out
   * until the board was first read, and by servers older than it.
   */
  board: Schema.optionalKey(Schema.NullOr(ContextAgentGoalBoard)),
  /** The cards' open decisions, oldest first. Left out until read, and by older servers. */
  decisions: Schema.optionalKey(ForwardCompatibleArray(ContextAgentDecision)),
  /**
   * The Goal's agents' tool calls waiting for a person, oldest first. Left out until read, and by
   * older servers.
   */
  approvals: Schema.optionalKey(ForwardCompatibleArray(ContextAgentToolApproval)),
  /** The Goal's wiki view, Overlay diff and conflicts. Left out on older servers or without a Goal. */
  wiki: Schema.optionalKey(ContextAgentGoalWiki),
  /** The Goal's domain questions, copy bundles and answers. Left out on older servers or without a Goal. */
  questions: Schema.optionalKey(ContextAgentGoalQuestions),
  /** The Goal's pre-release briefing without code diffs. Left out on older servers or without a Goal. */
  briefing: Schema.optionalKey(ContextAgentPreReleaseBriefing),
});
export type ContextAgentBoardSnapshot = typeof ContextAgentBoardSnapshot.Type;

/** Null when the thread is not a context-agent thread, or its engine conversation is unknown. */
export const ContextAgentBoardUpdate = Schema.NullOr(ContextAgentBoardSnapshot);
export type ContextAgentBoardUpdate = typeof ContextAgentBoardUpdate.Type;

/** The most messages one view of an agent's conversation asks for: the engine's page limit. */
export const CONTEXT_AGENT_TRANSCRIPT_MAX_LIMIT = 500;

export const ContextAgentSubscribeCardAgentInput = Schema.Struct({
  threadId: ThreadId,
  /** The engine's subagent id, as the board's agents carry it. */
  subagentId: Schema.String,
  /** The newest this many messages; a client asks for more to read further back. */
  limit: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: CONTEXT_AGENT_TRANSCRIPT_MAX_LIMIT }),
  ),
});
export type ContextAgentSubscribeCardAgentInput = typeof ContextAgentSubscribeCardAgentInput.Type;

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

export const ContextAgentCardAgentSnapshot = Schema.Struct({
  /** The engine conversation the thread runs as. */
  sessionId: Schema.String,
  agent: ContextAgentBoardAgent,
  /** The newest messages the view asked for, oldest first. */
  messages: Schema.Array(ContextAgentTranscriptMessage),
  /** Whether the conversation has messages before these. */
  hasOlder: Schema.Boolean,
});
export type ContextAgentCardAgentSnapshot = typeof ContextAgentCardAgentSnapshot.Type;

/** Null when the thread is not a context-agent thread, or the engine does not know the agent. */
export const ContextAgentCardAgentUpdate = Schema.NullOr(ContextAgentCardAgentSnapshot);
export type ContextAgentCardAgentUpdate = typeof ContextAgentCardAgentUpdate.Type;

export const ContextAgentReadCardInput = Schema.Struct({
  threadId: ThreadId,
  cardId: Schema.String,
});
export type ContextAgentReadCardInput = typeof ContextAgentReadCardInput.Type;

/** A card's details beyond the board: its task, and where its work is on disk. */
export const ContextAgentCardDetails = Schema.Struct({
  cardId: Schema.String,
  /** A very long one is cut short. */
  description: Schema.String,
  acceptanceCriteria: Schema.Array(Schema.String),
  /** The folder the card's tools run in, and its branch; null while the card has no folder. */
  folder: Schema.NullOr(
    Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) }),
  ),
});
export type ContextAgentCardDetails = typeof ContextAgentCardDetails.Type;

/** Null when the thread is not a context-agent thread, or its board has no such card. */
export const ContextAgentCardDetailsResult = Schema.NullOr(ContextAgentCardDetails);
export type ContextAgentCardDetailsResult = typeof ContextAgentCardDetailsResult.Type;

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
   * returns; an ended card agent is woken in its conversation, or the message goes to the Goal's
   * planner when its card cannot reopen.
   */
  Schema.TaggedStruct("SendCardAgentMessage", { subagentId: Schema.String, text: Schema.String }),
  /** Answers a card's decision for the facts the person saw, as the decision names them. */
  Schema.TaggedStruct("AnswerDecision", {
    requestId: Schema.String,
    goalInstanceId: Schema.String,
    cardId: Schema.String,
    factsSeq: NonNegativeInt,
    kind: ContextAgentDecisionKind,
    choice: ContextAgentDecisionChoice,
  }),
  /** Lets a card the planner added while the board ran start. */
  Schema.TaggedStruct("ApproveCard", { cardId: Schema.String }),
  /** Takes a card off the Plan; refusing a card that waits for approval is cancelling it. */
  Schema.TaggedStruct("CancelCard", { cardId: Schema.String }),
  /** Answers a board agent's tool call that waits for a person. */
  Schema.TaggedStruct("AnswerApproval", { approvalId: Schema.String, approved: Schema.Boolean }),
  /** Runs the board's loop again after it stopped on repeated errors. */
  Schema.TaggedStruct("RestartLoop", {}),
  /** Runs again the verifications that ended without a verdict. */
  Schema.TaggedStruct("RerunUnjudgedVerifications", {}),
  /** Puts a backlog or ready card on hold so nothing starts it until released. */
  Schema.TaggedStruct("HoldCard", { cardId: Schema.String }),
  /** Releases a held card so the board can run it again. */
  Schema.TaggedStruct("ReleaseCard", { cardId: Schema.String }),
  /** Approves a staged `ready` Plan (`/goal --stage`) and starts the Goal board. */
  Schema.TaggedStruct("StartBoard", {}),
  /** Checkpoint ①: locks the Goal's draft wiki Overlay (`draft` -> `approved`). */
  Schema.TaggedStruct("ApproveWikiOverlay", {}),
  /** Reopens an approved wiki Overlay back to `draft`. */
  Schema.TaggedStruct("ReopenWikiOverlay", {}),
  /** Records an answer to a Goal domain question (4-A reconciliation). */
  releasedCase("AnswerStakeholderQuestion", "AnswerDomainQuestion", {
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
 * What became of a message to a board agent: queued for the running agent, its card reopened in
 * the ended agent's conversation, or handed to the Goal's planner.
 */
export const ContextAgentCardAgentMessageDelivery = Schema.Literals([
  "queued",
  "card_reopened",
  "sent_to_planner",
]);
export type ContextAgentCardAgentMessageDelivery = typeof ContextAgentCardAgentMessageDelivery.Type;

/** One case per command, so a client reads what its command did. */
export const ContextAgentCommandResult = Schema.Union([
  Schema.TaggedStruct("CardAgentMessageSent", { delivery: ContextAgentCardAgentMessageDelivery }),
  Schema.TaggedStruct("DecisionAnswered", {}),
  Schema.TaggedStruct("CardApproved", {}),
  /** `requested`: the card was running, so its cancel waits for the Goal's planner. */
  Schema.TaggedStruct("CardCancelled", { requested: Schema.Boolean }),
  Schema.TaggedStruct("ApprovalAnswered", {}),
  Schema.TaggedStruct("LoopRestarted", {}),
  Schema.TaggedStruct("UnjudgedVerificationsRerun", {}),
  Schema.TaggedStruct("CardHoldChanged", { held: Schema.Boolean }),
  Schema.TaggedStruct("BoardStarted", {}),
  Schema.TaggedStruct("WikiOverlayChanged", {
    overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  }),
  releasedCase("StakeholderQuestionAnswered", "DomainQuestionAnswered", {
    resolution: ContextAgentQuestionResolution,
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
      // The decision, card or tool call no longer waits for a person.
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
 * Why a context-agent thread's Goal needs the user: a card's new decision, a new card or tool call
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
