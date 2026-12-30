import { commandFailureMessage } from "@t3tools/client-runtime/context-agent-settings-content";
import {
  openVocabularyEntry,
  type OpenVocabularyEntry,
  VOCABULARY_SYNONYM_LIMIT,
  type VocabularyDraft,
  vocabularyDraftProblem,
  vocabularyEntryConflict,
  type VocabularyEntryConflict,
  vocabularyEntryLine,
  vocabularyPutOf,
  withOpenVocabularyEntry,
  withoutOpenVocabularyEntry,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  ContextAgentProjectVocabularyCommand,
  type ContextAgentVocabularyEntry,
} from "@t3tools/contracts/contextAgentSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { type Dispatch, type SetStateAction, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { Notice } from "../../../components/ui/Notice";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { ContextAgentProjectTarget } from "./contextAgentMemoryBatches";

/**
 * The project's vocabulary, which every agent in the project reads. The user's changes are saved
 * at once. The caller keeps the open entries, so what the user typed outlives this list.
 */
export function ContextAgentMobileVocabulary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly vocabulary: ReadonlyArray<ContextAgentVocabularyEntry>;
  /** The entries of the vocabulary that the filter leaves. */
  readonly entries: ReadonlyArray<ContextAgentVocabularyEntry>;
  readonly openEntries: ReadonlyArray<OpenVocabularyEntry>;
  readonly setOpenEntries: Dispatch<SetStateAction<ReadonlyArray<OpenVocabularyEntry>>>;
  /** Reads the vocabulary again. */
  readonly onChanged: () => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId, projectId } = props.target;
  const { openEntries, setOpenEntries } = props;
  const [saving, setSaving] = useState(false);
  const edit = useAtomCommand(contextAgentSettingsEnvironment.editProjectVocabulary, {
    reportFailure: false,
  });

  const change = (entry: OpenVocabularyEntry) =>
    setOpenEntries((current) => withOpenVocabularyEntry(current, entry));
  const close = (entry: OpenVocabularyEntry) =>
    setOpenEntries((current) => withoutOpenVocabularyEntry(current, entry));

  const send = async (
    entry: OpenVocabularyEntry,
    command: ContextAgentProjectVocabularyCommand,
    failureTitle: string,
  ) => {
    setSaving(true);
    const result = await edit({ environmentId, input: { instanceId, projectId, command } });
    setSaving(false);
    const failure = commandFailureMessage(result, m);
    if (failure !== null) props.onError(`${failureTitle}: ${failure}`);
    if (AsyncResult.isSuccess(result)) close(entry);
    // A refused change is read again too: the entry may be another by now.
    props.onChanged();
  };

  const remove = (entry: OpenVocabularyEntry, asRead: ContextAgentVocabularyEntry) => {
    const { koreanName } = asRead;
    Dialog.confirm({
      title: gt`Remove “${{ koreanName }}” from the vocabulary?`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void send(
          entry,
          ContextAgentProjectVocabularyCommand.cases.Remove.make({ koreanName, asRead }),
          gt`Could not remove the entry`,
        ),
    });
  };

  const form = (entry: OpenVocabularyEntry) => {
    const { asRead } = entry;
    return (
      <VocabularyForm
        key={asRead?.koreanName ?? ""}
        entry={entry}
        conflict={vocabularyEntryConflict(entry, props.vocabulary)}
        saving={saving}
        onChange={change}
        onSave={(command) => void send(entry, command, gt`Could not save the entry`)}
        onCancel={() => close(entry)}
        {...(asRead === null ? {} : { onRemove: () => remove(entry, asRead) })}
      />
    );
  };
  const openEntryOf = (koreanName: string) =>
    openEntries.find(({ asRead }) => asRead?.koreanName === koreanName);
  // A new entry, and one the list does not show: the filter hides it, or it is gone.
  const openAboveList = openEntries.filter(
    ({ asRead }) => !props.entries.some(({ koreanName }) => koreanName === asRead?.koreanName),
  );

  return (
    <View className="gap-3">
      <Text textRole="footnote" className="text-foreground-muted">
        {gt`Words and phrases every agent in this project uses. Your changes are saved at once.`}
      </Text>

      <Button
        size="compact"
        icon="plus"
        label={gt`Add entry`}
        disabled={saving || openEntries.some(({ asRead }) => asRead === null)}
        onPress={() => change(openVocabularyEntry(null))}
      />

      {openAboveList.map(form)}

      {props.entries.length === 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.vocabulary.length === 0 ? gt`No entries yet.` : gt`No entry matches the filter.`}
        </Text>
      ) : (
        props.entries.map((entry) => {
          const openEntry = openEntryOf(entry.koreanName);
          return openEntry !== undefined ? (
            form(openEntry)
          ) : (
            <View
              key={entry.koreanName}
              className="gap-1.5 rounded-xl border border-border-subtle bg-subtle p-3"
            >
              <View className="flex-row flex-wrap items-center gap-1.5">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {entry.koreanName}
                </Text>
                {entry.englishName === null ? null : (
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {entry.englishName}
                  </Text>
                )}
              </View>
              <Text selectable textRole="footnote" className="text-foreground">
                {entry.meaning}
              </Text>
              {entry.forbiddenSynonyms.length > 0 ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`Expressions to avoid`}: {entry.forbiddenSynonyms.join(", ")}
                </Text>
              ) : null}
              <Button
                size="compact"
                icon="pencil"
                label={gt`Edit`}
                accessibilityLabel={gt`Edit “${{ koreanName: entry.koreanName }}”`}
                disabled={saving}
                onPress={() => change(openVocabularyEntry(entry))}
              />
            </View>
          );
        })
      )}
    </View>
  );
}

