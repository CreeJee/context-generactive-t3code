/**
 * The context-agent engine's improvements over its HTTP API, read into T3's contract: where its scan
 * of the open projects' history stands, the work specifications it last recorded, and starting or
 * stopping a scan. Read only when a client asks; the settings feed does not carry them.
 *
 * @module provider-context-agent/server/settings/engineImprovements
 */
import {
  type ContextAgentEngineSettingsError,
  ContextAgentImprovementItem,
  ContextAgentImprovementReading,
  ContextAgentImprovementReport,
  ContextAgentImprovementScan,
  ContextAgentImprovementScanCommand,
  ContextAgentImprovementScanState,
  ContextAgentImprovements,
} from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as HttpClient from "effect/http/HttpClient";

import { KnownCode, readAs } from "../engineSchema.ts";
import { engineUnionOf, JsonTaggedUnion } from "../engineUnion.ts";
import {
  getEngineSettingAnswer,
  postEngineSetting,
  readEngineSettingAnswer,
} from "./engineSettingsHttp.ts";
import { MEMORY_JOB_FAILURES } from "./engineKnowledge.ts";

export const IMPROVEMENTS_PATH = "/api/settings/improvements";

const EngineScanState = engineUnionOf(ContextAgentImprovementScanState, {
  fields: { failure: KnownCode({ ...MEMORY_JOB_FAILURES, report: "report" }) },
  keys: { failure: "reason" },
});

const readings = ContextAgentImprovementReading.cases;
const { rule, change } = readings.Interpreted.fields;
const EngineInterpretation = JsonTaggedUnion({
  interpreted: { title: Schema.String, rule, change },
  failed: {},
});

const itemFields = Struct.omit(ContextAgentImprovementItem.fields, ["reading"]);
/** An item the model read goes by the model's title. */
const EngineImprovementItem = readAs(
  Schema.Struct({
    ...itemFields,
    source: Schema.Literals(["correction", "tool_failure", "goal_task_failure"]).transform([
      "correction",
      "toolFailure",
      "goalTaskFailure",
    ]),
    interpretation: EngineInterpretation,
  }),
  Schema.toType(ContextAgentImprovementItem),
  ({ interpretation, ...item }) =>
    EngineInterpretation.match(interpretation, {
      interpreted: ({ title, rule, change }) => ({
        ...item,
        title,
        reading: readings.Interpreted.make({ rule, change }),
      }),
      failed: () => ({ ...item, reading: readings.NotInterpreted.make({}) }),
    }),
);

/** What T3 shows of the app's answer; the evidence stays in the app and its documents. */
const EngineImprovements = Schema.Struct({
  state: EngineScanState,
  scan: Schema.NullOr(
    Schema.Struct({
      ...ContextAgentImprovementScan.fields,
      reports: Schema.Array(
        Schema.Struct({
          ...ContextAgentImprovementReport.fields,
          items: Schema.Array(EngineImprovementItem),
        }),
      ),
    }),
  ),
});

/** The app could not read the projects' history (`storage`) or its documents (`report`). */
const decodeImprovementRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.Literal("improvement_failed"),
      reason: Schema.optionalKey(Schema.String),
    }),
  ),
);

export const readImprovements = (httpClient: HttpClient.HttpClient, engineUrl: string) =>
  Effect.flatMap(getEngineSettingAnswer(httpClient, engineUrl, IMPROVEMENTS_PATH), (answer) =>
    Option.match(answer.status === 200 ? Option.none() : decodeImprovementRefusal(answer.body), {
      onNone: (): Effect.Effect<ContextAgentImprovements, ContextAgentEngineSettingsError> =>
        Effect.map(readEngineSettingAnswer(EngineImprovements)(answer), (read) =>
          ContextAgentImprovements.cases.Read.make(read),
        ),
      onSome: ({ reason }) =>
        Effect.succeed(
          ContextAgentImprovements.cases.Unreadable.make({
            failure: reason === "storage" || reason === "report" ? reason : "other",
          }),
        ),
    }),
  );

const encodeScanCommand = Schema.encodeEffect(engineUnionOf(ContextAgentImprovementScanCommand));

/** Starts or stops the scan; clients read where it stands again. */
export const runImprovementScan = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  command: ContextAgentImprovementScanCommand,
) =>
  encodeScanCommand(command).pipe(
    Effect.orDie,
    Effect.flatMap((body) => postEngineSetting(httpClient, engineUrl, IMPROVEMENTS_PATH, body)),
  );
