/**
 * The subagents a conversation's turn gives work (`run_subagent`, `resume_subagent`), as T3 child
 * threads. The bridge marks such a tool call with the subagent that took it; the subagent's own
 * conversation and how it ended are read from the app.
 *
 * @module provider-context-agent/server/subagentThreads
 */
import type {
  AcpAdapterFlavor,
  AcpAdapterSubagentUpdate,
  AcpSubagentTranscriptEnd,
  AcpSubagentTranscriptEntry,
} from "@t3tools/provider-acp/server/adapter";
import {
  type AcpToolCallState,
  parseSessionUpdateEvent,
} from "@t3tools/provider-acp/server/runtimeModel";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as EffectAcpSchema from "effect-acp/schema";
import type * as HttpClient from "effect/http/HttpClient";

import { cutShort, EngineRead, readSession } from "./board/engineBoard.ts";
import { withCommandAnswer } from "./commandAnswers.ts";
import type { ContextAgentAppUnavailableError } from "./engineApp.ts";
import { JsonTaggedUnion } from "./engineUnion.ts";

type SubagentTranscript = Effect.Success<
  ReturnType<NonNullable<AcpAdapterFlavor["readSubagentTranscript"]>>
>;

/** The newest messages read at a time; the app gives at most 500. */
const MESSAGE_PAGE = 200;

/** What the child thread shows in place of a task when the call retries an earlier one. */
export const RETRY_PROMPT = "Retry the unfinished task.";

