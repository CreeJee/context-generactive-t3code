import { assert, describe, it } from "@effect/vitest";
import {
  ContextAgentCommand,
  ContextAgentDeveloperDecisionQuestion,
  ContextAgentReadError,
} from "@t3tools/contracts/contextAgentBoard";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { EngineRead } from "../engineSession.ts";
import {
  answerDeveloperDecision,
  answerToolApproval,
  changeRunningBoard,
  EngineRunningBoardCommand,
  sendAgentMessage,
  startGoalBoard,
} from "./boardCommands.ts";
import {
  readBoard,
  readGoalTaskDetails,
  readDecisions,
  readRunningBoard,
  readSessionGoalState,
  readToolApprovals,
} from "./engineBoard.ts";
import recordedBoard from "./fixtures/board.json" with { type: "json" };

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

/** The app answering every message with `status` and `body`; `asked` keeps each request. */
const app = (status: number, body: object) => {
  const asked: Sent[] = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const sent = Predicate.isTagged(request.body, "Uint8Array")
        ? request.body.body
        : new Uint8Array();
      asked.push({
        method: request.method,
        url: request.url,
        body: JSON.parse(new TextDecoder().decode(sent)),
      });
      return HttpClientResponse.fromWeb(request, Response.json(body, { status }));
    }),
  );
  return { asked, client };
};

const send = (client: HttpClient.HttpClient) =>
  sendAgentMessage(client, "http://engine.test/", "session 1", {
    subagentId: "agent/1",
    text: "Keep the old parser",
  });

describe("context-agent agent messages", () => {
  it.effect("posts the message to the agent and reads which way it went", () =>
    Effect.gen(function* () {
      const queued = app(201, { type: "Queued", message: { id: "m1" } });
      assert.strictEqual(yield* send(queued.client), "queued");
      assert.deepEqual(queued.asked, [
        {
          method: "POST",
          url: "http://engine.test/api/sessions/session%201/subagents/agent%2F1/messages",
          body: { text: "Keep the old parser" },
        },
      ]);
      const reopened = app(202, {
        type: "GoalTaskReopened",
        goalTaskId: "c1",
        goalTaskStatus: "ready",
      });
      assert.strictEqual(yield* send(reopened.client), "goal_task_reopened");
      const planner = app(202, { type: "SentToPlanner", goalTaskId: "c1", message: { id: "m2" } });
      assert.strictEqual(yield* send(planner.client), "sent_to_planner");
    }),
  );

  it.effect("names the app's refusals a person can act on", () =>
    Effect.gen(function* () {
      const reasonOf = (status: number, error: string) =>
        Effect.map(Effect.flip(send(app(status, { error }).client)), (failure) => failure.reason);
      assert.strictEqual(yield* reasonOf(409, "agent_finished"), "agent_finished");
      assert.strictEqual(yield* reasonOf(404, "subagent_not_found"), "agent_not_found");
      assert.strictEqual(yield* reasonOf(400, "empty_message"), "empty_message");
      assert.strictEqual(yield* reasonOf(500, "board_storage_failed"), "refused");
      const down = HttpClient.make(() => Effect.die("connection refused"));
      assert.strictEqual((yield* Effect.flip(send(down))).reason, "unreachable");
    }),
  );
});

/** The app answering each read by its path under the conversation. */
const reads = (answers: Readonly<Record<string, readonly [number, unknown]>>) =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      const path = new URL(request.url).pathname.replace(/^\/api\/sessions\/session-1\/?/, "");
      const [status, body] = answers[path] ?? [404, { error: "not_found" }];
      return HttpClientResponse.fromWeb(request, Response.json(body, { status }));
    }),
  );

const s6Folder = {
  folder: "/Users/me/.context-generactive-agent-worktrees/ae92f007-a594-4573-a41e-df4e9342685b/s6",
  branch: "ctx/goal-task/ae92f007-a594-4573-a41e-df4e9342685b/s6",
};

const details = (client: HttpClient.HttpClient, goalTaskId: string) =>
  readGoalTaskDetails(client, "http://engine.test", "session-1", goalTaskId);

