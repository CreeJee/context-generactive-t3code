import {
  EMBEDDING_MODE_LABELS,
  embeddingStatusText,
  failedInterpretationsLabel,
  IMPORT_SOURCE_NAMES,
  importedSourceText,
  importFailureText,
  importStatusText,
  conversationImportHealthLabel,
  isStoppedConversationImportHealth,
  memoryRepairLabel,
  modelDownloadContent,
  SUMMARY_START_LIMIT,
  unplacedFolderText,
  webGpuCheckText,
} from "@t3tools/client-runtime/context-agent-memory";
import { wholeNumber } from "@t3tools/client-runtime/context-agent-settings-content";
import {
  ContextAgentEngineSettingsCommand,
  ContextAgentEmbeddingMode,
  type ContextAgentEmbeddingSettings,
  ContextAgentImportActivity,
  type ContextAgentImportSettings,
  type ContextAgentMemoryRepair,
  ContextAgentModelDownload,
  ContextAgentWebGpuCheck,
} from "@t3tools/contracts/contextAgentSettings";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Progress } from "../../../components/ui/Progress";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { ContextAgentMobileMemoryBrowser } from "./ContextAgentMobileMemoryBrowser";
import {
  type ContextAgentMobileControls,
  ContextAgentMobileSettingsShell,
  formatMobileTimestamp,
} from "./ContextAgentMobileSettingsShell";

const makeSetSummaryStart = ContextAgentEngineSettingsCommand.cases.SetSummaryStart.make;
const makeSetCrossProjectMemorySearch =
  ContextAgentEngineSettingsCommand.cases.SetCrossProjectMemorySearch.make;
const makeSetProjectFoundByOthers =
  ContextAgentEngineSettingsCommand.cases.SetProjectFoundByOthers.make;
const makeSetEmbeddingMode = ContextAgentEngineSettingsCommand.cases.SetEmbeddingMode.make;
const makeCheckWebGpu = ContextAgentEngineSettingsCommand.cases.CheckWebGpu.make;
const makeRetryModelDownload = ContextAgentEngineSettingsCommand.cases.RetryModelDownload.make;
const makeRetryInterpretation = ContextAgentEngineSettingsCommand.cases.RetryInterpretation.make;
const makeRunImport = ContextAgentEngineSettingsCommand.cases.RunImport.make;
const makeSetConversationImportEnabled =
  ContextAgentEngineSettingsCommand.cases.SetConversationImportEnabled.make;
const makeRestartConversationImport =
  ContextAgentEngineSettingsCommand.cases.RestartConversationImport.make;
const makeSetImportInterpret = ContextAgentEngineSettingsCommand.cases.SetImportInterpret.make;

const isCheckingWebGpu = ContextAgentWebGpuCheck.guards.Checking;
const isFailedDownload = ContextAgentModelDownload.guards.Failed;
const isRunningImport = ContextAgentImportActivity.guards.Running;

export function SettingsContextAgentMemoryRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell
      title={gt({ context: "what the context-agent engine remembers of conversations" })`Memory`}
    >
      {({ target, settings, controls, onError }) => (
        <>
          <SettingsSection
            title={gt({
              context: "what the context-agent engine remembers of conversations",
            })`Memory`}
          >
            <SummaryStartRow
              percent={settings.conversation.summaryStartPercent}
              controls={controls}
            />
            <SettingsSwitchRow
              label={gt`Search across projects`}
              subtitle={gt`Memory search also finds other projects' conversations, except projects kept out of it.`}
              value={settings.recall.crossProjectMemorySearch}
              disabled={controls.disabled}
              onValueChange={(enabled) =>
                void controls.run(
                  makeSetCrossProjectMemorySearch({ enabled }),
                  gt`Could not change where memory search looks`,
                )
              }
            />
          </SettingsSection>

          <SettingsSection
            title={gt`Projects found by other projects`}
            footer={gt`A project turned off here stays out of other projects' memory search. Its own conversations still find it.`}
          >
            {settings.recall.projects.length === 0 ? (
              <Text textRole="footnote" className="p-4 text-foreground-muted">
                <T>The context-agent engine has no projects yet.</T>
              </Text>
            ) : (
              settings.recall.projects.map((project, index) => (
                <View
                  key={project.id}
                  className={index > 0 ? "border-t border-border-subtle" : undefined}
                >
                  <SettingsSwitchRow
                    label={project.name}
                    subtitle={project.root}
                    value={project.foundByOtherProjects}
                    disabled={controls.disabled}
                    onValueChange={(found) =>
                      void controls.run(
                        makeSetProjectFoundByOthers({ projectId: project.id, found }),
                        gt`Could not change whether other projects find this project`,
                      )
                    }
                  />
                </View>
              ))
            )}
          </SettingsSection>

          <SettingsSection title={gt`Memory search`}>
            <EmbeddingModeRow embedding={settings.embedding} controls={controls} />
            <WebGpuRow embedding={settings.embedding} controls={controls} />
            {settings.modelDownloads.map((download) => (
              <ModelDownloadRow key={download.purpose} download={download} controls={controls} />
            ))}
            <MemoryRepairRow repair={settings.embedding.repair} />
            {settings.interpretation.failed > 0 ? (
              <FailedInterpretationsRow
                failed={settings.interpretation.failed}
                controls={controls}
              />
            ) : null}
          </SettingsSection>

          <ImportsSection imports={settings.imports} controls={controls} />

          <ContextAgentMobileMemoryBrowser
            environmentId={target.environmentId}
            instanceId={target.input.instanceId}
            settings={settings}
            onError={onError}
          />
        </>
      )}
    </ContextAgentMobileSettingsShell>
  );
}

