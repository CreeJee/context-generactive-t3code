import {
  type ContextAgentAnswerProjectDomainQuestionInput,
  type ContextAgentAnswerProjectDomainQuestionResult,
  ContextAgentEngineSettingsError,
  type ContextAgentEngineSettingsCommandInput,
  ContextAgentEngineSettingsUpdate,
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
  answerProjectDomainQuestion,
  ContextAgentEngine,
  editProjectVocabulary,
  makeContextAgentLiveEngineSettings,
  readImprovements,
  readMemoryEvidence,
  readProjectKnowledgeJobs,
  readProjectWiki,
  runContextAgentEngineSettingsCommand,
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
  contextAgentEngineUrlOf,
  FollowedContextAgentEngine,
  followContextAgentEngine,
} from "./ContextAgentAccounts.ts";

/**
 * The context-agent engine's own settings, as T3's page for the app shows them: how it runs Goals and
 * which models its helpers use. The app keeps every setting; nothing here is persisted.
 */
export class ContextAgentEngineSettings extends Context.Service<
  ContextAgentEngineSettings,
  {
    /** The app's settings now and after every change, following the instance's app URL. */
    readonly subscribe: (
      instanceId: ProviderInstanceId,
    ) => Stream.Stream<ContextAgentEngineSettingsUpdate>;
    /** Carries out a client's settings command in the instance's app. */
    readonly command: (
      input: ContextAgentEngineSettingsCommandInput,
    ) => Effect.Effect<void, ContextAgentEngineSettingsError>;
    /** Where the app's improvement scan stands and its last result, read when a client asks. */
    readonly readImprovements: (
      input: ContextAgentReadImprovementsInput,
    ) => Effect.Effect<ContextAgentImprovements, ContextAgentEngineSettingsError>;
    /** Starts or stops the app's improvement scan; the client reads where it stands again. */
    readonly improvementScan: (
      input: ContextAgentImprovementScanInput,
    ) => Effect.Effect<void, ContextAgentEngineSettingsError>;
    readonly readProjectWiki: (
      input: ContextAgentReadProjectWikiInput,
    ) => Effect.Effect<ContextAgentProjectWikiResult, ContextAgentEngineSettingsError>;
    readonly searchProjectMemory: (
      input: ContextAgentSearchProjectMemoryInput,
    ) => Effect.Effect<ContextAgentProjectMemoryResult, ContextAgentEngineSettingsError>;
    readonly readMemoryEvidence: (
      input: ContextAgentReadMemoryEvidenceInput,
    ) => Effect.Effect<ContextAgentMemoryEvidenceResult, ContextAgentEngineSettingsError>;
    readonly answerProjectDomainQuestion: (
      input: ContextAgentAnswerProjectDomainQuestionInput,
    ) => Effect.Effect<
      ContextAgentAnswerProjectDomainQuestionResult,
      ContextAgentEngineSettingsError
    >;
    readonly readProjectKnowledgeJobs: (
      input: ContextAgentReadProjectKnowledgeJobsInput,
    ) => Effect.Effect<ContextAgentProjectKnowledgeJobsResult, ContextAgentEngineSettingsError>;
    readonly runProjectKnowledgeJob: (
      input: ContextAgentRunProjectKnowledgeJobInput,
    ) => Effect.Effect<ContextAgentProjectKnowledgeJobsResult, ContextAgentEngineSettingsError>;
    readonly editProjectVocabulary: (
      input: ContextAgentEditProjectVocabularyInput,
    ) => Effect.Effect<ContextAgentEditProjectVocabularyResult, ContextAgentEngineSettingsError>;
  }
>()("ca-desktop/contextAgent/ContextAgentEngineSettings") {}

const make = Effect.gen(function* () {
  const app = yield* ContextAgentEngine;
  const httpClient = yield* HttpClient.HttpClient;
  const feeds = yield* makeContextAgentLiveEngineSettings(httpClient);

  const subscribe = (instanceId: ProviderInstanceId) =>
    followContextAgentEngine(app, instanceId).pipe(
      Stream.switchMap(
        FollowedContextAgentEngine.$match({
          UnknownInstance: () =>
            Stream.succeed(ContextAgentEngineSettingsUpdate.cases.UnknownInstance.make({})),
          Unreachable: () =>
            Stream.succeed(ContextAgentEngineSettingsUpdate.cases.Unreachable.make({})),
          Answering: ({ url }) => feeds.subscribe(url),
        }),
      ),
    );

  const engineUrlOf = (instanceId: ProviderInstanceId) =>
    contextAgentEngineUrlOf(app, instanceId).pipe(
      Effect.mapError((missing) => new ContextAgentEngineSettingsError(missing)),
    );

  const command = Effect.fn("ContextAgentEngineSettings.command")(function* ({
    instanceId,
    command,
  }: ContextAgentEngineSettingsCommandInput) {
    const engineUrl = yield* engineUrlOf(instanceId);
    const part = yield* runContextAgentEngineSettingsCommand(httpClient, engineUrl, command);
    // The app also announces the change; reading at once shows it without that wait.
    yield* feeds.refresh(engineUrl, part);
  });

  /** An operation that asks the app of the instance its input names, with the rest of the input. */
  const inApp = <Input extends { readonly instanceId: ProviderInstanceId }, A>(
    operation: string,
    ask: (
      httpClient: HttpClient.HttpClient,
      engineUrl: string,
      input: Omit<Input, "instanceId">,
    ) => Effect.Effect<A, ContextAgentEngineSettingsError>,
  ) =>
    Effect.fn(`ContextAgentEngineSettings.${operation}`)(function* ({
      instanceId,
      ...input
    }: Input) {
      return yield* ask(httpClient, yield* engineUrlOf(instanceId), input);
    });

  return ContextAgentEngineSettings.of({
    subscribe,
    command,
    readImprovements: inApp("readImprovements", readImprovements),
    improvementScan: inApp(
      "improvementScan",
      (client, engineUrl, { command }: Omit<ContextAgentImprovementScanInput, "instanceId">) =>
        runImprovementScan(client, engineUrl, command),
    ),
    readProjectWiki: inApp("readProjectWiki", readProjectWiki),
    searchProjectMemory: inApp("searchProjectMemory", searchProjectMemory),
    readMemoryEvidence: inApp("readMemoryEvidence", readMemoryEvidence),
    answerProjectDomainQuestion: inApp("answerProjectDomainQuestion", answerProjectDomainQuestion),
    readProjectKnowledgeJobs: inApp("readProjectKnowledgeJobs", readProjectKnowledgeJobs),
    runProjectKnowledgeJob: inApp("runProjectKnowledgeJob", runProjectKnowledgeJob),
    editProjectVocabulary: inApp("editProjectVocabulary", editProjectVocabulary),
  });
});

export const layer = Layer.effect(ContextAgentEngineSettings, make);
