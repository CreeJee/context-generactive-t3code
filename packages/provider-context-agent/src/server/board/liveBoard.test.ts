import { assert, describe, it } from "@effect/vitest";
import {
  ContextAgentCommand,
  ContextAgentDeveloperDecisionQuestion,
  ContextAgentWikiConflict,
  type ContextAgentGoalBoard,
} from "@t3tools/contracts/contextAgentBoard";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as UrlParams from "effect/http/UrlParams";

import {
  answerDeveloperDecision,
  answerDomainQuestion,
  changeRunningBoard,
  changeWikiOverlay,
  EngineRunningBoardCommand,
} from "./boardCommands.ts";
import { makeContextAgentLiveBoard } from "./liveBoard.ts";
import recordedBoard from "./fixtures/board.json" with { type: "json" };
import recordedRunningBoard from "./fixtures/running-board.json" with { type: "json" };
import recordedSession from "./fixtures/session.json" with { type: "json" };

const SESSION = "session-1";
const target = { engineUrl: "http://engine.test/", sessionId: SESSION };

const agent = (id: string, status: string, board: object | null) => ({
  id,
  name: id,
  status,
  lastRequest: "a long task",
  lastAnswer: null,
  error: null,
  createdAt: Date.UTC(2026, 11, 6, 10),
  updatedAt: Date.UTC(2026, 11, 6, 11),
  board,
});
const goalTaskAgent = (status: string) =>
  agent("goal-task-c1-g1", status, {
    goalInstanceId: "goal-1",
    goalTaskId: "c1",
    role: "goal_task",
  });

/** A Plan step as the board reads it, with the fields a Goal task always has. */
const planGoalTask = (goalTask: {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly suspended?: object;
  readonly approval?: object;
}) => ({
  description: "",
  dependsOn: [],
  acceptanceCriteria: [],
  ruleRefs: [],
  expectedResults: [],
  evidence: [],
  ...goalTask,
});

const NO_CHANGES = { added: [], modified: [], removed: [] };
/** The app's account of an Overlay that changes nothing. */
const NO_WIKI_CHANGES = {
  domainPages: NO_CHANGES,
  domainRules: NO_CHANGES,
  knowledgeArticles: NO_CHANGES,
  adrs: { ...NO_CHANGES, superseded: [] },
  vocabularyEntries: NO_CHANGES,
};

const goalArtifact = (statement: string, status = "active") => ({
  version: 1,
  statement,
  expectedResults: [],
  constraints: [],
  nonGoals: [],
  assumptions: [],
  openQuestions: [],
  status,
  updatedAt: "2026-12-06T10:00:00.000Z",
});

/** The board part the default app answers: one Goal task in progress, the Goal running. */
const parserBoard: ContextAgentGoalBoard = {
  goal: { statement: "Ship the parser", status: "active" },
  running: true,
  paused: false,
  orchestration: "healthy",
  plannerStalled: false,
  allGoalTasksSuspended: false,
  unverifiedCount: 0,
  stageOnly: false,
  planStatus: "executing",
  targetBranch: null,
  merge: null,
  expectedResults: [],
  goalTasks: [
    {
      id: "c1",
      number: 1,
      title: "Write the parser",
      status: "in_progress",
      suspended: false,
      approval: null,
      commitSha: null,
      expectedResults: [],
      dependsOn: [],
      failures: 0,
      pendingReason: null,
    },
  ],
};

const taskMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", content: "Goal task c1: Write the parser" }],
};
/** A step of the agent: its words, a tool call that returned and one that failed. */
const stepMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "thinking", content: "Which file first?" },
    { type: "text", content: "Reading the grammar." },
    { type: "tool-call", id: "t1", name: "read_file", arguments: "{}", state: "complete" },
    { type: "tool-result", toolCallId: "t1", content: "grammar", state: "complete" },
    { type: "tool-call", id: "t2", name: "run_command", arguments: "{}", state: "complete" },
    { type: "tool-result", toolCallId: "t2", content: "exit 1", state: "error" },
  ],
};

interface EventStream {
  readonly send: (frame: string) => void;
  readonly end: () => void;
  /** Drops the connection as a network failure would. */
  readonly drop: () => void;
  readonly cancelled: Deferred.Deferred<void>;
  /** The offset the reader asked to read after. */
  readonly after: string | null;
}

/** An app with one conversation; each read is counted, each event stream handed to the test. */
const makeEngine = Effect.gen(function* () {
  const state = {
    agents: [goalTaskAgent("running"), agent("helper", "completed", null)] as ReadonlyArray<object>,
    known: true,
    /** The Goal task agent's conversation, as its transcript page answers it. */
    messages: [taskMessage] as ReadonlyArray<object>,
    /** The Goal task agent's run still going; left out, the app answers as one older than runs. */
    activeRun: undefined as { readonly runId: string } | null | undefined,
    /** What the board, running board and conversation reads answer. */
    board: {
      plan: { version: 1, status: "executing", summary: "Parse it" },
      goalTasks: [
        { goalTask: planGoalTask({ id: "c1", title: "Write the parser", status: "in_progress" }) },
      ],
      expectedResults: [],
      history: [],
      pendingChanges: [],
    } as object,
    runningBoard: { active: true, goalInstanceId: "goal-1", goalTasks: [] } as object,
    session: { goalState: { phase: "running", goal: goalArtifact("Ship the parser") } } as object,
    /** Left out, the app answers as one older than decisions and approvals on the board. */
    decisions: undefined as ReadonlyArray<object> | undefined,
    approvals: undefined as ReadonlyArray<object> | undefined,
    wiki: undefined as object | null | undefined,
    questions: undefined as object | null | undefined,
    briefing: undefined as object | null | undefined,
  };
  const reads = yield* Ref.make<Record<string, number>>({});
  const streams = yield* Queue.unbounded<EventStream>();
  const runStreams = yield* Queue.unbounded<EventStream>();
  const encoder = new TextEncoder();
  /** An SSE response whose frames the test sends, handed over on `queue`. */
  const eventStream = (
    request: HttpClientRequest.HttpClientRequest,
    queue: Queue.Queue<EventStream>,
  ) =>
    Effect.gen(function* () {
      const cancelled = Deferred.makeUnsafe<void>();
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      const body = new ReadableStream<Uint8Array>({
        start: (opened) => {
          controller = opened;
        },
        cancel: () => {
          Deferred.doneUnsafe(cancelled, Exit.void);
        },
      });
      yield* Queue.offer(queue, {
        send: (frame) => controller?.enqueue(encoder.encode(frame)),
        end: () => controller?.close(),
        drop: () => controller?.error(new Error("connection dropped")),
        cancelled,
        after: Option.getOrNull(UrlParams.getFirst(request.urlParams, "after")),
      });
      return HttpClientResponse.fromWeb(request, new Response(body, { status: 200 }));
    });
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      // The conversation's own read is counted as `session`.
      const path =
        new URL(request.url).pathname.replace(`/api/sessions/${SESSION}`, "").slice(1) || "session";
      yield* Ref.update(reads, (counts) => ({ ...counts, [path]: (counts[path] ?? 0) + 1 }));
      if (path === "events") return yield* eventStream(request, streams);
      if (path === "subagents/goal-task-c1-g1/runs/run-1/events") {
        return yield* eventStream(request, runStreams);
      }
      const answer = (body: object, status = 200) =>
        HttpClientResponse.fromWeb(request, Response.json(body, { status }));
      if (!state.known) return answer({ error: "session_not_found" }, 404);
      const goalResource = (value: object | null | undefined) =>
        value === undefined
          ? answer({ error: "not_found" }, 404)
          : value === null
            ? answer({ error: "goal_missing" }, 409)
            : answer(value);
      return Match.value(path).pipe(
        Match.when("subagents/status", () => answer(state.agents)),
        Match.when("session", () => answer(state.session)),
        Match.when("running-board", () => answer(state.runningBoard)),
        Match.when("board", () => answer(state.board)),
        Match.when("decisions", () =>
          state.decisions === undefined
            ? answer({ error: "not_found" }, 404)
            : answer(state.decisions),
        ),
        Match.when("approvals", () =>
          state.approvals === undefined
            ? answer({ error: "not_found" }, 404)
            : answer(state.approvals),
        ),
        Match.when("wiki", () => goalResource(state.wiki)),
        Match.when("questions", () => goalResource(state.questions)),
        Match.when("briefing", () => goalResource(state.briefing)),
        Match.when("subagents/goal-task-c1-g1", () =>
          answer({
            subagent: state.agents[0],
            messages: state.messages,
            older: state.messages.length > 2 ? "cursor" : null,
            ...(state.activeRun === undefined ? {} : { activeRun: state.activeRun }),
          }),
        ),
        Match.when("subagents/no-such-agent", () => answer({ error: "subagent_not_found" }, 404)),
        Match.orElse(() => answer({ error: "not_found" }, 404)),
      );
    }),
  );
  return { state, reads, streams, runStreams, client };
});

