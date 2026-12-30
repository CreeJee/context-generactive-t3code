/**
 * One project's wiki, vocabulary, memory and memory batches over the context-agent engine's HTTP API,
 * read into T3's contract with long texts cut. An app older than a route reads as `Unsupported`.
 *
 * @module provider-context-agent/server/settings/engineKnowledge
 */
import {
  type ContextAgentAnswerProjectDomainQuestionInput,
  ContextAgentAnswerProjectDomainQuestionResult,
  type ContextAgentEngineSettingsError,
  ContextAgentChallengedProvenance,
  type ContextAgentEditProjectVocabularyInput,
  type ContextAgentEditProjectVocabularyResult,
  type ContextAgentMemoryBatchFailure,
  ContextAgentMemoryTrackingState,
  ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  ContextAgentMemoryExcerpt,
  ContextAgentMemorySearchItem,
  ContextAgentMemoryTraceEntry,
  ContextAgentProjectAgentAssumption,
  ContextAgentProjectMemoryBatchCommand,
  ContextAgentProjectMemoryBatchesData,
  ContextAgentProjectMemoryBatchesResult,
  ContextAgentProjectMemoryData,
  ContextAgentProjectMemoryResult,
  ContextAgentProjectOverlaySummary,
  ContextAgentProjectDomainQuestion,
  ContextAgentProjectVocabularyCommand,
  ContextAgentProjectWikiData,
  ContextAgentProjectWikiResult,
  type ContextAgentReadMemoryEvidenceInput,
  type ContextAgentReadProjectMemoryBatchesInput,
  type ContextAgentReadProjectWikiInput,
  type ContextAgentRunProjectMemoryBatchInput,
  type ContextAgentSearchProjectMemoryInput,
  ContextAgentTopicSummary,
  ContextAgentVocabularyEntry,
  ContextAgentWikiDraftingState,
} from "@t3tools/contracts/contextAgentSettings";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as UrlParams from "effect/http/UrlParams";

import { isRouteMissing } from "../engineHttp.ts";
import { engineRefusalCode } from "../engineRefusals.ts";
import { AbsentAsEmpty, AbsentAsNull, KnownCode, ReadableItems } from "../engineSchema.ts";
import { engineUnionOf } from "../engineUnion.ts";
import {
  BodyText,
  EngineAdr,
  EngineAgentAssumption,
  EngineDomainPage,
  EngineDomainQuestion,
  EngineKnowledgeArticle,
  EngineDomainQuestionBundle,
  EngineSuggestedGoal,
  EngineWikiConflict,
  MarkdownText,
  NoteText,
  TitleText,
} from "../engineWiki.ts";
import {
  getEngineSettingAnswer,
  postEngineSettingAnswer,
  readEngineSettingAnswer,
  settingsError,
} from "./engineSettingsHttp.ts";

const projectPath = (projectId: string, path: string, query: UrlParams.Input = {}) => {
  const search = UrlParams.toString(query);
  return `/api/projects/${encodeURIComponent(projectId)}/${path}${search === "" ? "" : `?${search}`}`;
};

const EngineProjectWiki = Schema.Struct({
  history: ContextAgentProjectWikiData.fields.history,
  projectId: Schema.String,
  view: Schema.Struct({
    domainPages: ReadableItems(EngineDomainPage),
    knowledgeArticles: ReadableItems(EngineKnowledgeArticle),
    adrs: ReadableItems(EngineAdr),
  }),
  // Whole entries: a change gives the entry as it was read, and saving writes all of it back.
  vocabulary: Schema.Array(ContextAgentVocabularyEntry),
  diff: Schema.NullOr(Schema.Struct({ summaryMarkdown: MarkdownText })),
  conflicts: ReadableItems(EngineWikiConflict),
  overlays: ReadableItems(
    Schema.Struct({
      ...ContextAgentProjectOverlaySummary.fields,
      sessionTitle: Schema.NullOr(TitleText),
    }),
  ),
  challengedProvenance: AbsentAsEmpty(
    ReadableItems(
      Schema.Struct({
        ...ContextAgentChallengedProvenance.fields,
        latestReason: Schema.NullOr(NoteText),
      }).pipe(Schema.encodeKeys({ memoryNodeId: "memoryEntryId" })),
      100,
    ),
  ),
  questions: ReadableItems(
    Schema.Struct({
      ...ContextAgentProjectDomainQuestion.fields,
      sessionTitle: Schema.NullOr(TitleText),
      question: EngineDomainQuestion,
    }),
    120,
  ),
  assumptions: ReadableItems(
    Schema.Struct({
      ...ContextAgentProjectAgentAssumption.fields,
      sessionTitle: Schema.NullOr(TitleText),
      assumption: EngineAgentAssumption,
    }),
    120,
  ),
  openBundles: ReadableItems(EngineDomainQuestionBundle, 20),
  openAllCopyText: MarkdownText,
  markdownFiles: Schema.Record(Schema.String, MarkdownText),
});