/** `_meta["context-agent"].subagent` of a call that gives a subagent work; absent on any other. */
const decodeSubagentCall = Schema.decodeUnknownOption(
  Schema.Struct({
    "context-agent": Schema.Struct({
      subagent: Schema.NullOr(
        Schema.Struct({
          id: Schema.NonEmptyString,
          agent: Schema.NullOr(Schema.String),
          task: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  }),
);

/**
 * A named helper keeps one conversation for all its tasks, and a child thread shows one call's.
 * So the child's session is named by both: the engine's id for the agent, then the call's.
 */
const childSessionIdOf = (agentId: string, toolCallId: string) => `${agentId}:${toolCallId}`;
export const subagentIdOf = (childSessionId: string) => childSessionId.split(":", 1)[0] ?? "";

/**
 * The child thread a tool call stands for. A call that has not named its subagent yet shows
 * nothing, and one that ended without a subagent (refused or failed) shows as the tool call it is.
 */
export const subagentUpdateOfCall = (
  tool: AcpToolCallState,
): AcpAdapterSubagentUpdate | undefined => {
  const call = Option.getOrUndefined(decodeSubagentCall(tool.data.meta));
  if (call === undefined) return undefined;
  const { subagent } = call["context-agent"];
  if (subagent !== null) {
    return {
      nativeTaskId: tool.toolCallId,
      childSessionId: childSessionIdOf(subagent.id, tool.toolCallId),
      prompt: subagent.task ?? RETRY_PROMPT,
      title: subagent.agent,
      model: null,
      status: "running",
      result: null,
    };
  }
  if (tool.status === "completed" || tool.status === "failed") return undefined;
  // An update without a prompt and title makes no child thread, and keeps the call's row away.
  return {
    nativeTaskId: tool.toolCallId,
    childSessionId: null,
    prompt: "",
    title: null,
    model: null,
    status: "running",
    result: null,
  };
};

const MessagePart = JsonTaggedUnion({
  text: { content: Schema.String },
  thinking: { content: Schema.String },
  "tool-call": { id: Schema.String, name: Schema.String, arguments: Schema.String },
  "tool-result": {
    toolCallId: Schema.String,
    content: Schema.String,
    state: Schema.Literals(["streaming", "complete", "error"]),
  },
});
type MessagePart = typeof MessagePart.Type;
type ToolCallPart = (typeof MessagePart.cases)["tool-call"]["Type"];
type ToolResultPart = (typeof MessagePart.cases)["tool-result"]["Type"];
const decodePart = Schema.decodeUnknownOption(MessagePart);

const SubagentPage = Schema.Struct({
  subagent: Schema.Struct({
    status: Schema.Literals(["running", "completed", "failed", "cancelled", "interrupted"]),
    lastAnswer: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
  }),
  messages: Schema.Array(
    Schema.Struct({ id: Schema.String, role: Schema.String, parts: Schema.Array(Schema.Unknown) }),
  ),
  /** Names the page before this one; null when these are all the messages. */
  older: Schema.NullOr(Schema.String),
});
type SubagentPage = typeof SubagentPage.Type;
const decodePage = Schema.decodeUnknownOption(Schema.fromJsonString(SubagentPage));

interface Message {
  readonly id: string;
  readonly role: string;
  /** The place of a part names its entry, so a part this client cannot read keeps its place. */
  readonly parts: ReadonlyArray<Option.Option<MessagePart>>;
}

const textOf = (message: Message) =>
  Arr.getSomes(message.parts)
    .filter(MessagePart.guards.text)
    .map(({ content }) => content)
    .join("\n\n");

interface CallMessages {
  readonly messages: ReadonlyArray<Message>;
  /** The agent took on a later task, so this call's work is over whatever the agent does now. */
  readonly followed: boolean;
}

/** The messages that answer one call, out of an agent's conversation that may hold several. */
const messagesOfCall = (page: SubagentPage, prompt: string): CallMessages => {
  const messages = page.messages.map((message) => ({
    id: message.id,
    role: message.role,
    parts: message.parts.map((part) => decodePart(part)),
  }));
  const asksThisCall = (message: Message) =>
    message.role === "user" &&
    // The engine words a retry's message itself; the newest one is the retry's.
    (prompt === RETRY_PROMPT || textOf(message).trim() === prompt.trim());
  return Option.match(Arr.findLastIndex(messages, asksThisCall), {
    onNone: () => ({
      // Without the call's own message, either newer ones pushed it off the page or a busy helper
      // has not read it yet, and then the page shows the work of an earlier call.
      messages: page.older === null && page.subagent.status === "running" ? [] : messages,
      followed: false,
    }),
    onSome: (asked) => {
      const after = messages.slice(asked + 1);
      return Option.match(
        Arr.findFirstIndex(after, ({ role }) => role === "user"),
        {
          onNone: () => ({ messages: after, followed: false }),
          onSome: (next) => ({ messages: after.slice(0, next), followed: true }),
        },
      );
    },
  });
};

/** The kinds the engine's bridge gives the calls of the conversation itself (`acp/tool-view.ts`). */
const TOOL_KINDS: Readonly<Record<string, EffectAcpSchema.ToolKind>> = {
  run_command: "execute",
  run_shell: "execute",
  run_code: "execute",
  run_skill: "execute",
  read_file: "read",
  read_outside_file: "read",
  read_evidence: "read",
  read_skill: "read",
  read_tool_result: "read",
  trace_evidence: "read",
  list_files: "search",
  search_files: "search",
  list_outside_files: "search",
  search_outside_file: "search",
  write_file: "edit",
  edit_file: "edit",
  write_outside_file: "edit",
  delete_file: "delete",
  delete_outside_file: "delete",
  kagi_search: "search",
  web_search: "search",
  kagi_extract: "fetch",
  web_fetch: "fetch",
};
/** Searches of the web, which T3 tells from searches of files by `rawInput.variant`. */
const WEB_SEARCHES: ReadonlySet<string> = new Set(["kagi_search", "web_search"]);

const decodeArguments = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeSubject = Schema.decodeUnknownOption(
  Schema.Struct({
    script: Schema.optional(Schema.String),
    code: Schema.optional(Schema.String),
    path: Schema.optional(Schema.String),
    query: Schema.optional(Schema.String),
  }),
);

const decodeCommandResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      status: Schema.String,
      exitCode: Schema.NullOr(Schema.Finite),
      stdout: Schema.String,
      stderr: Schema.String,
    }),
  ),
);
const decodeFileResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ content: Schema.String })),
);
const decodeListing = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ paths: Schema.Array(Schema.String) })),
);
const decodeMatches = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      matches: Schema.Array(
        Schema.Struct({ path: Schema.String, line: Schema.Finite, text: Schema.String }),
      ),
    }),
  ),
);

