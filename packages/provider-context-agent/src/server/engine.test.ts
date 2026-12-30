import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";

import {
  canMigrateFromOsKeychain,
  ContextAgentEngine,
  ContextAgentEngineUnavailableError,
  type ContextAgentLaunch,
  layer,
  makeContextAgentSecretEnvironment,
} from "./engine.ts";

/**
 * Stands in for the context-agent executable: it serves `/api/version` on a free port, records the
 * port in the storage folder's lock as the app does, and removes the lock when it is stopped. Each
 * start appends what it was started with to `FAKE_APP_STARTS`. In the `migrate` mode it serves
 * nothing until the file `FAKE_APP_MIGRATED` exists.
 */
const FAKE_APP = `
import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const args = process.argv.slice(2);
appendFileSync(
  process.env.FAKE_APP_STARTS,
  JSON.stringify({
    pid: process.pid,
    args,
    cwd: process.cwd(),
    secretDirectory: process.env.CONTEXT_AGENT_SECRET_DIRECTORY ?? null,
    secretKey: process.env.CONTEXT_AGENT_SECRET_KEY ?? null,
    migrateKeychain: process.env.CONTEXT_AGENT_SECRET_MIGRATE_KEYCHAIN ?? null,
  }) + "\\n",
);
if (process.env.FAKE_APP_MODE === "fail") {
  console.error("port 5173 is in use");
  process.exit(1);
}
const lock = join(args[args.indexOf("--storage") + 1], "backend.lock");
const server = createServer((request, response) => {
  const found = request.url === "/api/version";
  response.writeHead(found ? 200 : 404, { "content-type": "application/json" });
  response.end(found ? JSON.stringify({ release: "test" }) : "{}");
});
const serve = () =>
  server.listen(0, "127.0.0.1", () => {
    writeFileSync(
      lock,
      JSON.stringify({ pid: process.pid, instanceId: "fake", port: server.address().port }),
    );
  });
const migrate = () =>
  existsSync(process.env.FAKE_APP_MIGRATED) ? serve() : setTimeout(migrate, 20);
if (process.env.FAKE_APP_MODE === "migrate") {
  console.log("migrating the database");
  migrate();
} else {
  serve();
}
const stop = () => {
  rmSync(lock, { force: true });
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
`;

const Start = Schema.Struct({
  pid: Schema.Int,
  args: Schema.Array(Schema.String),
  cwd: Schema.String,
  secretDirectory: Schema.NullOr(Schema.String),
  secretKey: Schema.NullOr(Schema.String),
  migrateKeychain: Schema.NullOr(Schema.String),
});
const decodeStart = Schema.decodeUnknownEffect(Schema.fromJsonString(Start));

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer);

const memoryCredentials = (initial: Option.Option<Uint8Array> = Option.none()) => {
  const state = { value: initial, gets: 0, sets: 0 };
  const credentials: ProviderHost.ProviderCredentials = {
    binding: { owner: "t3", key: "test-key" },
    get: Effect.sync(() => {
      state.gets += 1;
      return state.value;
    }),
    set: (value) =>
      Effect.sync(() => {
        state.sets += 1;
        state.value = Option.some(Uint8Array.from(value));
      }),
    remove: Effect.sync(() => {
      state.value = Option.none();
    }),
  };
  return { credentials, state };
};

/** One server's app service; closing the scope is the server stopping. */
const startServer = Effect.fnUntraced(function* (scope: Scope.Scope) {
  const services = yield* Layer.buildWithScope(Layer.provide(layer, platform), scope);
  return Context.get(services, ContextAgentEngine);
});

