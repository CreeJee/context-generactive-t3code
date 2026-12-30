/**
 * What web and mobile both show on a context-agent thread's Goal board beside its labels: the
 * answers a person can give, each with the command it sends, the board's notices, and the texts of
 * its Goal tasks, wiki, domain questions and Goal merge briefing. Each app draws them in its own
 * components.
 */
import {
  type ContextAgentAgentAssumption,
  type ContextAgentGoalTask,
  ContextAgentCommand,
  type ContextAgentDeveloperDecision,
  type ContextAgentDomainQuestion,
  type ContextAgentGoalBoard,
  type ContextAgentGoalApproval,
  type ContextAgentDomainQuestions,
  type ContextAgentGoalWiki,
  type ContextAgentGoalMergeBriefing,
  type ContextAgentToolApproval,
  type ContextAgentWikiAdr,
  ContextAgentWikiConflict,
  type ContextAgentWikiDomainRule,
  type ContextAgentWikiProvenance,
} from "@t3tools/contracts/contextAgentBoard";
import { mSource, msg, part, plural, type M, type Msg } from "gt-i18n";

import {
  ASSUMPTION_RECORDER_LABELS,
  GOAL_TASK_FAILURE_LABELS,
  GOAL_TASK_PENDING_REASON_LABELS,
  decisionChoiceLabel,
  decisionKind,
  isWaitingForGoalTaskResume,
  MERGE_STATE_LABELS,
  goalMergeReviewQuestion,
  QUESTION_RESOLUTION_LABELS,
  unverifiedItemCount,
  WIKI_ENTRY_KIND_LABELS,
  WIKI_PROVENANCE_LABELS,
} from "./contextAgentBoardPresentation.ts";

/** An answer a person can give on the board: the words on its button and the command it sends. */
export interface BoardAnswer {
  readonly label: string | Msg;
  readonly command: ContextAgentCommand;
  /** The board asks for this answer; the others stand beside it. */
  readonly primary: boolean;
}

export function decisionAnswers(
  decision: ContextAgentDeveloperDecision,
): ReadonlyArray<BoardAnswer> {
  const kind = decisionKind(decision.question);
  const specVersion = goalMergeReviewQuestion(decision.question)?.specVersion;
  return decision.choices.map((choice) => ({
    label: decisionChoiceLabel(kind, choice),
    command: ContextAgentCommand.cases.AnswerDeveloperDecision.make({
      requestId: decision.requestId,
      goalInstanceId: decision.goalInstanceId,
      goalTaskId: decision.goalTaskId,
      factsSeq: decision.factsSeq,
      ...(specVersion && { specVersion }),
      kind,
      choice,
    }),
    primary: false,
  }));
}

export const goalTaskApprovalAnswers = (
  goalTask: ContextAgentGoalTask,
): ReadonlyArray<BoardAnswer> => [
  {
    label: msg({ context: "lets a context-agent Goal task the planner added run" })`Approve`,
    command: ContextAgentCommand.cases.ApproveGoalTask.make({ goalTaskId: goalTask.id }),
    primary: true,
  },
  {
    label: msg({
      context: "refuses a context-agent Goal task the planner added",
    })`Cancel Goal task`,
    command: ContextAgentCommand.cases.CancelGoalTask.make({ goalTaskId: goalTask.id }),
    primary: false,
  },
];

export const toolApprovalAnswers = (
  approval: ContextAgentToolApproval,
): ReadonlyArray<BoardAnswer> => [
  {
    label: msg({ context: "lets a context-agent agent's tool call run" })`Allow`,
    command: ContextAgentCommand.cases.AnswerApproval.make({
      approvalId: approval.id,
      approved: true,
    }),
    primary: true,
  },
  {
    label: msg({ context: "refuses a context-agent agent's tool call" })`Deny`,
    command: ContextAgentCommand.cases.AnswerApproval.make({
      approvalId: approval.id,
      approved: false,
    }),
    primary: false,
  },
];

/** Suspends a Goal task, or resumes a suspended one. */
export const goalTaskSuspensionAnswer = (goalTask: ContextAgentGoalTask): BoardAnswer =>
  goalTask.suspended
    ? {
        label: msg({ context: "resumes a suspended context-agent Goal task" })`Resume`,
        command: ContextAgentCommand.cases.ResumeGoalTask.make({ goalTaskId: goalTask.id }),
        primary: false,
      }
    : {
        label: msg({ context: "suspends a context-agent Goal task" })`Suspend`,
        command: ContextAgentCommand.cases.SuspendGoalTask.make({ goalTaskId: goalTask.id }),
        primary: false,
      };