const openOverlaysFirst = Order.mapInput(
  Order.flip(Order.Boolean),
  ({ status }: ContextAgentProjectOverlaySummary) => status === "draft" || status === "approved",
);
/** The overlays a client is told of; the open ones come first, so a long history never hides them. */
const shownOverlays = (overlays: ReadonlyArray<ContextAgentProjectOverlaySummary>) =>
  Arr.sort(overlays, openOverlaysFirst).slice(0, 50);

const projectWiki = ({
  view: { domainPages, knowledgeArticles, adrs },
  diff,
  overlays,
  ...wiki
}: typeof EngineProjectWiki.Type): ContextAgentProjectWikiData => ({
  ...wiki,
  domainPages: domainPages.map(({ value }) => value),
  knowledgeArticles: knowledgeArticles.map(({ value }) => value),
  adrs: adrs.map(({ value }) => value),
  diffSummaryMarkdown: diff?.summaryMarkdown ?? "",
  overlays: shownOverlays(overlays),
});

export const readProjectWiki = Effect.fn("EngineKnowledge.readProjectWiki")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  { projectId, goalInstanceId }: Omit<ContextAgentReadProjectWikiInput, "instanceId">,
): Effect.fn.Return<ContextAgentProjectWikiResult, ContextAgentEngineSettingsError> {
  const answer = yield* getEngineSettingAnswer(
    httpClient,
    engineUrl,
    projectPath(projectId, "wiki", { goalInstanceId: goalInstanceId || undefined }),
  );
  if (isRouteMissing(answer)) return ContextAgentProjectWikiResult.cases.Unsupported.make({});
  const wiki = yield* readEngineSettingAnswer(EngineProjectWiki)(answer);
  return ContextAgentProjectWikiResult.cases.Available.make({ wiki: projectWiki(wiki) });
});

const encodeVocabularyCommand = Schema.encodeEffect(
  engineUnionOf(ContextAgentProjectVocabularyCommand),
);

export const editProjectVocabulary = Effect.fn("EngineKnowledge.editProjectVocabulary")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  { projectId, command }: Omit<ContextAgentEditProjectVocabularyInput, "instanceId">,
): Effect.fn.Return<ContextAgentEditProjectVocabularyResult, ContextAgentEngineSettingsError> {
  const answer = yield* postEngineSettingAnswer(
    httpClient,
    engineUrl,
    projectPath(projectId, "vocabulary"),
    yield* Effect.orDie(encodeVocabularyCommand(command)),
  );
  if (isRouteMissing(answer)) {
    return yield* settingsError(
      "refused",
      "Update and restart the context-agent engine to change the vocabulary.",
    );
  }
  const vocabulary = yield* readEngineSettingAnswer(Schema.Array(ContextAgentVocabularyEntry))(
    answer,
  );
  return { vocabulary };
});

const memoryFields = ContextAgentProjectMemoryData.fields;
const EngineProjectMemory = Schema.Struct({
  ...memoryFields,
  query: TitleText,
  counts: Schema.Struct({
    ...memoryFields.counts.fields,
    planCount: Schema.Int.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
  }),
  topTopics: AbsentAsEmpty(
    ReadableItems(Schema.Struct({ ...ContextAgentTopicSummary.fields, label: TitleText }), 24),
  ),
  activeTopic: AbsentAsNull(TitleText),
  hasMore: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  nextBeforeSeq: AbsentAsNull(Schema.Int),
  items: ReadableItems(
    Schema.Struct({
      ...ContextAgentMemorySearchItem.fields,
      projectName: TitleText,
      sessionTitle: Schema.NullOr(TitleText),
      snippet: NoteText,
      supersededBy: ReadableItems(Schema.String, 20),
      unconfirmedChallenges: ReadableItems(Schema.String, 20),
      topics: ReadableItems(TitleText, 10),
    }).pipe(Schema.encodeKeys({ memoryNodeId: "memoryEntryId" })),
    80,
  ),
});

