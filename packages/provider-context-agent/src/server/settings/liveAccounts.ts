/**
 * The context-agent engine's accounts as every settings view open on one app sees them: read when the
 * first view opens, and again after each change the app announces and each command T3 sends.
 *
 * @module provider-context-agent/server/settings/liveAccounts
 */
import {
  ContextAgentAccountsUpdate,
  type ContextAgentModelChoices,
} from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as HttpClient from "effect/http/HttpClient";

import { ALL_TOPICS, appChanges, MODEL_TOPICS } from "../engineEvents.ts";
import { normalizeEngineUrl } from "../engineHttp.ts";
import { followLiveState, shareLiveState, type LiveStateOptions } from "../liveState.ts";
import {
  type ContextAgentModelSources,
  readContextAgentAccounts,
  readContextAgentModelChoices,
} from "./engineAccounts.ts";

export interface ContextAgentLiveAccounts {
  /** The app's accounts now and after every change, while the subscriber stays. */
  readonly subscribe: (engineUrl: string) => Stream.Stream<ContextAgentAccountsUpdate>;
  /** The models the app's accounts can run, read again when an account or endpoint changes. */
  readonly subscribeModelChoices: (engineUrl: string) => Stream.Stream<ContextAgentModelChoices>;
  /** Reads the app's accounts again for the views open on it, as after a command changed them. */
  readonly refresh: (engineUrl: string) => Effect.Effect<void>;
}

const updates = ContextAgentAccountsUpdate.cases;

const noModelSources: ContextAgentModelSources = { subscriptions: [], endpoints: [] };
const modelSources = (update: ContextAgentAccountsUpdate): ContextAgentModelSources =>
  ContextAgentAccountsUpdate.guards.Available(update)
    ? { subscriptions: update.accounts.subscriptions, endpoints: update.accounts.endpoints }
    : noModelSources;

/** Account feeds shared by every view of one app; each closes when its last view leaves. */
export const makeContextAgentLiveAccounts = Effect.fn("makeContextAgentLiveAccounts")(function* (
  httpClient: HttpClient.HttpClient,
  options: LiveStateOptions = {},
) {
  const views = yield* shareLiveState(
    (engineUrl: string) =>
      followLiveState(
        {
          topics: { accounts: MODEL_TOPICS },
          // Read once even while the app is not running, to say so.
          changes: Stream.concat(Stream.make(ALL_TOPICS), appChanges(httpClient, engineUrl)),
          initial: Option.none<ContextAgentAccountsUpdate>(),
          read: () =>
            readContextAgentAccounts(httpClient, engineUrl).pipe(
              Effect.match({
                // A refused list says no more than a silent app: nothing can be shown or changed.
                onFailure: () => updates.Unreachable.make({}),
                onSuccess: (accounts) => updates.Available.make({ accounts }),
              }),
              Effect.asSome,
            ),
          shown: (update) => update,
        },
        options,
      ),
    options,
  );
  const subscribe = (engineUrl: string) => views.subscribe(normalizeEngineUrl(engineUrl));
  return {
    subscribe,
    subscribeModelChoices: (engineUrl) =>
      subscribe(engineUrl).pipe(
        Stream.map(modelSources),
        Stream.changes,
        Stream.switchMap((sources) => readContextAgentModelChoices(httpClient, engineUrl, sources)),
      ),
    refresh: (engineUrl) => views.refresh(normalizeEngineUrl(engineUrl), ["accounts"]),
  } satisfies ContextAgentLiveAccounts;
});
