import { assert, describe, it } from "@effect/vitest";
import {
  ContextAgentKnowledgeTrackingState,
  ContextAgentMemoryEvidenceResult,
  ContextAgentProjectVocabularyCommand,
  ContextAgentProjectKnowledgeJobCommand,
  ContextAgentProjectKnowledgeJobsResult,
  ContextAgentProjectMemoryResult,
  ContextAgentProjectWikiResult,
  ContextAgentWikiCompileState,
} from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  answerProjectQuestion,
  editProjectVocabulary,
  readMemoryEvidence,
  readProjectKnowledgeJobs,
  readProjectWiki,
  runProjectKnowledgeJob,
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
            knowledgeArticles: [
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
            vocabularyTerms: [],
          },
          diff: null,
          conflicts: [],
          overlays: [
            ...Array.from({ length: 60 }, (_, index) => ({
              goalInstanceId: `user-edit-${index}`,
              sessionId: null,
              sessionTitle: null,
              origin: "user_edit",
              status: "promoted",
              baseRevisionAtOpen: 1,
              openedAt: "2026-12-21T00:00:00.000Z",
              promotedRevision: 2,
              entryCount: 1,
              conflictCount: 0,
            })),
            {
              goalInstanceId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
              sessionId: null,
              sessionTitle: null,
              origin: "wiki_proposal",
              status: "draft",
              baseRevisionAtOpen: 2,
              openedAt: "2026-12-20T00:01:00.000Z",
              promotedRevision: null,
              entryCount: 7,
              conflictCount: 0,
            },
          ],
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
          assert.equal(result.wiki.knowledgeArticles[0]?.slug, "settlement");
          assert.equal(result.wiki.domainPages[0]?.rules[0]?.provenance.nodeId, "n-1");
          assert.equal(
            result.wiki.overlays[0]?.origin,
            "wiki_proposal",
            "a change still open comes before a long history",
          );
          // Clients before v0.10.0 know no other origin for it.
          assert.include(
            result.wiki.overlays.find(({ goalInstanceId }) => goalInstanceId === "user-edit-0"),
            { origin: "wiki_proposal", editedByUser: true },
          );
          assert.isNull(result.wiki.vocabulary, "an engine that cannot edit terms gives no list");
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

  it.effect("posts a vocabulary change and gives back every term", () =>
    Effect.gen(function* () {
      const term = { term: "주문", codeTerm: null, meaning: "확정된 구매", forbiddenSynonyms: [] };
      const { client, sent } = mockApp(200, [term]);
      const { Put, Remove } = ContextAgentProjectVocabularyCommand.cases;
      const result = yield* editProjectVocabulary(client, APP_URL, {
        projectId: "proj-1",
        command: Put.make({ ...term, replaces: "구매", asRead: { ...term, term: "구매" } }),
      });
      yield* editProjectVocabulary(client, APP_URL, {
        projectId: "proj-1",
        command: Remove.make({ term: "주문", asRead: term }),
      });
      assert.deepEqual(result.vocabulary, [term]);
      assert.equal(sent[0]?.path, "/api/projects/proj-1/vocabulary");
      assert.deepEqual(
        sent.map(({ body }) => JSON.parse(body)),
        [
          { type: "put", ...term, replaces: "구매", asRead: { ...term, term: "구매" } },
          { type: "remove", term: "주문", asRead: term },
        ],
      );
    }),
  );

  it.effect("posts domain question answers and decodes suggested follow-up Goal", () =>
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

  it.effect(
    "decodes memory topTopics, pagination cursor, and retries curated as note on HTTP 400",
    () =>
      Effect.gen(function* () {
        const calls: Array<string> = [];
        const client = HttpClient.make((request) =>
          Effect.sync(() => {
            calls.push(request.url);
            const parsed = new URL(request.url);
            if (parsed.searchParams.get("kind") === "curated") {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({ error: "invalid_kind" }, { status: 400 }),
              );
            }
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                projectId: "proj-1",
                query: "",
                mode: "browse",
                counts: {
                  totalNodes: 60000,
                  topicCount: 120,
                  noteCount: 14,
                  planCount: 4,
                  challengedCount: 3,
                },
                topTopics: [{ topicId: "t1", label: "refund", linkedCount: 42 }],
                activeTopic: "refund",
                hasMore: true,
                nextBeforeSeq: 1234,
                items: [],
              }),
            );
          }),
        );

        const result = yield* searchProjectMemory(client, APP_URL, {
          projectId: "proj-1",
          kind: "curated",
          topic: "refund",
          beforeSeq: 2000,
          limit: 40,
        });
        assert.equal(calls.length, 2);
        assert.isTrue(calls[0]!.includes("kind=curated"));
        assert.isTrue(calls[0]!.includes("topic=refund"));
        assert.isTrue(calls[0]!.includes("beforeSeq=2000"));
        assert.isTrue(calls[1]!.includes("kind=note"));
        assert.isTrue(ContextAgentProjectMemoryResult.guards.Available(result));
        if (ContextAgentProjectMemoryResult.guards.Available(result)) {
          assert.equal(result.memory.counts.planCount, 4);
          assert.equal(result.memory.topTopics[0]?.label, "refund");
          assert.equal(result.memory.activeTopic, "refund");
          assert.equal(result.memory.hasMore, true);
          assert.equal(result.memory.nextBeforeSeq, 1234);
        }
      }),
  );

  it.effect("reads and triggers project knowledge batch jobs and handles 404 Unsupported", () =>
    Effect.gen(function* () {
      const missing = mockApp(404, { error: "not_found" });
      const unsupported = yield* readProjectKnowledgeJobs(missing.client, APP_URL, {
        projectId: "proj-1",
      });
      assert.isTrue(ContextAgentProjectKnowledgeJobsResult.guards.Unsupported(unsupported));

      const { client, sent } = mockApp(200, {
        projectId: "proj-1",
        coverage: {
          eligibleStatements: 100,
          trackedStatements: 40,
          pendingStatements: 60,
          unqueuedStatements: 0,
          failedStatements: 2,
          unembeddedNodes: 5,
        },
        tracking: {
          type: "running",
          startedAt: "2026-12-20T00:00:00.000Z",
          phase: "interpreting",
          done: 10,
          total: 60,
          topicsAdded: 3,
          correctionsAdded: 1,
          failedInRun: 0,
        },
        wikiCompilation: {
          type: "completed",
          startedAt: "2026-12-20T00:00:00.000Z",
          completedAt: "2026-12-20T00:01:00.000Z",
          clustersProcessed: 4,
          added: {
            domainPages: 1,
            domainRules: 2,
            knowledgeArticles: 1,
            adrs: 0,
            vocabularyTerms: 3,
          },
          skippedImpure: 1,
          skippedWithoutUserStatement: 2,
          skippedNonReusableKnowledge: 1,
        },
        pendingWikiProposals: [
          {
            proposalId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
            openedAt: "2026-12-20T00:01:00.000Z",
            entryCount: 7,
          },
        ],
      });
      const started = yield* runProjectKnowledgeJob(client, APP_URL, {
        projectId: "proj-1",
        command: ContextAgentProjectKnowledgeJobCommand.cases.StartTracking.make({
          retryFailed: true,
        }),
      });
      assert.equal(sent[0]?.method, "POST");
      assert.equal(sent[0]?.path, "/api/projects/proj-1/knowledge-jobs");
      assert.equal(JSON.parse(sent[0]!.body).type, "start_tracking");
      assert.isTrue(ContextAgentProjectKnowledgeJobsResult.guards.Available(started));
      if (ContextAgentProjectKnowledgeJobsResult.guards.Available(started)) {
        assert.isTrue(ContextAgentKnowledgeTrackingState.guards.Running(started.jobs.tracking));
        assert.isTrue(ContextAgentWikiCompileState.guards.Completed(started.jobs.wikiCompilation));
      }

      const wikiStarted = yield* runProjectKnowledgeJob(client, APP_URL, {
        projectId: "proj-1",
        command: ContextAgentProjectKnowledgeJobCommand.cases.StartWiki.make({}),
      });
      assert.equal(JSON.parse(sent[1]!.body).type, "start_wiki");
      assert.isTrue(ContextAgentProjectKnowledgeJobsResult.guards.Available(wikiStarted));
      if (ContextAgentProjectKnowledgeJobsResult.guards.Available(wikiStarted)) {
        assert.deepEqual(wikiStarted.jobs.pendingWikiProposals, [
          {
            proposalId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
            openedAt: "2026-12-20T00:01:00.000Z",
            entryCount: 7,
          },
        ]);
      }

      yield* runProjectKnowledgeJob(client, APP_URL, {
        projectId: "proj-1",
        command: ContextAgentProjectKnowledgeJobCommand.cases.ApproveWikiProposal.make({
          proposalId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
        }),
      });
      assert.deepEqual(JSON.parse(sent[2]!.body), {
        type: "approve_wiki_proposal",
        proposalId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
      });

      yield* runProjectKnowledgeJob(client, APP_URL, {
        projectId: "proj-1",
        command: ContextAgentProjectKnowledgeJobCommand.cases.DiscardWikiProposal.make({
          proposalId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
        }),
      });
      assert.deepEqual(JSON.parse(sent[3]!.body), {
        type: "discard_wiki_proposal",
        proposalId: "0198f3a2-7c41-7d10-9b6e-3f2a5c8d1e01",
      });
    }),
  );
});
