import type { McpServerTransport } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { readProjectGlossaryPrompt } from "./projectGlossary.ts";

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

it.effect("reads the folder's glossary from the engine whose MCP server the agent has", () =>
  Effect.gen(function* () {
    const { client, asked } = appAnswering(200, { prompt: "[Project glossary]\n- 주문: ..." });
    assert.equal(
      yield* readProjectGlossaryPrompt(client, engineTransport, "/work/my shop"),
      "[Project glossary]\n- 주문: ...",
    );
    assert.equal(new URL(asked[0] ?? "").searchParams.get("folder"), "/work/my shop");
    assert.equal(new URL(asked[0] ?? "").pathname, "/api/projects/glossary");
  }),
);

it.effect("gives nothing when the engine is too old to be asked", () =>
  Effect.gen(function* () {
    const { client } = appAnswering(404, { error: "not_found" });
    assert.equal(yield* readProjectGlossaryPrompt(client, engineTransport, "/work"), "");
  }),
);

it.effect("names the folder to no server but the engine on this machine", () =>
  Effect.gen(function* () {
    const { client, asked } = appAnswering(200, { prompt: "words" });
    const elsewhere: McpServerTransport = { ...engineTransport, url: "https://example.com/mcp" };
    assert.equal(yield* readProjectGlossaryPrompt(client, elsewhere, "/work"), "");
    assert.deepEqual(asked, []);
  }),
);
