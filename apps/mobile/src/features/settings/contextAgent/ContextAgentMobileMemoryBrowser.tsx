import {
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  type ContextAgentMemoryKindFilter,
  type ContextAgentMemoryNodeKind,
  ContextAgentProjectMemoryResult,
  type ContextAgentMemorySearchItem,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Notice } from "../../../components/ui/Notice";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { SettingsSection } from "../components/SettingsSection";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

type Translate = ReturnType<typeof useGT>;

const isAvailableMemory = ContextAgentProjectMemoryResult.guards.Available;
const isUnsupportedMemory = ContextAgentProjectMemoryResult.guards.Unsupported;
const isUnsupportedEvidence = ContextAgentMemoryEvidenceResult.guards.Unsupported;
const isNotFoundEvidence = ContextAgentMemoryEvidenceResult.guards.NotFound;

const KIND_FILTERS: ReadonlyArray<ContextAgentMemoryKindFilter> = [
  "all",
  "topic",
  "note",
  "statement",
  "plan",
  "observation",
];

function kindFilterLabel(filter: ContextAgentMemoryKindFilter, gt: Translate): string {
  const labels: Record<ContextAgentMemoryKindFilter, string> = {
    all: gt`All`,
    topic: gt`Topics`,
    note: gt`Notes`,
    statement: gt`Statements`,
    plan: gt`Plans`,
    observation: gt`Observations`,
  };
  return labels[filter];
}

function nodeKindLabel(kind: ContextAgentMemoryNodeKind, gt: Translate): string {
  const labels: Record<ContextAgentMemoryNodeKind, string> = {
    user: gt`User`,
    assistant: gt`Assistant`,
    tool_call: gt`Tool call`,
    tool_result: gt`Tool result`,
    file_observation: gt`File observation`,
    topic: gt`Topic`,
    note: gt`Note`,
    plan: gt`Plan`,
  };
  return labels[kind];
}

function assessmentLabel(
  assessment: ContextAgentMemoryEvidenceData["assessment"],
  gt: Translate,
): { readonly label: string; readonly danger: boolean; readonly warning: boolean } {
  const map: Record<
    ContextAgentMemoryEvidenceData["assessment"],
    { readonly label: string; readonly danger: boolean; readonly warning: boolean }
  > = {
    no_recorded_change: { label: gt`No recorded change`, danger: false, warning: false },
    recorded_change: { label: gt`Corrected or retracted`, danger: true, warning: false },
    context_changed: { label: gt`Ancestor context changed`, danger: false, warning: true },
    unresolved: { label: gt`Unconfirmed challenge pending`, danger: false, warning: true },
    untraced: { label: gt`No provenance trace`, danger: false, warning: false },
  };
  return map[assessment];
}

function SnippetText({ item }: { readonly item: ContextAgentMemorySearchItem }) {
  if (
    item.matchedSpan === null ||
    item.matchedSpan.length <= 0 ||
    item.matchedSpan.offset < 0 ||
    item.matchedSpan.offset >= item.snippet.length
  ) {
    return (
      <Text selectable textRole="footnote" className="text-foreground">
        {item.snippet}
      </Text>
    );
  }
  const start = item.matchedSpan.offset;
  const end = Math.min(item.snippet.length, start + item.matchedSpan.length);
  return (
    <Text selectable textRole="footnote" className="text-foreground">
      {item.snippet.slice(0, start)}
      <Text textRole="footnote" className="bg-card-alt font-t3-bold text-warning-foreground">
        {item.snippet.slice(start, end)}
      </Text>
      {item.snippet.slice(end)}
    </Text>
  );
}

/**
 * Project Knowledge Base browser on mobile: hybrid search, empty-query browse over meaningful
 * nodes, correction/retraction filtering, and the Evidence & Provenance Inspector.
 */