function SummaryStartRow({
  percent,
  controls,
}: {
  readonly percent: number;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(percent);
  const typed = wholeNumber(shown);
  const valid = typed !== null && typed <= SUMMARY_START_LIMIT;
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`Summary start`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Messages go to the model as written until its context is this full, in percent. 0 summarizes from the start; 50 is the most.`}
        </Text>
      </View>
      <View className="flex-row items-center gap-2">
        <AppTextInput
          className="w-24"
          accessibilityLabel={gt`Summary start, in percent of the context`}
          keyboardType="number-pad"
          value={shown}
          editable={!controls.disabled}
          onChangeText={setDraft}
        />
        <Button
          size="compact"
          tone="primary"
          label={gt({ context: "verb" })`Save`}
          disabled={controls.disabled || !valid || typed === percent}
          onPress={() => {
            if (!valid) return;
            void controls
              .run(
                makeSetSummaryStart({ percent: typed }),
                gt`Could not change when summaries start`,
              )
              .then((saved) => {
                if (saved) setDraft(null);
              });
          }}
        />
      </View>
    </View>
  );
}

function EmbeddingModeRow({
  embedding,
  controls,
}: {
  readonly embedding: ContextAgentEmbeddingSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const m = useMessages();
  const status = embeddingStatusText(embedding, m);

  return (
    <View className="gap-2 px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`Embedding device`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Memory search finds statements by meaning with vectors. A change applies when the app next starts.`}
        </Text>
        {status !== null ? (
          <Text textRole="caption" className="text-foreground-muted">
            {status}
          </Text>
        ) : null}
      </View>
      <SegmentedControl
        options={ContextAgentEmbeddingMode.literals.map((mode) => ({
          value: mode,
          label: m(EMBEDDING_MODE_LABELS[mode]),
        }))}
        selected={embedding.mode}
        onSelect={(mode) => {
          if (controls.disabled || mode === embedding.mode) return;
          void controls.run(
            makeSetEmbeddingMode({ mode }),
            gt`Could not change where embedding runs`,
          );
        }}
      />
    </View>
  );
}

function WebGpuRow({
  embedding,
  controls,
}: {
  readonly embedding: ContextAgentEmbeddingSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const m = useMessages();
  const checking = isCheckingWebGpu(embedding.webGpu);
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`WebGPU check`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {webGpuCheckText(embedding.webGpu, formatMobileTimestamp, m)}
        </Text>
      </View>
      <Button
        size="compact"
        loading={checking}
        disabled={controls.disabled || checking}
        label={gt({ context: "check whether WebGPU works" })`Check again`}
        onPress={() => void controls.run(makeCheckWebGpu({}), gt`Could not check WebGPU`)}
      />
    </View>
  );
}

function ModelDownloadRow({
  download,
  controls,
}: {
  readonly download: ContextAgentModelDownload;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const m = useMessages();
  const { title, description, status, fraction } = modelDownloadContent(download, formatBytes, m);
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {title}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {status === null ? description : `${description} · ${status}`}
      </Text>
      {isFailedDownload(download) ? (
        <Button
          size="compact"
          label={gt`Try again`}
          disabled={controls.disabled}
          onPress={() =>
            void controls.run(
              makeRetryModelDownload({ purpose: download.purpose }),
              gt`Could not download the model again`,
            )
          }
        />
      ) : (
        <Progress label={title} value={fraction ?? undefined} />
      )}
    </View>
  );
}

