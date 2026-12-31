/**
 * The context-agent engine's memory settings over its HTTP API, read into T3's contract: long
 * conversations, recall, embedding, model downloads, failed interpretations and imports.
 *
 * @module provider-context-agent/server/settings/engineMemorySettings
 */
import {
  ContextAgentConversationSettings,
  ContextAgentEmbeddingRunner,
  ContextAgentEmbeddingSettings,
  ContextAgentImportActivity,
  ContextAgentImportedSource,
  ContextAgentImportFailure,
  ContextAgentImportFailureReason,
  ContextAgentImportSettings,
  ContextAgentInterpretationSettings,
  ContextAgentModelDownload,
  ContextAgentRecallProject,
  ContextAgentRecallSettings,
  ContextAgentUnplacedFolder,
  ContextAgentWebGpuCheck,
} from "@t3tools/contracts/contextAgentSettings";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as HttpClient from "effect/http/HttpClient";

import { KnownCode, readAs } from "../engineSchema.ts";
import { engineUnionOf, JsonTaggedUnion } from "../engineUnion.ts";
import { getEngineSetting } from "./engineSettingsHttp.ts";

const EngineEmbeddingSettings = Schema.Struct({
  ...ContextAgentEmbeddingSettings.fields,
  runner: engineUnionOf(ContextAgentEmbeddingRunner),
  webGpu: engineUnionOf(ContextAgentWebGpuCheck, {
    fields: {
      failure: KnownCode({
        "no WebGPU device": "noDevice",
        worker_load_failed: "workerLoadFailed",
        worker_run_failed: "workerRunFailed",
        worker_lost_failed: "workerLost",
        embedding_failed: "testFailed",
      }),
    },
    keys: { failure: "reason" },
  }),
}).pipe(
  Schema.encodeKeys({
    mode: "choice",
    runner: "running",
    nextMode: "next",
    webGpu: "gpu",
    repair: "maintenance",
  }),
);

export const EngineModelPurpose = Schema.Literals(["embedding", "rerank", "gpu-check"]).transform([
  "embedding",
  "rerank",
  "gpuCheck",
]);

const EngineModelDownload = engineUnionOf(ContextAgentModelDownload, {
  fields: { purpose: EngineModelPurpose },
  keys: { loadedBytes: "loaded", totalBytes: "total" },
});

const EngineImportSource = Schema.Literals(["claude-code", "codex"]).transform([
  "claudeCode",
  "codex",
]);

const importFailureReasons: Readonly<Record<string, ContextAgentImportFailureReason>> = {
  PlatformError: "unreadable",
  "PlatformError:NotFound": "notFound",
  "PlatformError:PermissionDenied": "permissionDenied",
  SchemaError: "badFormat",
  TranscriptDecompressFailed: "decompressFailed",
  ImportStoreFailed: "storeFailed",
  BulkWriteFailed: "storeFailed",
  SqlError: "storeFailed",
  Defect: "unexpected",
  Interrupted: "interrupted",
};

/**
 * A recorded failure's tags, `Tag` or `Tag:Reason` joined by commas. Anything unknown, such as text
 * an older app stored, is `other`: it can hold paths or transcript content.
 */
const EngineImportFailureReasons = readAs(
  Schema.String,
  Schema.Array(ContextAgentImportFailureReason),
  (recorded) =>
    Arr.dedupe(
      recorded.split(",").map((failure) =>
        Record.get(importFailureReasons, failure).pipe(
          Option.orElse(() => Record.get(importFailureReasons, failure.split(":")[0] ?? "")),
          Option.getOrElse(() => "other" as const),
        ),
      ),
    ),
);

const ImportedSource = Schema.Struct({
  ...ContextAgentImportedSource.fields,
  source: EngineImportSource,
});

const EngineImportSettings = Schema.Struct({
  ...ContextAgentImportSettings.fields,
  sources: Schema.Array(
    Schema.Union([
      ImportedSource.pipe(Schema.encodeKeys({ source: "name" })),
      ImportedSource.pipe(Schema.encodeKeys({ source: "name", memoryNodes: "memoryEntries" })),
    ]),
  ),
  unplaced: Schema.Array(
    Schema.Struct({
      ...ContextAgentUnplacedFolder.fields,
      reason: KnownCode({
        not_found: "missing",
        not_directory: "notFolder",
        overlaps_storage: "overlapsAppStorage",
        no_session_line: "unknownConversation",
        no_project: "noProject",
      }),
    }).pipe(Schema.encodeKeys({ folder: "cwd" })),
  ),
  failures: Schema.Array(
    Schema.Struct({
      ...ContextAgentImportFailure.fields,
      source: EngineImportSource,
      reasons: EngineImportFailureReasons,
    }).pipe(Schema.encodeKeys({ reasons: "reason" })),
  ),
  activity: Schema.NullOr(engineUnionOf(ContextAgentImportActivity)),
  // The app names these cases the contract's way.
  health: Schema.NullOr(
    JsonTaggedUnion({
      Healthy: {},
      Retrying: { attempt: Schema.Int, of: Schema.Int },
      Exhausted: { error: Schema.String },
      Defected: {},
    }),
  ),
}).pipe(Schema.encodeKeys({ watching: "enabled" }));

const EngineRecallProject = Schema.Struct({
  ...ContextAgentRecallProject.fields,
  foundByOtherProjects: readAs(Schema.Boolean, Schema.Boolean, (excluded) => !excluded),
}).pipe(Schema.encodeKeys({ foundByOtherProjects: "crossProjectMemorySearchExcluded" }));

const recallFields = Struct.omit(ContextAgentRecallSettings.fields, ["projects"]);
const EngineRecall = Schema.Struct(recallFields);

export const readConversationSettings = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  getEngineSetting(
    httpClient,
    engineUrl,
    ContextAgentConversationSettings,
    "/api/settings/conversation",
  );

export const readRecallSettings = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  Effect.map(
    Effect.all(
      {
        recall: getEngineSetting(
          httpClient,
          engineUrl,
          EngineRecall,
          "/api/settings/memory-search",
        ),
        projects: getEngineSetting(
          httpClient,
          engineUrl,
          Schema.Array(EngineRecallProject),
          "/api/projects",
        ),
      },
      { concurrency: "unbounded" },
    ),
    ({ recall, projects }) => ({ ...recall, projects }),
  );

export const readInterpretationSettings = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  getEngineSetting(
    httpClient,
    engineUrl,
    ContextAgentInterpretationSettings,
    "/api/settings/interpretation",
  );

export const readEmbeddingSettings = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  getEngineSetting(httpClient, engineUrl, EngineEmbeddingSettings, "/api/settings/embedding");

export const readModelDownloads = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  getEngineSetting(
    httpClient,
    engineUrl,
    Schema.Array(EngineModelDownload),
    "/api/settings/model-downloads",
  );

export const readImportSettings = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  getEngineSetting(
    httpClient,
    engineUrl,
    EngineImportSettings,
    "/api/settings/conversation-imports",
  );
