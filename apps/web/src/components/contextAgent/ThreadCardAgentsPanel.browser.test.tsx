import "~/index.css";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type ContextAgentBoardAgent,
  type ContextAgentBoardCard,
  type ContextAgentBoardUpdate,
  type ContextAgentCardAgentUpdate,
  type ContextAgentCardDetailsResult,
  ContextAgentCommand,
  ContextAgentCommandError,
  ContextAgentCommandResult,
  ContextAgentDecisionQuestion,
} from "@t3tools/contracts/contextAgentBoard";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  driver: "contextAgent",
  board: null as ContextAgentBoardUpdate,
  subscribed: [] as unknown[],
  transcripts: {} as Record<string, ContextAgentCardAgentUpdate>,
  transcriptLimits: [] as number[],
  canOperate: true,
  commands: [] as unknown[],
  /** A refusal the next command gets, instead of its result. */
  refusal: null as ContextAgentCommandError["reason"] | null,
  cardDetails: {} as Record<string, ContextAgentCardDetailsResult>,
}));

vi.mock(import("../../state/entities"), () => ({
  useQuietThreadShell: (() => ({ id: "thread", providerInstanceId: "agent" })) as never,
}));
vi.mock(import("../../state/environments"), () => ({
  useEnvironmentProvidersIgnoringCheckedAt: () =>
    new Map([
      [
        EnvironmentId.make("environment"),
        [
          {
            instanceId: ProviderInstanceId.make("agent"),
            driver: ProviderDriverKind.make(state.driver),
          } as ServerProvider,
        ],
      ],
    ]),
}));
// The atoms stand in for their own targets, which the query mock below reads.
vi.mock(import("../../state/contextAgentBoard"), () => ({
  contextAgentBoardEnvironment: {
    board: ((target: unknown) => {
      state.subscribed.push(target);
      return target;
    }) as never,
    cardAgent: ((target: { readonly input: { readonly limit: number } }) => {
      state.transcriptLimits.push(target.input.limit);
      return target;
    }) as never,
    card: ((target: unknown) => target) as never,
    attention: ((target: unknown) => target) as never,
    command: {} as never,
  },
}));
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((
    target: { readonly input: { readonly subagentId?: string; readonly cardId?: string } } | null,
  ) => {
    const subagentId = target?.input.subagentId;
    const cardId = target?.input.cardId;
    return {
      data:
        target === null
          ? null
          : subagentId !== undefined
            ? (state.transcripts[subagentId] ?? null)
            : cardId !== undefined
              ? (state.cardDetails[cardId] ?? null)
              : state.board,
      isSuccess: target !== null,
      error: null,
    };
  }) as never,
}));
vi.mock(import("../../state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: (() =>
    (value: { readonly input: { readonly command: ContextAgentCommand } }) => {
      state.commands.push(value.input);
      const reason = state.refusal;
      state.refusal = null;
      if (reason !== null) {
        return Promise.resolve(
          AsyncResult.failure(
            Cause.fail(new ContextAgentCommandError({ reason, message: reason })),
          ),
        );
      }
      const results = ContextAgentCommandResult.cases;
      const result: ContextAgentCommandResult = ContextAgentCommand.match(value.input.command, {
        SendCardAgentMessage: () => results.CardAgentMessageSent.make({ delivery: "queued" }),
        AnswerDecision: () => results.DecisionAnswered.make({}),
        ApproveCard: () => results.CardApproved.make({}),
        CancelCard: () => results.CardCancelled.make({ requested: false }),
        AnswerApproval: () => results.ApprovalAnswered.make({}),
        RestartLoop: () => results.LoopRestarted.make({}),
        RerunUnjudgedVerifications: () => results.UnjudgedVerificationsRerun.make({}),
        HoldCard: () => results.CardHoldChanged.make({ held: true }),
        ReleaseCard: () => results.CardHoldChanged.make({ held: false }),
        StartBoard: () => results.BoardStarted.make({}),
        ApproveWikiOverlay: () => results.WikiOverlayChanged.make({ overlayStatus: "approved" }),
        ReopenWikiOverlay: () => results.WikiOverlayChanged.make({ overlayStatus: "draft" }),
        AnswerDomainQuestion: () =>
          results.DomainQuestionAnswered.make({ resolution: "reconciling" }),
      });
      return Promise.resolve(AsyncResult.success(result));
    }) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.canOperate,
}));
// The chat's renderer loads its highlighter; a message only has to reach the page.
vi.mock(import("../ChatMarkdown"), () => ({
  default: (({ text }: { readonly text: string }) => <p>{text}</p>) as never,
}));