describe("context-agent Goal task details", () => {
  it.effect("reads a Goal task's details from the board and its folder apart from it", () =>
    Effect.gen(function* () {
      const goalTask = yield* details(
        reads({
          board: [200, recordedBoard],
          "board/goal-tasks/s6/folder": [200, s6Folder],
        }),
        "s6",
      );
      assert.strictEqual(goalTask?.goalTaskId, "s6");
      assert.match(
        goalTask?.description ?? "",
        /^2개 파일을 @ui-sdk\/react 배포 컴포넌트로 교체한다/,
      );
      assert.lengthOf(goalTask?.acceptanceCriteria ?? [], 5);
      assert.deepEqual(goalTask?.folder, { path: s6Folder.folder, branch: s6Folder.branch });

      // A finished Goal task has no folder left.
      const done = yield* details(
        reads({ board: [200, recordedBoard], "board/goal-tasks/s0/folder": [200, null] }),
        "s0",
      );
      assert.isNull(done?.folder);
    }),
  );

  it.effect("answers null for a Goal task or conversation the app does not have", () =>
    Effect.gen(function* () {
      const app = reads({
        board: [200, recordedBoard],
        "board/goal-tasks/gone/folder": [200, null],
      });
      assert.isNull(yield* details(app, "gone"));
      const forgotten = reads({
        board: [404, { error: "session_not_found" }],
        "board/goal-tasks/s6/folder": [404, { error: "session_not_found" }],
      });
      assert.isNull(yield* details(forgotten, "s6"));
    }),
  );

  it.effect("fails when the app does not answer", () =>
    Effect.gen(function* () {
      const failing = reads({
        board: [200, recordedBoard],
        "board/goal-tasks/s6/folder": [500, { error: "board_storage_failed" }],
      });
      const failure = yield* Effect.flip(details(failing, "s6"));
      assert.instanceOf(failure, ContextAgentReadError);
    }),
  );
});

const SESSION_URL = "http://engine.test/api/sessions/session%201";

