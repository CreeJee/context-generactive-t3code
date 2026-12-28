import {
  type ContextAgentAnswerProjectQuestionInput,
  type ContextAgentAnswerProjectQuestionResult,
  ContextAgentAppSettingsError,
  type ContextAgentAppSettingsCommandInput,
  ContextAgentAppSettingsUpdate,
  type ContextAgentEditProjectVocabularyInput,
  type ContextAgentEditProjectVocabularyResult,
  type ContextAgentImprovementScanInput,
  type ContextAgentImprovements,
  type ContextAgentMemoryEvidenceResult,
  type ContextAgentProjectMemoryResult,
  type ContextAgentProjectKnowledgeJobsResult,
  type ContextAgentProjectWikiResult,
  type ContextAgentReadImprovementsInput,
  type ContextAgentReadMemoryEvidenceInput,
  type ContextAgentReadProjectKnowledgeJobsInput,
  type ContextAgentReadProjectWikiInput,
  type ContextAgentRunProjectKnowledgeJobInput,
  type ContextAgentSearchProjectMemoryInput,
} from "@t3tools/contracts/contextAgentSettings";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  answerProjectQuestion,
  ContextAgentApp,
  editProjectVocabulary,
  makeContextAgentAppSettingsFeeds,
  readImprovements,
  readMemoryEvidence,
  readProjectKnowledgeJobs,
  readProjectWiki,
  runContextAgentAppSettingsCommand,
  runImprovementScan,
  runProjectKnowledgeJob,
  searchProjectMemory,
} from "@t3tools/provider-context-agent/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import {
  contextAgentAppUrlOf,
  FollowedContextAgentApp,
  followContextAgentApp,
} from "./ContextAgentAccounts.ts";

/**
 * The context-agent app's own settings, as T3's page for the app shows them: how it runs Goals and
 * which models its helpers use. The app keeps every setting; nothing here is persisted.
 */
export class ContextAgentAppSettings extends Context.Service<
  ContextAgentAppSettings,
  {
    /** The app's settings now and after every change, following the instance's app URL. */
    readonly subscribe: (
      instanceId: ProviderInstanceId,
    ) => Stream.Stream<ContextAgentAppSettingsUpdate>;
    /** Carries out a client's settings command in the instance's app. */
    readonly command: (
      input: ContextAgentAppSettingsCommandInput,
    ) => Effect.Effect<void, ContextAgentAppSettingsError>;
    /** Where the app's improvement scan stands and its last result, read when a client asks. */
    readonly readImprovements: (
      input: ContextAgentReadImprovementsInput,
    ) => Effect.Effect<ContextAgentImprovements, ContextAgentAppSettingsError>;
    /** Starts or stops the app's improvement scan; the client reads where it stands again. */
    readonly improvementScan: (
      input: ContextAgentImprovementScanInput,
    ) => Effect.Effect<void, ContextAgentAppSettingsError>;
    readonly readProjectWiki: (
      input: ContextAgentReadProjectWikiInput,
    ) => Effect.Effect<ContextAgentProjectWikiResult, ContextAgentAppSettingsError>;
    readonly searchProjectMemory: (
      input: ContextAgentSearchProjectMemoryInput,
    ) => Effect.Effect<ContextAgentProjectMemoryResult, ContextAgentAppSettingsError>;
    readonly readMemoryEvidence: (
      input: ContextAgentReadMemoryEvidenceInput,
    ) => Effect.Effect<ContextAgentMemoryEvidenceResult, ContextAgentAppSettingsError>;
    readonly answerProjectQuestion: (
      input: ContextAgentAnswerProjectQuestionInput,
    ) => Effect.Effect<ContextAgentAnswerProjectQuestionResult, ContextAgentAppSettingsError>;
    readonly readProjectKnowledgeJobs: (
      input: ContextAgentReadProjectKnowledgeJobsInput,
    ) => Effect.Effect<ContextAgentProjectKnowledgeJobsResult, ContextAgentAppSettingsError>;
    readonly runProjectKnowledgeJob: (
      input: ContextAgentRunProjectKnowledgeJobInput,
    ) => Effect.Effect<ContextAgentProjectKnowledgeJobsResult, ContextAgentAppSettingsError>;
    readonly editProjectVocabulary: (
      input: ContextAgentEditProjectVocabularyInput,
    ) => Effect.Effect<ContextAgentEditProjectVocabularyResult, ContextAgentAppSettingsError>;
  }
>()("ca-desktop/contextAgent/ContextAgentAppSettings") {}

