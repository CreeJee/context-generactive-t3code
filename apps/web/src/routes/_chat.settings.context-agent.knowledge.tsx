import { createFileRoute } from "@tanstack/react-router";
import { ContextAgentWikiPage } from "../components/settings/ContextAgentSettingsPanel";

export const Route = createFileRoute("/_chat/settings/context-agent/knowledge")({
  component: ContextAgentWikiPage,
});
