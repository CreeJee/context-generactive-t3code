import {
  domainQuestionAnswer,
  questionChoiceLabel,
} from "@t3tools/client-runtime/context-agent-board-content";
import {
  QUESTION_ORIGIN_LABELS,
  QUESTION_RESOLUTION_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import type {
  ContextAgentDomainQuestion,
  ContextAgentDomainQuestions,
} from "@t3tools/contracts/contextAgentBoard";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { AnswerRow, type GoalBoardAccess, useBoardCommand } from "./GoalBoardAnswers";
import { GoalBoardHeading } from "./GoalBoardFold";

function QuestionRow(props: GoalBoardAccess & { readonly question: ContextAgentDomainQuestion }) {
  const { question } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  const [choiceDraft, setChoiceDraft] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const activeChoiceId = choiceDraft ?? question.answer?.choiceId ?? question.defaultChoiceId;
  const noteValue = noteDraft ?? question.answer?.note ?? "";
  const answer = domainQuestionAnswer(question, activeChoiceId, noteValue);
  const send = async () => {
    if (!(await command.run(answer.command))) return;
    setChoiceDraft(null);
    setNoteDraft(null);
  };

  return (
    <View className="gap-2 rounded-2xl border border-border bg-card-alt p-3">
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Text className="font-mono text-2xs text-foreground-muted">#{question.number}</Text>
        <Text className="font-t3-medium text-xs text-foreground-secondary">
          {question.recipientRole}
        </Text>
        <Text className="text-2xs text-foreground-muted">
          {m(QUESTION_ORIGIN_LABELS[question.origin])}
        </Text>
        {question.answer === null ? null : (
          <Text className="text-2xs text-warning-foreground">
            {m(QUESTION_RESOLUTION_LABELS[question.answer.resolution])}
          </Text>
        )}
      </View>

      <Text selectable className="font-t3-medium text-sm text-foreground">
        {question.question}
      </Text>
      {question.context === "" ? null : (
        <Text selectable className="text-xs leading-normal text-foreground-muted">
          {question.context}
        </Text>
      )}

      <View className="gap-1.5">
        {question.choices.map((choice) => {
          const isDefault = choice.id === question.defaultChoiceId;
          const isSelected = activeChoiceId === choice.id;
          return (
            <Pressable
              key={choice.id}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              disabled={!props.canOperate}
              onPress={() => setChoiceDraft(choice.id)}
              className={cn(
                "gap-0.5 rounded-xl border px-2.5 py-2",
                isSelected ? "border-focus bg-subtle" : "border-border",
              )}
            >
              <Text className="font-t3-medium text-xs text-foreground">
                {choice.label}
                {isDefault ? " · " : null}
                {isDefault ? gt({ context: "default choice of a domain question" })`Default` : null}
              </Text>
              <Text className="text-2xs text-foreground-muted">
                {`${choice.experience} · ${choice.buildCost}`}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text className="text-2xs text-foreground-muted">
        {gt`Default rationale: ${{ rationale: question.defaultRationale }}`}
      </Text>

      {question.answer === null ? null : (
        <View className="gap-1 rounded-xl bg-subtle p-2.5">
          <Text className="text-xs text-foreground">
            {gt`Recorded answer: ${{ choice: questionChoiceLabel(question, question.answer.choiceId) }}`}
          </Text>
          {question.answer.note === null ? null : (
            <Text selectable className="text-xs text-foreground-muted">
              {question.answer.note}
            </Text>
          )}
          {question.answer.suggestedGoal === null ? null : (
            <View className="border-l-2 border-focus pl-2">
              <Text className="font-t3-medium text-xs text-foreground">
                {gt`Follow-up Goal suggested`}
              </Text>
              <Text selectable className="text-xs text-foreground">
                {question.answer.suggestedGoal.statement}
              </Text>
              <Text selectable className="text-xs text-foreground-muted">
                {question.answer.suggestedGoal.rationale}
              </Text>
            </View>
          )}
        </View>
      )}

      {props.canOperate ? (
        <View className="gap-2">
          <TextInput
            value={noteValue}
            onChangeText={setNoteDraft}
            placeholder={gt`Optional note for the team…`}
            accessibilityLabel={gt`Note for question #${{ number: question.number }}`}
            className="min-h-9 rounded-xl border border-input-border bg-input px-3 py-1.5 text-xs text-foreground"
          />
          <AnswerRow busy={command.busy}>
            <Button
              size="compact"
              tone="secondary"
              label={m(answer.label)}
              disabled={command.busy || activeChoiceId.trim() === ""}
              onPress={() => void send()}
            />
          </AnswerRow>
          {command.status}
        </View>
      ) : null}
    </View>
  );
}

/** Numbered self-contained domain questions with role copy bundles and 4-A answer inputs. */
export function QuestionsSection(
  props: GoalBoardAccess & { readonly questions: ContextAgentDomainQuestions },
) {
  const { questions } = props;
  const gt = useGT();
  if (questions.questions.length === 0) return null;

  return (
    <View className="gap-2.5">
      <GoalBoardHeading>
        <T context="heading of a context-agent Goal's domain questions">Domain questions</T>
      </GoalBoardHeading>
      <View className="flex-row flex-wrap items-center gap-2">
        {questions.allCopyText === "" ? null : (
          <Button
            size="compact"
            tone="secondary"
            label={gt`Copy all`}
            onPress={() =>
              copyTextWithHaptic(questions.allCopyText, {
                target: "domain questions",
                feedback: "selection",
              })
            }
          />
        )}
        {questions.bundles.length > 1
          ? questions.bundles.map((bundle) => (
              <Button
                key={bundle.recipientRole}
                size="compact"
                tone="secondary"
                label={gt`Copy for ${{ role: bundle.recipientRole }}`}
                onPress={() =>
                  copyTextWithHaptic(bundle.copyText, {
                    target: bundle.recipientRole,
                    feedback: "selection",
                  })
                }
              />
            ))
          : null}
      </View>
      {questions.reconcilingCount === 0 ? null : (
        <Text className="text-xs text-warning-foreground">
          {gt`${{ count: questions.reconcilingCount }} answers are still reconciling against Goal tasks.`}
        </Text>
      )}
      {questions.questions.map((question) => (
        <QuestionRow key={question.questionId} {...props} question={question} />
      ))}
    </View>
  );
}
