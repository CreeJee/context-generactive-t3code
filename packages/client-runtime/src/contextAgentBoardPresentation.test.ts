import {
  type ContextAgentBoardAgent,
  type ContextAgentBoardCard,
  ContextAgentDeveloperDecisionQuestion,
  type ContextAgentGoalBoard,
} from "@t3tools/contracts/contextAgentBoard";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { mSource as m } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import {
  BoardCommandResult,
  boardCommandResultText,
  boardWaitingCount,
  canToggleCardHold,
  cardCurrentAgent,
  createGoalAttentionGate,
  decisionChoiceLabel,
  decisionTitle,
  goalBoardState,
  groupBoardCards,
  isAllHeldWaiting,
  isStagedPlanWaiting,
  unjudgedVerificationCount,
} from "./contextAgentBoardPresentation.ts";

const card = (
  id: string,
  status: ContextAgentBoardCard["status"],
  approval: ContextAgentBoardCard["approval"] = null,
): ContextAgentBoardCard => ({
  id,
  number: Number(id.slice(1)),
  title: id,
  status,
  held: false,
  approval,
  failures: 0,
  stop: null,
  expectedResults: [],
  dependsOn: [],
});

it("groups cards that wait for a person first and done ones last, each in Plan order", () => {
  const groups = groupBoardCards([
    card("c1", "done"),
    card("c2", "in_progress"),
    card("c3", "backlog", { review: null }),
    card("c4", "backlog"),
    card("c5", "developer_decision"),
    card("c6", "verify"),
    card("c7", "blocked"),
    card("c8", "ready"),
    card("c9", "done"),
    card("c10", "backlog"),
  ]);
  expect(groups.map((group) => [group.key, group.cards.map(({ id }) => id)])).toEqual([
    ["developer_decision", ["c5"]],
    ["approval", ["c3"]],
    ["blocked", ["c7"]],
    ["in_progress", ["c2"]],
    ["verify", ["c6"]],
    ["ready", ["c8"]],
    ["backlog", ["c4", "c10"]],
    ["done", ["c1", "c9"]],
  ]);
  expect(groupBoardCards([])).toEqual([]);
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

it("names the Goal's state: an ended Goal before a pause, a pause before the loop", () => {
  expect(goalBoardState(board({}))).toBe("running");
  expect(goalBoardState(board({ running: false }))).toBe("not_running");
  expect(goalBoardState(board({ paused: true }))).toBe("paused");
  expect(goalBoardState(board({ goal: { statement: "Ship it", status: "paused" } }))).toBe(
    "paused",
  );
  expect(
    goalBoardState(board({ paused: true, goal: { statement: "Ship it", status: "completed" } })),
  ).toBe("done");
  expect(goalBoardState(board({ goal: { statement: "Ship it", status: "failed" } }))).toBe(
    "stopped",
  );
});

const agent = (
  id: string,
  status: ContextAgentBoardAgent["status"],
  startedAt: string,
  cardId: string | null = "c1",
): ContextAgentBoardAgent => ({
  id,
  name: id,
  role: "card",
  cardId,
  cardTitle: null,
  status,
  startedAt,
  endedAt: status === "running" ? null : startedAt,
});

it("links a card to its running agent, or else its latest one", () => {
  const first = agent("g1", "failed", "2026-12-06T10:00:00.000Z");
  const second = agent("g2", "running", "2026-12-06T11:00:00.000Z");
  const other = agent("g3", "running", "2026-12-06T12:00:00.000Z", "c2");
  expect(cardCurrentAgent(card("c1", "in_progress"), [first, second, other])?.id).toBe("g2");
  const third = agent("g4", "completed", "2026-12-06T13:00:00.000Z");
  expect(cardCurrentAgent(card("c1", "done"), [first, third])?.id).toBe("g4");
  expect(cardCurrentAgent(card("c9", "backlog"), [first])).toBeNull();
});

it("counts decisions, cards waiting for approval and agents' tool calls as waiting", () => {
  expect(boardWaitingCount(null)).toBe(0);
  const snapshot = {
    sessionId: "session",
    goalInstanceId: "goal-1",
    agents: [],
  };
  // A server older than the waits leaves them out.
  expect(boardWaitingCount(snapshot)).toBe(0);
  expect(
    boardWaitingCount({
      ...snapshot,
      board: {
        goal: null,
        running: true,
        paused: false,
        orchestration: "healthy",
        plannerStalled: false,
        targetBranch: null,
        merge: null,
        expectedResults: [],
        cards: [card("c1", "backlog", { review: null }), card("c2", "developer_decision")],
      },
      decisions: [
        {
          requestId: "r1",
          goalInstanceId: "goal-1",
          cardId: "c2",
          factsSeq: 1,
          factsChanged: false,
          question: ContextAgentDeveloperDecisionQuestion.cases.RetryExhausted.make({
            attempts: 2,
          }),
          choices: ["requeue", "stop"],
          askedAt: "2026-12-06T10:00:00.000Z",
        },
      ],
      approvals: [
        {
          id: "a1",
          subagentId: "card-c3-g1",
          toolName: "run_command",
          detail: "ls",
          reason: "Unsure.",
          askedBy: "review",
          askedAt: "2026-12-06T10:00:00.000Z",
        },
      ],
    }),
  ).toBe(3);
});

it("words an answer by what it does for its kind of decision", () => {
  expect(m(decisionChoiceLabel("IntegrationConflict", "resolved"))).toBe(
    "I resolved it; verify again",
  );
  expect(m(decisionChoiceLabel("MergeConflict", "resolved"))).toBe("I resolved it; merge again");
  expect(m(decisionChoiceLabel("MergeConflict", "stop"))).toBe("Stop merging by itself");
  expect(m(decisionChoiceLabel("RetryExhausted", "stop"))).toBe("Stop the card");
  expect(m(decisionChoiceLabel("SpecVerificationRejected", "redesign"))).toBe("Redesign the code");
  expect(m(decisionChoiceLabel("SpecVerificationRejected", "update_wiki"))).toBe(
    "Update the wiki spec",
  );
  expect(m(decisionChoiceLabel("PreReleaseReview", "merge"))).toBe("Merge now");
  expect(m(decisionChoiceLabel("PreReleaseReview", "rework"))).toBe("Send back for rework");
});

it("counts draft wiki spec approvals and words new decisions and refusals", () => {
  const baseWiki = {
    overlayStatus: "draft" as const,
    hasSpec: true,
    domainPages: [],
    knowledgeArticles: [],
    adrs: [],
    vocabularyEntries: [],
    removedEntries: [],
    conflicts: [],
  };
  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      wiki: baseWiki,
    }),
  ).toBe(1);
  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      wiki: { ...baseWiki, hasSpec: false },
    }),
  ).toBe(0);
  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      wiki: { ...baseWiki, overlayStatus: "approved" },
    }),
  ).toBe(0);
  expect(
    decisionTitle(
      ContextAgentDeveloperDecisionQuestion.cases.SpecVerificationRejected.make({
        verification: "interface",
        rejections: 2,
        specSummary: "Parser API",
        extractedSignature: "parse(): void",
        rejectionReason: "Wrong return type",
      }),
      m,
    ),
  ).toBe("The blind interface verification rejected the Goal branch twice.");
  expect(
    decisionTitle(
      ContextAgentDeveloperDecisionQuestion.cases.PreReleaseReview.make({
        targetBranch: "main",
        protectedBranch: false,
        pullRequestAvailable: false,
        domainChanges: 1,
        adrChanges: 0,
        vocabularyChanges: 0,
        unansweredDefaults: 0,
        assumptions: 0,
      }),
      m,
    ),
  ).toBe("Review the pre-release briefing before merging into main.");
  expect(boardCommandResultText(BoardCommandResult.Failed({ reason: "domain_impure" }), m)).toBe(
    "Domain pages and rules cannot name code paths or file extensions.",
  );
  expect(boardCommandResultText(BoardCommandResult.Failed({ reason: "spec_empty" }), m)).toBe(
    "Add at least one domain rule or ADR before locking the spec.",
  );
});

