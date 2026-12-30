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
  ContextAgentDomainQuestionResolution,
} from "@t3tools/contracts/contextAgentBoard";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, MessageCircleQuestionIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { type GoalBoardAccess, useBoardCommand } from "./GoalBoardAnswers";

const RESOLUTION_VARIANTS = {
  confirmed_default: "success",
  applied_pre_merge: "success",
  reconciling: "warning",
  unapplied_post_merge: "info",
} as const satisfies Record<ContextAgentDomainQuestionResolution, string>;

function CopyTextButton({ text, label }: { readonly text: string; readonly label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button size="xs" variant="outline" onClick={() => copyToClipboard(text, undefined)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? gt`Copied` : label}
    </Button>
  );
}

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
    <li
      data-domain-question={question.questionId}
      className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-background/40 p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-2xs text-muted-foreground">#{question.number}</span>
        <span className="font-medium text-muted-foreground">{question.recipientRole}</span>
        <Badge size="sm" variant="outline">
          {m(QUESTION_ORIGIN_LABELS[question.origin])}
        </Badge>
        {question.answer === null ? null : (
          <Badge size="sm" variant={RESOLUTION_VARIANTS[question.answer.resolution]}>
            {m(QUESTION_RESOLUTION_LABELS[question.answer.resolution])}
          </Badge>
        )}
      </div>

      <p className="font-medium wrap-anywhere text-foreground/90">{question.question}</p>
      {question.context === "" ? null : (
        <p className="wrap-anywhere text-muted-foreground">{question.context}</p>
      )}

      <ul className="flex flex-col gap-1">
        {question.choices.map((choice) => {
          const isDefault = choice.id === question.defaultChoiceId;
          const isSelected = activeChoiceId === choice.id;
          return (
            <li
              key={choice.id}
              className={cn(
                "flex flex-col gap-0.5 rounded-md border px-2 py-1",
                isSelected ? "border-ring bg-accent/35" : "border-border/50",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                {props.canOperate ? (
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setChoiceDraft(choice.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-foreground/90 outline-none focus-visible:underline"
                  >
                    <span>{choice.label}</span>
                  </button>
                ) : (
                  <span className="font-medium text-foreground/90">{choice.label}</span>
                )}
                {isDefault ? (
                  <Badge size="sm" variant="secondary">
                    {gt({ context: "default choice of a domain question" })`Default`}
                  </Badge>
                ) : null}
              </div>
              <p className="wrap-anywhere text-2xs text-muted-foreground">
                {choice.experience} · {choice.buildCost}
              </p>
            </li>
          );
        })}
      </ul>

      <p className="text-2xs text-muted-foreground">
        {gt`Default rationale: ${{ rationale: question.defaultRationale }}`}
      </p>

      {question.answer === null ? null : (
        <div className="flex flex-col gap-1 rounded-md bg-muted/40 p-2">
          <p className="text-foreground/85">
            {gt`Recorded answer: ${{ choice: questionChoiceLabel(question, question.answer.choiceId) }}`}
          </p>
          {question.answer.note === null ? null : (
            <p className="wrap-anywhere text-muted-foreground">{question.answer.note}</p>
          )}
          {question.answer.suggestedGoal === null ? null : (
            <div className="mt-0.5 border-s-2 border-info ps-2">
              <p className="font-medium text-info-foreground">{gt`Follow-up Goal suggested`}</p>
              <p className="wrap-anywhere text-foreground/90">
                {question.answer.suggestedGoal.statement}
              </p>
              <p className="wrap-anywhere text-muted-foreground">
                {question.answer.suggestedGoal.rationale}
              </p>
            </div>
          )}
        </div>
      )}

      {props.canOperate ? (
        <div className="flex flex-col gap-1.5 pt-0.5">
          <Input
            size="compact"
            value={noteValue}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder={gt`Optional note for the team…`}
            aria-label={gt`Note for question #${{ number: question.number }}`}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={command.busy || activeChoiceId.trim() === ""}
              onClick={() => void send()}
            >
              {m(answer.label)}
            </Button>
            {command.busy ? <Spinner size="xs" /> : null}
          </div>
          {command.status}
        </div>
      ) : null}
    </li>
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
    <section
      aria-labelledby="context-agent-board-questions"
      data-board-questions
      className="flex flex-col gap-2 px-3 pt-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageCircleQuestionIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <h3
            id="context-agent-board-questions"
            className="text-2xs font-medium text-muted-foreground select-none"
          >
            <T context="heading of a context-agent Goal's domain questions">Domain questions</T>
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {questions.allCopyText === "" ? null : (
            <CopyTextButton text={questions.allCopyText} label={gt`Copy all`} />
          )}
          {questions.bundles.length > 1
            ? questions.bundles.map((bundle) => (
                <CopyTextButton
                  key={bundle.recipientRole}
                  text={bundle.copyText}
                  label={gt`Copy for ${{ role: bundle.recipientRole }}`}
                />
              ))
            : null}
        </div>
      </div>

      {questions.reconcilingCount === 0 ? null : (
        <p className="text-xs text-warning-foreground">
          {gt`${{ count: questions.reconcilingCount }} answers are still reconciling against Goal tasks.`}
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {questions.questions.map((question) => (
          <QuestionRow key={question.questionId} {...props} question={question} />
        ))}
      </ul>
    </section>
  );
}
