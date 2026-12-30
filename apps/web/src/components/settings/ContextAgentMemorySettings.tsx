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
  type ContextAgentEngineSettings,
  ContextAgentEngineSettingsCommand,
  ContextAgentEmbeddingMode,
  type ContextAgentEmbeddingSettings,
  ContextAgentImportActivity,
  type ContextAgentImportSettings,
  type ContextAgentMemoryRepair,
  ContextAgentModelDownload,
  type ContextAgentRecallProject,
  ContextAgentWebGpuCheck,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { formatBytes } from "../../lib/formatBytes";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import type { Controls } from "./contextAgentSettingsControls";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/**
 * The app's memory settings: how long conversations are sent, where search looks, how the
 * vectors are made, and the import of other coding agents' conversations.
 */
export function MemorySections(props: {
  readonly settings: ContextAgentEngineSettings;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const { settings, controls } = props;
  return (
    <>
      <SettingsSection
        title={gt({ context: "what the context-agent engine remembers of conversations" })`Memory`}
      >
        <SummaryStartRow percent={settings.conversation.summaryStartPercent} controls={controls} />
        <CrossProjectMemorySearchRow
          enabled={settings.recall.crossProjectMemorySearch}
          controls={controls}
        />
        <ProjectsFoundByOthersRow projects={settings.recall.projects} controls={controls} />
      </SettingsSection>
      <SettingsSection title={gt`Memory search`}>
        <EmbeddingModeRow embedding={settings.embedding} controls={controls} />
        <WebGpuRow embedding={settings.embedding} controls={controls} />
        {settings.modelDownloads.map((download) => (
          <ModelDownloadRow key={download.purpose} download={download} controls={controls} />
        ))}
        <MemoryRepairRow repair={settings.embedding.repair} />
        {settings.interpretation.failed > 0 ? (
          <FailedInterpretationsRow failed={settings.interpretation.failed} controls={controls} />
        ) : null}
      </SettingsSection>
      <ImportsSection imports={settings.imports} controls={controls} />
    </>
  );
}

/**
 * The app's conversations come into T3 through the project import, like other agents' threads, so
 * this opens that step of the welcome page.
 */
export function ConversationImportSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  return (
    <SettingsSection
      title={gt({ context: "the context-agent engine's conversations" })`Conversations`}
    >
      <SettingsRow
        title={gt`Import the app's conversations as threads`}
        description={gt`Each open conversation of the app becomes a thread in its project and carries on the same conversation, with its memory and Goal. A conversation a thread already holds is not imported again, and the ones the app imported from Claude Code or Codex come in from their own transcripts.`}
        control={
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/welcome" hash={`projects:${props.environmentId}`} />}
          >
            <T context="verb, opens a page">Open</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}

function SummaryStartRow(props: { readonly percent: number; readonly controls: Controls }) {
  const gt = useGT();
  const searchable = useSearchableSetting();
  // Null follows the app's value; typing keeps the draft until it is saved.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(props.percent);
  const typed = wholeNumber(shown);
  const valid = typed !== null && typed <= SUMMARY_START_LIMIT;
  return (
    <SettingsRow
      {...searchable("context-agent-summary-start")}
      description={gt`Messages go to the model as written until its context is this full, in percent. After that, earlier messages go as a summary, and the full text stays in memory for the model to read again. 0 summarizes from the start; 50 is the most. Applies from the next answer.`}
      control={
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || typed === props.percent) return;
            void props.controls
              .run(
                ContextAgentEngineSettingsCommand.cases.SetSummaryStart.make({ percent: typed }),
                gt`Could not change when summaries start`,
              )
              .then((saved) => {
                if (saved) setDraft(null);
              });
          }}
        >
          <Input
            type="number"
            size="sm"
            className="w-20"
            min={0}
            max={SUMMARY_START_LIMIT}
            step={5}
            aria-label={gt`Summary start, in percent of the context`}
            value={shown}
            disabled={props.controls.disabled}
            onValueChange={setDraft}
          />
          <Button
            type="submit"
            size="xs"
            disabled={props.controls.disabled || !valid || typed === props.percent}
          >
            {gt({ context: "verb" })`Save`}
          </Button>
        </form>
      }
    />
  );
}

