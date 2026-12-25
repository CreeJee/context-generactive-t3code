import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import {
  ENGINE_MCP_SERVER_NAME,
  makeProjectGlossaryReader,
} from "@t3tools/provider-context-agent/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";

/**
 * The project's glossary the context-agent engine keeps, for Claude and Codex threads. It follows
 * the engine's MCP server: a thread without that server could not save a word it is told to save,
 * so it gets no glossary either.
 */
export class ContextAgentProjectGlossary extends Context.Service<
  ContextAgentProjectGlossary,
  {
    /** The text to put in the instructions of an agent in `folder`; empty when there is none. */
    readonly promptFor: (input: {
      readonly folder: string;
      /** The MCP servers the agent's thread has on. */
      readonly servers: ReadonlyArray<ResolvedMcpServer>;
    }) => Effect.Effect<string>;
  }
>()("ca-desktop/contextAgent/ContextAgentProjectGlossary") {}

const make = Effect.gen(function* () {
  const readPrompt = yield* makeProjectGlossaryReader(yield* HttpClient.HttpClient);
  return ContextAgentProjectGlossary.of({
    promptFor: Effect.fn("ContextAgentProjectGlossary.promptFor")(function* ({ folder, servers }) {
      const engine = servers.find(({ name }) => name === ENGINE_MCP_SERVER_NAME);
      return engine === undefined ? "" : yield* readPrompt(engine.transport, folder);
    }),
  });
});

export const layer = Layer.effect(ContextAgentProjectGlossary, make);
