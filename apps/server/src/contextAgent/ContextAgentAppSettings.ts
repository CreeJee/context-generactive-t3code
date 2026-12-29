import {
  type ContextAgentAnswerProjectDomainQuestionInput,
  type ContextAgentAnswerProjectDomainQuestionResult,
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
  answerProjectDomainQuestion,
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
    readonly answerProjectDomainQuestion: (
      input: ContextAgentAnswerProjectDomainQuestionInput,
    ) => Effect.Effect<ContextAgentAnswerProjectDomainQuestionResult, ContextAgentAppSettingsError>;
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

  /** An operation that asks the app of the instance its input names, with the rest of the input. */
  const inApp = <Input extends { readonly instanceId: ProviderInstanceId }, A>(
    operation: string,
    ask: (
      httpClient: HttpClient.HttpClient,
      appUrl: string,
      input: Omit<Input, "instanceId">,
    ) => Effect.Effect<A, ContextAgentAppSettingsError>,
  ) =>
    Effect.fn(`ContextAgentAppSettings.${operation}`)(function* ({ instanceId, ...input }: Input) {
      return yield* ask(httpClient, yield* appUrlOf(instanceId), input);
    });

  return ContextAgentAppSettings.of({
    subscribe,
    command,
    readImprovements: inApp("readImprovements", readImprovements),
    improvementScan: inApp(
      "improvementScan",
      (client, appUrl, { command }: Omit<ContextAgentImprovementScanInput, "instanceId">) =>
        runImprovementScan(client, appUrl, command),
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

export const layer = Layer.effect(ContextAgentAppSettings, make);
