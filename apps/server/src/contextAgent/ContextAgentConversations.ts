import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { resolveProviderInstanceEnabled, type ServerSettings } from "@t3tools/contracts/settings";
import {
  ContextAgentEngine,
  type ContextAgentConversation,
  ContextAgentDriver,
  listContextAgentConversations,
} from "@t3tools/provider-context-agent/server";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";

import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import * as ServerSettingsService from "../serverSettings.ts";

/** A conversation of the app one enabled context-agent instance is set to. */
export interface ContextAgentInstanceConversation {
  readonly instanceId: ProviderInstanceId;
  readonly conversation: ContextAgentConversation;
}

/**
 * The conversations the context-agent engines of the enabled instances hold, for the project import
 * to bring in as threads bound to them. An app not running is started, as for the provider's other
 * pages; one that cannot be read lists none, and the import still runs for the other agents.
 */
export class ContextAgentConversations extends Context.Service<
  ContextAgentConversations,
  {
    readonly list: Effect.Effect<ReadonlyArray<ContextAgentInstanceConversation>>;
  }
>()("ca-desktop/contextAgent/ContextAgentConversations") {}

const enabledContextAgentInstances = (
  settings: ServerSettings,
): ReadonlyArray<ProviderInstanceId> =>
  Object.entries(deriveProviderInstanceConfigMap(settings)).flatMap(([instanceId, instance]) =>
    instance.driver === ContextAgentDriver.driverKind && resolveProviderInstanceEnabled(instance)
      ? [ProviderInstanceId.make(instanceId)]
      : [],
  );

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettingsService.ServerSettingsService;
  const app = yield* ContextAgentEngine;
  const httpClient = yield* HttpClient.HttpClient;

  const list = Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings;
    const launches = yield* Effect.forEach(enabledContextAgentInstances(settings), (instanceId) =>
      Effect.map(
        app.launchOf(instanceId),
        Option.map((launch) => ({ instanceId, launch })),
      ),
    );
    // Instances that share a storage folder share one app, which is read once.
    const apps = Arr.dedupeWith(
      Arr.getSomes(launches),
      (one, other) => one.launch.storageFolder === other.launch.storageFolder,
    );
    const listed = yield* Effect.forEach(
      apps,
      ({ instanceId, launch }) =>
        app.url(launch).pipe(
          Effect.flatMap((engineUrl) => listContextAgentConversations(httpClient, engineUrl)),
          Effect.map((conversations) =>
            conversations.map((conversation) => ({ instanceId, conversation })),
          ),
          Effect.tapError((error) =>
            Effect.logWarning("Context-agent conversations not listed", {
              instanceId,
              error: error.message,
            }),
          ),
          Effect.orElseSucceed(() => []),
        ),
      { concurrency: "unbounded" },
    );
    return listed.flat();
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning("Context-agent conversations not listed", { cause }),
    ),
    Effect.orElseSucceed(() => []),
  );

  return ContextAgentConversations.of({ list });
});

export const layer = Layer.effect(ContextAgentConversations, make);