export const startBoardAnswer = (
  approval: ContextAgentGoalApproval,
  retry: boolean,
): BoardAnswer => ({
  label: retry
    ? msg({ context: "starts the Goal board for an already approved Plan" })`Start board`
    : msg("Approve Plan and start board"),
  command: ContextAgentCommand.cases.StartBoard.make({ approval, retry }),
  primary: true,
});

export const approveSpecAnswer = (approval: ContextAgentGoalApproval): BoardAnswer => ({
  label: msg({
    context: "locks a context-agent Goal's wiki spec",
  })`Approve spec`,
  command: ContextAgentCommand.cases.ApproveWikiOverlay.make({ approval }),
  primary: true,
});

export const reopenSpecAnswer = (approval: ContextAgentGoalApproval): BoardAnswer => ({
  label: msg({ context: "unlocks a Goal's approved wiki spec" })`Reopen spec`,
  command: ContextAgentCommand.cases.ReopenWikiOverlay.make({ approval }),
  primary: false,
});

export function wikiEntryDetails(
  entry: Pick<ContextAgentWikiAdr, "relatedDomainSlugs"> &
    Partial<Pick<ContextAgentWikiAdr, "modulePaths" | "rejectedAlternatives">>,
  m: M,
) {
  const domains = entry.relatedDomainSlugs.join(", ");
  const paths = entry.modulePaths?.join(", ");
  return [
    ...(domains ? [m(msg`Related domains · ${{ domains }}`)] : []),
    ...(paths ? [m(msg`Modules · ${{ paths }}`)] : []),
    ...(entry.rejectedAlternatives ?? []).map(({ alternative, reason }) =>
      m(msg`Rejected · ${{ alternative }} · ${{ reason }}`),
    ),
  ].join("\n");
}

const RESTART_ORCHESTRATION_ANSWER: BoardAnswer = {
  label: msg({ context: "restarts a context-agent board's stopped orchestration" })`Restart`,
  command: ContextAgentCommand.cases.RestartOrchestration.make({}),
  primary: false,
};

const RETRY_VERIFICATION_ANSWER: BoardAnswer = {
  label: msg({
    context: "retries verification for unverified items on a Goal board",
  })`Verify again`,
  command: ContextAgentCommand.cases.RetryVerification.make({}),
  primary: false,
};

/** Records or changes the answer to a domain question; a blank note is left out. */
export function domainQuestionAnswer(
  question: ContextAgentDomainQuestion,
  choiceId: string,
  note: string,
): BoardAnswer {
  const trimmedNote = note.trim();
  return {
    label: question.answer === null ? msg("Send answer") : msg("Update answer"),
    command: ContextAgentCommand.cases.AnswerDomainQuestion.make({
      questionId: question.questionId,
      choiceId,
      ...(trimmedNote === "" ? {} : { note: trimmedNote }),
    }),
    primary: false,
  };
}

/** Something about the Goal's orchestration, its planner or the Goal's merge that a person needs to know. */
export interface BoardNotice {
  readonly kind:
    | "paused"
    | "orchestration"
    | "planner"
    | "all_goal_tasks_suspended"
    | "unverified"
    | "merge";
  readonly text: string | Msg;
  /** Whether it keeps the board from going on. */
  readonly warning: boolean;
  /** What the merge says beside its state, such as why the Goal did not pass verification. */
  readonly note: string | null;
  readonly pullRequestUrl: string | null;
  readonly answer: BoardAnswer | null;
}

/** A notice with what most notices have: a warning with nothing beside its text. */
const boardNotice = (
  notice: Pick<BoardNotice, "kind" | "text"> & Partial<BoardNotice>,
): BoardNotice => ({ warning: true, note: null, pullRequestUrl: null, answer: null, ...notice });