describe("context-agent decisions and approvals", () => {
  it.effect("answers a decision with the request's Goal, Goal task and facts", () =>
    Effect.gen(function* () {
      const answered = app(200, { requestId: "r/1", state: { type: "Answered" } });
      yield* answerDeveloperDecision(
        answered.client,
        "http://engine.test/",
        "session 1",
        ContextAgentCommand.cases.AnswerDeveloperDecision.make({
          requestId: "r/1",
          goalInstanceId: "goal-1",
          goalTaskId: "@goal",
          factsSeq: 2,
          kind: "GoalMergeReview",
          choice: "rework",
        }),
      );
      assert.deepEqual(answered.asked, [
        {
          method: "POST",
          url: `${SESSION_URL}/decisions/r%2F1`,
          body: {
            goalInstanceId: "goal-1",
            goalTaskId: "@goal",
            factsSeq: 2,
            answer: { type: "PreReleaseReview", choice: "rework" },
          },
        },
      ]);
    }),
  );

  it.effect("tells newer facts, another answer and a closed request apart", () =>
    Effect.gen(function* () {
      const reasonOf = (status: number, error: string) =>
        Effect.map(
          Effect.flip(
            answerDeveloperDecision(
              app(status, { error }).client,
              "http://engine.test",
              "session 1",
              ContextAgentCommand.cases.AnswerDeveloperDecision.make({
                requestId: "r1",
                goalInstanceId: "goal-1",
                goalTaskId: "s6",
                factsSeq: 1,
                kind: "RetryExhausted",
                choice: "stop",
              }),
            ),
          ),
          (failure) => failure.reason,
        );
      assert.strictEqual(yield* reasonOf(409, "facts_changed"), "facts_changed");
      assert.strictEqual(yield* reasonOf(409, "answer_conflict"), "answer_conflict");
      assert.strictEqual(yield* reasonOf(409, "request_closed"), "not_waiting");
      assert.strictEqual(yield* reasonOf(404, "request_missing"), "not_waiting");
      assert.strictEqual(yield* reasonOf(409, "goal_superseded"), "not_waiting");
      assert.strictEqual(yield* reasonOf(400, "answer_invalid"), "refused");
    }),
  );

  it.effect(
    "approves and cancels a Goal task and restarts Goal orchestration through the running board",
    () =>
      Effect.gen(function* () {
        const approved = app(200, { type: "Applied", state: {} });
        assert.strictEqual(
          yield* changeRunningBoard(
            approved.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.Approve.make({ goalTaskId: "c9" }),
          ),
          "applied",
        );
        // A running Goal task's cancel waits for the Goal's planner.
        const requested = app(202, { type: "Requested", request: { id: 3 } });
        assert.strictEqual(
          yield* changeRunningBoard(
            requested.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.Cancel.make({ goalTaskId: "c9" }),
          ),
          "requested",
        );
        const restarted = app(200, { restarted: true });
        assert.strictEqual(
          yield* changeRunningBoard(
            restarted.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.RestartOrchestration.make({}),
          ),
          "applied",
        );
        const suspended = app(200, { type: "Applied", state: {} });
        assert.strictEqual(
          yield* changeRunningBoard(
            suspended.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.Suspend.make({ goalTaskId: "c9" }),
          ),
          "applied",
        );
        const resumed = app(200, { type: "Applied", state: {} });
        assert.strictEqual(
          yield* changeRunningBoard(
            resumed.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.Resume.make({ goalTaskId: "c9" }),
          ),
          "applied",
        );
        assert.deepEqual(
          [
            ...approved.asked,
            ...requested.asked,
            ...restarted.asked,
            ...suspended.asked,
            ...resumed.asked,
          ],
          [
            {
              method: "POST",
              url: `${SESSION_URL}/running-board`,
              body: { type: "Approve", goalTaskId: "c9" },
            },
            {
              method: "POST",
              url: `${SESSION_URL}/running-board`,
              body: { type: "Cancel", goalTaskId: "c9" },
            },
            {
              method: "POST",
              url: `${SESSION_URL}/running-board`,
              body: { type: "RestartOrchestration" },
            },
            {
              method: "POST",
              url: `${SESSION_URL}/running-board`,
              body: { type: "Suspend", goalTaskId: "c9" },
            },
            {
              method: "POST",
              url: `${SESSION_URL}/running-board`,
              body: { type: "Resume", goalTaskId: "c9" },
            },
          ],
        );
        const gone = app(409, { error: "goal_task_not_pending" });
        const refused = yield* Effect.flip(
          changeRunningBoard(
            gone.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.Approve.make({ goalTaskId: "c9" }),
          ),
        );
        assert.strictEqual(refused.reason, "not_waiting");
        const alreadySuspended = app(409, { error: "goal_task_suspended" });
        const suspendRefused = yield* Effect.flip(
          changeRunningBoard(
            alreadySuspended.client,
            "http://engine.test",
            "session 1",
            EngineRunningBoardCommand.cases.Suspend.make({ goalTaskId: "c9" }),
          ),
        );
        assert.strictEqual(suspendRefused.reason, "not_waiting");
      }),
  );

  it.effect(
    "reads stageOnly, planStatus, allGoalTasksSuspended, commitSha and starts staged boards",
    () =>
      Effect.gen(function* () {
        const client = reads({
          board: [
            200,
            {
              plan: { version: 2, status: "ready", summary: "Staged plan" },
              goalTasks: [
                {
                  goalTask: {
                    id: "c1",
                    title: "First Goal task",
                    description: "",
                    dependsOn: [],
                    acceptanceCriteria: [],
                    ruleRefs: [],
                    expectedResults: [],
                    status: "done",
                    evidence: [],
                  },
                },
              ],
              expectedResults: [],
              history: [],
              pendingChanges: [],
            },
          ],
          "running-board": [
            200,
            {
              active: true,
              goalInstanceId: "g1",
              allGoalTasksSuspended: true,
              goalTasks: [
                {
                  goalTaskId: "c1",
                  reason: null,
                  failures: 0,
                  commitSha: "fedcba9876543210",
                },
              ],
            },
          ],
          "": [
            200,
            {
              goalState: {
                phase: "planning",
                goal: { statement: "Ship staged work", status: "active" },
                stageOnly: true,
                plan: { status: "ready" },
              },
            },
          ],
        });
        const board = yield* readBoard(client, "http://engine.test", "session-1");
        assert.isTrue(EngineRead.$is("read")(board));
        if (EngineRead.$is("read")(board)) {
          assert.strictEqual(board.value.plan?.status, "ready");
        }
        const runningBoard = yield* readRunningBoard(client, "http://engine.test", "session-1");
        assert.isTrue(EngineRead.$is("read")(runningBoard));
        if (EngineRead.$is("read")(runningBoard)) {
          assert.isTrue(runningBoard.value.allGoalTasksSuspended);
          assert.strictEqual(runningBoard.value.goalTasks[0]?.commitSha, "fedcba9876543210");
        }
        const goalState = yield* readSessionGoalState(client, "http://engine.test", "session-1");
        assert.deepEqual(
          goalState,
          EngineRead.read({
            value: {
              goal: { statement: "Ship staged work", status: "active" },
              stageOnly: true,
              planStatus: "ready",
            },
          }),
        );

        /** The app approves the Plan alike whether its board then runs or could not start. */
        const startWith = (runningBoard: readonly [number, unknown]) =>
          startGoalBoard(
            reads({
              "": [200, { phase: "running", plan: { status: "executing" } }],
              "running-board": runningBoard,
            }),
            "http://engine.test",
            "session-1",
            { goalInstanceId: "g1", specVersion: "draft-7", goalVersion: 1, planVersion: 1 },
          );
        yield* startWith([200, { active: true, goalInstanceId: "g1", goalTasks: [] }]);
        assert.strictEqual(
          (yield* Effect.flip(startWith([500, { error: "board_storage_failed" }]))).reason,
          "unreachable",
        );
        assert.strictEqual(
          (yield* Effect.flip(startWith([404, { error: "session_not_found" }]))).reason,
          "unreachable",
        );
        assert.strictEqual(
          (yield* Effect.flip(startWith([200, { active: true, goalInstanceId: "other" }]))).reason,
          "facts_changed",
        );
        const notStarted = yield* Effect.flip(startWith([200, { active: false }]));
        assert.strictEqual(notStarted.reason, "refused");
        const notReady = yield* Effect.flip(
          startGoalBoard(
            app(409, { error: "plan_not_ready" }).client,
            "http://engine.test",
            "session 1",
            { goalInstanceId: "g1", specVersion: "draft-7", goalVersion: 1, planVersion: 1 },
          ),
        );
        assert.strictEqual(notReady.reason, "not_waiting");
        const impure = yield* Effect.flip(
          startGoalBoard(
            app(409, { error: "spec_impure" }).client,
            "http://engine.test",
            "session 1",
            { goalInstanceId: "g1", specVersion: "draft-7", goalVersion: 1, planVersion: 1 },
          ),
        );
        assert.strictEqual(impure.reason, "domain_impure");
        const outdated = yield* Effect.flip(
          startGoalBoard(
            app(409, { error: "plan_outdated" }).client,
            "http://engine.test",
            "session 1",
            { goalInstanceId: "g1", specVersion: "draft-7", goalVersion: 1, planVersion: 1 },
          ),
        );
        assert.strictEqual(outdated.reason, "facts_changed");
      }),
  );

  it.effect("answers an agent's tool call", () =>
    Effect.gen(function* () {
      const answered = app(200, []);
      yield* answerToolApproval(answered.client, "http://engine.test", "session 1", {
        approvalId: "call 1",
        approved: false,
      });
      assert.deepEqual(answered.asked, [
        {
          method: "POST",
          url: `${SESSION_URL}/approvals/call%201`,
          body: { approved: false },
        },
      ]);
      const late = app(404, { error: "approval_not_pending" });
      const refused = yield* Effect.flip(
        answerToolApproval(late.client, "http://engine.test", "session 1", {
          approvalId: "call 1",
          approved: true,
        }),
      );
      assert.strictEqual(refused.reason, "not_waiting");
    }),
  );

  it.effect("reads open decisions with their choices, and leaves out answered ones", () =>
    Effect.gen(function* () {
      // As the engine answered for a Goal task that failed every attempt.
      const retry = {
        requestId: "d6c68a421581568e79d049bcf2ef5c51",
        sessionId: "session-1",
        goalInstanceId: "ae92f007-a594-4573-a41e-df4e9342685b",
        goalTaskId: "s6",
        kind: { type: "RetryExhausted", attempts: 8 },
        factsSeq: 1,
        factsChanged: false,
        createdAt: 1796539184553,
        state: { type: "Pending" },
      };
      const read = yield* readDecisions(
        reads({
          decisions: [
            200,
            [
              {
                ...retry,
                requestId: "merge",
                goalTaskId: "goal",
                kind: { type: "ProtectedBranchMerge", targetBranch: "main", prAvailable: false },
                createdAt: retry.createdAt + 1,
              },
              retry,
              { ...retry, requestId: "done", state: { type: "Answered" } },
              { ...retry, requestId: "newer", kind: { type: "SomethingNew" } },
            ],
          ],
        }),
        "http://engine.test",
        "session-1",
      );
      assert.deepEqual(
        read,
        EngineRead.read({
          value: [
            {
              requestId: "d6c68a421581568e79d049bcf2ef5c51",
              goalInstanceId: "ae92f007-a594-4573-a41e-df4e9342685b",
              goalTaskId: "s6",
              factsSeq: 1,
              factsChanged: false,
              question: ContextAgentDeveloperDecisionQuestion.cases.RetryExhausted.make({
                attempts: 8,
              }),
              choices: ["requeue", "stop"],
              askedAt: "2026-12-06T06:39:44.553Z",
            },
            {
              requestId: "merge",
              goalInstanceId: "ae92f007-a594-4573-a41e-df4e9342685b",
              goalTaskId: "goal",
              factsSeq: 1,
              factsChanged: false,
              question: ContextAgentDeveloperDecisionQuestion.cases.ProtectedBranchMerge.make({
                targetBranch: "main",
                pullRequestAvailable: false,
              }),
              choices: ["manual_merge"],
              askedAt: "2026-12-06T06:39:44.554Z",
            },
          ],
        }),
      );
    }),
  );

  it.effect("reads agents' tool calls with what each would do, oldest first", () =>
    Effect.gen(function* () {
      const asked = {
        id: "a1",
        requester: { type: "subagent", subagentId: "goal-task-s6-g2", name: "goal-task-s6-g2" },
        toolName: "run_command",
        argumentsJson: JSON.stringify({ command: "pnpm   install\n--offline", timeout: 60 }),
        reason: "Installs packages from the network.",
        askedBy: "review",
        createdAt: Date.UTC(2026, 11, 7, 1),
      };
      const read = yield* readToolApprovals(
        reads({
          approvals: [
            200,
            [
              {
                ...asked,
                id: "a2",
                toolName: "write_file",
                argumentsJson: JSON.stringify({ content: "x" }),
                askedBy: "every_call",
                createdAt: asked.createdAt + 1,
              },
              asked,
            ],
          ],
        }),
        "http://engine.test",
        "session-1",
      );
      assert.deepEqual(
        read,
        EngineRead.read({
          value: [
            {
              id: "a1",
              subagentId: "goal-task-s6-g2",
              toolName: "run_command",
              detail: "pnpm install --offline",
              reason: "Installs packages from the network.",
              askedBy: "review",
              askedAt: "2026-12-07T01:00:00.000Z",
            },
            {
              id: "a2",
              subagentId: "goal-task-s6-g2",
              toolName: "write_file",
              detail: '{"content":"x"}',
              reason: "Installs packages from the network.",
              askedBy: "every_call",
              askedAt: "2026-12-07T01:00:00.001Z",
            },
          ],
        }),
      );
    }),
  );
});
