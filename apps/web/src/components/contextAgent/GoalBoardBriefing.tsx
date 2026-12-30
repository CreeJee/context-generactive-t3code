import {
  hasBriefingToShow,
  type PreReleaseBriefingSources,
  preReleaseBriefingText,
} from "@t3tools/client-runtime/context-agent-board-content";
import type {
  ContextAgentDomainQuestions,
  ContextAgentPreReleaseBriefing,
} from "@t3tools/contracts/contextAgentBoard";
import { T, useGT, useMessages } from "gt-react";

import { GoalBoardFold } from "./GoalBoardFold";

/** Goal checkpoint ② briefing without code diffs: wiki diff, questions/defaults, and minor assumptions. */
export function PreReleaseBriefingBlock(props: PreReleaseBriefingSources) {
  const gt = useGT();
  const m = useMessages();
  const text = preReleaseBriefingText(props, m);
  return (
    <div
      data-pre-release-briefing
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

/** Expandable Pre-Release Briefing shown alongside the board when no Goal task's decision shows it. */
export function PreReleaseBriefingSection({
  briefing,
  questions,
}: {
  readonly briefing: ContextAgentPreReleaseBriefing;
  readonly questions?: ContextAgentDomainQuestions | undefined;
}) {
  if (!hasBriefingToShow(briefing)) return null;
  return (
    <section aria-labelledby="context-agent-board-briefing" className="px-1 pt-1">
      <GoalBoardFold
        label={
          <T context="heading of the pre-release briefing on the Goal board">
            Pre-release briefing
          </T>
        }
        labelId="context-agent-board-briefing"
        count={briefing.assumptions.length === 0 ? null : briefing.assumptions.length}
        startsOpen={false}
      >
        <div className="px-2 pt-1">
          <PreReleaseBriefingBlock briefing={briefing} questions={questions} />
        </div>
      </GoalBoardFold>
    </section>
  );
}
