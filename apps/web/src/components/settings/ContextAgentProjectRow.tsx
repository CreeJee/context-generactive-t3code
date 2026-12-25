import {
  type ContextAgentProjectChoice,
  contextAgentProjects,
} from "@t3tools/client-runtime/context-agent-wiki";
import type { ContextAgentAppSettings } from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useState } from "react";

import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "./settingsLayout";
import { useOptionalSettingsScope } from "./SettingsScopeContext";

/** The app's project a page shows: the one chosen, or else the settings scope's, or the first. */
export function useContextAgentProject(
  settings: ContextAgentAppSettings,
  environmentId: EnvironmentId,
) {
  const scope = useOptionalSettingsScope()?.scope;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const projects = contextAgentProjects(settings);
  const scopeRoot =
    scope?.kind === "project" || scope?.kind === "checkout"
      ? scope.members.find((member) => member.environmentId === environmentId)?.workspaceRoot
      : undefined;
  const project =
    projects.find(({ id }) => id === chosenId) ??
    projects.find(({ root }) => root === scopeRoot) ??
    projects[0] ??
    null;
  return { projects, project, chooseProject: setChosenId };
}

export function ContextAgentProjectRow(props: {
  readonly projects: ReadonlyArray<ContextAgentProjectChoice>;
  readonly project: ContextAgentProjectChoice;
  readonly onChoose: (projectId: string) => void;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      title={gt`Project`}
      description={props.project.root}
      control={
        <Select
          value={props.project.id}
          onValueChange={(value) => {
            if (value !== null) props.onChoose(value);
          }}
        >
          <SelectTrigger aria-label={gt`Project`} size="sm">
            <SelectValue>{props.project.name}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {props.projects.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {candidate.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
