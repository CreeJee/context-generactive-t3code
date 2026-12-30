/**
 * The context-agent engine's accounts over its HTTP API: read from `/api/accounts` into T3's
 * contract, their models from `/api/models` only when a picker asks, and changed by T3's account
 * commands. Nothing is kept here; every answer is the app's.
 *
 * @module provider-context-agent/server/settings/engineAccounts
 */
import {
  ContextAgentAccountCommand,
  ContextAgentAccountCommandResult,
  ContextAgentAccountError,
  type ContextAgentAccounts,
  ContextAgentDefaultModelChoice,
  ContextAgentEndpoint,
  ContextAgentEndpointModel,
  type ContextAgentModelChoices,
  ContextAgentReasoningLevels,
  ContextAgentSubscription,
} from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import {
  acceptEngineAnswer,
  engineFailures,
  getFromEngine,
  isRouteMissing,
  normalizeEngineUrl,
  postToEngine,
  readEngineAnswer,
  sendToEngine,
} from "../engineHttp.ts";
import { engineMcpUrl } from "../engineMcpServer.ts";
import { readAs } from "../engineSchema.ts";
import { JsonTaggedStruct } from "../engineUnion.ts";
import { purgeLegacyBridgeEndpoints } from "../status.ts";
import { EngineModelSelection } from "./engineSettings.ts";

const COMPATIBLE = "openai-compatible" as const;

const EngineSubscription = JsonTaggedStruct("subscription", {
  accounts: ContextAgentSubscription.fields.accounts,
});

const endpointModelFields = Struct.omit(ContextAgentEndpointModel.fields, ["publishedReasoning"]);
const EngineEndpointModel = readAs(
  Schema.Struct({
    ...endpointModelFields,
    /** The efforts the endpoint's model list published, for the model it names. */
    reasoning: Schema.optionalKey(
      Schema.Struct({ model: Schema.String, ...ContextAgentReasoningLevels.fields }),
    ),
  }),
  Schema.toType(ContextAgentEndpointModel),
  // The app keeps the efforts of the model the list last named, which may be another.
  ({ reasoning, ...model }) =>
    reasoning?.model === model.id && reasoning.options.length > 0
      ? { ...model, publishedReasoning: reasoning }
      : model,
);

const EngineEndpoints = JsonTaggedStruct("compatible-endpoint", {
  accounts: Schema.Array(
    Schema.Struct({
      ...ContextAgentEndpoint.fields,
      models: Schema.Array(EngineEndpointModel),
    }),
  ),
});

const modelChoiceFields = Struct.omit(ContextAgentDefaultModelChoice.fields, ["endpointId"]);
/** The models of a subscription or of one endpoint. */
const EngineModelCatalog = Schema.Struct({
  models: Schema.Array(
    Schema.Struct(modelChoiceFields).pipe(
      Schema.encodeKeys({ model: "id", reasoningEfforts: "supportedReasoningEfforts" }),
    ),
  ),
});

/** The app's one global selection. */
const EngineDefaultModel = Schema.Struct({ selected: EngineModelSelection });

const EngineDiscoveredModels = Schema.Struct({
  models: ContextAgentAccountCommandResult.cases.Discovered.fields.models,
});

const TestPassed = Schema.Struct({ ok: Schema.Literal(true) });

const accountError = (reason: ContextAgentAccountError["reason"], message: string) =>
  new ContextAgentAccountError({ reason, message });

const failures = engineFailures(accountError);

const accept = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  readEngineAnswer(schema, failures);

/**
 * The app's default model. A failure to read it is told beside the accounts, which it does not hide.
 * An app before 0.11.0 has no such route, and gives none.
 */
const readSelectedModel = (httpClient: HttpClient.HttpClient, base: string) =>
  sendToEngine(httpClient, HttpClientRequest.get(`${base}/api/models/selection`), failures).pipe(
    Effect.flatMap((answer) =>
      isRouteMissing(answer)
        ? Effect.succeed({ selected: null })
        : accept(EngineDefaultModel)(answer),
    ),
    Effect.catch(({ message }) => Effect.succeed({ selected: null, failure: message })),
  );

