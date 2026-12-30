import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import {
  type ContextAgentAccounts,
  ContextAgentAccountsUpdate,
  type ContextAgentEngineSettings,
  type ContextAgentEngineSettingsCommand,
  ContextAgentEngineSettingsUpdate,
  type ContextAgentModelSelection,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import {
  canKeepModelSelection,
  modelChoiceKey,
  modelLabel,
  selectionSource,
} from "@t3tools/client-runtime/context-agent-models";
import { commandFailureMessage } from "@t3tools/client-runtime/context-agent-settings-content";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { Menu } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { environmentPresentations } from "../../../state/presentation";
import { useEnvironmentQuery } from "../../../state/query";
import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useSettingsEnvironmentMenu } from "../components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsSection } from "../components/SettingsSection";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";
import { modelListStateActions, READ_MODELS_AGAIN } from "./contextAgentModelChoices";

const isAvailableSettings = ContextAgentEngineSettingsUpdate.guards.Available;
const isUnreachableApp = ContextAgentEngineSettingsUpdate.guards.Unreachable;
const isAvailableAccounts = ContextAgentAccountsUpdate.guards.Available;

export interface ContextAgentMobileControls {
  readonly run: (
    command: ContextAgentEngineSettingsCommand,
    failureTitle: string,
  ) => Promise<boolean>;
  readonly disabled: boolean;
}

export interface ContextAgentMobileAppValue {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly instanceId: ProviderInstanceId };
  };
  readonly settings: ContextAgentEngineSettings;
  readonly accounts: ContextAgentAccounts | null;
  readonly controls: ContextAgentMobileControls;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}

