/**
 * A stand-in for the engine service in tests: each instance's app answers at the URL the test sets,
 * runs nowhere (null), or the instance is not registered.
 * @module provider-context-agent/server/engineTesting
 */
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  ContextAgentEngine,
  ContextAgentEngineUnavailableError,
  type ContextAgentLaunch,
} from "./engine.ts";

type Apps = Readonly<Record<string, string | null>>;

/** The test's launch of an instance; its storage folder names the instance. */
const launchOf = (instanceId: string): ContextAgentLaunch => ({
  command: "context-agent",
  environment: {},
  home: "/home/test",
  storageFolder: instanceId,
  canStart: true,
});

const registered = (instanceId: string) => (current: Apps) =>
  Object.hasOwn(current, instanceId) ? Option.some(launchOf(instanceId)) : Option.none();

const urlIn = (current: Apps, launch: ContextAgentLaunch) =>
  Option.fromNullishOr(
    Object.hasOwn(current, launch.storageFolder) ? current[launch.storageFolder] : null,
  );

export const makeTestContextAgentEngine = Effect.fn("makeTestContextAgentEngine")(function* (
  initial: Apps = {},
) {
  const apps = yield* SubscriptionRef.make<Apps>(initial);

  const register = Effect.fn("TestContextAgentEngine.register")(function* (
    _instanceId: ProviderInstanceId,
    _launch: ContextAgentLaunch,
  ) {});
  const launch = Effect.fn("TestContextAgentEngine.launchOf")(function* (
    instanceId: ProviderInstanceId,
  ) {
    return registered(instanceId)(yield* SubscriptionRef.get(apps));
  });
  const url = Effect.fn("TestContextAgentEngine.url")(function* (found: ContextAgentLaunch) {
    return yield* Effect.fromOption(
      urlIn(yield* SubscriptionRef.get(apps), found),
      () =>
        new ContextAgentEngineUnavailableError({
          detail: "The context-agent engine is not running.",
        }),
    );
  });

  const service = ContextAgentEngine.of({
    register,
    launchOf: launch,
    followLaunch: (instanceId) =>
      SubscriptionRef.changes(apps).pipe(
        Stream.map((current) => Object.hasOwn(current, instanceId)),
        Stream.changes,
        Stream.map((has) => (has ? Option.some(launchOf(instanceId)) : Option.none())),
      ),
    url,
    follow: (found) =>
      SubscriptionRef.changes(apps).pipe(
        Stream.map((current) => urlIn(current, found)),
        Stream.changes,
      ),
  });
  return {
    layer: Layer.succeed(ContextAgentEngine, service),
    /** Moves the instance's app: a URL, null for no engine, undefined to unregister the instance. */
    set: (instanceId: ProviderInstanceId, next: string | null | undefined) =>
      SubscriptionRef.update(apps, (current) =>
        next === undefined
          ? Object.fromEntries(Object.entries(current).filter(([id]) => id !== instanceId))
          : { ...current, [instanceId]: next },
      ),
  };
});
