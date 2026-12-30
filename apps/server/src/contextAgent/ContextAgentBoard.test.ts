import { assert, it } from "@effect/vitest";
import {
  ContextAgentCommand,
  ContextAgentCommandResult,
} from "@t3tools/contracts/contextAgentBoard";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { makeTestContextAgentEngine } from "@t3tools/provider-context-agent/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { ContextAgentBoard, contextAgentConversation, layer } from "./ContextAgentBoard.ts";

const at = DateTime.makeUnsafe(0);

const providerThread = (input: {
  readonly driver: string;
  readonly instance: string;
  readonly nativeId: string | null;
  readonly lastRunOrdinal: number | null;
}): OrchestrationV2ProviderThread => {
  const driver = ProviderDriverKind.make(input.driver);
  return {
    id: ProviderThreadId.make(`${input.instance}:${input.nativeId ?? "none"}`),
    driver,
    providerInstanceId: ProviderInstanceId.make(input.instance),
    providerSessionId: null,
    appThreadId: ThreadId.make("thread"),
    ownerNodeId: null,
    nativeThreadRef: { driver, nativeId: input.nativeId, strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: null,
    lastRunOrdinal: input.lastRunOrdinal,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: null,
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
};

it("finds the engine conversation of the thread's latest context-agent provider thread", () => {
  const target = (threads: ReadonlyArray<OrchestrationV2ProviderThread>) =>
    Option.getOrNull(contextAgentConversation(threads));
  const claude = providerThread({
    driver: "claudeAgent",
    instance: "claudeAgent",
    nativeId: "claude-session",
    lastRunOrdinal: 9,
  });
  assert.isNull(target([claude]));
  // A session that has not started yet has no engine conversation.
  assert.isNull(
    target([
      providerThread({
        driver: "contextAgent",
        instance: "contextAgent",
        nativeId: null,
        lastRunOrdinal: null,
      }),
    ]),
  );
  assert.deepEqual(
    target([
      providerThread({
        driver: "contextAgent",
        instance: "contextAgent",
        nativeId: "earlier",
        lastRunOrdinal: 2,
      }),
      claude,
      providerThread({
        driver: "contextAgent",
        instance: "contextAgent",
        nativeId: "latest",
        lastRunOrdinal: 5,
      }),
    ]),
    { providerInstanceId: ProviderInstanceId.make("contextAgent"), sessionId: "latest" },
  );
  assert.deepEqual(
    target([
      providerThread({
        driver: "contextAgent",
        instance: "contextAgentWork",
        nativeId: "session",
        lastRunOrdinal: 1,
      }),
    ]),
    { providerInstanceId: ProviderInstanceId.make("contextAgentWork"), sessionId: "session" },
  );
});

/** An app whose one decision moves to newer facts before the person's answer arrives. */
const factsMovingApp = Effect.gen(function* () {
  // Each event stream the board opens, as the way to send it a frame.
  const streams = yield* Queue.unbounded<(frame: string) => void>();
  const state = { factsSeq: 1, answers: [] as Array<unknown> };
  const encoder = new TextEncoder();
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      const path = new URL(request.url).pathname.replace("/api/sessions/session-1", "");
      const answer = (body: unknown, status = 200) =>
        HttpClientResponse.fromWeb(request, Response.json(body, { status }));
      if (path === "/events") {
        let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
        const body = new ReadableStream<Uint8Array>({
          start: (opened) => {
            controller = opened;
          },
        });
        yield* Queue.offer(streams, (frame) => controller?.enqueue(encoder.encode(frame)));
        return HttpClientResponse.fromWeb(request, new Response(body, { status: 200 }));
      }
      if (request.method === "POST" && path === "/decisions/r1") {
        const sent = Predicate.isTagged(request.body, "Uint8Array")
          ? request.body.body
          : new Uint8Array();
        state.answers.push(JSON.parse(new TextDecoder().decode(sent)));
        // The board asked again with newer facts while the person looked at the old ones.
        state.factsSeq = 2;
        return answer({ error: "facts_changed" }, 409);
      }
      if (path === "/board") return answer({ goalInstanceId: "goal-1", goalTasks: [], plan: null });
      if (path === "/decisions") {
        return answer([
          {
            requestId: "r1",
            sessionId: "session-1",
            goalInstanceId: "goal-1",
            goalTaskId: "c1",
            kind: { type: "RetryExhausted", attempts: 3 },
            factsSeq: state.factsSeq,
            factsChanged: state.factsSeq > 1,
            createdAt: 0,
            state: { type: "Pending" },
          },
        ]);
      }
      if (path === "/subagents/status") return answer([]);
      return answer({ error: "not_found" }, 404);
    }),
  );
  return { client, streams, state };
});

