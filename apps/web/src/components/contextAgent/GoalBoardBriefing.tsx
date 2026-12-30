import {
  hasBriefingToShow,
  type GoalMergeBriefingSources,
  goalMergeBriefingText,
} from "@t3tools/client-runtime/context-agent-board-content";
import type {
  ContextAgentDomainQuestions,
  ContextAgentGoalMergeBriefing,
} from "@t3tools/contracts/contextAgentBoard";
import { T, useGT, useMessages } from "gt-react";

import { GoalBoardFold } from "./GoalBoardFold";

/** Goal merge briefing without code diffs: wiki diff, questions/defaults, and minor assumptions. */
export function GoalMergeBriefingBlock(props: GoalMergeBriefingSources) {
  const gt = useGT();
  const m = useMessages();
  const text = goalMergeBriefingText(props, m);
  return (
    <div
      data-goal-merge-briefing
      className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/60 p-2 text-xs"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground/85">{gt`Wiki, ADR & vocabulary changes`}</p>
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
          {text.wikiChanges}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground/85">{gt`Questions & defaults`}</p>
        {text.questions.length === 0 ? (
          <p className="text-muted-foreground">{text.questionsNote}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {text.questions.map((question) => (
              <li key={question.id} className="wrap-anywhere">
                {question.line}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground/85">{gt`Agent assumptions`}</p>
        {text.assumptions.length === 0 ? (
          <p className="text-muted-foreground">{text.assumptionsNote}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {text.assumptions.map((assumption) => (
              <li key={assumption.id} className="wrap-anywhere">
                <span className="font-medium text-foreground/80">{assumption.summary}</span>
                {`: ${assumption.detail}`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Expandable Goal Merge Briefing shown alongside the board when no Goal task's decision shows it. */
export function GoalMergeBriefingSection({
  briefing,
  questions,
}: {
  readonly briefing: ContextAgentGoalMergeBriefing;
  readonly questions?: ContextAgentDomainQuestions | undefined;
}) {
  if (!hasBriefingToShow(briefing)) return null;
  return (
    <section aria-labelledby="context-agent-board-briefing" className="px-1 pt-1">
      <GoalBoardFold
        label={
          <T context="heading of the Goal merge briefing on the Goal board">Goal Merge Briefing</T>
        }
        labelId="context-agent-board-briefing"
        count={briefing.assumptions.length === 0 ? null : briefing.assumptions.length}
        startsOpen={false}
      >
        <div className="px-2 pt-1">
          <GoalMergeBriefingBlock briefing={briefing} questions={questions} />
        </div>
      </GoalBoardFold>
    </section>
  );
}
