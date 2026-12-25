/**
 * context-agent's server driver: the engine's `acp` bridge is spawned per
 * session, and the app's HTTP API answers the provider snapshot. The app is the
 * one running for the instance's storage folder, or one this server starts.
 *
 * @module provider-context-agent/server/driver
 */
import { ContextAgentSettings } from "../settings.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { satisfiesSemverRange } from "@t3tools/shared/semver";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as HttpClient from "effect/http/HttpClient";

import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  loadProviderModule,
  makeLazyProviderAdapter,
  makeLazyProviderTextGeneration,
} from "@t3tools/provider-core/server/lazyAdapter";
import { acpSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import type { ContextAgentAdapterV2DriverEnv } from "./adapter.ts";
import {
  CONTEXT_AGENT_DRIVER_KIND,
  ContextAgentProviderCapabilitiesV2,
  contextAgentCommand,
} from "./constants.ts";
import { makeContextAgentAuth } from "./auth.ts";
import {
  ContextAgentApp,
  ContextAgentAppUnavailableError,
  type ContextAgentLaunch,
  contextAgentStorageRoot,
  makeContextAgentSecretEnvironment,
  SECRET_MIGRATION_MIN_ENGINE_VERSION,
  SECRET_STORE_NAMESPACE,
} from "./engineApp.ts";
import { followEngineModelChanges } from "./engineEvents.ts";
import {
  EngineSource,
  engineInstallNotice,
  engineSourceCommand,
  makeEngineInstall,
  pinnedEngine,
  resolveEngineSource,
} from "./engineInstall.ts";
import { ENGINE_RELEASE } from "./engineRelease.ts";
import {
  ENGINE_MCP_SERVER_NAME,
  engineMcpTokenFile,
  syncEngineMcpServer,
} from "./engineMcpServer.ts";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import {
  buildInitialContextAgentSnapshot,
  checkContextAgentProviderStatus,
  checkContextAgentUsageLimits,
  type ContextAgentEngineCatalog,
  findContextAgentExecutable,
} from "./status.ts";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import { fetchEngineSkills } from "./skills.ts";

const decodeContextAgentSettings = Schema.decodeSync(ContextAgentSettings);

const MAINTENANCE = makeManualOnlyProviderMaintenanceCapabilities({
  provider: CONTEXT_AGENT_DRIVER_KIND,
  packageName: null,
});

export type ContextAgentDriverEnv =
  | ContextAgentAdapterV2DriverEnv
  | ContextAgentApp
  | HttpClient.HttpClient
  | ProviderHost.ProviderHost;

export const ContextAgentDriver: ProviderDriver<ContextAgentSettings, ContextAgentDriverEnv> = {
  driverKind: CONTEXT_AGENT_DRIVER_KIND,
  metadata: {
    displayName: "context-agent",
    supportsMultipleInstances: false,
  },
  configSchema: ContextAgentSettings,
  defaultConfig: (): ContextAgentSettings => decodeContextAgentSettings({}),
  create: Effect.fn("ContextAgentDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const httpClient = yield* HttpClient.HttpClient;
    const host = yield* ProviderHost.ProviderHost;
    const app = yield* ContextAgentApp;
    const home = yield* HostProcess.HomeDirectory;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const instanceEnvironment = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: CONTEXT_AGENT_DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: CONTEXT_AGENT_DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const platform = yield* HostProcess.Platform;
    const engineSource = yield* resolveEngineSource({
      configuredCommand: Option.map(
        Option.liftPredicate(config.command, Str.isNonEmpty),
        (command) => expandHomePath(command, home),
      ),
      pinned: pinnedEngine({
        path,
        baseDir: host.paths.baseDir,
        release: ENGINE_RELEASE,
        platform,
        arch: yield* HostProcess.Architecture,
      }),
      environment: instanceEnvironment,
    });
    const pinnedVersion = EngineSource.$is("Pinned")(engineSource)
      ? Option.some(engineSource.engine.release.version)
      : Option.none<string>();
    const launchEnvironment: NodeJS.ProcessEnv = Option.match(pinnedVersion, {
      onNone: () => instanceEnvironment,
      onSome: (version) => ({ CONTEXT_AGENT_RELEASE: version, ...instanceEnvironment }),
    });
    const engineInstall = EngineSource.$is("Pinned")(engineSource)
      ? Option.some(
          yield* makeEngineInstall({
            engine: engineSource.engine,
            environment: instanceEnvironment,
          }),
        )
      : Option.none();
    const effectiveConfig = {
      ...config,
      enabled,
      command: engineSourceCommand(engineSource),
    } satisfies ContextAgentSettings;
    const storageRoot = contextAgentStorageRoot(path, { environment: launchEnvironment, home });
    const useManagedSecrets = EngineSource.$match(engineSource, {
      Pinned: ({ engine }) =>
        satisfiesSemverRange(engine.release.version, SECRET_MIGRATION_MIN_ENGINE_VERSION),
      Configured: () => true,
      OnPath: () => true,
    });
    const prepareSecretEnvironment = useManagedSecrets
      ? Option.some(
          yield* makeContextAgentSecretEnvironment({
            credentials: yield* host.credentials(SECRET_STORE_NAMESPACE, storageRoot),
            path,
            platform,
            storageRoot,
          }),
        )
      : Option.none();
    // An update can still be downloading the pinned engine when a session or the app starts.
    const engineInstalled = Option.match(engineInstall, {
      onNone: () => Effect.void,
      onSome: (install) =>
        install.awaitInstalled.pipe(
          Effect.asVoid,
          Effect.mapError(
            (error) =>
              new ContextAgentAppUnavailableError({
                detail: `Context Agent could not install the context-agent engine ${install.engine.release.version}. ${error.detail}`,
                cause: error,
              }),
          ),
        ),
    });
    const launch: ContextAgentLaunch = {
      command: contextAgentCommand(effectiveConfig),
      environment: launchEnvironment,
      home,
      storageRoot,
      canStart: enabled,
      ...(Option.isSome(prepareSecretEnvironment)
        ? { prepareEnvironment: prepareSecretEnvironment.value(launchEnvironment) }
        : {}),
      beforeStart: engineInstalled,
    };
    // The server's own pages (the board, the app's settings) find the app by this instance.
    yield* app.register(instanceId, launch);
    const appUrl = app.url(launch);
    // Every session spawns the engine's bridge, so the status and each session start look for it.
    const findExecutable = findContextAgentExecutable(
      contextAgentCommand(effectiveConfig),
      launchEnvironment,
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    // The status probe learns which T3 slug runs on which engine selection.
    const engineCatalog = yield* Ref.make<ContextAgentEngineCatalog>(new Map());
    const resolveMaintenance = () => Effect.succeed(MAINTENANCE);
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<
      ProviderSnapshotSettings<ContextAgentSettings>
    >({
      resolveMaintenance,
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        buildInitialContextAgentSnapshot(settings.provider).pipe(Effect.map(stampIdentity)),
      checkProvider: checkContextAgentProviderStatus(
        effectiveConfig,
        httpClient,
        engineCatalog,
        findExecutable,
        appUrl,
        Option.match(engineInstall, {
          onNone: () => Effect.succeedNone,
          onSome: (install) =>
            Effect.map(install.state, (state) =>
              engineInstallNotice(install.engine.release.version, state),
            ),
        }),
        pinnedVersion,
      ).pipe(Effect.map(stampIdentity)),
      checkUsageLimits: checkContextAgentUsageLimits(httpClient, appUrl, engineCatalog),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: CONTEXT_AGENT_DRIVER_KIND,
            instanceId,
            detail: "Failed to build the context-agent provider snapshot.",
            cause,
          }),
      ),
    );

    // Claude and Codex threads get the engine's Goal, board and memory tools from this server.
    const engineMcpServer = host.mcpServer?.(ENGINE_MCP_SERVER_NAME);
    const engineMcpToken = yield* engineMcpTokenFile({
      environment: instanceEnvironment,
      home,
    });
    const syncMcpServer = (url: string) =>
      engineMcpServer === undefined
        ? Effect.void
        : syncEngineMcpServer({
            server: engineMcpServer,
            enabled,
            appUrl: url,
            tokenFile: engineMcpToken,
          }).pipe(Effect.provideService(FileSystem.FileSystem, fileSystem));

    // The app announces model and sign-in changes, so its models show here at once instead of at
    // the next periodic check. A stream opens whenever the app answers at a new URL, and when the
    // app starts, which is when it makes a new MCP token if its file was removed; each opening
    // points the MCP server at the app again.
    const followApp = enabled
      ? app.follow(launch).pipe(
          Stream.filter(Option.isSome),
          Stream.switchMap((found) =>
            Stream.fromEffect(
              followEngineModelChanges(
                httpClient,
                found.value,
                syncMcpServer(found.value).pipe(Effect.andThen(snapshot.refresh), Effect.asVoid),
              ),
            ),
          ),
          Stream.runDrain,
        )
      : syncMcpServer("");
    yield* (host.awaitServerReady ?? Effect.void).pipe(
      Effect.andThen(followApp),
      Effect.forkScoped,
    );

    // The pinned engine is downloaded once the provider is on. A running app is attached to
    // meanwhile, but sessions open only after the download, since each spawns the engine's bridge.
    if (enabled && Option.isSome(engineInstall)) {
      const install = engineInstall.value;
      yield* install.changes.pipe(
        Stream.drop(1),
        Stream.runForEach(() => snapshot.refresh.pipe(Effect.ignore)),
        Effect.forkScoped,
      );
      yield* (host.awaitServerReady ?? Effect.void).pipe(
        Effect.andThen(
          install.ensure.pipe(
            Effect.retry({
              schedule: Schedule.exponential("30 seconds"),
              times: 4,
              while: (error) => error.retryable,
            }),
          ),
        ),
        Effect.catch((error) =>
          Effect.logWarning("Context Agent could not install the context-agent engine", {
            version: install.engine.release.version,
            detail: error.detail,
          }),
        ),
        Effect.forkScoped,
      );
    }

    const auth = yield* makeContextAgentAuth({
      instanceId,
      appUrl,
      credentialKey: launch.storageRoot,
      httpClient,
      onChanged: snapshot.refresh.pipe(Effect.asVoid),
    });

    const orchestrationAdapter = yield* makeLazyProviderAdapter({
      instanceId,
      driver: CONTEXT_AGENT_DRIVER_KIND,
      getCapabilities: () => Effect.succeed(ContextAgentProviderCapabilitiesV2),
      planSelectionTransition: (transition) => Effect.succeed(acpSelectionTransition(transition)),
      loadModule: () => import("./adapter.ts"),
      create: ({ makeContextAgentAdapterV2Driver }) =>
        makeContextAgentAdapterV2Driver({
          settings: effectiveConfig,
          httpClient,
          engineCatalog: () => Ref.get(engineCatalog),
          // Only an enabled provider downloads its engine; waiting for one that is off never ends.
          engineInstalled: enabled ? engineInstalled : Effect.void,
          findExecutable,
          appUrl,
          ...(Option.isSome(prepareSecretEnvironment)
            ? { prepareEnvironment: prepareSecretEnvironment.value }
            : {}),
        }).create({
          instanceId,
          displayName,
          accentColor,
          environment,
          enabled,
          config: effectiveConfig,
        }),
    });

    const textGeneration = yield* makeLazyProviderTextGeneration({
      driver: CONTEXT_AGENT_DRIVER_KIND,
      load: loadProviderModule(() => import("./textGeneration.ts")).pipe(
        Effect.map(({ makeContextAgentTextGeneration }) =>
          makeContextAgentTextGeneration({
            appUrl,
            httpClient,
            engineCatalog: () => Ref.get(engineCatalog),
            resolveAttachmentPath: host.resolveAttachmentPath,
            fileSystem,
          }),
        ),
      ),
    });

    return {
      instanceId,
      driverKind: CONTEXT_AGENT_DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      // The composer's `$` menu lists the skills the engine's runs read in the thread's folder.
      snapshotForCwd: (cwd) =>
        !enabled
          ? snapshot.getSnapshot
          : Effect.all([
              snapshot.getSnapshot,
              appUrl.pipe(
                Effect.flatMap((url) => fetchEngineSkills(httpClient, url, cwd)),
                Effect.catchCause((cause) =>
                  Effect.as(
                    Effect.logWarning("The context-agent app did not list its skills.", {
                      cwd,
                      cause,
                    }),
                    [],
                  ),
                ),
              ),
            ]).pipe(Effect.map(([machineSnapshot, skills]) => ({ ...machineSnapshot, skills }))),
      auth,
      orchestrationAdapter,
      textGeneration,
    } satisfies ProviderInstance;
  }),
};
