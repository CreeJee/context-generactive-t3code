/**
 * What web and mobile share to show and change the context-agent engine's memory.
 *
 * @module client-runtime/contextAgentMemory
 */
import {
  type ContextAgentEmbeddingMode,
  ContextAgentEmbeddingRunner,
  type ContextAgentEmbeddingSettings,
  ContextAgentImportActivity,
  type ContextAgentImportedSource,
  type ContextAgentImportFailure,
  type ContextAgentImportFailureReason,
  type ContextAgentImportSettings,
  type ContextAgentImportSource,
  ContextAgentConversationImportHealth,
  type ContextAgentKnowledgeJobFailure,
  ContextAgentKnowledgeTrackingState,
  type ContextAgentMemoryEvidenceData,
  type ContextAgentMemoryKindFilter,
  type ContextAgentMemoryEntryKind,
  type ContextAgentMemoryRepair,
  type ContextAgentMemorySearchItem,
  ContextAgentModelDownload,
  type ContextAgentModelPurpose,
  type ContextAgentProjectKnowledgeJobsData,
  type ContextAgentProjectMemoryData,
  type ContextAgentUnplacedFolder,
  type ContextAgentUnplacedReason,
  ContextAgentWebGpuCheck,
  type ContextAgentWebGpuFailure,
} from "@t3tools/contracts/contextAgentSettings";
import * as Match from "effect/Match";
import * as Struct from "effect/Struct";
import { type M, mSource, msg, part, plural, type Msg } from "gt-i18n";

import { resolveMarkedText } from "./errors/translatable.ts";

/** Shows an ISO 8601 time the way the client's settings ask for. */
type FormatTime = (iso: string) => string;

/** The sentences that have something to say, as one text; null when none has. */
const sentences = (lines: ReadonlyArray<string | Msg | null>, resolve: M): string | null => {
  const shown = lines.filter((line) => line !== null);
  return shown.length === 0 ? null : resolveMarkedText(shown, resolve);
};

/** The fullest the model's context may get before earlier messages go as a summary, in percent. */
export const SUMMARY_START_LIMIT = 50;

export const EMBEDDING_MODE_LABELS = {
  auto: msg({ context: "where embedding runs" })`Automatic`,
  cpu: "CPU",
  gpu: msg("GPU (faster)"),
} satisfies Record<ContextAgentEmbeddingMode, string | Msg>;

/** Where the embedding model runs now; null when the app does not run it itself. */
export const embeddingRunnerLabel = ({
  runner,
}: ContextAgentEmbeddingSettings): string | Msg | null =>
  ContextAgentEmbeddingRunner.match(runner, {
    Other: () => null,
    Local: ({ mode, device }) => {
      if (device === null)
        return msg`${{ mode: mode.toUpperCase() }} mode, not loaded yet. The model loads with the first statement it embeds.`;
      if (mode === "cpu") return msg("Running on the CPU.");
      return device === "webgpu"
        ? msg("Running on the GPU through WebGPU.")
        : msg(
            "GPU mode, running on the CPU: WebGPU is missing, so the GPU model makes the same vectors more slowly.",
          );
    },
  });

/** Whether the app runs in another mode after its next start. */
export const embeddingModeChangesOnRestart = ({
  runner,
  nextMode,
}: ContextAgentEmbeddingSettings): boolean =>
  ContextAgentEmbeddingRunner.guards.Local(runner) && runner.mode !== nextMode;

export const embeddingStatusText = (
  embedding: ContextAgentEmbeddingSettings,
  resolve: M = mSource,
): string | null =>
  sentences(
    [
      embeddingRunnerLabel(embedding),
      embeddingModeChangesOnRestart(embedding)
        ? msg`After the app restarts it runs in ${{ mode: embedding.nextMode.toUpperCase() }} mode, and makes the vectors again if that mode has none. Text search works meanwhile.`
        : null,
      embedding.unindexed > 0
        ? msg`${plural(
            { count: embedding.unindexed },
            {
              one: part`${{ count: embedding.unindexed }} statement has no vector yet.`,
              other: part`${{ count: embedding.unindexed }} statements have no vector yet.`,
            },
          )} Recent conversations go first.`
        : null,
    ],
    resolve,
  );

const WEB_GPU_FAILURE_LABELS = {
  noDevice: msg("No WebGPU device was found."),
  workerLoadFailed: msg("The embedding worker could not load the model."),
  workerRunFailed: msg("The embedding worker could not embed a test statement."),
  workerLost: msg("The embedding worker ended without answering."),
  testFailed: msg("The test embedding failed."),
  other: msg("Something went wrong while checking."),
} satisfies Record<ContextAgentWebGpuFailure, string | Msg>;

