/**
 * One request to the context-agent engine's HTTP API and the reading of its answer. Each caller names
 * its own errors.
 *
 * @module provider-context-agent/server/engineHttp
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { engineRefusalCode, engineRefusalMessage } from "./engineRefusals.ts";

const REQUEST_TIMEOUT = "30 seconds";

export const normalizeEngineUrl = (engineUrl: string): string =>
  engineUrl.trim().replace(/\/+$/, "");

/** The URL of one of the engine's conversations, or of a route under it. */
export const sessionUrl = (engineUrl: string, sessionId: string, path = ""): string =>
  `${normalizeEngineUrl(engineUrl)}/api/sessions/${encodeURIComponent(sessionId)}${path === "" ? "" : `/${path}`}`;

export interface EngineAnswer {
  readonly status: number;
  readonly body: string;
}

/** What a caller fails with when the app is silent or refuses. */
export interface EngineFailures<E> {
  readonly unreachable: () => E;
  /** `message` is the user's words for the refusal. */
  readonly refused: (message: string) => E;
}

export const engineFailures = <E>(
  failure: (reason: "unreachable" | "refused", message: string) => E,
): EngineFailures<E> => ({
  unreachable: () => failure("unreachable", "The context-agent engine did not answer."),
  refused: (message) => failure("refused", message),
});

/** The failures as the user's words alone, for a caller that only logs or drops them. */
export const ENGINE_FAILURE_MESSAGES = engineFailures((_reason, message) => message);

export type JsonSchema = Schema.Top & { readonly DecodingServices: never };

/** Sends one request; a silent app is `unreachable`. No request detail is kept. */
export const sendToEngine = <E>(
  httpClient: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
  failures: EngineFailures<E>,
): Effect.Effect<EngineAnswer, E> =>
  Effect.scoped(
    httpClient
      .execute(request)
      .pipe(
        Effect.flatMap((response) =>
          Effect.map(response.text, (body): EngineAnswer => ({ status: response.status, body })),
        ),
      ),
  ).pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.catchCause(() => Effect.fail(failures.unreachable())),
  );

/** The app's answer to a POST of `body`, or of nothing, whatever its status. */
export const postToEngine = <E>(
  httpClient: HttpClient.HttpClient,
  url: string,
  body: unknown,
  failures: EngineFailures<E>,
): Effect.Effect<EngineAnswer, E> => {
  const request = HttpClientRequest.post(url);
  return sendToEngine(
    httpClient,
    body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body),
    failures,
  );
};

/** Whether the app is too old to have the route, rather than not having what was asked for. */
export const isRouteMissing = ({ status, body }: EngineAnswer): boolean => {
  if (status !== 404) return false;
  const code = Option.getOrUndefined(engineRefusalCode(body));
  return code !== "project_not_found" && code !== "memory_entry_not_found";
};

/** Whether the app did what was asked: 200, 201 for something new, or 202 for a change under way. */
export const isEngineSuccess = ({ status }: EngineAnswer): boolean => status >= 200 && status < 300;

/** The body of a success, whatever it says; any other status is the app's refusal. */
export const acceptEngineAnswer =
  <E>(failures: EngineFailures<E>) =>
  (answer: EngineAnswer): Effect.Effect<string, E> =>
    isEngineSuccess(answer)
      ? Effect.succeed(answer.body)
      : Effect.fail(failures.refused(engineRefusalMessage(answer.body)));

/** A success's body read with `schema`. */
export const readEngineBody =
  <S extends JsonSchema, E>(schema: S, failures: EngineFailures<E>) =>
  (body: string): Effect.Effect<S["Type"], E> =>
    Effect.fromOption(Schema.decodeOption(Schema.fromJsonString(schema))(body), () =>
      failures.refused("The context-agent engine's answer was unreadable."),
    );

/** A success read with `schema`; any other status is the app's refusal. */
export const readEngineAnswer =
  <S extends JsonSchema, E>(schema: S, failures: EngineFailures<E>) =>
  (answer: EngineAnswer): Effect.Effect<S["Type"], E> =>
    Effect.flatMap(acceptEngineAnswer(failures)(answer), readEngineBody(schema, failures));

/** The app's answer to a GET of `url`, read with `schema`. */
export const getFromEngine = <S extends JsonSchema, E>(
  httpClient: HttpClient.HttpClient,
  url: string,
  schema: S,
  failures: EngineFailures<E>,
): Effect.Effect<S["Type"], E> =>
  Effect.flatMap(
    sendToEngine(httpClient, HttpClientRequest.get(url), failures),
    readEngineAnswer(schema, failures),
  );

/** Like `getFromEngine`, but none where the app is silent, refuses or answers unusable JSON. */
export const readFromEngine = <S extends JsonSchema>(
  httpClient: HttpClient.HttpClient,
  url: string,
  schema: S,
): Effect.Effect<Option.Option<S["Type"]>> =>
  Effect.option(getFromEngine(httpClient, url, schema, ENGINE_FAILURE_MESSAGES));

/** The app's whole answer to a GET of `url` as it sent it, or none where it is silent or refuses. */
export const readTextFromEngine = (
  httpClient: HttpClient.HttpClient,
  url: string,
): Effect.Effect<Option.Option<string>> =>
  sendToEngine(httpClient, HttpClientRequest.get(url), ENGINE_FAILURE_MESSAGES).pipe(
    Effect.flatMap(acceptEngineAnswer(ENGINE_FAILURE_MESSAGES)),
    Effect.option,
  );
