/**
 * What the context-agent app answers about one conversation's board. An item this client cannot
 * read leaves out only itself, so an app older or newer than it still shows as much as it can.
 *
 * @module provider-context-agent/server/board/engineBoard
 */
import {
  ContextAgentBoardAgentRole,
  ContextAgentBoardCard,
  ContextAgentBoardExpectedResult,
  ContextAgentBoardLoop,
  ContextAgentCardDetails,
  ContextAgentCardFailure,
  ContextAgentCardStatus,
  ContextAgentCardStop,
  ContextAgentCardStopReason,
  ContextAgentDecision,
  type ContextAgentDecisionChoice,
  ContextAgentDecisionQuestion,
  ContextAgentExpectedResultState,
  ContextAgentGoalBoard,
  ContextAgentGoalMerge,
  ContextAgentGoalMergeState,
  ContextAgentGoalQuestions,
  ContextAgentGoalStatus,
  ContextAgentGoalWiki,
  ContextAgentPlanStatus,
  ContextAgentPreReleaseBriefing,
  ContextAgentReadError,
  ContextAgentToolApproval,
  ContextAgentTranscriptMessage,
  type ContextAgentTranscriptTool,
} from "@t3tools/contracts/contextAgentBoard";
import { NonNegativeInt, OmittedWhenNull } from "@t3tools/contracts/baseSchemas";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as HttpClient from "effect/http/HttpClient";

import {
  AbsentAsEmpty,
  AbsentAsNull,
  CutText,
  cutTo,
  readAs,
  ReadableItems,
} from "../engineSchema.ts";
import { EngineRead, goalReader, sessionReader } from "../engineSession.ts";
import {
  cutShort,
  EngineAgentStatus,
  MessagePart,
  subagentReader,
  textOf,
} from "../engineTranscript.ts";
import { CaseName, engineUnionOf } from "../engineUnion.ts";
import {
  domainRuleKey,
  EngineAdr,
  EngineAssumption,
  EngineDomainPage,
  EngineDomainQuestion,
  EngineKnowledgeArticle,
  EngineQuestionBundle,
  EngineVocabularyTerm,
  EngineWikiChanges,
  EngineWikiConflict,
  MarkdownText,
} from "../engineWiki.ts";

const TitleText = CutText(200);
const NoteText = CutText(800);
const ExpectedResultText = CutText(500);

const IsoTime = readAs(Schema.Finite, Schema.String, (millis) =>
  DateTime.formatIso(DateTime.makeUnsafe(millis)),
);
const AbsentAsFalse = Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false)));

/** An agent the board started; the conversation's other agents have no `board`. */
const EngineBoardAgent = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: EngineAgentStatus,
  createdAt: IsoTime,
  updatedAt: IsoTime,
  board: Schema.Struct({
    goalInstanceId: Schema.String,
    cardId: Schema.NullOr(Schema.String),
    role: CaseName(ContextAgentBoardAgentRole, { outcome_verify: "expected_result_verify" }),
    /** Null when the card is not on the current Goal's Plan; a transcript leaves it out. */
    cardTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});
export type EngineBoardAgent = typeof EngineBoardAgent.Type;

/** The agents the conversation's board started, oldest first. */
export const readBoardAgents = sessionReader(
  () => "subagents/status",
  ReadableItems(EngineBoardAgent),
);

/** A card of the Plan, before what the kanban loop knows of it joins. */
const EnginePlanCard = Schema.Struct({
  ...Struct.omit(ContextAgentBoardCard.fields, ["failures", "stop", "commitSha"]),
  title: TitleText,
  status: CaseName(ContextAgentCardStatus, { human_decision: "developer_decision" }),
  approval: AbsentAsNull(
    Schema.Struct({
      review: AbsentAsNull(
        Schema.Struct({ decision: Schema.Literals(["ask", "block"]), reason: NoteText }),
      ),
    }),
  ),
  expectedResults: AbsentAsEmpty(ContextAgentBoardCard.fields.expectedResults),
  dependsOn: AbsentAsEmpty(ContextAgentBoardCard.fields.dependsOn),
}).pipe(Schema.encodeKeys({ expectedResults: "outcomes" }));