/**
 * The app's accounts, its endpoints and its default model, all of which the app keeps itself: no
 * provider or endpoint is asked, so none can hold them up.
 */
export const readContextAgentAccounts = Effect.fn("contextAgent.readAccounts")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
) {
  const base = normalizeEngineUrl(engineUrl);
  const accountsUrl = `${base}/api/accounts?provider=`;
  const [openai, anthropic, registered, { selected, ...selection }] = yield* Effect.all(
    [
      getFromEngine(httpClient, `${accountsUrl}openai`, EngineSubscription, failures),
      getFromEngine(httpClient, `${accountsUrl}anthropic`, EngineSubscription, failures),
      getFromEngine(httpClient, `${accountsUrl}${COMPATIBLE}`, EngineEndpoints, failures),
      readSelectedModel(httpClient, base),
    ],
    { concurrency: "unbounded" },
  );
  return {
    subscriptions: [
      { provider: "openai", accounts: openai.accounts },
      { provider: "anthropic", accounts: anthropic.accounts },
    ],
    endpoints: yield* purgeLegacyBridgeEndpoints(httpClient, engineUrl, registered.accounts),
    defaultModel:
      selected === null
        ? null
        : {
            provider: selected.provider,
            // A subscription selection may name its account; only an endpoint's is shown.
            endpointId: selected.provider === COMPATIBLE ? selected.account : null,
            model: selected.model,
            reasoningEffort: selected.reasoningEffort,
          },
    ...("failure" in selection ? { defaultModelFailure: selection.failure } : {}),
    defaultModelChoices: [],
  } satisfies ContextAgentAccounts;
});

/** What decides which models the app can run: every account and endpoint, not the default model. */
export type ContextAgentModelSources = Pick<ContextAgentAccounts, "subscriptions" | "endpoints">;

/**
 * The models each signed-in subscription and each endpoint offers, adding each answer as it comes.
 * One the app refuses, or that does not answer, is named with the reason and holds up no other.
 */
export const readContextAgentModelChoices = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  { subscriptions, endpoints }: ContextAgentModelSources,
): Stream.Stream<ContextAgentModelChoices> => {
  const base = normalizeEngineUrl(engineUrl);
  const sources = [
    ...subscriptions
      .filter(({ accounts }) => accounts.length > 0)
      .map(({ provider }) => ({ provider, endpointId: null, query: `provider=${provider}` })),
    ...endpoints
      .filter(({ models }) => models.length > 0)
      .map(({ id }) => ({
        provider: COMPATIBLE,
        endpointId: id,
        query: `provider=${COMPATIBLE}&account=${encodeURIComponent(id)}`,
      })),
  ];
  const unread: ReadonlyArray<Omit<ContextAgentModelChoices, "reading"> | null> = sources.map(
    () => null,
  );
  return Stream.fromIterable(sources.entries()).pipe(
    Stream.mapEffect(
      ([index, { provider, endpointId, query }]) =>
        getFromEngine(httpClient, `${base}/api/models?${query}`, EngineModelCatalog, failures).pipe(
          Effect.match({
            onFailure: ({ message }) => ({
              choices: [],
              failures: [{ provider, endpointId, message }],
            }),
            onSuccess: ({ models }) => ({
              choices: models.map((model) => ({ ...model, endpointId })),
              failures: [],
            }),
          }),
          Effect.map((list) => ({ index, list })),
        ),
      { concurrency: "unbounded", unordered: true },
    ),
    Stream.scan(
      () => unread,
      (lists, { index, list }) => lists.with(index, list),
    ),
    // The order stays that of the accounts, whichever answers first.
    Stream.map((lists) => ({
      choices: lists.flatMap((list) => list?.choices ?? []),
      failures: lists.flatMap((list) => list?.failures ?? []),
      reading: lists.includes(null),
    })),
  );
};