export function formatMobileTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export function ContextAgentMobileSettingsShell(props: {
  readonly title: string;
  readonly children: (app: ContextAgentMobileAppValue) => ReactNode;
}) {
  const gt = useGT();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const insets = useSafeAreaInsets();
  const [chosenEnvId, setChosenEnvId] = useState<EnvironmentId | null>(null);
  const [chosenInstanceId, setChosenInstanceId] = useState<ProviderInstanceId | null>(null);

  const environmentsWithAgent = selectedTargets.filter((target) =>
    (providersByEnvironment.get(target.environmentId) ?? []).some(
      (provider) => provider.driver === "contextAgent",
    ),
  );
  const environment =
    environmentsWithAgent.find((target) => target.environmentId === chosenEnvId) ??
    environmentsWithAgent[0] ??
    null;
  const instances =
    environment === null
      ? []
      : (providersByEnvironment.get(environment.environmentId) ?? []).filter(
          (provider) => provider.driver === "contextAgent",
        );
  const instance =
    instances.find((candidate) => candidate.instanceId === chosenInstanceId) ??
    instances[0] ??
    null;

  const instanceActions: MenuAction[] = instances.map((candidate) => ({
    id: candidate.instanceId,
    title: candidate.displayName ?? candidate.instanceId,
    state: candidate.instanceId === instance?.instanceId ? "on" : "off",
  }));

  return (
    <SettingsScreen title={props.title} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {environmentsWithAgent.length > 1 ? (
          <View className="flex-row flex-wrap gap-2">
            {environmentsWithAgent.map((target) => (
              <Chip
                key={target.environmentId}
                label={target.label}
                selected={target.environmentId === environment?.environmentId}
                onPress={() => {
                  setChosenEnvId(target.environmentId);
                  setChosenInstanceId(null);
                }}
              />
            ))}
          </View>
        ) : null}

        {environment === null || instance === null ? (
          <SettingsSection title={gt`context-agent`}>
            <Text textRole="footnote" className="p-4 text-foreground-muted">
              <T>This environment runs no context-agent provider. Add one in Providers first.</T>
            </Text>
          </SettingsSection>
        ) : (
          <>
            {instances.length > 1 ? (
              <SettingsSection title={gt({ context: "context-agent provider instance" })`Provider`}>
                <View className="flex-row items-center justify-between gap-3 px-4 py-3">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text textRole="body" className="text-foreground">
                      {gt`context-agent provider`}
                    </Text>
                    <Text textRole="footnote" className="text-foreground-muted">
                      {gt`Each context-agent provider runs on its own app.`}
                    </Text>
                  </View>
                  <Menu
                    title={gt`context-agent provider`}
                    actions={instanceActions}
                    onPressAction={({ nativeEvent }) => {
                      const next = instances.find(
                        (candidate) => candidate.instanceId === nativeEvent.event,
                      );
                      if (next !== undefined) setChosenInstanceId(next.instanceId);
                    }}
                  >
                    <Chip
                      label={instance.displayName ?? instance.instanceId}
                      trailingIcon="chevron.down"
                    />
                  </Menu>
                </View>
              </SettingsSection>
            ) : null}
            <LoadedAppSettings
              key={`${environment.environmentId}:${instance.instanceId}`}
              environmentId={environment.environmentId}
              instanceId={instance.instanceId}
            >
              {props.children}
            </LoadedAppSettings>
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function LoadedAppSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly children: (app: ContextAgentMobileAppValue) => ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const canManage = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  const target = { environmentId: props.environmentId, input: { instanceId: props.instanceId } };
  const query = useEnvironmentQuery(
    canManage ? contextAgentSettingsEnvironment.engineSettings(target) : null,
  );
  const accountsQuery = useEnvironmentQuery(
    canManage ? contextAgentSettingsEnvironment.accounts(target) : null,
  );
  const send = useAtomCommand(contextAgentSettingsEnvironment.engineSettingsCommand, {
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!canManage) {
    return (
      <Notice
        tone="danger"
        message={gt`This connection lacks permission to manage providers on this environment.`}
      />
    );
  }

  const run: ContextAgentMobileControls["run"] = async (command, failureTitle) => {
    setPending(true);
    setError(null);
    setNotice(null);
    const result = await send({ ...target, input: { instanceId: props.instanceId, command } });
    setPending(false);
    const failure = commandFailureMessage(result, m);
    if (failure !== null) {
      setError(`${failureTitle}: ${failure}`);
      return false;
    }
    return AsyncResult.isSuccess(result);
  };

  const update = query.data;
  if (update === null || !isAvailableSettings(update)) {
    if (update === null && query.error === null) {
      return (
        <View className="flex-row items-center gap-2 px-2 py-4">
          <AppActivityIndicator size="small" />
          <Text textRole="footnote" className="text-foreground-muted">
            <T>Reading the context-agent engine's settings…</T>
          </Text>
        </View>
      );
    }
    const message =
      update === null
        ? gt`Could not read the context-agent engine's settings.`
        : isUnreachableApp(update)
          ? gt`The context-agent engine did not answer. Check that it is running; this page follows it once it answers.`
          : gt`No context-agent provider has this id any more.`;
    return <Notice tone="danger" message={message} />;
  }

  return (
    <>
      {error ? <Notice message={error} tone="danger" onDismiss={() => setError(null)} /> : null}
      {notice ? <Notice message={notice} onDismiss={() => setNotice(null)} /> : null}
      {props.children({
        target,
        settings: update.settings,
        accounts: isAvailableAccounts(accountsQuery.data) ? accountsQuery.data.accounts : null,
        controls: { run, disabled: pending },
        onNotify: setNotice,
        onError: setError,
      })}
    </>
  );
}

const UNSET = "unset";
const SELECTED_ACCOUNT = "selected";

/** The models the pickers offer: read beside the accounts, which never wait for them. */
export function useContextAgentModelChoices(target: ContextAgentMobileAppValue["target"]) {
  const query = useEnvironmentQuery(contextAgentSettingsEnvironment.modelChoices(target));
  return {
    /** Null until the first answer. */
    modelChoices: query.data,
    /** The accounts and endpoints whose models could not be read. */
    failures: query.data?.failures ?? [],
    retry: query.refresh,
    reading: query.error === null && (query.data?.reading ?? true),
  };
}

export function ContextAgentModelPickerRow(props: {
  readonly target: ContextAgentMobileAppValue["target"];
  readonly title: string;
  readonly description: string;
  readonly unsetLabel: string;
  readonly selection: ContextAgentModelSelection | null;
  readonly accounts: ContextAgentAccounts | null;
  readonly controls: ContextAgentMobileControls;
  readonly divider?: boolean;
  readonly onChange: (
    selection: ContextAgentModelSelection | null,
  ) => ContextAgentEngineSettingsCommand;
}) {
  const gt = useGT();
  const { selection } = props;
  const { modelChoices, reading, failures, retry } = useContextAgentModelChoices(props.target);
  const choices = modelChoices?.choices ?? [];
  const endpoints = props.accounts?.endpoints ?? [];
  const source = selection === null ? null : selectionSource(selection);
  const current =
    source === null
      ? undefined
      : choices.find((choice) => modelChoiceKey(choice) === modelChoiceKey(source));
  const canKeepSelection =
    source !== null &&
    (props.accounts === null || canKeepModelSelection(props.accounts, modelChoices, source));
  const subscription = canKeepSelection
    ? props.accounts?.subscriptions.find(({ provider }) => provider === source.provider)
    : undefined;
  const sourceLabel = source === null ? null : modelLabel(source, current, endpoints);
  const label =
    sourceLabel === null
      ? props.unsetLabel
      : canKeepSelection
        ? sourceLabel
        : gt`${{ model: sourceLabel }} (not available now)`;

  const change = (next: ContextAgentModelSelection | null) => {
    void props.controls.run(props.onChange(next), gt`Could not change the model`);
  };

  const modelActions: MenuAction[] = [
    { id: UNSET, title: props.unsetLabel, state: selection === null ? "on" : "off" },
    ...choices.map((choice): MenuAction => ({
      id: modelChoiceKey(choice),
      title: modelLabel(choice, choice, endpoints),
      state: choice === current ? "on" : "off",
    })),
    ...modelListStateActions({ reading, failures }, endpoints, gt),
  ];

  const accountActions: MenuAction[] =
    subscription !== undefined
      ? [
          {
            id: SELECTED_ACCOUNT,
            title: gt`The account in use`,
            state: selection?.account == null ? "on" : "off",
          },
          ...subscription.accounts.map((account): MenuAction => ({
            id: account.id,
            title: account.label,
            state: selection?.account === account.id ? "on" : "off",
          })),
        ]
      : [];

  const effortActions: MenuAction[] =
    current !== undefined
      ? current.reasoningEfforts.map((effort) => ({
          id: effort,
          title: effort,
          state: selection?.reasoningEffort === effort ? "on" : "off",
        }))
      : [];

  return (
    <View
      className={
        props.divider ? "gap-2 border-t border-border-subtle px-4 py-3" : "gap-2 px-4 py-3"
      }
    >
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {props.title}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {props.description}
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Menu
          title={props.title}
          actions={modelActions}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === READ_MODELS_AGAIN) return retry();
            if (nativeEvent.event === UNSET) {
              if (selection !== null) change(null);
              return;
            }
            const choice = choices.find(
              (candidate) => modelChoiceKey(candidate) === nativeEvent.event,
            );
            if (choice === undefined || choice === current) return;
            change({
              provider: choice.provider,
              account: choice.endpointId,
              model: choice.model,
              reasoningEffort: choice.defaultReasoningEffort,
            });
          }}
        >
          <Chip label={label} trailingIcon="chevron.down" disabled={props.controls.disabled} />
        </Menu>
        {selection !== null && subscription !== undefined && subscription.accounts.length > 0 ? (
          <Menu
            title={gt`${{ title: props.title }}'s account`}
            actions={accountActions}
            onPressAction={({ nativeEvent }) => {
              const account = nativeEvent.event === SELECTED_ACCOUNT ? null : nativeEvent.event;
              if (account !== selection.account) change({ ...selection, account });
            }}
          >
            <Chip
              label={
                subscription.accounts.find(({ id }) => id === selection.account)?.label ??
                gt`The account in use`
              }
              trailingIcon="chevron.down"
              disabled={props.controls.disabled}
            />
          </Menu>
        ) : null}
        {selection !== null &&
        canKeepSelection &&
        current !== undefined &&
        current.reasoningEfforts.length > 1 ? (
          <Menu
            title={gt`${{ title: props.title }}'s reasoning effort`}
            actions={effortActions}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event !== selection.reasoningEffort) {
                change({ ...selection, reasoningEffort: nativeEvent.event });
              }
            }}
          >
            <Chip
              label={selection.reasoningEffort}
              trailingIcon="chevron.down"
              disabled={props.controls.disabled}
            />
          </Menu>
        ) : null}
      </View>
    </View>
  );
}