const ready = 'event: ready\ndata: {"revision":1}\n\n';
const changed = (topic: string) =>
  `event: changed\ndata: {"scope":"session","projectId":"p","sessionId":"${SESSION}","topic":"${topic}","revision":2}\n\n`;

/** A viewer whose snapshots arrive on a queue until its scope closes. */
const watch = <A>(subscribe: Stream.Stream<A>, scope: Scope.Scope) =>
  Effect.gen(function* () {
    const seen = yield* Queue.unbounded<A>();
    yield* subscribe.pipe(
      Stream.runForEach((update) => Queue.offer(seen, update)),
      Effect.forkIn(scope),
    );
    return seen;
  });

const options = { debounce: 0, reconnectDelay: 0, idleTimeToLive: 0, runFlushEvery: 5 };

/** One event of a followed run, as the app's run log streams it. */
const runEvent = (seq: number, event: object) =>
  `id: memory:v1:run-1:${seq}\nevent: message\ndata: ${JSON.stringify(event)}\n\n`;

/** Takes snapshots until one passes `check`; a burst of events may show in fewer snapshots. */
const takeUntil = <A>(seen: Queue.Queue<A>, check: (update: A) => boolean): Effect.Effect<A> =>
  Effect.gen(function* () {
    const update = yield* Queue.take(seen);
    if (check(update)) return update;
    return yield* takeUntil(seen, check);
  });