interface ResultView {
  readonly text: string;
  readonly failed?: boolean;
  readonly rawOutput?: { readonly output: string; readonly exitCode?: number };
}

const commandView = (content: string): Option.Option<ResultView> =>
  Option.map(decodeCommandResult(content), ({ status, exitCode, stdout, stderr }) => {
    const output = cutShort([stdout, stderr].filter((stream) => stream !== "").join("\n"));
    return {
      text: output,
      failed: status !== "succeeded",
      rawOutput: { output, ...(exitCode === null ? {} : { exitCode }) },
    };
  });
const fileView = (content: string): Option.Option<ResultView> =>
  Option.map(decodeFileResult(content), (file) => ({ text: file.content }));
const searchView = (content: string): Option.Option<ResultView> =>
  Option.orElse(
    Option.map(decodeListing(content), ({ paths }) => ({ text: paths.join("\n") })),
    () =>
      Option.map(decodeMatches(content), ({ matches }) => ({
        text: matches.map(({ path, line, text }) => `${path}:${line}:${text}`).join("\n"),
      })),
  );
const RESULT_VIEWS: Partial<
  Record<EffectAcpSchema.ToolKind, (content: string) => Option.Option<ResultView>>
> = { execute: commandView, read: fileView, search: searchView };

/** A result as the bridge shows one of the conversation itself; the app gives the model's JSON. */
const resultView = (kind: EffectAcpSchema.ToolKind, content: string): ResultView =>
  Option.getOrElse(RESULT_VIEWS[kind]?.(content) ?? Option.none(), () => ({ text: content }));

/** One call as the shared adapter keeps the calls of the conversation itself. */
const toolCallState = (
  sessionId: string,
  call: ToolCallPart,
  result: ToolResultPart | undefined,
  agentRuns: boolean,
): ReadonlyArray<AcpToolCallState> => {
  const input = Option.getOrElse(decodeArguments(call.arguments), () => ({}));
  const subject = Option.getOrUndefined(decodeSubject(input));
  const command = subject?.script ?? subject?.code;
  const kind = TOOL_KINDS[call.name] ?? "other";
  const searchesWeb = WEB_SEARCHES.has(call.name);
  const view = result === undefined ? undefined : resultView(kind, result.content);
  const status =
    result?.state === "complete"
      ? view?.failed === true
        ? "failed"
        : "completed"
      : result?.state === "error" || !agentRuns
        ? "failed"
        : "in_progress";
  return parseSessionUpdateEvent({
    sessionId,
    update: {
      sessionUpdate: "tool_call",
      toolCallId: call.id,
      // T3 puts the query after the title of a web search by itself.
      title: searchesWeb ? "Web search" : (command ?? subject?.path ?? subject?.query ?? call.name),
      kind,
      status,
      // T3 reads a command from `command`; the engine's tools call it `script` or `code`.
      rawInput: {
        ...input,
        ...(command === undefined ? {} : { command }),
        ...(searchesWeb ? { variant: "web_search" } : {}),
      },
      ...(view?.rawOutput === undefined ? {} : { rawOutput: view.rawOutput }),
      ...(view === undefined
        ? {}
        : {
            content: [{ type: "content", content: { type: "text", text: cutShort(view.text) } }],
          }),
    },
  }).events.flatMap((event) =>
    event._tag === "ToolCallUpdated" ? [withCommandAnswer(event.toolCall)] : [],
  );
};

