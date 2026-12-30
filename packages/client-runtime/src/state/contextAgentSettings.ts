import {
  CONTEXT_AGENT_SETTINGS_WS_METHODS,
  ContextAgentImprovements,
  ContextAgentImprovementScanState,
  ContextAgentKnowledgeTrackingState,
  ContextAgentProjectKnowledgeJobsResult,
  ContextAgentWikiProposalJobState,
} from "@t3tools/contracts/contextAgentSettings";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createContextAgentSettingsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    // The accounts of a context-agent instance's app while its settings are open.
    accounts: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:context-agent:accounts",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.subscribeAccounts,
      idleTtlMs: 0,
    }),
    // The models the app's accounts can run, while a model picker is in use.
    modelChoices: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:context-agent:model-choices",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.subscribeModelChoices,
      idleTtlMs: 0,
    }),
    // One change to the app's accounts, a model test, or a look at an endpoint's models.
    accountCommand: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:context-agent:account-command",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.accountCommand,
    }),
    // The app's own settings while its settings page is open.
    engineSettings: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:context-agent:app-settings",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.subscribeEngineSettings,
      idleTtlMs: 0,
    }),
    // One change to the app's own settings.
    engineSettingsCommand: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:context-agent:app-settings-command",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.engineSettingsCommand,
    }),
    // The app's improvements, read when their section opens and every two seconds while a scan
    // runs: the documents are large, so no feed carries them.
    improvements: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:context-agent:improvements",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.readImprovements,
      staleTimeMs: 0,
      idleTtlMs: 0,
      refreshIntervalMs: 2_000,
      isFinal: (improvements) =>
        !ContextAgentImprovements.guards.Read(improvements) ||
        !ContextAgentImprovementScanState.guards.Running(improvements.state),
    }),
    // Starts or stops the app's improvement scan.
    improvementScan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:context-agent:improvement-scan",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.improvementScan,
    }),
    // Project-level LLM Wiki view (Base or Goal Overlay lens), questions, and markdown projection.
    projectWiki: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:context-agent:project-wiki",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.readProjectWiki,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
    }),
    // Project-level Knowledge Base (memory graph search and empty-query browse).
    projectMemory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:context-agent:project-memory",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.searchProjectMemory,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
    }),
    // Exact paginated original evidence and causal correction/provenance trace for one node.
    memoryEvidence: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:context-agent:memory-evidence",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.readMemoryEvidence,
      staleTimeMs: 10_000,
      idleTtlMs: 30_000,
    }),
    // Records an answer to a domain question against a Goal session from the project Wiki view.
    answerProjectDomainQuestion: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:context-agent:answer-project-question",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.answerProjectDomainQuestion,
    }),
    // Per-project knowledge base batch jobs (provenance tracking + LLM Wiki compilation), polled
    // every two seconds only while either job is running.
    projectKnowledgeJobs: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:context-agent:project-knowledge-jobs",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.readProjectKnowledgeJobs,
      staleTimeMs: 0,
      idleTtlMs: 10_000,
      refreshIntervalMs: 2_000,
      isFinal: (result) =>
        !ContextAgentProjectKnowledgeJobsResult.guards.Available(result) ||
        (!ContextAgentKnowledgeTrackingState.guards.Running(result.jobs.tracking) &&
          !ContextAgentWikiProposalJobState.guards.Running(result.jobs.wikiProposalJob)),
    }),
    // Starts or stops a project's provenance batch tracking or LLM Wiki compilation job.
    runProjectKnowledgeJob: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:context-agent:run-project-knowledge-job",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.runProjectKnowledgeJob,
    }),
    // Adds, changes or removes one entry of a project's vocabulary.
    editProjectVocabulary: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:context-agent:edit-project-vocabulary",
      tag: CONTEXT_AGENT_SETTINGS_WS_METHODS.editProjectVocabulary,
    }),
  };
}
