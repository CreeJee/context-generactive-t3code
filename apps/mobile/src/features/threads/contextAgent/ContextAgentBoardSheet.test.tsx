import {
  type ContextAgentGoalTask,
  type ContextAgentBoardSnapshot,
  ContextAgentCommand,
  ContextAgentCommandResult,
  ContextAgentDeveloperDecisionQuestion,
} from "@t3tools/contracts/contextAgentBoard";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Slot, board } = vi.hoisted(() => ({
  Slot: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  board: {
    snapshot: null as ContextAgentBoardSnapshot | null,
    canOperate: true,
    sent: [] as Array<unknown>,
  },
}));

vi.mock("react-native", () => ({
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <div onClick={onPress}>{children}</div>
  ),
  ScrollView: Slot,
  TextInput: (props: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
    accessibilityLabel?: string;
  }) => (
    <input
      value={props.value ?? ""}
      placeholder={props.placeholder}
      aria-label={props.accessibilityLabel}
      onChange={(event) => props.onChangeText?.(event.target.value)}
    />
  ),
  View: Slot,
}));
vi.mock("../../../lib/copyTextWithHaptic", () => ({
  copyTextWithHaptic: vi.fn(),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({ AppText: Slot }));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../../components/ui/ScreenContent", () => ({ ScreenContent: Slot }));
vi.mock("../../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../../lib/openExternalUrl", () => ({ tryOpenWebLink: async () => true }));
vi.mock("../SubagentStatusDot", () => ({ SubagentStatusDot: () => null }));
vi.mock("../../../state/contextAgentBoard", () => ({
  contextAgentBoardEnvironment: {
    board: () => "board",
    goalTask: () => "goal_task",
    command: "command",
  },
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: string | null) =>
    atom === "board"
      ? { isSuccess: true, data: board.snapshot, error: null }
      : { isSuccess: false, data: null, error: null },
}));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => board.canOperate }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async (request: unknown) => {
    board.sent.push(request);
    return AsyncResult.success(ContextAgentCommandResult.cases.DeveloperDecisionAnswered.make({}));
  },
}));

import { ContextAgentBoardSheet } from "./ContextAgentBoardSheet";

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");

const goalTask = (
  id: string,
  status: ContextAgentGoalTask["status"],
  approval: ContextAgentGoalTask["approval"] = null,
): ContextAgentGoalTask => ({
  id,
  number: Number(id.slice(1)),
  title: `Goal task ${id}`,
  status,
  suspended: false,
  approval,
  failures: 0,
  pendingReason: null,
  expectedResults: [],
  dependsOn: [],
});

const snapshot: ContextAgentBoardSnapshot = {
  sessionId: "session",
  goalInstanceId: "goal-1",
  agents: [],
  board: {
    goal: { statement: "Ship the parser", status: "active" },
    running: true,
    paused: false,
    orchestration: "healthy",
    plannerStalled: false,
    targetBranch: "main",
    merge: null,
    expectedResults: [],
    goalTasks: [
      goalTask("c1", "developer_decision"),
      goalTask("c2", "backlog", { review: { decision: "ask", reason: "It touches CI." } }),
    ],
  },
  decisions: [
    {
      requestId: "r1",
      goalInstanceId: "goal-1",
      goalTaskId: "c1",
      factsSeq: 3,
      factsChanged: false,
      question: ContextAgentDeveloperDecisionQuestion.cases.RetryExhausted.make({ attempts: 2 }),
      choices: ["requeue", "stop"],
      askedAt: "2026-12-06T10:00:00.000Z",
    },
    {
      requestId: "r2",
      goalInstanceId: "goal-1",
      goalTaskId: "goal-merge",
      factsSeq: 1,
      factsChanged: false,
      question: ContextAgentDeveloperDecisionQuestion.cases.MergeConflict.make({
        targetBranch: "main",
        files: ["a.ts"],
      }),
      choices: ["resolved", "stop"],
      askedAt: "2026-12-06T10:00:00.000Z",
    },
  ],
  approvals: [
    {
      id: "a1",
      subagentId: "goal-task-c1-g1",
      toolName: "run_command",
      detail: "rm -rf build",
      reason: "It deletes files.",
      askedBy: "review",
      askedAt: "2026-12-06T10:00:00.000Z",
    },
  ],
};

