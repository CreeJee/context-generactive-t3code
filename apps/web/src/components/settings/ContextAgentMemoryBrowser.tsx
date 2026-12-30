import {
  initialMemorySearch,
  isSearchedTopic,
  knowledgeTrackingStatus,
  matchedSnippet,
  MEMORY_KIND_FILTERS,
  MEMORY_NODE_KIND_LABELS,
  memorySearchContent,
  memorySearchInput,
  narrowedMemorySearch,
  withToggledTopic,
} from "@t3tools/client-runtime/context-agent-memory";
import {
  type ContextAgentEngineSettings,
  ContextAgentKnowledgeTrackingState,
  type ContextAgentMemorySearchItem,
  type ContextAgentProjectKnowledgeJobsData,
  ContextAgentProjectKnowledgeJobCommand as ProjectKnowledgeJobCommand,
  ContextAgentProjectMemoryResult,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useGT, useMessages } from "gt-react";
import { PlayIcon, RefreshCwIcon, SearchIcon, SquareIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { ContextAgentEvidenceSheet } from "./ContextAgentEvidenceSheet";
import { type ContextAgentProjectTarget, useKnowledgeJobs } from "./contextAgentKnowledgeJobs";
import { ContextAgentProjectRow, useContextAgentProject } from "./ContextAgentProjectRow";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const isAvailableMemory = ContextAgentProjectMemoryResult.guards.Available;
const isUnsupportedMemory = ContextAgentProjectMemoryResult.guards.Unsupported;
const isRunningTracking = ContextAgentKnowledgeTrackingState.guards.Running;

function SnippetText({ item }: { readonly item: ContextAgentMemorySearchItem }) {
  const { before, match, after } = matchedSnippet(item);
  return (
    <p className="text-sm text-foreground/90 whitespace-pre-wrap">
      {before}
      {match === null ? null : (
        <mark className="rounded-xs bg-warning/25 px-0.5 text-foreground">{match}</mark>
      )}
      {after}
    </p>
  );
}

function TrackingStatus({ jobsData }: { readonly jobsData: ContextAgentProjectKnowledgeJobsData }) {
  const { text, found, percent } = knowledgeTrackingStatus(jobsData, useMessages());
  if (found === null) return text;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground">
        <span>{text}</span>
        <span className="text-muted-foreground">{found}</span>
      </div>
      {percent === null ? null : (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  );
}

/** The project's stored memories to search and browse, and the job that finds their topics. */
export function ContextAgentMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentEngineSettings;
}) {
  const { projects, project, chooseProject } = useContextAgentProject(
    props.settings,
    props.environmentId,
  );
  if (project === null) return null;
  return (
    <ProjectMemory
      key={project.id}
      target={{
        environmentId: props.environmentId,
        instanceId: props.instanceId,
        projectId: project.id,
      }}
      projectRow={
        <ContextAgentProjectRow projects={projects} project={project} onChoose={chooseProject} />
      }
    />
  );
}

