/**
 * What the context-agent engine answers about one conversation's board. An item this client cannot
 * read leaves out only itself, so an app older or newer than it still shows as much as it can.
 *
 * @module provider-context-agent/server/board/engineBoard
 */
import {
  ContextAgentBoardAgentRole,
  ContextAgentGoalTask,
  ContextAgentBoardExpectedResult,
  ContextAgentGoalOrchestration,
  ContextAgentGoalTaskDetails,
  ContextAgentGoalTaskFailure,
  ContextAgentGoalTaskPending,
  ContextAgentGoalTaskPendingReason,
  ContextAgentDeveloperDecision,
  type ContextAgentDeveloperDecisionChoice,
  ContextAgentDeveloperDecisionQuestion,
  ContextAgentExpectedResultState,
  ContextAgentGoalApproval,
  ContextAgentGoalBoard,
  ContextAgentGoalMerge,
  ContextAgentGoalMergeState,
  ContextAgentDomainQuestions,
  ContextAgentGoalStatus,
  ContextAgentGoalWiki,
  ContextAgentPlanStatus,
  ContextAgentGoalMergeBriefing,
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
  EngineAgentAssumption,
  EngineDomainPage,
  EngineDomainQuestion,
  EngineKnowledgeArticle,
  EngineDomainQuestionBundle,
  EngineVocabularyEntry,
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
    goalTaskId: Schema.NullOr(Schema.String),
    role: ContextAgentBoardAgentRole,
    /** Null when the Goal task is not on the current Goal's Plan; a transcript leaves it out. */
    goalTaskTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});
export type EngineBoardAgent = typeof EngineBoardAgent.Type;

/** The agents the conversation's board started, oldest first. */
export const readBoardAgents = sessionReader(
  () => "subagents/status",
  ReadableItems(EngineBoardAgent),
);

/** A Goal task of the Plan, before what Goal orchestration knows of it joins. */
const EngineGoalTask = Schema.Struct({
  ...Struct.omit(ContextAgentGoalTask.fields, ["failures", "pendingReason", "commitSha"]),
  title: TitleText,
  approval: AbsentAsNull(
    Schema.Struct({
      review: AbsentAsNull(
        Schema.Struct({ decision: Schema.Literals(["ask", "block"]), reason: NoteText }),
      ),
    }),
  ),
  expectedResults: AbsentAsEmpty(ContextAgentGoalTask.fields.expectedResults),
  dependsOn: AbsentAsEmpty(ContextAgentGoalTask.fields.dependsOn),
});

const readPlanEntry = Schema.decodeUnknownOption(
  Schema.Struct({ goalTask: Schema.Record(Schema.String, Schema.Unknown) }),
);
const readGoalTask = Schema.decodeUnknownOption(EngineGoalTask);

