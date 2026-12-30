import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { modelChanges } from "./engineEvents.ts";

const changed = (change: object) => `event: changed\ndata: ${JSON.stringify(change)}\n\n`;

describe("context-agent engine events", () => {
  it.effect("announces only what may change the models: an opened stream, models and sign-in", () =>
    Effect.gen(function* () {
      const frames = [
        'event: ready\ndata: {"revision":3}\n\n',
        changed({ scope: "session", projectId: "p", sessionId: "s", topic: "all" }),
        changed({ scope: "project", projectId: "p", topic: "sessions" }),
        changed({ scope: "global", topic: "boardSettings" }),
        'event: heartbeat\ndata: {"at":1}\n\n',
        ": keep-alive\n\n",
        "event: changed\ndata: not json\n\n",
        `id: 4\n${changed({ scope: "global", topic: "models", revision: 4 })}`,
        changed({ scope: "global", topic: "auth" }),
        changed({ scope: "global", topic: "all" }),
      ];
      const client = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(frames.join("")))),
      );
      const topics = yield* modelChanges(client, "http://127.0.0.1:5173").pipe(
        Stream.take(4),
        Stream.runCollect,
      );
      assert.deepEqual(topics, ["all", "models", "auth", "all"]);
    }),
  );
});
