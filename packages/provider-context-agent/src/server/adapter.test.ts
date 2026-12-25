import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import { ContextAgentSettings } from "../settings.ts";
import { makeContextAgentAcpAdapterFlavor, preflightContextAgentSession } from "./adapter.ts";
import { ContextAgentAppUnavailableError } from "./engineApp.ts";
import { buildInitialContextAgentSnapshot, ContextAgentExecutableMissingError } from "./status.ts";

const settings = Schema.decodeSync(ContextAgentSettings)({ enabled: true });
const isExecutableMissing = Schema.is(ContextAgentExecutableMissingError);
const isAppUnavailable = Schema.is(ContextAgentAppUnavailableError);

describe("context-agent compaction", () => {
  it.effect("offers T3's own compaction, which sends the bridge's /compact", () =>
    Effect.gen(function* () {
      const flavor = makeContextAgentAcpAdapterFlavor({
        instanceId: ProviderInstanceId.make("contextAgent"),
        settings,
        environment: {},
        selfInvocation: { command: "t3", entrypoint: undefined },
        engineCatalog: () => Effect.succeed(new Map()),
        httpClient: HttpClient.make(() => Effect.die("this test asks the app nothing")),
        findExecutable: Effect.succeed("/usr/local/bin/context-agent"),
        appUrl: Effect.die("this test needs no app"),
      });
      const provider = yield* buildInitialContextAgentSnapshot(settings);
      // T3 offers `/compact` only for a provider whose commands name it, and then compacts by
      // sending it: a list without the flavor's setting would offer a compaction that fails.
      assert.isTrue(provider.slashCommands.some((command) => command.name === "compact"));
      assert.isTrue(flavor.compactViaAdvertisedCommand);
    }),
  );
});

describe("context-agent session preflight", () => {
  const found = Effect.succeed("/usr/local/bin/context-agent");
  const missing = Effect.fail(new ContextAgentExecutableMissingError({ command: "context-agent" }));

  it.effect("names the missing executable before looking for the app", () =>
    Effect.gen(function* () {
      const looked = yield* Ref.make(false);
      const error = yield* Effect.flip(
        preflightContextAgentSession({
          settings,
          findExecutable: missing,
          appUrl: Effect.as(Ref.set(looked, true), "http://127.0.0.1:5173"),
        }),
      );
      assert.isTrue(Predicate.isTagged(error, "AcpSpawnError"));
      assert.isTrue(isExecutableMissing(error.cause));
      assert.isFalse(yield* Ref.get(looked));
    }),
  );

  it.effect("says why the app could not be started", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        preflightContextAgentSession({
          settings,
          findExecutable: found,
          appUrl: Effect.fail(
            new ContextAgentAppUnavailableError({ detail: "The app stopped before it answered." }),
          ),
        }),
      );
      assert.strictEqual(
        isAppUnavailable(error.cause) ? error.cause.message : undefined,
        "The app stopped before it answered.",
      );
    }),
  );

  it.effect("gives the bridge the URL of the app it found or started", () =>
    Effect.gen(function* () {
      const url = yield* preflightContextAgentSession({
        settings,
        findExecutable: found,
        appUrl: Effect.succeed("http://127.0.0.1:62644"),
      });
      assert.strictEqual(url, "http://127.0.0.1:62644");
    }),
  );
});