export function boardNotices(board: ContextAgentGoalBoard): ReadonlyArray<BoardNotice> {
  const notices: Array<BoardNotice> = [];
  if (board.paused) {
    notices.push(
      boardNotice({
        kind: "paused",
        text: msg("Paused: no new Goal task starts; Goal tasks already running finish."),
        warning: false,
      }),
    );
  }
  if (board.orchestration === "retrying") {
    notices.push(
      boardNotice({
        kind: "orchestration",
        text: msg("The board hit errors and is trying again."),
      }),
    );
  }
  if (board.orchestration === "stopped") {
    notices.push(
      boardNotice({
        kind: "orchestration",
        text: msg("The board stopped after repeated errors and waits for a restart."),
        answer: RESTART_ORCHESTRATION_ANSWER,
      }),
    );
  }
  if (board.plannerStalled) {
    notices.push(
      boardNotice({
        kind: "planner",
        text: msg(
          "The planner stopped: several tries met no new expected result. A message in this thread wakes it.",
        ),
      }),
    );
  }
  if (isWaitingForGoalTaskResume(board)) {
    notices.push(
      boardNotice({
        kind: "all_goal_tasks_suspended",
        text: msg("The board is waiting. Resume a suspended Goal task to continue."),
      }),
    );
  }
  const unverified = unverifiedItemCount(board);
  if (unverified > 0) {
    notices.push(
      boardNotice({
        kind: "unverified",
        text: msg`${plural(
          { count: unverified },
          {
            one: part`${{ count: unverified }} item remains unverified.`,
            other: part`${{ count: unverified }} items remain unverified.`,
          },
        )}`,
        answer: RETRY_VERIFICATION_ANSWER,
      }),
    );
  }
  if (board.merge !== null) {
    notices.push(
      boardNotice({
        kind: "merge",
        text: MERGE_STATE_LABELS[board.merge.state],
        warning: false,
        note: board.merge.note,
        pullRequestUrl: board.merge.url,
      }),
    );
  }
  return notices;
}

/** The decisions no Goal task's row shows: a merge's, or one of a Goal task no longer on the Plan. */
export function decisionsWithoutGoalTask(
  board: ContextAgentGoalBoard,
  decisions: ReadonlyArray<ContextAgentDeveloperDecision>,
): ReadonlyArray<ContextAgentDeveloperDecision> {
  const onBoard = new Set(board.goalTasks.map((goalTask) => goalTask.id));
  return decisions.filter((decision) => !onBoard.has(decision.goalTaskId));
}

/** Why a Goal task stopped, and what failed when something did. */
export function goalTaskPendingText(
  pendingReason: NonNullable<ContextAgentGoalTask["pendingReason"]>,
  resolve: M = mSource,
): string {
  const reason = pendingReason.awaitingUser
    ? resolve(msg("Waiting for your answer"))
    : resolve(GOAL_TASK_PENDING_REASON_LABELS[pendingReason.reason]);
  return pendingReason.failure === null
    ? reason
    : `${reason} · ${resolve(GOAL_TASK_FAILURE_LABELS[pendingReason.failure])}`;
}

/** A question connects a domain rule to specific Goal tasks. A shared domain alone does not. */
export function changedRuleDetails(
  wiki: ContextAgentGoalWiki,
  board: ContextAgentGoalBoard,
  questions: ContextAgentDomainQuestions | undefined,
) {
  if (!wiki.changedRules?.length || !questions) return [];
  const tasks = new Map(board.goalTasks.map((task) => [task.id, task]));
  const results = new Map(board.expectedResults.map(({ id, text }) => [id, text]));
  return questions.questions.flatMap((question) => {
    const rules = wiki.changedRules?.filter((key) =>
      question.affectedRuleIds.some((id) => key === id || key.endsWith("/" + id)),
    );
    if (!rules?.length) return [];
    const lines = question.affectedGoalTaskIds.flatMap((id) => {
      const task = tasks.get(id);
      if (!task) return [];
      const expected = task.expectedResults.map((result) => results.get(result) ?? result);
      return [[`#${task.number} ${task.title}`, ...expected].join(" · ")];
    });
    return [
      {
        id: question.questionId,
        text: [rules.join(", ") + " · " + question.question, ...lines].join("\n"),
      },
    ];
  });
}