import { render } from "../../../test/render";
import { useClosedViewStore } from "../../closedViewStore";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { goalNowItem } from "../chat/ThreadActivityBanners";
import { CardAgentView } from "./CardAgentView";
import { useGoalBoardOpener, useGoalBoardWaiting } from "./contextAgentThread";
import { isContextAgentBoardSurface } from "./contextAgentSurface";
import { GoalBoardView } from "./GoalBoardView";
import { ThreadCardAgentsPanel } from "./ThreadCardAgentsPanel";

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");
const threadRef = scopeThreadRef(environmentId, threadId);

const agent = (
  id: string,
  role: ContextAgentBoardAgent["role"],
  status: ContextAgentBoardAgent["status"],
): ContextAgentBoardAgent => ({
  id,
  name: id,
  role,
  cardId: role === "card" || role === "card_verify" ? "c1" : null,
  cardTitle: role === "card" || role === "card_verify" ? "Write the parser" : null,
  status,
  startedAt: "2026-12-06T10:00:00.000Z",
  endedAt: status === "running" ? null : "2026-12-06T10:05:00.000Z",
});

const boardCard = (
  card: Pick<ContextAgentBoardCard, "id" | "number" | "title" | "status"> &
    Partial<ContextAgentBoardCard>,
): ContextAgentBoardCard => ({
  held: false,
  approval: null,
  failures: 0,
  stop: null,
  expectedResults: [],
  dependsOn: [],
  ...card,
});

function setup(driver: string, { canOperate = true, hasOlder = false } = {}) {
  state.driver = driver;
  state.subscribed = [];
  state.transcriptLimits = [];
  state.canOperate = canOperate;
  state.commands = [];
  state.refusal = null;
  state.board = {
    sessionId: "session",
    goalInstanceId: "goal-1",
    agents: [
      agent("verify", "card_verify", "running"),
      agent("worker", "card", "running"),
      agent("goal-verification", "goal_verify", "completed"),
      agent("earlier", "card", "failed"),
    ],
    board: {
      goal: { statement: "Ship the new parser", status: "active" },
      running: true,
      paused: false,
      loop: "healthy",
      plannerStalled: false,
      targetBranch: "main",
      merge: null,
      expectedResults: [
        { id: "O1", text: "The parser reads every fixture", state: "in_progress", summary: null },
        { id: "O2", text: "Errors name their line", state: "met", summary: "Checked 40 errors." },
      ],
      cards: [
        boardCard({ id: "c0", number: 1, title: "Read the grammar", status: "done" }),
        boardCard({
          id: "c1",
          number: 2,
          title: "Write the parser",
          status: "in_progress",
          expectedResults: ["O1"],
          dependsOn: ["c0"],
        }),
        boardCard({
          id: "c2",
          number: 3,
          title: "Port the old tests",
          status: "developer_decision",
          failures: 3,
          stop: { reason: "repeated_failure", failure: "verification", note: "Two tests fail." },
        }),
        boardCard({
          id: "c3",
          number: 4,
          title: "Rewrite billing",
          status: "backlog",
          approval: { review: { decision: "ask", reason: "It touches billing." } },
        }),
        boardCard({ id: "c4", number: 5, title: "Write the docs", status: "backlog", held: true }),
      ],
    },
  };
  state.cardDetails = {
    c2: {
      cardId: "c2",
      description: "Port the tests from v1.",
      acceptanceCriteria: ["Every old test passes"],
      folder: { path: "/work/.worktrees/goal-1/c2", branch: "ctx/card/goal-1/c2" },
    },
  };
  state.transcripts = Object.fromEntries(
    state.board.agents.map((boardAgent) => [
      boardAgent.id,
      {
        sessionId: "session",
        agent: boardAgent,
        messages: [
          { id: `${boardAgent.id}-task`, role: "user", text: "Write the parser.", tools: [] },
          {
            id: `${boardAgent.id}-reply`,
            role: "assistant",
            text: "Reading the grammar first.",
            tools: [{ id: "read", name: "read_file", state: "done" }],
          },
        ],
        hasOlder,
      },
    ]),
  );
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
}

