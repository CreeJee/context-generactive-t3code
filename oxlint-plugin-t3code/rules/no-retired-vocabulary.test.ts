import { describe } from "@effect/vitest";
import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-retired-vocabulary");

describe("t3code/no-retired-vocabulary", () => {
  rule.valid(
    "allows ordinary verbs, progress and protocol fields",
    `
    function runTests(sessionId: string, runId: string) {
      const stepByStep = "Run tests step by step";
      return [sessionId, runId, stepByStep, event.outcome, runGoalTask()];
    }
  `,
  );
  rule.invalid("flags a Goal unit named like a conversation execution", "type GoalRun = string;");
  rule.invalid("catches plural names", "type GoalTaskRuns = string[];");
  rule.invalid("checks quoted keys", 'const config = { "goal_run": 1 };');
  rule.invalid("catches a suffixed field", "interface Plan { firstPlanStepId: string }");
  rule.invalid("checks a tool name", 'tool("read_goal_outcome", {});');
  rule.invalid("checks a function name", "function startRunLoop() {}");
  rule.invalid("checks variable names", "const commandOutcome = 1;");
});
