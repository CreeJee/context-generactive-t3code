/**
 * One project's wiki, vocabulary, memory and knowledge jobs over the context-agent app's HTTP API,
 * read into T3's contract with long texts cut. An app older than a route reads as `Unsupported`.
 *
 * @module provider-context-agent/server/settings/engineKnowledge
 */
import {
  type ContextAgentAnswerProjectQuestionInput,
  ContextAgentAnswerProjectQuestionResult,
  type ContextAgentAppSettingsError,
  ContextAgentChallengedProvenance,
  type ContextAgentEditProjectVocabularyInput,
  type ContextAgentEditProjectVocabularyResult,
  type ContextAgentKnowledgeJobFailure,
  ContextAgentKnowledgeTrackingState,
  ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  ContextAgentMemoryExcerpt,
  ContextAgentMemorySearchItem,
  ContextAgentMemoryTraceNode,
  ContextAgentProjectAssumption,
  ContextAgentProjectKnowledgeJobCommand,
  ContextAgentProjectKnowledgeJobsData,
  ContextAgentProjectKnowledgeJobsResult,
  ContextAgentProjectMemoryData,
  ContextAgentProjectMemoryResult,
  ContextAgentProjectOverlaySummary,
  ContextAgentProjectQuestion,
  ContextAgentProjectVocabularyCommand,
  ContextAgentProjectVocabularyEntry,
  type ContextAgentProjectWikiData,
  ContextAgentProjectWikiResult,
  type ContextAgentReadMemoryEvidenceInput,
  type ContextAgentReadProjectKnowledgeJobsInput,
  type ContextAgentReadProjectWikiInput,
  type ContextAgentRunProjectKnowledgeJobInput,
  type ContextAgentSearchProjectMemoryInput,
  ContextAgentTopicSummary,
  ContextAgentWikiCompileAdded,
  ContextAgentWikiCompileState,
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
  EngineAssumption,
  EngineDomainPage,
  EngineDomainQuestion,
  EngineKnowledgeArticle,
  EngineQuestionBundle,
  EngineSuggestedGoal,
  EngineVocabularyTerm,
  EngineWikiConflict,
  MarkdownText,
  NoteText,
  TitleText,
} from "../engineWiki.ts";
import {
  getAppSettingAnswer,
  postAppSettingAnswer,
  readAppSettingAnswer,
  settingsError,
} from "./appSettingsHttp.ts";

const projectPath = (projectId: string, path: string, query: UrlParams.Input = {}) => {
  const search = UrlParams.toString(query);
  return `/api/projects/${encodeURIComponent(projectId)}/${path}${search === "" ? "" : `?${search}`}`;
};

const EngineProjectWiki = Schema.Struct({
  projectId: Schema.String,
  view: Schema.Struct({
    domainPages: ReadableItems(EngineDomainPage),
    knowledgeArticles: ReadableItems(EngineKnowledgeArticle),
    adrs: ReadableItems(EngineAdr),
    glossaryTerms: ReadableItems(EngineVocabularyTerm),
  }),
  // Whole terms: a change names the term as it was read, and saving writes all of it back.
  glossary: AbsentAsNull(Schema.Array(ContextAgentProjectVocabularyEntry)),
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
      }),
      100,
    ),
  ),
  questions: ReadableItems(
    Schema.Struct({
      ...ContextAgentProjectQuestion.fields,
      sessionTitle: Schema.NullOr(TitleText),
      question: EngineDomainQuestion,
    }),
    120,
  ),
  assumptions: ReadableItems(
    Schema.Struct({
      ...ContextAgentProjectAssumption.fields,
      sessionTitle: Schema.NullOr(TitleText),
      assumption: EngineAssumption,
    }),
    120,
  ),
  openBundles: ReadableItems(EngineQuestionBundle, 20),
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
  view: { domainPages, knowledgeArticles, adrs, glossaryTerms },
  glossary,
  diff,
  overlays,
  ...wiki
}: typeof EngineProjectWiki.Type): ContextAgentProjectWikiData => ({
  ...wiki,
  domainPages: domainPages.map(({ value }) => value),
  knowledgeArticles: knowledgeArticles.map(({ value }) => value),
  adrs: adrs.map(({ value }) => value),
  vocabularyTerms: glossaryTerms.map(({ value }) => value),
  vocabulary: glossary,
  diffSummaryMarkdown: diff?.summaryMarkdown ?? "",
  overlays: shownOverlays(overlays),
});

