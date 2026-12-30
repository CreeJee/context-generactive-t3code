import { assert, it } from "@effect/vitest";
import {
  ContextAgentAccountCommand,
  ContextAgentAccountCommandResult,
  ContextAgentAccountsUpdate,
} from "@t3tools/contracts/contextAgentSettings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ContextAgentEngine } from "@t3tools/provider-context-agent/server";
import { makeTestContextAgentEngine } from "@t3tools/provider-context-agent/testing";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Match from "effect/Match";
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
        const text = Predicate.isTagged(request.body, "Uint8Array")
          ? new TextDecoder().decode(request.body.body)
          : "{}";
        labels[url.host] = JSON.parse(text).label;
        return answer({ type: "subscription", accounts: [] });
      }
      return Match.value(path).pipe(
        Match.when("/api/accounts?provider=openai", () =>
          answer({
            type: "subscription",
            accounts: [{ id: "p1", label: labels[url.host], selected: true }],
          }),
        ),
        Match.when("/api/accounts?provider=anthropic", () =>
          answer({ type: "subscription", accounts: [] }),
        ),
        Match.when("/api/accounts?provider=openai-compatible", () =>
          answer({ type: "compatible-endpoint", accounts: [] }),
        ),
        Match.orElse(() => answer({ error: "login_required" }, 401)),
      );
    }),
  );
  return { client, sent };
});

const openaiLabel = (update: ContextAgentAccountsUpdate) =>
  ContextAgentAccountsUpdate.match(update, {
    Available: ({ accounts }) =>
      accounts.subscriptions.find(({ provider }) => provider === "openai")?.accounts[0]?.label,
    Unreachable: () => "Unreachable",
    UnknownInstance: () => "UnknownInstance",
  });

const accountsLayer = (client: HttpClient.HttpClient, appLayer: Layer.Layer<ContextAgentEngine>) =>
  layer.pipe(Layer.provide(appLayer), Layer.provide(Layer.succeed(HttpClient.HttpClient, client)));

// Live: the service waits a moment to gather a burst of the app's changes before reading.
it.live("follows the instance's app as it registers, moves, stops and goes away", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentEngine();
    yield* Effect.gen(function* () {
      const accounts = yield* ContextAgentAccounts;
      const seen = yield* Queue.unbounded<ContextAgentAccountsUpdate>();
      yield* accounts.subscribe(WORK).pipe(
        Stream.runForEach((update) => Queue.offer(seen, update)),
        Effect.forkScoped,
      );
      assert.isTrue(ContextAgentAccountsUpdate.guards.UnknownInstance(yield* Queue.take(seen)));
      yield* app.set(WORK, "http://127.0.0.1:5190");
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "Work");
      // The app started again on another port.
      yield* app.set(WORK, "http://127.0.0.1:5173");
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "ChatGPT 1");
      yield* app.set(WORK, null);
      assert.isTrue(ContextAgentAccountsUpdate.guards.Unreachable(yield* Queue.take(seen)));
      yield* app.set(WORK, undefined);
      assert.isTrue(ContextAgentAccountsUpdate.guards.UnknownInstance(yield* Queue.take(seen)));
    }).pipe(Effect.provide(accountsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);

it.live("a command's change reaches the open views without waiting for the app", () =>
  Effect.gen(function* () {
    const apps = yield* makeApps;
    const app = yield* makeTestContextAgentEngine({ [WORK]: "http://127.0.0.1:5190" });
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
        command: ContextAgentAccountCommand.cases.RenameAccount.make({
          provider: "openai",
          accountId: "p1",
          label: "Lab",
        }),
      });
      assert.isTrue(ContextAgentAccountCommandResult.guards.Changed(result));
      assert.strictEqual(openaiLabel(yield* Queue.take(seen)), "Lab");
      assert.deepEqual(apps.sent, ["127.0.0.1:5190/api/accounts"]);

      const unknown = yield* accounts
        .command({
          instanceId: ProviderInstanceId.make("claudeAgent"),
          command: ContextAgentAccountCommand.cases.RemoveAccount.make({
            provider: "openai",
            accountId: "p1",
          }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "unknown_instance");
      assert.lengthOf(apps.sent, 1);
    }).pipe(Effect.provide(accountsLayer(apps.client, app.layer)), Effect.scoped);
  }),
);
