import {
  type ContextAgentBoardCard,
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
    card: () => "card",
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

const card = (
  id: string,
  status: ContextAgentBoardCard["status"],
  approval: ContextAgentBoardCard["approval"] = null,
): ContextAgentBoardCard => ({
  id,
  number: Number(id.slice(1)),
  title: `Card ${id}`,
  status,
  held: false,
  approval,
  failures: 0,
  stop: null,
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
    cards: [
      card("c1", "developer_decision"),
      card("c2", "backlog", { review: { decision: "ask", reason: "It touches CI." } }),
    ],
  },
  decisions: [
    {
      requestId: "r1",
      goalInstanceId: "goal-1",
      cardId: "c1",
      factsSeq: 3,
      factsChanged: false,
      question: ContextAgentDeveloperDecisionQuestion.cases.RetryExhausted.make({ attempts: 2 }),
      choices: ["requeue", "stop"],
      askedAt: "2026-12-06T10:00:00.000Z",
    },
    {
      requestId: "r2",
      goalInstanceId: "goal-1",
      cardId: "goal-merge",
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
      subagentId: "card-c1-g1",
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

it("answers a card's decision on its row and a merge's under Waiting for you", async () => {
  board.snapshot = snapshot;
  board.canOperate = true;
  board.sent = [];
  const sheet = renderSheet();
  try {
    // The merge's decision has no card row, so it waits with the tool call above the cards.
    const waiting = [...sheet.container.querySelectorAll("div")].find(
      (element) => element.firstChild?.textContent === "Waiting for you",
    );
    expect(waiting?.textContent).toContain("Merging your branch into the Goal branch conflicted");
    expect(waiting?.textContent).toContain("rm -rf build");
    expect(waiting?.textContent).not.toContain("Every attempt of the card failed");
    expect(sheet.buttons()).toEqual(
      expect.arrayContaining([
        "I resolved it; merge again",
        "Allow",
        "Deny",
        "Approve",
        "Cancel card",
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
            cardId: "c1",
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
    expect(sheet.container.textContent).toContain("Every attempt of the card failed");
    expect(sheet.container.textContent).toContain(
      "The reviewer asks you to decide: It touches CI.",
    );
    expect(sheet.container.textContent).toContain("rm -rf build");
    expect(sheet.buttons()).toEqual([]);
  } finally {
    sheet.unmount();
  }
});

it("renders Checkpoint 1, domain questions, a spec verification decision and Checkpoint 2 briefing", async () => {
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
      cards: [],
    },
    decisions: [
      {
        requestId: "r-spec",
        goalInstanceId: "goal-1",
        cardId: "@goal",
        factsSeq: 1,
        factsChanged: false,
        question: ContextAgentDeveloperDecisionQuestion.cases.SpecVerificationRejected.make({
          verification: "interface",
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
        cardId: "@goal",
        factsSeq: 1,
        factsChanged: false,
        question: ContextAgentDeveloperDecisionQuestion.cases.PreReleaseReview.make({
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
          affectedCardIds: [],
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
          cardId: null,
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
          command: ContextAgentCommand.cases.ApproveWikiOverlay.make({}),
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

it("renders staged start control, allHeld notice, short commitSha, and card hold toggle", async () => {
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
      planStatus: "ready",
      allHeld: false,
      targetBranch: "main",
      merge: null,
      expectedResults: [],
      cards: [
        { ...card("c1", "ready"), held: false },
        { ...card("c2", "backlog"), held: true },
        { ...card("c3", "done"), commitSha: "abcdef1234567890" },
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
      "The Plan is ready for your review before cards start.",
    );
    await sheet.press("Start board");

    const openCard = async (title: string) => {
      const label = [...sheet.container.querySelectorAll("div")].find(
        (element) => element.textContent === title,
      );
      await act(async () => {
        label?.click();
      });
    };

    await openCard("Card c1");
    await openCard("Card c2");
    await openCard("Done");
    await openCard("Card c3");
    expect(sheet.container.textContent).toContain("Commit abcdef12");
    await sheet.press("Put on hold");
    await sheet.press("Release hold");

    expect(board.sent).toEqual([
      {
        environmentId,
        input: { threadId, command: ContextAgentCommand.cases.StartBoard.make({}) },
      },
      {
        environmentId,
        input: { threadId, command: ContextAgentCommand.cases.HoldCard.make({ cardId: "c1" }) },
      },
      {
        environmentId,
        input: { threadId, command: ContextAgentCommand.cases.ReleaseCard.make({ cardId: "c2" }) },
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
      allHeld: true,
      unjudgedVerifications: 2,
    },
  };
  board.sent = [];
  const heldSheet = renderSheet();
  try {
    expect(heldSheet.container.textContent).toContain(
      "All remaining cards are on hold: release a card to continue.",
    );
    expect(heldSheet.container.textContent).toContain(
      "2 verifications ended without a verdict and wait to run again.",
    );
    await heldSheet.press("Verify again");
    expect(board.sent).toEqual([
      {
        environmentId,
        input: { threadId, command: ContextAgentCommand.cases.RerunUnjudgedVerifications.make({}) },
      },
    ]);
  } finally {
    heldSheet.unmount();
  }
});
