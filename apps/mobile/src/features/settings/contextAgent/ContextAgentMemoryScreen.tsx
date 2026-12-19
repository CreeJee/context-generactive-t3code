import {
  ContextAgentAppSettingsCommand,
  type ContextAgentEmbeddingMode,
  ContextAgentEmbeddingRunner,
  type ContextAgentEmbeddingSettings,
  ContextAgentImportActivity,
  type ContextAgentImportFailureReason,
  type ContextAgentImportSettings,
  type ContextAgentImportSource,
  ContextAgentImportWatch,
  type ContextAgentMemoryRepair,
  ContextAgentModelDownload,
  type ContextAgentModelPurpose,
  type ContextAgentUnplacedReason,
  ContextAgentWebGpuCheck,
  type ContextAgentWebGpuFailure,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { part, plural, T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Progress } from "../../../components/ui/Progress";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { wholeNumber } from "./contextAgentModelChoices";
import {
  type ContextAgentMobileControls,
  ContextAgentMobileSettingsShell,
  formatMobileTimestamp,
} from "./ContextAgentMobileSettingsShell";

type Translate = ReturnType<typeof useGT>;

const SUMMARY_START_LIMIT = 50;

const makeSetSummaryStart = ContextAgentAppSettingsCommand.cases.SetSummaryStart.make;
const makeSetCrossProjectRecall = ContextAgentAppSettingsCommand.cases.SetCrossProjectRecall.make;
const makeSetProjectFoundByOthers =
  ContextAgentAppSettingsCommand.cases.SetProjectFoundByOthers.make;
const makeSetEmbeddingMode = ContextAgentAppSettingsCommand.cases.SetEmbeddingMode.make;
const makeCheckWebGpu = ContextAgentAppSettingsCommand.cases.CheckWebGpu.make;
const makeRetryModelDownload = ContextAgentAppSettingsCommand.cases.RetryModelDownload.make;
const makeRetryInterpretation = ContextAgentAppSettingsCommand.cases.RetryInterpretation.make;
const makeRunImport = ContextAgentAppSettingsCommand.cases.RunImport.make;
const makeSetImportWatch = ContextAgentAppSettingsCommand.cases.SetImportWatch.make;
const makeRestartImportWatch = ContextAgentAppSettingsCommand.cases.RestartImportWatch.make;
const makeSetImportInterpret = ContextAgentAppSettingsCommand.cases.SetImportInterpret.make;

const isLocalRunner = ContextAgentEmbeddingRunner.guards.Local;
const isOtherRunner = ContextAgentEmbeddingRunner.guards.Other;
const isCheckingWebGpu = ContextAgentWebGpuCheck.guards.Checking;
const isFailedDownload = ContextAgentModelDownload.guards.Failed;
const isRunningImport = ContextAgentImportActivity.guards.Running;
const isCrashedImport = ContextAgentImportActivity.guards.Crashed;
const isStalledWatch = ContextAgentImportWatch.isAnyOf(["Exhausted", "Defected"]);

export function SettingsContextAgentMemoryRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell
      title={gt({ context: "what the context-agent app remembers of conversations" })`Memory`}
    >
      {({ settings, controls }) => (
        <>
          <SettingsSection
            title={gt({ context: "what the context-agent app remembers of conversations" })`Memory`}
          >
            <SettingsRow
              icon="doc.text"
              label={gt`Wiki & knowledge`}
              value={gt`Inspect LLM wiki domain rules, background knowledge, ADRs, PM questions, and memory evidence.`}
              valuePosition="below"
              target="SettingsContextAgentKnowledge"
            />
            <SummaryStartRow
              percent={settings.conversation.summaryStartPercent}
              controls={controls}
            />
            <SettingsSwitchRow
              label={gt`Search across projects`}
              subtitle={gt`Memory search also finds other projects' conversations, except projects kept out of it.`}
              value={settings.recall.crossProjectRecall}
              disabled={controls.disabled}
              onValueChange={(enabled) =>
                void controls.run(
                  makeSetCrossProjectRecall({ enabled }),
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
                <T>The context-agent app has no projects yet.</T>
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
          {gt`Turns go to the model as written until its context is this full, in percent. 0 summarizes from the start; 50 is the most.`}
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

const runnerText = (embedding: ContextAgentEmbeddingSettings, gt: Translate) => {
  const { runner } = embedding;
  if (isOtherRunner(runner)) return null;
  if (runner.device === null) {
    return gt`${{ mode: runner.mode.toUpperCase() }} mode, not loaded yet. The model loads with the first statement it embeds.`;
  }
  if (runner.mode === "cpu") return gt`Running on the CPU.`;
  return runner.device === "webgpu"
    ? gt`Running on the GPU through WebGPU.`
    : gt`GPU mode, running on the CPU: WebGPU is missing, so the GPU model makes the same vectors more slowly.`;
};

function EmbeddingModeRow({
  embedding,
  controls,
}: {
  readonly embedding: ContextAgentEmbeddingSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const options: ReadonlyArray<{
    readonly value: ContextAgentEmbeddingMode;
    readonly label: string;
  }> = [
    { value: "auto", label: gt({ context: "where embedding runs" })`Automatic` },
    { value: "cpu", label: "CPU" },
    { value: "gpu", label: gt`GPU (faster)` },
  ];
  const restarts = isLocalRunner(embedding.runner) && embedding.runner.mode !== embedding.nextMode;
  const status = [
    runnerText(embedding, gt),
    restarts
      ? gt`After the app restarts it runs in ${{ mode: embedding.nextMode.toUpperCase() }} mode.`
      : null,
    embedding.unindexed > 0
      ? gt`${plural(
          { count: embedding.unindexed },
          {
            one: part`${{ count: embedding.unindexed }} statement has no vector yet.`,
            other: part`${{ count: embedding.unindexed }} statements have no vector yet.`,
          },
        )}`
      : null,
  ].filter((line) => line !== null);

  return (
    <View className="gap-2 px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`Embedding device`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Memory search finds statements by meaning with vectors. A change applies when the app next starts.`}
        </Text>
        {status.length > 0 ? (
          <Text textRole="caption" className="text-foreground-muted">
            {status.join(" ")}
          </Text>
        ) : null}
      </View>
      <SegmentedControl
        options={options}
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

const webGpuFailureText = (failure: ContextAgentWebGpuFailure, gt: Translate) =>
  ({
    noDevice: gt`No WebGPU device was found.`,
    workerLoadFailed: gt`The embedding worker could not load the model.`,
    workerRunFailed: gt`The embedding worker could not embed a test statement.`,
    workerLost: gt`The embedding worker ended without answering.`,
    testFailed: gt`The test embedding failed.`,
    other: gt`Something went wrong while checking.`,
  })[failure];

function WebGpuRow({
  embedding,
  controls,
}: {
  readonly embedding: ContextAgentEmbeddingSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const check = embedding.webGpu;
  const checking = isCheckingWebGpu(check);
  const description = ContextAgentWebGpuCheck.match(check, {
    Unchecked: () => gt`Not checked yet.`,
    Checking: () => gt`Checking. The first check downloads the GPU model, about 570 MB.`,
    Available: ({ checkedAt }) =>
      gt`Available, checked ${{ time: formatMobileTimestamp(checkedAt) }}.`,
    Unavailable: ({ checkedAt, failure }) =>
      gt`Unavailable, checked ${{ time: formatMobileTimestamp(checkedAt) }}. ${{ reason: webGpuFailureText(failure, gt) }}`,
  });
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <View className="gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`WebGPU check`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {description}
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

const purposeName = (purpose: ContextAgentModelPurpose, gt: Translate) =>
  ({
    embedding: gt`Embedding model`,
    rerank: gt`Search result ranking model`,
    gpuCheck: gt`Embedding model for the WebGPU check`,
  })[purpose];

function ModelDownloadRow({
  download,
  controls,
}: {
  readonly download: ContextAgentModelDownload;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const title = purposeName(download.purpose, gt);
  if (isFailedDownload(download)) {
    return (
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text textRole="body" className="text-foreground">
          {title}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Could not download ${{ model: download.model }}. Check the network and try again.`}
        </Text>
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
      </View>
    );
  }
  const { loadedBytes, totalBytes } = download;
  const amount =
    totalBytes === 0
      ? gt`Finding the download size`
      : loadedBytes >= totalBytes
        ? gt`Downloaded; loading the model`
        : gt`${{ loaded: formatBytes(loadedBytes) }} of ${{ total: formatBytes(totalBytes) }} (${{ percent: Math.round((loadedBytes / totalBytes) * 100) }}%)`;
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {title}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {gt`Downloading ${{ model: download.model }}`} · {amount}
      </Text>
      <Progress
        label={title}
        value={totalBytes === 0 ? undefined : Math.min(1, loadedBytes / totalBytes)}
      />
    </View>
  );
}

function MemoryRepairRow({ repair }: { readonly repair: ContextAgentMemoryRepair }) {
  const gt = useGT();
  const fixed = repair.repairedEdges + repair.suppressedEdges + repair.retiredTopics;
  const status =
    repair.status === "pending"
      ? gt`The app checks the stored memory soon.`
      : repair.status === "running"
        ? gt`Checking the stored memory.`
        : repair.status === "failed"
          ? gt`The check failed: ${{ error: repair.error ?? "" }}`
          : fixed > 0
            ? gt`Fixed ${{ repaired: repair.repairedEdges }} evidence links and ${{ suppressed: repair.suppressedEdges }} meaning links, and retired ${{ retired: repair.retiredTopics }} stray topics.`
            : null;
  if (status === null) return null;
  return (
    <View className="gap-0.5 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {gt`Memory link check`}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {status}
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
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {gt`${plural(
          { count: failed },
          {
            one: part`${{ count: failed }} statement not interpreted`,
            other: part`${{ count: failed }} statements not interpreted`,
          },
        )}`}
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

const sourceName = (source: ContextAgentImportSource) =>
  ({ claudeCode: "Claude Code", codex: "Codex CLI" })[source];

const unplacedText = (reason: ContextAgentUnplacedReason, gt: Translate) =>
  ({
    missing: gt`The folder is gone.`,
    notFolder: gt`It is not a folder.`,
    overlapsAppStorage: gt`This app's storage folder is inside it, or it is inside that folder.`,
    unknownConversation: gt`Which conversation it holds is unknown.`,
    noProject: gt`No project was found for it.`,
    other: gt`It cannot be a project.`,
  })[reason];

const importFailureText = (reason: ContextAgentImportFailureReason, gt: Translate) =>
  ({
    unreadable: gt`The file could not be read.`,
    notFound: gt`The file was not found.`,
    permissionDenied: gt`There is no permission to read the file.`,
    badFormat: gt`The conversation's format could not be read.`,
    decompressFailed: gt`The compressed conversation could not be unpacked.`,
    storeFailed: gt`Memory storage could not be written.`,
    unexpected: gt`An unexpected error happened.`,
    interrupted: gt`The import was interrupted.`,
    other: gt`It could not be imported.`,
  })[reason];

function ImportsSection({
  imports,
  controls,
}: {
  readonly imports: ContextAgentImportSettings;
  readonly controls: ContextAgentMobileControls;
}) {
  const gt = useGT();
  const reading = isRunningImport(imports.activity);
  const stalled = imports.watch !== null && isStalledWatch(imports.watch);
  const activity = imports.activity;
  const activityLine =
    activity === null
      ? null
      : isCrashedImport(activity)
        ? gt`The import stopped partway at ${{ time: formatMobileTimestamp(activity.finishedAt) }}.`
        : isRunningImport(activity)
          ? gt`Reading conversations: ${{ checked: activity.checked.toLocaleString() }} of ${{ total: activity.total.toLocaleString() }} checked, ${{ written: activity.written.toLocaleString() }} memory nodes added.`
          : gt`At ${{ time: formatMobileTimestamp(activity.finishedAt) }}, checked ${{ checked: activity.checked.toLocaleString() }} conversations and added ${{ written: activity.written.toLocaleString() }} memory nodes.`;
  const watchStatus =
    imports.watching && imports.watch !== null
      ? ContextAgentImportWatch.match(imports.watch, {
          Healthy: () => gt`Watching.`,
          Retrying: ({ attempt, of }) => gt`Retrying, ${{ attempt }} of ${{ of }}.`,
          Exhausted: () =>
            gt`Stopped retrying after repeated failures. Restart it after fixing the cause.`,
          Defected: () => gt`Stopped by a fault.`,
        })
      : undefined;

  return (
    <SettingsSection title={gt`Conversation imports`}>
      <View className="gap-2 px-4 py-3">
        <Text textRole="footnote" className="text-foreground-muted">
          <T>
            Brings the conversations Claude Code and Codex CLI left on this computer into memory,
            tool calls and results included.
          </T>
        </Text>
        {activityLine ? (
          <Text textRole="caption" className="text-foreground-muted">
            {activityLine}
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
          subtitle={watchStatus ?? gt`Reads new conversations every five minutes.`}
          value={imports.watching}
          disabled={controls.disabled}
          onValueChange={(enabled) =>
            void controls.run(makeSetImportWatch({ enabled }), gt`Could not change the import`)
          }
        />
      </View>

      {imports.watching && stalled ? (
        <View className="px-4 pb-3">
          <Button
            size="compact"
            label={gt({ context: "restart the import that runs every five minutes" })`Restart`}
            disabled={controls.disabled}
            onPress={() =>
              void controls.run(makeRestartImportWatch({}), gt`Could not restart the import`)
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
            {sourceName(source.source)}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Found ${{ transcripts: source.transcripts.toLocaleString() }} conversations. Read ${{ migrated: source.migrated.toLocaleString() }} into ${{ nodes: source.nodes.toLocaleString() }} memory nodes.`}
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
              {folder.folder} · {unplacedText(folder.reason, gt)}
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
              {failure.path} ·{" "}
              {failure.reasons.map((reason) => importFailureText(reason, gt)).join(" ")}
            </Text>
          ))}
        </View>
      ) : null}
    </SettingsSection>
  );
}
