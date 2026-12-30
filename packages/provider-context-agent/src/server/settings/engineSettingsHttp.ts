/**
 * Reading and changing one of the context-agent engine's settings (`/api/settings/*`), failing with
 * the settings relay's error.
 *
 * @module provider-context-agent/server/settings/engineSettingsHttp
 */
import { ContextAgentEngineSettingsError } from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import {
  acceptEngineAnswer,
  type EngineAnswer,
  engineFailures,
  isEngineSuccess,
  normalizeEngineUrl,
  postToEngine,
  readEngineAnswer,
  sendToEngine,
} from "../engineHttp.ts";
import { engineRefusalCode } from "../engineRefusals.ts";

export const settingsError = (reason: ContextAgentEngineSettingsError["reason"], message: string) =>
  new ContextAgentEngineSettingsError({ reason, message });

const failures = engineFailures(settingsError);

/** The app's answer to a GET of `path`, whatever its status; a silent app fails. */
export const getEngineSettingAnswer = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  path: string,
): Effect.Effect<EngineAnswer, ContextAgentEngineSettingsError> =>
  sendToEngine(
    httpClient,
    HttpClientRequest.get(`${normalizeEngineUrl(engineUrl)}${path}`),
    failures,
  );

/** A success read with `schema`; any other status is the app's refusal. */
export const readEngineSettingAnswer = <
  S extends Schema.Top & { readonly DecodingServices: never },
>(
  schema: S,
) => readEngineAnswer(schema, failures);

/** The app's answer to a GET of `path`, read with `schema`. */
export const getEngineSetting = <S extends Schema.Top & { readonly DecodingServices: never }>(
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  schema: S,
  path: string,
): Effect.Effect<S["Type"], ContextAgentEngineSettingsError> =>
  getEngineSettingAnswer(httpClient, engineUrl, path).pipe(
    Effect.flatMap(readEngineSettingAnswer(schema)),
  );

/**
 * Like `getEngineSetting`, but the app's refusal naming `code` is none: for a part whose refusal is
 * a state to show, not a failure of the whole settings.
 */
export const getEngineSettingUnless = <S extends Schema.Top & { readonly DecodingServices: never }>(
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  schema: S,
  path: string,
  code: string,
): Effect.Effect<Option.Option<S["Type"]>, ContextAgentEngineSettingsError> =>
  getEngineSettingAnswer(httpClient, engineUrl, path).pipe(
    Effect.flatMap((answer) =>
      !isEngineSuccess(answer) && Option.contains(engineRefusalCode(answer.body), code)
        ? Effect.succeedNone
        : Effect.asSome(readEngineSettingAnswer(schema)(answer)),
    ),
  );

/** The app's answer to a POST of `body`, or of nothing, whatever its status; a silent app fails. */
export const postEngineSettingAnswer = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  path: string,
  body?: unknown,
): Effect.Effect<EngineAnswer, ContextAgentEngineSettingsError> =>
  postToEngine(httpClient, `${normalizeEngineUrl(engineUrl)}${path}`, body, failures);

/** POSTs to `path`; the change reaches clients when the settings are read again. */
export const postEngineSetting = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  path: string,
  body?: unknown,
): Effect.Effect<void, ContextAgentEngineSettingsError> =>
  postEngineSettingAnswer(httpClient, engineUrl, path, body).pipe(
    Effect.flatMap(acceptEngineAnswer(failures)),
    Effect.asVoid,
  );
