import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import {
  ENGINE_MCP_SERVER_NAME,
  makeProjectVocabularyReader,
} from "@t3tools/provider-context-agent/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";

/**
 * The project's vocabulary the context-agent engine keeps, for Claude and Codex threads. It follows
 * the engine's MCP server: a thread without that server could not save an entry it is told to
 * save, so it gets no vocabulary either.
 */
export class ContextAgentProjectVocabulary extends Context.Service<
  ContextAgentProjectVocabulary,
  {
    /** The text to put in the instructions of an agent in `folder`; empty when there is none. */
    readonly promptFor: (input: {
      readonly folder: string;
      /** The MCP servers the agent's thread has on. */
      readonly servers: ReadonlyArray<ResolvedMcpServer>;
    }) => Effect.Effect<string>;
  }
>()("ca-desktop/contextAgent/ContextAgentProjectVocabulary") {}

const make = Effect.gen(function* () {
  const readPrompt = yield* makeProjectVocabularyReader(yield* HttpClient.HttpClient);
  return ContextAgentProjectVocabulary.of({
    promptFor: Effect.fn("ContextAgentProjectVocabulary.promptFor")(function* ({
      folder,
      servers,
    }) {
      const engine = servers.find(({ name }) => name === ENGINE_MCP_SERVER_NAME);
      return engine === undefined ? "" : yield* readPrompt(engine.transport, folder);
    }),
  });
});

export const layer = Layer.effect(ContextAgentProjectVocabulary, make);
