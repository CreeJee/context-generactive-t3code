import {
  ContextAgentAccountError,
  type ContextAgentAccountCommandInput,
  type ContextAgentAccountCommandResult,
  ContextAgentAccountsUpdate,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import {
  ContextAgentApp,
  makeContextAgentAccountsFeeds,
  runContextAgentAccountCommand,
} from "@t3tools/provider-context-agent/server";
import * as Context from "effect/Context";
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
    /** Carries out a client's account command in the instance's app. */
    readonly command: (
      input: ContextAgentAccountCommandInput,
    ) => Effect.Effect<ContextAgentAccountCommandResult, ContextAgentAccountError>;
  }
>()("ca-desktop/contextAgent/ContextAgentAccounts") {}

/** Where a context-agent instance's app answers: no such instance, no app, or the app's URL. */
export type FollowedContextAgentApp =
  | { readonly _tag: "UnknownInstance" }
  | { readonly _tag: "Unreachable" }
  | { readonly _tag: "Answering"; readonly url: string };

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
        onNone: () => Stream.succeed<FollowedContextAgentApp>({ _tag: "UnknownInstance" }),
        onSome: (launch) =>
          app.follow(launch).pipe(
            Stream.map(
              Option.match({
                onNone: (): FollowedContextAgentApp => ({ _tag: "Unreachable" }),
                onSome: (url): FollowedContextAgentApp => ({ _tag: "Answering", url }),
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
      Stream.switchMap((found) => {
        switch (found._tag) {
          case "UnknownInstance":
            return Stream.succeed(ContextAgentAccountsUpdate.cases.UnknownInstance.make({}));
          case "Unreachable":
            return Stream.succeed(ContextAgentAccountsUpdate.cases.Unreachable.make({}));
          case "Answering":
            return feeds.subscribe(found.url);
        }
      }),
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
    if (result._tag === "Changed") yield* feeds.refresh(appUrl);
    return result;
  });

  return ContextAgentAccounts.of({ subscribe, command });
});

export const layer = Layer.effect(ContextAgentAccounts, make);
