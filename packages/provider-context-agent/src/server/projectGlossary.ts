/**
 * A project's glossary as the engine writes it into its own conversations' prompts, read for
 * another agent that works in the project's folder.
 *
 * @module provider-context-agent/server/projectGlossary
 */
import type { McpServerTransport } from "@t3tools/contracts/agentTools";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { engineMcpUrl } from "./engineMcpServer.ts";
import { type EngineFailures, readEngineAnswer, sendToEngine } from "./settings/engineHttp.ts";

const ProjectGlossaryAnswer = Schema.Struct({ prompt: Schema.String });

/** A turn waits for the glossary, so an app that is slow to answer is passed over. */
const GLOSSARY_TIMEOUT = "2 seconds";
/** How long turns start without asking an app that was too slow, so each does not wait again. */
const SLOW_APP_PAUSE = Duration.seconds(30);

/** The app's base URL when `transport` is its MCP endpoint on this machine (`engineMcpUrl`). */
const engineAppUrlOf = (transport: McpServerTransport): Option.Option<string> => {
  if (transport.type !== "http" || !transport.url.endsWith("/mcp")) return Option.none();
  const appUrl = transport.url.slice(0, -"/mcp".length);
  return Option.as(engineMcpUrl(appUrl), appUrl);
};

const failures: EngineFailures<string> = {
  unreachable: () => "The context-agent app did not answer.",
  refused: (message) => message,
};

/**
 * Reads the glossary text for an agent in `folder`, from the engine whose MCP server the agent has.
 * Empty when the engine has none for the folder, does not answer, or is too old to be asked. An
 * engine that was too slow to answer is not asked again for a while.
 */
export const makeProjectGlossaryReader = Effect.fnUntraced(function* (
  httpClient: HttpClient.HttpClient,
) {
  const slowApp = yield* Ref.make({ appUrl: "", askAgainAt: 0 });
  return Effect.fn("ContextAgent.readProjectGlossaryPrompt")(function* (
    transport: McpServerTransport,
    folder: string,
  ) {
    const appUrl = engineAppUrlOf(transport);
    if (Option.isNone(appUrl)) return "";
    const slow = yield* Ref.get(slowApp);
    if (slow.appUrl === appUrl.value && (yield* Clock.currentTimeMillis) < slow.askAgainAt)
      return "";
    const request = HttpClientRequest.get(`${appUrl.value}/api/projects/glossary`).pipe(
      HttpClientRequest.setUrlParam("folder", folder),
    );
    return yield* sendToEngine(httpClient, request, failures).pipe(
      Effect.flatMap(readEngineAnswer(ProjectGlossaryAnswer, failures)),
      Effect.map(({ prompt }) => prompt),
      Effect.timeoutOrElse({
        duration: GLOSSARY_TIMEOUT,
        orElse: () =>
          Clock.currentTimeMillis.pipe(
            Effect.flatMap((now) =>
              Ref.set(slowApp, {
                appUrl: appUrl.value,
                askAgainAt: now + Duration.toMillis(SLOW_APP_PAUSE),
              }),
            ),
            Effect.andThen(Effect.fail("The context-agent app took too long to answer.")),
          ),
      }),
      Effect.catch((reason) =>
        Effect.logDebug("A turn starts without the project's glossary", { reason }).pipe(
          Effect.as(""),
        ),
      ),
    );
  });
});