const entriesOf = (
  sessionId: string,
  messages: ReadonlyArray<Message>,
  agentRuns: boolean,
): ReadonlyArray<AcpSubagentTranscriptEntry> => {
  const answers = messages.filter(({ role }) => role === "assistant");
  const results = new Map(
    answers
      .flatMap(({ parts }) => Arr.getSomes(parts))
      .filter(MessagePart.guards["tool-result"])
      .map((result) => [result.toolCallId, result] as const),
  );
  return answers.flatMap((message) =>
    message.parts.flatMap((part, place) => {
      const itemId = `${message.id}:${place}`;
      return Option.match(part, {
        onNone: (): ReadonlyArray<AcpSubagentTranscriptEntry> => [],
        onSome: MessagePart.match({
          text: ({ content }): ReadonlyArray<AcpSubagentTranscriptEntry> =>
            content.trim() === "" ? [] : [{ kind: "assistant_message", itemId, text: content }],
          thinking: ({ content }): ReadonlyArray<AcpSubagentTranscriptEntry> =>
            content.trim() === ""
              ? []
              : [{ kind: "reasoning", itemId, text: content, status: "completed" }],
          "tool-call": (call): ReadonlyArray<AcpSubagentTranscriptEntry> => {
            const result = results.get(call.id);
            return toolCallState(sessionId, call, result, agentRuns).map((toolCall) => ({
              kind: "tool",
              itemId,
              toolCall,
              // A call the agent stopped in has no result, and did not fail by itself.
              projectedStatus: result === undefined && !agentRuns ? "interrupted" : undefined,
            }));
          },
          "tool-result": (): ReadonlyArray<AcpSubagentTranscriptEntry> => [],
        }),
      });
    }),
  );
};

const END_STATUSES = {
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "cancelled",
} satisfies Record<
  Exclude<SubagentPage["subagent"]["status"], "running">,
  AcpSubagentTranscriptEnd["status"]
>;

const endOf = (
  { subagent }: SubagentPage,
  { messages, followed }: CallMessages,
): AcpSubagentTranscriptEnd | undefined => {
  if (followed) {
    const answer = Arr.findLast(messages.map(textOf), (text) => text.trim() !== "");
    return { status: "completed", result: Option.getOrNull(answer) };
  }
  if (subagent.status === "running") return undefined;
  const status = END_STATUSES[subagent.status];
  return { status, result: status === "failed" ? subagent.error : subagent.lastAnswer };
};

/**
 * One call's part of its subagent's conversation, and how it ended once it did. An app that does
 * not answer says nothing yet; one that no longer has the agent ends the child thread.
 */
export const readSubagentThread = Effect.fn("contextAgent.readSubagentThread")(function* (
  app: {
    readonly httpClient: HttpClient.HttpClient;
    readonly appUrl: Effect.Effect<string, ContextAgentAppUnavailableError>;
  },
  call: {
    readonly sessionId: string;
    readonly childSessionId: string | null;
    readonly prompt: string;
  },
): Effect.fn.Return<SubagentTranscript> {
  const appUrl = yield* Effect.option(app.appUrl);
  if (call.childSessionId === null || Option.isNone(appUrl)) return { entries: [] };
  const read = yield* readSession(
    app.httpClient,
    appUrl.value,
    call.sessionId,
    `subagents/${encodeURIComponent(subagentIdOf(call.childSessionId))}?limit=${MESSAGE_PAGE}`,
    decodePage,
    ["session_not_found", "subagent_not_found"],
  );
  return EngineRead.$match(read, {
    unread: (): SubagentTranscript => ({ entries: [] }),
    unknownSession: (): SubagentTranscript => ({
      entries: [],
      ended: { status: "cancelled", result: null },
    }),
    read: ({ value: page }): SubagentTranscript => {
      const answered = messagesOfCall(page, call.prompt);
      const ended = endOf(page, answered);
      return {
        entries: entriesOf(call.sessionId, answered.messages, ended === undefined),
        ended,
      };
    },
  });
});
