import { assert, it } from "@effect/vitest";
import {
  ContextAgentAppSettingsCommand,
  ContextAgentAppSettingsUpdate,
  ContextAgentImprovements,
  ContextAgentImprovementScanCommand,
} from "@t3tools/contracts/contextAgentSettings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ContextAgentApp } from "@t3tools/provider-context-agent/server";
import { makeTestContextAgentApp } from "@t3tools/provider-context-agent/testing";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ContextAgentAppSettings, layer } from "./ContextAgentAppSettings.ts";

const WORK = ProviderInstanceId.make("contextAgentWork");
const WORK_APP = "http://127.0.0.1:5190";

const NO_MODEL = { model: null };

/** The memory and tool settings of an app that has imported nothing, has no Kagi key and makes no images. */
const PART_ANSWERS: Readonly<Record<string, object>> = {
  "/api/settings/conversation": { summaryStartPercent: 25 },
  "/api/settings/recall": { crossProjectRecall: false, externalAgentMemory: false },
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
      repairedEdges: 0,
      suppressedEdges: 0,
      retiredTopics: 0,
      error: null,
    },
  },
  "/api/settings/model-downloads": [],
  "/api/settings/interpretation": { failed: 0 },
  "/api/settings/imports": {
    enabled: false,
    interpret: false,
    sources: [],
    unplaced: [],
    failures: [],
    unindexed: 0,
    activity: null,
    watch: null,
  },
  "/api/settings/kagi": { keyRegistered: false, enabled: false },
  "/api/settings/image": {
    imageGenerationEnabled: false,
    crossProviderMediaConsent: { version: 1, pairs: {} },
  },
};

/** Apps answering by their address: each runs its own number of cards at once. */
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
        Match.when("/api/settings/kanban", () =>
          answer({
            configured: concurrency[url.host],
            effective: concurrency[url.host],
            projectOrder: [],
            roleModels: { planner: null, executor: null, verifier: null },
          }),
        ),
        Match.whenOr("/api/settings/skill-router", "/api/settings/improvement-model", () =>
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

const concurrency = (update: ContextAgentAppSettingsUpdate) =>
  ContextAgentAppSettingsUpdate.match(update, {
    Available: ({ settings }) => settings.goals.concurrency,
    Unreachable: () => "Unreachable",
    UnknownInstance: () => "UnknownInstance",
  });

const appSettingsLayer = (client: HttpClient.HttpClient, appLayer: Layer.Layer<ContextAgentApp>) =>
  layer.pipe(Layer.provide(appLayer), Layer.provide(Layer.succeed(HttpClient.HttpClient, client)));

// Live: the service waits a moment to gather a burst of the app's changes before reading.
it.live("follows the instance's app, and a command's change reaches the open views", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentApp();
    yield* Effect.gen(function* () {
      const appSettings = yield* ContextAgentAppSettings;
      const seen = yield* Queue.unbounded<ContextAgentAppSettingsUpdate>();
      yield* appSettings.subscribe(WORK).pipe(
        Stream.runForEach((update) => Queue.offer(seen, update)),
        Effect.forkScoped,
      );
      assert.isTrue(ContextAgentAppSettingsUpdate.guards.UnknownInstance(yield* Queue.take(seen)));
      yield* app.set(WORK, WORK_APP);
      assert.strictEqual(concurrency(yield* Queue.take(seen)), 6);

      yield* appSettings.command({
        instanceId: WORK,
        command: ContextAgentAppSettingsCommand.cases.SetConcurrency.make({ concurrency: 3 }),
      });
      assert.strictEqual(concurrency(yield* Queue.take(seen)), 3);
      assert.deepEqual(apps.sent, ["127.0.0.1:5190/api/settings/kanban"]);

      const unknown = yield* appSettings
        .command({
          instanceId: ProviderInstanceId.make("claudeAgent"),
          command: ContextAgentAppSettingsCommand.cases.SetConcurrency.make({ concurrency: null }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "unknown_instance");
      assert.lengthOf(apps.sent, 1);

      yield* app.set(WORK, null);
      assert.isTrue(ContextAgentAppSettingsUpdate.guards.Unreachable(yield* Queue.take(seen)));
      const stopped = yield* appSettings
        .command({
          instanceId: WORK,
          command: ContextAgentAppSettingsCommand.cases.SetConcurrency.make({ concurrency: 2 }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(stopped.reason, "unreachable");
    }).pipe(Effect.provide(appSettingsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);

it.effect("reads improvements from the instance's app and starts its scan there", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentApp({ [WORK]: WORK_APP });
    yield* Effect.gen(function* () {
      const appSettings = yield* ContextAgentAppSettings;
      assert.deepEqual(
        yield* appSettings.readImprovements({ instanceId: WORK }),
        ContextAgentImprovements.cases.Read.make({ state: { _tag: "Idle" }, scan: null }),
      );
      yield* appSettings.improvementScan({
        instanceId: WORK,
        command: ContextAgentImprovementScanCommand.cases.Start.make({}),
      });
      assert.deepEqual(apps.sent, ["127.0.0.1:5190/api/settings/improvements"]);

      const unknown = yield* appSettings
        .readImprovements({ instanceId: ProviderInstanceId.make("claudeAgent") })
        .pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "unknown_instance");
    }).pipe(Effect.provide(appSettingsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);
