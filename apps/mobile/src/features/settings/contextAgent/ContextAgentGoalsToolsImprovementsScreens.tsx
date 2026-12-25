import {
  ContextAgentAppSettingsCommand,
  type ContextAgentClaudeImageConsent,
  type ContextAgentGoalRole,
  type ContextAgentGoalSettings,
  type ContextAgentImageSettings,
  type ContextAgentImprovementFailure,
  type ContextAgentImprovementItem,
  ContextAgentImprovementReading,
  type ContextAgentImprovementReport,
  ContextAgentImprovements,
  ContextAgentImprovementScanCommand,
  ContextAgentImprovementScanState,
  type ContextAgentImprovementSource,
  ContextAgentKagiSettings,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import * as Dialog from "../../../components/ui/Dialog";
import { Notice } from "../../../components/ui/Notice";
import { SecretTextInput } from "../../../components/ui/SecretTextInput";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { commandFailureMessage, wholeNumber } from "./contextAgentModelChoices";
import {
  type ContextAgentMobileControls,
  ContextAgentMobileSettingsShell,
  ContextAgentModelPickerRow,
  formatMobileTimestamp,
} from "./ContextAgentMobileSettingsShell";

type Translate = ReturnType<typeof useGT>;

const makeSetConcurrency = ContextAgentAppSettingsCommand.cases.SetConcurrency.make;
const makeMoveProject = ContextAgentAppSettingsCommand.cases.MoveProject.make;
const makeSetRoleModel = ContextAgentAppSettingsCommand.cases.SetRoleModel.make;
const makeSetSkillRouterModel = ContextAgentAppSettingsCommand.cases.SetSkillRouterModel.make;
const makeSetImprovementModel = ContextAgentAppSettingsCommand.cases.SetImprovementModel.make;
const makeSetKagiEnabled = ContextAgentAppSettingsCommand.cases.SetKagiEnabled.make;
const makeRegisterKagiKey = ContextAgentAppSettingsCommand.cases.RegisterKagiKey.make;
const makeRemoveKagiKey = ContextAgentAppSettingsCommand.cases.RemoveKagiKey.make;
const makeSetImageGeneration = ContextAgentAppSettingsCommand.cases.SetImageGeneration.make;
const makeSetClaudeImageConsent = ContextAgentAppSettingsCommand.cases.SetClaudeImageConsent.make;
const makeStartScan = ContextAgentImprovementScanCommand.cases.Start.make;
const makeStopScan = ContextAgentImprovementScanCommand.cases.Stop.make;

const isKeyRegistered = ContextAgentKagiSettings.guards.KeyRegistered;
const isReadImprovements = ContextAgentImprovements.guards.Read;
const isUnreadableImprovements = ContextAgentImprovements.guards.Unreadable;
const isRunningScan = ContextAgentImprovementScanState.guards.Running;
const isInterpreted = ContextAgentImprovementReading.guards.Interpreted;

export function SettingsContextAgentGoalsRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell title={gt`Goals`}>
      {({ target, settings, accounts, controls }) => (
        <>
          <SettingsSection title={gt`Goals`}>
            <ConcurrencyRow goals={settings.goals} controls={controls} />
            <RoleModelRows
              target={target}
              goals={settings.goals}
              accounts={accounts}
              controls={controls}
            />
          </SettingsSection>
          <ProjectOrderSection goals={settings.goals} controls={controls} />
        </>
      )}
    </ContextAgentMobileSettingsShell>
  );
}

function ConcurrencyRow({
  goals,
  controls,
}: {
  readonly goals: ContextAgentGoalSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const { concurrency, effectiveConcurrency, concurrencyLimit } = goals;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(concurrency ?? effectiveConcurrency);
  const typed = wholeNumber(shown);
  const valid = typed !== null && typed >= 1 && typed <= concurrencyLimit;
  const save = (value: number | null) => {
    void controls
      .run(
        makeSetConcurrency({ concurrency: value }),
        gt`Could not change how many cards run at once`,
      )
      .then((ok) => {
        if (ok) setDraft(null);
      });
  };
  return (
    <View className="gap-2 px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`Cards at once`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Cards from every Goal together run at most this many at once. Saving applies at once, and running cards keep going.`}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {concurrency === null
            ? gt`Now ${{ count: effectiveConcurrency }}, this device's default: half its CPU cores, 1 to 4.`
            : gt`Now ${{ count: effectiveConcurrency }}.`}
        </Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        <AppTextInput
          className="w-24"
          accessibilityLabel={gt`Cards at once`}
          keyboardType="number-pad"
          value={shown}
          editable={!controls.disabled}
          onChangeText={setDraft}
        />
        <Button
          size="compact"
          tone="primary"
          label={gt({ context: "verb" })`Save`}
          disabled={controls.disabled || !valid || typed === concurrency}
          onPress={() => {
            if (valid) save(typed);
          }}
        />
        <Button
          size="compact"
          label={gt`Use default`}
          disabled={controls.disabled || concurrency === null}
          onPress={() => save(null)}
        />
      </View>
    </View>
  );
}