/** The thread's right panel, showing a context-agent tab as `RightPanelSurfaceContent` does. */
function Panel() {
  const surface = useRightPanelStore((store) =>
    selectActiveRightPanelSurface(store.byThreadKey, threadRef),
  );
  if (surface?.kind !== "context-agent") return null;
  return isContextAgentBoardSurface(surface) ? (
    <section aria-label="Board" className="h-[40rem]">
      <GoalBoardView environmentId={environmentId} threadId={threadId} />
    </section>
  ) : (
    <section aria-label={surface.title} className="h-96">
      <CardAgentView
        key={surface.id}
        environmentId={environmentId}
        threadId={threadId}
        subagentId={surface.subagentId}
      />
    </section>
  );
}

/** The Card agents block beside the thread's panel. */
function ThreadWithPanel() {
  return (
    <>
      <ThreadCardAgentsPanel environmentId={environmentId} threadId={threadId} />
      <Panel />
    </>
  );
}

/** The Goal line at the end of the timeline, built as the thread's lifecycle builds it. */
function GoalLineWithPanel() {
  const thread = { id: threadId, providerInstanceId: ProviderInstanceId.make("agent") };
  const openBoard = useGoalBoardOpener(environmentId, thread);
  const boardWaiting = useGoalBoardWaiting(environmentId, thread);
  const goal = goalNowItem({
    threadId,
    goal: { objective: "Ship the new parser", status: "active" },
    driver: ProviderDriverKind.make("contextAgent"),
    isWorking: false,
    onSendCommand: () => Promise.resolve(),
    onOpenBoard: openBoard,
    boardWaiting,
    locale: undefined,
  });
  return (
    <>
      <div role="group" aria-label="Goal line">
        {goal.actions}
      </div>
      <Panel />
    </>
  );
}

it("lists a context-agent thread's card agents, running ones apart from finished ones", async () => {
  setup("contextAgent");
  await using screen = await render(
    <ThreadCardAgentsPanel environmentId={environmentId} threadId={threadId} />,
  );

  await expect.element(screen.getByText("Card agents · 2 running")).toBeVisible();
  const running = screen.getByRole("listitem");
  // The card's own agent comes before the one verifying it.
  await expect.element(running.nth(0)).toMatchTextContent(/^Write the parser/);
  await expect.element(running.nth(1)).toMatchTextContent(/^Verify Write the parser/);
  expect(running.all()).toHaveLength(2);

  const finished = screen.getByRole("button", { name: /Finished card agents/ });
  await expect.element(finished).toMatchTextContent("1 failed");
  await finished.click();
  await expect.element(screen.getByText("Goal verification")).toBeVisible();
  expect(screen.getByRole("listitem").all()).toHaveLength(4);
});

it("stays hidden, and does not subscribe, for a thread of another provider", async () => {
  setup("claudeAgent");
  await using screen = await render(
    <ThreadCardAgentsPanel environmentId={environmentId} threadId={threadId} />,
  );

  expect(state.subscribed).toEqual([]);
  expect(screen.container.textContent).toBe("");
});

it("opens an agent's conversation from its row and sends the agent a message", async () => {
  setup("contextAgent");
  await using screen = await render(<ThreadWithPanel />);

  await screen.getByRole("button", { name: /^Write the parser/ }).click();
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef),
  ).toMatchObject({ kind: "context-agent", subagentId: "worker", title: "Write the parser" });
  const view = screen.getByRole("region", { name: "Write the parser" });
  await expect.element(view.getByRole("heading", { name: "Card agent" })).toBeVisible();
  await expect.element(view.getByText("Reading the grammar first.")).toBeVisible();
  await expect.element(view.getByText("read_file")).toBeVisible();

  const send = view.getByRole("button", { name: "Send" });
  await expect.element(send).toBeDisabled();
  await userEvent.type(view.getByRole("textbox", { name: "Message to this agent" }), "Use v2.");
  await send.click();
  expect(state.commands).toEqual([
    {
      threadId,
      command: ContextAgentCommand.cases.SendCardAgentMessage.make({
        subagentId: "worker",
        text: "Use v2.",
      }),
    },
  ]);
  await expect
    .element(view.getByText("Queued. The agent reads it when its current tool call returns."))
    .toBeVisible();
  await expect.element(view.getByRole("textbox")).toHaveValue("");

  // A verification that has ended takes no messages.
  await screen.getByRole("button", { name: /Finished card agents/ }).click();
  await screen.getByRole("button", { name: /^Goal verification/ }).click();
  const verification = screen.getByRole("region", { name: "Goal verification" });
  await expect
    .element(
      verification.getByText("Verification and merge agents take no messages after they end."),
    )
    .toBeVisible();
  await expect.element(verification.getByRole("textbox")).toBeDisabled();
});

