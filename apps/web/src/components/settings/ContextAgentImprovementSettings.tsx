import {
  IMPROVEMENT_SOURCE_LABELS,
  improvementGoalPrompt,
  improvementItemCountLabel,
  improvementReadingLabel,
  improvementRepeatLabel,
  improvementsStatusText,
  repositoryName,
} from "@t3tools/client-runtime/context-agent-settings-content";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import {
  type ContextAgentImprovementItem,
  ContextAgentImprovementReading,
  type ContextAgentImprovementReport,
  ContextAgentImprovements,
  ContextAgentImprovementScanCommand,
  ContextAgentImprovementScanState,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ChevronRightIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { toastManager } from "../ui/toast";
import { toastCommandFailure } from "./contextAgentSettingsControls";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const isRead = ContextAgentImprovements.guards.Read;
const isRunningScan = ContextAgentImprovementScanState.guards.Running;
const isInterpreted = ContextAgentImprovementReading.guards.Interpreted;

/**
 * The improvement scan of the open projects' history and the documents it last wrote, one row per
 * repository. Read when the page opens and every two seconds while a scan runs.
 */
export function ImprovementScanRows(props: {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly instanceId: ProviderInstanceId };
  };
}) {
  const gt = useGT();
  const m = useMessages();
  const searchable = useSearchableSetting();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const query = useEnvironmentQuery(contextAgentSettingsEnvironment.improvements(props.target));
  const send = useAtomCommand(contextAgentSettingsEnvironment.improvementScan, {
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);

  const scan = async (command: ContextAgentImprovementScanCommand, failureTitle: string) => {
    setPending(true);
    const result = await send({ ...props.target, input: { ...props.target.input, command } });
    setPending(false);
    toastCommandFailure(result, failureTitle, m);
    query.refresh();
  };

  const improvements: ContextAgentImprovements | null = query.data;
  const read = isRead(improvements) ? improvements : null;
  const running = read !== null && isRunningScan(read.state);
  const status = improvementsStatusText(
    query,
    (iso) => formatDateTimeTimestamp(iso, timestampFormat),
    m,
  );

  return (
    <>
      <SettingsRow
        {...searchable("context-agent-improvement-scan")}
        description={
          <>
            <T>
              Finds corrections and failures repeated in the open projects over 90 days and writes
              each repository a work specification to fix them.
            </T>{" "}
            <T>It changes no repository; the model above reads each item.</T>
          </>
        }
        status={<span role="status">{status}</span>}
        control={
          running ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void scan(
                  ContextAgentImprovementScanCommand.cases.Stop.make({}),
                  gt`Could not stop the scan`,
                )
              }
            >
              {gt({ context: "stop the improvement scan" })`Stop`}
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={pending || improvements === null}
              onClick={() =>
                void scan(
                  ContextAgentImprovementScanCommand.cases.Start.make({}),
                  gt`Could not start the scan`,
                )
              }
            >
              {read?.scan === null || read === null
                ? gt`Find improvements`
                : gt({ context: "run the improvement scan again" })`Find again`}
            </Button>
          )
        }
      />
      {read?.scan?.reports.map((report) => (
        <ReportRow
          key={report.repository}
          report={report}
          environmentId={props.target.environmentId}
        />
      ))}
    </>
  );
}

function ReportRow(props: {
  readonly report: ContextAgentImprovementReport;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const { report, environmentId } = props;
  const projects = useProjects();
  const openNewThread = useNewThreadHandler();
  const project = findProjectByPath(
    projects.filter((candidate) => candidate.environmentId === environmentId),
    report.repository,
  );
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    onError: () =>
      toastManager.add({
        type: "error",
        title: gt`Could not copy the document`,
        description: gt`Open the work specification below and copy its text yourself.`,
      }),
  });
  return (
    <SettingsRow
      title={
        <span className="flex flex-wrap items-center gap-2">
          {repositoryName(report)}
          <Badge variant="secondary" size="sm">
            {m(improvementItemCountLabel(report))}
          </Badge>
        </span>
      }
      description={<span className="font-mono [overflow-wrap:anywhere]">{report.repository}</span>}
      control={
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => copyToClipboard(report.markdown, undefined)}
        >
          {isCopied ? gt`Copied` : gt`Copy document`}
        </Button>
      }
    >
      {report.items.length === 0 ? (
        <p className="pb-2 text-xs text-muted-foreground">
          <T>No correction or failure repeated, so there is nothing to fix.</T>
        </p>
      ) : (
        <ol className="flex flex-col gap-1.5 pb-2 text-xs">
          {report.items.map((item) => (
            <ItemLine
              key={item.id}
              item={item}
              onStartGoal={
                project === undefined
                  ? null
                  : (prompt) =>
                      void openNewThread(scopeProjectRef(environmentId, project.id), { prompt })
              }
            />
          ))}
        </ol>
      )}
      <Collapsible className="mb-2">
        <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground">
          <ChevronRightIcon className="size-3 transition-transform group-data-panel-open:rotate-90" />
          <T>Show the work specification</T>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <p className="pt-2 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {report.file}
          </p>
          <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
            {report.markdown}
          </pre>
        </CollapsiblePanel>
      </Collapsible>
    </SettingsRow>
  );
}

function ItemLine(props: {
  readonly item: ContextAgentImprovementItem;
  /** Null when no open project is this repository. */
  readonly onStartGoal: ((prompt: string) => void) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item, onStartGoal } = props;
  const goalPrompt = improvementGoalPrompt(item);
  return (
    <li className="flex flex-col gap-0.5">
      <div className="flex items-baseline gap-2">
        <Badge variant="outline" size="sm">
          {m(IMPROVEMENT_SOURCE_LABELS[item.source])}
        </Badge>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.title}</span>
        <span className="shrink-0 text-muted-foreground">{m(improvementRepeatLabel(item))}</span>
        {isInterpreted(item.reading) ? (
          <InlineButton
            disabled={onStartGoal === null || goalPrompt === null}
            onClick={() => {
              if (goalPrompt !== null) onStartGoal?.(goalPrompt);
            }}
          >
            {gt({
              context: "starts a new thread with a context-agent improvement item as its Goal",
            })`Start as Goal`}
          </InlineButton>
        ) : null}
      </div>
      <span className="text-muted-foreground [overflow-wrap:anywhere]">
        {m(improvementReadingLabel(item))}
      </span>
    </li>
  );
}