function VocabularyForm(props: {
  readonly entry: OpenVocabularyEntry;
  readonly conflict: VocabularyEntryConflict | null;
  readonly saving: boolean;
  readonly onChange: (entry: OpenVocabularyEntry) => void;
  readonly onSave: (command: ContextAgentProjectVocabularyCommand) => void;
  readonly onCancel: () => void;
  readonly onRemove?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry, conflict } = props;
  const problem = vocabularyDraftProblem(entry.draft);
  const command = conflict === null ? vocabularyPutOf(entry) : null;
  const field = (
    key: keyof VocabularyDraft,
    label: string,
    options?: { readonly placeholder?: string; readonly multiline?: boolean },
  ) => (
    <View className="gap-1">
      <Text textRole="caption" className="text-foreground-muted">
        {label}
      </Text>
      <AppTextInput
        accessibilityLabel={label}
        value={entry.draft[key]}
        placeholder={options?.placeholder}
        multiline={options?.multiline}
        onChangeText={(text) =>
          props.onChange({ ...entry, draft: { ...entry.draft, [key]: text } })
        }
      />
    </View>
  );
  return (
    <View className="gap-2.5 rounded-xl border border-border-subtle bg-subtle p-3">
      {conflict === null ? null : (
        <VocabularyConflictNotice entry={entry} conflict={conflict} onChange={props.onChange} />
      )}
      {field("koreanName", gt`Korean name`)}
      {field("englishName", gt`English name`, {
        placeholder: gt`Names in code follow it. Optional`,
      })}
      {field("meaning", gt`Meaning`)}
      {field("forbiddenSynonyms", gt`Expressions to avoid`, {
        placeholder: gt`One on each line, up to ${{ limit: VOCABULARY_SYNONYM_LIMIT }}`,
        multiline: true,
      })}
      {problem === null ? null : (
        <Text textRole="caption" accessibilityRole="alert" className="text-danger-foreground">
          {m(problem)}
        </Text>
      )}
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
        {props.onRemove && conflict === null ? (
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

/** What became of the entry since the form opened, and which text goes on: the user picks. */
function VocabularyConflictNotice(props: {
  readonly entry: OpenVocabularyEntry;
  readonly conflict: VocabularyEntryConflict;
  readonly onChange: (entry: OpenVocabularyEntry) => void;
}) {
  const gt = useGT();
  const { current } = props.conflict;
  return current === null ? (
    <Notice
      tone="danger"
      message={gt`This entry is no longer in the vocabulary. It was renamed or removed after you opened it.`}
    />
  ) : (
    <View className="gap-2">
      <Notice
        tone="danger"
        message={`${gt`This entry has changed since you opened it. It is now:`} ${vocabularyEntryLine(current)}`}
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          label={gt`Keep what I typed`}
          onPress={() => props.onChange({ ...props.entry, asRead: current })}
        />
        <Button
          size="compact"
          label={gt`Use the new text`}
          onPress={() => props.onChange(openVocabularyEntry(current))}
        />
      </View>
    </View>
  );
}