const attention = (key: string, threadId = "thread") => ({
  threadId: ThreadId.make(threadId),
  threadTitle: "Ship the parser",
  reason: "decision" as const,
  key,
});

it("tells the same waits of a thread once, though the subscription reads them again", () => {
  const isNew = createGoalAttentionGate();
  const here = EnvironmentId.make("here");
  const there = EnvironmentId.make("there");
  expect(isNew(here, attention("decision:r1"))).toBe(true);
  // The subscription's last value again, as after a reconnect.
  expect(isNew(here, attention("decision:r1"))).toBe(false);
  expect(isNew(here, attention("decision:r2"))).toBe(true);
  expect(isNew(here, attention("decision:r1", "other"))).toBe(true);
  expect(isNew(there, attention("decision:r1"))).toBe(true);
});

it("identifies staged plans, all-held pauses, and card hold eligibility", () => {
  const stagedBoard: ContextAgentGoalBoard = {
    goal: { statement: "Ship staged work", status: "active" },
    running: false,
    paused: false,
    orchestration: "healthy",
    plannerStalled: false,
    stageOnly: true,
    planStatus: "ready",
    targetBranch: "main",
    merge: null,
    expectedResults: [],
    cards: [
      card("c1", "ready"),
      { ...card("c2", "backlog"), held: true },
      card("c3", "in_progress"),
      card("c4", "ready", { review: null }),
    ],
  };
  expect(isStagedPlanWaiting(stagedBoard)).toBe(true);
  expect(isStagedPlanWaiting({ ...stagedBoard, running: true })).toBe(false);
  expect(isAllHeldWaiting({ ...stagedBoard, running: true, allHeld: true })).toBe(true);
  expect(isAllHeldWaiting(stagedBoard)).toBe(false);
  expect(
    unjudgedVerificationCount({ ...stagedBoard, running: true, unjudgedVerifications: 2 }),
  ).toBe(2);
  expect(
    unjudgedVerificationCount({ ...stagedBoard, running: false, unjudgedVerifications: 2 }),
  ).toBe(0);
  expect(unjudgedVerificationCount(null)).toBe(0);

  expect(canToggleCardHold(stagedBoard, stagedBoard.cards[0]!)).toBe(true);
  expect(canToggleCardHold(stagedBoard, stagedBoard.cards[1]!)).toBe(true);
  expect(canToggleCardHold(stagedBoard, stagedBoard.cards[2]!)).toBe(false);
  expect(canToggleCardHold(stagedBoard, stagedBoard.cards[3]!)).toBe(false);
  expect(
    canToggleCardHold(
      { ...stagedBoard, goal: { statement: "Done", status: "completed" } },
      stagedBoard.cards[0]!,
    ),
  ).toBe(false);

  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      board: {
        ...stagedBoard,
        running: false,
        stageOnly: true,
        planStatus: "ready",
      },
    }),
  ).toBe(2);
  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      board: {
        ...stagedBoard,
        running: true,
        stageOnly: false,
        allHeld: true,
        cards: [],
      },
    }),
  ).toBe(1);
});
