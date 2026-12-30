import type { ContextAgentBoardAgentRole } from "@t3tools/contracts/contextAgentBoard";
import {
  BotIcon,
  ListChecksIcon,
  MergeIcon,
  ShieldCheckIcon,
  TargetIcon,
  type LucideIcon,
} from "lucide-react";

export const GOAL_TASK_AGENT_ROLE_ICONS = {
  goal_task: BotIcon,
  goal_task_verify: ListChecksIcon,
  expected_result_verify: TargetIcon,
  goal_verify: ShieldCheckIcon,
  goal_merge: MergeIcon,
} satisfies Record<ContextAgentBoardAgentRole, LucideIcon>;
