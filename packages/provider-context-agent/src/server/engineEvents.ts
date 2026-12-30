/**
 * The context-agent engine's event streams. Its change streams name the topics that changed, for the
 * app itself or for one conversation; what changed is read again over its HTTP API.
 *
 * @module provider-context-agent/server/engineEvents
 */
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Filter from "effect/Filter";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Sse from "effect/encoding/Sse";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { normalizeEngineUrl, sessionUrl } from "./engineHttp.ts";

/** The app sends a heartbeat every 15 seconds, so a change stream silent this long is gone. */
const SILENCE_LIMIT = Duration.seconds(45);
/** The wait before connecting again once the app is not running or the stream ended. */
const RECONNECT_DELAY = Duration.seconds(5);

/** Anything may have changed: the stream opened, and none was open before it. */
export const ALL_TOPICS = "all";

/** The events of one answer to a GET; empty when the app refuses it. */
export const readEngineEvents = (
  httpClient: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
) =>
  httpClient.execute(HttpClientRequest.setHeaders(request, { accept: "text/event-stream" })).pipe(
    Effect.map((response) =>
      response.status === 200
        ? response.stream.pipe(Stream.decodeText, Stream.pipeThroughChannel(Sse.decode()))
        : Stream.empty,
    ),
    Stream.unwrap,
    Stream.provideService(HttpClient.TracerDisabledWhen, () => true),
  );

const topicChangedIn = (scope: "global" | "session") => {
  const decodeChange = Schema.decodeOption(
    Schema.fromJsonString(Schema.Struct({ scope: Schema.Literal(scope), topic: Schema.String })),
  );
  return ({ event, data }: Sse.Event): Option.Option<string> =>
    Match.value(event).pipe(
      Match.when("ready", () => Option.some(ALL_TOPICS)),
      Match.when("changed", () => Option.map(decodeChange(data), ({ topic }) => topic)),
      Match.orElse(() => Option.none()),
    );
};

/** The changed topics of `scope`, connecting again whenever the stream ends; it never fails. */
const changedTopics = (
  httpClient: HttpClient.HttpClient,
  url: string,
  scope: "global" | "session",
  reconnectDelay: Duration.Input = RECONNECT_DELAY,
): Stream.Stream<string> =>
  readEngineEvents(httpClient, HttpClientRequest.get(url)).pipe(
    Stream.timeout(SILENCE_LIMIT),
    Stream.filterMap(Filter.fromPredicateOption(topicChangedIn(scope))),
    Stream.catchCause(() => Stream.empty),
    Stream.repeat(Schedule.spaced(reconnectDelay)),
  );

/** The topics of the app's own settings, accounts and models that change (`GET /api/events`). */
export const appChanges = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
): Stream.Stream<string> =>
  changedTopics(httpClient, `${normalizeEngineUrl(engineUrl)}/api/events`, "global");

/** The topics of one conversation that change (`GET /api/sessions/:session/events`). */
export const conversationChanges = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  reconnectDelay?: Duration.Input,
): Stream.Stream<string> =>
  changedTopics(httpClient, sessionUrl(engineUrl, sessionId, "events"), "session", reconnectDelay);

/**
 * The topics after which the provider's models may differ: the app's models, endpoints, accounts
 * or selection, and its sign-in state.
 */
export const MODEL_TOPICS: ReadonlyArray<string> = ["models", "auth"];

/** The app's changes that may change the provider's models. */
export const modelChanges = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
): Stream.Stream<string> =>
  Stream.filter(
    appChanges(httpClient, engineUrl),
    (topic) => topic === ALL_TOPICS || MODEL_TOPICS.includes(topic),
  );
