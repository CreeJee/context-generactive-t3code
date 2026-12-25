import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import {
  ContextAgentAccountCommand,
  ContextAgentAccountCommandResult,
  type ContextAgentAccountProvider,
  type ContextAgentAccounts,
  ContextAgentAccountsUpdate,
  type ContextAgentDefaultModelChoice,
  type ContextAgentDiscoveredModel,
  type ContextAgentEndpoint,
  type ContextAgentEndpointModel,
  type ContextAgentEndpointModelInput,
  type ContextAgentSubscription,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { hasConnectedModels, modelChoiceKey } from "@t3tools/client-runtime/context-agent-models";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import * as Data from "effect/Data";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { Menu } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { SecretTextInput } from "../../../components/ui/SecretTextInput";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../components/SettingsSection";
import type { SettingsTarget } from "../settings-environment-filter";
import {
  commandFailureMessage,
  modelLabel,
  positiveInteger,
  modelListStateActions,
  READ_MODELS_AGAIN,
  SUBSCRIPTION_NAMES,
} from "./contextAgentModelChoices";
import { useContextAgentModelChoices } from "./ContextAgentMobileSettingsShell";

const isUnreachableAccounts = ContextAgentAccountsUpdate.guards.Unreachable;
const isUnknownInstance = ContextAgentAccountsUpdate.guards.UnknownInstance;
const isDiscoveredResult = ContextAgentAccountCommandResult.guards.Discovered;
const makeSelectDefaultModel = ContextAgentAccountCommand.cases.SelectDefaultModel.make;
const makeSelectAccount = ContextAgentAccountCommand.cases.SelectAccount.make;
const makeRenameAccount = ContextAgentAccountCommand.cases.RenameAccount.make;
const makeRemoveAccount = ContextAgentAccountCommand.cases.RemoveAccount.make;
const makeAddEndpoint = ContextAgentAccountCommand.cases.AddEndpoint.make;
const makeConnectEndpoint = ContextAgentAccountCommand.cases.ConnectEndpoint.make;
const makeDiscoverModels = ContextAgentAccountCommand.cases.DiscoverEndpointModels.make;
const makeSaveModel = ContextAgentAccountCommand.cases.SaveEndpointModel.make;
const makeRemoveModel = ContextAgentAccountCommand.cases.RemoveEndpointModel.make;
const makeTestModel = ContextAgentAccountCommand.cases.TestEndpointModel.make;

type Subscription = ContextAgentSubscription["provider"];

type RunAccountCommand = (
  command: ContextAgentAccountCommand,
  failureTitle: string,
) => Promise<ContextAgentAccountCommandResult | null>;

interface AccountControls {
  readonly run: RunAccountCommand;
  readonly disabled: boolean;
}

type EndpointPanel = Data.TaggedEnum<{
  None: {};
  Rename: {};
  Connection: {};
  Model: { readonly model: ContextAgentEndpointModel | null };
}>;
const EndpointPanel = Data.taggedEnum<EndpointPanel>();
const makeNoPanel = () => EndpointPanel.None();
const makeRenamePanel = () => EndpointPanel.Rename();
const makeConnectionPanel = () => EndpointPanel.Connection();
const makeModelPanel = (model: ContextAgentEndpointModel | null) => EndpointPanel.Model({ model });
const isRenamePanel = EndpointPanel.$is("Rename");
const isConnectionPanel = EndpointPanel.$is("Connection");
const isModelPanel = EndpointPanel.$is("Model");

export function ContextAgentMobileAccountsSection({
  environment,
  provider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const canManage = useEnvironmentScope(environment.environmentId, AuthProvidersManageScope);
  const query = useEnvironmentQuery(
    canManage && provider.enabled
      ? contextAgentSettingsEnvironment.accounts({
          environmentId: environment.environmentId,
          input: { instanceId: provider.instanceId },
        })
      : null,
  );
  const send = useAtomCommand(contextAgentSettingsEnvironment.accountCommand, {
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!canManage) return null;

  const run: RunAccountCommand = async (command, failureTitle) => {
    if (pending) return null;
    setPending(true);
    setError(null);
    setNotice(null);
    const result = await send({
      environmentId: environment.environmentId,
      input: { instanceId: provider.instanceId, command },
    });
    setPending(false);
    const failure = commandFailureMessage(result, failureTitle, m);
    if (failure !== null) {
      setError(`${failureTitle}: ${failure}`);
      return null;
    }
    return AsyncResult.isSuccess(result) ? result.value : null;
  };

  const controls: AccountControls = { run, disabled: pending };
  const update = query.data;
  const isPreparingEngine = !provider.installed && provider.status === "warning";
  const name = provider.displayName ?? "context-agent";

  return (
    <SettingsSection>
      <View className="flex-row items-center gap-3 px-4 py-3">
        <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={22} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground" numberOfLines={1}>
            {name}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {provider.enabled ? gt`Context Agent app accounts` : gt`Turned off`}
          </Text>
        </View>
        {pending ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
      </View>

      {error ? (
        <View className="px-4 pb-3">
          <Notice message={error} tone="danger" onDismiss={() => setError(null)} />
        </View>
      ) : null}
      {notice ? (
        <View className="px-4 pb-3">
          <Notice message={notice} onDismiss={() => setNotice(null)} />
        </View>
      ) : null}

      {!provider.enabled ? (
        <Text textRole="footnote" className="px-4 pb-4 text-foreground-muted">
          <T>
            Enable this provider to automatically download and start the context-agent engine, then
            connect a ChatGPT, Claude, or OpenAI-compatible account.
          </T>
        </Text>
      ) : (update === null || isUnreachableAccounts(update)) && isPreparingEngine ? (
        <View className="flex-row items-center gap-2 px-4 pb-4">
          <AppActivityIndicator size="small" />
          <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
            {provider.message ?? gt`Preparing the context-agent engine…`}
          </Text>
        </View>
      ) : update === null ? (
        <View className="flex-row items-center gap-2 px-4 pb-4">
          {query.error === null ? <AppActivityIndicator size="small" /> : null}
          <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
            {query.error === null
              ? gt`Reading the context-agent app's accounts…`
              : gt`Could not read the context-agent app's accounts.`}
          </Text>
        </View>
      ) : isUnreachableAccounts(update) ? (
        <Text textRole="footnote" className="px-4 pb-4 text-foreground-muted">
          <T>
            The context-agent app did not answer or could not list its accounts. Check that it is
            running; this list follows it once it answers.
          </T>
        </Text>
      ) : isUnknownInstance(update) ? null : (
        <View className="gap-3 pb-4">
          <ListActionRow
            icon="slider.horizontal.3"
            label={gt`Open app settings`}
            description={gt`Goals, memory, LLM wiki, built-in tools, and improvements.`}
            onPress={() => navigation.navigate("SettingsContextAgentGoals")}
          />
          <AccountsContent
            environmentId={environment.environmentId}
            instanceId={provider.instanceId}
            accounts={update.accounts}
            controls={controls}
            onNotify={setNotice}
            onError={setError}
          />
        </View>
      )}
    </SettingsSection>
  );
}

function AccountsContent({
  environmentId,
  instanceId,
  accounts,
  controls,
  onNotify,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly accounts: ContextAgentAccounts;
  readonly controls: AccountControls;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const target = { environmentId, input: { instanceId } };
  const auth = useEnvironmentQuery(serverEnvironment.providerAuthState(target)).data;
  const authOptions = { reportFailure: false, reportDefect: false };
  const startAuth = useAtomCommand(serverEnvironment.startProviderAuth, authOptions);
  const completeAuth = useAtomCommand(serverEnvironment.completeProviderAuth, authOptions);
  const cancelAuth = useAtomCommand(serverEnvironment.cancelProviderAuth, authOptions);
  const [startedBy, setStartedBy] = useState<Subscription | null>(null);
  const [authPending, setAuthPending] = useState(false);
  const [callback, setCallback] = useState("");
  const activeAuth =
    auth?.phase === "starting" || auth?.phase === "waiting" || auth?.phase === "verifying";
  const flowId = activeAuth ? auth.flowId : null;
  const signInUnder: Subscription | null =
    startedBy ?? (activeAuth ? (accounts.subscriptions[0]?.provider ?? null) : null);

  const runAuth = async (
    action: () => ReturnType<typeof startAuth>,
    failureTitle: string,
  ): Promise<boolean> => {
    setAuthPending(true);
    const result = await action();
    setAuthPending(false);
    const failure = commandFailureMessage(result, failureTitle, m);
    if (failure !== null) {
      onError(`${failureTitle}: ${failure}`);
      return false;
    }
    return AsyncResult.isSuccess(result);
  };

  const authBusy = authPending || auth === null;

  return (
    <View className="gap-4 px-4">
      {!hasConnectedModels(accounts) ? (
        <View className="rounded-xl border border-border-subtle bg-subtle p-3">
          <Text textRole="footnote" className="text-foreground-muted">
            <T>
              No models are connected yet. Add a ChatGPT or Claude account to sign in with your
              browser, or add an OpenAI-compatible endpoint (such as Ollama, vLLM, or LiteLLM) and
              register a model.
            </T>
          </Text>
        </View>
      ) : null}

      <DefaultModelSection target={target} accounts={accounts} controls={controls} />

      {accounts.subscriptions.map((subscription) => {
        const providerName = SUBSCRIPTION_NAMES[subscription.provider];
        const showSignIn = signInUnder === subscription.provider && auth !== null;
        return (
          <View key={subscription.provider} className="gap-2 border-t border-border-subtle pt-3">
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 gap-0.5">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {gt`${{ name: providerName }} accounts`}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {subscription.accounts.length === 0
                    ? gt`None yet. Add one to sign in to ${{ name: providerName }} in your browser.`
                    : gt`${{ name: providerName }} runs use the account marked In use.`}
                </Text>
              </View>
              <Button
                size="compact"
                label={gt({
                  context: "add a subscription account to the context-agent app",
                })`Add account`}
                disabled={controls.disabled || authBusy || activeAuth}
                onPress={() => {
                  setStartedBy(subscription.provider);
                  void runAuth(
                    () =>
                      startAuth({
                        environmentId,
                        input: { instanceId, methodId: subscription.provider },
                      }),
                    gt`Could not start the sign-in`,
                  );
                }}
              />
            </View>

            {showSignIn && activeAuth ? (
              <SignInBanner
                authPhase={auth.phase}
                url={
                  auth.interaction?.type === "browser"
                    ? auth.interaction.url
                    : auth.authorizationUrl
                }
                acceptsCallback={Boolean(
                  auth.interaction?.type === "browser"
                    ? auth.interaction.acceptsCallback
                    : !auth.interaction,
                )}
                callback={callback}
                onChangeCallback={setCallback}
                disabled={controls.disabled || authBusy}
                onError={onError}
                onCancel={() => {
                  if (flowId === null) return;
                  void runAuth(
                    () => cancelAuth({ environmentId, input: { instanceId, flowId } }),
                    gt`Could not cancel the sign-in`,
                  );
                }}
                onContinue={() => {
                  const trimmed = callback.trim();
                  if (flowId === null || trimmed === "") return;
                  void runAuth(
                    () =>
                      completeAuth({
                        environmentId,
                        input: { instanceId, flowId, callbackUrl: trimmed },
                      }),
                    gt`Could not finish the sign-in`,
                  ).then((ok) => {
                    if (ok) setCallback("");
                  });
                }}
              />
            ) : showSignIn && auth.phase === "failed" && startedBy === subscription.provider ? (
              <Notice tone="danger" message={auth.message ?? gt`The sign-in failed. Try again.`} />
            ) : null}

            {subscription.accounts.map((account) => (
              <SubscriptionAccountRow
                key={account.id}
                provider={subscription.provider}
                accountId={account.id}
                label={account.label}
                selected={account.selected}
                controls={controls}
              />
            ))}
          </View>
        );
      })}

      <EndpointsSection
        endpoints={accounts.endpoints}
        controls={controls}
        onNotify={onNotify}
        onError={onError}
      />
    </View>
  );
}

function SignInBanner({
  authPhase,
  url,
  acceptsCallback,
  callback,
  onChangeCallback,
  disabled,
  onError,
  onCancel,
  onContinue,
}: {
  readonly authPhase: "starting" | "waiting" | "verifying";
  readonly url: string | null;
  readonly acceptsCallback: boolean;
  readonly callback: string;
  readonly onChangeCallback: (text: string) => void;
  readonly disabled: boolean;
  readonly onError: (message: string) => void;
  readonly onCancel: () => void;
  readonly onContinue: () => void;
}) {
  const gt = useGT();
  const status =
    authPhase === "starting"
      ? gt`Starting sign-in…`
      : authPhase === "verifying"
        ? gt`Checking your account…`
        : url === null
          ? gt`A sign-in is under way.`
          : gt`Finish signing in in your browser.`;
  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
      <View className="flex-row items-center gap-2">
        {authPhase === "waiting" ? null : <AppActivityIndicator size="small" />}
        <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
          {status}
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {authPhase === "waiting" && url !== null ? (
          <>
            <Button
              size="compact"
              tone="primary"
              label={gt`Open sign-in page`}
              disabled={disabled}
              onPress={() => {
                void tryOpenExternalUrl(url, "provider-auth").then((opened) => {
                  if (!opened) onError(gt`Could not open the sign-in page.`);
                });
              }}
            />
            <Button
              size="compact"
              icon="doc.on.doc"
              label={gt`Copy sign-in link`}
              disabled={disabled}
              onPress={() => copyTextWithHaptic(url, { target: "sign-in link" })}
            />
          </>
        ) : null}
        <Button
          size="compact"
          tone="text"
          label={gt`Cancel`}
          disabled={disabled}
          onPress={onCancel}
        />
      </View>
      {authPhase === "waiting" && acceptsCallback ? (
        <View className="gap-2">
          <Text textRole="footnote" className="text-foreground-muted">
            <T>If the final localhost page does not load, paste its full URL here.</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`Final localhost URL`}
            placeholder="http://localhost:..."
            autoCapitalize="none"
            autoCorrect={false}
            editable={!disabled}
            value={callback}
            onChangeText={onChangeCallback}
          />
          <Button
            size="compact"
            tone="primary"
            label={gt`Continue`}
            disabled={disabled || callback.trim() === ""}
            onPress={onContinue}
          />
        </View>
      ) : null}
    </View>
  );
}

function DefaultModelSection({
  target,
  accounts,
  controls,
}: {
  readonly target: Parameters<typeof useContextAgentModelChoices>[0];
  readonly accounts: ContextAgentAccounts;
  readonly controls: AccountControls;
}) {
  const gt = useGT();
  const { defaultModel, defaultModelFailure, endpoints } = accounts;
  const { modelChoices, reading, failures, retry } = useContextAgentModelChoices(target);
  const choices = modelChoices?.choices ?? [];
  const current =
    defaultModel === null
      ? undefined
      : choices.find((choice) => modelChoiceKey(choice) === modelChoiceKey(defaultModel));
  const select = (choice: ContextAgentDefaultModelChoice, reasoningEffort: string) => {
    void controls.run(
      makeSelectDefaultModel({
        provider: choice.provider,
        endpointId: choice.endpointId,
        model: choice.model,
        reasoningEffort,
      }),
      gt`Could not change the default model`,
    );
  };
  const modelActions: MenuAction[] = [
    ...choices.map((choice): MenuAction => ({
      id: modelChoiceKey(choice),
      title: modelLabel(choice, choice, endpoints),
      state: choice === current ? "on" : "off",
    })),
    ...modelListStateActions({ reading, failures }, endpoints, gt),
  ];
  const effortActions: MenuAction[] =
    current !== undefined
      ? current.reasoningEfforts.map((effort) => ({
          id: effort,
          title: effort,
          state: effort === defaultModel?.reasoningEffort ? "on" : "off",
        }))
      : [];

  return (
    <View className="gap-2">
      <View className="gap-0.5">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {gt`Default model`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`The model the context-agent app runs when a client names none.`}
        </Text>
        {defaultModelFailure === undefined ? null : (
          <Text textRole="caption" accessibilityRole="alert" className="text-danger-foreground">
            {defaultModelFailure}
          </Text>
        )}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Menu
          title={gt`Default model`}
          actions={modelActions}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === READ_MODELS_AGAIN) return retry();
            const choice = choices.find(
              (candidate) => modelChoiceKey(candidate) === nativeEvent.event,
            );
            if (choice !== undefined && choice !== current) {
              select(choice, choice.defaultReasoningEffort);
            }
          }}
        >
          <Chip
            label={
              defaultModel !== null
                ? modelLabel(defaultModel, current, endpoints)
                : defaultModelFailure === undefined
                  ? gt`Not chosen`
                  : gt`Could not be read`
            }
            trailingIcon="chevron.down"
            disabled={controls.disabled || !hasConnectedModels(accounts)}
          />
        </Menu>
        {current !== undefined && current.reasoningEfforts.length > 1 ? (
          <Menu
            title={gt`Reasoning effort`}
            actions={effortActions}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event !== defaultModel?.reasoningEffort) {
                select(current, nativeEvent.event);
              }
            }}
          >
            <Chip
              label={defaultModel?.reasoningEffort ?? current.defaultReasoningEffort}
              trailingIcon="chevron.down"
              disabled={controls.disabled}
            />
          </Menu>
        ) : null}
      </View>
    </View>
  );
}