function ProjectMemory(props: {
  readonly target: ContextAgentProjectTarget;
  readonly projectRow: ReactNode;
}) {
  const { environmentId, instanceId, projectId } = props.target;
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [draftQuery, setDraftQuery] = useState("");
  const [search, setSearch] = useState(initialMemorySearch);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  const memoryQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectMemory({
      environmentId,
      input: { instanceId, projectId, ...memorySearchInput(search) },
    }),
  );

  const knowledgeJobs = useKnowledgeJobs(props.target, memoryQuery.refresh);

  const memoryData =
    memoryQuery.data !== null && isAvailableMemory(memoryQuery.data)
      ? memoryQuery.data.memory
      : null;
  const isUnsupported = memoryQuery.data !== null && isUnsupportedMemory(memoryQuery.data);

  const { jobs, pending: jobPending } = knowledgeJobs;
  const trackingRunning = jobs !== null && isRunningTracking(jobs.tracking);

  const { items, nextPage, nothingFoundLabel, canShowAllKinds } = memorySearchContent(
    search,
    memoryData,
  );

  return (
    <>
      <SettingsSection title={gt`Project memory`}>
        {props.projectRow}
        {knowledgeJobs.error !== null ? (
          <p className="p-4 text-xs text-destructive">{knowledgeJobs.error}</p>
        ) : null}
        {jobs === null ? null : (
          <SettingsRow
            title={gt`Find topics and corrections`}
            description={gt`Reads what you said in this project, so search follows topics and later corrections.`}
            status={<TrackingStatus jobsData={jobs} />}
            control={
              trackingRunning ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={jobPending}
                  onClick={() =>
                    void knowledgeJobs.run(
                      ProjectKnowledgeJobCommand.cases.StopTracking.make({}),
                      gt`Could not stop batch tracking`,
                    )
                  }
                >
                  <SquareIcon aria-hidden />
                  {gt`Stop`}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={jobPending}
                  onClick={() =>
                    void knowledgeJobs.run(
                      ProjectKnowledgeJobCommand.cases.StartTracking.make({ retryFailed: true }),
                      gt`Could not start batch tracking`,
                    )
                  }
                >
                  <PlayIcon aria-hidden />
                  {gt`Start tracking`}
                </Button>
              )
            }
          />
        )}
      </SettingsSection>

      <SettingsSection title={gt`Stored memories`}>
        <div className="flex flex-col gap-3 p-3 sm:p-4">
          {isUnsupported ? (
            <p className="rounded-lg border border-border/70 p-3 text-sm text-muted-foreground">
              {gt`Update and restart the context-agent engine to browse and search the project knowledge base.`}
            </p>
          ) : null}

          {memoryData !== null ? (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="secondary" size="sm">
                {gt`Total nodes`}: {memoryData.counts.totalEntries.toLocaleString()}
              </Badge>
              <Badge variant="outline" size="sm">
                {gt`Topics`}: {memoryData.counts.topicCount.toLocaleString()}
              </Badge>
              <Badge variant="outline" size="sm">
                {gt`Notes`}: {memoryData.counts.noteCount.toLocaleString()}
              </Badge>
              <Badge variant="outline" size="sm">
                {gt`Plans`}: {memoryData.counts.planCount.toLocaleString()}
              </Badge>
              <Badge
                variant={memoryData.counts.challengedCount > 0 ? "warning" : "outline"}
                size="sm"
              >
                {gt`Corrected / Challenged`}: {memoryData.counts.challengedCount.toLocaleString()}
              </Badge>
            </div>
          ) : null}

          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(narrowedMemorySearch(search, { query: draftQuery.trim() }));
            }}
          >
            <div className="min-w-56 flex-1">
              <Input
                size="sm"
                value={draftQuery}
                placeholder={gt`Search memory semantically or by keyword…`}
                aria-label={gt`Search knowledge base`}
                onChange={(event) => setDraftQuery(event.target.value)}
              />
            </div>
            <Button size="sm" type="submit" disabled={memoryQuery.isPending}>
              <SearchIcon aria-hidden />
              {gt`Search`}
            </Button>
            {search.query.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDraftQuery("");
                  setSearch(narrowedMemorySearch(search, { query: "" }));
                }}
              >
                {gt`Clear`}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                memoryQuery.refresh();
                knowledgeJobs.refresh();
              }}
            >
              <RefreshCwIcon aria-hidden />
              {gt`Refresh`}
            </Button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {MEMORY_KIND_FILTERS.map(({ kind, label }) => (
                <Button
                  key={kind}
                  size="xs"
                  variant={search.kind === kind ? "default" : "outline"}
                  onClick={() => setSearch(narrowedMemorySearch(search, { kind }))}
                >
                  {m(label)}
                </Button>
              ))}
              <Button
                size="xs"
                variant={search.challengedOnly ? "destructive" : "outline"}
                onClick={() =>
                  setSearch(
                    narrowedMemorySearch(search, { challengedOnly: !search.challengedOnly }),
                  )
                }
              >
                {gt`Corrected / Challenged only`}
              </Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={search.crossProject}
                onCheckedChange={(crossProject) =>
                  setSearch(narrowedMemorySearch(search, { crossProject }))
                }
              />
              {gt`Include allowed projects`}
            </label>
          </div>

          {memoryData !== null && memoryData.topTopics.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">{gt`Top topics`}</span>
              <div className="flex flex-wrap gap-1.5">
                {memoryData.topTopics.map((topic) => (
                  <Button
                    key={topic.topicId}
                    size="xs"
                    variant={isSearchedTopic(search, topic.label) ? "default" : "outline"}
                    onClick={() => setSearch(withToggledTopic(search, topic.label))}
                  >
                    {topic.label} ({topic.linkedCount.toLocaleString()})
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          {search.topic !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ring/40 bg-accent/20 px-3 py-2 text-xs">
              <span>
                {gt`Topic filter`}: <strong className="text-foreground">{search.topic}</strong>
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setSearch(narrowedMemorySearch(search, { topic: null }))}
              >
                {gt`Clear topic`}
              </Button>
            </div>
          ) : null}

          {memoryQuery.error !== null ? (
            <p className="text-sm text-destructive">{memoryQuery.error}</p>
          ) : memoryData === null && items.length === 0 ? (
            memoryQuery.isPending ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" />
                {gt`Loading knowledge base…`}
              </div>
            ) : null
          ) : items.length === 0 ? (
            <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border/70 p-4 text-sm text-muted-foreground">
              <p>{m(nothingFoundLabel)}</p>
              {canShowAllKinds ? (
                <div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setSearch(narrowedMemorySearch(search, { kind: "all" }))}
                  >
                    {gt`Show all nodes`}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {items.map((item) => {
                const selected = selectedEntryId === item.memoryEntryId;
                return (
                  <div
                    key={`${item.projectId}-${item.memoryEntryId}`}
                    className={
                      selected
                        ? "flex flex-col gap-2 rounded-lg border border-ring bg-accent/30 p-3"
                        : "flex flex-col gap-2 rounded-lg border border-border/70 bg-background/50 p-3"
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" size="sm">
                          {m(MEMORY_NODE_KIND_LABELS[item.kind])}
                        </Badge>
                        {item.fromOtherProject ? (
                          <Badge variant="info" size="sm">
                            {item.projectName}
                          </Badge>
                        ) : null}
                        {item.supersededBy.length > 0 ? (
                          <Badge variant="error" size="sm">
                            {gt`Corrected`} ({item.supersededBy.length})
                          </Badge>
                        ) : null}
                        {item.unconfirmedChallenges.length > 0 ? (
                          <Badge variant="warning" size="sm">
                            {gt`Unconfirmed challenge`} ({item.unconfirmedChallenges.length})
                          </Badge>
                        ) : null}
                        {item.sessionTitle ? (
                          <span className="text-xs text-muted-foreground">{item.sessionTitle}</span>
                        ) : null}
                      </div>
                      <Button
                        size="xs"
                        variant={selected ? "default" : "outline"}
                        onClick={() => setSelectedEntryId(item.memoryEntryId)}
                      >
                        {gt`Inspect evidence & trace`}
                      </Button>
                    </div>
                    <SnippetText item={item} />
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{formatDateTimeTimestamp(item.createdAt, timestampFormat)}</span>
                      <span className="font-mono">{item.memoryEntryId}</span>
                      {item.topics.map((topic) => (
                        <Button
                          key={topic}
                          size="xs"
                          variant={isSearchedTopic(search, topic) ? "default" : "secondary"}
                          onClick={() => setSearch(withToggledTopic(search, topic))}
                        >
                          {topic}
                        </Button>
                      ))}
                    </div>
                  </div>
                );
              })}

              {nextPage !== null || (memoryData === null && memoryQuery.isPending) ? (
                <div className="flex justify-center pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={memoryQuery.isPending || nextPage === null}
                    onClick={() => {
                      if (nextPage !== null) setSearch(nextPage);
                    }}
                  >
                    {memoryQuery.isPending ? <Spinner size="sm" /> : null}
                    {gt`Load more`}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </SettingsSection>

      <ContextAgentEvidenceSheet
        target={props.target}
        memoryEntryId={selectedEntryId}
        crossProject={search.crossProject}
        onSelectEntry={setSelectedEntryId}
      />
    </>
  );
}