export const webGpuCheckText = (
  check: ContextAgentWebGpuCheck,
  formatTime: FormatTime,
  resolve: M = mSource,
): string =>
  resolve(
    ContextAgentWebGpuCheck.match(check, {
      Unchecked: () => msg("Not checked yet."),
      Checking: () => msg("Checking. The first check downloads the GPU model, about 570 MB."),
      Available: ({ checkedAt }) => msg`Available, checked ${{ time: formatTime(checkedAt) }}.`,
      Unavailable: ({ checkedAt, failure }) =>
        msg`Unavailable, checked ${{ time: formatTime(checkedAt) }}. ${{ reason: resolve(WEB_GPU_FAILURE_LABELS[failure]) }}`,
    }),
  );

const MODEL_PURPOSE_LABELS = {
  embedding: msg("Embedding model"),
  rerank: msg("Search result ranking model"),
  gpuCheck: msg("Embedding model for the WebGPU check"),
} satisfies Record<ContextAgentModelPurpose, string | Msg>;

const timeLeftLabel = (secondsLeft: number): string | Msg => {
  if (secondsLeft < 60) return msg("under a minute left");
  const minutes = Math.round(secondsLeft / 60);
  return minutes < 60
    ? msg`about ${{ minutes }} min left`
    : msg`about ${{ hours: Math.floor(minutes / 60) }} h ${{ minutes: minutes % 60 }} min left`;
};

export interface ModelDownloadContent {
  readonly title: string;
  readonly description: string;
  /** How much is in and how long the rest takes; null once the download failed. */
  readonly status: string | null;
  /** The part that is in, from 0 to 1; null while the size is unknown or the download failed. */
  readonly fraction: number | null;
}

export const modelDownloadContent = (
  download: ContextAgentModelDownload,
  formatBytes: (bytes: number) => string,
  resolve: M = mSource,
): ModelDownloadContent => {
  const title = resolve(MODEL_PURPOSE_LABELS[download.purpose]);
  return ContextAgentModelDownload.match(download, {
    Failed: ({ model }) => ({
      title,
      description: resolve(msg`Could not download ${{ model }}. Check the network and try again.`),
      status: null,
      fraction: null,
    }),
    Downloading: ({ model, loadedBytes, totalBytes, secondsLeft }) => {
      const amount = resolve(
        totalBytes === 0
          ? msg("Finding the download size")
          : loadedBytes >= totalBytes
            ? msg("Downloaded; loading the model")
            : msg`${{ loaded: formatBytes(loadedBytes) }} of ${{ total: formatBytes(totalBytes) }} (${{ percent: Math.round((loadedBytes / totalBytes) * 100) }}%)`,
      );
      return {
        title,
        description: resolve(msg`Downloading ${{ model }}`),
        status:
          secondsLeft === null ? amount : `${amount} · ${resolve(timeLeftLabel(secondsLeft))}`,
        fraction: totalBytes === 0 ? null : Math.min(1, loadedBytes / totalBytes),
      };
    },
  });
};

/** What the check of the stored links does or did; null when it found nothing wrong. */
export const memoryRepairLabel = ({
  status,
  error,
  repairedLinks,
  suppressedLinks,
  retiredTopics,
}: ContextAgentMemoryRepair): string | Msg | null =>
  Match.value(status).pipe(
    Match.when("pending", () => msg("The app checks the stored memory soon.")),
    Match.when("running", () => msg("Checking the stored memory.")),
    Match.when("failed", () => msg`The check failed: ${{ error: error ?? "" }}`),
    Match.when("completed", () =>
      repairedLinks + suppressedLinks + retiredTopics > 0
        ? msg`Fixed ${{ repaired: repairedLinks }} evidence links and ${{ suppressed: suppressedLinks }} meaning links, and retired ${{ retired: retiredTopics }} stray topics.`
        : null,
    ),
    Match.exhaustive,
  );

export const failedInterpretationsLabel = (failed: number): string | Msg =>
  msg`${plural(
    { count: failed },
    {
      one: part`${{ count: failed }} statement not interpreted`,
      other: part`${{ count: failed }} statements not interpreted`,
    },
  )}`;

export const IMPORT_SOURCE_NAMES = {
  claudeCode: "Claude Code",
  codex: "Codex CLI",
} satisfies Record<ContextAgentImportSource, string>;