const readPlanEntry = Schema.decodeUnknownOption(
  Schema.Struct({ card: Schema.Record(Schema.String, Schema.Unknown) }),
);
/** Cards are numbered before each is read, so one this client cannot read keeps its number. */
const EnginePlanCards = readAs(
  Schema.Array(Schema.Unknown),
  ReadableItems(EnginePlanCard),
  (entries) =>
    entries.map((entry, index) =>
      Option.getOrNull(
        Option.map(readPlanEntry(entry), ({ card }) => ({
          ...card,
          number: index + 1,
          held: Record.has(card, "hold"),
        })),
      ),
    ),
);

const EngineExpectedResult = readAs(
  Schema.Struct({
    id: Schema.String,
    text: ExpectedResultText,
    status: Schema.Struct({
      type: CaseName(ContextAgentExpectedResultState, { AwaitingCheck: "awaiting_verification" }),
      summary: AbsentAsNull(ExpectedResultText),
    }),
  }),
  Schema.toType(ContextAgentBoardExpectedResult),
  ({ status: { type, summary }, ...expectedResult }) => ({
    ...expectedResult,
    state: type,
    summary,
  }),
);

const EngineBoard = Schema.Struct({
  plan: AbsentAsNull(Schema.Struct({ status: OmittedWhenNull(ContextAgentPlanStatus) })),
  cards: EnginePlanCards,
  expectedResults: AbsentAsEmpty(ReadableItems(EngineExpectedResult)),
}).pipe(Schema.encodeKeys({ expectedResults: "outcomes" }));
export type EngineBoard = typeof EngineBoard.Type;

/** The Plan's cards, in its order, and the Goal's expected results with where each stands. */
export const readBoard = sessionReader(() => "board", EngineBoard);

const Names = AbsentAsEmpty(Schema.Array(Schema.String));
const listed = (names: ReadonlyArray<string>) => (names.length === 0 ? null : names.join(", "));

/** Why a verifier did not pass work: a rejection's words, or else the files it changed. */
const EngineVerdict = readAs(
  Schema.Struct({ note: AbsentAsNull(Schema.String), files: Names }),
  Schema.NullOr(Schema.String),
  ({ note, files }) => note ?? listed(files),
);

/** Why the loop stopped or delayed a card, with whatever explains it. */
const EngineCardStop = readAs(
  Schema.Struct({
    type: CaseName(ContextAgentCardStopReason, { DeadLettered: "unreadable" }),
    failure: OmittedWhenNull(
      Schema.Struct({
        type: CaseName(ContextAgentCardFailure),
        verdict: AbsentAsNull(EngineVerdict),
      }),
    ),
    verdict: AbsentAsNull(EngineVerdict),
    note: AbsentAsNull(Schema.String),
    reason: OmittedWhenNull(Schema.Struct({ note: Schema.String })),
    questionIds: Names,
    files: Names,
  }),
  Schema.Struct({ ...ContextAgentCardStop.fields, note: Schema.NullOr(NoteText) }),
  ({ type, failure, verdict, note, reason, questionIds, files }) => ({
    reason: type,
    failure: failure?.type ?? null,
    note:
      note ??
      reason?.note ??
      listed(questionIds) ??
      listed(files) ??
      verdict ??
      failure?.verdict ??
      null,
  }),
);

const EngineMerge = readAs(
  Schema.Struct({
    type: CaseName(ContextAgentGoalMergeState),
    url: AbsentAsNull(Schema.String),
    files: Names,
    verdict: AbsentAsNull(EngineVerdict),
  }),
  Schema.Struct({ ...ContextAgentGoalMerge.fields, note: Schema.NullOr(NoteText) }),
  ({ type, url, files, verdict }) => ({ state: type, url, note: listed(files) ?? verdict }),
);