const results = ContextAgentAccountCommandResult.cases;

/** Carries out one account command in the app; a change's result reaches clients as an update. */
export const runContextAgentAccountCommand = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  command: ContextAgentAccountCommand,
): Effect.Effect<ContextAgentAccountCommandResult, ContextAgentAccountError> => {
  const base = normalizeEngineUrl(engineUrl);
  const post = (path: string, body: object) =>
    postToEngine(httpClient, `${base}${path}`, body, failures);
  /** The app answers a change with the provider's accounts, which the subscription re-reads. */
  const change = (body: object) =>
    post("/api/accounts", body).pipe(
      Effect.flatMap(acceptEngineAnswer(failures)),
      Effect.as(results.Changed.make({})),
    );
  /** A change that carries a key. The key travels over plain HTTP, so only to this machine. */
  const changeWithKey = (apiKey: string | null | undefined, body: object, where: string) =>
    typeof apiKey === "string" && Option.isNone(engineMcpUrl(engineUrl))
      ? Effect.fail(
          accountError(
            "not_loopback",
            `A key is passed only to a context-agent engine on this machine. ${where}`,
          ),
        )
      : change(body);
  return Match.valueTags(command, {
    SelectAccount: ({ provider, accountId }) => change({ provider, intent: "select", accountId }),
    RenameAccount: ({ provider, accountId, label }) =>
      change({ provider, intent: "rename", accountId, label }),
    RemoveAccount: ({ provider, accountId }) => change({ provider, intent: "remove", accountId }),
    AddEndpoint: ({ label, baseUrl, apiKey }) =>
      changeWithKey(
        apiKey,
        {
          provider: COMPATIBLE,
          intent: "create",
          ...(label === undefined ? {} : { label }),
          baseUrl,
          apiKey,
        },
        "Register the endpoint where the app runs.",
      ),
    ConnectEndpoint: ({ endpointId, baseUrl, apiKey }) =>
      changeWithKey(
        apiKey,
        {
          provider: COMPATIBLE,
          intent: "connect",
          accountId: endpointId,
          baseUrl,
          ...(apiKey === undefined ? {} : { apiKey }),
        },
        "Change it where the app runs.",
      ),
    SaveEndpointModel: ({ endpointId, model }) =>
      change({ provider: COMPATIBLE, intent: "save-model", accountId: endpointId, model }),
    RemoveEndpointModel: ({ endpointId, modelId }) =>
      change({ provider: COMPATIBLE, intent: "remove-model", accountId: endpointId, modelId }),
    TestEndpointModel: ({ endpointId, modelId }) =>
      post("/api/accounts", {
        provider: COMPATIBLE,
        intent: "test",
        accountId: endpointId,
        modelId,
      }).pipe(Effect.flatMap(accept(TestPassed)), Effect.as(results.Tested.make({}))),
    DiscoverEndpointModels: ({ endpointId }) =>
      post("/api/accounts", {
        provider: COMPATIBLE,
        intent: "discover",
        accountId: endpointId,
      }).pipe(Effect.flatMap(accept(EngineDiscoveredModels)), Effect.map(results.Discovered.make)),
    SelectDefaultModel: Effect.fn("contextAgent.selectDefaultModel")(function* ({
      provider,
      endpointId,
      model,
      reasoningEffort,
    }: typeof ContextAgentAccountCommand.cases.SelectDefaultModel.Type) {
      // The app runs an endpoint's model on its selected endpoint.
      if (provider === COMPATIBLE) {
        if (endpointId === null)
          return yield* accountError("refused", "Choose the endpoint the model is registered on.");
        yield* change({ provider, intent: "select", accountId: endpointId });
      }
      const answer = yield* post(`/api/models/${encodeURIComponent(model)}`, {
        provider,
        ...(reasoningEffort === "" ? {} : { reasoningEffort }),
      });
      yield* acceptEngineAnswer(failures)(answer);
      return results.Changed.make({});
    }),
  });
};