const make = Effect.gen(function* () {
  const app = yield* ContextAgentApp;
  const httpClient = yield* HttpClient.HttpClient;
  const feeds = yield* makeContextAgentAppSettingsFeeds(httpClient);

  const subscribe = (instanceId: ProviderInstanceId) =>
    followContextAgentApp(app, instanceId).pipe(
      Stream.switchMap(
        FollowedContextAgentApp.$match({
          UnknownInstance: () =>
            Stream.succeed(ContextAgentAppSettingsUpdate.cases.UnknownInstance.make({})),
          Unreachable: () =>
            Stream.succeed(ContextAgentAppSettingsUpdate.cases.Unreachable.make({})),
          Answering: ({ url }) => feeds.subscribe(url),
        }),
      ),
    );

  const appUrlOf = (instanceId: ProviderInstanceId) =>
    contextAgentAppUrlOf(app, instanceId).pipe(
      Effect.mapError((missing) => new ContextAgentAppSettingsError(missing)),
    );

  const command = Effect.fn("ContextAgentAppSettings.command")(function* ({
    instanceId,
    command,
  }: ContextAgentAppSettingsCommandInput) {
    const appUrl = yield* appUrlOf(instanceId);
    const part = yield* runContextAgentAppSettingsCommand(httpClient, appUrl, command);
    // The app also announces the change; reading at once shows it without that wait.
    yield* feeds.refresh(appUrl, part);
  });

  const readAppImprovements = Effect.fn("ContextAgentAppSettings.readImprovements")(function* ({
    instanceId,
  }: ContextAgentReadImprovementsInput) {
    return yield* readImprovements(httpClient, yield* appUrlOf(instanceId));
  });

  const improvementScan = Effect.fn("ContextAgentAppSettings.improvementScan")(function* ({
    instanceId,
    command,
  }: ContextAgentImprovementScanInput) {
    yield* runImprovementScan(httpClient, yield* appUrlOf(instanceId), command);
  });

  const readWiki = Effect.fn("ContextAgentAppSettings.readProjectWiki")(function* ({
    instanceId,
    projectId,
    goalInstanceId,
  }: ContextAgentReadProjectWikiInput) {
    return yield* readProjectWiki(httpClient, yield* appUrlOf(instanceId), {
      projectId,
      goalInstanceId,
    });
  });

  const searchMemory = Effect.fn("ContextAgentAppSettings.searchProjectMemory")(function* ({
    instanceId,
    projectId,
    query,
    kind,
    topic,
    beforeSeq,
    crossProject,
    challengedOnly,
    limit,
  }: ContextAgentSearchProjectMemoryInput) {
    return yield* searchProjectMemory(httpClient, yield* appUrlOf(instanceId), {
      projectId,
      query,
      kind,
      topic,
      beforeSeq,
      crossProject,
      challengedOnly,
      limit,
    });
  });

  const readEvidence = Effect.fn("ContextAgentAppSettings.readMemoryEvidence")(function* ({
    instanceId,
    projectId,
    nodeId,
    offset,
    crossProject,
  }: ContextAgentReadMemoryEvidenceInput) {
    return yield* readMemoryEvidence(httpClient, yield* appUrlOf(instanceId), {
      projectId,
      nodeId,
      offset,
      crossProject,
    });
  });

  const answerQuestion = Effect.fn("ContextAgentAppSettings.answerProjectQuestion")(function* ({
    instanceId,
    sessionId,
    questionId,
    choiceId,
    note,
  }: ContextAgentAnswerProjectQuestionInput) {
    return yield* answerProjectQuestion(httpClient, yield* appUrlOf(instanceId), {
      sessionId,
      questionId,
      choiceId,
      note,
    });
  });

  const readKnowledgeJobs = Effect.fn("ContextAgentAppSettings.readProjectKnowledgeJobs")(
    function* ({ instanceId, projectId }: ContextAgentReadProjectKnowledgeJobsInput) {
      return yield* readProjectKnowledgeJobs(httpClient, yield* appUrlOf(instanceId), {
        projectId,
      });
    },
  );

  const runKnowledgeJob = Effect.fn("ContextAgentAppSettings.runProjectKnowledgeJob")(function* ({
    instanceId,
    projectId,
    command,
  }: ContextAgentRunProjectKnowledgeJobInput) {
    return yield* runProjectKnowledgeJob(httpClient, yield* appUrlOf(instanceId), {
      projectId,
      command,
    });
  });

  const editVocabulary = Effect.fn("ContextAgentAppSettings.editProjectVocabulary")(function* ({
    instanceId,
    projectId,
    command,
  }: ContextAgentEditProjectVocabularyInput) {
    return yield* editProjectVocabulary(httpClient, yield* appUrlOf(instanceId), {
      projectId,
      command,
    });
  });

  return ContextAgentAppSettings.of({
    subscribe,
    command,
    readImprovements: readAppImprovements,
    improvementScan,
    readProjectWiki: readWiki,
    searchProjectMemory: searchMemory,
    readMemoryEvidence: readEvidence,
    answerProjectQuestion: answerQuestion,
    readProjectKnowledgeJobs: readKnowledgeJobs,
    runProjectKnowledgeJob: runKnowledgeJob,
    editProjectVocabulary: editVocabulary,
  });
});

export const layer = Layer.effect(ContextAgentAppSettings, make);