function SubscriptionAccountRow({
  provider,
  accountId,
  label,
  selected,
  controls,
}: {
  readonly provider: ContextAgentAccountProvider;
  readonly accountId: string;
  readonly label: string;
  readonly selected: boolean;
  readonly controls: AccountControls;
}) {
  const gt = useGT();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(label);

  if (renaming) {
    return (
      <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
        <AppTextInput
          accessibilityLabel={gt`New name for ${{ label }}`}
          value={draft}
          editable={!controls.disabled}
          onChangeText={setDraft}
        />
        <View className="flex-row gap-2">
          <Button
            size="compact"
            tone="primary"
            label={gt({ context: "verb" })`Save`}
            disabled={controls.disabled || draft.trim() === ""}
            onPress={() => {
              void controls
                .run(
                  makeRenameAccount({ provider, accountId, label: draft.trim() }),
                  gt`Could not rename the account`,
                )
                .then((res) => {
                  if (res !== null) setRenaming(false);
                });
            }}
          />
          <Button
            size="compact"
            tone="text"
            label={gt`Cancel`}
            onPress={() => setRenaming(false)}
          />
        </View>
      </View>
    );
  }

  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
      <View className="flex-row items-center gap-2">
        <Text textRole="body" className="min-w-0 flex-1 text-foreground" numberOfLines={1}>
          {label}
        </Text>
        {selected ? <Chip size="small" selected label={gt`In use`} /> : null}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {selected ? null : (
          <Button
            size="compact"
            tone="primary"
            label={gt({ context: "verb, makes this account the one in use" })`Use`}
            disabled={controls.disabled}
            onPress={() =>
              void controls.run(
                makeSelectAccount({ provider, accountId }),
                gt`Could not switch accounts`,
              )
            }
          />
        )}
        <Button
          size="compact"
          label={gt`Rename`}
          disabled={controls.disabled}
          onPress={() => {
            setDraft(label);
            setRenaming(true);
          }}
        />
        <Button
          size="compact"
          tone="danger"
          label={gt`Remove`}
          disabled={controls.disabled}
          onPress={() => {
            Dialog.alert(
              gt`Remove account?`,
              gt`Remove "${{ label }}" from the context-agent app?`,
              [
                { text: gt`Cancel`, style: "cancel" },
                {
                  text: gt`Remove`,
                  style: "destructive",
                  onPress: () => {
                    void controls.run(
                      makeRemoveAccount({ provider, accountId }),
                      gt`Could not remove the account`,
                    );
                  },
                },
              ],
            );
          }}
        />
      </View>
    </View>
  );
}