it("lets a read-only client read an agent's conversation and older messages, not write", async () => {
  setup("contextAgent", { canOperate: false, hasOlder: true });
  await using screen = await render(<ThreadWithPanel />);

  await screen.getByRole("button", { name: /^Write the parser/ }).click();
  const view = screen.getByRole("region", { name: "Write the parser" });
  await expect.element(view.getByText("Reading the grammar first.")).toBeVisible();
  expect(view.getByRole("textbox").all()).toHaveLength(0);
  expect(view.getByRole("button", { name: "Send" }).all()).toHaveLength(0);

  await view.getByRole("button", { name: "Show older messages" }).click();
  await vi.waitFor(() => expect(state.transcriptLimits.at(-1)).toBe(100));
});

it("opens the Goal board from the Card agents block and lists its cards by where they stand", async () => {
  setup("contextAgent");
  await using screen = await render(<ThreadWithPanel />);

  // The card waiting for approval is counted beside the action.
  await screen.getByRole("button", { name: "Board 1 waiting" }).click();
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef),
  ).toEqual({ id: "context-agent:board", kind: "context-agent" });
  const board = screen.getByRole("region", { name: "Board" });
  await expect.element(board.getByRole("heading", { name: "Goal" })).toBeVisible();
  await expect.element(board.getByText("Ship the new parser")).toBeVisible();
  await expect.element(board.getByText("Merges into main")).toBeVisible();
  await expect.element(board.getByText(/^O1\s*The parser reads every fixture$/)).toBeVisible();
  await expect.element(board.getByText("Met: Checked 40 errors.")).toBeVisible();

  // Cards that wait for a person come first; a card waiting for approval stands apart.
  const groups = [...board.element().querySelectorAll("[data-card-group]")].map((group) =>
    group.getAttribute("data-card-group"),
  );
  expect(groups).toEqual(["developer_decision", "approval", "in_progress", "backlog", "done"]);
  const decision = board.getByRole("region", { name: "Needs a decision" });
  await expect.element(decision).toMatchTextContent(/#3\s*Port the old tests\s*Failed repeatedly/);
  await expect
    .element(board.getByRole("region", { name: "Waiting for approval" }))
    .toMatchTextContent(/#4\s*Rewrite billing/);
  await expect
    .element(board.getByRole("region", { name: "Backlog" }))
    .toMatchTextContent(/#5\s*Write the docs\s*On hold/);

  // Done cards start folded.
  const done = board.getByRole("region", { name: "Done" });
  expect(done.getByText("Read the grammar").all()).toHaveLength(0);
  await done.getByRole("button", { name: /Done/ }).click();
  await expect.element(done.getByText("Read the grammar")).toBeVisible();
});

it("opens the board from the Goal line, and a card to its details, task and agent", async () => {
  setup("contextAgent");
  await using screen = await render(<GoalLineWithPanel />);

  await screen
    .getByRole("group", { name: "Goal line" })
    .getByRole("button", { name: "Board" })
    .click();
  const board = screen.getByRole("region", { name: "Board" });
  await expect.element(board.getByText("Ship the new parser")).toBeVisible();

  await board.getByRole("button", { name: /Port the old tests/ }).click();
  await expect
    .element(board.getByText("Failed repeatedly · It did not pass verification."))
    .toBeVisible();
  await expect.element(board.getByText("Two tests fail.")).toBeVisible();
  await expect.element(board.getByText("Failed attempts: 3")).toBeVisible();
  await expect.element(board.getByText("Port the tests from v1.")).toBeVisible();
  await expect.element(board.getByText("Every old test passes")).toBeVisible();
  await expect.element(board.getByText("/work/.worktrees/goal-1/c2")).toBeVisible();

  await board.getByRole("button", { name: /Write the parser/ }).click();
  await expect.element(board.getByText("Expected results: O1")).toBeVisible();
  await expect.element(board.getByText("After #1")).toBeVisible();
  await board.getByRole("button", { name: "Open agent" }).click();
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef),
  ).toMatchObject({ kind: "context-agent", subagentId: "verify" });
});

