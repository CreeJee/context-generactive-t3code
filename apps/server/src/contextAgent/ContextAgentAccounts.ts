import {
  ContextAgentAccountError,
  type ContextAgentAccountCommandInput,
  ContextAgentAccountCommandResult,
  ContextAgentAccountsUpdate,
  type ContextAgentModelChoices,
} from "@t3tools/contracts/contextAgentSettings";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ContextAgentEngine,
  makeContextAgentLiveAccounts,
  runContextAgentAccountCommand,
} from "@t3tools/provider-context-agent/server";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

/**
 * The accounts of the context-agent engine a provider instance is set to, as its settings show them.
 * The app keeps every account and key; nothing here is persisted.
 */
export class ContextAgentAccounts extends Context.Service<
  ContextAgentAccounts,
  {
    /** The app's accounts now and after every change, following the instance's app URL. */
    readonly subscribe: (
      instanceId: ProviderInstanceId,
    ) => Stream.Stream<ContextAgentAccountsUpdate>;
    /** The models that app's accounts can run, for a client with a model picker in use. */
    readonly subscribeModelChoices: (
      instanceId: ProviderInstanceId,
    ) => Stream.Stream<ContextAgentModelChoices>;
    /** Carries out a client's account command in the instance's app. */
    readonly command: (
      input: ContextAgentAccountCommandInput,
    ) => Effect.Effect<ContextAgentAccountCommandResult, ContextAgentAccountError>;
  }
>()("ca-desktop/contextAgent/ContextAgentAccounts") {}

/** Where a context-agent instance's app answers: no such instance, no app, or the app's URL. */
export type FollowedContextAgentEngine = Data.TaggedEnum<{
  UnknownInstance: {};
  Unreachable: {};
  Answering: { readonly url: string };
}>;
export const FollowedContextAgentEngine = Data.taggedEnum<FollowedContextAgentEngine>();

/**
 * The app of a context-agent instance now and whenever it moves: the instance registers or goes
 * away, or its app starts again on another port. Following it starts the app when none runs.
 */
export const followContextAgentEngine = (
  app: ContextAgentEngine["Service"],
  instanceId: ProviderInstanceId,
): Stream.Stream<FollowedContextAgentEngine> =>
  app.followLaunch(instanceId).pipe(
    Stream.switchMap(
      Option.match({
        onNone: () =>
          Stream.succeed<FollowedContextAgentEngine>(FollowedContextAgentEngine.UnknownInstance()),
        onSome: (launch) =>
          app.follow(launch).pipe(
            Stream.map(
              Option.match({
                onNone: (): FollowedContextAgentEngine => FollowedContextAgentEngine.Unreachable(),
                onSome: (url): FollowedContextAgentEngine =>
                  FollowedContextAgentEngine.Answering({ url }),
              }),
            ),
          ),
      }),
    ),
  );

/** Why an instance's app could not be reached, in the words a client error carries. */
export interface ContextAgentEngineMissing {
  readonly reason: "unknown_instance" | "unreachable";
  readonly message: string;
}

/** The URL of a context-agent instance's app, which is started when none runs. */
export const contextAgentEngineUrlOf = (
  app: ContextAgentEngine["Service"],
  instanceId: ProviderInstanceId,
): Effect.Effect<string, ContextAgentEngineMissing> =>
  Effect.flatMap(
    app.launchOf(instanceId),
    Option.match({
      onNone: () =>
        Effect.fail<ContextAgentEngineMissing>({
          reason: "unknown_instance",
          message: "No context-agent provider has this id.",
        }),
      onSome: (launch) =>
        app.url(launch).pipe(
          Effect.mapError((error): ContextAgentEngineMissing => ({
            reason: "unreachable",
            message: error.message,
          })),
        ),
    }),
  );

const make = Effect.gen(function* () {
  const app = yield* ContextAgentEngine;
  const httpClient = yield* HttpClient.HttpClient;
  const feeds = yield* makeContextAgentLiveAccounts(httpClient);

  const subscribe = (instanceId: ProviderInstanceId) =>
    followContextAgentEngine(app, instanceId).pipe(
      Stream.switchMap(
        FollowedContextAgentEngine.$match({
          UnknownInstance: () =>
            Stream.succeed(ContextAgentAccountsUpdate.cases.UnknownInstance.make({})),
          Unreachable: () => Stream.succeed(ContextAgentAccountsUpdate.cases.Unreachable.make({})),
          Answering: ({ url }) => feeds.subscribe(url),
        }),
      ),
    );

  const noModelChoices: ContextAgentModelChoices = { choices: [], reading: false, failures: [] };
  const subscribeModelChoices = (instanceId: ProviderInstanceId) =>
    followContextAgentEngine(app, instanceId).pipe(
      Stream.switchMap(
        FollowedContextAgentEngine.$match({
          UnknownInstance: () => Stream.succeed(noModelChoices),
          Unreachable: () => Stream.succeed(noModelChoices),
          Answering: ({ url }) => feeds.subscribeModelChoices(url),
        }),
      ),
    );

  const command = Effect.fn("ContextAgentAccounts.command")(function* ({
    instanceId,
    command,
  }: ContextAgentAccountCommandInput) {
    const engineUrl = yield* contextAgentEngineUrlOf(app, instanceId).pipe(
      Effect.mapError((missing) => new ContextAgentAccountError(missing)),
    );
    const result = yield* runContextAgentAccountCommand(httpClient, engineUrl, command);
    // The app also announces the change; reading at once shows it without that wait.
    if (ContextAgentAccountCommandResult.guards.Changed(result)) yield* feeds.refresh(engineUrl);
    return result;
  });

  return ContextAgentAccounts.of({ subscribe, subscribeModelChoices, command });
});

export const layer = Layer.effect(ContextAgentAccounts, make);
