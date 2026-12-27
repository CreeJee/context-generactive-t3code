import type { McpServerTransport } from "@t3tools/contracts/agentTools";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makeProjectVocabularyReader } from "./projectVocabulary.ts";

const engineTransport: McpServerTransport = {
  type: "http",
  url: "http://127.0.0.1:5173/mcp",
  headers: [],
};

/** An app that answers every request with `status` and `body`, and what it was asked. */
const appAnswering = (status: number, body: unknown) => {
  const asked: Array<string> = [];
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      asked.push(url.toString());
      return HttpClientResponse.fromWeb(request, new Response(JSON.stringify(body), { status }));
    }),
  );
  return { client, asked };
};

it.effect("reads the folder's vocabulary from the engine whose MCP server the agent has", () =>
  Effect.gen(function* () {
    const { client, asked } = appAnswering(200, { prompt: "[Project vocabulary]\n- 주문: ..." });
    const read = yield* makeProjectVocabularyReader(client);
    assert.equal(
      yield* read(engineTransport, "/work/my shop"),
      "[Project vocabulary]\n- 주문: ...",
    );
    assert.equal(new URL(asked[0] ?? "").searchParams.get("folder"), "/work/my shop");
    assert.equal(new URL(asked[0] ?? "").pathname, "/api/projects/vocabulary");
  }),
);

it.effect("falls back to the 0.11.4 glossary route when vocabulary returns 404", () =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const client = HttpClient.make((request, url) =>
      Effect.sync(() => {
        asked.push(url.pathname);
        return url.pathname === "/api/projects/vocabulary"
          ? HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ error: "not_found" }), { status: 404 }),
            )
          : HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ prompt: "[Project glossary]\n- 주문: ..." }), {
                status: 200,
              }),
            );
      }),
    );
    const read = yield* makeProjectVocabularyReader(client);
    assert.equal(yield* read(engineTransport, "/work"), "[Project glossary]\n- 주문: ...");
    assert.deepEqual(asked, ["/api/projects/vocabulary", "/api/projects/glossary"]);
  }),
);

it.effect("gives nothing when the engine is too old to be asked", () =>
  Effect.gen(function* () {
    const { client } = appAnswering(404, { error: "not_found" });
    const read = yield* makeProjectVocabularyReader(client);
    assert.equal(yield* read(engineTransport, "/work"), "");
  }),
);

it.effect("names the folder to no server but the engine on this machine", () =>
  Effect.gen(function* () {
    const { client, asked } = appAnswering(200, { prompt: "words" });
    const elsewhere: McpServerTransport = { ...engineTransport, url: "https://example.com/mcp" };
    const read = yield* makeProjectVocabularyReader(client);
    assert.equal(yield* read(elsewhere, "/work"), "");
    assert.deepEqual(asked, []);
  }),
);

it.effect("waits once for an engine that is too slow, and asks it again after a while", () =>
  Effect.gen(function* () {
    const { client, asked } = appAnswering(200, { prompt: "words" });
    let slow = true;
    const engine = HttpClient.make((request) =>
      Effect.andThen(client.execute(request), (answer) =>
        slow ? Effect.never : Effect.succeed(answer),
      ),
    );
    const read = yield* makeProjectVocabularyReader(engine);
    const first = yield* Effect.forkChild(read(engineTransport, "/work"));
    yield* TestClock.adjust("2 seconds");
    assert.equal(yield* Fiber.join(first), "");
    slow = false;
    assert.equal(yield* read(engineTransport, "/work"), "");
    assert.lengthOf(asked, 1);
    yield* TestClock.adjust("30 seconds");
    assert.equal(yield* read(engineTransport, "/work"), "words");
  }),
);