it("offers no board on a thread of another provider", async () => {
  setup("claudeAgent");
  await using screen = await render(
    <>
      <GoalLineWithPanel />
      <ThreadCardAgentsPanel environmentId={environmentId} threadId={threadId} />
    </>,
  );

  const goalLine = screen.getByRole("group", { name: "Goal line" });
  await expect.element(goalLine.getByRole("button", { name: "Clear" })).toBeVisible();
  expect(goalLine.getByRole("button", { name: /^Board/ }).all()).toHaveLength(0);
  expect(screen.getByRole("button", { name: /^Board/ }).all()).toHaveLength(0);
  expect(state.subscribed).toEqual([]);
});

/** The board with a decision on a card, a merge decision, and an agent's tool call waiting. */
function withWaits() {
  if (state.board === null) throw new Error("set up the board first");
  state.board = {
    ...state.board,
    decisions: [
      {
        requestId: "r-c2",
        goalInstanceId: "goal-1",
        cardId: "c2",
        factsSeq: 1,
        factsChanged: false,
        question: ContextAgentDecisionQuestion.cases.RetryExhausted.make({ attempts: 3 }),
        choices: ["requeue", "stop"],
        askedAt: "2026-12-06T10:10:00.000Z",
      },
      {
        requestId: "r-merge",
        goalInstanceId: "goal-1",
        cardId: "goal-merge",
        factsSeq: 2,
        factsChanged: true,
        question: ContextAgentDecisionQuestion.cases.ProtectedBranchMerge.make({
          targetBranch: "main",
          pullRequestAvailable: true,
        }),
        choices: ["create_pr", "manual_merge"],
        askedAt: "2026-12-06T10:11:00.000Z",
      },
    ],
    approvals: [
      {
        id: "call-1",
        subagentId: "worker",
        toolName: "run_command",
        detail: "pnpm install --offline",
        reason: "It reaches the network.",
        askedBy: "review",
        askedAt: "2026-12-06T10:12:00.000Z",
      },
    ],
  };
}

it("answers a card's decision on its row and asks again when the facts changed", async () => {
  setup("contextAgent");
  withWaits();
  await using screen = await render(<GoalLineWithPanel />);

  // Two decisions, a card waiting for approval and a tool call wait for the person.
  const goalLine = screen.getByRole("group", { name: "Goal line" });
  await expect.element(goalLine.getByText("4 waiting")).toBeVisible();
  await goalLine.getByRole("button", { name: "Board" }).click();
  const board = screen.getByRole("region", { name: "Board" });

  // The decision shows on its card's row without opening the card.
  const decision = board
    .getByRole("region", { name: "Needs a decision" })
    .getByRole("group", { name: "Every attempt of the card failed" });
  await expect.element(decision.getByText("It failed 3 times without finishing.")).toBeVisible();
  state.refusal = "facts_changed";
  await decision.getByRole("button", { name: "Try again" }).click();
  await expect
    .element(
      decision.getByText("The situation changed while you looked. Read it again and choose."),
    )
    .toBeVisible();
  await decision.getByRole("button", { name: "Stop the card" }).click();
  expect(state.commands).toEqual(
    (["requeue", "stop"] as const).map((choice) => ({
      threadId,
      command: ContextAgentCommand.cases.AnswerDecision.make({
        requestId: "r-c2",
        goalInstanceId: "goal-1",
        cardId: "c2",
        factsSeq: 1,
        kind: "RetryExhausted",
        choice,
      }),
    })),
  );

  // A merge's decision has no card row: it waits in the section above the cards.
  const waiting = board.getByRole("region", { name: "Waiting for you" });
  const merge = waiting.getByRole("group", {
    name: "The Goal would merge into a protected branch",
  });
  await expect.element(merge.getByText("The facts changed since it first asked.")).toBeVisible();
  await merge.getByRole("button", { name: "Open a pull request" }).click();
  const answered = (state.commands.at(-1) as { readonly command: unknown } | undefined)?.command;
  expect(ContextAgentCommand.guards.AnswerDecision(answered)).toBe(true);
  expect(answered).toMatchObject({ requestId: "r-merge", factsSeq: 2, choice: "create_pr" });
});