function MemoryRepairRow({ repair }: { readonly repair: ContextAgentMemoryRepair }) {
  const gt = useGT();
  const m = useMessages();
  const label = memoryRepairLabel(repair);
  if (label === null) return null;
  return (
    <View className="gap-0.5 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {gt`Memory edge check`}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {m(label)}
      </Text>
    </View>
  );
}

function FailedInterpretationsRow({
  failed,
  controls,
}: {
  readonly failed: number;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {m(failedInterpretationsLabel(failed))}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {gt`The model could not give these statements topics and corrections. Trying again interprets a few after each answer.`}
      </Text>
      <Button
        size="compact"
        label={gt`Try again`}
        disabled={controls.disabled}
        onPress={() =>
          void controls.run(
            makeRetryInterpretation({}),
            gt`Could not interpret the statements again`,
          )
        }
      />
    </View>
  );
}

function ImportsSection({
  imports,
  controls,
}: {
  readonly imports: ContextAgentImportSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const m = useMessages();
  const reading = isRunningImport(imports.activity);
  const status = importStatusText(imports, formatMobileTimestamp, m);
  const watch = imports.watching ? imports.health : null;

  return (
    <SettingsSection title={gt`Conversation imports`}>
      <View className="gap-2 px-4 py-3">
        <Text textRole="footnote" className="text-foreground-muted">
          <T>
            Brings the conversations Claude Code and Codex CLI left on this computer into memory,
            tool calls and results included.
          </T>
        </Text>
        {status !== null ? (
          <Text textRole="caption" className="text-foreground-muted">
            {status}
          </Text>
        ) : null}
        <Button
          size="compact"
          tone="primary"
          loading={reading}
          disabled={controls.disabled || reading}
          label={reading ? gt`Importing` : gt`Import now`}
          onPress={() => void controls.run(makeRunImport({}), gt`Could not start the import`)}
        />
      </View>

      <View className="border-t border-border-subtle">
        <SettingsSwitchRow
          label={gt`Watch for new conversations`}
          subtitle={
            watch === null
              ? gt`Reads new conversations every five minutes.`
              : m(conversationImportHealthLabel(watch))
          }
          value={imports.watching}
          disabled={controls.disabled}
          onValueChange={(enabled) =>
            void controls.run(
              makeSetConversationImportEnabled({ enabled }),
              gt`Could not change the import`,
            )
          }
        />
      </View>

      {watch !== null && isStoppedConversationImportHealth(watch) ? (
        <View className="px-4 pb-3">
          <Button
            size="compact"
            label={gt({ context: "restart the import that runs every five minutes" })`Restart`}
            disabled={controls.disabled}
            onPress={() =>
              void controls.run(makeRestartConversationImport({}), gt`Could not restart the import`)
            }
          />
        </View>
      ) : null}

      <View className="border-t border-border-subtle">
        <SettingsSwitchRow
          label={gt`Interpret imported conversations`}
          subtitle={gt`Gives them topics and sorts out corrections and retractions.`}
          value={imports.interpret}
          disabled={controls.disabled}
          onValueChange={(interpret) =>
            void controls.run(
              makeSetImportInterpret({ interpret }),
              gt`Could not change the import`,
            )
          }
        />
      </View>

      {imports.sources.map((source) => (
        <View key={source.source} className="gap-0.5 border-t border-border-subtle px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {IMPORT_SOURCE_NAMES[source.source]}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {importedSourceText(source, m)}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {source.root}
          </Text>
        </View>
      ))}

      {imports.unplaced.length > 0 ? (
        <View className="gap-1.5 border-t border-border-subtle px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {gt`Folders not imported`}
          </Text>
          {imports.unplaced.map((folder) => (
            <Text
              key={`${folder.folder}:${folder.reason}`}
              textRole="caption"
              className="text-foreground-muted"
            >
              {folder.folder} · {unplacedFolderText(folder, m)}
            </Text>
          ))}
        </View>
      ) : null}

      {imports.failures.length > 0 ? (
        <View className="gap-1.5 border-t border-border-subtle px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {gt`Conversations not read`}
          </Text>
          {imports.failures.map((failure) => (
            <Text key={failure.path} textRole="caption" className="text-foreground-muted">
              {failure.path} · {importFailureText(failure, m)}
            </Text>
          ))}
        </View>
      ) : null}
    </SettingsSection>
  );
}