const threadId = ThreadId.make("thread");

// Live: the service waits a moment to gather a burst of the app's changes before reading.
it.live("reads a decision again when its answer was refused for older facts", () =>
  Effect.gen(function* () {
    const engine = yield* factsMovingApp;
    const app = yield* makeTestContextAgentEngine({
      [ProviderInstanceId.make("contextAgent")]: "http://127.0.0.1:5190",
    });
    const boardLayer = layer.pipe(
      Layer.provide(
        Layer.mock(Orchestrator.OrchestratorV2)({
          getThreadRecords: () =>
            Effect.succeed({
              providerThreads: [
                providerThread({
                  driver: "contextAgent",
                  instance: "contextAgent",
                  nativeId: "session-1",
                  lastRunOrdinal: 1,
                }),
              ],
            } as never),
        }),
      ),
      Layer.provide(app.layer),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, engine.client)),
    );
    yield* Effect.gen(function* () {
      const board = yield* ContextAgentBoard;
      const seen = yield* Queue.unbounded<number | undefined>();
      yield* board.subscribe(threadId).pipe(
        Stream.runForEach((update) => Queue.offer(seen, update?.decisions?.[0]?.factsSeq)),
        Effect.forkScoped,
      );
      (yield* Queue.take(engine.streams))('event: ready\ndata: {"revision":1}\n\n');
      // The agents come first; the decisions follow in the same read.
      assert.strictEqual(yield* Queue.take(seen), 1);

      const refused = yield* Effect.flip(
        board.command({
          threadId,
          command: ContextAgentCommand.cases.AnswerDeveloperDecision.make({
            requestId: "r1",
            goalInstanceId: "goal-1",
            goalTaskId: "c1",
            factsSeq: 1,
            kind: "RetryExhausted",
            choice: "requeue",
          }),
        }),
      );
      assert.strictEqual(refused.reason, "facts_changed");
      assert.deepEqual(engine.state.answers, [
        {
          goalInstanceId: "goal-1",
          goalTaskId: "c1",
          factsSeq: 1,
          answer: { type: "RetryExhausted", choice: "requeue" },
        },
      ]);
      // Without any change from the app, the viewer now sees the newer facts to answer.
      assert.strictEqual(yield* Queue.take(seen), 2);
    }).pipe(Effect.provide(boardLayer), Effect.scoped);
  }),
);