const EngineExpectedResult = readAs(
  Schema.Struct({
    id: Schema.String,
    text: ExpectedResultText,
    status: Schema.Struct({
      type: CaseName(ContextAgentExpectedResultState),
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

const EngineGoal = Schema.Struct({
  statement: readAs(Schema.String, Schema.NonEmptyString, (text) => cutTo(1_500)(text.trim())),
  status: ContextAgentGoalStatus,
});

const boardFields = {
  goalInstanceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  goal: Schema.optionalKey(Schema.NullOr(EngineGoal)),
  approval: Schema.optionalKey(ContextAgentGoalApproval),
  phase: Schema.optionalKey(Schema.String),
  stageOnly: Schema.optionalKey(Schema.Boolean),
  plan: AbsentAsNull(Schema.Struct({ status: OmittedWhenNull(ContextAgentPlanStatus) })),
};
const readExpectedResult = Schema.decodeUnknownOption(EngineExpectedResult);
const EngineBoard = readAs(
  Schema.Struct({
    ...boardFields,
    goalTasks: Schema.Array(Schema.Unknown),
    expectedResults: AbsentAsEmpty(Schema.Array(Schema.Unknown)),
  }),
  Schema.toType(
    Schema.Struct({
      ...boardFields,
      goalTasks: Schema.Array(EngineGoalTask),
      expectedResults: Schema.Array(EngineExpectedResult),
    }),
  ),
  ({ goalTasks: entries, expectedResults: results, approval, ...rest }) => {
    // Keep original numbering and let old clients display a partial Plan, but never approve one.
    const goalTasks = entries.flatMap((entry, index) =>
      Option.toArray(
        Option.flatMap(readPlanEntry(entry), ({ goalTask }) =>
          readGoalTask({
            ...goalTask,
            number: index + 1,
            suspended: Record.has(goalTask, "suspended"),
          }),
        ),
      ),
    );
    const expectedResults = results.flatMap((value) => Option.toArray(readExpectedResult(value)));
    return {
      ...rest,
      goalTasks,
      expectedResults,
      ...(approval &&
        goalTasks.length === entries.length &&
        expectedResults.length === results.length && { approval }),
    };
  },
);
export type EngineBoard = typeof EngineBoard.Type;

/** The Plan's Goal tasks, in its order, and the Goal's expected results with where each stands. */
export const readBoard = sessionReader(() => "board", EngineBoard);

const Names = AbsentAsEmpty(Schema.Array(Schema.String));
const listed = (names: ReadonlyArray<string>) => (names.length === 0 ? null : names.join(", "));

/** Why a verifier did not pass work: a rejection's words, or else the files it changed. */
const EngineVerdict = readAs(
  Schema.Struct({ note: AbsentAsNull(Schema.String), files: Names }),
  Schema.NullOr(Schema.String),
  ({ note, files }) => note ?? listed(files),
);

/** Why Goal orchestration stopped or delayed a Goal task, with whatever explains it. */
const EngineGoalTaskPending = readAs(
  Schema.Struct({
    awaitingUser: Schema.optionalKey(Schema.Boolean),
    type: CaseName(ContextAgentGoalTaskPendingReason, { DeadLettered: "unreadable" }),
    failure: OmittedWhenNull(
      Schema.Struct({
        type: CaseName(ContextAgentGoalTaskFailure),
        verdict: AbsentAsNull(EngineVerdict),
      }),
    ),
    verdict: AbsentAsNull(EngineVerdict),
    note: AbsentAsNull(Schema.String),
    reason: OmittedWhenNull(Schema.Struct({ note: Schema.String })),
    questionIds: Names,
    files: Names,
  }),
  Schema.Struct({ ...ContextAgentGoalTaskPending.fields, note: Schema.NullOr(NoteText) }),
  ({ type, failure, verdict, note, reason, questionIds, files, awaitingUser }) => ({
    ...(awaitingUser && { awaitingUser }),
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

/** Goal orchestration; one that does not run says only that. */
const EngineRunningBoard = Schema.Struct({
  active: Schema.Boolean,
  goalInstanceId: AbsentAsNull(Schema.String),
  /** An orchestration that ran out of retries or hit a bug stops alike: a person restarts it. */
  orchestration: OmittedWhenNull(
    Schema.Struct({
      type: CaseName(ContextAgentGoalOrchestration, { Exhausted: "stopped", Defected: "stopped" }),
    }),
  ),
  plannerStalled: AbsentAsFalse,
  goalPaused: AbsentAsFalse,
  allGoalTasksSuspended: AbsentAsFalse,
  unjudgedGoalTasks: AbsentAsEmpty(Schema.Array(Schema.Unknown)),
  unjudgedExpectedResults: AbsentAsEmpty(Schema.Array(Schema.Unknown)),
  /** Set while the Goal's own verification waits without a verdict. */
  unjudgedGoal: AbsentAsNull(Schema.Unknown),
  mergeSettings: AbsentAsNull(
    Schema.Struct({
      targetBranch: AbsentAsNull(Schema.String),
      merge: OmittedWhenNull(EngineMerge),
    }),
  ),
  goalTasks: AbsentAsEmpty(
    ReadableItems(
      Schema.Struct({
        goalTaskId: Schema.String,
        failures: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
        reason: OmittedWhenNull(EngineGoalTaskPending),
        commitSha: AbsentAsNull(Schema.String),
      }),
    ),
  ),
});
export type EngineRunningBoard = typeof EngineRunningBoard.Type;
export const NOT_RUNNING: EngineRunningBoard = Schema.decodeSync(EngineRunningBoard)({
  active: false,
});

export const readRunningBoard = sessionReader(() => "running-board", EngineRunningBoard);

/** The conversation's Goal and Plan status; chat mode has neither, whatever it had before. */
const EngineSessionGoalState = readAs(
  Schema.Struct({
    goalState: Schema.Struct({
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
  ({ goalState: { phase, goal, stageOnly, plan } }) =>
    phase === "chat"
      ? { goal: null, stageOnly: false, planStatus: null }
      : { goal, stageOnly, planStatus: plan?.status ?? null },
);
export type EngineSessionGoalState = typeof EngineSessionGoalState.Type;

export const readSessionGoalState = sessionReader(() => "", EngineSessionGoalState);

const readGoalTaskContracts = sessionReader(
  () => "board",
  Schema.Struct({
    goalTasks: ReadableItems(
      Schema.Struct({
        goalTask: Schema.Struct({
          id: Schema.String,
          description: CutText(8_000).pipe(Schema.withDecodingDefault(Effect.succeed(""))),
          acceptanceCriteria: AbsentAsEmpty(Schema.Array(CutText(1_000))),
        }),
      }),
    ),
  }),
);
const readGoalTaskFolder = sessionReader(
  (goalTaskId: string) => `board/goal-tasks/${encodeURIComponent(goalTaskId)}/folder`,
  Schema.NullOr(
    Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) }).pipe(
      Schema.encodeKeys({ path: "folder" }),
    ),
  ),
);

/**
 * One Goal task's details and folder, read when a person opens it. Null when the app does not know the
 * conversation or the board has no such Goal task; a failure when the app does not answer.
 */
export const readGoalTaskDetails = Effect.fn("ContextAgentEngineBoard.readGoalTaskDetails")(
  function* (
    httpClient: HttpClient.HttpClient,
    engineUrl: string,
    sessionId: string,
    goalTaskId: string,
  ): Effect.fn.Return<ContextAgentGoalTaskDetails | null, ContextAgentReadError> {
    const [tasks, folder] = yield* Effect.all(
      [
        readGoalTaskContracts(httpClient, engineUrl, sessionId),
        readGoalTaskFolder(httpClient, engineUrl, sessionId, goalTaskId),
      ],
      { concurrency: "unbounded" },
    );
    if (EngineRead.$is("unknownSession")(tasks) || EngineRead.$is("unknownSession")(folder)) {
      return null;
    }
    if (!EngineRead.$is("read")(tasks) || !EngineRead.$is("read")(folder)) {
      return yield* new ContextAgentReadError({
        message: "The context-agent engine did not answer.",
      });
    }
    return Option.match(
      Arr.findFirst(tasks.value.goalTasks, ({ goalTask }) => goalTask.id === goalTaskId),
      {
        onNone: () => null,
        onSome: ({ goalTask: { description, acceptanceCriteria } }) => ({
          goalTaskId,
          description,
          acceptanceCriteria,
          folder: folder.value,
        }),
      },
    );
  },
);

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

const choices = (...offered: ReadonlyArray<ContextAgentDeveloperDecisionChoice>) => offered;

/** The answers a decision takes, in the order the engine's own page offers them. */
const choicesOf = ContextAgentDeveloperDecisionQuestion.match({
  IntegrationConflict: () => choices("resolved", "rework", "stop"),
  ImpactUnclear: () => choices("continue", "replace", "stop"),
  RetryExhausted: () => choices("requeue", "stop"),
  ProtectedBranchMerge: ({ pullRequestAvailable }) =>
    pullRequestAvailable ? choices("create_pr", "manual_merge") : choices("manual_merge"),
  MergeConflict: () => choices("resolved", "stop"),
  FileOverlap: () => choices("wait", "proceed"),
  SpecVerificationRejected: () => choices("redesign", "update_wiki"),
  GoalMergeReview: ({ protectedBranch, pullRequestAvailable }) =>
    !protectedBranch
      ? choices("merge", "rework")
      : pullRequestAvailable
        ? choices("create_pr", "manual_merge", "rework")
        : choices("manual_merge", "rework"),
});

/** Only a decision that still waits for a person reads; the others are closed. */
/** The pinned engine uses the same discriminator for a question and its answer. */
export const engineDecisionKind = (kind: string) =>
  kind === "GoalMergeReview" ? "PreReleaseReview" : kind;

const EngineDeveloperDecision = readAs(
  Schema.Struct({
    ...Struct.omit(ContextAgentDeveloperDecision.fields, ["question", "choices", "askedAt"]),
    kind: Schema.Union([
      engineUnionOf(ContextAgentDeveloperDecisionQuestion, {
        nameOf: engineDecisionKind,
        fields: {
          files: FileNames,
          specSummary: NoteText,
          extractedSignature: CutText(2_000),
          rejectionReason: NoteText,
        },
        keys: { pullRequestAvailable: "prAvailable" },
      }),
      ContextAgentDeveloperDecisionQuestion.cases.GoalMergeReview.pipe(
        Schema.encodeKeys({ _tag: "type", pullRequestAvailable: "prAvailable" }),
      ),
    ]),
    state: Schema.Struct({ type: Schema.Literal("Pending") }),
    createdAt: IsoTime,
  }),
  Schema.toType(ContextAgentDeveloperDecision),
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

/** The Goal tasks' decisions that wait for a person. */
export const readDecisions = sessionReader(() => "decisions", OldestFirst(EngineDeveloperDecision));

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

/** A tool call of one of the conversation's agents. */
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
    changedRules: Schema.optionalKey(Schema.Array(Schema.String)),
    specVersion: Schema.optionalKey(Schema.String),
    goalInstanceId: AbsentAsNull(Schema.String),
    overlayStatus: ContextAgentGoalMergeBriefing.fields.overlayStatus,
    view: Schema.Struct({
      domainPages: ReadableItems(EngineDomainPage),
      knowledgeArticles: ReadableItems(EngineKnowledgeArticle),
      adrs: ReadableItems(EngineAdr),
      vocabularyEntries: ReadableItems(EngineVocabularyEntry),
    }),
    diff: EngineWikiChanges,
    conflicts: ReadableItems(EngineWikiConflict),
  }),
  Schema.Struct({
    goalInstanceId: Schema.NullOr(Schema.String),
    specVersion: Schema.optionalKey(Schema.String),
    wiki: Schema.toType(ContextAgentGoalWiki),
  }),
  ({ goalInstanceId, overlayStatus, view, diff, conflicts, specVersion, changedRules }) => {
    const { domainPages, domainRules, knowledgeArticles, adrs, vocabularyEntries } = diff;
    const setPages = keysOf(domainPages.added, domainPages.modified);
    const setRules = keysOf(domainRules.added, domainRules.modified);
    const setArticles = keysOf(knowledgeArticles.added, knowledgeArticles.modified);
    const setAdrs = keysOf(adrs.added, adrs.modified, adrs.superseded);
    const setVocabularyEntries = keysOf(vocabularyEntries.added, vocabularyEntries.modified);
    const present = (keys: ReadonlySet<string>, names: readonly string[]) => {
      const listed = new Set(names);
      return [...keys].every((key) => listed.has(key));
    };
    const complete =
      !specVersion ||
      (present(
        setPages,
        view.domainPages.map(({ value }) => value.slug),
      ) &&
        present(
          setRules,
          view.domainPages.flatMap(({ value }) => value.rules.map(domainRuleKey)),
        ) &&
        present(
          setArticles,
          view.knowledgeArticles.map(({ value }) => value.slug),
        ) &&
        present(
          setAdrs,
          view.adrs.map(({ value }) => value.adrId),
        ) &&
        present(
          setVocabularyEntries,
          view.vocabularyEntries.map(({ value }) => value.koreanName),
        ));
    const removedFromSpec = [
      ...domainPages.removed,
      ...domainRules.removed,
      ...knowledgeArticles.removed,
      ...adrs.removed,
    ];
    return {
      goalInstanceId,
      ...(complete && specVersion && { specVersion }),
      wiki: {
        ...(changedRules?.length && { changedRules }),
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
        vocabularyEntries: view.vocabularyEntries
          .map(({ value }) => value)
          .filter(({ koreanName }) => setVocabularyEntries.has(koreanName)),
        removedEntries: [...removedFromSpec, ...vocabularyEntries.removed],
        conflicts,
      },
    };
  },
);
export type EngineGoalWiki = typeof EngineGoalWiki.Type;

/** What the Goal's Overlay changes in the wiki, and its conflicts. */
export const readWiki = goalReader("wiki", EngineGoalWiki);

const EngineDomainQuestions = readAs(
  Schema.Struct({
    ...ContextAgentDomainQuestions.fields,
    specVersion: Schema.optionalKey(Schema.String),
    goalInstanceId: AbsentAsNull(Schema.String),
    questions: ReadableItems(EngineDomainQuestion),
    bundles: ReadableItems(EngineDomainQuestionBundle),
    allCopyText: MarkdownText,
  }),
  Schema.Struct({
    goalInstanceId: Schema.NullOr(Schema.String),
    specVersion: Schema.optionalKey(Schema.String),
    questions: ContextAgentDomainQuestions,
  }),
  ({ goalInstanceId, specVersion, ...questions }) => ({
    goalInstanceId,
    ...(specVersion && { specVersion }),
    questions,
  }),
);
export type EngineDomainQuestions = typeof EngineDomainQuestions.Type;

/** The Goal's Domain Questions, their copy texts and answers. */
export const readQuestions = goalReader("questions", EngineDomainQuestions);

const EngineGoalMergeBriefing = readAs(
  Schema.Struct({
    ...Struct.omit(ContextAgentGoalMergeBriefing.fields, ["summaryMarkdown"]),
    goalInstanceId: AbsentAsNull(Schema.String),
    wikiDiff: Schema.Struct({ summaryMarkdown: MarkdownText }),
    assumptions: ReadableItems(EngineAgentAssumption),
  }),
  Schema.Struct({
    goalInstanceId: Schema.NullOr(Schema.String),
    briefing: ContextAgentGoalMergeBriefing,
  }),
  ({ goalInstanceId, wikiDiff: { summaryMarkdown }, ...briefing }) => ({
    goalInstanceId,
    briefing: { ...briefing, summaryMarkdown },
  }),
);
export type EngineGoalMergeBriefing = typeof EngineGoalMergeBriefing.Type;

/** What the Goal changes before it merges, without code diffs. */
export const readBriefing = goalReader("briefing", EngineGoalMergeBriefing);
