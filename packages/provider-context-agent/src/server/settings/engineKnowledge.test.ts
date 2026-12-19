import { assert, describe, it } from "@effect/vitest";
import {
  ContextAgentMemoryEvidenceResult,
  ContextAgentProjectMemoryResult,
  ContextAgentProjectWikiResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  answerProjectQuestion,
  readMemoryEvidence,
  readProjectWiki,
  searchProjectMemory,
} from "./engineKnowledge.ts";

const APP_URL = "http://127.0.0.1:5173/";

const mockApp = (status: number, body: object) => {
  const sent: Array<{
    readonly method: string;
    readonly path: string;
    readonly search: string;
    readonly body: string;
  }> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const parsed = new URL(request.url);
      sent.push({
        method: request.method,
        path: parsed.pathname,
        search: parsed.search,
        body: Predicate.isTagged(request.body, "Uint8Array")
          ? new TextDecoder().decode(request.body.body)
          : "",
      });
      return HttpClientResponse.fromWeb(request, Response.json(body, { status }));
    }),
  );
  return { client, sent };
};

describe("context-agent project wiki & knowledge base", () => {
  it.effect(
    "decodes project wiki with knowledge articles, challenged provenance, and questions",
    () =>
      Effect.gen(function* () {
        const { client, sent } = mockApp(200, {
          projectId: "proj-1",
          baseRevision: 2,
          selectedGoalInstanceId: null,
          overlayStatus: null,
          view: {
            domainPages: [
              {
                value: {
                  slug: "refund",
                  title: "환불",
                  summary: "환불 정책",
                  rules: [
                    {
                      slug: "refund",
                      ruleId: "r1",
                      body: "결제 후 7일 이내 환불 가능",
                      provenance: { source: "memory", quote: "7일 이내", nodeId: "n-1" },
                    },
                  ],
                },
                fromOverlay: false,
              },
            ],
            knowledge: [
              {
                value: {
                  slug: "settlement",
                  title: "정산 주기",
                  summary: "배경 설명",
                  body: "영업일 기준 처리",
                  provenance: { source: "user", quote: "영업일 기준" },
                  relatedDomainSlugs: ["refund"],
                },
                fromOverlay: false,
              },
            ],
            adrs: [],
            glossary: [],
          },
          diff: null,
          conflicts: [],
          overlays: [],
          challengedProvenance: [
            {
              nodeId: "n-1",
              appliedCount: 1,
              unconfirmedCount: 0,
              latestReason: "정책 변경",
              latestChallengingNodeId: "n-2",
            },
          ],
          questions: [],
          assumptions: [],
          openBundles: [],
          openAllCopyText: "",
          markdownFiles: { "knowledge/settlement.md": "# 정산 주기" },
        });

        const result = yield* readProjectWiki(client, APP_URL, { projectId: "proj-1" });
        assert.equal(sent[0]?.path, "/api/projects/proj-1/wiki");
        assert.isTrue(ContextAgentProjectWikiResult.guards.Available(result));
        if (ContextAgentProjectWikiResult.guards.Available(result)) {
          assert.equal(result.wiki.knowledge[0]?.slug, "settlement");
          assert.equal(result.wiki.domainPages[0]?.rules[0]?.provenance.nodeId, "n-1");
          assert.equal(result.wiki.challengedProvenance[0]?.latestChallengingNodeId, "n-2");
        }
      }),
  );

  it.effect("returns Unsupported when an older engine lacks project wiki or memory routes", () =>
    Effect.gen(function* () {
      const missingRoute = mockApp(404, { error: "not_found" });
      const wiki = yield* readProjectWiki(missingRoute.client, APP_URL, { projectId: "proj-1" });
      const memory = yield* searchProjectMemory(missingRoute.client, APP_URL, {
        projectId: "proj-1",
      });
      const evidence = yield* readMemoryEvidence(missingRoute.client, APP_URL, {
        projectId: "proj-1",
        nodeId: "n-1",
      });
      assert.isTrue(ContextAgentProjectWikiResult.guards.Unsupported(wiki));
      assert.isTrue(ContextAgentProjectMemoryResult.guards.Unsupported(memory));
      assert.isTrue(ContextAgentMemoryEvidenceResult.guards.Unsupported(evidence));

      const missingNode = mockApp(404, { error: "memory_node_not_found" });
      const notFound = yield* readMemoryEvidence(missingNode.client, APP_URL, {
        projectId: "proj-1",
        nodeId: "missing",
      });
      assert.isTrue(ContextAgentMemoryEvidenceResult.guards.NotFound(notFound));
    }),
  );

  it.effect("posts stakeholder question answers and decodes suggested follow-up Goal", () =>
    Effect.gen(function* () {
      const { client, sent } = mockApp(200, {
        choiceId: "later",
        note: "다음 릴리스에 반영",
        resolution: "unapplied_post_merge",
        suggestedGoal: {
          statement: "환불 시점을 다음 날로 변경",
          rationale: "병합 후 답변 도착",
        },
        answeredAt: "2026-12-19T00:00:00.000Z",
      });
      const result = yield* answerProjectQuestion(client, APP_URL, {
        sessionId: "sess-1",
        questionId: "q-1",
        choiceId: "later",
        note: "다음 릴리스에 반영",
      });
      assert.equal(sent[0]?.method, "POST");
      assert.equal(sent[0]?.path, "/api/sessions/sess-1/questions/q-1");
      assert.equal(result.resolution, "unapplied_post_merge");
      assert.equal(result.suggestedGoal?.statement, "환불 시점을 다음 날로 변경");
    }),
  );
});