/** A Goal task's place in the Plan and its commit: a line for each it has. */
export function goalTaskPlanLines(
  board: ContextAgentGoalBoard,
  goalTask: ContextAgentGoalTask,
  resolve: M = mSource,
): ReadonlyArray<string> {
  const numbers = new Map(board.goalTasks.map((other) => [other.id, `#${other.number}`]));
  const lines: Array<string> = [];
  if (goalTask.expectedResults.length > 0) {
    lines.push(
      resolve(msg`Expected results: ${{ expectedResults: goalTask.expectedResults.join(", ") }}`),
    );
  }
  if (goalTask.dependsOn.length > 0) {
    const goalTasks = goalTask.dependsOn.map((id) => numbers.get(id) ?? id).join(", ");
    lines.push(resolve(msg`After ${{ goalTasks }}`));
  }
  if (goalTask.commitSha != null && goalTask.commitSha !== "") {
    lines.push(resolve(msg`Commit ${{ sha: goalTask.commitSha.slice(0, 8) }}`));
  }
  return lines;
}

/** Why the reviewer left a Goal task the planner added to a person; null when it gave no review. */
export function goalTaskReviewText(
  goalTask: ContextAgentGoalTask,
  resolve: M = mSource,
): string | null {
  const review = goalTask.approval?.review ?? null;
  if (review === null) return null;
  return review.decision === "block"
    ? resolve(msg`The reviewer would block it: ${{ reason: review.reason }}`)
    : resolve(msg`The reviewer asks you to decide: ${{ reason: review.reason }}`);
}

/** Why a tool call waits for a person. */
export const toolApprovalReasonText = (
  approval: ContextAgentToolApproval,
  resolve: M = mSource,
): string =>
  approval.askedBy === "every_call"
    ? resolve(msg("This tool asks on every call."))
    : resolve(msg`The review was unsure: ${{ reason: approval.reason }}`);

/** How much the Goal's draft spec changes, for the person approving it. */
export function wikiSpecDraftText(
  { domainPages, knowledgeArticles, adrs, vocabularyEntries, removedEntries }: ContextAgentGoalWiki,
  resolve: M = mSource,
): string {
  const counts = [
    { count: domainPages.length, text: msg`Domain pages: ${{ count: domainPages.length }}` },
    {
      count: knowledgeArticles.length,
      text: msg`Background knowledge: ${{ count: knowledgeArticles.length }}`,
    },
    { count: adrs.length, text: msg`ADRs: ${{ count: adrs.length }}` },
    {
      count: vocabularyEntries.length,
      text: msg`Vocabulary: ${{ count: vocabularyEntries.length }}`,
    },
    { count: removedEntries.length, text: msg`Removed: ${{ count: removedEntries.length }}` },
  ];
  return counts
    .filter(({ count }) => count > 0)
    .map(({ text }) => resolve(text))
    .join(" · ");
}

export const wikiConflictText = (
  conflict: ContextAgentWikiConflict,
  resolve: M = mSource,
): string =>
  ContextAgentWikiConflict.match(conflict, {
    OverlayOverlap: ({ kind, key }) =>
      resolve(
        msg`${{ kind: resolve(WIKI_ENTRY_KIND_LABELS[kind]) }} "${{ key }}" overlaps another active Goal's spec.`,
      ),
    BaseChanged: ({ kind, key, baseRevisionAtOpen, changedRevision }) =>
      resolve(
        msg`${{ kind: resolve(WIKI_ENTRY_KIND_LABELS[kind]) }} "${{ key }}" changed in the base wiki (r${{ from: baseRevisionAtOpen }} -> r${{ to: changedRevision }}).`,
      ),
  });

/** Where a wiki entry came from. */
export const wikiProvenanceText = (
  { source, quote }: ContextAgentWikiProvenance,
  resolve: M = mSource,
): string => `${resolve(WIKI_PROVENANCE_LABELS[source])}: ${quote}`;

/** Where a domain rule came from, and the test that holds it. */
export function domainRuleSourceText(
  rule: ContextAgentWikiDomainRule,
  resolve: M = mSource,
): string {
  const source = wikiProvenanceText(rule.provenance, resolve);
  return rule.specAnchor === null
    ? source
    : `${source} · ${rule.specAnchor.specKind}:${rule.specAnchor.specRef}`;
}

export function adrStatusText(adr: ContextAgentWikiAdr, resolve: M = mSource): string {
  if (adr.status !== "superseded") return resolve(msg("Accepted"));
  return adr.supersededBy === null
    ? resolve(msg("Superseded"))
    : resolve(msg`Superseded by ${{ id: adr.supersededBy }}`);
}