type SearchMemoryInput = Omit<ContextAgentSearchProjectMemoryInput, "instanceId">;

const memoryPath = ({
  projectId,
  query,
  kind,
  topic,
  beforeSeq,
  crossProject,
  challengedOnly,
  limit,
}: SearchMemoryInput) =>
  projectPath(projectId, "memory", {
    q: query?.trim() || undefined,
    kind,
    topic: topic?.trim() || undefined,
    beforeSeq,
    crossProject: crossProject ? "1" : undefined,
    challengedOnly: challengedOnly ? "1" : undefined,
    limit,
  });

export const searchProjectMemory = Effect.fn("EngineKnowledge.searchProjectMemory")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  input: SearchMemoryInput,
): Effect.fn.Return<ContextAgentProjectMemoryResult, ContextAgentEngineSettingsError> {
  const first = yield* getEngineSettingAnswer(httpClient, engineUrl, memoryPath(input));
  // An app older than the `curated` kind refuses it; its notes are the closest it has.
  const answer =
    first.status === 400 && input.kind === "curated"
      ? yield* getEngineSettingAnswer(httpClient, engineUrl, memoryPath({ ...input, kind: "note" }))
      : first;
  if (isRouteMissing(answer)) return ContextAgentProjectMemoryResult.cases.Unsupported.make({});
  const memory = yield* readEngineSettingAnswer(EngineProjectMemory)(answer);
  return ContextAgentProjectMemoryResult.cases.Available.make({ memory });
});

const evidenceFields = ContextAgentMemoryEvidenceData.fields;
const traceFields = evidenceFields.trace.fields;
const EngineMemoryExcerpt = Schema.Struct({ ...ContextAgentMemoryExcerpt.fields, text: NoteText });
const traceTexts = { snippet: NoteText, reason: Schema.NullOr(NoteText) };
const EngineMemoryEvidence = Schema.Struct({
  ...evidenceFields,
  text: BodyText,
  provenance: ReadableItems(EngineMemoryExcerpt, 10),
  changes: ReadableItems(
    Schema.Struct({ ...evidenceFields.changes.value.fields, source: EngineMemoryExcerpt }),
    20,
  ),
  trace: Schema.Struct({
    chain: ReadableItems(
      Schema.Struct({ ...ContextAgentMemoryTraceEntry.fields, snippet: NoteText }),
      20,
    ),
    challengedBy: ReadableItems(
      Schema.Struct({ ...traceFields.challengedBy.value.fields, ...traceTexts }),
      20,
    ),
    unconfirmed: ReadableItems(
      Schema.Struct({ ...traceFields.unconfirmed.value.fields, ...traceTexts }),
      20,
    ),
  }),
}).pipe(Schema.encodeKeys({ memoryNodeId: "memoryEntryId" }));

export const readMemoryEvidence = Effect.fn("EngineKnowledge.readMemoryEvidence")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  {
    projectId,
    memoryNodeId,
    offset,
    crossProject,
  }: Omit<ContextAgentReadMemoryEvidenceInput, "instanceId">,
): Effect.fn.Return<ContextAgentMemoryEvidenceResult, ContextAgentEngineSettingsError> {
  const answer = yield* getEngineSettingAnswer(
    httpClient,
    engineUrl,
    projectPath(projectId, `memory/${encodeURIComponent(memoryNodeId)}`, {
      offset,
      crossProject: crossProject ? "1" : undefined,
    }),
  );
  if (isRouteMissing(answer)) return ContextAgentMemoryEvidenceResult.cases.Unsupported.make({});
  if (
    answer.status === 404 &&
    Option.contains(engineRefusalCode(answer.body), "memory_entry_not_found")
  ) {
    return ContextAgentMemoryEvidenceResult.cases.NotFound.make({});
  }
  const detail = yield* readEngineSettingAnswer(EngineMemoryEvidence)(answer);
  return ContextAgentMemoryEvidenceResult.cases.Available.make({ detail });
});

