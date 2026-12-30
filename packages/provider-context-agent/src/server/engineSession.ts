/**
 * Reads of one of the context-agent engine's conversations and the commands sent to it.
 *
 * @module provider-context-agent/server/engineSession
 */
import { ContextAgentCommandError } from "@t3tools/contracts/contextAgentBoard";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import {
  ENGINE_FAILURE_MESSAGES,
  engineFailures,
  isEngineSuccess,
  type JsonSchema,
  postToEngine,
  readEngineBody,
  sendToEngine,
  sessionUrl,
} from "./engineHttp.ts";
import { engineRefusalCode } from "./engineRefusals.ts";

/**
 * What one read of the app answered: the value, a conversation the app does not know, or nothing
 * usable (no answer, or one this client cannot read).
 */
export type EngineRead<A> = Data.TaggedEnum<{
  read: { readonly value: A };
  unknownSession: {};
  unread: {};
}>;
interface EngineReadDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: EngineRead<this["A"]>;
}
export const EngineRead = Data.taggedEnum<EngineReadDefinition>();

/** The refusals of a read that say something; any other reads as nothing usable. */
type ReadRefusals<A> = Readonly<Record<string, EngineRead<A>>>;
const UNKNOWN_SESSION: ReadRefusals<never> = { session_not_found: EngineRead.unknownSession() };

/** A read of one route under a conversation, whose path `path` makes of the read's own arguments. */
export const sessionReader = <
  Args extends ReadonlyArray<unknown>,
  S extends JsonSchema,
  Refused = never,
>(
  path: (...args: Args) => string,
  schema: S,
  refusals: ReadRefusals<Refused> = UNKNOWN_SESSION,
) => {
  const decode = Schema.decodeOption(Schema.fromJsonString(schema));
  return (
    httpClient: HttpClient.HttpClient,
    engineUrl: string,
    sessionId: string,
    ...args: Args
  ): Effect.Effect<EngineRead<S["Type"] | Refused>> =>
    sendToEngine(
      httpClient,
      HttpClientRequest.get(sessionUrl(engineUrl, sessionId, path(...args))),
      ENGINE_FAILURE_MESSAGES,
    ).pipe(
      Effect.map((answer) => {
        const read: Option.Option<EngineRead<S["Type"] | Refused>> = isEngineSuccess(answer)
          ? Option.map(decode(answer.body), (value) => EngineRead.read({ value }))
          : Option.flatMap(engineRefusalCode(answer.body), (code) => Record.get(refusals, code));
        return Option.getOrElse(read, () => EngineRead.unread());
      }),
      Effect.orElseSucceed(() => EngineRead.unread()),
    );
};

/** Like `sessionReader`, for a route of the conversation's Goal: null when it has none. */
export const goalReader = <S extends JsonSchema>(path: string, schema: S) =>
  sessionReader(() => path, schema, {
    ...UNKNOWN_SESSION,
    goal_missing: EngineRead.read({ value: null }),
  });

/** The app's refusals of a command a person can act on; any other is `refused`. */
export type CommandRefusals = Readonly<Record<string, ContextAgentCommandError["reason"]>>;

const commandFailures = engineFailures(
  (reason, message) => new ContextAgentCommandError({ reason, message }),
);

/** Posts one command to the conversation; the app's answer is its body. */
export const postSessionCommand = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  command: {
    readonly path: string;
    readonly body: unknown;
    /** What the refusal message names, as in "refused the message". */
    readonly what: string;
    readonly refusals: CommandRefusals;
  },
): Effect.Effect<string, ContextAgentCommandError> =>
  Effect.flatMap(
    postToEngine(
      httpClient,
      sessionUrl(engineUrl, sessionId, command.path),
      command.body,
      commandFailures,
    ),
    (answer) => {
      if (isEngineSuccess(answer)) return Effect.succeed(answer.body);
      const code = engineRefusalCode(answer.body);
      const named = Option.match(code, { onNone: () => "", onSome: (name) => ` ${name}` });
      return Effect.fail(
        new ContextAgentCommandError({
          reason: Option.getOrElse(
            Option.flatMap(code, (name) => Record.get(command.refusals, name)),
            () => "refused",
          ),
          message: `The context-agent engine refused ${command.what} (${answer.status}${named}).`,
        }),
      );
    },
  );

/** Reads what a command's answer says. */
export const readCommandAnswer = <S extends JsonSchema>(schema: S) =>
  readEngineBody(schema, commandFailures);