/** A choice's label; its id when the question no longer lists it. */
export const questionChoiceLabel = (
  question: ContextAgentDomainQuestion,
  choiceId: string,
): string => question.choices.find((choice) => choice.id === choiceId)?.label ?? choiceId;

/** A domain question in a line: what was built, and whether a person or its default chose it. */
function questionLine(question: ContextAgentDomainQuestion, resolve: M): string {
  const { answer } = question;
  const choice = questionChoiceLabel(question, answer?.choiceId ?? question.defaultChoiceId);
  const chosenBy =
    answer === null
      ? `${resolve(msg({ context: "default choice of a domain question" })`Default`)}: ${question.defaultRationale}`
      : resolve(QUESTION_RESOLUTION_LABELS[answer.resolution]);
  return `#${question.number} ${question.question} -> ${choice} (${chosenBy})`;
}

/** Why an assumption was made, who recorded it and on which Goal task. */
function assumptionDetail(assumption: ContextAgentAgentAssumption, resolve: M): string {
  const recorder = resolve(ASSUMPTION_RECORDER_LABELS[assumption.recordedBy]);
  const recordedBy =
    assumption.goalTaskId === null ? recorder : `${recorder} · ${assumption.goalTaskId}`;
  return `${assumption.rationale} (${recordedBy})`;
}

/** Whether a decision asks for the Goal merge review, which shows the briefing itself. */
export const asksGoalMergeReview = (
  decisions: ReadonlyArray<ContextAgentDeveloperDecision>,
): boolean => decisions.some((decision) => goalMergeReviewQuestion(decision.question) !== null);

/** Whether the briefing says anything yet. */
export const hasBriefingToShow = (briefing: ContextAgentGoalMergeBriefing): boolean =>
  briefing.assumptions.length > 0 || briefing.summaryMarkdown.trim() !== "";

export interface GoalMergeBriefingSources {
  readonly briefing?: ContextAgentGoalMergeBriefing | undefined;
  readonly questions?: ContextAgentDomainQuestions | undefined;
  /** The counts the decision asked with, for a board read without the briefing itself. */
  readonly review?: NonNullable<ReturnType<typeof goalMergeReviewQuestion>> | undefined;
}

/** The Goal merge briefing in words; a note stands where there is nothing to list. */
export interface GoalMergeBriefingText {
  readonly wikiChanges: string;
  /** Those built with their default choice come first: nobody has chosen them yet. */
  readonly questions: ReadonlyArray<{ readonly id: string; readonly line: string }>;
  readonly questionsNote: string;
  readonly assumptions: ReadonlyArray<{
    readonly id: string;
    readonly summary: string;
    readonly detail: string;
  }>;
  readonly assumptionsNote: string;
}

export function goalMergeBriefingText(
  { briefing, questions, review }: GoalMergeBriefingSources,
  resolve: M = mSource,
): GoalMergeBriefingText {
  const summary = briefing?.summaryMarkdown.trim() ?? "";
  const asked = questions?.questions ?? [];
  return {
    wikiChanges:
      summary !== ""
        ? summary
        : review === undefined
          ? resolve(msg("No wiki changes."))
          : resolve(
              msg`${{ domain: review.domainChanges }} domain changes, ${{ adrs: review.adrChanges }} ADR changes, ${{ vocabulary: review.vocabularyChanges }} vocabulary changes.`,
            ),
    questions: [
      ...asked.filter((question) => question.answer === null),
      ...asked.filter((question) => question.answer !== null),
    ].map((question) => ({ id: question.questionId, line: questionLine(question, resolve) })),
    questionsNote:
      questions === undefined && review !== undefined
        ? resolve(msg`${{ count: review.unansweredDefaults }} built with default choices.`)
        : resolve(msg("No domain questions.")),
    assumptions: (briefing?.assumptions ?? []).map((assumption) => ({
      id: assumption.assumptionId,
      summary: assumption.summary,
      detail: assumptionDetail(assumption, resolve),
    })),
    assumptionsNote:
      review !== undefined && review.assumptions > 0
        ? resolve(msg`${{ count: review.assumptions }} minor assumptions recorded.`)
        : resolve(msg("No minor assumptions recorded.")),
  };
}