/** The Goal's kanban loop; one that does not run says only that. */
const EngineKanban = Schema.Struct({
  active: Schema.Boolean,
  goalInstanceId: AbsentAsNull(Schema.String),
  /** A loop that ran out of retries or hit a bug stops alike: a person restarts it. */
  loop: OmittedWhenNull(
    Schema.Struct({
      type: CaseName(ContextAgentBoardLoop, { Exhausted: "stopped", Defected: "stopped" }),
    }),
  ),
  plannerStalled: AbsentAsFalse,
  goalPaused: AbsentAsFalse,
  allHeld: AbsentAsFalse,
  unjudgedCards: AbsentAsEmpty(Schema.Array(Schema.Unknown)),
  unjudgedExpectedResults: AbsentAsEmpty(Schema.Array(Schema.Unknown)),
  /** Set while the Goal's own verification waits without a verdict. */
  unjudgedGoal: AbsentAsNull(Schema.Unknown),
  schedule: AbsentAsNull(
    Schema.Struct({
      targetBranch: AbsentAsNull(Schema.String),
      merge: OmittedWhenNull(EngineMerge),
    }),
  ),
  cards: AbsentAsEmpty(
    ReadableItems(
      Schema.Struct({
        cardId: Schema.String,
        failures: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
        reason: OmittedWhenNull(EngineCardStop),
        commitSha: AbsentAsNull(Schema.String),
      }),
    ),
  ),
}).pipe(
  Schema.encodeKeys({ unjudgedExpectedResults: "unjudgedOutcomes", unjudgedGoal: "goalCheck" }),
);
export type EngineKanban = typeof EngineKanban.Type;
export const NOT_RUNNING: EngineKanban = Schema.decodeSync(EngineKanban)({ active: false });

export const readKanban = sessionReader(() => "kanban", EngineKanban);

const EngineGoal = Schema.Struct({
  statement: readAs(Schema.String, Schema.NonEmptyString, (text) => cutTo(1_500)(text.trim())),
  status: ContextAgentGoalStatus,
});

/** The conversation's Goal and Plan status; chat mode has neither, whatever it had before. */
const EngineSessionWorkflow = readAs(
  Schema.Struct({
    workflow: Schema.Struct({
      phase: Schema.String,
      goal: OmittedWhenNull(EngineGoal),
      stageOnly: AbsentAsFalse,
      plan: AbsentAsNull(Schema.Struct({ status: OmittedWhenNull(ContextAgentPlanStatus) })),
    }),
  }),
  Schema.Struct({
    goal: ContextAgentGoalBoard.fields.goal,
    stageOnly: Schema.Boolean,
    planStatus: Schema.NullOr(ContextAgentPlanStatus),
  }),
  ({ workflow: { phase, goal, stageOnly, plan } }) =>
    phase === "chat"
      ? { goal: null, stageOnly: false, planStatus: null }
      : { goal, stageOnly, planStatus: plan?.status ?? null },
);
export type EngineSessionWorkflow = typeof EngineSessionWorkflow.Type;

export const readSessionWorkflow = sessionReader(() => "", EngineSessionWorkflow);

const readCardTasks = sessionReader(
  () => "board",
  Schema.Struct({
    cards: ReadableItems(
      Schema.Struct({
        card: Schema.Struct({
          id: Schema.String,
          description: CutText(8_000).pipe(Schema.withDecodingDefault(Effect.succeed(""))),
          acceptanceCriteria: AbsentAsEmpty(Schema.Array(CutText(1_000))),
        }),
      }),
    ),
  }),
);
const readCardFolder = sessionReader(
  (cardId: string) => `kanban/cards/${encodeURIComponent(cardId)}/folder`,
  Schema.NullOr(
    Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) }).pipe(
      Schema.encodeKeys({ path: "folder" }),
    ),
  ),
);

/**
 * One card's task and folder, read when a person opens it. Null when the app does not know the
 * conversation or the board has no such card; a failure when the app does not answer.
 */
