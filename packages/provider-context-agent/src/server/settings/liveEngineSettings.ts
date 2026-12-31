/**
 * The context-agent engine's own settings as every settings view open on one app sees them: read
 * whole when the first view opens, then a part at a time after each change the app announces and
 * each command T3 sends.
 *
 * @module provider-context-agent/server/settings/liveEngineSettings
 */
import { ContextAgentEngineSettingsUpdate } from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as HttpClient from "effect/http/HttpClient";

import { ALL_TOPICS, appChanges } from "../engineEvents.ts";
import { normalizeEngineUrl } from "../engineHttp.ts";
import { followLiveState, readParts, shareLiveState, type LiveStateOptions } from "../liveState.ts";
import {
  type ContextAgentEngineSettingsPart,
  contextAgentEngineSettingsReaders,
} from "./engineSettings.ts";

/**
 * The app announces no change of the conversation, Kagi and image settings or of recall's own
 * switch, so only opening the stream and T3's own commands read them. An image card's "Always
 * allow" shows when the page is next opened.
 */
const PART_TOPICS: { readonly [Part in ContextAgentEngineSettingsPart]: ReadonlyArray<string> } = {
  goals: ["boardSettings", "skillSelection", "improvementModel", "projects"],
  conversation: [],
  recall: ["projects"],
  embedding: ["embedding", "downloads"],
  modelDownloads: ["downloads"],
  interpretation: ["interpretation"],
  imports: ["conversation-imports"],
  kagi: [],
  image: [],
};

export interface ContextAgentLiveEngineSettings {
  /** The app's settings now and after every change, while the subscriber stays. */
  readonly subscribe: (engineUrl: string) => Stream.Stream<ContextAgentEngineSettingsUpdate>;
  /** Reads a part again for the views open on the app, as after a command changed it. */
  readonly refresh: (
    engineUrl: string,
    part: ContextAgentEngineSettingsPart,
  ) => Effect.Effect<void>;
}

const updates = ContextAgentEngineSettingsUpdate.cases;

/** Settings feeds shared by every view of one app; each closes when its last view leaves. */
export const makeContextAgentLiveEngineSettings = Effect.fn("makeContextAgentLiveEngineSettings")(
  function* (httpClient: HttpClient.HttpClient, options: LiveStateOptions = {}) {
    const views = yield* shareLiveState((engineUrl: string) => {
      const readers = contextAgentEngineSettingsReaders(httpClient, engineUrl);
      return followLiveState(
        {
          topics: PART_TOPICS,
          // Read once even while the app is not running, to say so.
          changes: Stream.concat(Stream.make(ALL_TOPICS), appChanges(httpClient, engineUrl)),
          initial: Option.none<ContextAgentEngineSettingsUpdate>(),
          read: (parts, latest) =>
            Option.filter(latest, ContextAgentEngineSettingsUpdate.guards.Available).pipe(
              Option.match({
                onNone: () => Effect.all(readers, { concurrency: "unbounded" }),
                onSome: ({ settings }) => readParts(readers, parts, settings),
              }),
              Effect.match({
                // A refused read says no more than a silent app: nothing can be shown or changed.
                onFailure: () => updates.Unreachable.make({}),
                onSuccess: (settings) => updates.Available.make({ settings }),
              }),
              Effect.asSome,
            ),
          shown: (update) => update,
        },
        options,
      );
    }, options);
    return {
      subscribe: (engineUrl) => views.subscribe(normalizeEngineUrl(engineUrl)),
      refresh: (engineUrl, part) => views.refresh(normalizeEngineUrl(engineUrl), [part]),
    } satisfies ContextAgentLiveEngineSettings;
  },
);