it("approves and cancels a card, answers a tool call and restarts a stopped loop", async () => {
  setup("contextAgent");
  withWaits();
  if (state.board?.board != null) {
    state.board = { ...state.board, board: { ...state.board.board, loop: "stopped" } };
  }
  await using screen = await render(<ThreadWithPanel />);

  await expect.element(screen.getByRole("button", { name: "Board 4 waiting" })).toBeVisible();
  await screen.getByRole("button", { name: /^Board/ }).click();
  const board = screen.getByRole("region", { name: "Board" });

  const approval = board.getByRole("region", { name: "Waiting for approval" });
  await expect
    .element(approval.getByText("The reviewer asks you to decide: It touches billing."))
    .toBeVisible();
  await approval.getByRole("button", { name: "Approve" }).click();
  await approval.getByRole("button", { name: "Cancel card" }).click();

  const call = board.getByRole("region", { name: "Waiting for you" }).getByRole("listitem");
  await expect.element(call).toMatchTextContent(/Write the parser\s*·\s*run_command/);
  await expect.element(call.getByText("pnpm install --offline")).toBeVisible();
  await expect
    .element(call.getByText("The review was unsure: It reaches the network."))
    .toBeVisible();
  state.refusal = "not_waiting";
  await call.getByRole("button", { name: "Deny" }).click();
  await expect.element(call.getByText("This no longer waits for you.")).toBeVisible();

  await expect
    .element(board.getByText("The board stopped after repeated errors and waits for a restart."))
    .toBeVisible();
  await board.getByRole("button", { name: "Restart" }).click();

  expect(state.commands.map((input) => (input as { command: unknown }).command)).toEqual([
    ContextAgentCommand.cases.ApproveCard.make({ cardId: "c3" }),
    ContextAgentCommand.cases.CancelCard.make({ cardId: "c3" }),
    ContextAgentCommand.cases.AnswerApproval.make({ approvalId: "call-1", approved: false }),
    ContextAgentCommand.cases.RestartLoop.make({}),
  ]);
});

it("shows a read-only client what waits, without the answers", async () => {
  setup("contextAgent", { canOperate: false });
  withWaits();
  if (state.board?.board != null) {
    state.board = { ...state.board, board: { ...state.board.board, loop: "stopped" } };
  }
  await using screen = await render(<ThreadWithPanel />);

  await screen.getByRole("button", { name: /^Board/ }).click();
  const board = screen.getByRole("region", { name: "Board" });
  await expect.element(board.getByText("It failed 3 times without finishing.")).toBeVisible();
  await expect.element(board.getByText("pnpm install --offline")).toBeVisible();
  for (const name of ["Try again", "Approve", "Cancel card", "Allow", "Deny", "Restart"]) {
    expect(board.getByRole("button", { name, exact: true }).all()).toHaveLength(0);
  }
});

