import {
  EMPTY_GLOSSARY_DRAFT,
  GLOSSARY_MEANING_LIMIT,
  GLOSSARY_NAME_LIMIT,
  type GlossaryDraft,
  glossaryDraftOf,
  glossaryPutOf,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  ContextAgentProjectGlossaryCommand,
  type ContextAgentProjectGlossaryEntry,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { ContextAgentProjectTarget } from "./contextAgentKnowledgeJobs";
import { commandFailureMessage } from "./contextAgentModelChoices";

/** The word open in the form: a new one, or the one with this name. */
type OpenWord = { readonly replaces: string | null };

/**
 * The project's words, which every agent in the project reads. The user's changes are saved at
 * once; `editable` is false for an app that cannot take them.
 */
export function ContextAgentMobileGlossary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly entries: ReadonlyArray<ContextAgentProjectGlossaryEntry>;
  readonly total: number;
  readonly editable: boolean;
  readonly onChanged: () => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId, projectId } = props.target;
  const [open, setOpen] = useState<OpenWord | null>(null);
  const [saving, setSaving] = useState(false);
  const edit = useAtomCommand(contextAgentSettingsEnvironment.editProjectGlossary, {
    reportFailure: false,
  });

  const send = async (command: ContextAgentProjectGlossaryCommand, failureTitle: string) => {
    setSaving(true);
    const result = await edit({ environmentId, input: { instanceId, projectId, command } });
    setSaving(false);
    const failure = commandFailureMessage(result, failureTitle, m);
    if (failure !== null) props.onError(`${failureTitle}: ${failure}`);
    if (!AsyncResult.isSuccess(result)) return;
    setOpen(null);
    props.onChanged();
  };

  const save = (command: ContextAgentProjectGlossaryCommand) =>
    void send(command, gt`Could not save the word`);

  const remove = (term: string) =>
    Dialog.confirm({
      title: gt`Remove “${{ term }}” from the glossary?`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void send(
          ContextAgentProjectGlossaryCommand.cases.Remove.make({ term }),
          gt`Could not remove the word`,
        ),
    });

  return (
    <View className="gap-3">
      <Text textRole="footnote" className="text-foreground-muted">
        {props.editable
          ? gt`Every agent in this project uses these words. Your changes are saved at once.`
          : gt`Update and restart the context-agent app to change the glossary.`}
      </Text>

      {!props.editable ? null : open !== null && open.replaces === null ? (
        <GlossaryForm
          initial={EMPTY_GLOSSARY_DRAFT}
          replaces={null}
          saving={saving}
          onSave={save}
          onCancel={() => setOpen(null)}
        />
      ) : (
        <Button
          size="compact"
          icon="plus"
          label={gt`Add word`}
          disabled={saving}
          onPress={() => setOpen({ replaces: null })}
        />
      )}

      {props.entries.length === 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.total === 0 ? gt`No words yet.` : gt`No word matches the filter.`}
        </Text>
      ) : (
        props.entries.map((entry) =>
          open?.replaces === entry.term ? (
            <GlossaryForm
              key={entry.term}
              initial={glossaryDraftOf(entry)}
              replaces={entry.term}
              saving={saving}
              onSave={save}
              onCancel={() => setOpen(null)}
              onRemove={() => remove(entry.term)}
            />
          ) : (
            <View
              key={entry.term}
              className="gap-1.5 rounded-xl border border-border-subtle bg-subtle p-3"
            >
              <View className="flex-row flex-wrap items-center gap-1.5">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {entry.term}
                </Text>
                {entry.codeTerm === null ? null : (
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {entry.codeTerm}
                  </Text>
                )}
              </View>
              <Text selectable textRole="footnote" className="text-foreground">
                {entry.meaning}
              </Text>
              {entry.forbiddenSynonyms.length > 0 ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`Words to avoid`}: {entry.forbiddenSynonyms.join(", ")}
                </Text>
              ) : null}
              {props.editable ? (
                <Button
                  size="compact"
                  icon="pencil"
                  label={gt`Edit`}
                  accessibilityLabel={gt`Edit “${{ term: entry.term }}”`}
                  disabled={saving}
                  onPress={() => setOpen({ replaces: entry.term })}
                />
              ) : null}
            </View>
          ),
        )
      )}
    </View>
  );
}

function GlossaryForm(props: {
  readonly initial: GlossaryDraft;
  readonly replaces: string | null;
  readonly saving: boolean;
  readonly onSave: (command: ContextAgentProjectGlossaryCommand) => void;
  readonly onCancel: () => void;
  readonly onRemove?: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(props.initial);
  const command = glossaryPutOf(draft, props.replaces);
  const field = (
    key: keyof GlossaryDraft,
    label: string,
    options?: { readonly placeholder?: string; readonly maxLength?: number },
  ) => (
    <View className="gap-1">
      <Text textRole="caption" className="text-foreground-muted">
        {label}
      </Text>
      <AppTextInput
        accessibilityLabel={label}
        value={draft[key]}
        placeholder={options?.placeholder}
        maxLength={options?.maxLength}
        onChangeText={(text) => setDraft((current) => ({ ...current, [key]: text }))}
      />
    </View>
  );
  return (
    <View className="gap-2.5 rounded-xl border border-border-subtle bg-subtle p-3">
      {field("term", gt({ context: "a term of the project's glossary" })`Word`, {
        maxLength: GLOSSARY_NAME_LIMIT,
      })}
      {field("codeTerm", gt`Code name`, {
        maxLength: GLOSSARY_NAME_LIMIT,
        placeholder: gt`Leave empty when the code has none`,
      })}
      {field("meaning", gt`Meaning`, { maxLength: GLOSSARY_MEANING_LIMIT })}
      {field("forbiddenSynonyms", gt`Words to avoid`, {
        placeholder: gt`Up to 10, separated by commas`,
      })}
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          tone="primary"
          label={gt({ context: "verb" })`Save`}
          loading={props.saving}
          disabled={command === null || props.saving}
          onPress={() => {
            if (command !== null) props.onSave(command);
          }}
        />
        <Button
          size="compact"
          label={gt`Cancel`}
          disabled={props.saving}
          onPress={props.onCancel}
        />
        {props.onRemove ? (
          <Button
            size="compact"
            tone="danger"
            label={gt`Remove`}
            disabled={props.saving}
            onPress={props.onRemove}
          />
        ) : null}
      </View>
    </View>
  );
}