export const readProjectWiki = Effect.fn("EngineKnowledge.readProjectWiki")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  { projectId, goalInstanceId }: Omit<ContextAgentReadProjectWikiInput, "instanceId">,
): Effect.fn.Return<ContextAgentProjectWikiResult, ContextAgentAppSettingsError> {
  const answer = yield* getAppSettingAnswer(
    httpClient,
    appUrl,
    projectPath(projectId, "wiki", { goalInstanceId: goalInstanceId || undefined }),
  );
  if (isRouteMissing(answer)) return ContextAgentProjectWikiResult.cases.Unsupported.make({});
  const wiki = yield* readAppSettingAnswer(EngineProjectWiki)(answer);
  return ContextAgentProjectWikiResult.cases.Available.make({ wiki: projectWiki(wiki) });
});

const encodeVocabularyCommand = Schema.encodeEffect(
  engineUnionOf(ContextAgentProjectVocabularyCommand),
);

export const editProjectVocabulary = Effect.fn("EngineKnowledge.editProjectVocabulary")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  { projectId, command }: Omit<ContextAgentEditProjectVocabularyInput, "instanceId">,
): Effect.fn.Return<ContextAgentEditProjectVocabularyResult, ContextAgentAppSettingsError> {
  const answer = yield* postAppSettingAnswer(
    httpClient,
    appUrl,
    projectPath(projectId, "glossary"),
    yield* Effect.orDie(encodeVocabularyCommand(command)),
  );
  if (isRouteMissing(answer)) {
    return yield* settingsError(
      "refused",
      "Update and restart the context-agent app to change the vocabulary.",
    );
  }
  const vocabulary = yield* readAppSettingAnswer(Schema.Array(ContextAgentProjectVocabularyEntry))(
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
    }),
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
  appUrl: string,
  input: SearchMemoryInput,
): Effect.fn.Return<ContextAgentProjectMemoryResult, ContextAgentAppSettingsError> {
  const first = yield* getAppSettingAnswer(httpClient, appUrl, memoryPath(input));
  // An app older than the `curated` kind refuses it; its notes are the closest it has.
  const answer =
    first.status === 400 && input.kind === "curated"
      ? yield* getAppSettingAnswer(httpClient, appUrl, memoryPath({ ...input, kind: "note" }))
      : first;
  if (isRouteMissing(answer)) return ContextAgentProjectMemoryResult.cases.Unsupported.make({});
  const memory = yield* readAppSettingAnswer(EngineProjectMemory)(answer);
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
      Schema.Struct({ ...ContextAgentMemoryTraceNode.fields, snippet: NoteText }),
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
});

export const readMemoryEvidence = Effect.fn("EngineKnowledge.readMemoryEvidence")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  {
    projectId,
    nodeId,
    offset,
    crossProject,
  }: Omit<ContextAgentReadMemoryEvidenceInput, "instanceId">,
): Effect.fn.Return<ContextAgentMemoryEvidenceResult, ContextAgentAppSettingsError> {
  const answer = yield* getAppSettingAnswer(
    httpClient,
    appUrl,
    projectPath(projectId, `memory/${encodeURIComponent(nodeId)}`, {
      offset,
      crossProject: crossProject ? "1" : undefined,
    }),
  );
  if (isRouteMissing(answer)) return ContextAgentMemoryEvidenceResult.cases.Unsupported.make({});
  if (
    answer.status === 404 &&
    Option.contains(engineRefusalCode(answer.body), "memory_node_not_found")
  ) {
    return ContextAgentMemoryEvidenceResult.cases.NotFound.make({});
  }
  const detail = yield* readAppSettingAnswer(EngineMemoryEvidence)(answer);
  return ContextAgentMemoryEvidenceResult.cases.Available.make({ detail });
});

