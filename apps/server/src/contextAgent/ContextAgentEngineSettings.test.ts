import { assert, it } from "@effect/vitest";
import {
  ContextAgentEngineSettingsCommand,
  ContextAgentEngineSettingsUpdate,
  ContextAgentImprovements,
  ContextAgentImprovementScanCommand,
} from "@t3tools/contracts/contextAgentSettings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ContextAgentEngine } from "@t3tools/provider-context-agent/server";
import { makeTestContextAgentEngine } from "@t3tools/provider-context-agent/testing";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ContextAgentEngineSettings, layer } from "./ContextAgentEngineSettings.ts";

const WORK = ProviderInstanceId.make("contextAgentWork");
const WORK_APP = "http://127.0.0.1:5190";

const NO_MODEL = { model: null };

/** The memory and tool settings of an app that has imported nothing, has no Kagi key and makes no images. */
const PART_ANSWERS: Readonly<Record<string, object>> = {
  "/api/settings/conversation": { summaryStartPercent: 25 },
  "/api/settings/memory-search": { crossProjectMemorySearch: false },
  "/api/settings/embedding": {
    choice: "auto",
    running: { type: "other" },
    next: "gpu",
    gpu: { type: "unchecked" },
    unindexed: 0,
    maintenance: {
      version: 3,
      status: "pending",
      scanned: 0,
      repairedLinks: 0,
      suppressedLinks: 0,
      retiredTopics: 0,
      error: null,
    },
  },
  "/api/settings/model-downloads": [],
  "/api/settings/interpretation": { failed: 0 },
  "/api/settings/conversation-imports": {
    enabled: false,
    interpret: false,
    sources: [],
    unplaced: [],
    failures: [],
    unindexed: 0,
    activity: null,
    health: null,
  },
  "/api/settings/kagi": { keyRegistered: false, enabled: false },
  "/api/settings/image": {
    imageGenerationEnabled: false,
    crossProviderImageConsent: { version: 1, pairs: {} },
  },
};

/** Apps answering by their address: each runs its own number of Goal tasks at once. */
const makeApps = Effect.sync(() => {
  const concurrency: Record<string, number> = { "127.0.0.1:5173": 2, "127.0.0.1:5190": 6 };
  const sent: Array<string> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const answer = (body: unknown, status = 200) =>
        HttpClientResponse.fromWeb(request, Response.json(body, { status }));
      if (url.pathname === "/api/events")
        // An app that announces nothing: every read here comes from opening or a command.
        return HttpClientResponse.fromWeb(
          request,
          new Response(new ReadableStream<Uint8Array>(), { status: 200 }),
        );
      if (request.method === "POST") {
        sent.push(`${url.host}${url.pathname}`);
        const text = Predicate.isTagged(request.body, "Uint8Array")
          ? new TextDecoder().decode(request.body.body)
          : "{}";
        concurrency[url.host] = JSON.parse(text).concurrency;
        return answer({});
      }
      return Match.value(url.pathname).pipe(
        Match.when("/api/settings/goal-board", () =>
          answer({
            configured: concurrency[url.host],
            effective: concurrency[url.host],
            projectOrder: [],
            roleModels: { planner: null, goalTaskAgent: null, verifier: null },
          }),
        ),
        Match.whenOr("/api/settings/skill-selection", "/api/settings/improvement-model", () =>
          answer(NO_MODEL),
        ),
        Match.when("/api/projects", () => answer([])),
        Match.when("/api/settings/improvements", () =>
          answer({ state: { type: "idle" }, scan: null }),
        ),
        Match.orElse((pathname) => {
          const part = PART_ANSWERS[pathname];
          return part === undefined ? answer({ error: "not_found" }, 404) : answer(part);
        }),
      );
    }),
  );
  return { client, sent };
});

const concurrency = (update: ContextAgentEngineSettingsUpdate) =>
  ContextAgentEngineSettingsUpdate.match(update, {
    Available: ({ settings }) => settings.goals.concurrency,
    Unreachable: () => "Unreachable",
    UnknownInstance: () => "UnknownInstance",
  });

const engineSettingsLayer = (
  client: HttpClient.HttpClient,
  appLayer: Layer.Layer<ContextAgentEngine>,
) =>
  layer.pipe(Layer.provide(appLayer), Layer.provide(Layer.succeed(HttpClient.HttpClient, client)));

// Live: the service waits a moment to gather a burst of the app's changes before reading.
it.live("follows the instance's app, and a command's change reaches the open views", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentEngine();
    yield* Effect.gen(function* () {
      const engineSettings = yield* ContextAgentEngineSettings;
      const seen = yield* Queue.unbounded<ContextAgentEngineSettingsUpdate>();
      yield* engineSettings.subscribe(WORK).pipe(
        Stream.runForEach((update) => Queue.offer(seen, update)),
        Effect.forkScoped,
      );
      assert.isTrue(
        ContextAgentEngineSettingsUpdate.guards.UnknownInstance(yield* Queue.take(seen)),
      );
      yield* app.set(WORK, WORK_APP);
      assert.strictEqual(concurrency(yield* Queue.take(seen)), 6);

      yield* engineSettings.command({
        instanceId: WORK,
        command: ContextAgentEngineSettingsCommand.cases.SetConcurrency.make({ concurrency: 3 }),
      });
      assert.strictEqual(concurrency(yield* Queue.take(seen)), 3);
      assert.deepEqual(apps.sent, ["127.0.0.1:5190/api/settings/goal-board"]);

      const unknown = yield* engineSettings
        .command({
          instanceId: ProviderInstanceId.make("claudeAgent"),
          command: ContextAgentEngineSettingsCommand.cases.SetConcurrency.make({
            concurrency: null,
          }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "unknown_instance");
      assert.lengthOf(apps.sent, 1);

      yield* app.set(WORK, null);
      assert.isTrue(ContextAgentEngineSettingsUpdate.guards.Unreachable(yield* Queue.take(seen)));
      const stopped = yield* engineSettings
        .command({
          instanceId: WORK,
          command: ContextAgentEngineSettingsCommand.cases.SetConcurrency.make({ concurrency: 2 }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(stopped.reason, "unreachable");
    }).pipe(Effect.provide(engineSettingsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);

it.effect("reads improvements from the instance's app and starts its scan there", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentEngine({ [WORK]: WORK_APP });
    yield* Effect.gen(function* () {
      const engineSettings = yield* ContextAgentEngineSettings;
      assert.deepEqual(
        yield* engineSettings.readImprovements({ instanceId: WORK }),
        ContextAgentImprovements.cases.Read.make({ state: { _tag: "Idle" }, scan: null }),
      );
      yield* engineSettings.improvementScan({
        instanceId: WORK,
        command: ContextAgentImprovementScanCommand.cases.Start.make({}),
      });
      assert.deepEqual(apps.sent, ["127.0.0.1:5190/api/settings/improvements"]);

      const unknown = yield* engineSettings
        .readImprovements({ instanceId: ProviderInstanceId.make("claudeAgent") })
        .pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "unknown_instance");
    }).pipe(Effect.provide(engineSettingsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);
