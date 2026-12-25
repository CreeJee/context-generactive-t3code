import type { MenuAction } from "@react-native-menu/menu";
import {
  type ContextAgentProjectChoice,
  contextAgentProjects,
} from "@t3tools/client-runtime/context-agent-wiki";
import type { ContextAgentAppSettings } from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { Menu } from "../../../components/ui/Menu";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";

/** The app's project a page shows: the one chosen, or else the settings filter's, or the first. */
export function useContextAgentProject(
  settings: ContextAgentAppSettings,
  environmentId: EnvironmentId,
) {
  const { projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const projects = contextAgentProjects(settings);
  const filterRoot = projectGroups
    .find((group) => group.key === selectedProjectKey)
    ?.members.find((member) => member.project.environmentId === environmentId)
    ?.project.workspaceRoot;
  const project =
    projects.find(({ id }) => id === chosenId) ??
    projects.find(({ root }) => root === filterRoot) ??
    projects[0] ??
    null;
  return { projects, project, chooseProject: setChosenId };
}

export function ContextAgentMobileProjectRow(props: {
  readonly projects: ReadonlyArray<ContextAgentProjectChoice>;
  readonly project: ContextAgentProjectChoice;
  readonly onChoose: (projectId: string) => void;
}) {
  const gt = useGT();
  const actions: MenuAction[] = props.projects.map((candidate) => ({
    id: candidate.id,
    title: candidate.name,
    state: candidate.id === props.project.id ? "on" : "off",
  }));
  return (
    <View className="flex-row items-center justify-between gap-2 px-4 py-3">
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" className="text-foreground">
          {gt`Project`}
        </Text>
        <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
          {props.project.root}
        </Text>
      </View>
      <Menu
        title={gt`Project`}
        actions={actions}
        onPressAction={({ nativeEvent }) => props.onChoose(nativeEvent.event)}
      >
        <Chip label={props.project.name} trailingIcon="chevron.down" />
      </Menu>
    </View>
  );
}
