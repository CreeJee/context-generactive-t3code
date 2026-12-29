/**
 * What web and mobile both show on a context-agent thread's Goal board beside its labels: the
 * answers a person can give, each with the command it sends, the board's notices, and the texts of
 * its cards, wiki, domain questions and pre-release briefing. Each app draws them in its own
 * components.
 */
import {
  type ContextAgentAssumption,
  type ContextAgentBoardCard,
  ContextAgentCommand,
  type ContextAgentDecision,
  type ContextAgentDomainQuestion,
  type ContextAgentGoalBoard,
  type ContextAgentGoalQuestions,
  type ContextAgentGoalWiki,
  type ContextAgentPreReleaseBriefing,
  type ContextAgentToolApproval,
  type ContextAgentWikiAdr,
  ContextAgentWikiConflict,
  type ContextAgentWikiDomainRule,
  type ContextAgentWikiProvenance,
} from "@t3tools/contracts/contextAgentBoard";
import { mSource, msg, part, plural, type M, type Msg } from "gt-i18n";

import {
  ASSUMPTION_RECORDER_LABELS,
  CARD_FAILURE_LABELS,
  CARD_STOP_LABELS,
  decisionChoiceLabel,
  decisionKind,
  isAllHeldWaiting,
  MERGE_STATE_LABELS,
  preReleaseReviewQuestion,
  QUESTION_RESOLUTION_LABELS,
  unjudgedVerificationCount,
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

export function decisionAnswers(decision: ContextAgentDecision): ReadonlyArray<BoardAnswer> {
  const kind = decisionKind(decision.question);
  return decision.choices.map((choice) => ({
    label: decisionChoiceLabel(kind, choice),
    command: ContextAgentCommand.cases.AnswerDecision.make({
      requestId: decision.requestId,
      goalInstanceId: decision.goalInstanceId,
      cardId: decision.cardId,
      factsSeq: decision.factsSeq,
      kind,
      choice,
    }),
    primary: false,
  }));
}

export const cardApprovalAnswers = (card: ContextAgentBoardCard): ReadonlyArray<BoardAnswer> => [
  {
    label: msg({ context: "lets a context-agent card the planner added run" })`Approve`,
    command: ContextAgentCommand.cases.ApproveCard.make({ cardId: card.id }),
    primary: true,
  },
  {
    label: msg({ context: "refuses a context-agent card the planner added" })`Cancel card`,
    command: ContextAgentCommand.cases.CancelCard.make({ cardId: card.id }),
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

/** Puts a card on hold, or releases the hold it has. */
export const cardHoldAnswer = (card: ContextAgentBoardCard): BoardAnswer =>
  card.held
    ? {
        label: msg({ context: "releases a hold on a context-agent board card" })`Release hold`,
        command: ContextAgentCommand.cases.ReleaseCard.make({ cardId: card.id }),
        primary: false,
      }
    : {
        label: msg({ context: "puts a context-agent board card on hold" })`Put on hold`,
        command: ContextAgentCommand.cases.HoldCard.make({ cardId: card.id }),
        primary: false,
      };

export const START_BOARD_ANSWER: BoardAnswer = {
  label: msg({
    context: "approves a staged Plan and starts the context-agent board",
  })`Start board`,
  command: ContextAgentCommand.cases.StartBoard.make({}),
  primary: true,
};

export const APPROVE_SPEC_ANSWER: BoardAnswer = {
  label: msg({ context: "locks a context-agent Goal's wiki spec (Checkpoint 1)" })`Approve spec`,
  command: ContextAgentCommand.cases.ApproveWikiOverlay.make({}),
  primary: true,
};

export const REOPEN_SPEC_ANSWER: BoardAnswer = {
  label: msg({ context: "unlocks a Goal's approved wiki spec" })`Reopen spec`,
  command: ContextAgentCommand.cases.ReopenWikiOverlay.make({}),
  primary: false,
};

const RESTART_LOOP_ANSWER: BoardAnswer = {
  label: msg({ context: "restarts a context-agent board's stopped loop" })`Restart`,
  command: ContextAgentCommand.cases.RestartLoop.make({}),
  primary: false,
};

const RERUN_UNJUDGED_VERIFICATIONS_ANSWER: BoardAnswer = {
  label: msg({ context: "runs unjudged context-agent board verifications again" })`Verify again`,
  command: ContextAgentCommand.cases.RerunUnjudgedVerifications.make({}),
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

/** Something about the board's loop, its planner or the Goal's merge that a person needs to know. */
export interface BoardNotice {
  readonly kind: "paused" | "loop" | "planner" | "all_held" | "unjudged" | "merge";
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
        text: msg("Paused: no new card starts; cards already running finish."),
        warning: false,
      }),
    );
  }
  if (board.loop === "retrying") {
    notices.push(
      boardNotice({ kind: "loop", text: msg("The board hit errors and is trying again.") }),
    );
  }
  if (board.loop === "stopped") {
    notices.push(
      boardNotice({
        kind: "loop",
        text: msg("The board stopped after repeated errors and waits for a restart."),
        answer: RESTART_LOOP_ANSWER,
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
  if (isAllHeldWaiting(board)) {
    notices.push(
      boardNotice({
        kind: "all_held",
        text: msg("All remaining cards are on hold: release a card to continue."),
      }),
    );
  }
  const unjudged = unjudgedVerificationCount(board);
  if (unjudged > 0) {
    notices.push(
      boardNotice({
        kind: "unjudged",
        text: msg`${plural(
          { count: unjudged },
          {
            one: part`${{ count: unjudged }} verification ended without a verdict and waits to run again.`,
            other: part`${{ count: unjudged }} verifications ended without a verdict and wait to run again.`,
          },
        )}`,
        answer: RERUN_UNJUDGED_VERIFICATIONS_ANSWER,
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

/** The decisions no card's row shows: a merge's, or one of a card no longer on the Plan. */
export function decisionsWithoutCard(
  board: ContextAgentGoalBoard,
  decisions: ReadonlyArray<ContextAgentDecision>,
): ReadonlyArray<ContextAgentDecision> {
  const onBoard = new Set(board.cards.map((card) => card.id));
  return decisions.filter((decision) => !onBoard.has(decision.cardId));
}

/** Why a card stopped, and what failed when something did. */
export function cardStopText(
  stop: NonNullable<ContextAgentBoardCard["stop"]>,
  resolve: M = mSource,
): string {
  const reason = resolve(CARD_STOP_LABELS[stop.reason]);
  return stop.failure === null
    ? reason
    : `${reason} · ${resolve(CARD_FAILURE_LABELS[stop.failure])}`;
}

/** A card's place in the Plan and its commit: a line for each it has. */
export function cardPlanLines(
  board: ContextAgentGoalBoard,
  card: ContextAgentBoardCard,
  resolve: M = mSource,
): ReadonlyArray<string> {
  const numbers = new Map(board.cards.map((other) => [other.id, `#${other.number}`]));
  const lines: Array<string> = [];
  if (card.expectedResults.length > 0) {
    lines.push(
      resolve(msg`Expected results: ${{ expectedResults: card.expectedResults.join(", ") }}`),
    );
  }
  if (card.dependsOn.length > 0) {
    const cards = card.dependsOn.map((id) => numbers.get(id) ?? id).join(", ");
    lines.push(resolve(msg`After ${{ cards }}`));
  }
  if (card.commitSha != null && card.commitSha !== "") {
    lines.push(resolve(msg`Commit ${{ sha: card.commitSha.slice(0, 8) }}`));
  }
  return lines;
}

/** Why the reviewer left a card the planner added to a person; null when it gave no review. */
export function cardReviewText(card: ContextAgentBoardCard, resolve: M = mSource): string | null {
  const review = card.approval?.review ?? null;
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

const isFromOverlay = ({ fromOverlay }: { readonly fromOverlay: boolean }) => fromOverlay;

/** What the Goal changes in the wiki, without the project's other entries an older server sends. */
export const goalWikiChanges = (wiki: ContextAgentGoalWiki) => ({
  domainPages: wiki.domainPages.filter(isFromOverlay),
  knowledgeArticles: wiki.knowledgeArticles.filter(isFromOverlay),
  adrs: wiki.adrs.filter(isFromOverlay),
  vocabularyTerms: wiki.vocabularyTerms.filter(isFromOverlay),
  removedEntries: wiki.removedEntries,
});

/** How much the Goal's draft spec changes, for the person approving it. */
export function wikiSpecDraftText(wiki: ContextAgentGoalWiki, resolve: M = mSource): string {
  const { domainPages, knowledgeArticles, adrs, vocabularyTerms, removedEntries } =
    goalWikiChanges(wiki);
  const counts = [
    { count: domainPages.length, text: msg`Domain pages: ${{ count: domainPages.length }}` },
    {
      count: knowledgeArticles.length,
      text: msg`Background knowledge: ${{ count: knowledgeArticles.length }}`,
    },
    { count: adrs.length, text: msg`ADRs: ${{ count: adrs.length }}` },
    { count: vocabularyTerms.length, text: msg`Vocabulary: ${{ count: vocabularyTerms.length }}` },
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

/** Why an assumption was made, who recorded it and on which card. */
function assumptionDetail(assumption: ContextAgentAssumption, resolve: M): string {
  const recorder = resolve(ASSUMPTION_RECORDER_LABELS[assumption.recordedBy]);
  const recordedBy = assumption.cardId === null ? recorder : `${recorder} · ${assumption.cardId}`;
  return `${assumption.rationale} (${recordedBy})`;
}

/** Whether a decision asks for the pre-release review, which shows the briefing itself. */
export const asksPreReleaseReview = (decisions: ReadonlyArray<ContextAgentDecision>): boolean =>
  decisions.some((decision) => preReleaseReviewQuestion(decision.question) !== null);

/** Whether the briefing says anything yet. */
export const hasBriefingToShow = (briefing: ContextAgentPreReleaseBriefing): boolean =>
  briefing.assumptions.length > 0 || briefing.summaryMarkdown.trim() !== "";

export interface PreReleaseBriefingSources {
  readonly briefing?: ContextAgentPreReleaseBriefing | undefined;
  readonly questions?: ContextAgentGoalQuestions | undefined;
  /** The counts the decision asked with, for a board read without the briefing itself. */
  readonly review?: NonNullable<ReturnType<typeof preReleaseReviewQuestion>> | undefined;
}

/** The pre-release briefing in words; a note stands where there is nothing to list. */
export interface PreReleaseBriefingText {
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

export function preReleaseBriefingText(
  { briefing, questions, review }: PreReleaseBriefingSources,
  resolve: M = mSource,
): PreReleaseBriefingText {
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
