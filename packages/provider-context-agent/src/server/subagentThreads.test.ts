import { assert, describe, it } from "@effect/vitest";
import { parseSessionUpdateEvent } from "@t3tools/provider-acp/server/runtimeModel";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ContextAgentEngineUnavailableError } from "./engine.ts";
import { readSubagentThread, RETRY_PROMPT, subagentUpdateOfCall } from "./subagentThreads.ts";

const callUpdate = (status: "pending" | "completed" | "failed", meta?: Schema.JsonObject) =>
  parseSessionUpdateEvent({
    sessionId: "session-1",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "call-1",
      title: "Run subagent",
      kind: "other",
      status,
      ...(meta === undefined ? {} : { _meta: { "context-agent": meta } }),
    },
  }).events.flatMap((event) =>
    event._tag === "ToolCallUpdated" ? [subagentUpdateOfCall(event.toolCall)] : [],
  )[0];

describe("context-agent subagent calls", () => {
  it("make a child thread once the engine names the subagent", () => {
    const waiting = callUpdate("pending", { subagent: null });
    assert.deepInclude(waiting, { prompt: "", title: null, childSessionId: null });
    assert.deepInclude(
      callUpdate("completed", { subagent: { id: "a1", agent: "helper", task: "Say hi" } }),
      {
        nativeTaskId: "call-1",
        childSessionId: "a1:call-1",
        prompt: "Say hi",
        title: "helper",
        status: "running",
      },
    );
    assert.strictEqual(
      callUpdate("completed", { subagent: { id: "a1", agent: null, task: null } })?.prompt,
      RETRY_PROMPT,
    );
  });

  it("stay tool calls when refused, and so do the calls of an older engine", () => {
    assert.isUndefined(callUpdate("completed", { subagent: null }));
    assert.isUndefined(callUpdate("failed", { subagent: null }));
    assert.isUndefined(callUpdate("completed"));
  });
});

const text = (content: string) => ({ type: "text", content });
const message = (id: string, role: string, ...parts: ReadonlyArray<object>) => ({
  id,
  role,
  parts,
});
const command = {
  type: "tool-call",
  id: "t1",
  name: "run_command",
  arguments: '{"script":"ls"}',
  state: "input-complete",
};

const read = (
  answer: {
    readonly status?: string;
    readonly error?: string | null;
    readonly older?: string | null;
    readonly messages: ReadonlyArray<object>;
  },
  prompt: string,
) => {
  const { status = "running", error = null, older = null, messages } = answer;
  return readSubagentThread(
    {
      engineUrl: Effect.succeed("http://engine.test"),
      httpClient: HttpClient.make((request) =>
        Effect.sync(() => {
          assert.strictEqual(new URL(request.url).pathname, "/api/sessions/session-1/subagents/a1");
          return HttpClientResponse.fromWeb(
            request,
            Response.json({ subagent: { status, lastAnswer: "Last", error }, messages, older }),
          );
        }),
      ),
    },
    { sessionId: "session-1", childSessionId: "a1:call-1", prompt },
  );
};

