/**
 * Reading and changing one of the context-agent app's settings (`/api/settings/*`), failing with
 * the settings relay's error.
 *
 * @module provider-context-agent/server/settings/appSettingsHttp
 */
import { ContextAgentAppSettingsError } from "@t3tools/contracts/contextAgentSettings";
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
  normalizeAppUrl,
  postToEngine,
  readEngineAnswer,
  sendToEngine,
} from "../engineHttp.ts";
import { engineRefusalCode } from "../engineRefusals.ts";

export const settingsError = (reason: ContextAgentAppSettingsError["reason"], message: string) =>
  new ContextAgentAppSettingsError({ reason, message });

const failures = engineFailures(settingsError);

/** The app's answer to a GET of `path`, whatever its status; a silent app fails. */
export const getAppSettingAnswer = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  path: string,
): Effect.Effect<EngineAnswer, ContextAgentAppSettingsError> =>
  sendToEngine(httpClient, HttpClientRequest.get(`${normalizeAppUrl(appUrl)}${path}`), failures);

/** A success read with `schema`; any other status is the app's refusal. */
export const readAppSettingAnswer = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
) => readEngineAnswer(schema, failures);

/** The app's answer to a GET of `path`, read with `schema`. */
export const getAppSetting = <S extends Schema.Top & { readonly DecodingServices: never }>(
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  schema: S,
  path: string,
): Effect.Effect<S["Type"], ContextAgentAppSettingsError> =>
  getAppSettingAnswer(httpClient, appUrl, path).pipe(Effect.flatMap(readAppSettingAnswer(schema)));

/**
 * Like `getAppSetting`, but the app's refusal naming `code` is none: for a part whose refusal is
 * a state to show, not a failure of the whole settings.
 */
export const getAppSettingUnless = <S extends Schema.Top & { readonly DecodingServices: never }>(
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  schema: S,
  path: string,
  code: string,
): Effect.Effect<Option.Option<S["Type"]>, ContextAgentAppSettingsError> =>
  getAppSettingAnswer(httpClient, appUrl, path).pipe(
    Effect.flatMap((answer) =>
      !isEngineSuccess(answer) && Option.contains(engineRefusalCode(answer.body), code)
        ? Effect.succeedNone
        : Effect.asSome(readAppSettingAnswer(schema)(answer)),
    ),
  );

/** The app's answer to a POST of `body`, or of nothing, whatever its status; a silent app fails. */
export const postAppSettingAnswer = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  path: string,
  body?: unknown,
): Effect.Effect<EngineAnswer, ContextAgentAppSettingsError> =>
  postToEngine(httpClient, `${normalizeAppUrl(appUrl)}${path}`, body, failures);

/** POSTs to `path`; the change reaches clients when the settings are read again. */
export const postAppSetting = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  path: string,
  body?: unknown,
): Effect.Effect<void, ContextAgentAppSettingsError> =>
  postAppSettingAnswer(httpClient, appUrl, path, body).pipe(
    Effect.flatMap(acceptEngineAnswer(failures)),
    Effect.asVoid,
  );
