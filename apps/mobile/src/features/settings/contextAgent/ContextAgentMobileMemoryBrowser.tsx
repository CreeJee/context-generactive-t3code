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
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Notice } from "../../../components/ui/Notice";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { SettingsSection } from "../components/SettingsSection";
import { type ContextAgentProjectTarget, useKnowledgeJobs } from "./contextAgentKnowledgeJobs";
import { ContextAgentMobileEvidenceSheet } from "./ContextAgentMobileEvidenceSheet";
import {
  ContextAgentMobileProjectRow,
  useContextAgentProject,
} from "./ContextAgentMobileProjectRow";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

const isAvailableMemory = ContextAgentProjectMemoryResult.guards.Available;
const isUnsupportedMemory = ContextAgentProjectMemoryResult.guards.Unsupported;
const isRunningTracking = ContextAgentKnowledgeTrackingState.guards.Running;
const isFailedTracking = ContextAgentKnowledgeTrackingState.guards.Failed;

function TrackingStatus({ jobsData }: { readonly jobsData: ContextAgentProjectKnowledgeJobsData }) {
  const { text, found, percent } = knowledgeTrackingStatus(jobsData, useMessages());
  if (found === null)
    return (
      <Text
        textRole="caption"
        className={
          isFailedTracking(jobsData.tracking) ? "text-danger-foreground" : "text-foreground-muted"
        }
      >
        {text}
      </Text>
    );
  return (
    <View className="gap-1.5">
      <Text textRole="caption" className="text-foreground">
        {text}
      </Text>
      {percent === null ? null : (
        <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
          <View className="h-full bg-focus" style={{ width: `${percent}%` }} />
        </View>
      )}
      <Text textRole="caption" className="text-foreground-muted">
        {found}
      </Text>
    </View>
  );
}

function SnippetText({ item }: { readonly item: ContextAgentMemorySearchItem }) {
  const { before, match, after } = matchedSnippet(item);
  return (
    <Text selectable textRole="footnote" className="text-foreground">
      {before}
      {match === null ? null : (
        <Text textRole="footnote" className="bg-card-alt font-t3-bold text-warning-foreground">
          {match}
        </Text>
      )}
      {after}
    </Text>
  );
}

/** The project's stored memories to search and browse, and the job that finds their topics. */
export function ContextAgentMobileMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentEngineSettings;
  readonly onError: (message: string) => void;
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
        <ContextAgentMobileProjectRow
          projects={projects}
          project={project}
          onChoose={chooseProject}
        />
      }
      onError={props.onError}
    />
  );
}