describe("context-agent subagent transcripts", () => {
  it.effect("show what the subagent thought, ran and said, without its task", () =>
    Effect.gen(function* () {
      const messages = [
        message("m1", "user", text("List it")),
        message("m2", "assistant", { type: "thinking", content: "Look first" }, command),
        message("m3", "app", text("A note of the engine")),
      ];
      const going = yield* read({ messages }, "List it");
      assert.isUndefined(going.ended);
      assert.deepEqual(
        going.entries.map(({ kind, itemId }) => [kind, itemId]),
        [
          ["reasoning", "m2:0"],
          ["tool", "m2:1"],
        ],
      );
      const [, running] = going.entries;
      assert.isTrue(running?.kind === "tool" && running.toolCall.status === "inProgress");
      assert.isTrue(running?.kind === "tool" && running.toolCall.command === "ls");

      const result = { type: "tool-result", toolCallId: "t1", content: "a.txt", state: "complete" };
      const done = yield* read(
        {
          status: "completed",
          messages: [
            ...messages.slice(0, 1),
            message("m2", "assistant", command, result),
            message("m4", "assistant", text("One file")),
          ],
        },
        "List it",
      );
      assert.deepEqual(done.ended, { status: "completed", result: "Last" });
      assert.isTrue(
        done.entries[0]?.kind === "tool" && done.entries[0].toolCall.status === "completed",
      );
      assert.deepInclude(done.entries[1], { kind: "assistant_message", text: "One file" });

      const stopped = yield* read({ status: "interrupted", messages }, "List it");
      assert.strictEqual(stopped.ended?.status, "cancelled");
      assert.deepInclude(stopped.entries[1], { projectedStatus: "interrupted" });
      const failed = yield* read({ status: "failed", error: "No quota", messages }, "List it");
      assert.deepEqual(failed.ended, { status: "failed", result: "No quota" });
    }),
  );

  it.effect("show results as the conversation's own calls do, not as the model's JSON", () =>
    Effect.gen(function* () {
      const call = (id: string, name: string, args: string, content: string) => [
        { type: "tool-call", id, name, arguments: args, state: "input-complete" },
        { type: "tool-result", toolCallId: id, content, state: "complete" },
      ];
      const { entries } = yield* read(
        {
          status: "completed",
          messages: [
            message("m1", "user", text("Test it")),
            message(
              "m2",
              "assistant",
              ...call(
                "t1",
                "run_command",
                '{"script":"npm test"}',
                '{"status":"failed","exitCode":2,"stdout":"1 failed","stderr":""}',
              ),
              ...call(
                "t2",
                "search_files",
                '{"query":"a"}',
                '{"matches":[{"path":"a.ts","line":3,"text":"let a"}]}',
              ),
              ...call("t3", "web_search", '{"query":"effect"}', '{"results":[]}'),
            ),
          ],
        },
        "Test it",
      );
      const [ran, searched, web] = entries.flatMap((entry) =>
        entry.kind === "tool" ? [entry.toolCall] : [],
      );
      assert.strictEqual(ran?.status, "failed");
      assert.deepEqual(ran?.data.rawOutput, { output: "1 failed", exitCode: 2 });
      assert.include(JSON.stringify(searched?.data.content), "a.ts:3:let a");
      assert.deepEqual(web?.data.rawInput, { query: "effect", variant: "web_search" });
    }),
  );

  it.effect("keep each task of a named helper in the thread of its own call", () =>
    Effect.gen(function* () {
      const messages = [
        message("m1", "user", text("First")),
        message("m2", "assistant", text("First done")),
        message("m3", "user", text("Second")),
        message("m4", "assistant", text("On it")),
      ];
      const first = yield* read({ messages }, "First");
      assert.deepEqual(
        first.entries.map(({ itemId }) => itemId),
        ["m2:0"],
      );
      assert.deepEqual(first.ended, { status: "completed", result: "First done" });
      const second = yield* read({ messages }, "Second");
      assert.deepEqual(
        second.entries.map(({ itemId }) => itemId),
        ["m4:0"],
      );
      assert.isUndefined(second.ended);
      // A busy helper has not read the third task yet, so there is nothing of it to show.
      assert.deepEqual(yield* read({ messages }, "Third"), { entries: [], ended: undefined });
      // The task itself was pushed off the page by the work on it.
      const long = yield* read({ messages: messages.slice(3), older: "m3" }, "Second");
      assert.lengthOf(long.entries, 1);
    }),
  );

  it.effect("end with the agent the app no longer has, and wait for an app that is down", () =>
    Effect.gen(function* () {
      const call = { sessionId: "session-1", childSessionId: "a1:call-1", prompt: "List it" };
      const gone = yield* readSubagentThread(
        {
          engineUrl: Effect.succeed("http://engine.test"),
          httpClient: HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ error: "subagent_not_found" }, { status: 404 }),
              ),
            ),
          ),
        },
        call,
      );
      assert.strictEqual(gone.ended?.status, "cancelled");
      const down = yield* readSubagentThread(
        {
          engineUrl: Effect.fail(new ContextAgentEngineUnavailableError({ detail: "It stopped." })),
          httpClient: HttpClient.make(() => Effect.die("no app to ask")),
        },
        call,
      );
      assert.deepEqual(down, { entries: [] });
    }),
  );
});
