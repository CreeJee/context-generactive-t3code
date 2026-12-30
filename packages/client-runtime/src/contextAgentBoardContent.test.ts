import {
  type ContextAgentBoardCard,
  ContextAgentCommandError,
  ContextAgentCommandResult,
  type ContextAgentDeveloperDecision,
  ContextAgentDeveloperDecisionQuestion,
  type ContextAgentDomainQuestion,
  type ContextAgentGoalBoard,
} from "@t3tools/contracts/contextAgentBoard";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it } from "vite-plus/test";

import {
  asksPreReleaseReview,
  boardNotices,
  cardApprovalAnswers,
  cardHoldAnswer,
  cardPlanLines,
  cardStopText,
  decisionAnswers,
  decisionsWithoutCard,
  domainQuestionAnswer,
  preReleaseBriefingText,
} from "./contextAgentBoardContent.ts";
import {
  BoardCommandResult,
  boardCommandResult,
  cardAgentMessageResultText,
} from "./contextAgentBoardPresentation.ts";

const card = (overrides: Partial<ContextAgentBoardCard>): ContextAgentBoardCard => ({
  id: "c1",
  number: 1,
  title: "Card",
  status: "in_progress",
  held: false,
  approval: null,
  failures: 0,
  stop: null,
  expectedResults: [],
  dependsOn: [],
  ...overrides,
});

const board = (overrides: Partial<ContextAgentGoalBoard>): ContextAgentGoalBoard => ({
  goal: { statement: "Ship it", status: "active" },
  running: true,
  paused: false,
  orchestration: "healthy",
  plannerStalled: false,
  targetBranch: null,
  merge: null,
  expectedResults: [],
  cards: [],
  ...overrides,
});

const decision = (
  overrides: Partial<ContextAgentDeveloperDecision>,
): ContextAgentDeveloperDecision => ({
  requestId: "r1",
  goalInstanceId: "g1",
  cardId: "c1",
  factsSeq: 3,
  factsChanged: false,
  question: ContextAgentDeveloperDecisionQuestion.cases.RetryExhausted.make({ attempts: 3 }),
  choices: ["requeue", "stop"],
  askedAt: "2026-12-28T00:00:00.000Z",
  ...overrides,
});

const PRE_RELEASE_REVIEW = ContextAgentDeveloperDecisionQuestion.cases.PreReleaseReview.make({
  targetBranch: "main",
  protectedBranch: true,
  pullRequestAvailable: true,
  domainChanges: 2,
  adrChanges: 1,
  vocabularyChanges: 0,
  unansweredDefaults: 4,
  assumptions: 5,
});

const question = (overrides: Partial<ContextAgentDomainQuestion>): ContextAgentDomainQuestion => ({
  questionId: "q1",
  number: 1,
  recipientRole: "PM",
  origin: "new_spec",
  question: "Who may cancel?",
  context: "",
  choices: [
    { id: "owner", label: "The owner", experience: "", buildCost: "" },
    { id: "anyone", label: "Anyone", experience: "", buildCost: "" },
  ],
  defaultChoiceId: "owner",
  defaultRationale: "Safest",
  affectedRuleIds: [],
  affectedCardIds: [],
  answer: null,
  ...overrides,
});

it("says nothing about a board that goes on by itself", () => {
  expect(boardNotices(board({}))).toEqual([]);
});

it("tells what stands in a board's way in order, with the answer a person can give", () => {
  const notices = boardNotices(
    board({
      paused: true,
      orchestration: "stopped",
      plannerStalled: true,
      unjudgedVerifications: 2,
      merge: { state: "verify_failed", note: "Tests fail", url: "https://example.com/pr/1" },
    }),
  );
  expect(
    notices.map((notice) => [notice.kind, notice.warning, notice.answer?.command._tag ?? null]),
  ).toEqual([
    ["paused", false, null],
    ["orchestration", true, "RestartOrchestration"],
    ["planner", true, null],
    ["unjudged", true, "RerunUnjudgedVerifications"],
    ["merge", false, null],
  ]);
  expect(notices.at(-1)).toMatchObject({
    note: "Tests fail",
    pullRequestUrl: "https://example.com/pr/1",
  });
  // An orchestration that tries again by itself needs no restart.
  expect(boardNotices(board({ orchestration: "retrying" }))).toMatchObject([
    { kind: "orchestration", answer: null },
  ]);
});

