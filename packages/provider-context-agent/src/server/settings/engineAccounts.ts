/**
 * The context-agent app's accounts over its HTTP API: read from `/api/accounts` into T3's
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
  type ContextAgentDefaultModelChoice,
  type ContextAgentEndpointModel,
  type ContextAgentModelChoices,
} from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { engineMcpUrl } from "../engineMcpServer.ts";
import { JsonTaggedStruct } from "../engineUnion.ts";
import { isLegacyBridgeEndpoint, normalizeAppUrl } from "../status.ts";
import {
  acceptEngineAnswer,
  type EngineFailures,
  isRouteMissing,
  readEngineAnswer,
  sendToEngine,
} from "./engineHttp.ts";

const COMPATIBLE = "openai-compatible" as const;
const AccountProvider = Schema.Literals(["openai", "anthropic", COMPATIBLE]);

const Levels = Schema.Struct({
  options: Schema.Array(Schema.String),
  default: Schema.optionalKey(Schema.String),
});

const SubscriptionAccountsView = JsonTaggedStruct("subscription", {
  profiles: Schema.Array(
    Schema.Struct({ id: Schema.String, label: Schema.String, selected: Schema.Boolean }),
  ),
});

const EndpointModelView = Schema.Struct({
  id: Schema.String,
  contextWindow: Schema.Int,
  outputBudget: Schema.NullOr(Schema.Int),
  toolCalling: Schema.Boolean,
  imageInput: Schema.optionalKey(Schema.Boolean),
  /** The efforts the endpoint's model list published, for the model it names. */
  reasoning: Schema.optionalKey(Schema.Struct({ model: Schema.String, ...Levels.fields })),
  userReasoning: Schema.optionalKey(Levels),
});

const CompatibleAccountsView = JsonTaggedStruct("compatible-endpoint", {
  accounts: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      baseUrl: Schema.String,
      hasApiKey: Schema.Boolean,
      selected: Schema.Boolean,
      models: Schema.Array(EndpointModelView),
    }),
  ),
});

/** The models of a subscription or of one endpoint. */
const ModelCatalogView = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      provider: AccountProvider,
      id: Schema.String,
      displayName: Schema.String,
      defaultReasoningEffort: Schema.String,
      supportedReasoningEfforts: Schema.Array(Schema.String),
    }),
  ),
});

/** The app's one global selection, null before one is made. */
const SelectedModelView = Schema.Struct({
  selected: Schema.NullOr(
    Schema.Struct({
      provider: AccountProvider,
      account: Schema.optionalKey(Schema.String),
      model: Schema.String,
      reasoningEffort: Schema.String,
    }),
  ),
});

const DiscoveredModels = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      imageInput: Schema.optionalKey(Schema.Boolean),
      contextWindow: Schema.optionalKey(Schema.Int),
      reasoning: Schema.optionalKey(Levels),
    }),
  ),
});

const TestPassed = Schema.Struct({ ok: Schema.Literal(true) });

const accountError = (reason: ContextAgentAccountError["reason"], message: string) =>
  new ContextAgentAccountError({ reason, message });

const failures: EngineFailures<ContextAgentAccountError> = {
  unreachable: () => accountError("unreachable", "The context-agent app did not answer."),
  refused: (message) => accountError("refused", message),
};

const send = (httpClient: HttpClient.HttpClient, request: HttpClientRequest.HttpClientRequest) =>
  sendToEngine(httpClient, request, failures);

const accept = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  readEngineAnswer(schema, failures);

const endpointModel = (model: typeof EndpointModelView.Type): ContextAgentEndpointModel => ({
  id: model.id,
  contextWindow: model.contextWindow,
  outputBudget: model.outputBudget,
  toolCalling: model.toolCalling,
  ...(model.imageInput === undefined ? {} : { imageInput: model.imageInput }),
  // The app keeps the efforts of the model the list last named, which may be another.
  ...(model.reasoning !== undefined &&
  model.reasoning.model === model.id &&
  model.reasoning.options.length > 0
    ? {
        publishedReasoning: {
          options: model.reasoning.options,
          ...(model.reasoning.default === undefined ? {} : { default: model.reasoning.default }),
        },
      }
    : {}),
  ...(model.userReasoning === undefined ? {} : { userReasoning: model.userReasoning }),
});

const getFrom =
  (httpClient: HttpClient.HttpClient, base: string) =>
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, path: string) =>
    send(httpClient, HttpClientRequest.get(`${base}${path}`)).pipe(Effect.flatMap(accept(schema)));

/**
 * The app's default model. A failure to read it is told beside the accounts, which it does not hide.
 * An app before 0.11.0 has no such route, and gives none.
 */
