#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { resolveSpawnCommand } from "@t3tools/shared/shell";

const run = Effect.fn("check.run")(function* (
  commandName: string,
  args: ReadonlyArray<string>,
  cwd: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const resolved = yield* resolveSpawnCommand(commandName, args);
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(resolved.command, resolved.args, {
          cwd,
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
          shell: resolved.shell,
        }),
      );
      return Number(yield* handle.exitCode);
    }),
  );
});

const shouldRunMarketingTypecheck = (args: ReadonlyArray<string>) => {
  const positional = args.filter((arg) => !arg.startsWith("-"));
  if (positional.length === 0) return true;
  return positional.some(
    (arg) =>
      arg.startsWith("apps/marketing") ||
      arg.startsWith("./apps/marketing") ||
      arg.startsWith("packages/shared") ||
      arg.startsWith("./packages/shared"),
  );
};

// Arbitrarily forwarded `vp check` flags cannot be enumerated for effect/cli.
const forwardedArgs = process.argv.slice(2);

const program = Effect.gen(function* () {
  const path = yield* Path.Path;
  const repoRoot = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const tasks = [
    ...(shouldRunMarketingTypecheck(forwardedArgs)
      ? [run("vp", ["run", "--filter", "@t3tools/marketing", "typecheck"], repoRoot)]
      : []),
    run("effect-tsgo", ["vp", "check", ...forwardedArgs], repoRoot),
  ];
  const exitCodes = yield* Effect.all(tasks, { concurrency: tasks.length });
  const failed = exitCodes.find((code) => code !== 0);
  if (failed !== undefined) {
    yield* Effect.sync(() => {
      process.exitCode = failed;
    });
  }
});

if (import.meta.main) {
  program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