const unreadConversationsLabel = (failed: number): string | Msg | null =>
  failed > 0
    ? msg`${plural(
        { count: failed },
        {
          one: part`${{ count: failed }} could not be read.`,
          other: part`${{ count: failed }} could not be read.`,
        },
      )}`
    : null;

const IMPORT_CRASH_LABELS = {
  start: msg("It could not start."),
  count: msg("It could not count the conversations."),
  pass: msg("It failed while reading conversations."),
  lost: msg("It was cut off."),
};

const importActivityLines = (
  activity: ContextAgentImportActivity,
  formatTime: FormatTime,
  resolve: M,
): ReadonlyArray<string | Msg | null> =>
  ContextAgentImportActivity.match(activity, {
    Crashed: ({ finishedAt, reason }) => [
      msg`The import stopped partway at ${{ time: formatTime(finishedAt) }}. ${{ reason: resolve(IMPORT_CRASH_LABELS[reason]) }}`,
    ],
    Running: ({ checked, total, written, failed }) => [
      msg`Reading conversations: ${{ checked: checked.toLocaleString() }} of ${{ total: total.toLocaleString() }} checked, ${{ written: written.toLocaleString() }} memory entries added.`,
      unreadConversationsLabel(failed),
    ],
    Finished: ({ finishedAt, checked, written, failed }) => [
      msg`At ${{ time: formatTime(finishedAt) }}, checked ${{ checked: checked.toLocaleString() }} conversations and added ${{ written: written.toLocaleString() }} memory entries.`,
      unreadConversationsLabel(failed),
    ],
  });

export const importStatusText = (
  { activity, unindexed }: ContextAgentImportSettings,
  formatTime: FormatTime,
  resolve: M = mSource,
): string | null =>
  sentences(
    [
      ...(activity === null ? [] : importActivityLines(activity, formatTime, resolve)),
      unindexed > 0
        ? msg`${plural(
            { count: unindexed },
            {
              one: part`${{ count: unindexed }} imported statement is still being indexed.`,
              other: part`${{ count: unindexed }} imported statements are still being indexed.`,
            },
          )} Recent conversations go first, and text search finds them meanwhile.`
        : null,
    ],
    resolve,
  );

export const conversationImportHealthLabel = (
  watch: ContextAgentConversationImportHealth,
): string | Msg =>
  ContextAgentConversationImportHealth.match(watch, {
    Healthy: () => msg("Watching."),
    Retrying: ({ attempt, of }) => msg`Retrying, ${{ attempt }} of ${{ of }}.`,
    Exhausted: () =>
      msg("Stopped retrying after the same failure kept coming. Find the cause, then restart it."),
    Defected: () => msg("Stopped by a fault."),
  });

/** A watch that starts again only when the user restarts it. */
export const isStoppedConversationImportHealth = ContextAgentConversationImportHealth.isAnyOf([
  "Exhausted",
  "Defected",
]);

/** What was read of one agent. Conversations read before stay counted after their files go. */
export const importedSourceText = (
  { transcripts, migrated, memoryEntries, failed }: ContextAgentImportedSource,
  resolve: M = mSource,
): string | null =>
  sentences(
    [
      msg`Found ${{ transcripts: transcripts.toLocaleString() }} conversations on this computer. Read ${{ migrated: migrated.toLocaleString() }} into ${{ memoryEntries: memoryEntries.toLocaleString() }} memory entries.`,
      unreadConversationsLabel(failed),
    ],
    resolve,
  );

const UNPLACED_REASON_LABELS = {
  missing: msg("The folder is gone."),
  notFolder: msg("It is not a folder."),
  overlapsAppStorage: msg("This app's storage folder is inside it, or it is inside that folder."),
  unknownConversation: msg("Which conversation it holds is unknown."),
  noProject: msg("No project was found for it."),
  other: msg("It cannot be a project."),
} satisfies Record<ContextAgentUnplacedReason, string | Msg>;

/** How many conversations a folder holds, and why it cannot be a project. */
export const unplacedFolderText = (
  { transcripts, reason }: ContextAgentUnplacedFolder,
  resolve: M = mSource,
): string =>
  resolve(
    msg`${plural(
      { count: transcripts },
      {
        one: part`${{ count: transcripts }} conversation`,
        other: part`${{ count: transcripts }} conversations`,
      },
    )}. ${{ reason: resolve(UNPLACED_REASON_LABELS[reason]) }}`,
  );