it("handles Checkpoint 1 spec lock/reopen, domain questions, spec verification, and Checkpoint 2 briefing", async () => {
  setup("contextAgent");
  if (state.board === null) throw new Error("set up the board first");
  state.board = {
    ...state.board,
    decisions: [
      {
        requestId: "r-spec",
        goalInstanceId: "goal-1",
        cardId: "@goal",
        factsSeq: 1,
        factsChanged: false,
        question: ContextAgentDecisionQuestion.cases.SpecVerificationRejected.make({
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
        question: ContextAgentDecisionQuestion.cases.PreReleaseReview.make({
          targetBranch: "main",
          protectedBranch: false,
          pullRequestAvailable: false,
          domainChanges: 1,
          adrChanges: 1,
          vocabularyChanges: 1,
          unansweredDefaults: 1,
          assumptions: 1,
        }),
        choices: ["merge", "rework"],
        askedAt: "2026-12-06T10:16:00.000Z",
      },
    ],
    wiki: {
      overlayStatus: "draft",
      baseRevision: 4,
      hasSpec: true,
      domainPages: [
        {
          slug: "parser",
          title: "Parser domain",
          summary: "Strict grammar rules",
          fromOverlay: true,
          rules: [
            {
              slug: "parser",
              ruleId: "parser.strict",
              body: "Reject trailing tokens",
              provenance: { source: "user", quote: "No trailing junk" },
              specAnchor: { specKind: "e2e", specRef: "parser.e2e.ts" },
            },
          ],
        },
        // A server up to v0.11.0 also sends what the Goal leaves as it is.
        {
          slug: "billing",
          title: "Billing domain",
          summary: "Not this Goal's",
          fromOverlay: false,
          rules: [],
        },
      ],
      knowledgeArticles: [
        {
          slug: "parser-history",
          title: "Parser history",
          summary: "How the parser came to be",
          body: "It began as a regular expression.",
          provenance: { source: "memory", quote: "It was one regex" },
          relatedDomainSlugs: ["parser"],
          fromOverlay: true,
        },
      ],
      removedEntries: [
        {
          kind: "domain_rule",
          key: "parser/parser.loose",
          name: "parser/parser.loose Skip trailing tokens",
        },
      ],
      adrs: [
        {
          adrId: "ADR-002",
          title: "Recursive descent",
          status: "superseded",
          supersededBy: "ADR-003",
          problem: "Need clear errors",
          decision: "Use recursive descent",
          invariants: ["Never panic on bad input"],
          relatedDomainSlugs: ["parser"],
          modulePaths: ["src/parser.ts"],
          fromOverlay: true,
        },
      ],
      vocabularyTerms: [
        {
          domainTerm: "토큰",
          codeTerm: "Token",
          meaning: "Lexical token unit",
          forbiddenSynonyms: ["Lexeme"],
          fromOverlay: true,
        },
      ],
      diffSummaryMarkdown: "## 위키 변경 요약\n- 추가: parser.strict",
      conflicts: [],
    },
    questions: {
      questions: [
        {
          questionId: "q1",
          number: 1,
          recipientRole: "PM",
          origin: "new_spec",
          question: "Keep strict mode on by default?",
          context: "Affects existing files.",
          choices: [
            { id: "yes", label: "Yes", experience: "Safer", buildCost: "Low" },
            { id: "no", label: "No", experience: "Permissive", buildCost: "Low" },
          ],
          defaultChoiceId: "yes",
          defaultRationale: "Avoid silent corruption",
          affectedRuleIds: ["parser.strict"],
          affectedCardIds: ["c1"],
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
          rationale: "Standard JSON/source input",
          cardId: "c1",
          recordedBy: "card_agent",
          createdAt: "2026-12-06T10:14:00.000Z",
        },
      ],
      canRelease: false,
    },
  };

  await using screen = await render(<ThreadWithPanel />);
  // 1 approval card + 2 decisions + 1 Checkpoint 1 draft wiki spec = 4 waiting.
  await expect.element(screen.getByRole("button", { name: "Board 4 waiting" })).toBeVisible();
  await screen.getByRole("button", { name: /^Board/ }).click();
  const board = screen.getByRole("region", { name: "Board" });

  // Checkpoint ① approve spec in Waiting for you.
  const waiting = board.getByRole("region", { name: "Waiting for you" });
  await expect
    .element(
      waiting.getByText(
        "Domain pages: 1 · Background knowledge: 1 · ADRs: 1 · Vocabulary: 1 · Removed: 1",
      ),
    )
    .toBeVisible();
  await waiting.getByRole("button", { name: "Approve spec" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.ApproveWikiOverlay.make({}),
  );

  // Spec & wiki collapsible sections + Reopen spec button when approved.
  const wikiSection = board.getByRole("region", { name: "Spec & wiki" });
  await expect.element(wikiSection.getByText(/Reject trailing tokens/)).toBeVisible();
  await expect
    .element(wikiSection.getByText("Domain rule parser/parser.loose Skip trailing tokens"))
    .toBeVisible();
  expect(wikiSection.getByText("Billing domain").all()).toHaveLength(0);
  await wikiSection.getByRole("button", { name: /Background knowledge/ }).click();
  await expect.element(wikiSection.getByText("It began as a regular expression.")).toBeVisible();
  await wikiSection.getByRole("button", { name: /ADRs/ }).click();
  await expect.element(wikiSection.getByText("Superseded by ADR-003")).toBeVisible();
  await wikiSection.getByRole("button", { name: /Vocabulary/ }).click();
  await expect.element(wikiSection.getByText("Lexical token unit")).toBeVisible();

  // Domain question answer with choice + optional note.
  const questionsSection = board.getByRole("region", { name: "Domain questions" });
  await questionsSection.getByRole("button", { name: "No" }).click();
  await userEvent.type(
    questionsSection.getByRole("textbox", { name: "Note for question #1" }),
    "Allow override",
  );
  await questionsSection.getByRole("button", { name: "Send answer" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.AnswerDomainQuestion.make({
      questionId: "q1",
      choiceId: "no",
      note: "Allow override",
    }),
  );

  // A spec verification decision shows the signature without any skip/bypass button.
  const specDecision = waiting.getByRole("group", {
    name: "The blind interface verification rejected the Goal branch twice.",
  });
  await expect
    .element(specDecision.getByText("export function parse(input: string): void"))
    .toBeVisible();
  expect(specDecision.getByRole("button", { name: /skip|bypass/i }).all()).toHaveLength(0);
  await specDecision.getByRole("button", { name: "Redesign the code" }).click();

  // Checkpoint ② PreReleaseReview shows non-code briefing and merge/rework controls.
  const releaseDecision = waiting.getByRole("group", {
    name: "Review the pre-release briefing before merging into main.",
  });
  await expect.element(releaseDecision.getByText("UTF-8 input only")).toBeVisible();
  await releaseDecision.getByRole("button", { name: "Send back for rework" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.AnswerDecision.make({
      requestId: "r-release",
      goalInstanceId: "goal-1",
      cardId: "@goal",
      factsSeq: 1,
      kind: "PreReleaseReview",
      choice: "rework",
    }),
  );
});

it("handles staged Start board, card hold toggles, short commitSha, and allHeld warning", async () => {
  setup("contextAgent");
  const initialUpdate = state.board;
  const initialGoalBoard = initialUpdate?.board;
  if (initialUpdate == null || initialGoalBoard == null) {
    throw new Error("set up the board first");
  }
  const stagedGoalBoard = {
    ...initialGoalBoard,
    running: false,
    stageOnly: true,
    planStatus: "ready" as const,
    allHeld: false,
    cards: [
      boardCard({
        id: "c0",
        number: 1,
        title: "Read the grammar",
        status: "done",
        commitSha: "abcdef1234567890",
      }),
      boardCard({ id: "c4", number: 5, title: "Write the docs", status: "backlog", held: true }),
      boardCard({ id: "c5", number: 6, title: "Add cli flags", status: "ready", held: false }),
    ],
  };
  state.board = {
    ...initialUpdate,
    board: stagedGoalBoard,
  };

  await using stagedScreen = await render(<ThreadWithPanel />);
  await expect.element(stagedScreen.getByRole("button", { name: "Board 1 waiting" })).toBeVisible();
  await stagedScreen.getByRole("button", { name: /^Board/ }).click();
  const stagedBoard = stagedScreen.getByRole("region", { name: "Board" });
  const waiting = stagedBoard.getByRole("region", { name: "Waiting for you" });
  await waiting.getByRole("button", { name: "Start board" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.StartBoard.make({}),
  );

  await stagedBoard.getByRole("button", { name: /Done/ }).click();
  await stagedBoard.getByRole("button", { name: /Read the grammar/ }).click();
  await expect.element(stagedBoard.getByText("Commit abcdef12")).toBeVisible();

  await stagedBoard.getByRole("button", { name: /Add cli flags/ }).click();
  await stagedBoard.getByRole("button", { name: "Put on hold" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.HoldCard.make({ cardId: "c5" }),
  );

  await stagedBoard.getByRole("button", { name: /Write the docs/ }).click();
  await stagedBoard.getByRole("button", { name: "Release hold" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.ReleaseCard.make({ cardId: "c4" }),
  );

  state.board = {
    ...initialUpdate,
    board: {
      ...stagedGoalBoard,
      running: true,
      stageOnly: false,
      planStatus: "executing",
      allHeld: true,
      unjudgedVerifications: 2,
    },
  };
  await using heldScreen = await render(<ThreadWithPanel />);
  const heldBoard = heldScreen.getByRole("region", { name: "Board" });
  await expect
    .element(heldBoard.getByText("All remaining cards are on hold: release a card to continue."))
    .toBeVisible();
  await expect
    .element(heldBoard.getByText("2 verifications ended without a verdict and wait to run again."))
    .toBeVisible();
  await heldBoard.getByRole("button", { name: "Verify again" }).click();
  expect((state.commands.at(-1) as { command: unknown }).command).toEqual(
    ContextAgentCommand.cases.RerunUnjudgedVerifications.make({}),
  );
});