it("sends each answer to what it stands beside", () => {
  expect(decisionAnswers(decision({})).map((answer) => answer.command)).toMatchObject([
    { _tag: "AnswerDeveloperDecision", requestId: "r1", factsSeq: 3, choice: "requeue" },
    { _tag: "AnswerDeveloperDecision", requestId: "r1", factsSeq: 3, choice: "stop" },
  ]);
  expect(cardApprovalAnswers(card({})).map((answer) => answer.command)).toMatchObject([
    { _tag: "ApproveCard", cardId: "c1" },
    { _tag: "CancelCard", cardId: "c1" },
  ]);
  expect(cardHoldAnswer(card({})).command._tag).toBe("HoldCard");
  expect(cardHoldAnswer(card({ held: true })).command._tag).toBe("ReleaseCard");
  expect(domainQuestionAnswer(question({}), "anyone", "  ").command).not.toHaveProperty("note");
  expect(domainQuestionAnswer(question({}), "anyone", " Legal agreed ").command).toMatchObject({
    choiceId: "anyone",
    note: "Legal agreed",
  });
});

it("keeps the decisions that no card's row shows", () => {
  const shown = decision({});
  const merge = decision({ requestId: "r2", cardId: "merge", question: PRE_RELEASE_REVIEW });
  expect(decisionsWithoutCard(board({ cards: [card({})] }), [shown, merge])).toEqual([merge]);
  expect(asksPreReleaseReview([shown])).toBe(false);
  expect(asksPreReleaseReview([shown, merge])).toBe(true);
});

it("words a card's place in the Plan and why it stopped", () => {
  const first = card({ id: "c1", number: 7 });
  const second = card({
    id: "c2",
    expectedResults: ["O1", "O2"],
    dependsOn: ["c1", "gone"],
    commitSha: "0123456789abcdef",
  });
  const plan = board({ cards: [first, second] });
  expect(cardPlanLines(plan, first)).toEqual([]);
  expect(cardPlanLines(plan, second)).toEqual([
    "Expected results: O1, O2",
    "After #7, gone",
    "Commit 01234567",
  ]);
  const stop = { reason: "repeated_failure", note: null } as const;
  expect(cardStopText({ ...stop, failure: null })).not.toContain("·");
  expect(cardStopText({ ...stop, failure: "verification" })).toContain(" · ");
});

it("lists the briefing's open questions first, and falls back to the counts it was asked with", () => {
  const answered = question({
    questionId: "q1",
    answer: {
      choiceId: "gone",
      note: null,
      resolution: "applied_pre_merge",
      suggestedGoal: null,
      answeredAt: "",
    },
  });
  const open = question({ questionId: "q2", number: 2 });
  const text = preReleaseBriefingText({
    briefing: {
      overlayStatus: "approved",
      summaryMarkdown: " Adds one rule ",
      assumptions: [
        {
          assumptionId: "a1",
          summary: "Dates are UTC",
          rationale: "The database stores UTC",
          cardId: "c1",
          recordedBy: "planner",
          createdAt: "",
        },
      ],
      canRelease: true,
    },
    questions: {
      questions: [answered, open],
      reconcilingCount: 0,
      bundles: [],
      allCopyText: "",
    },
  });
  expect(text.wikiChanges).toBe("Adds one rule");
  expect(text.questions.map(({ id }) => id)).toEqual(["q2", "q1"]);
  expect(text.questions[0]?.line).toBe("#2 Who may cancel? -> The owner (Default: Safest)");
  // A choice the question no longer lists shows its id.
  expect(text.questions[1]?.line).toContain("-> gone (");
  expect(text.assumptions[0]?.detail).toMatch(/^The database stores UTC \(.+ · c1\)$/);

  const counts = preReleaseBriefingText({
    review: { ...PRE_RELEASE_REVIEW },
  });
  expect(counts.wikiChanges).toBe("2 domain changes, 1 ADR changes, 0 vocabulary changes.");
  expect(counts.questionsNote).toBe("4 built with default choices.");
  expect(counts.assumptionsNote).toBe("5 minor assumptions recorded.");
  expect(preReleaseBriefingText({}).wikiChanges).toBe("No wiki changes.");
});

it("reads what became of a command, and where a message went", () => {
  const queued = ContextAgentCommandResult.cases.CardAgentMessageSent.make({ delivery: "queued" });
  const sent = boardCommandResult(AsyncResult.success(queued));
  expect(sent).toEqual(BoardCommandResult.Done({ result: queued }));
  expect(sent === null ? null : cardAgentMessageResultText(sent)).toContain("Queued.");

  const refused = boardCommandResult(
    AsyncResult.failure(
      Cause.fail(new ContextAgentCommandError({ reason: "facts_changed", message: "Newer facts" })),
    ),
  );
  expect(refused).toEqual(BoardCommandResult.Failed({ reason: "facts_changed" }));
  // A failure that is not the board's own, such as a lost connection, has no reason to name.
  expect(boardCommandResult(AsyncResult.failure(Cause.fail("offline")))).toEqual(
    BoardCommandResult.Failed({ reason: null }),
  );
  expect(boardCommandResult(AsyncResult.failure(Cause.interrupt()))).toBeNull();
});