it.effect("carries out wiki lock/reopen and domain question answer commands", () =>
  Effect.gen(function* () {
    const requests: Array<{ readonly path: string; readonly body: unknown }> = [];
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        const path = new URL(request.url).pathname.replace("/api/sessions/session-1", "");
        const raw = Predicate.isTagged(request.body, "Uint8Array")
          ? JSON.parse(new TextDecoder().decode(request.body.body))
          : null;
        requests.push({ path, body: raw });
        const answer = (body: unknown, status = 200) =>
          HttpClientResponse.fromWeb(request, Response.json(body, { status }));
        if (path === "/wiki" && raw?.type === "ApproveOverlay") {
          return answer({ overlayStatus: "approved" });
        }
        if (path === "/wiki" && raw?.type === "ReopenOverlay") {
          return answer({ overlayStatus: "draft" });
        }
        if (path === "/questions/q1") {
          return answer({
            choiceId: "c1",
            resolution: "applied_pre_merge",
            answeredAt: "2026-12-06T12:00:00.000Z",
          });
        }
        if (path === "/running-board" && (raw?.type === "Suspend" || raw?.type === "Resume")) {
          return answer({ type: "Applied", state: {} });
        }
        if (path === "/running-board" && raw?.type === "RerunUnjudgedVerifications") {
          return answer({ rerun: true });
        }
        if (path === "" && raw?.type === "Move") {
          return answer({ phase: "running", plan: { status: "executing" } });
        }
        if (path === "/running-board" && raw === null) {
          return answer({ active: true, goalInstanceId: "goal-1", goalTasks: [] });
        }
        return answer({ error: "not_found" }, 404);
      }),
    );
    const app = yield* makeTestContextAgentEngine({
      [ProviderInstanceId.make("contextAgent")]: "http://127.0.0.1:5190",
    });
    const boardLayer = layer.pipe(
      Layer.provide(
        Layer.mock(Orchestrator.OrchestratorV2)({
          getThreadRecords: () =>
            Effect.succeed({
              providerThreads: [
                providerThread({
                  driver: "contextAgent",
                  instance: "contextAgent",
                  nativeId: "session-1",
                  lastRunOrdinal: 1,
                }),
              ],
            } as never),
        }),
      ),
      Layer.provide(app.layer),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    );
    yield* Effect.gen(function* () {
      const board = yield* ContextAgentBoard;
      const results = ContextAgentCommandResult.cases;
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.ApproveWikiOverlay.make({
            approval: {
              goalInstanceId: "goal-1",
              specVersion: "draft-7",
              goalVersion: 1,
              planVersion: 1,
            },
          }),
        }),
        results.WikiOverlayChanged.make({ overlayStatus: "approved" }),
      );
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.ReopenWikiOverlay.make({
            approval: {
              goalInstanceId: "goal-1",
              specVersion: "draft-7",
              goalVersion: 1,
              planVersion: 1,
            },
          }),
        }),
        results.WikiOverlayChanged.make({ overlayStatus: "draft" }),
      );
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.AnswerDomainQuestion.make({
            questionId: "q1",
            choiceId: "c1",
            note: "Ship before beta",
          }),
        }),
        results.DomainQuestionAnswered.make({ resolution: "applied_pre_merge" }),
      );
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.SuspendGoalTask.make({ goalTaskId: "c1" }),
        }),
        results.GoalTaskSuspensionChanged.make({ suspended: true }),
      );
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.ResumeGoalTask.make({ goalTaskId: "c1" }),
        }),
        results.GoalTaskSuspensionChanged.make({ suspended: false }),
      );
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.StartBoard.make({
            approval: {
              goalInstanceId: "goal-1",
              specVersion: "draft-7",
              goalVersion: 1,
              planVersion: 1,
            },
            retry: false,
          }),
        }),
        results.BoardStarted.make({}),
      );
      assert.deepEqual(
        yield* board.command({
          threadId,
          command: ContextAgentCommand.cases.RetryVerification.make({}),
        }),
        results.VerificationRetryRequested.make({}),
      );
      assert.deepEqual(requests, [
        {
          path: "/wiki",
          body: {
            type: "ApproveOverlay",
            approval: { goalInstanceId: "goal-1", specVersion: "draft-7" },
          },
        },
        {
          path: "/wiki",
          body: {
            type: "ReopenOverlay",
            approval: { goalInstanceId: "goal-1", specVersion: "draft-7" },
          },
        },
        { path: "/questions/q1", body: { choiceId: "c1", note: "Ship before beta" } },
        { path: "/running-board", body: { type: "Suspend", goalTaskId: "c1" } },
        { path: "/running-board", body: { type: "Resume", goalTaskId: "c1" } },
        {
          path: "",
          body: {
            type: "Move",
            move: "run",
            approval: {
              goalInstanceId: "goal-1",
              specVersion: "draft-7",
              goalVersion: 1,
              planVersion: 1,
            },
          },
        },
        { path: "/running-board", body: null },
        { path: "/running-board", body: { type: "RerunUnjudgedVerifications" } },
      ]);
    }).pipe(Effect.provide(boardLayer));
  }),
);
