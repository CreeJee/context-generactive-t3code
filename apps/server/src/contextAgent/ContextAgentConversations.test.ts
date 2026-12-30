import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { makeTestContextAgentEngine } from "@t3tools/provider-context-agent/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerSettings from "../serverSettings.ts";
import { ContextAgentConversations, layer } from "./ContextAgentConversations.ts";

const MAIN = ProviderInstanceId.make("contextAgent");
const WORK = ProviderInstanceId.make("contextAgentWork");
const OFF = ProviderInstanceId.make("contextAgentOff");
const driver = ProviderDriverKind.make("contextAgent");

/** Apps that each hold one project with one conversation; `asked` collects the hosts read. */
const makeApps = (asked: Array<string>) =>
  HttpClient.make((request) => {
    const url = new URL(request.url);
    asked.push(url.host);
    const body =
      url.pathname === "/api/projects"
        ? [{ id: "p1", root: "/work/app", folderMissing: false, permissionMode: "auto" }]
        : [
            {
              id: `conversation-${url.port}`,
              projectId: "p1",
              title: "Earlier work",
              createdAt: "2026-12-01T00:00:00.000Z",
              agent: null,
              archivedAt: null,
              importedFrom: null,
              worktreePath: null,
              branch: null,
              model: null,
              permissionMode: null,
            },
          ];
    return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(body)));
  });

it.effect("lists the conversations of the enabled instances' running apps", () =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const app = yield* makeTestContextAgentEngine({
      [MAIN]: "http://127.0.0.1:5173/",
      // No app runs and none could start: the import goes on without it.
      [WORK]: null,
      [OFF]: "http://127.0.0.1:5190/",
    });
    const settings = ServerSettings.layerTest({
      providerInstances: {
        [MAIN]: { driver, enabled: true, config: {} },
        [WORK]: { driver, enabled: true, config: {} },
        [OFF]: { driver, enabled: false, config: {} },
      },
    });
    const listed = yield* Effect.gen(function* () {
      return yield* (yield* ContextAgentConversations).list;
    }).pipe(
      Effect.provide(
        layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              settings,
              app.layer,
              Layer.succeed(HttpClient.HttpClient, makeApps(asked)),
            ),
          ),
        ),
      ),
    );
    assert.deepStrictEqual(
      listed.map(({ instanceId, conversation }) => [instanceId, conversation.sessionId]),
      [[MAIN, "conversation-5173"]],
    );
    // A turned-off instance's app is not read.
    assert.isFalse(asked.includes("127.0.0.1:5190"));
  }),
);