function renderSheet() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(<ContextAgentBoardSheet route={{ params: { environmentId, threadId } }} />),
  );
  return {
    container,
    buttons: () => [...container.querySelectorAll("button")].map((button) => button.textContent),
    press: (label: string) =>
      act(async () => {
        [...container.querySelectorAll("button")]
          .find((button) => button.textContent === label)
          ?.click();
      }),
    unmount: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("answers a Goal task's decision on its row and a merge's under Waiting for you", async () => {
  board.snapshot = snapshot;
  board.canOperate = true;
  board.sent = [];
  const sheet = renderSheet();
  try {
    // The merge's decision has no Goal task row, so it waits with the tool call above the Goal tasks.
    const waiting = [...sheet.container.querySelectorAll("div")].find(
      (element) => element.firstChild?.textContent === "Waiting for you",
    );
    expect(waiting?.textContent).toContain("Merging your branch into the Goal branch conflicted");
    expect(waiting?.textContent).toContain("rm -rf build");
    expect(waiting?.textContent).not.toContain("Every attempt of the Goal task failed");
    expect(sheet.buttons()).toEqual(
      expect.arrayContaining([
        "I resolved it; merge again",
        "Allow",
        "Deny",
        "Approve",
        "Cancel Goal task",
        "Try again",
      ]),
    );

    await sheet.press("Try again");
    expect(board.sent).toEqual([
      {
        environmentId,
        input: {
          threadId,
          command: ContextAgentCommand.cases.AnswerDeveloperDecision.make({
            requestId: "r1",
            goalInstanceId: "goal-1",
            goalTaskId: "c1",
            factsSeq: 3,
            kind: "RetryExhausted",
            choice: "requeue",
          }),
        },
      },
    ]);
  } finally {
    sheet.unmount();
  }
});

it("shows a read-only client what waits, without the answers", () => {
  board.snapshot = snapshot;
  board.canOperate = false;
  const sheet = renderSheet();
  try {
    expect(sheet.container.textContent).toContain("Every attempt of the Goal task failed");
    expect(sheet.container.textContent).toContain(
      "The reviewer asks you to decide: It touches CI.",
    );
    expect(sheet.container.textContent).toContain("rm -rf build");
    expect(sheet.buttons()).toEqual([]);
  } finally {
    sheet.unmount();
  }
});

it("renders Goal spec approval, domain questions, a spec verification decision and Goal merge briefing", async () => {
  board.snapshot = {
    sessionId: "session",
    goalInstanceId: "goal-1",
    agents: [],
    board: {
      goal: { statement: "Ship the parser", status: "active" },
      running: true,
      paused: false,
      orchestration: "healthy",
      plannerStalled: false,
      targetBranch: "main",
      merge: null,
      expectedResults: [],
      goalTasks: [],
    },
    decisions: [
      {
        requestId: "r-spec",
        goalInstanceId: "goal-1",
        goalTaskId: "@goal",
        factsSeq: 1,
        factsChanged: false,
        question: ContextAgentDeveloperDecisionQuestion.cases.SpecVerificationRejected.make({
          verification: "wiki_rule",
          rejections: 2,
          specSummary: "Exports parse(input: string): Ast",
          extractedSignature: "export function parse(input: string): void",
          rejectionReason: "Missing Ast return type",
        }),
        choices: ["redesign", "update_wiki"],
        askedAt: "2026-12-06T10:15:00.000Z",
      },
      {
        requestId: "r-release",
        goalInstanceId: "goal-1",
        goalTaskId: "@goal",
        factsSeq: 1,
        factsChanged: false,
        question: ContextAgentDeveloperDecisionQuestion.cases.GoalMergeReview.make({
          targetBranch: "main",
          protectedBranch: false,
          pullRequestAvailable: false,
          domainChanges: 1,
          adrChanges: 0,
          vocabularyChanges: 0,
          unansweredDefaults: 1,
          assumptions: 1,
        }),
        choices: ["merge", "rework"],
        askedAt: "2026-12-06T10:16:00.000Z",
      },
    ],
    approvals: [],
    wiki: {
      overlayStatus: "draft",
      hasSpec: true,
      approval: {
        goalInstanceId: "goal-1",
        specVersion: "draft-7",
        goalVersion: 1,
        planVersion: 1,
      },
      domainPages: [
        {
          slug: "parser",
          title: "Parser domain",
          summary: "Strict grammar",
          rules: [
            {
              slug: "parser",
              ruleId: "parser.strict",
              body: "Reject trailing tokens",
              provenance: { source: "user", quote: "No trailing junk" },
              specAnchor: null,
            },
          ],
        },
      ],
      knowledgeArticles: [],
      adrs: [],
      vocabularyEntries: [],
      removedEntries: [
        {
          kind: "domain_rule",
          key: "parser/parser.loose",
          name: "parser/parser.loose Skip trailing tokens",
        },
      ],
      conflicts: [],
    },
    questions: {
      questions: [
        {
          questionId: "q1",
          number: 1,
          recipientRole: "PM",
          origin: "new_spec",
          question: "Keep strict mode on?",
          context: "",
          choices: [
            { id: "yes", label: "Yes", experience: "Safer", buildCost: "Low" },
            { id: "no", label: "No", experience: "Lenient", buildCost: "Low" },
          ],
          defaultChoiceId: "yes",
          defaultRationale: "Safer default",
          affectedRuleIds: ["parser.strict"],
          affectedGoalTaskIds: [],
          answer: null,
        },
      ],
      reconcilingCount: 0,
      bundles: [{ recipientRole: "PM", questionIds: ["q1"], copyText: "#1 Keep strict?" }],
      allCopyText: "#1 Keep strict?",
    },
    briefing: {
      overlayStatus: "draft",
      summaryMarkdown: "## 위키 변경 요약\n- 추가: parser.strict",
      assumptions: [
        {
          assumptionId: "a1",
          summary: "UTF-8 input only",
          rationale: "Standard source files",
          goalTaskId: null,
          recordedBy: "planner",
          createdAt: "2026-12-06T10:14:00.000Z",
        },
      ],
      canRelease: false,
    },
  };
  board.canOperate = true;
  board.sent = [];
  const sheet = renderSheet();
  try {
    expect(sheet.container.textContent).toContain("export function parse(input: string): void");
    expect(sheet.container.textContent).toContain("UTF-8 input only");
    expect(sheet.container.textContent).toContain("Domain pages: 1 · Removed: 1");
    expect(sheet.container.textContent).toContain(
      "Domain rule parser/parser.loose Skip trailing tokens",
    );
    expect(sheet.buttons()).toEqual(
      expect.arrayContaining([
        "Approve spec",
        "Redesign the code",
        "Update the wiki spec",
        "Merge now",
        "Send back for rework",
        "Copy all",
        "Send answer",
      ]),
    );
    await sheet.press("Approve spec");
    await sheet.press("Send answer");
    expect(board.sent).toEqual([
      {
        environmentId,
        input: {
          threadId,
          command: ContextAgentCommand.cases.ApproveWikiOverlay.make({
            approval: {
              goalInstanceId: "goal-1",
              specVersion: "draft-7",
              goalVersion: 1,
              planVersion: 1,
            },
          }),
        },
      },
      {
        environmentId,
        input: {
          threadId,
          command: ContextAgentCommand.cases.AnswerDomainQuestion.make({
            questionId: "q1",
            choiceId: "yes",
          }),
        },
      },
    ]);
  } finally {
    sheet.unmount();
  }
});

it("renders Plan approval, allGoalTasksSuspended notice, short commitSha, and suspend and resume buttons", async () => {
  board.snapshot = {
    sessionId: "session",
    goalInstanceId: "goal-1",
    agents: [],
    board: {
      goal: { statement: "Ship the parser", status: "active" },
      running: false,
      paused: false,
      orchestration: "healthy",
      plannerStalled: false,
      stageOnly: true,
      approval: {
        goalInstanceId: "goal-1",
        specVersion: "draft-7",
        goalVersion: 1,
        planVersion: 1,
      },
      planStatus: "ready",
      allGoalTasksSuspended: false,
      targetBranch: "main",
      merge: null,
      expectedResults: [],
      goalTasks: [
        { ...goalTask("c1", "ready"), suspended: false },
        { ...goalTask("c2", "backlog"), suspended: true },
        { ...goalTask("c3", "done"), commitSha: "abcdef1234567890" },
      ],
    },
    decisions: [],
    approvals: [],
  };
  board.canOperate = true;
  board.sent = [];
  const sheet = renderSheet();
  try {
    expect(sheet.container.textContent).toContain(
      "The Plan is ready for your review before Goal tasks start.",
    );
    await sheet.press("Approve Plan and start board");

    const openGoalTask = async (title: string) => {
      const label = [...sheet.container.querySelectorAll("div")].find(
        (element) => element.textContent === title,
      );
      await act(async () => {
        label?.click();
      });
    };

    await openGoalTask("Goal task c1");
    await openGoalTask("Goal task c2");
    await openGoalTask("Done");
    await openGoalTask("Goal task c3");
    expect(sheet.container.textContent).toContain("Commit abcdef12");
    await sheet.press("Suspend");
    await sheet.press("Resume");

    expect(board.sent).toEqual([
      {
        environmentId,
        input: {
          threadId,
          command: ContextAgentCommand.cases.StartBoard.make({
            approval: {
              goalInstanceId: "goal-1",
              specVersion: "draft-7",
              goalVersion: 1,
              planVersion: 1,
            },
            retry: false,
          }),
        },
      },
      {
        environmentId,
        input: {
          threadId,
          command: ContextAgentCommand.cases.SuspendGoalTask.make({ goalTaskId: "c1" }),
        },
      },
      {
        environmentId,
        input: {
          threadId,
          command: ContextAgentCommand.cases.ResumeGoalTask.make({ goalTaskId: "c2" }),
        },
      },
    ]);
  } finally {
    sheet.unmount();
  }

  board.snapshot = {
    ...board.snapshot,
    board: {
      ...board.snapshot.board!,
      running: true,
      stageOnly: false,
      planStatus: "executing",
      allGoalTasksSuspended: true,
      unverifiedCount: 2,
    },
  };
  board.sent = [];
  const suspendedSheet = renderSheet();
  try {
    expect(suspendedSheet.container.textContent).toContain(
      "The board is waiting. Resume a suspended Goal task to continue.",
    );
    expect(suspendedSheet.container.textContent).toContain("2 items remain unverified.");
    await suspendedSheet.press("Verify again");
    expect(board.sent).toEqual([
      {
        environmentId,
        input: { threadId, command: ContextAgentCommand.cases.RetryVerification.make({}) },
      },
    ]);
  } finally {
    suspendedSheet.unmount();
  }
});
