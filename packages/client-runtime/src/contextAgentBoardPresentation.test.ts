import {
  type ContextAgentBoardAgent,
  type ContextAgentGoalTask,
  ContextAgentDeveloperDecisionQuestion,
  type ContextAgentGoalBoard,
} from "@t3tools/contracts/contextAgentBoard";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { mSource as m } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import {
  BoardCommandResult,
  boardCommandResultText,
  boardStartPrompt,
  boardWaitingCount,
  canToggleGoalTaskSuspension,
  goalTaskCurrentAgent,
  createGoalAttentionGate,
  decisionChoiceLabel,
  decisionTitle,
  goalBoardState,
  groupGoalTasks,
  isAwaitingPlanApproval,
  isWaitingForGoalTaskResume,
  unverifiedItemCount,
} from "./contextAgentBoardPresentation.ts";

const goalTask = (
  id: string,
  status: ContextAgentGoalTask["status"],
  approval: ContextAgentGoalTask["approval"] = null,
): ContextAgentGoalTask => ({
  id,
  number: Number(id.slice(1)),
  title: id,
  status,
  suspended: false,
  approval,
  failures: 0,
  pendingReason: null,
  expectedResults: [],
  dependsOn: [],
});

it("groups Goal tasks that wait for a person first and done ones last, each in Plan order", () => {
  const groups = groupGoalTasks([
    goalTask("c1", "done"),
    goalTask("c2", "in_progress"),
    goalTask("c3", "backlog", { review: null }),
    goalTask("c4", "backlog"),
    goalTask("c5", "developer_decision"),
    goalTask("c6", "verify"),
    goalTask("c7", "blocked"),
    goalTask("c8", "ready"),
    goalTask("c9", "done"),
    goalTask("c10", "backlog"),
  ]);
  expect(groups.map((group) => [group.key, group.goalTasks.map(({ id }) => id)])).toEqual([
    ["developer_decision", ["c5"]],
    ["approval", ["c3"]],
    ["blocked", ["c7"]],
    ["in_progress", ["c2"]],
    ["verify", ["c6"]],
    ["ready", ["c8"]],
    ["backlog", ["c4", "c10"]],
    ["done", ["c1", "c9"]],
  ]);
  expect(groupGoalTasks([])).toEqual([]);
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
  goalTasks: [],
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
  goalTaskId: string | null = "c1",
): ContextAgentBoardAgent => ({
  id,
  name: id,
  role: "goal_task",
  goalTaskId,
  goalTaskTitle: null,
  status,
  startedAt,
  endedAt: status === "running" ? null : startedAt,
});

it("links a Goal task to its running agent, or else its latest one", () => {
  const first = agent("g1", "failed", "2026-12-06T10:00:00.000Z");
  const second = agent("g2", "running", "2026-12-06T11:00:00.000Z");
  const other = agent("g3", "running", "2026-12-06T12:00:00.000Z", "c2");
  expect(goalTaskCurrentAgent(goalTask("c1", "in_progress"), [first, second, other])?.id).toBe(
    "g2",
  );
  const third = agent("g4", "completed", "2026-12-06T13:00:00.000Z");
  expect(goalTaskCurrentAgent(goalTask("c1", "done"), [first, third])?.id).toBe("g4");
  expect(goalTaskCurrentAgent(goalTask("c9", "backlog"), [first])).toBeNull();
});

it("counts decisions, Goal tasks waiting for approval and agents' tool calls as waiting", () => {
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
        goalTasks: [
          goalTask("c1", "backlog", { review: null }),
          goalTask("c2", "developer_decision"),
        ],
      },
      decisions: [
        {
          requestId: "r1",
          goalInstanceId: "goal-1",
          goalTaskId: "c2",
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
          subagentId: "goal-task-c3-g1",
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
  expect(m(decisionChoiceLabel("RetryExhausted", "stop"))).toBe("Stop the Goal task");
  expect(m(decisionChoiceLabel("SpecVerificationRejected", "redesign"))).toBe("Redesign the code");
  expect(m(decisionChoiceLabel("SpecVerificationRejected", "update_wiki"))).toBe(
    "Update the wiki spec",
  );
  expect(m(decisionChoiceLabel("GoalMergeReview", "merge"))).toBe("Merge now");
  expect(m(decisionChoiceLabel("GoalMergeReview", "rework"))).toBe("Send back for rework");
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
  const ready = board({ running: false, stageOnly: true, planStatus: "ready" });
  expect(boardStartPrompt(ready, baseWiki)).toBe("spec");
  expect(boardStartPrompt(ready, { ...baseWiki, overlayStatus: "approved" })).toBe("plan");
  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      board: ready,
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
        verification: "wiki_rule",
        rejections: 2,
        specSummary: "Parser API",
        extractedSignature: "parse(): void",
        rejectionReason: "Wrong return type",
      }),
      m,
    ),
  ).toBe("The Goal branch failed wiki rule verification twice.");
  expect(
    decisionTitle(
      ContextAgentDeveloperDecisionQuestion.cases.GoalMergeReview.make({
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
  ).toBe("Goal Merge Review (main)");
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

it("identifies Plans awaiting approval, boards waiting on suspended Goal tasks, and which Goal tasks can be suspended", () => {
  const reviewBoard: ContextAgentGoalBoard = {
    goal: { statement: "Review the Plan", status: "active" },
    running: false,
    paused: false,
    orchestration: "healthy",
    plannerStalled: false,
    stageOnly: true,
    planStatus: "ready",
    targetBranch: "main",
    merge: null,
    expectedResults: [],
    goalTasks: [
      goalTask("c1", "ready"),
      { ...goalTask("c2", "backlog"), suspended: true },
      goalTask("c3", "in_progress"),
      goalTask("c4", "ready", { review: null }),
    ],
  };
  expect(isAwaitingPlanApproval(reviewBoard)).toBe(true);
  expect(isAwaitingPlanApproval({ ...reviewBoard, running: true })).toBe(false);
  expect(boardStartPrompt({ ...reviewBoard, runningUnknown: true }, undefined)).toBeNull();
  const approved = board({ running: false, startPending: true, planStatus: "executing" });
  expect(isAwaitingPlanApproval(approved)).toBe(false);
  expect(boardStartPrompt(approved, undefined)).toBe("retryStart");
  expect(
    boardWaitingCount({ sessionId: "s", goalInstanceId: "g1", agents: [], board: approved }),
  ).toBe(1);
  expect(
    isWaitingForGoalTaskResume({ ...reviewBoard, running: true, allGoalTasksSuspended: true }),
  ).toBe(true);
  expect(isWaitingForGoalTaskResume(reviewBoard)).toBe(false);
  expect(unverifiedItemCount({ ...reviewBoard, running: true, unverifiedCount: 2 })).toBe(2);
  expect(unverifiedItemCount({ ...reviewBoard, running: false, unverifiedCount: 2 })).toBe(0);
  expect(unverifiedItemCount(null)).toBe(0);

  expect(canToggleGoalTaskSuspension(reviewBoard, reviewBoard.goalTasks[0]!)).toBe(true);
  expect(canToggleGoalTaskSuspension(reviewBoard, reviewBoard.goalTasks[1]!)).toBe(true);
  expect(canToggleGoalTaskSuspension(reviewBoard, reviewBoard.goalTasks[2]!)).toBe(false);
  expect(canToggleGoalTaskSuspension(reviewBoard, reviewBoard.goalTasks[3]!)).toBe(false);
  expect(
    canToggleGoalTaskSuspension(
      { ...reviewBoard, goal: { statement: "Done", status: "completed" } },
      reviewBoard.goalTasks[0]!,
    ),
  ).toBe(false);

  expect(
    boardWaitingCount({
      sessionId: "s",
      goalInstanceId: "g1",
      agents: [],
      board: {
        ...reviewBoard,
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
        ...reviewBoard,
        running: true,
        stageOnly: false,
        allGoalTasksSuspended: true,
        goalTasks: [],
      },
    }),
  ).toBe(1);
});