function ProjectMemory(props: {
  readonly target: ContextAgentProjectTarget;
  readonly projectRow: ReactNode;
  readonly onError: (message: string) => void;
}) {
  const { environmentId, instanceId, projectId } = props.target;
  const gt = useGT();
  const m = useMessages();
  const [draftQuery, setDraftQuery] = useState("");
  const [search, setSearch] = useState(initialMemorySearch);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  const memoryQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectMemory({
      environmentId,
      input: { instanceId, projectId, ...memorySearchInput(search) },
    }),
  );

  const knowledgeJobs = useKnowledgeJobs(props.target, {
    onChanged: memoryQuery.refresh,
    onError: props.onError,
  });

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
  const searchTyped = () => setSearch(narrowedMemorySearch(search, { query: draftQuery.trim() }));

  return (
    <>
      <SettingsSection title={gt`Project memory`}>
        {props.projectRow}
        {knowledgeJobs.error !== null ? (
          <Notice tone="danger" message={knowledgeJobs.error} />
        ) : null}
        {jobs === null ? null : (
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text textRole="body" className="text-foreground">
              {gt`Find topics and corrections`}
            </Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Reads what you said in this project, so search follows topics and later corrections.`}
            </Text>
            <TrackingStatus jobsData={jobs} />
            {trackingRunning ? (
              <Button
                size="compact"
                label={gt`Stop`}
                disabled={jobPending}
                onPress={() =>
                  void knowledgeJobs.run(
                    ProjectKnowledgeJobCommand.cases.StopTracking.make({}),
                    gt`Could not stop batch tracking`,
                  )
                }
              />
            ) : (
              <Button
                size="compact"
                label={gt`Start tracking`}
                disabled={jobPending}
                onPress={() =>
                  void knowledgeJobs.run(
                    ProjectKnowledgeJobCommand.cases.StartTracking.make({ retryFailed: true }),
                    gt`Could not start batch tracking`,
                  )
                }
              />
            )}
          </View>
        )}
      </SettingsSection>

      <SettingsSection title={gt`Stored memories`}>
        <View className="gap-3 px-4 py-3">
          {isUnsupported ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Update and restart the context-agent engine to browse and search the project knowledge base.`}
            </Text>
          ) : null}

          {memoryData !== null ? (
            <View className="flex-row flex-wrap gap-1.5">
              <Chip
                size="small"
                label={`${gt`Total nodes`}: ${memoryData.counts.totalEntries.toLocaleString()}`}
              />
              <Chip
                size="small"
                label={`${gt`Topics`}: ${memoryData.counts.topicCount.toLocaleString()}`}
              />
              <Chip
                size="small"
                label={`${gt`Notes`}: ${memoryData.counts.noteCount.toLocaleString()}`}
              />
              <Chip
                size="small"
                label={`${gt`Plans`}: ${memoryData.counts.planCount.toLocaleString()}`}
              />
              <Chip
                size="small"
                selected={memoryData.counts.challengedCount > 0}
                label={`${gt`Corrected / Challenged`}: ${memoryData.counts.challengedCount.toLocaleString()}`}
              />
            </View>
          ) : null}

          <AppTextInput
            accessibilityLabel={gt`Search knowledge base`}
            placeholder={gt`Search memory semantically or by keyword…`}
            value={draftQuery}
            returnKeyType="search"
            onChangeText={setDraftQuery}
            onSubmitEditing={searchTyped}
          />

          <View className="flex-row flex-wrap gap-2">
            <Button
              size="compact"
              tone="primary"
              icon="magnifyingglass"
              label={gt`Search`}
              disabled={memoryQuery.isPending}
              onPress={searchTyped}
            />
            {search.query.length > 0 ? (
              <Button
                size="compact"
                label={gt`Clear`}
                onPress={() => {
                  setDraftQuery("");
                  setSearch(narrowedMemorySearch(search, { query: "" }));
                }}
              />
            ) : null}
            <Button
              size="compact"
              icon="arrow.clockwise"
              label={gt`Refresh`}
              onPress={() => {
                memoryQuery.refresh();
                knowledgeJobs.refresh();
              }}
            />
          </View>

          <View className="flex-row flex-wrap gap-1.5">
            {MEMORY_KIND_FILTERS.map(({ kind, label }) => (
              <Chip
                key={kind}
                size="small"
                selected={search.kind === kind}
                label={m(label)}
                onPress={() => setSearch(narrowedMemorySearch(search, { kind }))}
              />
            ))}
            <Chip
              size="small"
              selected={search.challengedOnly}
              label={gt`Corrected / Challenged only`}
              onPress={() =>
                setSearch(narrowedMemorySearch(search, { challengedOnly: !search.challengedOnly }))
              }
            />
          </View>

          {memoryData !== null && memoryData.topTopics.length > 0 ? (
            <View className="gap-1.5">
              <Text textRole="caption" className="text-foreground-muted">
                {gt`Top topics`}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {memoryData.topTopics.map((topic) => (
                  <Chip
                    key={topic.topicId}
                    size="small"
                    selected={isSearchedTopic(search, topic.label)}
                    label={`${topic.label} (${topic.linkedCount.toLocaleString()})`}
                    onPress={() => setSearch(withToggledTopic(search, topic.label))}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {search.topic !== null ? (
            <View className="flex-row items-center justify-between gap-2 rounded-xl border border-focus bg-card-alt px-3 py-2">
              <Text textRole="caption" className="min-w-0 flex-1 text-foreground">
                {gt`Topic filter`}: {search.topic}
              </Text>
              <Button
                size="compact"
                tone="text"
                label={gt`Clear topic`}
                onPress={() => setSearch(narrowedMemorySearch(search, { topic: null }))}
              />
            </View>
          ) : null}

          <View className="flex-row items-center justify-between gap-2 border-t border-border-subtle pt-2">
            <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
              {gt`Include allowed projects`}
            </Text>
            <ThemedSwitch
              accessibilityLabel={gt`Include allowed projects`}
              value={search.crossProject}
              onValueChange={(crossProject) =>
                setSearch(narrowedMemorySearch(search, { crossProject }))
              }
            />
          </View>
        </View>
      </SettingsSection>

      <SettingsSection title={gt`Results`}>
        <View className="gap-2 px-4 py-3">
          {memoryQuery.error !== null ? (
            <Notice tone="danger" message={memoryQuery.error} />
          ) : memoryData === null && items.length === 0 ? (
            memoryQuery.isPending ? (
              <View className="flex-row items-center gap-2 py-2">
                <AppActivityIndicator size="small" />
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Loading knowledge base…`}
                </Text>
              </View>
            ) : null
          ) : items.length === 0 ? (
            <View className="gap-2">
              <Text textRole="footnote" className="text-foreground-muted">
                {m(nothingFoundLabel)}
              </Text>
              {canShowAllKinds ? (
                <Button
                  size="compact"
                  label={gt`Show all nodes`}
                  onPress={() => setSearch(narrowedMemorySearch(search, { kind: "all" }))}
                />
              ) : null}
            </View>
          ) : (
            <>
              {items.map((item) => {
                const selected = selectedEntryId === item.memoryEntryId;
                return (
                  <View
                    key={`${item.projectId}-${item.memoryEntryId}`}
                    className={cn(
                      "gap-2 rounded-xl border p-3",
                      selected ? "border-focus bg-card-alt" : "border-border-subtle bg-subtle",
                    )}
                  >
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      <Chip size="small" label={m(MEMORY_NODE_KIND_LABELS[item.kind])} />
                      {item.fromOtherProject ? (
                        <Chip size="small" label={item.projectName} />
                      ) : null}
                      {item.supersededBy.length > 0 ? (
                        <Chip
                          size="small"
                          selected
                          label={`${gt`Corrected`} (${item.supersededBy.length})`}
                        />
                      ) : null}
                      {item.unconfirmedChallenges.length > 0 ? (
                        <Chip
                          size="small"
                          label={`${gt`Unconfirmed challenge`} (${item.unconfirmedChallenges.length})`}
                        />
                      ) : null}
                    </View>
                    {item.sessionTitle ? (
                      <Text textRole="caption" className="text-foreground-muted">
                        {item.sessionTitle}
                      </Text>
                    ) : null}
                    <SnippetText item={item} />
                    <Text textRole="caption" className="font-mono text-foreground-muted">
                      {formatMobileTimestamp(item.createdAt)} · {item.memoryEntryId}
                    </Text>
                    {item.topics.length > 0 ? (
                      <View className="flex-row flex-wrap gap-1">
                        {item.topics.map((topic) => (
                          <Chip
                            key={topic}
                            size="small"
                            selected={isSearchedTopic(search, topic)}
                            label={topic}
                            onPress={() => setSearch(withToggledTopic(search, topic))}
                          />
                        ))}
                      </View>
                    ) : null}
                    <Button
                      size="compact"
                      tone={selected ? "primary" : "secondary"}
                      label={gt`Inspect evidence & trace`}
                      onPress={() => setSelectedEntryId(item.memoryEntryId)}
                    />
                  </View>
                );
              })}

              {nextPage !== null || (memoryData === null && memoryQuery.isPending) ? (
                <Button
                  size="compact"
                  label={gt`Load more`}
                  disabled={memoryQuery.isPending || nextPage === null}
                  onPress={() => {
                    if (nextPage !== null) setSearch(nextPage);
                  }}
                />
              ) : null}
            </>
          )}
        </View>
      </SettingsSection>

      <ContextAgentMobileEvidenceSheet
        target={props.target}
        memoryEntryId={selectedEntryId}
        crossProject={search.crossProject}
        onSelectEntry={setSelectedEntryId}
      />
    </>
  );
}
