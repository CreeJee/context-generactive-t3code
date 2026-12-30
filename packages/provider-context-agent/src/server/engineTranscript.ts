/**
 * The saved messages of one of a conversation's agents, as the context-agent engine sends them.
 *
 * @module provider-context-agent/server/engineTranscript
 */
import { ContextAgentBoardAgentStatus } from "@t3tools/contracts/contextAgentBoard";
import * as Schema from "effect/Schema";

import type { JsonSchema } from "./engineHttp.ts";
import { EngineRead, sessionReader } from "./engineSession.ts";
import { JsonTaggedUnion } from "./engineUnion.ts";

export const MessagePart = JsonTaggedUnion({
  text: { content: Schema.String },
  thinking: { content: Schema.String },
  "tool-call": {
    id: Schema.String,
    name: Schema.String,
    arguments: Schema.String,
    state: Schema.String,
  },
  "tool-result": {
    toolCallId: Schema.String,
    content: Schema.String,
    state: Schema.Literals(["streaming", "complete", "error"]),
  },
});
export type MessagePart = typeof MessagePart.Type;

/** Clients tell only whether an agent was stopped, not who or what stopped it. */
export const EngineAgentStatus = Schema.Union([
  ContextAgentBoardAgentStatus,
  Schema.Literal("interrupted").transform("cancelled"),
]);

/** The text of a message; `null` stands for a part this client cannot read. */
export const textOf = (parts: ReadonlyArray<MessagePart | null>): string =>
  parts
    .filter(MessagePart.guards.text)
    .map(({ content }) => content)
    .join("\n\n");

/** The longest text a client gets whole; a Goal task's contract with its Goal fits well within. */
const TEXT_LIMIT = 16_000;
export const cutShort = (text: string) =>
  text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT)}\n\n…`;

/**
 * An agent and its newest `limit` messages, read with `page`. An agent the app does not have reads
 * as a conversation it does not know.
 */
export const subagentReader = <S extends JsonSchema>(page: S) =>
  sessionReader(
    (subagentId: string, limit: number) =>
      `subagents/${encodeURIComponent(subagentId)}?limit=${limit}`,
    page,
    {
      session_not_found: EngineRead.unknownSession(),
      subagent_not_found: EngineRead.unknownSession(),
    },
  );