const IMPORT_FAILURE_LABELS = {
  unreadable: msg("The file could not be read."),
  notFound: msg("The file was not found."),
  permissionDenied: msg("There is no permission to read the file."),
  badFormat: msg("The conversation's format could not be read."),
  decompressFailed: msg("The compressed conversation could not be unpacked."),
  storeFailed: msg("Memory storage could not be written."),
  unexpected: msg("An unexpected error happened."),
  interrupted: msg("The import was interrupted."),
  other: msg("It could not be imported."),
} satisfies Record<ContextAgentImportFailureReason, string | Msg>;

export const importFailureText = (
  { reasons }: ContextAgentImportFailure,
  resolve: M = mSource,
): string =>
  resolveMarkedText(
    reasons.map((reason) => IMPORT_FAILURE_LABELS[reason]),
    resolve,
  );

export const KNOWLEDGE_JOB_FAILURE_LABELS = {
  storage: msg("Could not read or write project memory storage."),
  embedding: msg("Embedding or text indexing failed during the job."),
  modelUnavailable: msg("No signed-in model is available. Check provider sign-in and try again."),
  modelUnreachable: msg(
    "The model stopped answering twice in a row. Check your connection and try again.",
  ),
  internal: msg("The batch job stopped unexpectedly. Try again."),
  other: msg("The batch job could not finish. Try again."),
} satisfies Record<ContextAgentKnowledgeJobFailure, string | Msg>;

export interface KnowledgeTrackingStatus {
  readonly text: string;
  /** What the running job has found so far. */
  readonly found: string | null;
  /** Null while there is nothing to measure. */
  readonly percent: number | null;
}

/** Where the search for the project's topics and corrections stands. */
export const knowledgeTrackingStatus = (
  { coverage, tracking }: ContextAgentProjectKnowledgeJobsData,
  resolve: M = mSource,
): KnowledgeTrackingStatus => {
  const waiting = coverage.unqueuedStatements + coverage.pendingStatements;
  return ContextAgentKnowledgeTrackingState.match(tracking, {
    Idle: () => ({
      text: resolve(
        waiting > 0
          ? msg`Backlog ready: ${{ count: waiting.toLocaleString() }} statements waiting to be tracked.`
          : msg("All eligible user statements are queued and tracked."),
      ),
      found: null,
      percent: null,
    }),
    Running: ({ phase, done, total, topicsAdded, correctionsAdded, failedInRun }) => ({
      text: resolve(
        phase === "indexing"
          ? msg("Indexing lexical & vector backlog…")
          : msg`Tracking provenance: ${{ done: done.toLocaleString() }} / ${{ total: total.toLocaleString() }} statements`,
      ),
      found: resolve(
        msg`+${{ topics: topicsAdded.toLocaleString() }} topics · +${{ corrections: correctionsAdded.toLocaleString() }} corrections · ${{ failed: failedInRun.toLocaleString() }} failed`,
      ),
      percent:
        phase === "interpreting" && total > 0
          ? Math.max(0, Math.min(100, Math.round((done / total) * 100)))
          : null,
    }),
    Completed: ({ processed, topicsAdded, correctionsAdded, failedInRun }) => ({
      text: resolve(
        msg`Last run processed ${{ processed: processed.toLocaleString() }} statements (+${{ topics: topicsAdded.toLocaleString() }} topics, +${{ corrections: correctionsAdded.toLocaleString() }} corrections, ${{ failed: failedInRun.toLocaleString() }} failed).`,
      ),
      found: null,
      percent: null,
    }),
    Failed: ({ failure, processed }) => ({
      text: `${resolve(KNOWLEDGE_JOB_FAILURE_LABELS[failure])} (${processed.toLocaleString()})`,
      found: null,
      percent: null,
    }),
    Stopped: ({ processed }) => ({
      text: resolve(
        msg`Stopped after processing ${{ processed: processed.toLocaleString() }} statements.`,
      ),
      found: null,
      percent: null,
    }),
  });
};

/** The kinds of memory a search can be narrowed to, in the order they show. */
export const MEMORY_KIND_FILTERS: ReadonlyArray<{
  readonly kind: ContextAgentMemoryKindFilter;
  readonly label: string | Msg;
}> = [
  { kind: "curated", label: msg("Curated") },
  { kind: "all", label: msg("All") },
  { kind: "topic", label: msg("Topics") },
  { kind: "note", label: msg("Notes") },
  { kind: "plan", label: msg("Plans") },
  { kind: "statement", label: msg("Statements") },
  { kind: "observation", label: msg("Observations") },
];