export const readCardDetails = Effect.fn("ContextAgentEngineBoard.readCardDetails")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  cardId: string,
): Effect.fn.Return<ContextAgentCardDetails | null, ContextAgentReadError> {
  const [tasks, folder] = yield* Effect.all(
    [
      readCardTasks(httpClient, appUrl, sessionId),
      readCardFolder(httpClient, appUrl, sessionId, cardId),
    ],
    { concurrency: "unbounded" },
  );
  if (EngineRead.$is("unknownSession")(tasks) || EngineRead.$is("unknownSession")(folder)) {
    return null;
  }
  if (!EngineRead.$is("read")(tasks) || !EngineRead.$is("read")(folder)) {
    return yield* new ContextAgentReadError({ message: "The context-agent app did not answer." });
  }
  return Option.match(
    Arr.findFirst(tasks.value.cards, ({ card }) => card.id === cardId),
    {
      onNone: () => null,
      onSome: ({ card: { description, acceptanceCriteria } }) => ({
        cardId,
        description,
        acceptanceCriteria,
        folder: folder.value,
      }),
    },
  );
});

/** How a call stands: a stopped agent leaves one without a result, which still shows as running. */
const toolState = (call: string, result?: string): ContextAgentTranscriptTool["state"] =>
  call === "error" || result === "error" ? "failed" : result === "complete" ? "done" : "running";

/**
 * A message as the panel shows it: its text, and the tools it called with how each ended. The
 * orchestrator's notes to the agent and thinking are left out, and so are tool arguments and
 * results, which are what make a transcript large.
 */
const EngineTranscriptMessage = readAs(
  Schema.Struct({
    ...Struct.pick(ContextAgentTranscriptMessage.fields, ["id", "role"]),
    parts: ReadableItems(MessagePart),
  }),
  ContextAgentTranscriptMessage,
  ({ id, role, parts }) => {
    const results = new Map(
      parts
        .filter(MessagePart.guards["tool-result"])
        .map(({ toolCallId, state }) => [toolCallId, state] as const),
    );
    return {
      id,
      role,
      text: cutShort(textOf(parts)),
      tools: parts.filter(MessagePart.guards["tool-call"]).map((call) => ({
        id: call.id,
        name: call.name,
        state: toolState(call.state, results.get(call.id)),
      })),
    };
  },
);

/** One board agent and the newest messages of its conversation, oldest first. */
const EngineAgentTranscript = Schema.Struct({
  /** Null for an agent a chat run started rather than the board. */
  subagent: OmittedWhenNull(EngineBoardAgent),
  messages: ReadableItems(EngineTranscriptMessage),
  /** Names the page before this one; null when these are all the messages. */
  older: Schema.NullOr(Schema.String),
  /** The run still going, whose steps are not saved yet; an older app leaves it out. */
  activeRun: AbsentAsNull(Schema.Struct({ runId: Schema.String })),
});
export type EngineAgentTranscript = typeof EngineAgentTranscript.Type;

export const readAgentTranscript = subagentReader(EngineAgentTranscript);

/** A conflict lists every file; the panel shows the first ones and how many more. */
const MOST_FILES = 20;
const FileNames = readAs(Schema.Array(TitleText), Schema.Array(Schema.String), (files) =>
  files.length <= MOST_FILES
    ? files
    : [...files.slice(0, MOST_FILES), `+${files.length - MOST_FILES}`],
);

const choices = (...offered: ReadonlyArray<ContextAgentDecisionChoice>) => offered;

/** The answers a decision takes, in the order the engine's own page offers them. */
const choicesOf = ContextAgentDecisionQuestion.match({
  IntegrationConflict: () => choices("resolved", "rework", "stop"),
  ImpactUnclear: () => choices("continue", "replace", "stop"),
  RetryExhausted: () => choices("requeue", "stop"),
  ProtectedBranchMerge: ({ pullRequestAvailable }) =>
    pullRequestAvailable ? choices("create_pr", "manual_merge") : choices("manual_merge"),
  MergeConflict: () => choices("resolved", "stop"),
  FileOverlap: () => choices("wait", "proceed"),
  SpecVerificationRejected: () => choices("redesign", "update_wiki"),
  PreReleaseReview: ({ protectedBranch, pullRequestAvailable }) =>
    !protectedBranch
      ? choices("merge", "rework")
      : pullRequestAvailable
        ? choices("create_pr", "manual_merge", "rework")
        : choices("manual_merge", "rework"),
});

/** A decision's kind as the app names it. */
export const engineDecisionKind = (kind: string) =>
  kind === "SpecVerificationRejected" ? "SpecCheckRejected" : kind;

