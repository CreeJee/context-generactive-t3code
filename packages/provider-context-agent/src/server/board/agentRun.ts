/**
 * A board agent's run as it goes, read from the engine's run events
 * (`GET …/subagents/:subagent/runs/:run/events`), as the chat follows a run of its own: the text and
 * tool calls of the step in progress show before the step is saved.
 */
import type {
  ContextAgentTranscriptMessage,
  ContextAgentTranscriptTool,
} from "@t3tools/contracts/contextAgentBoard";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Filter from "effect/Filter";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Sse from "effect/encoding/Sse";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { readEngineEvents } from "../engineEvents.ts";
import { sessionUrl } from "../engineHttp.ts";

/** Messages from one execution of the subagent, keyed by their saved message IDs. */
export interface LiveAgentRun {
  readonly subagentRunId: string;
  readonly messages: ReadonlyArray<ContextAgentTranscriptMessage>;
}

export interface FollowAgentRunTarget {
  readonly engineUrl: string;
  readonly sessionId: string;
  readonly subagentId: string;
  readonly subagentRunId: string;
}

export interface FollowAgentRunOptions {
  /** How long events gather before the next state goes out; text arrives a few words at a time. */
  readonly flushEvery?: Duration.Input;
  readonly reconnectDelay?: Duration.Input;
}

const FLUSH_EVERY = Duration.millis(100);
const RECONNECT_DELAY = Duration.seconds(1);
/** A run that keeps dropping its connection is left to the saved transcript. */
const RECONNECTS = 5;

/** The events the panel shows; the rest of the run's events change nothing it shows. */
const RunEventData = Schema.Union([
  Schema.Struct({ type: Schema.Literal("TEXT_MESSAGE_START"), messageId: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("TEXT_MESSAGE_CONTENT"),
    messageId: Schema.String,
    delta: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("TOOL_CALL_START"),
    toolCallId: Schema.String,
    toolCallName: Schema.String,
    parentMessageId: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("TOOL_CALL_RESULT"),
    toolCallId: Schema.String,
    content: Schema.String,
  }),
]).pipe(Schema.toTaggedUnion("type"));
type RunEventData = typeof RunEventData.Type;
const decodeRunEvent = Schema.decodeUnknownOption(Schema.fromJsonString(RunEventData));

/** A failed call answers the model with its failure as JSON, as the app's ACP bridge reads it. */
const decodeToolFailure = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String })),
);

type Messages = ReadonlyArray<ContextAgentTranscriptMessage>;

/** Changes message `id`, which is added when the run names it for the first time. */
const writing = (
  messages: Messages,
  id: string,
  change: (message: ContextAgentTranscriptMessage) => ContextAgentTranscriptMessage,
): Messages => {
  const index = messages.findIndex((message) => message.id === id);
  return index < 0
    ? [...messages, change({ id, role: "assistant", text: "", tools: [] })]
    : messages.map((message, at) => (at === index ? change(message) : message));
};

const toolEnded = (
  messages: Messages,
  toolCallId: string,
  state: ContextAgentTranscriptTool["state"],
): Messages =>
  messages.map((message) =>
    message.tools.some((tool) => tool.id === toolCallId)
      ? {
          ...message,
          tools: message.tools.map((tool) => (tool.id === toolCallId ? { ...tool, state } : tool)),
        }
      : message,
  );

/** The messages after one event of the run. */
export const applyRunEvent = (messages: Messages, event: RunEventData): Messages =>
  RunEventData.match(event, {
    TEXT_MESSAGE_START: ({ messageId }) => writing(messages, messageId, (message) => message),
    TEXT_MESSAGE_CONTENT: ({ messageId, delta }) =>
      writing(messages, messageId, (message) => ({ ...message, text: message.text + delta })),
    TOOL_CALL_START: ({ parentMessageId, toolCallId, toolCallName }) =>
      writing(messages, parentMessageId ?? toolCallId, (message) => ({
        ...message,
        tools: [...message.tools, { id: toolCallId, name: toolCallName, state: "running" }],
      })),
    TOOL_CALL_RESULT: ({ toolCallId, content }) =>
      toolEnded(
        messages,
        toolCallId,
        Option.isSome(decodeToolFailure(content)) ? "failed" : "done",
      ),
  });

/**
 * The run's state after each burst of its events, from its start. The stream ends with the run's
 * log, or when the app refuses the run or loses its log; the saved transcript shows the run then.
 */
export const followAgentRun = (
  httpClient: HttpClient.HttpClient,
  target: FollowAgentRunTarget,
  options: FollowAgentRunOptions = {},
): Stream.Stream<LiveAgentRun> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const lastRead = yield* Ref.make("-1");
      const path = `subagents/${encodeURIComponent(target.subagentId)}/runs/${encodeURIComponent(target.subagentRunId)}/events`;
      const request = HttpClientRequest.get(sessionUrl(target.engineUrl, target.sessionId, path));
      // Each connection reads on from the last event the one before it read. A refused run is not
      // this agent's, or its log is gone: nothing more will come.
      const connection = Ref.get(lastRead).pipe(
        Effect.map((after) =>
          readEngineEvents(httpClient, HttpClientRequest.setUrlParam(request, "after", after)),
        ),
        Stream.unwrap,
      );
      const initial = (): LiveAgentRun => ({ subagentRunId: target.subagentRunId, messages: [] });
      return connection.pipe(
        // Any other event is the app's failure event: the run's log could not be read.
        Stream.takeWhile(({ event }) => event === "message"),
        Stream.tap(({ id }) => (id === undefined ? Effect.void : Ref.set(lastRead, id))),
        Stream.retry(
          Schedule.max([
            Schedule.spaced(options.reconnectDelay ?? RECONNECT_DELAY),
            Schedule.recurs(RECONNECTS),
          ]),
        ),
        Stream.catchCause(() => Stream.empty),
        Stream.filterMap(Filter.fromPredicateOption(({ data }: Sse.Event) => decodeRunEvent(data))),
        Stream.groupedWithin(256, options.flushEvery ?? FLUSH_EVERY),
        Stream.scan(initial, (run, events) => ({
          ...run,
          messages: events.reduce(applyRunEvent, run.messages),
        })),
        // The empty state before any event shows nothing new.
        Stream.drop(1),
      );
    }),
  );
