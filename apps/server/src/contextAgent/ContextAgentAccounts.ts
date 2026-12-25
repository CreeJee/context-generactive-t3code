import {
  ContextAgentAccountError,
  type ContextAgentAccountCommandInput,
  ContextAgentAccountCommandResult,
  ContextAgentAccountsUpdate,
  type ContextAgentModelChoices,
} from "@t3tools/contracts/contextAgentSettings";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ContextAgentApp,
  makeContextAgentAccountsFeeds,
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
 * The accounts of the context-agent app a provider instance is set to, as its settings show them.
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
export type FollowedContextAgentApp = Data.TaggedEnum<{
  UnknownInstance: {};
  Unreachable: {};
  Answering: { readonly url: string };
}>;
export const FollowedContextAgentApp = Data.taggedEnum<FollowedContextAgentApp>();

/**
 * The app of a context-agent instance now and whenever it moves: the instance registers or goes
 * away, or its app starts again on another port. Following it starts the app when none runs.
 */
export const followContextAgentApp = (
  app: ContextAgentApp["Service"],
  instanceId: ProviderInstanceId,
): Stream.Stream<FollowedContextAgentApp> =>
  app.followLaunch(instanceId).pipe(
    Stream.switchMap(
      Option.match({
        onNone: () =>
          Stream.succeed<FollowedContextAgentApp>(FollowedContextAgentApp.UnknownInstance()),
        onSome: (launch) =>
          app.follow(launch).pipe(
            Stream.map(
              Option.match({
                onNone: (): FollowedContextAgentApp => FollowedContextAgentApp.Unreachable(),
                onSome: (url): FollowedContextAgentApp =>
                  FollowedContextAgentApp.Answering({ url }),
              }),
            ),
          ),
      }),
    ),
  );

/** Why an instance's app could not be reached, in the words a client error carries. */
export interface ContextAgentAppMissing {
  readonly reason: "unknown_instance" | "unreachable";
  readonly message: string;
}

/** The URL of a context-agent instance's app, which is started when none runs. */
export const contextAgentAppUrlOf = (
  app: ContextAgentApp["Service"],
  instanceId: ProviderInstanceId,
): Effect.Effect<string, ContextAgentAppMissing> =>
  Effect.flatMap(
    app.launchOf(instanceId),
    Option.match({
      onNone: () =>
        Effect.fail<ContextAgentAppMissing>({
          reason: "unknown_instance",
          message: "No context-agent provider has this id.",
        }),
      onSome: (launch) =>
        app.url(launch).pipe(
          Effect.mapError((error): ContextAgentAppMissing => ({
            reason: "unreachable",
            message: error.message,
          })),
        ),
    }),
  );

const make = Effect.gen(function* () {
  const app = yield* ContextAgentApp;
  const httpClient = yield* HttpClient.HttpClient;
  const feeds = yield* makeContextAgentAccountsFeeds(httpClient);

  const subscribe = (instanceId: ProviderInstanceId) =>
    followContextAgentApp(app, instanceId).pipe(
      Stream.switchMap(
        FollowedContextAgentApp.$match({
          UnknownInstance: () =>
            Stream.succeed(ContextAgentAccountsUpdate.cases.UnknownInstance.make({})),
          Unreachable: () => Stream.succeed(ContextAgentAccountsUpdate.cases.Unreachable.make({})),
          Answering: ({ url }) => feeds.subscribe(url),
        }),
      ),
    );

  const noModelChoices: ContextAgentModelChoices = { choices: [], reading: false, failures: [] };
  const subscribeModelChoices = (instanceId: ProviderInstanceId) =>
    followContextAgentApp(app, instanceId).pipe(
      Stream.switchMap(
        FollowedContextAgentApp.$match({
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
    const appUrl = yield* contextAgentAppUrlOf(app, instanceId).pipe(
      Effect.mapError((missing) => new ContextAgentAccountError(missing)),
    );
    const result = yield* runContextAgentAccountCommand(httpClient, appUrl, command);
    // The app also announces the change; reading at once shows it without that wait.
    if (ContextAgentAccountCommandResult.guards.Changed(result)) yield* feeds.refresh(appUrl);
    return result;
  });

  return ContextAgentAccounts.of({ subscribe, subscribeModelChoices, command });
});

export const layer = Layer.effect(ContextAgentAccounts, make);
