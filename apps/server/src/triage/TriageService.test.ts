import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { GitCommandError } from "@t3tools/contracts/git";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TriageService from "./TriageService.ts";
import { pickSourceRef } from "./TriageService.ts";
import {
  EventId,
  MessageId,
  NodeId,
  PositiveInt,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderThread,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { makeTestContextAgentEngine } from "@t3tools/provider-context-agent/testing";
import * as DateTime from "effect/DateTime";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const MAIN = "a1dc856ee61278d0199c36d4bcdef5fdea4d21fe\trefs/heads/main";

it("clones the server's release tag, peeling annotated tags to their commit", () => {
  assert.deepEqual(pickSourceRef(`${MAIN}\n7027b1f\trefs/tags/v0.1.1\n`, "0.1.1"), {
    ref: "v0.1.1",
    commit: "7027b1f",
  });
  assert.deepEqual(
    pickSourceRef(`${MAIN}\n1111111\trefs/tags/v0.1.1\n2222222\trefs/tags/v0.1.1^{}\n`, "0.1.1"),
    { ref: "v0.1.1", commit: "2222222" },
  );
});

const TestLayer = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-triage-service-" })),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const RELEASE_COMMIT = "7027b1f";

/** The service over a stub git that answers each command with `answer`. */
const makeTriage = (
  answer: (
    command: string,
    input: GitVcsDriver.ExecuteGitInput,
  ) => Effect.Effect<string, GitCommandError> = (command) =>
    Effect.succeed(
      command === "ls-remote"
        ? `${RELEASE_COMMIT}\trefs/tags/v${packageJson.version}\n`
        : command === "rev-parse"
          ? `${RELEASE_COMMIT}\n`
          : "",
    ),
) =>
  Effect.gen(function* () {
    const git = yield* GitVcsDriver.GitVcsDriver;
    const commands: string[] = [];
    const triage = yield* Layer.build(TriageService.layer).pipe(
      Effect.map(Context.get(TriageService.TriageService)),
      Effect.provideService(GitVcsDriver.GitVcsDriver, {
        ...git,
        execute: (input) => {
          const command = input.args[0] ?? "";
          commands.push(command);
          return answer(command, input).pipe(
            Effect.map((stdout) => ({
              exitCode: ChildProcessSpawner.ExitCode(0),
              stdout,
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
            })),
          );
        },
      }),
    );
    return { triage, commands };
  });

const readSessionFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const sessions = `${config.stateDir}/triage`;
  const [session] = yield* fs.readDirectory(sessions);
  const dir = `${sessions}/${session}`;
  return {
    dir,
    context: yield* fs.readFileString(`${dir}/context.md`),
  };
});

const readContext = Effect.map(readSessionFiles, ({ context }) => context);

