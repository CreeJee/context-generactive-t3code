import { assert, it } from "@effect/vitest";
import { ContextAgentAccountsUpdate, ProviderInstanceId } from "@t3tools/contracts";
import type { ContextAgentApp } from "@t3tools/provider-context-agent/server";
import { makeTestContextAgentApp } from "@t3tools/provider-context-agent/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ContextAgentAccounts, layer } from "./ContextAgentAccounts.ts";

const WORK = ProviderInstanceId.make("contextAgentWork");

/** Apps answering by their address: each has one ChatGPT account the test can rename. */
const makeApps = Effect.sync(() => {
  const labels: Record<string, string> = {
    "127.0.0.1:5173": "ChatGPT 1",
    "127.0.0.1:5190": "Work",
  };
  const sent: Array<string> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const path = `${url.pathname}${url.search}`;
      const answer = (body: object, status = 200) =>
        HttpClientResponse.fromWeb(request, Response.json(body, { status }));
      if (path === "/api/events")
        // An app that announces nothing: every read here comes from opening or a command.
        return HttpClientResponse.fromWeb(
          request,
          new Response(new ReadableStream<Uint8Array>(), { status: 200 }),
        );
      if (request.method === "POST") {
        sent.push(`${url.host}${path}`);
        const text =
          request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}";
        labels[url.host] = JSON.parse(text).label;
        return answer({ _tag: "subscription", profiles: [] });
      }
      switch (path) {
        case "/api/accounts?provider=openai":
          return answer({
            _tag: "subscription",
            profiles: [{ id: "p1", label: labels[url.host], selected: true }],
          });
        case "/api/accounts?provider=anthropic":
          return answer({ _tag: "subscription", profiles: [] });
        case "/api/accounts?provider=openai-compatible":
          return answer({ _tag: "compatible-endpoint", accounts: [] });
        default:
          return answer({ error: "login_required" }, 401);
      }
    }),
  );
  return { client, sent };
});

const openaiLabel = (update: ContextAgentAccountsUpdate) =>
  update._tag === "Available"
    ? update.accounts.subscriptions.find(({ provider }) => provider === "openai")?.accounts[0]
        ?.label
    : update._tag;

const accountsLayer = (client: HttpClient.HttpClient, appLayer: Layer.Layer<ContextAgentApp>) =>
  layer.pipe(Layer.provide(appLayer), Layer.provide(Layer.succeed(HttpClient.HttpClient, client)));

// Live: the service waits a moment to gather a burst of the app's changes before reading.
it.live("follows the instance's app as it registers, moves, stops and goes away", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentApp();
    yield* Effect.gen(function* () {
      const accounts = yield* ContextAgentAccounts;
      const seen = yield* Queue.unbounded<ContextAgentAccountsUpdate>();
      yield* accounts.subscribe(WORK).pipe(
        Stream.runForEach((update) => Queue.offer(seen, update)),
        Effect.forkScoped,
      );
      assert.strictEqual((yield* Queue.take(seen))._tag, "UnknownInstance");
      yield* app.set(WORK, "http://127.0.0.1:5190");
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "Work");
      // The app started again on another port.
      yield* app.set(WORK, "http://127.0.0.1:5173");
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "ChatGPT 1");
      yield* app.set(WORK, null);
      assert.isTrue(ContextAgentAccountsUpdate.guards.Unreachable(yield* Queue.take(seen)));
      yield* app.set(WORK, undefined);
      assert.strictEqual((yield* Queue.take(seen))._tag, "UnknownInstance");
    }).pipe(Effect.provide(accountsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);

it.live("a command's change reaches the open views without waiting for the app", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentApp({ [WORK]: "http://127.0.0.1:5190" });
    yield* Effect.gen(function* () {
      const accounts = yield* ContextAgentAccounts;
      const seen = yield* Queue.unbounded<ContextAgentAccountsUpdate>();
      yield* accounts.subscribe(WORK).pipe(
        Stream.runForEach((update) => Queue.offer(seen, update)),
        Effect.forkScoped,
      );
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "Work");
      const result = yield* accounts.command({
        instanceId: WORK,
        command: { _tag: "RenameAccount", provider: "openai", accountId: "p1", label: "Lab" },
      });
      assert.strictEqual(result._tag, "Changed");
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "Lab");
      assert.deepEqual(apps.sent, ["127.0.0.1:5190/api/accounts"]);

      const unknown = yield* accounts
        .command({
          instanceId: ProviderInstanceId.make("claudeAgent"),
          command: { _tag: "RemoveAccount", provider: "openai", accountId: "p1" },
        })
        .pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "unknown_instance");
      assert.lengthOf(apps.sent, 1);
    }).pipe(Effect.provide(accountsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);
