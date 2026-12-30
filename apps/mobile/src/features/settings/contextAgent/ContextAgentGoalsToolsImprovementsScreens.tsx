import {
  CLAUDE_IMAGE_CONSENT_LABELS,
  commandFailureMessage,
  concurrencyLabel,
  GOAL_MODEL_ROLES,
  IMPROVEMENT_SOURCE_LABELS,
  improvementGoalPrompt,
  improvementItemCountLabel,
  improvementReadingLabel,
  improvementRepeatLabel,
  improvementsStatusText,
  kagiProblemLabel,
  repositoryName,
  wholeNumber,
} from "@t3tools/client-runtime/context-agent-settings-content";
import {
  ContextAgentEngineSettingsCommand,
  ContextAgentClaudeImageConsent,
  type ContextAgentGoalSettings,
  type ContextAgentImageSettings,
  type ContextAgentImprovementItem,
  type ContextAgentImprovementReport,
  ContextAgentImprovements,
  ContextAgentImprovementScanCommand,
  ContextAgentImprovementScanState,
  ContextAgentKagiSettings,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { T, useGT, useMessages } from "gt-react-native";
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
import {
  type ContextAgentMobileControls,
  ContextAgentMobileSettingsShell,
  ContextAgentModelPickerRow,
  formatMobileTimestamp,
} from "./ContextAgentMobileSettingsShell";

const makeSetConcurrency = ContextAgentEngineSettingsCommand.cases.SetConcurrency.make;
const makeMoveProject = ContextAgentEngineSettingsCommand.cases.MoveProject.make;
const makeSetRoleModel = ContextAgentEngineSettingsCommand.cases.SetRoleModel.make;
const makeSetSkillSelectionModel =
  ContextAgentEngineSettingsCommand.cases.SetSkillSelectionModel.make;
const makeSetImprovementModel = ContextAgentEngineSettingsCommand.cases.SetImprovementModel.make;
const makeSetKagiEnabled = ContextAgentEngineSettingsCommand.cases.SetKagiEnabled.make;
const makeRegisterKagiKey = ContextAgentEngineSettingsCommand.cases.RegisterKagiKey.make;
const makeRemoveKagiKey = ContextAgentEngineSettingsCommand.cases.RemoveKagiKey.make;
const makeSetImageGeneration = ContextAgentEngineSettingsCommand.cases.SetImageGeneration.make;
const makeSetClaudeImageConsent =
  ContextAgentEngineSettingsCommand.cases.SetClaudeImageConsent.make;
const makeStartScan = ContextAgentImprovementScanCommand.cases.Start.make;
const makeStopScan = ContextAgentImprovementScanCommand.cases.Stop.make;

const isKeyRegistered = ContextAgentKagiSettings.guards.KeyRegistered;
const isReadImprovements = ContextAgentImprovements.guards.Read;
const isRunningScan = ContextAgentImprovementScanState.guards.Running;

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
  const m = useMessages();
  const { concurrency, effectiveConcurrency, concurrencyLimit } = goals;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(concurrency ?? effectiveConcurrency);
  const typed = wholeNumber(shown);
  const valid = typed !== null && typed >= 1 && typed <= concurrencyLimit;
  const save = (value: number | null) => {
    void controls
      .run(
        makeSetConcurrency({ concurrency: value }),
        gt`Could not change how many Goal tasks run at once`,
      )
      .then((ok) => {
        if (ok) setDraft(null);
      });
  };
  return (
    <View className="gap-2 px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`Goal tasks at once`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Goal tasks from every Goal together run at most this many at once. Saving applies at once, and running Goal tasks keep going.`}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {m(concurrencyLabel(goals))}
        </Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        <AppTextInput
          className="w-24"
          accessibilityLabel={gt`Goal tasks at once`}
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
  const m = useMessages();
  return (
    <>
      {GOAL_MODEL_ROLES.map(({ role, title, description }) => (
        <ContextAgentModelPickerRow
          target={target}
          key={role}
          divider
          title={m(title)}
          description={m(description)}
          unsetLabel={gt({ context: "the context-agent engine's default model" })`Default model`}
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
      footer={gt`Goal tasks of a project higher up run first. Within a project, the board's thread order decides.`}
    >
      {ordered.length === 0 ? (
        <Text textRole="footnote" className="p-4 text-foreground-muted">
          <T>The context-agent engine has no projects yet.</T>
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
              selection={settings.goals.skillSelectionModel}
              accounts={accounts}
              controls={controls}
              onChange={(selection) => makeSetSkillSelectionModel({ selection })}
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
  const m = useMessages();
  const [key, setKey] = useState("");
  const registered = isKeyRegistered(kagi);
  const problem = kagiProblemLabel(kagi);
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
          problem === null
            ? gt`Models search the web and read pages with Kagi when they need to, in every project. Kagi charges for every call.`
            : m(problem)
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
            {gt`Saved in the context-agent engine's keychain. It is not shown again.`}
          </Text>
          <Button
            size="compact"
            tone="danger"
            label={gt`Remove key`}
            disabled={controls.disabled}
            onPress={() => {
              Dialog.alert(
                gt`Remove Kagi key?`,
                gt`The context-agent engine deletes it from the keychain and turns web search off. To use Kagi again, enter a new key.`,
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
              A key goes only to a context-agent engine on this machine, and only into its keychain.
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
  const m = useMessages();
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
          options={ContextAgentClaudeImageConsent.literals.map((consent) => ({
            value: consent,
            label: m(CLAUDE_IMAGE_CONSENT_LABELS[consent]),
          }))}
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
              unsetLabel={gt({
                context: "the context-agent engine's default model",
              })`Default model`}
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
      const failure = commandFailureMessage(result, m);
      if (failure !== null) setError(`${failureTitle}: ${failure}`);
      query.refresh();
    });
  };

  const improvements = query.data;
  const read = isReadImprovements(improvements) ? improvements : null;
  const running = read !== null && isRunningScan(read.state);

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
            {improvementsStatusText(query, formatMobileTimestamp, m)}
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
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <SettingsSection title={repositoryName(report)} footer={report.repository}>
      <View className="gap-3 px-4 py-3">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Chip size="small" label={m(improvementItemCountLabel(report))} />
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
  const m = useMessages();
  const goalPrompt = improvementGoalPrompt(item);
  return (
    <View className="gap-1 rounded-xl border border-border-subtle bg-subtle p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <Chip size="small" label={m(IMPROVEMENT_SOURCE_LABELS[item.source])} />
        <Text textRole="caption" className="text-foreground-muted">
          {m(improvementRepeatLabel(item))}
        </Text>
      </View>
      <Text textRole="footnote" className="font-t3-medium text-foreground">
        {item.title}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {m(improvementReadingLabel(item))}
      </Text>
      {goalPrompt !== null ? (
        <Button
          size="compact"
          icon="doc.on.doc"
          label={gt`Copy /goal prompt`}
          onPress={() => copyTextWithHaptic(goalPrompt, { target: "goal prompt" })}
        />
      ) : null}
    </View>
  );
}