function CrossProjectMemorySearchRow(props: {
  readonly enabled: boolean;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const row = searchable("context-agent-cross-project-recall");
  return (
    <SettingsRow
      {...row}
      description={gt`Memory search also finds other projects' conversations, except projects kept out of it.`}
      control={
        <Switch
          checked={props.enabled}
          disabled={props.controls.disabled}
          aria-label={row.title}
          onCheckedChange={(checked) =>
            void props.controls.run(
              ContextAgentEngineSettingsCommand.cases.SetCrossProjectMemorySearch.make({
                enabled: Boolean(checked),
              }),
              gt`Could not change where memory search looks`,
            )
          }
        />
      }
    />
  );
}

function ProjectsFoundByOthersRow(props: {
  readonly projects: ReadonlyArray<ContextAgentRecallProject>;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const searchable = useSearchableSetting();
  return (
    <SettingsRow
      {...searchable("context-agent-projects-found-by-others")}
      description={gt`A project turned off here stays out of other projects' memory search. Its own conversations still find it.`}
    >
      {props.projects.length === 0 ? (
        <p className="pb-2 text-xs text-muted-foreground">
          <T>The context-agent engine has no projects yet.</T>
        </p>
      ) : (
        <ul className="flex flex-col pb-2">
          {props.projects.map((project) => (
            <li
              key={project.id}
              className="flex items-center gap-2 border-border/60 border-t py-1.5 first:border-t-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{project.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{project.root}</span>
              </span>
              <Switch
                checked={project.foundByOtherProjects}
                disabled={props.controls.disabled}
                aria-label={gt`Let other projects find ${{ project: project.name }}'s memory`}
                onCheckedChange={(checked) =>
                  void props.controls.run(
                    ContextAgentEngineSettingsCommand.cases.SetProjectFoundByOthers.make({
                      projectId: project.id,
                      found: Boolean(checked),
                    }),
                    gt`Could not change whether other projects find this project`,
                  )
                }
              />
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}

const isCheckingWebGpu = ContextAgentWebGpuCheck.guards.Checking;
const isFailedDownload = ContextAgentModelDownload.guards.Failed;
const isRunningImport = ContextAgentImportActivity.guards.Running;

function EmbeddingModeRow(props: {
  readonly embedding: ContextAgentEmbeddingSettings;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchable = useSearchableSetting();
  const row = searchable("context-agent-embedding");
  const { embedding } = props;
  return (
    <SettingsRow
      {...row}
      description={gt`Memory search finds your and the model's statements by meaning with vectors; tool records are found by their text. The CPU uses several cores while it makes vectors. The GPU uses far less CPU and is about five times faster. Automatic is the GPU, and runs the same model on the CPU when WebGPU is missing. A change applies when the app next starts.`}
      status={embeddingStatusText(embedding, m)}
      control={
        <Select
          value={embedding.mode}
          disabled={props.controls.disabled}
          onValueChange={(mode) => {
            if (mode === null || mode === embedding.mode) return;
            void props.controls.run(
              ContextAgentEngineSettingsCommand.cases.SetEmbeddingMode.make({ mode }),
              gt`Could not change where embedding runs`,
            );
          }}
        >
          <SelectTrigger aria-label={row.title} size="sm" className="w-40">
            <SelectValue>{m(EMBEDDING_MODE_LABELS[embedding.mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {ContextAgentEmbeddingMode.literals.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {m(EMBEDDING_MODE_LABELS[mode])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

function WebGpuRow(props: {
  readonly embedding: ContextAgentEmbeddingSettings;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchable = useSearchableSetting();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const check = props.embedding.webGpu;
  const checking = isCheckingWebGpu(check);
  return (
    <SettingsRow
      {...searchable("context-agent-webgpu")}
      description={webGpuCheckText(
        check,
        (iso) => formatDateTimeTimestamp(iso, timestampFormat),
        m,
      )}
      control={
        <Button
          size="xs"
          variant="outline"
          disabled={props.controls.disabled || checking}
          onClick={() =>
            void props.controls.run(
              ContextAgentEngineSettingsCommand.cases.CheckWebGpu.make({}),
              gt`Could not check WebGPU`,
            )
          }
        >
          {checking ? <Spinner size="sm" /> : null}
          {gt({ context: "check whether WebGPU works" })`Check again`}
        </Button>
      }
    />
  );
}

function ModelDownloadRow(props: {
  readonly download: ContextAgentModelDownload;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const m = useMessages();
  const { download } = props;
  const { title, description, status, fraction } = modelDownloadContent(download, formatBytes, m);
  return (
    <SettingsRow
      title={title}
      description={description}
      status={status}
      control={
        isFailedDownload(download) ? (
          <Button
            size="xs"
            variant="outline"
            disabled={props.controls.disabled}
            onClick={() =>
              void props.controls.run(
                ContextAgentEngineSettingsCommand.cases.RetryModelDownload.make({
                  purpose: download.purpose,
                }),
                gt`Could not download the model again`,
              )
            }
          >
            {gt`Try again`}
          </Button>
        ) : (
          <progress
            aria-label={gt`${{ model: title }} download`}
            className="block h-1 w-40 appearance-none overflow-hidden rounded-full bg-muted forced-colors:border [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary forced-colors:[&::-moz-progress-bar]:bg-[Highlight] [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary forced-colors:[&::-webkit-progress-value]:bg-[Highlight]"
            // Without a value the bar shows that it waits.
            value={fraction ?? undefined}
          />
        )
      }
    />
  );
}

/** The automatic check says something only while it runs, when it failed or when it fixed links. */
function MemoryRepairRow(props: { readonly repair: ContextAgentMemoryRepair }) {
  const gt = useGT();
  const m = useMessages();
  const status = memoryRepairLabel(props.repair);
  if (status === null) return null;
  return (
    <SettingsRow
      title={gt`Memory link check`}
      description={gt`Checks the memory links earlier versions left wrong. Statements and sound vectors are kept, and corrections stay as they are.`}
      status={m(status)}
    />
  );
}

function FailedInterpretationsRow(props: { readonly failed: number; readonly controls: Controls }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsRow
      title={m(failedInterpretationsLabel(props.failed))}
      description={gt`The model could not give these statements topics and corrections, so memory search may show what was already corrected. Trying again interprets a few after each answer.`}
      control={
        <Button
          size="xs"
          variant="outline"
          disabled={props.controls.disabled}
          onClick={() =>
            void props.controls.run(
              ContextAgentEngineSettingsCommand.cases.RetryInterpretation.make({}),
              gt`Could not interpret the statements again`,
            )
          }
        >
          {gt`Try again`}
        </Button>
      }
    />
  );
}

function ImportsSection(props: {
  readonly imports: ContextAgentImportSettings;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchable = useSearchableSetting();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { imports, controls } = props;
  const reading = isRunningImport(imports.activity);
  const watchRow = searchable("context-agent-import-watch");
  const interpretRow = searchable("context-agent-import-interpret");
  return (
    <SettingsSection title={gt`Conversation imports`}>
      <SettingsRow
        {...searchable("context-agent-imports")}
        description={gt`Brings the conversations Claude Code and Codex CLI left on this computer into memory, tool calls and results included, so old conversations keep their evidence. The files are only read. The folder a conversation happened in becomes a project, so agents can read and change its files; archive the projects you do not need from the sidebar.`}
        status={importStatusText(
          imports,
          (iso) => formatDateTimeTimestamp(iso, timestampFormat),
          m,
        )}
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={controls.disabled || reading}
            onClick={() =>
              void controls.run(
                ContextAgentEngineSettingsCommand.cases.RunImport.make({}),
                gt`Could not start the import`,
              )
            }
          >
            {reading ? <Spinner size="sm" /> : null}
            {reading ? gt`Importing` : gt`Import now`}
          </Button>
        }
      />
      <SettingsRow
        {...watchRow}
        description={gt`Reads new conversations every five minutes. Turning it on also reads what is there now.`}
        status={
          imports.watching && imports.health !== null
            ? m(conversationImportHealthLabel(imports.health))
            : null
        }
        control={
          <div className="flex items-center gap-2">
            {imports.watching &&
            imports.health !== null &&
            isStoppedConversationImportHealth(imports.health) ? (
              <Button
                size="xs"
                variant="outline"
                disabled={controls.disabled}
                onClick={() =>
                  void controls.run(
                    ContextAgentEngineSettingsCommand.cases.RestartConversationImport.make({}),
                    gt`Could not restart the import`,
                  )
                }
              >
                {gt({ context: "restart the import that runs every five minutes" })`Restart`}
              </Button>
            ) : null}
            <Switch
              checked={imports.watching}
              disabled={controls.disabled}
              aria-label={watchRow.title}
              onCheckedChange={(checked) =>
                void controls.run(
                  ContextAgentEngineSettingsCommand.cases.SetConversationImportEnabled.make({
                    enabled: Boolean(checked),
                  }),
                  gt`Could not change the import`,
                )
              }
            />
          </div>
        }
      />
      <SettingsRow
        {...interpretRow}
        description={gt`Gives them topics and sorts out corrections and retractions. It uses the model, a little after each answer.`}
        control={
          <Switch
            checked={imports.interpret}
            disabled={controls.disabled}
            aria-label={interpretRow.title}
            onCheckedChange={(checked) =>
              void controls.run(
                ContextAgentEngineSettingsCommand.cases.SetImportInterpret.make({
                  interpret: Boolean(checked),
                }),
                gt`Could not change the import`,
              )
            }
          />
        }
      />
      {imports.sources.map((source) => (
        <SettingsRow
          key={source.source}
          title={IMPORT_SOURCE_NAMES[source.source]}
          description={importedSourceText(source, m)}
          status={source.root}
        />
      ))}
      {imports.unplaced.length > 0 ? (
        <SettingsRow
          title={gt`Folders not imported`}
          description={gt`These folders cannot be projects, so their conversations were not imported.`}
        >
          <ul className="flex flex-col gap-1 pb-2 text-xs">
            {imports.unplaced.map((folder) => (
              <li key={`${folder.folder}:${folder.reason}`} className="[overflow-wrap:anywhere]">
                <span className="font-mono">{folder.folder}</span>
                <span className="text-muted-foreground">
                  {" · "}
                  {unplacedFolderText(folder, m)}
                </span>
              </li>
            ))}
          </ul>
        </SettingsRow>
      ) : null}
      {imports.failures.length > 0 ? (
        <SettingsRow
          title={gt`Conversations not read`}
          description={gt`The next import tries these again.`}
        >
          <ul className="flex flex-col gap-1 pb-2 text-xs">
            {imports.failures.map((failure) => (
              <li key={failure.path} className="[overflow-wrap:anywhere]">
                <span className="font-mono">{failure.path}</span>
                <span className="text-muted-foreground">
                  {" · "}
                  {importFailureText(failure, m)}
                </span>
              </li>
            ))}
          </ul>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}