export const MEMORY_NODE_KIND_LABELS = {
  user: msg("User"),
  assistant: msg("Assistant"),
  tool_call: msg("Tool call"),
  tool_result: msg("Tool result"),
  file_observation: msg("File observation"),
  topic: msg("Topic"),
  note: msg("Note"),
  plan: msg("Plan"),
} satisfies Record<ContextAgentMemoryEntryKind, string | Msg>;

export const MEMORY_ASSESSMENT_LABELS = {
  no_recorded_change: msg("No recorded change"),
  recorded_change: msg("Corrected or retracted"),
  context_changed: msg("Ancestor context changed"),
  unresolved: msg("Unconfirmed challenge pending"),
  untraced: msg("No provenance trace"),
} satisfies Record<ContextAgentMemoryEvidenceData["assessment"], string | Msg>;

const MEMORY_PAGE_SIZE = 40;

/** What narrows a search of the stored memories. */
interface MemorySearchFilters {
  /** Empty browses the memories, the newest first. */
  readonly query: string;
  readonly kind: ContextAgentMemoryKindFilter;
  readonly topic: string | null;
  readonly crossProject: boolean;
  readonly challengedOnly: boolean;
}

/** A search of the stored memories, and the page of it to read. */
export interface MemorySearch extends MemorySearchFilters {
  /** Null reads the first page. */
  readonly beforeSeq: number | null;
  readonly earlierPages: ReadonlyArray<ContextAgentMemorySearchItem>;
}

export const initialMemorySearch: MemorySearch = {
  query: "",
  kind: "curated",
  topic: null,
  crossProject: false,
  challengedOnly: false,
  beforeSeq: null,
  earlierPages: [],
};

/** The search with other filters, from its first page; the same filters keep the pages read. */
export const narrowedMemorySearch = (
  search: MemorySearch,
  filters: Partial<MemorySearchFilters>,
): MemorySearch =>
  Struct.keys(filters).every((name) => filters[name] === search[name])
    ? search
    : { ...search, ...filters, beforeSeq: null, earlierPages: [] };

export const isSearchedTopic = ({ topic }: MemorySearch, label: string): boolean =>
  topic !== null && topic.toLowerCase() === label.toLowerCase();

export const withToggledTopic = (search: MemorySearch, label: string): MemorySearch =>
  narrowedMemorySearch(search, { topic: isSearchedTopic(search, label) ? null : label });

export const memorySearchInput = ({
  query,
  kind,
  topic,
  crossProject,
  challengedOnly,
  beforeSeq,
}: MemorySearch) => ({
  kind,
  crossProject,
  challengedOnly,
  limit: MEMORY_PAGE_SIZE,
  ...(query.length > 0 ? { query } : {}),
  ...(topic !== null ? { topic } : {}),
  ...(beforeSeq !== null ? { beforeSeq } : {}),
});

/** What a search found. `memory` is its latest page, or null while that is being read. */
export const memorySearchContent = (
  search: MemorySearch,
  memory: ContextAgentProjectMemoryData | null,
) => {
  const items = [
    ...new Map(
      [...search.earlierPages, ...(memory?.items ?? [])].map((item) => [
        `${item.projectId}-${item.memoryEntryId}`,
        item,
      ]),
    ).values(),
  ];
  const showsOnlyCurated = search.kind === "curated" && search.topic === null;
  const nextPage: MemorySearch | null =
    memory !== null && memory.hasMore && memory.nextBeforeSeq !== null
      ? { ...search, beforeSeq: memory.nextBeforeSeq, earlierPages: items }
      : null;
  return {
    items,
    nextPage,
    nothingFoundLabel:
      memory?.mode === "search"
        ? msg("No matching memory entries were found for this query.")
        : showsOnlyCurated
          ? msg(
              "No curated notes, plans, or corrections yet. Start batch tracking above or switch to All to inspect raw messages.",
            )
          : msg("No stored memory entries match the current filters yet."),
    /** Whether the kinds of memory left out may hold something. */
    canShowAllKinds: memory?.mode === "browse" && showsOnlyCurated,
  };
};

/** A snippet around the part the search matched; `match` is null when it names no part. */
export const matchedSnippet = ({ snippet, matchedSpan }: ContextAgentMemorySearchItem) => {
  if (
    matchedSpan === null ||
    matchedSpan.length <= 0 ||
    matchedSpan.offset < 0 ||
    matchedSpan.offset >= snippet.length
  )
    return { before: snippet, match: null, after: "" };
  const end = matchedSpan.offset + matchedSpan.length;
  return {
    before: snippet.slice(0, matchedSpan.offset),
    match: snippet.slice(matchedSpan.offset, end),
    after: snippet.slice(end),
  };
};