describe("context-agent board feed", () => {
  it.effect("does not carry a previous spec or start approval through a partial Goal change", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const seen = yield* watch(feeds.subscribe(target), scope);
      const stream = yield* Queue.take(engine.streams);
      const staged = (goalInstanceId: string) => ({
        goalInstanceId,
        phase: "planning",
        stageOnly: true,
        goal: { statement: goalInstanceId, status: "active" },
        plan: { version: 1, status: "ready", summary: "Review" },
        approval: { goalInstanceId, goalVersion: 1, planVersion: 1, specVersion: "first" },
        goalTasks: [],
        expectedResults: [],
      });
      const spec = {
        goalInstanceId: "goal-1",
        specVersion: "first",
        overlayStatus: "draft",
        view: { domainPages: [], knowledgeArticles: [], adrs: [], vocabularyEntries: [] },
        diff: NO_WIKI_CHANGES,
        conflicts: [],
      };
      engine.state.runningBoard = { active: false };
      engine.state.board = staged("goal-1");
      engine.state.wiki = spec;
      stream.send(ready);
      assert.strictEqual((yield* Queue.take(seen))?.wiki?.approval?.goalInstanceId, "goal-1");
      engine.state.board = staged("goal-2");
      engine.state.wiki = undefined;
      stream.send(changed("run-state"));
      const next = yield* Queue.take(seen);
      assert.strictEqual(next?.goalInstanceId, "goal-2");
      assert.strictEqual(next?.board?.goal?.statement, "goal-2");
      assert.isUndefined(next?.wiki);
      assert.isUndefined(next?.board?.approval);
      engine.state.wiki = { ...spec, goalInstanceId: "goal-2", specVersion: "newer" };
      stream.send(changed("run-state"));
      const mismatch = yield* Queue.take(seen);
      assert.isUndefined(mismatch?.wiki?.approval);
      assert.isUndefined(mismatch?.board?.approval);
      engine.state.board = {
        ...staged("goal-2"),
        goal: { statement: "Updated", status: "active" },
        goalTasks: [{ goalTask: { id: "incomplete" } }],
      };
      engine.state.wiki = { ...spec, goalInstanceId: "goal-2" };
      stream.send(changed("run-state"));
      assert.isUndefined((yield* Queue.take(seen))?.board?.approval);
      engine.state.board = staged("goal-2");
      engine.state.decisions = [
        {
          requestId: "decision",
          sessionId: SESSION,
          goalInstanceId: "goal-2",
          goalTaskId: "@goal",
          kind: {
            type: "GoalMergeReview",
            specVersion: "first",
            targetBranch: "main",
            protectedBranch: false,
            prAvailable: false,
            domainChanges: 1,
            adrChanges: 0,
            vocabularyChanges: 0,
            unansweredDefaults: 0,
            assumptions: 0,
          },
          factsSeq: 1,
          factsChanged: false,
          createdAt: 0,
          state: { type: "Pending" },
        },
      ];
      engine.state.briefing = {
        goalInstanceId: "goal-2",
        specVersion: "first",
        overlayStatus: "approved",
        wikiDiff: { summaryMarkdown: "Summary" },
        assumptions: [],
        canRelease: true,
      };
      engine.state.questions = {
        goalInstanceId: "goal-2",
        specVersion: "first",
        questions: [],
        bundles: [],
        allCopyText: "",
        reconcilingCount: 0,
      };
      stream.send(changed("run-state"));
      assert.deepEqual((yield* Queue.take(seen))?.decisions?.[0]?.choices, ["merge", "rework"]);
      engine.state.questions = { ...engine.state.questions, specVersion: "earlier" };
      stream.send(changed("run-state"));
      assert.deepEqual((yield* Queue.take(seen))?.decisions?.[0]?.choices, []);
      engine.state.board = {};
      stream.send(changed("run-state"));
      const missing = yield* Queue.take(seen);
      assert.strictEqual(missing?.goalInstanceId, null);
      assert.isUndefined(missing?.wiki);
      yield* Scope.close(scope, Exit.void);
    }).pipe(Effect.scoped),
  );
  it.effect("shares one stream and refetches only what each change touches", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const first = yield* watch(feeds.subscribe(target), scope);
      const second = yield* watch(feeds.subscribe(target), scope);
      const stream = yield* Queue.take(engine.streams);
      stream.send(ready);

      const opened = yield* Queue.take(first);
      assert.deepEqual(opened, {
        sessionId: SESSION,
        goalInstanceId: "goal-1",
        agents: [
          {
            id: "goal-task-c1-g1",
            name: "goal-task-c1-g1",
            role: "goal_task",
            goalTaskId: "c1",
            goalTaskTitle: "Write the parser",
            status: "running",
            startedAt: "2026-12-06T10:00:00.000Z",
            endedAt: null,
          },
        ],
        board: parserBoard,
      });
      assert.deepEqual(yield* Queue.take(second), opened);

      engine.state.agents = [goalTaskAgent("completed")];
      stream.send(changed("subagents"));
      assert.strictEqual(
        (yield* Queue.take(first))?.agents[0]?.endedAt,
        "2026-12-06T11:00:00.000Z",
      );

      // The board's own change reads the same snapshot, which no viewer is sent again.
      stream.send(changed("run-state"));
      stream.send(changed("subagent-approval-requests"));
      engine.state.agents = [goalTaskAgent("failed")];
      stream.send(changed("subagents"));
      assert.strictEqual((yield* Queue.take(first))?.agents[0]?.status, "failed");
      assert.deepEqual(yield* Ref.get(engine.reads), {
        events: 1,
        "subagents/status": 3,
        "running-board": 2,
        board: 2,
        session: 2,
        decisions: 2,
        approvals: 2,
        wiki: 2,
        questions: 2,
        briefing: 2,
      });
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect("reads everything again after reconnecting, and ends when its viewers leave", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const firstViewer = yield* Scope.make();
      const secondViewer = yield* Scope.make();
      const seen = yield* watch(feeds.subscribe(target), firstViewer);
      const staying = yield* watch(feeds.subscribe(target), secondViewer);
      const stream = yield* Queue.take(engine.streams);
      stream.send(ready);
      yield* Queue.take(seen);
      yield* Queue.take(staying);

      engine.state.agents = [goalTaskAgent("completed")];
      stream.end();
      const reconnected = yield* Queue.take(engine.streams);
      reconnected.send(ready);
      assert.strictEqual((yield* Queue.take(seen))?.agents[0]?.status, "completed");
      assert.strictEqual((yield* Queue.take(staying))?.agents[0]?.status, "completed");
      assert.deepEqual(yield* Ref.get(engine.reads), {
        events: 2,
        "subagents/status": 2,
        "running-board": 2,
        board: 2,
        session: 2,
        decisions: 2,
        approvals: 2,
        wiki: 2,
        questions: 2,
        briefing: 2,
      });

      // One viewer leaving keeps the stream for the other.
      yield* Scope.close(firstViewer, Exit.void);
      engine.state.agents = [goalTaskAgent("failed")];
      reconnected.send(changed("subagents"));
      assert.strictEqual((yield* Queue.take(staying))?.agents[0]?.status, "failed");
      yield* Scope.close(secondViewer, Exit.void);
      yield* Deferred.await(reconnected.cancelled);
    }),
  );

  it.effect("follows one agent's conversation on the board's stream as it saves steps", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const board = yield* watch(feeds.subscribe(target), scope);
      const stream = yield* Queue.take(engine.streams);
      stream.send(ready);
      yield* Queue.take(board);

      // The stream was open before this view: it reads at once, on the same stream.
      const opened = yield* watch(
        feeds.subscribeAgent({ ...target, subagentId: "goal-task-c1-g1", limit: 50 }),
        scope,
      );
      const first = yield* Queue.take(opened);
      assert.deepEqual(first, {
        sessionId: SESSION,
        agent: {
          id: "goal-task-c1-g1",
          name: "goal-task-c1-g1",
          role: "goal_task",
          goalTaskId: "c1",
          goalTaskTitle: "Write the parser",
          status: "running",
          startedAt: "2026-12-06T10:00:00.000Z",
          endedAt: null,
        },
        messages: [{ id: "u1", role: "user", text: "Goal task c1: Write the parser", tools: [] }],
        hasOlder: false,
      });

      // A saved step rereads the conversation only; the board's list is not read again.
      engine.state.messages = [taskMessage, stepMessage, taskMessage];
      stream.send(changed("subagent-progress"));
      const stepped = yield* Queue.take(opened);
      assert.deepEqual(stepped?.messages[1], {
        id: "a1",
        role: "assistant",
        text: "Reading the grammar.",
        tools: [
          { id: "t1", name: "read_file", state: "done" },
          { id: "t2", name: "run_command", state: "failed" },
        ],
      });
      assert.isTrue(stepped?.hasOlder);
      assert.deepEqual(yield* Ref.get(engine.reads), {
        events: 1,
        "subagents/status": 1,
        "running-board": 1,
        board: 2,
        session: 1,
        decisions: 1,
        approvals: 1,
        wiki: 1,
        questions: 1,
        briefing: 1,
        "subagents/goal-task-c1-g1": 2,
      });
      yield* Scope.close(scope, Exit.void);
    }),
  );

  // On the real clock: a followed run's events gather for a moment before its view goes out.
  it.live("follows an agent's running run, so a step shows before it is saved", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      engine.state.activeRun = { runId: "run-1" };
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const opened = yield* watch(
        feeds.subscribeAgent({ ...target, subagentId: "goal-task-c1-g1", limit: 50 }),
        scope,
      );
      const stream = yield* Queue.take(engine.streams);
      stream.send(ready);
      assert.deepEqual((yield* Queue.take(opened))?.messages, [
        { id: "u1", role: "user", text: "Goal task c1: Write the parser", tools: [] },
      ]);

      // The run is read from its start; its step shows with its call running.
      const run = yield* Queue.take(engine.runStreams);
      assert.strictEqual(run.after, "-1");
      run.send(
        runEvent(1, { type: "CUSTOM", name: "run.accepted", value: {} }) +
          runEvent(2, { type: "TEXT_MESSAGE_START", messageId: "a2", role: "assistant" }) +
          runEvent(3, { type: "TEXT_MESSAGE_CONTENT", messageId: "a2", delta: "Running " }) +
          runEvent(4, { type: "TEXT_MESSAGE_CONTENT", messageId: "a2", delta: "the tests." }) +
          runEvent(5, {
            type: "TOOL_CALL_START",
            toolCallId: "t3",
            toolCallName: "run_command",
            parentMessageId: "a2",
          }),
      );
      const running = yield* takeUntil(opened, (update) => update?.messages[1]?.tools.length === 1);
      assert.deepEqual(running?.messages[1], {
        id: "a2",
        role: "assistant",
        text: "Running the tests.",
        tools: [{ id: "t3", name: "run_command", state: "running" }],
      });

      // A dropped connection reads on after the last event it read.
      run.drop();
      const again = yield* Queue.take(engine.runStreams);
      assert.strictEqual(again.after, "memory:v1:run-1:5");
      again.send(
        runEvent(6, {
          type: "TOOL_CALL_RESULT",
          messageId: "r1",
          toolCallId: "t3",
          content: JSON.stringify({ error: "exit_code", cause: "Failed", detail: "exit 1" }),
          role: "tool",
        }),
      );
      const failed = yield* takeUntil(
        opened,
        (update) => update?.messages[1]?.tools[0]?.state === "failed",
      );
      assert.lengthOf(failed?.messages ?? [], 2);

      // Saved, the step is the app's message under the same id, not a second one.
      engine.state.messages = [
        taskMessage,
        {
          id: "a2",
          role: "assistant",
          parts: [
            { type: "text", content: "Ran the tests." },
            { type: "tool-call", id: "t3", name: "run_command", arguments: "{}", state: "error" },
            { type: "tool-result", toolCallId: "t3", content: "exit 1", state: "error" },
          ],
        },
      ];
      engine.state.activeRun = null;
      again.end();
      stream.send(changed("subagents"));
      const saved = yield* takeUntil(
        opened,
        (update) => update?.messages[1]?.text === "Ran the tests.",
      );
      assert.deepEqual(saved?.messages.slice(1), [
        {
          id: "a2",
          role: "assistant",
          text: "Ran the tests.",
          tools: [{ id: "t3", name: "run_command", state: "failed" }],
        },
      ]);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect(
    "shows the Goal tasks' decisions and the Goal's agents' calls, each read on its topic",
    () =>
      Effect.gen(function* () {
        const engine = yield* makeEngine;
        const decision = (factsSeq: number) => ({
          requestId: "r1",
          sessionId: SESSION,
          goalInstanceId: "goal-1",
          goalTaskId: "c1",
          kind: { type: "IntegrationConflict", files: ["src/parser.ts"] },
          factsSeq,
          factsChanged: factsSeq > 1,
          createdAt: Date.UTC(2026, 11, 6, 12),
          state: { type: "Pending" },
        });
        const call = (id: string, subagentId: string) => ({
          id,
          requester: { type: "subagent", subagentId, name: subagentId },
          toolName: "run_command",
          argumentsJson: JSON.stringify({ command: "rm -rf dist" }),
          reason: "Deletes files.",
          askedBy: "review",
          createdAt: Date.UTC(2026, 11, 6, 12),
        });
        engine.state.decisions = [decision(1)];
        // The helper is a chat's subagent: the prompt that runs it asks for its calls.
        engine.state.approvals = [call("a1", "goal-task-c1-g1"), call("a2", "helper")];
        const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
        // Nobody views the board yet: there is nothing to read again.
        yield* feeds.refreshDecisions(target);
        assert.deepEqual(yield* Ref.get(engine.reads), {});

        const scope = yield* Scope.make();
        const seen = yield* watch(feeds.subscribe(target), scope);
        const stream = yield* Queue.take(engine.streams);
        stream.send(ready);
        const opened = yield* Queue.take(seen);
        assert.deepEqual(opened?.decisions, [
          {
            requestId: "r1",
            goalInstanceId: "goal-1",
            goalTaskId: "c1",
            factsSeq: 1,
            factsChanged: false,
            question: ContextAgentDeveloperDecisionQuestion.cases.IntegrationConflict.make({
              files: ["src/parser.ts"],
            }),
            choices: ["resolved", "rework", "stop"],
            askedAt: "2026-12-06T12:00:00.000Z",
          },
        ]);
        assert.deepEqual(opened?.approvals, [
          {
            id: "a1",
            subagentId: "goal-task-c1-g1",
            toolName: "run_command",
            detail: "rm -rf dist",
            reason: "Deletes files.",
            askedBy: "review",
            askedAt: "2026-12-06T12:00:00.000Z",
          },
        ]);

        engine.state.approvals = [];
        stream.send(changed("subagent-approval-requests"));
        assert.deepEqual((yield* Queue.take(seen))?.approvals, []);

        // An answer refused for older facts reads the decisions again, outside any change.
        engine.state.decisions = [decision(2)];
        yield* feeds.refreshDecisions(target);
        assert.strictEqual((yield* Queue.take(seen))?.decisions?.[0]?.factsSeq, 2);
        assert.deepEqual(yield* Ref.get(engine.reads), {
          events: 1,
          "subagents/status": 1,
          "running-board": 1,
          board: 1,
          session: 1,
          decisions: 2,
          approvals: 2,
          wiki: 1,
          questions: 1,
          briefing: 1,
        });
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect("names an agent's Goal task as the app's status list does, before the Plan's", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      // An earlier Goal's agent shares the Goal task id c1 with the current Plan's Goal task.
      engine.state.agents = [
        agent("goal-task-c1-g1", "running", {
          goalInstanceId: "goal-1",
          goalTaskId: "c1",
          role: "goal_task",
          goalTaskTitle: "Named by the app",
        }),
        agent("goal-task-c1-g0", "completed", {
          goalInstanceId: "goal-1",
          goalTaskId: "c1",
          role: "goal_task",
          goalTaskTitle: null,
        }),
      ];
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const seen = yield* watch(feeds.subscribe(target), scope);
      (yield* Queue.take(engine.streams)).send(ready);
      const opened = yield* Queue.take(seen);
      assert.deepEqual(
        opened?.agents.map((shown) => [shown.id, shown.goalTaskTitle]),
        [
          ["goal-task-c1-g1", "Named by the app"],
          ["goal-task-c1-g0", null],
        ],
      );
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect("answers null for an agent the app does not have", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const seen = yield* watch(
        feeds.subscribeAgent({ ...target, subagentId: "no-such-agent", limit: 50 }),
        scope,
      );
      (yield* Queue.take(engine.streams)).send(ready);
      assert.isNull(yield* Queue.take(seen));
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect("builds the Goal board from the app's recorded board, running board and Goal", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      engine.state.board = recordedBoard;
      engine.state.runningBoard = recordedRunningBoard;
      engine.state.session = recordedSession;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const seen = yield* watch(feeds.subscribe(target), scope);
      (yield* Queue.take(engine.streams)).send(ready);
      const board = (yield* Queue.take(seen))?.board;
      if (board == null) return assert.fail("the board was not read");

      assert.strictEqual(board.goal?.status, "active");
      assert.match(board.goal?.statement ?? "", /^shadcn→ui-sdk 전환 2단계/);
      assert.deepEqual(
        {
          running: board.running,
          paused: board.paused,
          orchestration: board.orchestration,
          plannerStalled: board.plannerStalled,
          targetBranch: board.targetBranch,
          merge: board.merge,
        },
        {
          running: true,
          paused: false,
          orchestration: "healthy",
          plannerStalled: false,
          targetBranch: "main",
          merge: null,
        },
      );
      assert.deepEqual(
        board.expectedResults.map(({ id, state, summary }) => [id, state, summary]),
        [
          ["o1", "in_progress", null],
          ["o2", "in_progress", null],
          ["o3", "in_progress", null],
          ["o4", "in_progress", null],
        ],
      );
      // Numbers are the Plan's order, as the engine's `/board` command counts them.
      assert.deepEqual(
        board.goalTasks.map((goalTask) => [
          goalTask.number,
          goalTask.id,
          goalTask.status,
          goalTask.failures,
        ]),
        [
          [1, "goal-task-field-tests", "done", 0],
          [2, "s0", "done", 0],
          [3, "s1", "done", 0],
          [4, "s3", "done", 0],
          [5, "s5", "done", 0],
          [6, "s6", "developer_decision", 3],
          [7, "s7", "backlog", 0],
          [8, "goal-task-c0a6b45c", "done", 0],
          [9, "goal-task-e9d863fc", "done", 0],
          [10, "goal-task-31f77b2a", "done", 0],
          [11, "goal-task-8b19f9c6", "done", 0],
          [12, "goal-task-1cd9f793", "done", 0],
          [13, "sheet-redo", "done", 0],
          [14, "s10", "done", 0],
        ],
      );
      assert.deepEqual(board.goalTasks[5], {
        id: "s6",
        number: 6,
        title: "커맨드·콤보 교체 — command(cmdk 제거)·combobox",
        status: "developer_decision",
        suspended: false,
        approval: null,
        commitSha: null,
        expectedResults: ["o1", "o2", "o3", "o4"],
        dependsOn: ["s0", "s1", "goal-task-8b19f9c6", "goal-task-1cd9f793", "sheet-redo"],
        failures: 3,
        pendingReason: { reason: "repeated_failure", failure: "agent", note: null },
      });
      // The verifier's own words come along, cut short.
      const regressed = board.goalTasks[2]?.pendingReason;
      assert.strictEqual(regressed?.reason, "upstream_regressed");
      assert.match(
        regressed?.note ?? "",
        /^Two things must be fixed in the Goal task's own files\./,
      );
      assert.strictEqual(regressed?.note?.length, 800);
      assert.isTrue(regressed?.note?.endsWith("…"));
      // The Goal tasks' long tasks stay behind: the snapshot is under a third of what the app answered.
      assert.isBelow(JSON.stringify(board).length, JSON.stringify(recordedBoard).length / 3);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect(
    "reads suspended Goal tasks, approvals, the merge and a stopped orchestration, and skips unknown Goal tasks",
    () =>
      Effect.gen(function* () {
        const engine = yield* makeEngine;
        engine.state.board = {
          plan: { version: 3, status: "executing", summary: "Parse it" },
          goalTasks: [
            {
              goalTask: planGoalTask({
                id: "a",
                title: "Write the lexer",
                status: "backlog",
                suspended: { by: { type: "User" }, at: "2026-12-06T10:00:00.000Z" },
              }),
            },
            { goalTask: planGoalTask({ id: "b", title: "A newer column", status: "archived" }) },
            { goalTask: null },
            {
              goalTask: planGoalTask({
                id: "c",
                title: "Rewrite billing",
                status: "backlog",
                approval: {
                  requestedBy: { type: "Run", runId: "run-1" },
                  at: "2026-12-06T10:00:00.000Z",
                  review: { decision: "block", reason: "It touches billing." },
                },
              }),
            },
          ],
          expectedResults: [
            { id: "O1", text: "The parser ships", status: { type: "Met", summary: "Tests pass." } },
            { id: "O2", text: "A newer state", status: { type: "Reverifying" } },
          ],
          history: [],
          pendingChanges: [],
        };
        engine.state.runningBoard = {
          active: true,
          goalInstanceId: "goal-1",
          mode: "worktree",
          goalChange: null,
          goalTasks: [
            {
              goalTaskId: "a",
              status: "backlog",
              reason: { type: "MergeConflict", files: ["src/lexer.ts", "src/token.ts"] },
              failures: 1,
              replans: 0,
              conflictRounds: 1,
            },
          ],
          mergeSettings: {
            targetBranch: "main",
            dependsOn: [],
            waitingOn: [],
            merge: { type: "PullRequestCreated", url: "https://forge.test/pr/7" },
            upstreamPending: false,
            otherGoals: [],
          },
          orchestration: { type: "Exhausted", error: "BoardStorageFailed" },
          plannerStalled: true,
          goalPaused: true,
          unjudgedExpectedResults: [],
        };
        const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
        const scope = yield* Scope.make();
        const seen = yield* watch(feeds.subscribe(target), scope);
        (yield* Queue.take(engine.streams)).send(ready);
        const board = (yield* Queue.take(seen))?.board;

        assert.deepEqual(board?.goalTasks, [
          {
            id: "a",
            number: 1,
            title: "Write the lexer",
            status: "backlog",
            suspended: true,
            approval: null,
            commitSha: null,
            expectedResults: [],
            dependsOn: [],
            failures: 1,
            pendingReason: {
              reason: "merge_conflict",
              failure: null,
              note: "src/lexer.ts, src/token.ts",
            },
          },
          {
            id: "c",
            number: 4,
            title: "Rewrite billing",
            status: "backlog",
            suspended: false,
            approval: { review: { decision: "block", reason: "It touches billing." } },
            commitSha: null,
            expectedResults: [],
            dependsOn: [],
            failures: 0,
            pendingReason: null,
          },
        ]);
        assert.deepEqual(board?.expectedResults, [
          { id: "O1", text: "The parser ships", state: "met", summary: "Tests pass." },
        ]);
        assert.deepEqual(board?.merge, {
          state: "pull_request_created",
          url: "https://forge.test/pr/7",
          note: null,
        });
        assert.strictEqual(board?.orchestration, "stopped");
        assert.isTrue(board?.paused);
        assert.isTrue(board?.plannerStalled);
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect(
    "has no board in Chat mode without a Plan, and none running without an orchestration",
    () =>
      Effect.gen(function* () {
        const engine = yield* makeEngine;
        engine.state.board = {
          plan: null,
          goalTasks: [],
          expectedResults: [],
          history: [],
          pendingChanges: [],
        };
        engine.state.runningBoard = { active: false };
        engine.state.session = { goalState: { phase: "chat", goal: goalArtifact("Old Goal") } };
        const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
        const scope = yield* Scope.make();
        const seen = yield* watch(feeds.subscribe(target), scope);
        const stream = yield* Queue.take(engine.streams);
        stream.send(ready);
        assert.isNull((yield* Queue.take(seen))?.board);

        // A Goal being shaped has a board before it has Goal tasks.
        engine.state.session = { goalState: { phase: "shaping", goal: goalArtifact("New Goal") } };
        stream.send(changed("run-state"));
        assert.deepEqual((yield* Queue.take(seen))?.board, {
          goal: { statement: "New Goal", status: "active" },
          running: false,
          paused: false,
          orchestration: "healthy",
          plannerStalled: false,
          allGoalTasksSuspended: false,
          unverifiedCount: 0,
          stageOnly: false,
          planStatus: null,
          targetBranch: null,
          merge: null,
          expectedResults: [],
          goalTasks: [],
        });
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect(
    "projects stageOnly, planStatus, allGoalTasksSuspended and Goal task commitSha onto the board",
    () =>
      Effect.gen(function* () {
        const engine = yield* makeEngine;
        engine.state.board = {
          plan: { version: 2, status: "ready", summary: "Staged plan" },
          goalTasks: [
            {
              goalTask: planGoalTask({
                id: "c1",
                title: "Write the parser",
                status: "done",
              }),
            },
          ],
          expectedResults: [],
          history: [],
          pendingChanges: [],
        };
        engine.state.runningBoard = {
          active: true,
          goalInstanceId: "goal-1",
          allGoalTasksSuspended: true,
          unjudgedGoalTasks: [
            { goalTaskId: "c1", failure: { type: "NoVerdict" }, needsUser: false },
          ],
          unjudgedExpectedResults: [
            { expectedResultId: "o1", failure: { type: "NoVerdict" }, needsUser: false },
          ],
          unjudgedGoal: { failure: { type: "NoVerdict" }, needsUser: false },
          goalTasks: [
            { goalTaskId: "c1", failures: 0, reason: null, commitSha: "abcdef1234567890" },
          ],
        };
        engine.state.session = {
          goalState: {
            phase: "planning",
            goal: goalArtifact("Ship staged work"),
            stageOnly: true,
            plan: { status: "ready" },
          },
        };
        const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
        const scope = yield* Scope.make();
        const seen = yield* watch(feeds.subscribe(target), scope);
        (yield* Queue.take(engine.streams)).send(ready);
        const board = (yield* Queue.take(seen))?.board;
        assert.strictEqual(board?.stageOnly, true);
        assert.strictEqual(board?.planStatus, "ready");
        assert.strictEqual(board?.allGoalTasksSuspended, true);
        assert.strictEqual(board?.unverifiedCount, 3);
        assert.strictEqual(board?.goalTasks[0]?.commitSha, "abcdef1234567890");
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect("answers null once the app does not know the conversation", () =>
    Effect.gen(function* () {
      const engine = yield* makeEngine;
      engine.state.known = false;
      const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
      const scope = yield* Scope.make();
      const seen = yield* watch(feeds.subscribe(target), scope);
      (yield* Queue.take(engine.streams)).send(ready);
      assert.isNull(yield* Queue.take(seen));
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect(
    "decodes wiki, questions, briefing, factory decisions and pending reasons, and clears on goal_missing",
    () =>
      Effect.gen(function* () {
        const engine = yield* makeEngine;
        engine.state.board = {
          plan: { version: 1, status: "executing", summary: "Parse it" },
          goalTasks: [
            {
              goalTask: planGoalTask({
                id: "c1",
                title: "Write the parser",
                status: "in_progress",
              }),
            },
            { goalTask: planGoalTask({ id: "c2", title: "Confirm format", status: "blocked" }) },
          ],
          expectedResults: [],
          history: [],
          pendingChanges: [],
        };
        engine.state.runningBoard = {
          active: true,
          goalInstanceId: "goal-1",
          mode: "worktree",
          goalChange: null,
          goalTasks: [
            {
              goalTaskId: "c1",
              status: "blocked",
              reason: {
                type: "DecisionRequested",
                reason: { type: "TooLarge", note: "Split parser from lexer" },
              },
              failures: 0,
              replans: 0,
              conflictRounds: 0,
            },
            {
              goalTaskId: "c2",
              status: "blocked",
              reason: { type: "QuestionReconciling", questionIds: ["q1", "q2"] },
              failures: 0,
              replans: 0,
              conflictRounds: 0,
            },
          ],
          mergeSettings: null,
          orchestration: { type: "Healthy" },
          plannerStalled: false,
          goalPaused: false,
          unjudgedExpectedResults: [],
        };
        engine.state.decisions = [
          {
            requestId: "r-spec",
            sessionId: SESSION,
            goalInstanceId: "goal-1",
            goalTaskId: "@goal",
            kind: {
              type: "SpecVerificationRejected",
              verification: "wiki_rule",
              rejections: 2,
              specSummary: "Parser exports parse(input)",
              extractedSignature: "export function parse(s: string): void",
              rejectionReason: "Missing AST return type",
            },
            factsSeq: 1,
            factsChanged: false,
            createdAt: Date.UTC(2026, 11, 6, 12),
            state: { type: "Pending" },
          },
          {
            requestId: "r-release",
            sessionId: SESSION,
            goalInstanceId: "goal-1",
            goalTaskId: "@goal",
            kind: {
              type: "PreReleaseReview",
              targetBranch: "main",
              protectedBranch: false,
              prAvailable: false,
              domainChanges: 1,
              adrChanges: 1,
              vocabularyChanges: 1,
              unansweredDefaults: 1,
              assumptions: 1,
            },
            factsSeq: 1,
            factsChanged: false,
            createdAt: Date.UTC(2026, 11, 6, 12, 1),
            state: { type: "Pending" },
          },
        ];
        const longName = "토큰".repeat(150);
        engine.state.wiki = {
          goalInstanceId: "goal-1",
          overlayStatus: "draft",
          view: {
            domainPages: [
              {
                value: {
                  slug: "parser",
                  title: "Parser domain",
                  summary: "Parses expressions",
                  rules: [
                    {
                      slug: "parser",
                      ruleId: "parser.strict",
                      body: "Reject trailing tokens",
                      provenance: { source: "user", quote: "No trailing junk" },
                      specAnchor: { specKind: "e2e", specRef: "parser.e2e.ts" },
                    },
                    {
                      slug: "parser",
                      ruleId: "parser.unchanged",
                      body: "Accept comments",
                      provenance: { source: "user", quote: "Comments are fine" },
                    },
                    {
                      slug: "parser",
                      ruleId: "parser.future",
                      body: "Skip unknown provenance",
                      provenance: { source: "future_source", quote: "skip" },
                    },
                  ],
                },
                fromOverlay: true,
              },
              {
                value: { slug: "billing", title: "Billing", summary: "", rules: [] },
                fromOverlay: false,
              },
              {
                value: { slug: "saved-again", title: "Saved again", summary: "", rules: [] },
                fromOverlay: true,
              },
            ],
            knowledgeArticles: [],
            adrs: [
              {
                value: {
                  adrId: "ADR-002",
                  title: "Recursive descent",
                  status: { type: "superseded", supersededBy: "ADR-003" },
                  problem: "Need clear errors",
                  decision: "Use recursive descent",
                  rejectedAlternatives: [],
                  invariants: ["Never panic on bad input"],
                  relatedDomainSlugs: ["parser"],
                  modulePaths: ["src/parser.ts"],
                },
                fromOverlay: true,
              },
              {
                value: {
                  adrId: "ADR-999",
                  title: "Future status",
                  status: { type: "archived" },
                  problem: "Old",
                  decision: "Old",
                  invariants: [],
                  relatedDomainSlugs: [],
                  modulePaths: [],
                },
                fromOverlay: true,
              },
            ],
            vocabularyEntries: [
              {
                value: {
                  koreanName: longName,
                  englishName: "Token",
                  meaning: "Lexical unit",
                  forbiddenSynonyms: ["Lexeme"],
                  provenance: { source: "user", quote: "Use Token", memoryEntryId: null },
                },
                fromOverlay: true,
              },
              { value: { koreanName: "broken" }, fromOverlay: true },
            ],
          },
          diff: {
            ...NO_WIKI_CHANGES,
            domainRules: {
              added: [{ slug: "parser", ruleId: "parser.strict", body: "Reject trailing tokens" }],
              modified: [
                { slug: "parser", ruleId: "parser.future", body: "Skip unknown provenance" },
              ],
              removed: [{ slug: "parser", ruleId: "parser.loose", body: "Skip trailing tokens" }],
            },
            adrs: {
              ...NO_WIKI_CHANGES.adrs,
              superseded: [{ adrId: "ADR-002", title: "Recursive descent" }],
            },
            vocabularyEntries: {
              ...NO_CHANGES,
              added: [{ koreanName: longName, englishName: "Token" }],
              removed: [{ koreanName: "낱말", englishName: "Word" }],
            },
          },
          conflicts: [
            {
              type: "overlay_overlap",
              kind: "domain_rule",
              key: "parser/parser.strict",
              otherGoalInstanceId: "goal-0",
            },
          ],
        };
        engine.state.questions = {
          goalInstanceId: "goal-1",
          questions: [
            {
              questionId: "q1",
              number: 1,
              recipientRole: "PM",
              origin: "new_spec",
              question: "Keep strict mode on by default?",
              context: "Affects existing files.",
              choices: [
                { id: "yes", label: "Yes", experience: "Safer", buildCost: "Low" },
                { id: "no", label: "No", experience: "Permissive", buildCost: "Low" },
              ],
              defaultChoiceId: "yes",
              defaultRationale: "Avoid silent corruption",
              affectedRuleIds: ["parser.strict"],
              affectedGoalTaskIds: ["c2"],
              answer: null,
            },
            {
              questionId: "q-future",
              number: 2,
              recipientRole: "PM",
              origin: "future_origin",
              question: "Skip unknown origin?",
              context: "",
              choices: [],
              defaultChoiceId: "yes",
              defaultRationale: "",
              affectedRuleIds: [],
              affectedGoalTaskIds: [],
              answer: null,
            },
          ],
          reconcilingCount: 0,
          bundles: [
            { recipientRole: "PM", questionIds: ["q1"], copyText: "#1 Keep strict?" },
            { recipientRole: 123 },
          ],
          allCopyText: "#1 Keep strict?",
        };
        engine.state.briefing = {
          goalInstanceId: "goal-1",
          overlayStatus: "draft",
          wikiDiff: { summaryMarkdown: "## 위키 변경 요약\n- 추가: parser.strict" },
          questions: { implementedDefaults: [], answered: [], reconcilingCount: 0 },
          assumptions: [
            {
              assumptionId: "a1",
              summary: "UTF-8 input only",
              rationale: "Standard JSON/source input",
              goalTaskId: "c1",
              recordedBy: "goal_task_agent",
              createdAt: "2026-12-06T12:00:00.000Z",
            },
            {
              assumptionId: "a-future",
              summary: "Skip unknown recorder",
              rationale: "",
              goalTaskId: null,
              recordedBy: "future_recorder",
              createdAt: "2026-12-06T12:00:00.000Z",
            },
          ],
          canRelease: false,
        };

        const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
        const scope = yield* Scope.make();
        const seen = yield* watch(feeds.subscribe(target), scope);
        const stream = yield* Queue.take(engine.streams);
        stream.send(ready);
        const opened = yield* Queue.take(seen);

        assert.deepEqual(opened?.board?.goalTasks[0]?.pendingReason, {
          reason: "decision_requested",
          failure: null,
          note: "Split parser from lexer",
        });
        assert.deepEqual(opened?.board?.goalTasks[1]?.pendingReason, {
          reason: "question_reconciling",
          failure: null,
          note: "q1, q2",
        });
        assert.deepEqual(opened?.decisions?.[0]?.choices, ["redesign", "update_wiki"]);
        assert.isTrue(
          ContextAgentDeveloperDecisionQuestion.guards.GoalMergeReview(
            opened?.decisions?.[1]?.question,
          ),
        );
        // An old engine can describe the review but cannot bind an answer to the spec.
        assert.deepEqual(opened?.decisions?.[1]?.choices, []);
        assert.isTrue(opened?.wiki?.hasSpec);
        assert.deepEqual(
          opened?.wiki?.domainPages.map(({ slug, rules }) => [slug, rules.map((r) => r.ruleId)]),
          [["parser", ["parser.strict"]]],
        );
        assert.deepEqual(opened?.wiki?.removedEntries, [
          {
            kind: "domain_rule",
            key: "parser/parser.loose",
            name: "parser/parser.loose Skip trailing tokens",
          },
          { kind: "vocabulary_entry", key: "낱말", name: "낱말 ↔ Word" },
        ]);
        assert.strictEqual(opened?.wiki?.adrs.length, 1);
        assert.strictEqual(opened?.wiki?.adrs[0]?.supersededBy, "ADR-003");
        assert.deepEqual(
          opened?.wiki?.vocabularyEntries.map(({ koreanName }) => koreanName),
          [longName],
        );
        assert.deepEqual(opened?.wiki?.conflicts, [
          ContextAgentWikiConflict.cases.OverlayOverlap.make({
            kind: "domain_rule",
            key: "parser/parser.strict",
            otherGoalInstanceId: "goal-0",
          }),
        ]);
        assert.strictEqual(opened?.questions?.questions.length, 1);
        assert.strictEqual(opened?.questions?.questions[0]?.number, 1);
        assert.strictEqual(opened?.questions?.bundles.length, 1);
        assert.strictEqual(opened?.briefing?.assumptions.length, 1);
        assert.strictEqual(opened?.briefing?.assumptions[0]?.summary, "UTF-8 input only");

        // A spec can be background knowledge alone.
        engine.state.wiki = {
          goalInstanceId: "goal-1",
          overlayStatus: "draft",
          view: {
            domainPages: [],
            knowledgeArticles: [
              {
                value: {
                  slug: "parser-history",
                  title: "Parser history",
                  summary: "How the parser came to be",
                  body: "It began as a regular expression.",
                  provenance: { source: "user", quote: "It was one regex" },
                  relatedDomainSlugs: ["parser"],
                },
                fromOverlay: true,
              },
            ],
            adrs: [],
            vocabularyEntries: [],
          },
          diff: {
            ...NO_WIKI_CHANGES,
            knowledgeArticles: {
              ...NO_CHANGES,
              added: [{ slug: "parser-history", title: "Parser history" }],
            },
          },
          conflicts: [],
        };
        stream.send(changed("run-state"));
        const withArticle = yield* Queue.take(seen);
        assert.isTrue(withArticle?.wiki?.hasSpec);
        assert.strictEqual(withArticle?.wiki?.knowledgeArticles[0]?.title, "Parser history");

        // Set again just as Base has it, the article changes nothing, but the board still waits.
        engine.state.wiki = { ...engine.state.wiki, diff: NO_WIKI_CHANGES };
        stream.send(changed("run-state"));
        const unchanged = yield* Queue.take(seen);
        assert.isTrue(unchanged?.wiki?.hasSpec);
        assert.deepEqual(unchanged?.wiki?.knowledgeArticles, []);

        // A spec can only delete, which leaves nothing of it in the wiki the Goal sees.
        engine.state.wiki = {
          goalInstanceId: "goal-1",
          overlayStatus: "draft",
          view: { domainPages: [], knowledgeArticles: [], adrs: [], vocabularyEntries: [] },
          diff: {
            ...NO_WIKI_CHANGES,
            domainPages: { ...NO_CHANGES, removed: [{ slug: "billing", title: "Billing" }] },
          },
          conflicts: [],
        };
        stream.send(changed("run-state"));
        assert.isTrue((yield* Queue.take(seen))?.wiki?.hasSpec);

        // 409 goal_missing drops previously read wiki, questions and briefing from the snapshot.
        engine.state.wiki = null;
        engine.state.questions = null;
        engine.state.briefing = null;
        stream.send(changed("run-state"));
        const cleared = yield* Queue.take(seen);
        assert.isUndefined(cleared?.wiki);
        assert.isUndefined(cleared?.questions);
        assert.isUndefined(cleared?.briefing);
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect("sends wiki lock/reopen, domain question answers and new decision answers", () =>
    Effect.gen(function* () {
      const sent: Array<{
        readonly method: string;
        readonly path: string;
        readonly body: unknown;
      }> = [];
      const client = HttpClient.make((request) =>
        Effect.sync(() => {
          const path = new URL(request.url).pathname.replace(`/api/sessions/${SESSION}/`, "");
          const raw = Predicate.isTagged(request.body, "Uint8Array")
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : null;
          sent.push({ method: request.method, path, body: raw });
          if (path === "wiki" && raw?.type === "ApproveOverlay") {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({ overlayStatus: "approved" }, { status: 200 }),
            );
          }
          if (path === "wiki" && raw?.type === "ReopenOverlay") {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({ overlayStatus: "draft" }, { status: 200 }),
            );
          }
          if (path === "questions/q1") {
            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                { choiceId: "yes", resolution: "reconciling", answeredAt: "2026-12-06T12:00:00Z" },
                { status: 200 },
              ),
            );
          }
          if (path === "decisions/r-spec") {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({ requestId: "r-spec", state: { type: "Answered" } }, { status: 200 }),
            );
          }
          return HttpClientResponse.fromWeb(
            request,
            Response.json({ error: "domain_impure" }, { status: 409 }),
          );
        }),
      );

      assert.strictEqual(
        yield* changeWikiOverlay(client, "http://engine.test", SESSION, "ApproveOverlay", {
          goalInstanceId: "goal-1",
          specVersion: "draft-7",
          goalVersion: 1,
          planVersion: 1,
        }),
        "approved",
      );
      assert.strictEqual(
        yield* changeWikiOverlay(client, "http://engine.test", SESSION, "ReopenOverlay", {
          goalInstanceId: "goal-1",
          specVersion: "draft-7",
          goalVersion: 1,
          planVersion: 1,
        }),
        "draft",
      );
      assert.strictEqual(
        yield* answerDomainQuestion(client, "http://engine.test", SESSION, {
          questionId: "q1",
          choiceId: "yes",
          note: " Ship it ",
        }),
        "reconciling",
      );
      yield* answerDeveloperDecision(
        client,
        "http://engine.test",
        SESSION,
        ContextAgentCommand.cases.AnswerDeveloperDecision.make({
          requestId: "r-spec",
          goalInstanceId: "goal-1",
          goalTaskId: "@goal",
          factsSeq: 1,
          kind: "SpecVerificationRejected",
          choice: "redesign",
        }),
      );
      assert.deepEqual(sent, [
        {
          method: "POST",
          path: "wiki",
          body: {
            type: "ApproveOverlay",
            approval: { goalInstanceId: "goal-1", specVersion: "draft-7" },
          },
        },
        {
          method: "POST",
          path: "wiki",
          body: {
            type: "ReopenOverlay",
            approval: { goalInstanceId: "goal-1", specVersion: "draft-7" },
          },
        },
        { method: "POST", path: "questions/q1", body: { choiceId: "yes", note: "Ship it" } },
        {
          method: "POST",
          path: "decisions/r-spec",
          body: {
            goalInstanceId: "goal-1",
            goalTaskId: "@goal",
            factsSeq: 1,
            answer: { type: "SpecVerificationRejected", choice: "redesign" },
          },
        },
      ]);

      const impureClient = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ error: "domain_impure" }, { status: 409 }),
          ),
        ),
      );
      const failure = yield* Effect.flip(
        changeWikiOverlay(impureClient, "http://engine.test", SESSION, "ApproveOverlay", {
          goalInstanceId: "goal-1",
          specVersion: "draft-7",
          goalVersion: 1,
          planVersion: 1,
        }),
      );
      assert.strictEqual(failure.reason, "domain_impure");
    }),
  );

  it.effect(
    "uses the wiki's goalInstanceId before the board runs so stale prior Goal agents are excluded",
    () =>
      Effect.gen(function* () {
        const engine = yield* makeEngine;
        engine.state.agents = [
          agent("goal-task-c1-g1", "completed", {
            goalInstanceId: "goal-1",
            goalTaskId: "c1",
            role: "goal_task",
          }),
        ];
        engine.state.runningBoard = { active: false };
        engine.state.board = {
          plan: { version: 1, status: "ready", summary: "Second goal" },
          goalTasks: [
            { goalTask: planGoalTask({ id: "c1", title: "Draft work", status: "ready" }) },
          ],
          expectedResults: [],
          history: [],
          pendingChanges: [],
        };
        engine.state.session = {
          goalState: { phase: "planning", stageOnly: true, goal: goalArtifact("Second goal") },
        };
        engine.state.wiki = {
          goalInstanceId: "goal-2",
          overlayStatus: "draft",
          view: { domainPages: [], knowledgeArticles: [], adrs: [], vocabularyEntries: [] },
          diff: NO_WIKI_CHANGES,
          conflicts: [],
        };
        const feeds = yield* makeContextAgentLiveBoard(engine.client, options);
        const scope = yield* Scope.make();
        const seen = yield* watch(feeds.subscribe(target), scope);
        const stream = yield* Queue.take(engine.streams);
        stream.send(ready);
        const opened = yield* Queue.take(seen);
        assert.strictEqual(opened?.goalInstanceId, "goal-2");
        assert.deepEqual(opened?.agents, []);
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect("sends RerunUnjudgedVerifications and accepts { rerun: true }", () =>
    Effect.gen(function* () {
      const sent: Array<{ readonly path: string; readonly body: unknown }> = [];
      const client = HttpClient.make((request) =>
        Effect.sync(() => {
          const text = Predicate.isTagged(request.body, "Uint8Array")
            ? new TextDecoder().decode(request.body.body)
            : "";
          sent.push({
            path: new URL(request.url).pathname.replace(`/api/sessions/${SESSION}/`, ""),
            body: text === "" ? null : JSON.parse(text),
          });
          return HttpClientResponse.fromWeb(request, Response.json({ rerun: true }));
        }),
      );
      assert.strictEqual(
        yield* changeRunningBoard(
          client,
          "http://engine.test",
          SESSION,
          EngineRunningBoardCommand.cases.RerunUnjudgedVerifications.make({}),
        ),
        "applied",
      );
      assert.deepEqual(sent, [
        { path: "running-board", body: { type: "RerunUnjudgedVerifications" } },
      ]);
    }),
  );
});