/** An app without Goal tasks to reconcile, or a next Goal to suggest, leaves them out. */
const EngineDomainQuestionAnswerResult = Schema.Struct({
  ...ContextAgentAnswerProjectDomainQuestionResult.fields,
  reconcilingGoalTaskIds: AbsentAsEmpty(Schema.Array(Schema.String)),
  suggestedGoal: AbsentAsNull(EngineSuggestedGoal),
}).pipe(Schema.encodeKeys({ reconcilingGoalTaskIds: "reconciledGoalTaskIds" }));

export const answerProjectDomainQuestion = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  {
    sessionId,
    questionId,
    ...answer
  }: Omit<ContextAgentAnswerProjectDomainQuestionInput, "instanceId">,
): Effect.Effect<ContextAgentAnswerProjectDomainQuestionResult, ContextAgentEngineSettingsError> =>
  Effect.flatMap(
    postEngineSettingAnswer(
      httpClient,
      engineUrl,
      `/api/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}`,
      answer,
    ),
    readEngineSettingAnswer(EngineDomainQuestionAnswerResult),
  );

/** The app's names for why one of its jobs over memory stopped short. */
export const MEMORY_JOB_FAILURES = {
  storage: "storage",
  embedding: "embedding",
  model_unavailable: "modelUnavailable",
  model_unreachable: "modelUnreachable",
  internal: "internal",
} satisfies Record<string, ContextAgentMemoryBatchFailure>;

const jobFailure = {
  fields: { failure: KnownCode(MEMORY_JOB_FAILURES) },
  keys: { failure: "reason" },
};
const EngineMemoryBatches = Schema.Struct({
  ...ContextAgentProjectMemoryBatchesData.fields,
  tracking: engineUnionOf(ContextAgentMemoryTrackingState, jobFailure),
  wikiDrafting: engineUnionOf(ContextAgentWikiDraftingState, jobFailure),
}).pipe(Schema.encodeKeys({ wikiDrafting: "wikiProposalJob" }));

const encodeMemoryBatchCommand = Schema.encodeEffect(
  engineUnionOf(ContextAgentProjectMemoryBatchCommand),
);

export const readProjectMemoryBatches = Effect.fn("EngineKnowledge.readProjectMemoryBatches")(
  function* (
    httpClient: HttpClient.HttpClient,
    engineUrl: string,
    { projectId }: Omit<ContextAgentReadProjectMemoryBatchesInput, "instanceId">,
  ): Effect.fn.Return<ContextAgentProjectMemoryBatchesResult, ContextAgentEngineSettingsError> {
    const path = projectPath(projectId, "knowledge-jobs");
    const answer = yield* getEngineSettingAnswer(httpClient, engineUrl, path);
    if (isRouteMissing(answer)) {
      return ContextAgentProjectMemoryBatchesResult.cases.Unsupported.make({});
    }
    const jobs = yield* readEngineSettingAnswer(EngineMemoryBatches)(answer);
    return ContextAgentProjectMemoryBatchesResult.cases.Available.make({ jobs });
  },
);

/** Starts or stops a job, or decides a proposal; the answer is where the jobs stand after it. */
export const runProjectMemoryBatch = Effect.fn("EngineKnowledge.runProjectMemoryBatch")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  { projectId, command }: Omit<ContextAgentRunProjectMemoryBatchInput, "instanceId">,
): Effect.fn.Return<ContextAgentProjectMemoryBatchesResult, ContextAgentEngineSettingsError> {
  const answer = yield* postEngineSettingAnswer(
    httpClient,
    engineUrl,
    projectPath(projectId, "knowledge-jobs"),
    yield* Effect.orDie(encodeMemoryBatchCommand(command)),
  );
  if (isRouteMissing(answer)) {
    return ContextAgentProjectMemoryBatchesResult.cases.Unsupported.make({});
  }
  const jobs = yield* readEngineSettingAnswer(EngineMemoryBatches)(answer);
  return ContextAgentProjectMemoryBatchesResult.cases.Available.make({ jobs });
});
