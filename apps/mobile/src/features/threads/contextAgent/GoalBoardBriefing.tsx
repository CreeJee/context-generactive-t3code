import {
  hasBriefingToShow,
  type PreReleaseBriefingSources,
  preReleaseBriefingText,
} from "@t3tools/client-runtime/context-agent-board-content";
import type {
  ContextAgentDomainQuestions,
  ContextAgentPreReleaseBriefing,
} from "@t3tools/contracts/contextAgentBoard";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { GoalBoardFold } from "./GoalBoardFold";

/** Goal checkpoint ② briefing without code diffs: wiki diff, questions/defaults, and minor assumptions. */
export function PreReleaseBriefingBlock(props: PreReleaseBriefingSources) {
  const gt = useGT();
  const m = useMessages();
  const text = preReleaseBriefingText(props, m);
  return (
    <View className="gap-2.5 rounded-xl border border-border/60 bg-subtle p-3">
      <View className="gap-1">
        <Text className="font-t3-medium text-xs text-foreground">
          {gt`Wiki, ADR & vocabulary changes`}
        </Text>
        <Text selectable className="text-xs leading-normal text-foreground-muted">
          {text.wikiChanges}
        </Text>
      </View>

      <View className="gap-1">
        <Text className="font-t3-medium text-xs text-foreground">{gt`Questions & defaults`}</Text>
        {text.questions.length === 0 ? (
          <Text className="text-xs text-foreground-muted">{text.questionsNote}</Text>
        ) : (
          text.questions.map((question) => (
            <Text key={question.id} selectable className="text-xs text-foreground-muted">
              {question.line}
            </Text>
          ))
        )}
      </View>

      <View className="gap-1">
        <Text className="font-t3-medium text-xs text-foreground">{gt`Agent assumptions`}</Text>
        {text.assumptions.length === 0 ? (
          <Text className="text-xs text-foreground-muted">{text.assumptionsNote}</Text>
        ) : (
          text.assumptions.map((assumption) => (
            <Text
              key={assumption.id}
              selectable
              className="text-xs leading-normal text-foreground-muted"
            >
              <Text className="font-t3-medium text-foreground">{assumption.summary}</Text>
              {`: ${assumption.detail}`}
            </Text>
          ))
        )}
      </View>
    </View>
  );
}

/** Expandable Pre-Release Briefing shown on the mobile sheet when no Goal task's decision shows it. */
export function PreReleaseBriefingSection({
  briefing,
  questions,
}: {
  readonly briefing: ContextAgentPreReleaseBriefing;
  readonly questions?: ContextAgentDomainQuestions | undefined;
}) {
  const gt = useGT();
  if (!hasBriefingToShow(briefing)) return null;
  return (
    <View className="gap-1">
      <GoalBoardFold
        label={gt({
          context: "heading of the pre-release briefing on the Goal board",
        })`Pre-release briefing`}
        count={briefing.assumptions.length}
        startsOpen={false}
      >
        <PreReleaseBriefingBlock briefing={briefing} questions={questions} />
      </GoalBoardFold>
    </View>
  );
}