it.effect("reuses a finished clone without fetching", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    yield* fs.makeDirectory(`${config.baseDir}/source/${RELEASE_COMMIT}/.git`, {
      recursive: true,
    });
    const { triage, commands } = yield* makeTriage();

    yield* triage.prepare({ client: {} });

    assert.deepEqual(commands, ["ls-remote", "rev-parse"]);
    assert.include(yield* readContext, "The server cloned the source for its own version");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("still starts triage when the source lookup fails", () =>
  Effect.gen(function* () {
    const { triage } = yield* makeTriage(() =>
      Effect.fail(
        new GitCommandError({
          operation: "TriageService.resolveSourceRef",
          command: "git ls-remote",
          cwd: "/",
          detail: "Could not resolve host: github.com",
        }),
      ),
    );

    const { prompt } = yield* triage.prepare({ client: {} });

    assert.include(prompt, "triage-playbook.md");
    assert.include(yield* readContext, "Could not resolve host: github.com");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect(
  "includes target thread details, context-agent evidence bundle, and developer webhook when triaging a context-agent thread",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(`${config.baseDir}/source/${RELEASE_COMMIT}/.git`, {
        recursive: true,
      });

      const threadId = ThreadId.make("thread-1");
      const projectId = ProjectId.make("project-1");
      const providerInstanceId = ProviderInstanceId.make("contextAgent");
      const driver = ProviderDriverKind.make("contextAgent");
      const runId = RunId.make("run-1");
      const rootNodeId = NodeId.make("node-root");
      const at = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");

      const thread: OrchestrationV2AppThread = {
        createdBy: "user",
        creationSource: "web",
        id: threadId,
        projectId,
        title: "Goal task stalled",
        providerInstanceId,
        modelSelection: { instanceId: providerInstanceId, model: "default" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "feature/board-fix",
        worktreePath: "/repo/worktrees/board-fix",
        activeProviderThreadId: null,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: threadId,
        },
        forkedFrom: null,
        createdAt: at,
        updatedAt: at,
        archivedAt: null,
        deletedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
      };
      const providerThread: OrchestrationV2ProviderThread = {
        id: ProviderThreadId.make("pt-1"),
        driver,
        providerInstanceId,
        providerSessionId: null,
        appThreadId: threadId,
        ownerNodeId: null,
        nativeThreadRef: { driver, nativeId: "ca-session-42", strength: "strong" },
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: PositiveInt.make(1),
        lastRunOrdinal: PositiveInt.make(1),
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        contextUsage: null,
        nativeMetadata: null,
        goal: null,
        createdAt: at,
        updatedAt: at,
      };
      const run: OrchestrationV2Run = {
        id: runId,
        threadId,
        ordinal: PositiveInt.make(1),
        providerInstanceId,
        modelSelection: { instanceId: providerInstanceId, model: "default" },
        providerThreadId: providerThread.id,
        userMessageId: MessageId.make("msg-1"),
        rootNodeId,
        activeAttemptId: null,
        status: "failed",
        requestedAt: at,
        startedAt: at,
        completedAt: at,
        checkpointId: null,
        contextHandoffId: null,
      };
      const errorItem: OrchestrationV2TurnItem = {
        id: TurnItemId.make("item-err"),
        type: "error",
        threadId,
        runId,
        nodeId: rootNodeId,
        providerThreadId: providerThread.id,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        title: null,
        ordinal: PositiveInt.make(1),
        status: "failed",
        startedAt: at,
        completedAt: at,
        updatedAt: at,
        failure: {
          class: "provider_error",
          code: "engine_failed",
          message: "Goal orchestration halted",
          retryable: false,
        },
      };

      const evidenceBundle = {
        version: 3,
        collectedAt: "2026-12-14T02:00:00.000Z",
        limits: { runs: 10, eventsPerRun: 50, textChars: 2000, failureChars: 2000 },
        environment: {
          release: "0.4.1",
          platform: "darwin",
          runtime: "node 22.12.0",
          provider: "anthropic",
          model: "claude-sonnet-4-5",
          goalTaskConcurrency: 2,
        },
        session: {
          ref: "sesshash",
          title: { text: "Goal task stalled", cut: false },
          runCount: 1,
        },
        integrations: {
          status: "available",
          items: [{ kind: "mcp", name: "t3-code", scope: "user", status: "failed", code: "503" }],
          truncated: false,
        },
        conversationImports: {
          status: "available",
          items: [{ health: "Healthy" }],
          truncated: false,
        },
        boards: {
          status: "available",
          items: [
            {
              ref: "goal-ref",
              status: "failed",
              health: "Defected(LoopError)",
              goalTasks: [
                {
                  goalTask: "goal-task-7",
                  failureStreak: 3,
                  replans: 1,
                  reason: "Verifier timed out",
                },
              ],
            },
          ],
          truncated: false,
        },
        defects: {
          status: "available",
          items: [
            {
              tag: "BoardDefect",
              location: "goal-orchestration.ts:88",
              count: 3,
              lastAt: "2026-12-14T01:59:00.000Z",
            },
          ],
          truncated: false,
        },
        timeline: {
          status: "available",
          items: [
            {
              seq: 1,
              ref: "run-1",
              status: "failed",
              startedAt: "2026-12-14T01:58:00.000Z",
              finishedAt: "2026-12-14T01:59:00.000Z",
              error: {
                code: "engine_failed",
                detail: { text: "Goal orchestration halted", cut: false },
              },
              events: [],
              eventsCut: false,
              failedSpans: [
                {
                  path: ["Board.tick", "Verifier.check"],
                  failure: "TimeoutError",
                  endedAt: "2026-12-14T01:59:00.000Z",
                  durationMs: 12000,
                },
              ],
              spanTotals: [
                {
                  path: ["Board.tick"],
                  count: 2,
                  failed: 1,
                  totalMs: 14000,
                  maxMs: 12000,
                  firstStartedAt: "2026-12-14T01:58:00.000Z",
                },
              ],
              spanTotalsCut: false,
            },
          ],
          truncated: false,
        },
        unlinked: { status: "empty", items: [], truncated: false },
      };

      const app = yield* makeTestContextAgentEngine({
        [providerInstanceId]: "http://127.0.0.1:4321",
      });
      const stubHttpClient = HttpClient.make((request) =>
        Effect.sync(() => {
          const url = new URL(request.url);
          if (url.pathname === "/api/projects") {
            return HttpClientResponse.fromWeb(request, Response.json([{ id: "ca-proj-1" }]));
          }
          if (url.pathname === "/api/problem-reports/delivery") {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({ configured: true, webhookIdSuffix: "5544", defectReports: true }),
            );
          }
          if (
            url.pathname === "/api/problem-reports/evidence" &&
            url.searchParams.get("project") === "ca-proj-1" &&
            url.searchParams.get("session") === "ca-session-42"
          ) {
            return HttpClientResponse.fromWeb(request, Response.json(evidenceBundle));
          }
          return HttpClientResponse.fromWeb(request, Response.json({}, { status: 404 }));
        }),
      );

      const git = yield* GitVcsDriver.GitVcsDriver;
      const projectionLayer = ProjectionStoreV2.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(SqlitePersistence.layerMemory),
      );
      const testServicesLayer = Layer.mergeAll(
        Layer.succeed(GitVcsDriver.GitVcsDriver, {
          ...git,
          execute: (input) =>
            Effect.succeed({
              exitCode: ChildProcessSpawner.ExitCode(0),
              stdout:
                input.args[0] === "ls-remote"
                  ? `${RELEASE_COMMIT}\trefs/tags/v${packageJson.version}\n`
                  : `${RELEASE_COMMIT}\n`,
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
            }),
        }),
        app.layer,
        Layer.succeed(HttpClient.HttpClient, stubHttpClient),
        projectionLayer,
      );
      const ctx = yield* Layer.build(
        TriageService.layer.pipe(Layer.provideMerge(testServicesLayer)),
      );
      const projectionStore = Context.get(ctx, ProjectionStoreV2.ProjectionStoreV2);
      yield* projectionStore.apply({
        id: EventId.make("evt-thread-created"),
        threadId,
        occurredAt: at,
        type: "thread.created",
        payload: thread,
      });
      yield* projectionStore.apply({
        id: EventId.make("evt-provider-thread-updated"),
        threadId,
        driver,
        providerInstanceId,
        occurredAt: at,
        type: "provider-thread.updated",
        payload: providerThread,
      });
      yield* projectionStore.apply({
        id: EventId.make("evt-run-created"),
        threadId,
        runId,
        providerInstanceId,
        occurredAt: at,
        type: "run.created",
        payload: run,
      });
      yield* projectionStore.apply({
        id: EventId.make("evt-turn-item-updated"),
        threadId,
        runId,
        nodeId: rootNodeId,
        occurredAt: at,
        type: "turn-item.updated",
        payload: errorItem,
      });
      const triage = Context.get(ctx, TriageService.TriageService);

      yield* triage.prepare({ client: {}, threadId });

      const { dir, context } = yield* readSessionFiles;
      assert.include(context, "## Target thread");
      assert.include(context, "Goal task stalled");
      assert.include(context, "ca-session-42");
      assert.include(context, "Goal orchestration halted");
      assert.include(context, "## Context-agent evidence bundle");
      assert.include(context, "BoardDefect");
      assert.include(context, "Board.tick > Verifier.check");
      assert.include(context, "Verifier timed out");
      assert.include(context, "## Developer report webhook");
      assert.include(context, "POST http://127.0.0.1:4321/api/problem-reports/delivery");
      assert.include(context, "5544");

      const savedEvidence = yield* fs.readFileString(`${dir}/context-agent-evidence.json`);
      assert.deepEqual(JSON.parse(savedEvidence), evidenceBundle);
    }).pipe(Effect.provide(TestLayer)),
);