/** Only a decision that still waits for a person reads; the others are closed. */
const EngineDecision = readAs(
  Schema.Struct({
    ...Struct.omit(ContextAgentDecision.fields, ["question", "choices", "askedAt"]),
    kind: engineUnionOf(ContextAgentDecisionQuestion, {
      nameOf: engineDecisionKind,
      fields: {
        files: FileNames,
        specSummary: NoteText,
        extractedSignature: CutText(2_000),
        rejectionReason: NoteText,
      },
      keys: {
        pullRequestAvailable: "prAvailable",
        verification: "check",
        vocabularyChanges: "glossaryChanges",
      },
    }),
    state: Schema.Struct({ type: Schema.Literal("Pending") }),
    createdAt: IsoTime,
  }),
  Schema.toType(ContextAgentDecision),
  ({ kind, createdAt, ...decision }) => ({
    ...decision,
    question: kind,
    choices: choicesOf(kind),
    askedAt: createdAt,
  }),
);

const OldestFirst = <Item extends { readonly askedAt: string }>(
  item: Schema.Codec<Item, unknown>,
) =>
  readAs(
    ReadableItems(item),
    Schema.Array(Schema.toType(item)),
    Arr.sort(Order.mapInput(Order.String, ({ askedAt }: Item) => askedAt)),
  );

/** The cards' decisions that wait for a person. */
export const readDecisions = sessionReader(() => "decisions", OldestFirst(EngineDecision));

/** The arguments that say most about what a call does, the most telling first. */
const TELLING_ARGUMENTS = [
  "command",
  "cmd",
  "path",
  "file_path",
  "filePath",
  "url",
  "pattern",
  "query",
];
const decodeArguments = Schema.decodeOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** What a call would do in a line: its command, path or address, or else its arguments. */
const callDetail = (argumentsJson: string) =>
  decodeArguments(argumentsJson)
    .pipe(
      Option.flatMap((values) =>
        Arr.findFirst(TELLING_ARGUMENTS, (name) =>
          Option.filter(Record.get(values, name), Predicate.isString),
        ),
      ),
      Option.getOrElse(() => argumentsJson),
    )
    .replace(/\s+/gu, " ")
    .trim();

/**
 * A tool call of one of the conversation's agents. An outside agent's own requests do not read:
 * they belong to a prompt, which asks them in the thread.
 */
const EngineToolApproval = readAs(
  Schema.Struct({
    ...Struct.pick(ContextAgentToolApproval.fields, ["id"]),
    requester: Schema.Struct({ type: Schema.Literal("subagent"), subagentId: Schema.String }),
    toolName: TitleText,
    argumentsJson: Schema.String,
    reason: CutText(300),
    askedBy: Schema.String,
    createdAt: IsoTime,
  }),
  ContextAgentToolApproval,
  ({ id, requester, toolName, argumentsJson, reason, askedBy, createdAt }) => ({
    id,
    subagentId: requester.subagentId,
    toolName,
    detail: cutTo(300)(callDetail(argumentsJson)),
    reason,
    askedBy: askedBy === "every_call" ? ("every_call" as const) : ("review" as const),
    askedAt: createdAt,
  }),
);

/** The agents' tool calls that wait for a person. */
export const readToolApprovals = sessionReader(() => "approvals", OldestFirst(EngineToolApproval));

const isFromOverlay = ({ fromOverlay }: { readonly fromOverlay: boolean }) => fromOverlay;
const keysOf = (...changes: ReadonlyArray<ReadonlyArray<{ readonly key: string }>>) =>
  new Set(changes.flat().map(({ key }) => key));