const readSelectedModel = (httpClient: HttpClient.HttpClient, base: string) =>
  send(httpClient, HttpClientRequest.get(`${base}/api/models/selection`)).pipe(
    Effect.flatMap((answer) =>
      isRouteMissing(answer)
        ? Effect.succeed({ selected: null })
        : accept(SelectedModelView)(answer),
    ),
    Effect.catch(({ message }) => Effect.succeed({ selected: null, failure: message })),
  );

/**
 * The app's accounts, its endpoints and its default model, all of which the app keeps itself: no
 * provider or endpoint is asked, so none can hold them up.
 */
export const readContextAgentAccounts = Effect.fn("contextAgent.readAccounts")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
) {
  const base = normalizeAppUrl(appUrl);
  const get = getFrom(httpClient, base);
  const [openai, anthropic, compatible, { selected, ...selection }] = yield* Effect.all(
    [
      get(SubscriptionAccountsView, "/api/accounts?provider=openai"),
      get(SubscriptionAccountsView, "/api/accounts?provider=anthropic"),
      get(CompatibleAccountsView, `/api/accounts?provider=${COMPATIBLE}`),
      readSelectedModel(httpClient, base),
    ],
    { concurrency: "unbounded" },
  );
  const legacyEndpoints = compatible.accounts.filter(isLegacyBridgeEndpoint);
  if (legacyEndpoints.length > 0) {
    yield* Effect.forEach(
      legacyEndpoints,
      (endpoint) =>
        send(
          httpClient,
          HttpClientRequest.post(`${base}/api/accounts`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              provider: COMPATIBLE,
              intent: "remove",
              accountId: endpoint.id,
            }),
          ),
        ).pipe(Effect.ignore),
      { concurrency: "unbounded", discard: true },
    );
  }
  const endpoints = compatible.accounts.filter((endpoint) => !isLegacyBridgeEndpoint(endpoint));
  return {
    subscriptions: [
      { provider: "openai", accounts: openai.profiles },
      { provider: "anthropic", accounts: anthropic.profiles },
    ],
    endpoints: endpoints.map((endpoint) => ({
      id: endpoint.id,
      label: endpoint.label,
      baseUrl: endpoint.baseUrl,
      hasApiKey: endpoint.hasApiKey,
      selected: endpoint.selected,
      models: endpoint.models.map(endpointModel),
    })),
    defaultModel:
      selected === null
        ? null
        : {
            provider: selected.provider,
            // A subscription selection may name its account; only an endpoint's is shown.
            endpointId: selected.provider === COMPATIBLE ? (selected.account ?? null) : null,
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
  appUrl: string,
  { subscriptions, endpoints }: ContextAgentModelSources,
): Stream.Stream<ContextAgentModelChoices> => {
  const get = getFrom(httpClient, normalizeAppUrl(appUrl));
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
        get(ModelCatalogView, `/api/models?${query}`).pipe(
          Effect.match({
            onFailure: ({ message }) => ({
              choices: [],
              failures: [{ provider, endpointId, message }],
            }),
            onSuccess: ({ models }) => ({
              choices: models.map((model): ContextAgentDefaultModelChoice => ({
                provider: model.provider,
                endpointId,
                model: model.id,
                displayName: model.displayName,
                reasoningEfforts: model.supportedReasoningEfforts,
                defaultReasoningEffort: model.defaultReasoningEffort,
              })),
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
  appUrl: string,
  command: ContextAgentAccountCommand,
): Effect.Effect<ContextAgentAccountCommandResult, ContextAgentAccountError> => {
  const base = normalizeAppUrl(appUrl);
  const post = (path: string, body: object) =>
    send(
      httpClient,
      HttpClientRequest.post(`${base}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
    );
  /** The app answers a change with the provider's accounts, which the subscription re-reads. */
  const change = (body: object) =>
    post("/api/accounts", body).pipe(
      Effect.flatMap(acceptEngineAnswer(failures)),
      Effect.as(results.Changed.make({})),
    );
  /** A change that carries a key. The key travels over plain HTTP, so only to this machine. */
  const changeWithKey = (apiKey: string | null | undefined, body: object, where: string) =>
    typeof apiKey === "string" && Option.isNone(engineMcpUrl(appUrl))
      ? Effect.fail(
          accountError(
            "not_loopback",
            `A key is passed only to a context-agent app on this machine. ${where}`,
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
      }).pipe(
        Effect.flatMap(accept(DiscoveredModels)),
        Effect.map(({ models }) => results.Discovered.make({ models })),
      ),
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
