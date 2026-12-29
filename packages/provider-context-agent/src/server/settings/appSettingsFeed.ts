/**
 * The context-agent app's own settings as every settings view open on one app sees them: read
 * whole when the first view opens, then a part at a time after each change the app announces and
 * each command T3 sends.
 *
 * @module provider-context-agent/server/settings/appSettingsFeed
 */
import { ContextAgentAppSettingsUpdate } from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as HttpClient from "effect/http/HttpClient";

import { ALL_TOPICS, appChanges } from "../engineEvents.ts";
import { normalizeAppUrl } from "../engineHttp.ts";
import { followView, readParts, shareViews, type ViewOptions } from "../refreshedView.ts";
import {
  type ContextAgentAppSettingsPart,
  contextAgentAppSettingsReaders,
} from "./engineSettings.ts";

/**
 * The app announces no change of the conversation, Kagi and image settings or of recall's own
 * switch, so only opening the stream and T3's own commands read them. An image card's "Always
 * allow" shows when the page is next opened.
 */
const PART_TOPICS: { readonly [Part in ContextAgentAppSettingsPart]: ReadonlyArray<string> } = {
  goals: ["boardSettings", "skillRouter", "improvementModel", "projects"],
  conversation: [],
  recall: ["projects"],
  embedding: ["embedding", "downloads"],
  modelDownloads: ["downloads"],
  interpretation: ["interpretation"],
  imports: ["imports"],
  kagi: [],
  image: [],
};

export interface ContextAgentAppSettingsFeeds {
  /** The app's settings now and after every change, while the subscriber stays. */
  readonly subscribe: (appUrl: string) => Stream.Stream<ContextAgentAppSettingsUpdate>;
  /** Reads a part again for the views open on the app, as after a command changed it. */
  readonly refresh: (appUrl: string, part: ContextAgentAppSettingsPart) => Effect.Effect<void>;
}

const updates = ContextAgentAppSettingsUpdate.cases;

/** Settings feeds shared by every view of one app; each closes when its last view leaves. */
export const makeContextAgentAppSettingsFeeds = Effect.fn("makeContextAgentAppSettingsFeeds")(
  function* (httpClient: HttpClient.HttpClient, options: ViewOptions = {}) {
    const views = yield* shareViews((appUrl: string) => {
      const readers = contextAgentAppSettingsReaders(httpClient, appUrl);
      return followView(
        {
          topics: PART_TOPICS,
          // Read once even while the app is not running, to say so.
          changes: Stream.concat(Stream.make(ALL_TOPICS), appChanges(httpClient, appUrl)),
          initial: Option.none<ContextAgentAppSettingsUpdate>(),
          read: (parts, latest) =>
            Option.filter(latest, ContextAgentAppSettingsUpdate.guards.Available).pipe(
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
      subscribe: (appUrl) => views.subscribe(normalizeAppUrl(appUrl)),
      refresh: (appUrl, part) => views.refresh(normalizeAppUrl(appUrl), [part]),
    } satisfies ContextAgentAppSettingsFeeds;
  },
);