const fakeApp = Effect.fnUntraced(function* (mode: "serve" | "fail" | "migrate" = "serve") {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const storageFolder = path.join(folder, "storage");
  const startsFile = path.join(folder, "starts");
  const migratedFile = path.join(folder, "migrated");
  const script = path.join(folder, "fake-app.mjs");
  const command = path.join(folder, "context-agent");
  yield* fs.makeDirectory(storageFolder);
  yield* fs.writeFileString(script, FAKE_APP);
  yield* fs.writeFileString(command, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  yield* fs.chmod(command, 0o755);
  const launch: ContextAgentLaunch = {
    command,
    environment: {
      ...process.env,
      FAKE_APP_STARTS: startsFile,
      FAKE_APP_MIGRATED: migratedFile,
      FAKE_APP_MODE: mode,
    },
    home: folder,
    storageFolder,
    canStart: true,
  };
  const starts = fs.readFileString(startsFile).pipe(
    Effect.orElseSucceed(() => ""),
    Effect.flatMap((text) =>
      Effect.forEach(
        text.split("\n").filter((line) => line !== ""),
        (line) => decodeStart(line),
      ),
    ),
  );
  const lockExists = fs.exists(path.join(storageFolder, "backend.lock"));
  const finishMigration = fs.writeFileString(migratedFile, "");
  return { launch, starts, lockExists, finishMigration };
});

/** Waits in real time, a test clock's `it.effect` included, for what the app's process does. */
const untilReal = <E, R>(condition: Effect.Effect<boolean, E, R>) =>
  Effect.repeat(Effect.andThen(TestClock.withLive(Effect.sleep("20 millis")), condition), {
    until: (met) => met,
  });

const isUnavailable = Schema.is(ContextAgentEngineUnavailableError);

describe("the context-agent engine", () => {
  it.live("is started when none runs, found afterwards, and stopped with the server", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp();
      const serverScope = yield* Scope.make();
      const app = yield* startServer(serverScope);

      const url = yield* app.url(fake.launch);
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.strictEqual(yield* app.url(fake.launch), url);
      const starts = yield* fake.starts;
      assert.strictEqual(starts.length, 1);
      // A free port, no browser, the instance's storage, and the home folder, which opens no project.
      assert.deepEqual(starts[0]?.args, [
        "--port",
        "auto",
        "--no-open",
        "--storage",
        fake.launch.storageFolder,
      ]);
      assert.strictEqual(starts[0]?.cwd, fake.launch.home);
      assert.deepEqual(
        yield* Stream.runHead(app.follow(fake.launch)),
        Option.some(Option.some(url)),
      );

      yield* Scope.close(serverScope, Exit.void);
      assert.isFalse(yield* fake.lockExists);
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.live("leaves an app it found running when the server stops", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp();
      const ownerScope = yield* Scope.make();
      const owner = yield* startServer(ownerScope);
      const url = yield* owner.url(fake.launch);

      const otherScope = yield* Scope.make();
      const other = yield* startServer(otherScope);
      assert.strictEqual(yield* other.url(fake.launch), url);
      yield* Scope.close(otherScope, Exit.void);
      assert.isTrue(yield* fake.lockExists);
      assert.strictEqual((yield* fake.starts).length, 1);

      yield* Scope.close(ownerScope, Exit.void);
      assert.isFalse(yield* fake.lockExists);
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.live("says what the app said when it stopped before answering, and waits to try again", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp("fail");
      const app = yield* startServer(yield* Effect.scope);

      const error = yield* Effect.flip(app.url(fake.launch));
      assert.isTrue(isUnavailable(error));
      assert.include(error.message, "exit code 1");
      assert.include(error.message, "port 5173 is in use");
      assert.strictEqual(yield* Effect.flip(app.url(fake.launch)), error);
      assert.strictEqual((yield* fake.starts).length, 1);
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.effect("is waited for while its process migrates a large database", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp("migrate");
      const app = yield* startServer(yield* Effect.scope);

      const pending = yield* Effect.forkChild(app.url(fake.launch));
      yield* untilReal(Effect.map(fake.starts, (starts) => starts.length === 1));
      yield* TestClock.adjust("4 minutes");
      yield* fake.finishMigration;
      yield* untilReal(fake.lockExists);
      // The start looks for the app again at each poll.
      yield* untilReal(
        Effect.andThen(
          TestClock.adjust("250 millis"),
          Effect.sync(() => pending.pollUnsafe() !== undefined),
        ),
      );
      assert.match(yield* Fiber.join(pending), /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.strictEqual((yield* fake.starts).length, 1);
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.effect("is stopped when it does not answer within the start limit", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp("migrate");
      const app = yield* startServer(yield* Effect.scope);

      const pending = yield* Effect.forkChild(Effect.flip(app.url(fake.launch)));
      yield* untilReal(Effect.map(fake.starts, (starts) => starts.length === 1));
      yield* TestClock.adjust("5 minutes");
      assert.include((yield* Fiber.join(pending)).message, "did not answer within 5m");
      const pid = (yield* fake.starts)[0]?.pid ?? 0;
      yield* untilReal(
        Effect.isFailure(
          Effect.try({ try: () => process.kill(pid, 0), catch: () => "gone" as const }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.live("is never started while the provider is off", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp();
      const app = yield* startServer(yield* Effect.scope);

      const error = yield* Effect.flip(app.url({ ...fake.launch, canStart: false }));
      assert.include(error.message, "not running");
      assert.deepEqual(yield* fake.starts, []);
      assert.deepEqual(
        yield* Stream.runHead(app.follow({ ...fake.launch, canStart: false })),
        Option.some(Option.none()),
      );
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.live("is found by the instance that registered it, while it stays registered", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp();
      const app = yield* startServer(yield* Effect.scope);
      const instanceId = ProviderInstanceId.make("contextAgent");

      assert.deepEqual(yield* app.launchOf(instanceId), Option.none());
      const instanceScope = yield* Scope.make();
      yield* Scope.provide(app.register(instanceId, fake.launch), instanceScope);
      assert.deepEqual(yield* app.launchOf(instanceId), Option.some(fake.launch));
      assert.deepEqual(
        yield* Stream.runHead(app.followLaunch(instanceId)),
        Option.some(Option.some(fake.launch)),
      );
      yield* Scope.close(instanceScope, Exit.void);
      assert.deepEqual(yield* app.launchOf(instanceId), Option.none());
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.live("waits for beforeStart before spawning and does not cache its failure", () =>
    Effect.gen(function* () {
      const fake = yield* fakeApp();
      const app = yield* startServer(yield* Effect.scope);
      const gate = yield* Deferred.make<void>();
      let allow = false;

      const gated: ContextAgentLaunch = {
        ...fake.launch,
        beforeStart: Effect.gen(function* () {
          yield* Deferred.await(gate);
          if (!allow) {
            return yield* new ContextAgentEngineUnavailableError({ detail: "still downloading" });
          }
        }),
      };

      const pending = yield* app.url(gated).pipe(Effect.flip, Effect.forkChild);
      assert.deepEqual(yield* fake.starts, []);

      yield* Deferred.succeed(gate, undefined);
      const error = yield* Fiber.join(pending);
      assert.strictEqual(error.message, "still downloading");
      assert.deepEqual(yield* fake.starts, []);

      allow = true;
      const url = yield* app.url(gated);
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.strictEqual((yield* fake.starts).length, 1);
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.live("persists one 32-byte Base64 master key and injects secret vault env on start", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fake = yield* fakeApp();
      const app = yield* startServer(yield* Effect.scope);
      const store = memoryCredentials();

      const first = yield* makeContextAgentSecretEnvironment({
        credentials: store.credentials,
        path,
        platform: "darwin",
        storageFolder: fake.launch.storageFolder,
      });
      const second = yield* makeContextAgentSecretEnvironment({
        credentials: store.credentials,
        path,
        platform: "darwin",
        storageFolder: fake.launch.storageFolder,
      });

      const firstEnv = yield* first(fake.launch.environment);
      const secondEnv = yield* second(fake.launch.environment);
      const key = firstEnv.CONTEXT_AGENT_SECRET_KEY ?? "";
      assert.strictEqual(key.length, 44);
      assert.strictEqual(Buffer.from(key, "base64").byteLength, 32);
      assert.strictEqual(secondEnv.CONTEXT_AGENT_SECRET_KEY, key);
      assert.strictEqual(store.state.sets, 1);

      assert.isTrue(canMigrateFromOsKeychain("darwin", {}));
      assert.isTrue(canMigrateFromOsKeychain("win32", {}));
      assert.isFalse(canMigrateFromOsKeychain("linux", {}));
      assert.isTrue(
        canMigrateFromOsKeychain("linux", {
          DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
        }),
      );

      yield* app.url({ ...fake.launch, prepareEnvironment: first(fake.launch.environment) });
      const starts = yield* fake.starts;
      assert.strictEqual(
        starts[0]?.secretDirectory,
        path.join(fake.launch.storageFolder, "secrets"),
      );
      assert.strictEqual(starts[0]?.secretKey, key);
      assert.strictEqual(starts[0]?.migrateKeychain, "1");
    }).pipe(Effect.scoped, Effect.provide(platform)),
  );

  it.effect("preserves user-configured secret backend env and refuses invalid stored keys", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const unused = memoryCredentials();
      const prepareUnused = yield* makeContextAgentSecretEnvironment({
        credentials: unused.credentials,
        path,
        platform: "darwin",
        storageFolder: "/tmp/storage",
      });
      const configured = {
        CONTEXT_AGENT_SECRET_DIRECTORY: "/custom/secrets",
        CONTEXT_AGENT_SECRET_KEY_FILE: "/run/secrets/key",
      };
      assert.deepEqual(yield* prepareUnused(configured), configured);
      assert.strictEqual(unused.state.gets, 0);
      assert.strictEqual(unused.state.sets, 0);

      const corruptedBytes = new Uint8Array(10).fill(7);
      const corrupted = memoryCredentials(Option.some(corruptedBytes));
      const prepareCorrupted = yield* makeContextAgentSecretEnvironment({
        credentials: corrupted.credentials,
        path,
        platform: "darwin",
        storageFolder: "/tmp/storage",
      });
      const error = yield* Effect.flip(prepareCorrupted({}));
      assert.isTrue(isUnavailable(error));
      assert.include(error.message, "invalid secret key");
      assert.strictEqual(corrupted.state.sets, 0);
      assert.deepEqual(corrupted.state.value, Option.some(corruptedBytes));
    }).pipe(Effect.provide(platform)),
  );
});