function EndpointsSection({
  endpoints,
  controls,
  onNotify,
  onError,
}: {
  readonly endpoints: ReadonlyArray<ContextAgentEndpoint>;
  readonly controls: AccountControls;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  return (
    <View className="gap-2 border-t border-border-subtle pt-3">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground">
            {gt`OpenAI-compatible endpoints`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {endpoints.length === 0
              ? gt`None yet. Add one by its address and key.`
              : gt`OpenAI-compatible runs use the endpoint marked In use.`}
          </Text>
        </View>
        <Button
          size="compact"
          label={gt`Add endpoint`}
          disabled={controls.disabled || adding}
          onPress={() => setAdding(true)}
        />
      </View>
      {adding ? <AddEndpointForm controls={controls} onClose={() => setAdding(false)} /> : null}
      {endpoints.map((endpoint) => (
        <EndpointCard
          key={endpoint.id}
          endpoint={endpoint}
          controls={controls}
          onNotify={onNotify}
          onError={onError}
        />
      ))}
    </View>
  );
}

function AddEndpointForm({
  controls,
  onClose,
}: {
  readonly controls: AccountControls;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const submit = () => {
    void controls
      .run(
        makeAddEndpoint({
          ...(label.trim() === "" ? {} : { label: label.trim() }),
          baseUrl: baseUrl.trim(),
          apiKey: apiKey === "" ? null : apiKey,
        }),
        gt`Could not add the endpoint`,
      )
      .then((res) => {
        if (res !== null) onClose();
      });
  };
  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
      <AppTextInput
        accessibilityLabel={gt`New endpoint's name`}
        placeholder={gt`Name (the app names it when left empty)`}
        value={label}
        editable={!controls.disabled}
        onChangeText={setLabel}
      />
      <AppTextInput
        accessibilityLabel={gt`New endpoint's base URL`}
        placeholder="http://localhost:8080/v1"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={baseUrl}
        editable={!controls.disabled}
        onChangeText={setBaseUrl}
      />
      <SecretTextInput
        accessibilityLabel={gt`New endpoint's key`}
        placeholder={gt`Leave empty if the endpoint needs no key`}
        value={apiKey}
        editable={!controls.disabled}
        onChangeText={setApiKey}
        onSubmitEditing={submit}
      />
      <Text textRole="footnote" className="text-foreground-muted">
        <T>A key goes only to a context-agent app on this machine, and only into its keychain.</T>
      </Text>
      <View className="flex-row gap-2">
        <Button
          size="compact"
          tone="primary"
          label={gt({ context: "verb, registers the endpoint" })`Add`}
          disabled={controls.disabled || baseUrl.trim() === ""}
          onPress={submit}
        />
        <Button size="compact" tone="text" label={gt`Cancel`} onPress={onClose} />
      </View>
    </View>
  );
}

function EndpointCard({
  endpoint,
  controls,
  onNotify,
  onError,
}: {
  readonly endpoint: ContextAgentEndpoint;
  readonly controls: AccountControls;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const [panel, setPanel] = useState<EndpointPanel>(() => makeNoPanel());
  const [renameDraft, setRenameDraft] = useState(endpoint.label);
  const close = () => setPanel(makeNoPanel());

  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
      {isRenamePanel(panel) ? (
        <View className="gap-2">
          <AppTextInput
            accessibilityLabel={gt`New name for ${{ label: endpoint.label }}`}
            value={renameDraft}
            editable={!controls.disabled}
            onChangeText={setRenameDraft}
          />
          <View className="flex-row gap-2">
            <Button
              size="compact"
              tone="primary"
              label={gt({ context: "verb" })`Save`}
              disabled={controls.disabled || renameDraft.trim() === ""}
              onPress={() => {
                void controls
                  .run(
                    makeRenameAccount({
                      provider: "openai-compatible",
                      accountId: endpoint.id,
                      label: renameDraft.trim(),
                    }),
                    gt`Could not rename the endpoint`,
                  )
                  .then((res) => {
                    if (res !== null) close();
                  });
              }}
            />
            <Button size="compact" tone="text" label={gt`Cancel`} onPress={close} />
          </View>
        </View>
      ) : (
        <View className="gap-2">
          <View className="flex-row items-center gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="font-t3-medium text-foreground" numberOfLines={1}>
                {endpoint.label}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
                {endpoint.baseUrl} ·{" "}
                {endpoint.hasApiKey ? gt`Key saved` : gt({ context: "API key" })`No key`}
              </Text>
            </View>
            {endpoint.selected ? <Chip size="small" selected label={gt`In use`} /> : null}
          </View>
          <View className="flex-row flex-wrap gap-2">
            {endpoint.selected ? null : (
              <Button
                size="compact"
                tone="primary"
                label={gt({ context: "verb, makes this account the one in use" })`Use`}
                disabled={controls.disabled}
                onPress={() =>
                  void controls.run(
                    makeSelectAccount({
                      provider: "openai-compatible",
                      accountId: endpoint.id,
                    }),
                    gt`Could not switch accounts`,
                  )
                }
              />
            )}
            <Button
              size="compact"
              label={gt({ context: "an endpoint's address and key" })`Connection`}
              disabled={controls.disabled}
              onPress={() => setPanel(makeConnectionPanel())}
            />
            <Button
              size="compact"
              label={gt`Rename`}
              disabled={controls.disabled}
              onPress={() => {
                setRenameDraft(endpoint.label);
                setPanel(makeRenamePanel());
              }}
            />
            <Button
              size="compact"
              tone="danger"
              label={gt`Remove`}
              disabled={controls.disabled}
              onPress={() => {
                Dialog.alert(
                  gt`Remove endpoint?`,
                  gt`Remove "${{ label: endpoint.label }}" from the context-agent app?`,
                  [
                    { text: gt`Cancel`, style: "cancel" },
                    {
                      text: gt`Remove`,
                      style: "destructive",
                      onPress: () => {
                        void controls.run(
                          makeRemoveAccount({
                            provider: "openai-compatible",
                            accountId: endpoint.id,
                          }),
                          gt`Could not remove the endpoint`,
                        );
                      },
                    },
                  ],
                );
              }}
            />
          </View>
        </View>
      )}

      {isConnectionPanel(panel) ? (
        <ConnectionForm endpoint={endpoint} controls={controls} onClose={close} />
      ) : null}

      <View className="gap-2 border-t border-border-subtle pt-2">
        {endpoint.models.map((model) =>
          isModelPanel(panel) && panel.model?.id === model.id ? (
            <EndpointModelForm
              key={model.id}
              endpointId={endpoint.id}
              model={model}
              controls={controls}
              onClose={close}
              onError={onError}
            />
          ) : (
            <EndpointModelRow
              key={model.id}
              endpointId={endpoint.id}
              model={model}
              controls={controls}
              onEdit={() => setPanel(makeModelPanel(model))}
              onNotify={onNotify}
            />
          ),
        )}
        {isModelPanel(panel) && panel.model === null ? (
          <EndpointModelForm
            endpointId={endpoint.id}
            model={null}
            controls={controls}
            onClose={close}
            onError={onError}
          />
        ) : (
          <Button
            size="compact"
            icon="plus"
            label={gt`Add a model`}
            disabled={controls.disabled}
            onPress={() => setPanel(makeModelPanel(null))}
          />
        )}
      </View>
    </View>
  );
}

function ConnectionForm({
  endpoint,
  controls,
  onClose,
}: {
  readonly endpoint: ContextAgentEndpoint;
  readonly controls: AccountControls;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [baseUrl, setBaseUrl] = useState(endpoint.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const save = () => {
    void controls
      .run(
        makeConnectEndpoint({
          endpointId: endpoint.id,
          baseUrl: baseUrl.trim(),
          ...(removeKey ? { apiKey: null } : apiKey === "" ? {} : { apiKey }),
        }),
        gt`Could not save the connection`,
      )
      .then((res) => {
        if (res !== null) onClose();
      });
  };
  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-grouped-card p-3">
      <AppTextInput
        accessibilityLabel={gt`Base URL of ${{ label: endpoint.label }}`}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={baseUrl}
        editable={!controls.disabled}
        onChangeText={setBaseUrl}
      />
      <SecretTextInput
        accessibilityLabel={gt`New key for ${{ label: endpoint.label }}`}
        placeholder={
          endpoint.hasApiKey
            ? gt`Leave empty to keep the saved key`
            : gt`Leave empty if the endpoint needs no key`
        }
        value={apiKey}
        editable={!controls.disabled && !removeKey}
        onChangeText={setApiKey}
        onSubmitEditing={save}
      />
      {endpoint.hasApiKey ? (
        <View className="flex-row items-center justify-between gap-2">
          <Text textRole="footnote" className="text-foreground-muted">
            <T>Remove the saved key</T>
          </Text>
          <ThemedSwitch
            accessibilityLabel={gt`Remove the saved key`}
            value={removeKey}
            disabled={controls.disabled}
            onValueChange={setRemoveKey}
          />
        </View>
      ) : null}
      <View className="flex-row gap-2">
        <Button
          size="compact"
          tone="primary"
          label={gt({ context: "verb" })`Save`}
          disabled={controls.disabled || baseUrl.trim() === ""}
          onPress={save}
        />
        <Button size="compact" tone="text" label={gt`Cancel`} onPress={onClose} />
      </View>
    </View>
  );
}

function EndpointModelRow({
  endpointId,
  model,
  controls,
  onEdit,
  onNotify,
}: {
  readonly endpointId: string;
  readonly model: ContextAgentEndpointModel;
  readonly controls: AccountControls;
  readonly onEdit: () => void;
  readonly onNotify: (message: string) => void;
}) {
  const gt = useGT();
  const efforts = model.userReasoning ?? model.publishedReasoning;
  const details = [
    gt`${{ tokens: model.contextWindow.toLocaleString() }} token context`,
    model.toolCalling ? gt`tools` : gt`no tools`,
    ...(model.imageInput === true ? [gt`images`] : []),
    ...(efforts === undefined ? [] : [efforts.options.join("/")]),
  ].join(" · ");
  return (
    <View className="gap-1.5 rounded-lg bg-grouped-card p-2.5">
      <Text textRole="footnote" className="font-t3-medium text-foreground">
        {model.id}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {details}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          label={gt({ context: "verb, sends the model one small request" })`Test`}
          disabled={controls.disabled}
          onPress={() => {
            void controls
              .run(makeTestModel({ endpointId, modelId: model.id }), gt`The model did not answer`)
              .then((res) => {
                if (res !== null) onNotify(gt`The model answered`);
              });
          }}
        />
        <Button size="compact" label={gt`Edit`} disabled={controls.disabled} onPress={onEdit} />
        <Button
          size="compact"
          tone="danger"
          label={gt`Remove`}
          disabled={controls.disabled}
          onPress={() => {
            Dialog.alert(
              gt`Remove model?`,
              gt`Remove the model "${{ model: model.id }}" from this endpoint?`,
              [
                { text: gt`Cancel`, style: "cancel" },
                {
                  text: gt`Remove`,
                  style: "destructive",
                  onPress: () => {
                    void controls.run(
                      makeRemoveModel({ endpointId, modelId: model.id }),
                      gt`Could not remove the model`,
                    );
                  },
                },
              ],
            );
          }}
        />
      </View>
    </View>
  );
}

type ImageInputChoice = "unset" | "yes" | "no";

function EndpointModelForm({
  endpointId,
  model,
  controls,
  onClose,
  onError,
}: {
  readonly endpointId: string;
  readonly model: ContextAgentEndpointModel | null;
  readonly controls: AccountControls;
  readonly onClose: () => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const [id, setId] = useState(model?.id ?? "");
  const [contextWindow, setContextWindow] = useState(
    model === null ? "" : String(model.contextWindow),
  );
  const [outputBudget, setOutputBudget] = useState(
    model?.outputBudget == null ? "" : String(model.outputBudget),
  );
  const [toolCalling, setToolCalling] = useState(model?.toolCalling ?? true);
  const [imageInput, setImageInput] = useState<ImageInputChoice>(
    model?.imageInput === undefined ? "unset" : model.imageInput ? "yes" : "no",
  );
  const [efforts, setEfforts] = useState(model?.userReasoning?.options.join(", ") ?? "");
  const [defaultEffort, setDefaultEffort] = useState(model?.userReasoning?.default ?? "");
  const [found, setFound] = useState<ReadonlyArray<ContextAgentDiscoveredModel> | null>(null);

  const imageLabels: Record<ImageInputChoice, string> = {
    unset: gt`Images: as the endpoint lists`,
    yes: gt`Images: accepted`,
    no: gt`Images: not accepted`,
  };
  const imageActions: MenuAction[] = (["unset", "yes", "no"] as const).map((value) => ({
    id: value,
    title: imageLabels[value],
    state: imageInput === value ? "on" : "off",
  }));

  const save = () => {
    const trimmedId = id.trim();
    if (trimmedId === "") {
      onError(gt`Enter the model's id.`);
      return;
    }
    const parsedWindow = positiveInteger(contextWindow);
    if (parsedWindow === null) {
      onError(gt`Enter the context window as a whole number of tokens.`);
      return;
    }
    const parsedBudget = outputBudget.trim() === "" ? null : positiveInteger(outputBudget);
    if (outputBudget.trim() !== "" && parsedBudget === null) {
      onError(gt`Enter the output budget as a whole number of tokens.`);
      return;
    }
    const options = efforts
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "");
    const trimmedDefault = defaultEffort.trim();
    if (trimmedDefault !== "" && !options.includes(trimmedDefault)) {
      onError(gt`The default effort must be one of the efforts.`);
      return;
    }
    const input: ContextAgentEndpointModelInput = {
      id: trimmedId,
      contextWindow: parsedWindow,
      outputBudget: parsedBudget,
      toolCalling,
      ...(imageInput === "unset" ? {} : { imageInput: imageInput === "yes" }),
      ...(options.length > 0
        ? {
            userReasoning: {
              options,
              ...(trimmedDefault === "" ? {} : { default: trimmedDefault }),
            },
          }
        : model?.userReasoning !== undefined
          ? { userReasoning: null }
          : {}),
    };
    void controls
      .run(makeSaveModel({ endpointId, model: input }), gt`Could not save the model`)
      .then((res) => {
        if (res !== null) onClose();
      });
  };

  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-grouped-card p-3">
      {model === null ? (
        <View className="gap-2">
          <Button
            size="compact"
            icon="magnifyingglass"
            label={gt`Find the endpoint's models`}
            disabled={controls.disabled}
            onPress={() => {
              void controls
                .run(makeDiscoverModels({ endpointId }), gt`Could not read the endpoint's models`)
                .then((res) => {
                  if (isDiscoveredResult(res)) setFound(res.models);
                });
            }}
          />
          {found !== null ? (
            found.length === 0 ? (
              <Text textRole="caption" className="text-foreground-muted">
                <T>The endpoint lists no models. Enter one by hand.</T>
              </Text>
            ) : (
              <View className="flex-row flex-wrap gap-1.5">
                {found.map((entry) => (
                  <Chip
                    key={entry.id}
                    size="small"
                    label={entry.id}
                    selected={id === entry.id}
                    onPress={() => {
                      setId(entry.id);
                      if (entry.contextWindow !== undefined) {
                        setContextWindow(String(entry.contextWindow));
                      }
                      if (entry.imageInput !== undefined) {
                        setImageInput(entry.imageInput ? "yes" : "no");
                      }
                    }}
                  />
                ))}
              </View>
            )
          ) : null}
        </View>
      ) : null}
      <AppTextInput
        accessibilityLabel={gt`Model id`}
        placeholder={gt`Model id`}
        autoCapitalize="none"
        autoCorrect={false}
        value={id}
        editable={!controls.disabled && model === null}
        onChangeText={setId}
      />
      <AppTextInput
        accessibilityLabel={gt`Context window in tokens`}
        placeholder={gt`Context window in tokens`}
        keyboardType="number-pad"
        value={contextWindow}
        editable={!controls.disabled}
        onChangeText={setContextWindow}
      />
      <AppTextInput
        accessibilityLabel={gt`Output budget in tokens`}
        placeholder={gt`Output budget in tokens, empty for none`}
        keyboardType="number-pad"
        value={outputBudget}
        editable={!controls.disabled}
        onChangeText={setOutputBudget}
      />
      <View className="flex-row items-center justify-between gap-2">
        <Text textRole="footnote" className="text-foreground-muted">
          <T>Calls tools</T>
        </Text>
        <ThemedSwitch
          accessibilityLabel={gt`Calls tools`}
          value={toolCalling}
          disabled={controls.disabled}
          onValueChange={setToolCalling}
        />
      </View>
      <Menu
        title={gt`Image input`}
        actions={imageActions}
        onPressAction={({ nativeEvent }) => {
          const next = nativeEvent.event;
          if (next === "unset" || next === "yes" || next === "no") setImageInput(next);
        }}
      >
        <Chip
          label={imageLabels[imageInput]}
          trailingIcon="chevron.down"
          disabled={controls.disabled}
        />
      </Menu>
      <AppTextInput
        accessibilityLabel={gt`Reasoning efforts`}
        placeholder={gt`Reasoning efforts, such as low, medium, high`}
        autoCapitalize="none"
        autoCorrect={false}
        value={efforts}
        editable={!controls.disabled}
        onChangeText={setEfforts}
      />
      <AppTextInput
        accessibilityLabel={gt`Default reasoning effort`}
        placeholder={gt`Default effort`}
        autoCapitalize="none"
        autoCorrect={false}
        value={defaultEffort}
        editable={!controls.disabled && efforts.trim() !== ""}
        onChangeText={setDefaultEffort}
      />
      <View className="flex-row gap-2">
        <Button
          size="compact"
          tone="primary"
          label={gt({ context: "verb" })`Save`}
          disabled={controls.disabled}
          onPress={save}
        />
        <Button size="compact" tone="text" label={gt`Cancel`} onPress={onClose} />
      </View>
    </View>
  );
}
