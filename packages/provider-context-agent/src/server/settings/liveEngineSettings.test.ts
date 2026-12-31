import { assert, describe, it } from "@effect/vitest";
import { ContextAgentEngineSettingsUpdate } from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makeContextAgentLiveEngineSettings } from "./liveEngineSettings.ts";
import recorded from "./fixtures/engineSettings.json" with { type: "json" };

const ENGINE_URL = "http://127.0.0.1:5173/";
const BOARD_SETTINGS = "/api/settings/goal-board";
const IMPORTS = "/api/settings/conversation-imports";
const RECALL = "/api/settings/memory-search";

interface EventStream {
  readonly send: (frame: string) => void;
}

const READY = 'event: ready\ndata: {"revision":1}\n\n';
const changed = (topic: string) =>
  `event: changed\ndata: ${JSON.stringify({ scope: "global", topic })}\n\n`;

/** The app as the fixture recorded it, with its Goal task concurrency and its running state. */
const makeApp = Effect.gen(function* () {
  const state = { running: true, concurrency: 2 };
  const reads = yield* Ref.make<Readonly<Record<string, number>>>({});
  const streams = yield* Queue.unbounded<EventStream>();
  const encoder = new TextEncoder();
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      const path = new URL(request.url).pathname;
      if (!state.running)
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 503 }));
      if (path === "/api/events") {
        let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
        const body = new ReadableStream<Uint8Array>({
          start: (opened) => {
            controller = opened;
          },
        });
        yield* Queue.offer(streams, {
          send: (frame) => controller?.enqueue(encoder.encode(frame)),
        });
        return HttpClientResponse.fromWeb(request, new Response(body, { status: 200 }));
      }
      yield* Ref.update(reads, (counts) => ({ ...counts, [path]: (counts[path] ?? 0) + 1 }));
      const answer: { readonly status: number; readonly body: object } | undefined =
        path === BOARD_SETTINGS
          ? {
              status: 200,
              body: {
                ...recorded[BOARD_SETTINGS].body,
                configured: state.concurrency,
                effective: state.concurrency,
              },
            }
          : Object.hasOwn(recorded, path)
            ? recorded[path as keyof typeof recorded]
            : undefined;
      return HttpClientResponse.fromWeb(
        request,
        Response.json(answer?.body ?? { error: "not_found" }, { status: answer?.status ?? 404 }),
      );
    }),
  );
  const readsOf = (path: string) => Effect.map(Ref.get(reads), (counts) => counts[path] ?? 0);
  return { client, state, readsOf, streams };
});

/** A view whose updates arrive on a queue until its scope closes. */
const watch = (subscribe: Stream.Stream<ContextAgentEngineSettingsUpdate>, scope: Scope.Scope) =>
  Effect.gen(function* () {
    const seen = yield* Queue.unbounded<ContextAgentEngineSettingsUpdate>();
    yield* subscribe.pipe(
      Stream.runForEach((update) => Queue.offer(seen, update)),
      Effect.forkIn(scope),
    );
    return seen;
  });

const concurrency = (update: ContextAgentEngineSettingsUpdate) =>
  ContextAgentEngineSettingsUpdate.match(update, {
    Available: ({ settings }) => settings.goals.concurrency,
    Unreachable: () => "Unreachable",
    UnknownInstance: () => "UnknownInstance",
  });

/** Lets the feed's fibers run until the app has answered `count` reads of `path`. */
const untilReads = (app: Effect.Success<typeof makeApp>, count: number, path = BOARD_SETTINGS) =>
  Effect.andThen(Effect.yieldNow, app.readsOf(path)).pipe(
    Effect.repeat({ until: (n) => n === count }),
  );

const options = { debounce: 0, idleTimeToLive: 0 };

describe("context-agent engine settings feed", () => {
  it.effect("shares one read and reads Goals again only on the changes that touch them", () =>
    Effect.gen(function* () {
      const app = yield* makeApp;
      const feeds = yield* makeContextAgentLiveEngineSettings(app.client, options);
      const scope = yield* Scope.make();
      const first = yield* watch(feeds.subscribe(ENGINE_URL), scope);
      const second = yield* watch(feeds.subscribe("http://127.0.0.1:5173"), scope);
      assert.strictEqual(concurrency(yield* Queue.take(first)), 2);
      assert.strictEqual(concurrency(yield* Queue.take(second)), 2);
      const stream = yield* Queue.take(app.streams);

      // A change to another part reads that part alone; `ready` reads every part again.
      stream.send(changed("conversation-imports"));
      yield* untilReads(app, 2, IMPORTS);
      assert.strictEqual(yield* app.readsOf(BOARD_SETTINGS), 1);
      stream.send(changed("embedding"));
      stream.send(READY);
      yield* untilReads(app, 2);
      app.state.concurrency = 4;
      stream.send(changed("boardSettings"));
      assert.strictEqual(concurrency(yield* Queue.take(first)), 4);
      assert.strictEqual(concurrency(yield* Queue.take(second)), 4);
      assert.strictEqual(yield* app.readsOf(BOARD_SETTINGS), 3);

      // The projects carry each one's recall switch as well as the Goals' order.
      assert.strictEqual(yield* app.readsOf(RECALL), 2);
      stream.send(changed("projects"));
      yield* untilReads(app, 3, RECALL);
      yield* untilReads(app, 4);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect("says the app is not answering, and reads again once it comes back", () =>
    Effect.gen(function* () {
      const app = yield* makeApp;
      app.state.running = false;
      const feeds = yield* makeContextAgentLiveEngineSettings(app.client, options);
      const scope = yield* Scope.make();
      const view = yield* watch(feeds.subscribe(ENGINE_URL), scope);
      assert.isTrue(ContextAgentEngineSettingsUpdate.guards.Unreachable(yield* Queue.take(view)));
      app.state.running = true;
      // The event stream connects again after its wait and opens with `ready`.
      yield* TestClock.adjust("5 seconds");
      const stream = yield* Queue.take(app.streams);
      stream.send(READY);
      assert.strictEqual(concurrency(yield* Queue.take(view)), 2);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect(
    "a command's refresh reads its part for the open views and does nothing with none",
    () =>
      Effect.gen(function* () {
        const app = yield* makeApp;
        const feeds = yield* makeContextAgentLiveEngineSettings(app.client, options);
        yield* feeds.refresh(ENGINE_URL, "goals");
        assert.strictEqual(yield* app.readsOf(BOARD_SETTINGS), 0);
        const scope = yield* Scope.make();
        const view = yield* watch(feeds.subscribe(ENGINE_URL), scope);
        yield* Queue.take(view);
        app.state.concurrency = 8;
        yield* feeds.refresh(ENGINE_URL, "goals");
        assert.strictEqual(concurrency(yield* Queue.take(view)), 8);
        yield* Scope.close(scope, Exit.void);
      }),
  );
});