it.effect("removes clean clones of earlier builds from the source cache", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const source = `${config.baseDir}/source`;
    yield* fs.makeDirectory(`${source}/${RELEASE_COMMIT}/.git`, { recursive: true });
    yield* fs.makeDirectory(`${source}/24a5119/.git`, { recursive: true });
    const { triage } = yield* makeTriage();

    yield* triage.prepare({ client: {} });
    yield* triage.drain;

    assert.deepEqual((yield* fs.readDirectory(source)).toSorted(), [RELEASE_COMMIT]);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("opens triage without waiting to check or remove clones of earlier builds", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const source = `${config.baseDir}/source`;
    yield* fs.makeDirectory(`${source}/${RELEASE_COMMIT}/.git`, { recursive: true });
    yield* fs.makeDirectory(`${source}/24a5119/.git`, { recursive: true });
    // Held until triage opens: on large clones this check takes seconds.
    const staleCheckDone = yield* Deferred.make<void>();
    const { triage } = yield* makeTriage((command) =>
      command === "status"
        ? Deferred.await(staleCheckDone).pipe(Effect.as(""))
        : Effect.succeed(
            command === "ls-remote"
              ? `${RELEASE_COMMIT}\trefs/tags/v${packageJson.version}\n`
              : command === "rev-parse"
                ? `${RELEASE_COMMIT}\n`
                : "",
          ),
    );

    const { prompt } = yield* triage.prepare({ client: {} });
    yield* Deferred.succeed(staleCheckDone, undefined);

    assert.include(prompt, "triage-playbook.md");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("keeps a clone a later session reused while the prune was checking it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const source = `${config.baseDir}/source`;
    const [first, second] = ["1111111", "2222222"];
    yield* fs.makeDirectory(`${source}/${first}/.git`, { recursive: true });
    yield* fs.makeDirectory(`${source}/${second}/.git`, { recursive: true });
    const mains = [first, second];
    const checking = yield* Deferred.make<void>();
    const reused = yield* Deferred.make<void>();
    const { triage } = yield* makeTriage((command, input) =>
      command === "ls-remote"
        ? Effect.succeed(`${mains.shift()}\trefs/heads/main\n`)
        : command === "status"
          ? Deferred.succeed(checking, undefined).pipe(
              Effect.andThen(Deferred.await(reused)),
              Effect.as(""),
            )
          : Effect.succeed(command === "rev-parse" ? `${input.cwd.split("/").at(-1)}\n` : ""),
    );

    yield* triage.prepare({ client: {} });
    yield* Deferred.await(checking);
    yield* triage.prepare({ client: {} });
    yield* Deferred.succeed(reused, undefined);
    yield* triage.drain;

    assert.isTrue(yield* fs.exists(`${source}/${second}`));
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("keeps clones of earlier builds that hold local work", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const source = `${config.baseDir}/source`;
    const run = (cwd: string, ...args: string[]) =>
      git
        .execute({
          operation: "test",
          cwd,
          args: [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "-c",
            "commit.gpgsign=false",
            ...args,
          ],
        })
        .pipe(Effect.map((result) => result.stdout.trim()));
    const makeClone = Effect.fn(function* (
      name: string,
      setup: (cwd: string) => Effect.Effect<unknown, PlatformError.PlatformError | GitCommandError>,
    ) {
      const staging = yield* fs.makeTempDirectory({ directory: config.baseDir });
      yield* run(staging, "init", "--quiet");
      yield* fs.writeFileString(`${staging}/file.txt`, name);
      yield* run(staging, "add", "file.txt");
      yield* run(staging, "commit", "--quiet", "-m", "a");
      const commit = yield* run(staging, "rev-parse", "HEAD");
      yield* fs.rename(staging, `${source}/${commit}`);
      yield* setup(`${source}/${commit}`);
      return commit;
    });
    yield* fs.makeDirectory(source, { recursive: true });
    const stashed = yield* makeClone("stashed", (cwd) =>
      fs.writeFileString(`${cwd}/file.txt`, "b").pipe(Effect.andThen(run(cwd, "stash", "--quiet"))),
    );
    const untracked = yield* makeClone("untracked", (cwd) =>
      run(cwd, "config", "status.showUntrackedFiles", "no").pipe(
        Effect.andThen(fs.writeFileString(`${cwd}/repro.txt`, "x")),
      ),
    );
    const tagged = yield* makeClone("tagged", (cwd) =>
      run(cwd, "checkout", "--quiet", "--detach").pipe(
        Effect.andThen(run(cwd, "commit", "--quiet", "--allow-empty", "-m", "repro")),
        Effect.andThen(run(cwd, "tag", "repro")),
        Effect.andThen(run(cwd, "checkout", "--quiet", "-")),
      ),
    );
    const linked = `${config.baseDir}/linked`;
    const withWorktree = yield* makeClone("worktree", (cwd) =>
      run(cwd, "worktree", "add", "--quiet", "--detach", linked).pipe(
        Effect.andThen(run(linked, "commit", "--quiet", "--allow-empty", "-m", "repro")),
      ),
    );
    yield* makeClone("clean", () => Effect.void);
    yield* fs.makeDirectory(`${source}/${RELEASE_COMMIT}/.git`, { recursive: true });
    const { triage } = yield* makeTriage((command, input) =>
      ["status", "rev-list", "worktree"].includes(command)
        ? git.execute(input).pipe(Effect.map((result) => result.stdout))
        : Effect.succeed(
            command === "ls-remote"
              ? `${RELEASE_COMMIT}\trefs/tags/v${packageJson.version}\n`
              : `${RELEASE_COMMIT}\n`,
          ),
    );

    yield* triage.prepare({ client: {} });
    yield* triage.drain;

    assert.deepEqual(
      (yield* fs.readDirectory(source)).toSorted(),
      [RELEASE_COMMIT, stashed, untracked, tagged, withWorktree].toSorted(),
    );
    assert.notEqual(yield* run(linked, "rev-parse", "HEAD"), withWorktree);
  }).pipe(Effect.provide(TestLayer)),
);
