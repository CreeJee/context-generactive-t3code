import {
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  type ContextAgentMemoryNodeKind,
} from "@t3tools/contracts/contextAgentSettings";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import type { ContextAgentProjectTarget } from "./contextAgentKnowledgeJobs";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

type Translate = ReturnType<typeof useGT>;

const isUnsupportedEvidence = ContextAgentMemoryEvidenceResult.guards.Unsupported;
const isNotFoundEvidence = ContextAgentMemoryEvidenceResult.guards.NotFound;

export function nodeKindLabel(kind: ContextAgentMemoryNodeKind, gt: Translate): string {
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

/** The original text of one memory, what corrected it since, and what it came from. */
export function ContextAgentMobileEvidenceSheet(props: {
  readonly target: ContextAgentProjectTarget;
  readonly nodeId: string | null;
  readonly crossProject: boolean;
  readonly onSelectNode: (nodeId: string | null) => void;
}) {
  const gt = useGT();
  if (props.nodeId === null) return null;
  return (
    <Sheet title={gt`Evidence & trace`} onClose={() => props.onSelectNode(null)}>
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 16 }}>
        <Evidence
          target={props.target}
          nodeId={props.nodeId}
          crossProject={props.crossProject}
          onSelectNode={props.onSelectNode}
        />
      </SheetScrollView>
    </Sheet>
  );
}

function Evidence(props: {
  readonly target: ContextAgentProjectTarget;
  readonly nodeId: string;
  readonly crossProject: boolean;
  readonly onSelectNode: (nodeId: string) => void;
}) {
  const gt = useGT();
  const { nodeId, crossProject, onSelectNode } = props;
  const { environmentId, instanceId, projectId } = props.target;
  const [offsetByNode, setOffsetByNode] = useState<Readonly<Record<string, number>>>({});
  const evidenceQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.memoryEvidence({
      environmentId,
      input: { instanceId, projectId, nodeId, offset: offsetByNode[nodeId] ?? 0, crossProject },
    }),
  );
  const setNodeOffset = (id: string, nextOffset: number) => {
    setOffsetByNode((current) => ({ ...current, [id]: Math.max(0, nextOffset) }));
  };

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
                onPress={() => onSelectNode(entry.id)}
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
                  label={entry.possibleRelation === "retracts" ? gt`May retract` : gt`May correct`}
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
                onPress={() => onSelectNode(entry.id)}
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
              onPress={() => onSelectNode(step.id)}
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
}