/** An app without cards to reconcile, or a next Goal to suggest, leaves them out. */
const EngineQuestionAnswerResult = Schema.Struct({
  ...ContextAgentAnswerProjectQuestionResult.fields,
  reconcilingCardIds: AbsentAsEmpty(Schema.Array(Schema.String)),
  suggestedGoal: AbsentAsNull(EngineSuggestedGoal),
}).pipe(Schema.encodeKeys({ reconcilingCardIds: "reconciledCardIds" }));

export const answerProjectQuestion = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  { sessionId, questionId, ...answer }: Omit<ContextAgentAnswerProjectQuestionInput, "instanceId">,
): Effect.Effect<ContextAgentAnswerProjectQuestionResult, ContextAgentAppSettingsError> =>
  Effect.flatMap(
    postAppSettingAnswer(
      httpClient,
      appUrl,
      `/api/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}`,
      answer,
    ),
    readAppSettingAnswer(EngineQuestionAnswerResult),
  );

/** The app's names for why one of its jobs over memory stopped short. */
export const MEMORY_JOB_FAILURES = {
  storage: "storage",
  embedding: "embedding",
  model_unavailable: "modelUnavailable",
  model_unreachable: "modelUnreachable",
  internal: "internal",
} satisfies Record<string, ContextAgentKnowledgeJobFailure>;

const jobFailure = {
  fields: { failure: KnownCode(MEMORY_JOB_FAILURES) },
  keys: { failure: "reason" },
};
const EngineKnowledgeJobs = Schema.Struct({
  ...ContextAgentProjectKnowledgeJobsData.fields,
  tracking: engineUnionOf(ContextAgentKnowledgeTrackingState, jobFailure),
  wikiCompilation: engineUnionOf(ContextAgentWikiCompileState, {
    ...jobFailure,
    fields: {
      ...jobFailure.fields,
      added: ContextAgentWikiCompileAdded.pipe(
        Schema.encodeKeys({ vocabularyTerms: "glossaryTerms" }),
      ),
    },
  }),
});

const encodeKnowledgeJobCommand = Schema.encodeEffect(
  engineUnionOf(ContextAgentProjectKnowledgeJobCommand),
);

export const readProjectKnowledgeJobs = Effect.fn("EngineKnowledge.readProjectKnowledgeJobs")(
  function* (
    httpClient: HttpClient.HttpClient,
    appUrl: string,
    { projectId }: Omit<ContextAgentReadProjectKnowledgeJobsInput, "instanceId">,
  ): Effect.fn.Return<ContextAgentProjectKnowledgeJobsResult, ContextAgentAppSettingsError> {
    const path = projectPath(projectId, "knowledge-jobs");
    const answer = yield* getAppSettingAnswer(httpClient, appUrl, path);
    if (isRouteMissing(answer)) {
      return ContextAgentProjectKnowledgeJobsResult.cases.Unsupported.make({});
    }
    const jobs = yield* readAppSettingAnswer(EngineKnowledgeJobs)(answer);
    return ContextAgentProjectKnowledgeJobsResult.cases.Available.make({ jobs });
  },
);

/** Starts or stops a job, or decides a proposal; the answer is where the jobs stand after it. */
export const runProjectKnowledgeJob = Effect.fn("EngineKnowledge.runProjectKnowledgeJob")(
  function* (
    httpClient: HttpClient.HttpClient,
    appUrl: string,
    { projectId, command }: Omit<ContextAgentRunProjectKnowledgeJobInput, "instanceId">,
  ): Effect.fn.Return<ContextAgentProjectKnowledgeJobsResult, ContextAgentAppSettingsError> {
    const answer = yield* postAppSettingAnswer(
      httpClient,
      appUrl,
      projectPath(projectId, "knowledge-jobs"),
      yield* Effect.orDie(encodeKnowledgeJobCommand(command)),
    );
    if (isRouteMissing(answer)) {
      return ContextAgentProjectKnowledgeJobsResult.cases.Unsupported.make({});
    }
    const jobs = yield* readAppSettingAnswer(EngineKnowledgeJobs)(answer);
    return ContextAgentProjectKnowledgeJobsResult.cases.Available.make({ jobs });
  },
);
