#!/usr/bin/env node
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
// Fails too when Korean and English name a Goal word differently.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { brokenGoalWords, Catalog } from "./lib/goal-words.ts";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"] as const;

export const checkCatalogs = Effect.fn("i18nCheck")(function* (apps: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* path.fromFileUrl(new URL("..", import.meta.url));
  let failed = false;
  let drifted = false;

  const readCatalog = (cwd: string, locale: string) =>
    fs
      .readFileString(path.join(cwd, "src/i18n/translations", `${locale}.json`))
      .pipe(Effect.flatMap(Schema.decodeEffect(Catalog)));

  const readOwnSources = Effect.fnUntraced(function* (folder: string) {
    const src = path.join(root, folder, "src");
    const files = yield* fs.readDirectory(src, { recursive: true });
    return yield* Effect.forEach(
      files.filter((file) => /context-?agent.*\.tsx?$/iu.test(file)),
      (file) => fs.readFileString(path.join(src, file)),
      { concurrency: 16 },
    );
  });

  const check = Effect.fnUntraced(function* (app: string) {
    const cwd = path.join(root, app);
    if (!(yield* fs.exists(path.join(cwd, "node_modules/gt/bin/main.js")))) {
      failed = true;
      yield* Console.error(
        `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
      );
      return;
    }
    // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
    const gt = yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make("node", ["node_modules/gt/bin/main.js", "generate", "--check"], {
            cwd,
          }),
        );
        const [output, exitCode] = yield* Effect.all(
          [Stream.mkString(Stream.decodeText(handle.all)), handle.exitCode],
          { concurrency: 2 },
        );
        return { output, exitCode };
      }),
    ).pipe(Effect.result);
    if (gt._tag === "Failure") {
      failed = true;
      yield* Console.error(`${app}: GT check did not complete: ${gt.failure.message}`);
    } else if (gt.success.exitCode !== 0) {
      failed = true;
      drifted = true;
      yield* Console.error(`${app}: catalog check failed\n${gt.success.output}`);
    }

    const [english, korean, ...ownSources] = yield* Effect.all([
      readCatalog(cwd, "en"),
      readCatalog(cwd, "ko"),
      readOwnSources(app),
      readOwnSources("packages/client-runtime"),
    ]);
    const broken = brokenGoalWords({ english, korean, ownSources: ownSources.flat() });
    if (broken.length > 0) {
      failed = true;
      yield* Console.error(
        `${app}: Korean and English name a Goal word differently ` +
          `(docs/internals/context-agent-vocabulary.md)\n${broken.join("\n")}`,
      );
    }
  });
  yield* Effect.forEach(new Set(apps), check, { concurrency: "unbounded", discard: true });

  if (failed) {
    if (drifted) {
      yield* Console.error(
        "\nIf catalogs drifted, run `vp run i18n:generate` in the app and translate any new keys.",
      );
    }
    yield* Effect.sync(() => (process.exitCode = 1));
  } else {
    yield* Console.log(`i18n catalogs match the source in ${apps.join(", ")}.`);
  }
});

const command = Command.make(
  "i18n-check",
  {
    apps: Argument.Literals("app", APPS).pipe(
      Argument.withDescription("Apps to check. Defaults to all of them."),
      Argument.variadic(),
    ),
  },
  ({ apps }) => checkCatalogs(apps.length > 0 ? apps : APPS),
).pipe(
  Command.withDescription(
    "Check that committed GT catalogs match the source and name Goal words alike.",
  ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