function RoleModelRows({
  target,
  goals,
  accounts,
  controls,
}: {
  readonly goals: ContextAgentGoalSettings;
  readonly target: Parameters<typeof ContextAgentModelPickerRow>[0]["target"];
  readonly accounts: Parameters<typeof ContextAgentModelPickerRow>[0]["accounts"];
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const roles: ReadonlyArray<{
    readonly role: ContextAgentGoalRole;
    readonly title: string;
    readonly description: string;
  }> = [
    {
      role: "planner",
      title: gt`Planner model`,
      description: gt`The model of the thread that holds a Goal and writes its next Plan.`,
    },
    {
      role: "executor",
      title: gt`Executor model`,
      description: gt`The model of the card agent that works on one card in that card's worktree.`,
    },
    {
      role: "verifier",
      title: gt`Verifier model`,
      description: gt`The model that judges finished cards and a Goal's branch before merging, changing nothing.`,
    },
  ];
  return (
    <>
      {roles.map(({ role, title, description }) => (
        <ContextAgentModelPickerRow
          target={target}
          key={role}
          divider
          title={title}
          description={description}
          unsetLabel={gt({ context: "the context-agent app's default model" })`Default model`}
          selection={goals.roleModels[role]}
          accounts={accounts}
          controls={controls}
          onChange={(selection) => makeSetRoleModel({ role, selection })}
        />
      ))}
    </>
  );
}

function ProjectOrderSection({
  goals,
  controls,
}: {
  readonly goals: ContextAgentGoalSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const ordered = goals.projectOrder;
  const move = (projectId: string, before: string | null) => {
    void controls.run(makeMoveProject({ projectId, before }), gt`Could not move the project`);
  };
  return (
    <SettingsSection
      title={gt`Project order`}
      footer={gt`Cards of a project higher up run first. Within a project, the board's thread order decides.`}
    >
      {ordered.length === 0 ? (
        <Text textRole="footnote" className="p-4 text-foreground-muted">
          <T>The context-agent app has no projects yet.</T>
        </Text>
      ) : (
        ordered.map((project, index) => (
          <View
            key={project.id}
            className={
              index > 0
                ? "flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
                : "flex-row items-center gap-3 px-4 py-3"
            }
          >
            <Text textRole="footnote" className="w-5 text-right tabular-nums text-foreground-muted">
              {index + 1}
            </Text>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="text-foreground" numberOfLines={1}>
                {project.name}
              </Text>
              <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
                {project.root}
              </Text>
            </View>
            <View className="flex-row items-center gap-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Move ${{ project: project.name }} up`}
                disabled={controls.disabled || index === 0}
                onPress={() => move(project.id, ordered[index - 1]?.id ?? null)}
                className="size-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
              >
                <SymbolView
                  name="arrow.up"
                  size={16}
                  tintColorClassName={
                    controls.disabled || index === 0 ? "accent-foreground-muted" : "accent-icon"
                  }
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Move ${{ project: project.name }} down`}
                disabled={controls.disabled || index === ordered.length - 1}
                onPress={() => move(project.id, ordered[index + 2]?.id ?? null)}
                className="size-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
              >
                <SymbolView
                  name="arrow.down"
                  size={16}
                  tintColorClassName={
                    controls.disabled || index === ordered.length - 1
                      ? "accent-foreground-muted"
                      : "accent-icon"
                  }
                />
              </Pressable>
            </View>
          </View>
        ))
      )}
    </SettingsSection>
  );
}

export function SettingsContextAgentToolsRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell title={gt`Built-in tools`}>
      {({ target, settings, accounts, controls }) => (
        <>
          <SettingsSection title={gt`Skills`}>
            <ContextAgentModelPickerRow
              target={target}
              title={gt`Skill picker model`}
              description={gt`When a model searches skills, this model keeps only the results that fit the task. It is called once per search, for every project.`}
              unsetLabel={gt({ context: "skill picker model" })`Off`}
              selection={settings.goals.skillRouterModel}
              accounts={accounts}
              controls={controls}
              onChange={(selection) => makeSetSkillRouterModel({ selection })}
            />
          </SettingsSection>
          <KagiSection kagi={settings.kagi} controls={controls} />
          <ImageSection image={settings.image} controls={controls} />
        </>
      )}
    </ContextAgentMobileSettingsShell>
  );
}

function KagiSection({
  kagi,
  controls,
}: {
  readonly kagi: ContextAgentKagiSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const [key, setKey] = useState("");
  const registered = isKeyRegistered(kagi);
  const status = ContextAgentKagiSettings.match(kagi, {
    NoKey: () => gt`Register an API key below to turn it on.`,
    KeychainUnavailable: () =>
      gt`The context-agent app could not read this computer's keychain, so it cannot tell whether a key is saved.`,
    KeyRegistered: () => undefined,
  });
  const saveKey = () => {
    const trimmed = key.trim();
    if (trimmed === "") return;
    void controls
      .run(makeRegisterKagiKey({ key: trimmed }), gt`Could not save the Kagi key`)
      .then((saved) => {
        if (saved) setKey("");
      });
  };
  return (
    <SettingsSection title={gt`Web search`}>
      <SettingsSwitchRow
        label={gt`Kagi web search`}
        subtitle={
          status ??
          gt`Models search the web and read pages with Kagi when they need to, in every project. Kagi charges for every call.`
        }
        value={registered && kagi.enabled}
        disabled={controls.disabled || !registered}
        onValueChange={(enabled) =>
          void controls.run(
            makeSetKagiEnabled({ enabled }),
            enabled ? gt`Could not turn web search on` : gt`Could not turn web search off`,
          )
        }
      />
      {registered ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Saved in the context-agent app's keychain. It is not shown again.`}
          </Text>
          <Button
            size="compact"
            tone="danger"
            label={gt`Remove key`}
            disabled={controls.disabled}
            onPress={() => {
              Dialog.alert(
                gt`Remove Kagi key?`,
                gt`The context-agent app deletes it from the keychain and turns web search off. To use Kagi again, enter a new key.`,
                [
                  { text: gt`Cancel`, style: "cancel" },
                  {
                    text: gt`Remove key`,
                    style: "destructive",
                    onPress: () =>
                      void controls.run(makeRemoveKagiKey({}), gt`Could not remove the Kagi key`),
                  },
                ],
              );
            }}
          />
        </View>
      ) : (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            <T>
              A key goes only to a context-agent app on this machine, and only into its keychain.
              Saving it does not turn search on.
            </T>
          </Text>
          <SecretTextInput
            accessibilityLabel={gt`Kagi API key`}
            placeholder={gt`Key from kagi.com/api/keys`}
            value={key}
            editable={!controls.disabled}
            onChangeText={setKey}
            onSubmitEditing={saveKey}
          />
          <Button
            size="compact"
            tone="primary"
            label={gt({ context: "verb" })`Save`}
            disabled={controls.disabled || key.trim() === ""}
            onPress={saveKey}
          />
        </View>
      )}
    </SettingsSection>
  );
}

function ImageSection({
  image,
  controls,
}: {
  readonly image: ContextAgentImageSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const options: ReadonlyArray<{
    readonly value: ContextAgentClaudeImageConsent;
    readonly label: string;
  }> = [
    { value: "disabled", label: gt({ context: "images in Claude conversations" })`Off` },
    { value: "ask", label: gt`Ask each time` },
    { value: "always", label: gt`Always allow` },
  ];
  return (
    <SettingsSection title={gt`Image generation`}>
      <SettingsSwitchRow
        label={gt`Image generation`}
        subtitle={gt`The /image command makes an image with OpenAI from what you write after it, and asks before each one.`}
        value={image.enabled}
        disabled={controls.disabled}
        onValueChange={(enabled) =>
          void controls.run(
            makeSetImageGeneration({ enabled }),
            enabled
              ? gt`Could not turn image generation on`
              : gt`Could not turn image generation off`,
          )
        }
      />
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <View className="gap-0.5">
          <Text textRole="body" className="text-foreground">
            {gt`Images in Claude conversations`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {image.enabled
              ? gt`Claude does not make images, so an image asked for in a Claude conversation sends its prompt to OpenAI.`
              : gt`Turn image generation on first.`}
          </Text>
        </View>
        <SegmentedControl
          options={options}
          selected={image.claudeConsent}
          onSelect={(consent) => {
            if (!image.enabled || controls.disabled || consent === image.claudeConsent) return;
            void controls.run(
              makeSetClaudeImageConsent({ consent }),
              gt`Could not change images in Claude conversations`,
            );
          }}
        />
      </View>
    </SettingsSection>
  );
}

const scanFailureText = (failure: ContextAgentImprovementFailure, gt: Translate) =>
  ({
    storage: gt`The context-agent app could not read the projects' history.`,
    report: gt`The context-agent app could not write or read the improvement documents.`,
    embedding: gt`The embedding model could not group similar corrections. Check the embedding settings under Memory search.`,
    modelUnavailable: gt`No model can read the items. Choose an improvement scan model above, check that its provider is signed in, and try again.`,
    modelUnreachable: gt`The model server did not answer, so the scan stopped. Check the connection to it and try again.`,
    internal: gt`Something went wrong while scanning. Try again.`,
    other: gt`The scan stopped short. Try again.`,
  })[failure];

const sourceText = (source: ContextAgentImprovementSource, gt: Translate) =>
  ({
    correction: gt`Repeated correction`,
    toolFailure: gt`Repeated tool failure`,
    cardFailure: gt`Board card failure`,
  })[source];

export function SettingsContextAgentImprovementsRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell title={gt`Improvements`}>
      {({ target, settings, accounts, controls }) => (
        <>
          <SettingsSection title={gt`Improvements`}>
            <ContextAgentModelPickerRow
              target={target}
              title={gt`Improvement scan model`}
              description={gt`The model that reads a project and proposes improvements to it.`}
              unsetLabel={gt({ context: "the context-agent app's default model" })`Default model`}
              selection={settings.goals.improvementModel}
              accounts={accounts}
              controls={controls}
              onChange={(selection) => makeSetImprovementModel({ selection })}
            />
          </SettingsSection>
          <ImprovementScanSection target={target} />
        </>
      )}
    </ContextAgentMobileSettingsShell>
  );
}

function ImprovementScanSection({
  target,
}: {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly instanceId: ProviderInstanceId };
  };
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(contextAgentSettingsEnvironment.improvements(target));
  const send = useAtomCommand(contextAgentSettingsEnvironment.improvementScan, {
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendScan = (command: ContextAgentImprovementScanCommand, failureTitle: string) => {
    setPending(true);
    setError(null);
    void send({ ...target, input: { ...target.input, command } }).then((result) => {
      setPending(false);
      const failure = commandFailureMessage(result, failureTitle, m);
      if (failure !== null) setError(`${failureTitle}: ${failure}`);
      query.refresh();
    });
  };

  const improvements = query.data;
  const read = isReadImprovements(improvements) ? improvements : null;
  const running = read !== null && isRunningScan(read.state);
  const stateLine =
    read === null
      ? null
      : ContextAgentImprovementScanState.match(read.state, {
          Idle: () => null,
          Running: ({ repositories, items }) =>
            repositories.total === 0
              ? gt`Gathering corrections and failures from the history…`
              : gt`Scanning: ${{ repositoriesDone: repositories.done.toLocaleString() }} of ${{ repositoriesTotal: repositories.total.toLocaleString() }} repositories, ${{ itemsDone: items.done.toLocaleString() }} of ${{ itemsTotal: items.total.toLocaleString() }} items read.`,
          Failed: ({ failure }) => scanFailureText(failure, gt),
          Stopped: () =>
            read.scan !== null
              ? gt`The scan was stopped. The previous result stays.`
              : gt`The scan was stopped.`,
        });
  const status =
    improvements === null
      ? query.error === null
        ? gt`Reading the improvements…`
        : gt`Could not read the context-agent app's improvements.`
      : isUnreadableImprovements(improvements)
        ? improvements.failure === "other"
          ? gt`The context-agent app could not read its improvements.`
          : scanFailureText(improvements.failure, gt)
        : [
            stateLine,
            improvements.scan === null
              ? gt`No scan has run yet.`
              : gt`These are the results of the scan at ${{ time: formatMobileTimestamp(improvements.scan.generatedAt) }}.`,
            improvements.scan?.reports.length === 0
              ? gt`None of the open projects is a git repository.`
              : null,
          ]
            .filter((line) => line !== null)
            .join(" ");

  return (
    <>
      {error ? <Notice tone="danger" message={error} onDismiss={() => setError(null)} /> : null}
      <SettingsSection title={gt`Improvement scan`}>
        <View className="gap-2 px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            <T>
              Finds corrections and failures repeated in the open projects over 90 days and writes
              each repository a work specification to fix them.
            </T>
          </Text>
          <Text
            textRole="caption"
            className="text-foreground-muted"
            accessibilityLiveRegion="polite"
          >
            {status}
          </Text>
          {running ? (
            <Button
              size="compact"
              label={gt({ context: "stop the improvement scan" })`Stop`}
              disabled={pending}
              onPress={() => sendScan(makeStopScan({}), gt`Could not stop the scan`)}
            />
          ) : (
            <Button
              size="compact"
              tone="primary"
              label={
                read?.scan === null || read === null
                  ? gt`Find improvements`
                  : gt({ context: "run the improvement scan again" })`Find again`
              }
              disabled={pending || improvements === null}
              onPress={() => sendScan(makeStartScan({}), gt`Could not start the scan`)}
            />
          )}
        </View>
      </SettingsSection>
      {read?.scan?.reports.map((report) => (
        <ReportCard key={report.repository} report={report} />
      ))}
    </>
  );
}

function ReportCard({ report }: { readonly report: ContextAgentImprovementReport }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const name =
    report.repository.split(/[/\\]/u).findLast((segment) => segment !== "") ?? report.repository;

  return (
    <SettingsSection title={name} footer={report.repository}>
      <View className="gap-3 px-4 py-3">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Chip
            size="small"
            label={gt`${plural(
              { count: report.items.length },
              {
                one: part`${{ count: report.items.length }} item`,
                other: part`${{ count: report.items.length }} items`,
              },
            )}`}
          />
          <Button
            size="compact"
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={copied ? gt`Copied` : gt`Copy document`}
            onPress={() => {
              copyTextWithHaptic(report.markdown, { target: "improvement report" });
              setCopied(true);
            }}
          />
        </View>
        {report.items.length === 0 ? (
          <Text textRole="footnote" className="text-foreground-muted">
            <T>No correction or failure repeated, so there is nothing to fix.</T>
          </Text>
        ) : (
          report.items.map((item) => <ImprovementItemRow key={item.id} item={item} />)
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((current) => !current)}
          className="flex-row items-center gap-1.5 py-1 active:opacity-70"
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-foreground-muted"
          />
          <Text textRole="footnote" className="text-foreground-muted">
            <T>Show the work specification</T>
          </Text>
        </Pressable>
        {expanded ? (
          <View className="gap-1.5 rounded-xl border border-border-subtle bg-subtle p-3">
            <Text selectable textRole="caption" className="font-mono text-foreground-muted">
              {report.file}
            </Text>
            <Text selectable textRole="caption" className="font-mono text-foreground">
              {report.markdown}
            </Text>
          </View>
        ) : null}
      </View>
    </SettingsSection>
  );
}

function ImprovementItemRow({ item }: { readonly item: ContextAgentImprovementItem }) {
  const gt = useGT();
  const reading = isInterpreted(item.reading) ? item.reading : null;
  const change = reading?.change?.trim() ?? "";
  return (
    <View className="gap-1 rounded-xl border border-border-subtle bg-subtle p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <Chip size="small" label={sourceText(item.source, gt)} />
        <Text textRole="caption" className="text-foreground-muted">
          {gt`${plural(
            { count: item.count },
            {
              one: part`${{ count: item.count }} time`,
              other: part`${{ count: item.count }} times`,
            },
          )}`}
        </Text>
      </View>
      <Text textRole="footnote" className="font-t3-medium text-foreground">
        {item.title}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {reading !== null
          ? gt`Guidance: ${{ rule: reading.rule }}`
          : gt`The model could not read this item. Check its evidence in the document.`}
      </Text>
      {change.length > 0 ? (
        <Button
          size="compact"
          icon="doc.on.doc"
          label={gt`Copy /goal prompt`}
          onPress={() => copyTextWithHaptic(`/goal ${change}`, { target: "goal prompt" })}
        />
      ) : null}
    </View>
  );
}
