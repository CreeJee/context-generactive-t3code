/**
 * Reads a conversation's redacted evidence bundle and webhook delivery status from the running
 * context-agent engine (`/api/problem-reports/*`) for T3's triage context.
 *
 * @module provider-context-agent/server/problemReports
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";

import { normalizeEngineUrl, readFromEngine, readTextFromEngine } from "./engineHttp.ts";

export const ContextAgentBundleText = Schema.Struct({
  text: Schema.String,
  cut: Schema.Boolean,
});
export type ContextAgentBundleText = typeof ContextAgentBundleText.Type;

const ContextAgentBundleSection = <S extends Schema.Top>(item: S) =>
  Schema.Struct({
    status: Schema.String,
    items: Schema.Array(item),
    truncated: Schema.Boolean,
  });

export const ContextAgentBundleSpan = Schema.Struct({
  path: Schema.Array(Schema.String),
  failure: Schema.String,
  endedAt: Schema.String,
  durationMs: Schema.Finite,
});
export type ContextAgentBundleSpan = typeof ContextAgentBundleSpan.Type;

export const ContextAgentBundleSpanTotal = Schema.Struct({
  path: Schema.Array(Schema.String),
  count: Schema.Int,
  failed: Schema.Int,
  totalMs: Schema.Finite,
  maxMs: Schema.Finite,
  firstStartedAt: Schema.String,
});
export type ContextAgentBundleSpanTotal = typeof ContextAgentBundleSpanTotal.Type;

export const ContextAgentBundleRun = Schema.Struct({
  seq: Schema.Int,
  ref: Schema.String,
  status: Schema.String,
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  error: Schema.NullOr(
    Schema.Struct({
      code: Schema.NullOr(Schema.String),
      detail: ContextAgentBundleText,
    }),
  ),
  eventsCut: Schema.Boolean,
  failedSpans: Schema.optionalKey(Schema.Array(ContextAgentBundleSpan)),
  spanTotals: Schema.optionalKey(Schema.Array(ContextAgentBundleSpanTotal)),
});
export type ContextAgentBundleRun = typeof ContextAgentBundleRun.Type;

export const ContextAgentBundleIntegration = Schema.Struct({
  kind: Schema.String,
  name: Schema.String,
  scope: Schema.String,
  status: Schema.String,
  code: Schema.NullOr(Schema.String),
});
export type ContextAgentBundleIntegration = typeof ContextAgentBundleIntegration.Type;

export const ContextAgentBundleBoard = Schema.Struct({
  ref: Schema.String,
  status: Schema.String,
  health: Schema.String,
  goalTasks: Schema.Array(
    Schema.Struct({
      goalTask: Schema.String,
      failureStreak: Schema.Int,
      replans: Schema.Int,
      reason: Schema.NullOr(Schema.String),
    }),
  ),
});
export type ContextAgentBundleBoard = typeof ContextAgentBundleBoard.Type;

export const ContextAgentBundleDefect = Schema.Struct({
  tag: Schema.String,
  location: Schema.String,
  count: Schema.Int,
  lastAt: Schema.String,
});
export type ContextAgentBundleDefect = typeof ContextAgentBundleDefect.Type;

export const ContextAgentDiagnosticBundle = Schema.Struct({
  version: Schema.Int,
  collectedAt: Schema.String,
  environment: Schema.Struct({
    release: Schema.String,
    platform: Schema.String,
    runtime: Schema.String,
    provider: Schema.NullOr(Schema.String),
    model: Schema.NullOr(Schema.String),
    goalTaskConcurrency: Schema.NullOr(Schema.Int),
  }),
  session: Schema.Struct({
    ref: Schema.String,
    title: Schema.NullOr(ContextAgentBundleText),
    runCount: Schema.Int,
  }),
  integrations: ContextAgentBundleSection(ContextAgentBundleIntegration),
  conversationImports: ContextAgentBundleSection(Schema.Struct({ health: Schema.String })),
  boards: ContextAgentBundleSection(ContextAgentBundleBoard),
  defects: ContextAgentBundleSection(ContextAgentBundleDefect),
  timeline: ContextAgentBundleSection(ContextAgentBundleRun),
});
export type ContextAgentDiagnosticBundle = typeof ContextAgentDiagnosticBundle.Type;

export const ContextAgentReportDeliveryStatus = Schema.Struct({
  configured: Schema.Boolean,
  webhookIdSuffix: Schema.NullOr(Schema.String),
  defectReports: Schema.Boolean,
});
export type ContextAgentReportDeliveryStatus = typeof ContextAgentReportDeliveryStatus.Type;

export interface ContextAgentReportEvidence {
  readonly engineUrl: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly rawJson: string;
  readonly bundle: ContextAgentDiagnosticBundle;
  readonly delivery: ContextAgentReportDeliveryStatus | null;
}

const EngineProjects = Schema.Array(Schema.Struct({ id: Schema.String }));
const decodeDiagnosticBundle = Schema.decodeUnknownOption(
  Schema.fromJsonString(ContextAgentDiagnosticBundle),
);

/** Reads whether the engine has a developer Discord webhook configured for report delivery. */
export const readContextAgentReportDeliveryStatus = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
): Effect.Effect<Option.Option<ContextAgentReportDeliveryStatus>> =>
  readFromEngine(
    httpClient,
    `${normalizeEngineUrl(engineUrl)}/api/problem-reports/delivery`,
    ContextAgentReportDeliveryStatus,
  );

/**
 * Reads the secret-redacted `DiagnosticBundle` for `sessionId` by locating the owning project in the
 * running context-agent engine. Returns none when the app or session is unavailable.
 */
export const readContextAgentReportEvidence = Effect.fn("contextAgent.readReportEvidence")(
  function* (
    httpClient: HttpClient.HttpClient,
    engineUrl: string,
    sessionId: string,
  ): Effect.fn.Return<Option.Option<ContextAgentReportEvidence>> {
    const baseUrl = normalizeEngineUrl(engineUrl);
    const [projects, delivery] = yield* Effect.all(
      [
        readFromEngine(httpClient, `${baseUrl}/api/projects`, EngineProjects),
        readContextAgentReportDeliveryStatus(httpClient, baseUrl),
      ],
      { concurrency: "unbounded" },
    );
    if (Option.isNone(projects)) return Option.none();

    const encodedSession = encodeURIComponent(sessionId);
    for (const project of projects.value) {
      const url = `${baseUrl}/api/problem-reports/evidence?project=${encodeURIComponent(project.id)}&session=${encodedSession}`;
      const body = yield* readTextFromEngine(httpClient, url);
      if (Option.isNone(body)) continue;
      const bundle = decodeDiagnosticBundle(body.value);
      if (Option.isNone(bundle)) continue;
      return Option.some({
        engineUrl: baseUrl,
        projectId: project.id,
        sessionId,
        rawJson: body.value,
        bundle: bundle.value,
        delivery: Option.getOrNull(delivery),
      });
    }
    return Option.none();
  },
);