export function ContextAgentMobileMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projectId: string;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly backToWiki?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [draftQuery, setDraftQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<ContextAgentMemoryKindFilter>("all");
  const [crossProject, setCrossProject] = useState(false);
  const [challengedOnly, setChallengedOnly] = useState(false);
  const [offsetByNode, setOffsetByNode] = useState<Readonly<Record<string, number>>>({});

  const currentOffset =
    props.selectedNodeId === null ? 0 : (offsetByNode[props.selectedNodeId] ?? 0);

  const memoryQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectMemory({
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
        projectId: props.projectId,
        ...(submittedQuery.length > 0 ? { query: submittedQuery } : {}),
        kind: kindFilter,
        crossProject,
        challengedOnly,
        limit: 40,
      },
    }),
  );

  const evidenceQuery = useEnvironmentQuery(
    props.selectedNodeId === null
      ? null
      : contextAgentSettingsEnvironment.memoryEvidence({
          environmentId: props.environmentId,
          input: {
            instanceId: props.instanceId,
            projectId: props.projectId,
            nodeId: props.selectedNodeId,
            offset: currentOffset,
            crossProject,
          },
        }),
  );

  const setNodeOffset = (nodeId: string, nextOffset: number) => {
    setOffsetByNode((current) => ({ ...current, [nodeId]: Math.max(0, nextOffset) }));
  };

  const memoryData =
    memoryQuery.data !== null && isAvailableMemory(memoryQuery.data)
      ? memoryQuery.data.memory
      : null;
  const isUnsupported = memoryQuery.data !== null && isUnsupportedMemory(memoryQuery.data);

  const inspectorBody: ReactNode = (() => {
    if (props.selectedNodeId === null) {
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Select any memory node or follow a provenance link from the LLM Wiki to inspect its exact verbatim text, recorded corrections, and causal trace.`}
        </Text>
      );
    }
    if (evidenceQuery.error !== null) {
      return <Notice tone="danger" message={evidenceQuery.error} />;
    }
    if (evidenceQuery.data === null) {
      return (
        <View className="flex-row items-center gap-2 py-2">
          <AppActivityIndicator size="small" />
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Loading original evidence and provenance trace…`}
          </Text>
        </View>
      );
    }
    if (isUnsupportedEvidence(evidenceQuery.data)) {
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Update and restart the context-agent app to inspect original evidence and traces.`}
        </Text>
      );
    }
    if (isNotFoundEvidence(evidenceQuery.data)) {
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`This memory node was not found or is outside the selected project recall scope.`}
        </Text>
      );
    }
    const detail = evidenceQuery.data.detail;
    const assessment = assessmentLabel(detail.assessment, gt);
    return (
      <View className="gap-3">
        <View className="flex-row flex-wrap items-center gap-2">
          {props.backToWiki ? (
            <Button
              size="compact"
              icon="chevron.left"
              label={gt`Back to Wiki`}
              onPress={props.backToWiki}
            />
          ) : null}
          <Chip size="small" label={nodeKindLabel(detail.kind, gt)} />
          <Chip
            size="small"
            selected={assessment.danger || assessment.warning}
            label={assessment.label}
          />
        </View>

        <Text selectable textRole="caption" className="font-mono text-foreground-muted">
          {detail.nodeId}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {gt`Recorded`}: {formatMobileTimestamp(detail.createdAt)} · {gt`Characters`}:{" "}
          {detail.offset}-{detail.endOffset} / {detail.totalChars}
        </Text>

        <View className="rounded-xl border border-border-subtle bg-subtle p-3">
          <Text selectable textRole="caption" className="font-mono text-foreground">
            {detail.text}
          </Text>
        </View>

        <View className="flex-row flex-wrap gap-2">
          <Button
            size="compact"
            icon="doc.on.doc"
            label={gt`Copy text`}
            onPress={() => copyTextWithHaptic(detail.text, { target: "memory evidence" })}
          />
          <Button
            size="compact"
            label={gt`Previous page`}
            disabled={detail.offset <= 0 || evidenceQuery.isPending}
            onPress={() => setNodeOffset(detail.nodeId, Math.max(0, detail.offset - 4_000))}
          />
          <Button
            size="compact"
            label={gt`Next page`}
            disabled={!detail.hasMore || detail.nextOffset === null || evidenceQuery.isPending}
            onPress={() => {
              if (detail.nextOffset !== null) setNodeOffset(detail.nodeId, detail.nextOffset);
            }}
          />
          <Button
            size="compact"
            tone="text"
            label={gt`Close`}
            onPress={() => props.onSelectNode(null)}
          />
        </View>

        {detail.provenanceScopeLimited ? (
          <Text textRole="caption" className="text-foreground-muted">
            {gt`Some provenance nodes are outside the current recall scope.`}
          </Text>
        ) : null}

        {detail.trace.challengedBy.length > 0 ? (
          <View className="gap-2 rounded-xl border border-danger-border bg-subtle p-3">
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name="exclamationmark.triangle"
                size={14}
                tintColorClassName="accent-danger-foreground"
              />
              <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
                {gt`Recorded corrections & retractions`} ({detail.trace.challengedBy.length})
              </Text>
            </View>
            {detail.trace.challengedBy.map((entry) => (
              <View
                key={`${entry.id}-${entry.target}-${entry.relation}`}
                className="gap-1.5 rounded-lg bg-grouped-card p-2.5"
              >
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Chip
                    size="small"
                    selected
                    label={entry.relation === "retracts" ? gt`Retracts` : gt`Corrects`}
                  />
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {entry.id}
                  </Text>
                </View>
                {entry.reason ? (
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`Reason`}: {entry.reason}
                  </Text>
                ) : null}
                <Text selectable textRole="footnote" className="text-foreground">
                  {entry.snippet}
                </Text>
                <Button
                  size="compact"
                  label={gt`Jump to correcting statement`}
                  onPress={() => props.onSelectNode(entry.id)}
                />
              </View>
            ))}
          </View>
        ) : null}

        {detail.trace.unconfirmed.length > 0 ? (
          <View className="gap-2 rounded-xl border border-warning-border bg-card-alt p-3">
            <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
              {gt`Unconfirmed possible changes`} ({detail.trace.unconfirmed.length})
            </Text>
            {detail.trace.unconfirmed.map((entry) => (
              <View
                key={`${entry.id}-${entry.target}-${entry.possibleRelation}`}
                className="gap-1.5 rounded-lg bg-grouped-card p-2.5"
              >
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Chip
                    size="small"
                    label={
                      entry.possibleRelation === "retracts" ? gt`May retract` : gt`May correct`
                    }
                  />
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {entry.id}
                  </Text>
                </View>
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`Reason`}: {entry.reason}
                </Text>
                <Text selectable textRole="footnote" className="text-foreground">
                  {entry.snippet}
                </Text>
                <Button
                  size="compact"
                  label={gt`Inspect node`}
                  onPress={() => props.onSelectNode(entry.id)}
                />
              </View>
            ))}
          </View>
        ) : null}

        {detail.trace.chain.length > 0 ? (
          <View className="gap-1.5">
            <Text textRole="caption" className="font-t3-medium text-foreground-muted">
              {gt`Causal provenance chain`}
            </Text>
            {detail.trace.chain.map((step, index) => (
              <Pressable
                key={step.id}
                accessibilityRole="button"
                onPress={() => props.onSelectNode(step.id)}
                className="gap-1 rounded-xl border border-border-subtle bg-subtle p-2.5 active:opacity-70"
              >
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Chip size="small" label={index === 0 ? gt`Selected` : `${index}`} />
                  <Chip size="small" label={nodeKindLabel(step.kind, gt)} />
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {step.id}
                  </Text>
                </View>
                <Text textRole="footnote" numberOfLines={2} className="text-foreground">
                  {step.snippet}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    );
  })();

  return (
    <>
      <SettingsSection title={gt`Knowledge base & memory search`}>
        <View className="gap-3 px-4 py-3">
          {isUnsupported ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Update and restart the context-agent app to browse and search the project knowledge base.`}
            </Text>
          ) : null}

          {memoryData !== null ? (
            <View className="flex-row flex-wrap gap-1.5">
              <Chip
                size="small"
                label={`${gt`Total nodes`}: ${memoryData.counts.totalNodes.toLocaleString()}`}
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
            onSubmitEditing={() => setSubmittedQuery(draftQuery.trim())}
          />

          <View className="flex-row flex-wrap gap-2">
            <Button
              size="compact"
              tone="primary"
              icon="magnifyingglass"
              label={gt`Search`}
              disabled={memoryQuery.isPending}
              onPress={() => setSubmittedQuery(draftQuery.trim())}
            />
            {submittedQuery.length > 0 ? (
              <Button
                size="compact"
                label={gt`Clear`}
                onPress={() => {
                  setDraftQuery("");
                  setSubmittedQuery("");
                }}
              />
            ) : null}
            <Button
              size="compact"
              icon="arrow.clockwise"
              label={gt`Refresh`}
              onPress={memoryQuery.refresh}
            />
          </View>

          <View className="flex-row flex-wrap gap-1.5">
            {KIND_FILTERS.map((filter) => (
              <Chip
                key={filter}
                size="small"
                selected={kindFilter === filter}
                label={kindFilterLabel(filter, gt)}
                onPress={() => setKindFilter(filter)}
              />
            ))}
            <Chip
              size="small"
              selected={challengedOnly}
              label={gt`Corrected / Challenged only`}
              onPress={() => setChallengedOnly((current) => !current)}
            />
          </View>

          <View className="flex-row items-center justify-between gap-2 border-t border-border-subtle pt-2">
            <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
              {gt`Include allowed projects`}
            </Text>
            <ThemedSwitch
              accessibilityLabel={gt`Include allowed projects`}
              value={crossProject}
              onValueChange={setCrossProject}
            />
          </View>
        </View>
      </SettingsSection>

      <SettingsSection title={gt`Evidence & trace`}>
        <View className="px-4 py-3">{inspectorBody}</View>
      </SettingsSection>

      <SettingsSection title={gt`Results`}>
        <View className="gap-2 px-4 py-3">
          {memoryQuery.error !== null ? (
            <Notice tone="danger" message={memoryQuery.error} />
          ) : memoryData === null ? (
            memoryQuery.isPending ? (
              <View className="flex-row items-center gap-2 py-2">
                <AppActivityIndicator size="small" />
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Loading knowledge base…`}
                </Text>
              </View>
            ) : null
          ) : memoryData.items.length === 0 ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {memoryData.mode === "search"
                ? gt`No matching memory nodes were found for this query.`
                : gt`No stored memory nodes match the current filters yet.`}
            </Text>
          ) : (
            memoryData.items.map((item) => {
              const selected = props.selectedNodeId === item.nodeId;
              return (
                <View
                  key={`${item.projectId}-${item.nodeId}`}
                  className={cn(
                    "gap-2 rounded-xl border p-3",
                    selected ? "border-focus bg-card-alt" : "border-border-subtle bg-subtle",
                  )}
                >
                  <View className="flex-row flex-wrap items-center gap-1.5">
                    <Chip size="small" label={nodeKindLabel(item.kind, gt)} />
                    {item.fromOtherProject ? <Chip size="small" label={item.projectName} /> : null}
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
                    {formatMobileTimestamp(item.createdAt)} · {item.nodeId}
                  </Text>
                  {item.topics.length > 0 ? (
                    <View className="flex-row flex-wrap gap-1">
                      {item.topics.map((topic) => (
                        <Chip key={topic} size="small" label={topic} />
                      ))}
                    </View>
                  ) : null}
                  <Button
                    size="compact"
                    tone={selected ? "primary" : "secondary"}
                    label={gt`Inspect evidence & trace`}
                    onPress={() => props.onSelectNode(item.nodeId)}
                  />
                </View>
              );
            })
          )}
        </View>
      </SettingsSection>
    </>
  );
}