const EngineGoalWiki = readAs(
  Schema.Struct({
    goalInstanceId: AbsentAsNull(Schema.String),
    overlayStatus: ContextAgentPreReleaseBriefing.fields.overlayStatus,
    view: Schema.Struct({
      domainPages: ReadableItems(EngineDomainPage),
      knowledgeArticles: ReadableItems(EngineKnowledgeArticle),
      adrs: ReadableItems(EngineAdr),
      glossaryTerms: ReadableItems(EngineVocabularyTerm),
    }),
    diff: EngineWikiChanges,
    conflicts: ReadableItems(EngineWikiConflict),
  }),
  Schema.Struct({
    goalInstanceId: Schema.NullOr(Schema.String),
    wiki: Schema.toType(ContextAgentGoalWiki),
  }),
  ({ goalInstanceId, overlayStatus, view, diff, conflicts }) => {
    const { domainPages, domainRules, knowledgeArticles, adrs, glossaryTerms } = diff;
    const setPages = keysOf(domainPages.added, domainPages.modified);
    const setRules = keysOf(domainRules.added, domainRules.modified);
    const setArticles = keysOf(knowledgeArticles.added, knowledgeArticles.modified);
    const setAdrs = keysOf(adrs.added, adrs.modified, adrs.superseded);
    const setTerms = keysOf(glossaryTerms.added, glossaryTerms.modified);
    const removedFromSpec = [
      ...domainPages.removed,
      ...domainRules.removed,
      ...knowledgeArticles.removed,
      ...adrs.removed,
    ];
    return {
      goalInstanceId,
      wiki: {
        overlayStatus,
        // The app has a person approve every kind of entry but Vocabulary, and entries set just as
        // Base has them too: its board waits for that approval all the same.
        hasSpec:
          removedFromSpec.length > 0 ||
          [view.domainPages, view.knowledgeArticles, view.adrs].some((entries) =>
            entries.some(isFromOverlay),
          ),
        domainPages: view.domainPages
          .map(({ value }) => ({
            ...value,
            rules: value.rules.filter((rule) => setRules.has(domainRuleKey(rule))),
          }))
          .filter(({ slug, rules }) => setPages.has(slug) || rules.length > 0),
        knowledgeArticles: view.knowledgeArticles
          .map(({ value }) => value)
          .filter(({ slug }) => setArticles.has(slug)),
        adrs: view.adrs.map(({ value }) => value).filter(({ adrId }) => setAdrs.has(adrId)),
        vocabularyTerms: view.glossaryTerms
          .map(({ value }) => value)
          .filter(({ domainTerm }) => setTerms.has(domainTerm)),
        removedEntries: [...removedFromSpec, ...glossaryTerms.removed],
        conflicts,
      },
    };
  },
);
export type EngineGoalWiki = typeof EngineGoalWiki.Type;

/** What the Goal's Overlay changes in the wiki, and its conflicts. */
export const readWiki = goalReader("wiki", EngineGoalWiki);

const EngineGoalQuestions = readAs(
  Schema.Struct({
    ...ContextAgentGoalQuestions.fields,
    goalInstanceId: AbsentAsNull(Schema.String),
    questions: ReadableItems(EngineDomainQuestion),
    bundles: ReadableItems(EngineQuestionBundle),
    allCopyText: MarkdownText,
  }),
  Schema.Struct({
    goalInstanceId: Schema.NullOr(Schema.String),
    questions: ContextAgentGoalQuestions,
  }),
  ({ goalInstanceId, ...questions }) => ({ goalInstanceId, questions }),
);
export type EngineGoalQuestions = typeof EngineGoalQuestions.Type;

/** The Goal's Domain Questions, their copy texts and answers. */
export const readQuestions = goalReader("questions", EngineGoalQuestions);

const EnginePreReleaseBriefing = readAs(
  Schema.Struct({
    ...Struct.omit(ContextAgentPreReleaseBriefing.fields, ["summaryMarkdown"]),
    goalInstanceId: AbsentAsNull(Schema.String),
    wikiDiff: Schema.Struct({ summaryMarkdown: MarkdownText }),
    assumptions: ReadableItems(EngineAssumption),
  }),
  Schema.Struct({
    goalInstanceId: Schema.NullOr(Schema.String),
    briefing: ContextAgentPreReleaseBriefing,
  }),
  ({ goalInstanceId, wikiDiff: { summaryMarkdown }, ...briefing }) => ({
    goalInstanceId,
    briefing: { ...briefing, summaryMarkdown },
  }),
);
export type EnginePreReleaseBriefing = typeof EnginePreReleaseBriefing.Type;

/** What the Goal changes before it merges, without code diffs. */
export const readBriefing = goalReader("briefing", EnginePreReleaseBriefing);
