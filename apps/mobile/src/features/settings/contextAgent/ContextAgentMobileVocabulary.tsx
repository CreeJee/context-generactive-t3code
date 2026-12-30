import { commandFailureMessage } from "@t3tools/client-runtime/context-agent-settings-content";
import {
  openVocabularyTerm,
  type OpenVocabularyTerm,
  VOCABULARY_SYNONYM_LIMIT,
  type VocabularyDraft,
  vocabularyDraftProblem,
  vocabularyPutOf,
  vocabularyTermConflict,
  type VocabularyTermConflict,
  vocabularyTermLine,
  withOpenVocabularyTerm,
  withoutOpenVocabularyTerm,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  ContextAgentProjectVocabularyCommand,
  type ContextAgentProjectVocabularyEntry,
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
import type { ContextAgentProjectTarget } from "./contextAgentKnowledgeJobs";

/**
 * The project's vocabulary, which every agent in the project reads. The user's changes are saved
 * at once; `editable` is false for an app that cannot take them. The caller keeps the open terms,
 * so what the user typed outlives this list.
 */
export function ContextAgentMobileVocabulary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly vocabulary: ReadonlyArray<ContextAgentProjectVocabularyEntry>;
  /** The terms of the vocabulary that the filter leaves. */
  readonly entries: ReadonlyArray<ContextAgentProjectVocabularyEntry>;
  readonly editable: boolean;
  readonly openTerms: ReadonlyArray<OpenVocabularyTerm>;
  readonly setOpenTerms: Dispatch<SetStateAction<ReadonlyArray<OpenVocabularyTerm>>>;
  /** Reads the vocabulary again. */
  readonly onChanged: () => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId, projectId } = props.target;
  const { openTerms, setOpenTerms } = props;
  const [saving, setSaving] = useState(false);
  const edit = useAtomCommand(contextAgentSettingsEnvironment.editProjectVocabulary, {
    reportFailure: false,
  });

  const change = (entry: OpenVocabularyTerm) =>
    setOpenTerms((current) => withOpenVocabularyTerm(current, entry));
  const close = (entry: OpenVocabularyTerm) =>
    setOpenTerms((current) => withoutOpenVocabularyTerm(current, entry));

  const send = async (
    entry: OpenVocabularyTerm,
    command: ContextAgentProjectVocabularyCommand,
    failureTitle: string,
  ) => {
    setSaving(true);
    const result = await edit({ environmentId, input: { instanceId, projectId, command } });
    setSaving(false);
    const failure = commandFailureMessage(result, m);
    if (failure !== null) props.onError(`${failureTitle}: ${failure}`);
    if (AsyncResult.isSuccess(result)) close(entry);
    // A refused change is read again too: the term may be another by now.
    props.onChanged();
  };

  const remove = (entry: OpenVocabularyTerm, asRead: ContextAgentProjectVocabularyEntry) => {
    const { term } = asRead;
    Dialog.confirm({
      title: gt`Remove “${{ term }}” from the vocabulary?`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void send(
          entry,
          ContextAgentProjectVocabularyCommand.cases.Remove.make({ term, asRead }),
          gt`Could not remove the term`,
        ),
    });
  };

  const form = (entry: OpenVocabularyTerm) => {
    const { asRead } = entry;
    return (
      <VocabularyForm
        key={asRead?.term ?? ""}
        entry={entry}
        conflict={vocabularyTermConflict(entry, props.vocabulary)}
        saving={saving}
        onChange={change}
        onSave={(command) => void send(entry, command, gt`Could not save the term`)}
        onCancel={() => close(entry)}
        {...(asRead === null ? {} : { onRemove: () => remove(entry, asRead) })}
      />
    );
  };
  const openTermOf = (term: string) => openTerms.find(({ asRead }) => asRead?.term === term);
  // A new term, and one the list does not show: the filter hides it, or it is gone.
  const openAboveList = openTerms.filter(
    ({ asRead }) => !props.entries.some(({ term }) => term === asRead?.term),
  );

  return (
    <View className="gap-3">
      <Text textRole="footnote" className="text-foreground-muted">
        {props.editable
          ? gt`Words and phrases every agent in this project uses. Your changes are saved at once.`
          : gt`Update and restart the context-agent app to change the vocabulary.`}
      </Text>

      {props.editable ? (
        <Button
          size="compact"
          icon="plus"
          label={gt`Add term`}
          disabled={saving || openTerms.some(({ asRead }) => asRead === null)}
          onPress={() => change(openVocabularyTerm(null))}
        />
      ) : null}

      {openAboveList.map(form)}

      {props.entries.length === 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.vocabulary.length === 0 ? gt`No terms yet.` : gt`No term matches the filter.`}
        </Text>
      ) : (
        props.entries.map((entry) => {
          const openTerm = openTermOf(entry.term);
          return openTerm !== undefined ? (
            form(openTerm)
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
                  {gt`Expressions to avoid`}: {entry.forbiddenSynonyms.join(", ")}
                </Text>
              ) : null}
              {props.editable ? (
                <Button
                  size="compact"
                  icon="pencil"
                  label={gt`Edit`}
                  accessibilityLabel={gt`Edit “${{ term: entry.term }}”`}
                  disabled={saving}
                  onPress={() => change(openVocabularyTerm(entry))}
                />
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

function VocabularyForm(props: {
  readonly entry: OpenVocabularyTerm;
  readonly conflict: VocabularyTermConflict | null;
  readonly saving: boolean;
  readonly onChange: (entry: OpenVocabularyTerm) => void;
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
      {field("term", gt({ context: "a word or phrase in the project's vocabulary" })`Term`)}
      {field("codeTerm", gt`English name`, {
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

/** What became of the term since the form opened, and which text goes on: the user picks. */
function VocabularyConflictNotice(props: {
  readonly entry: OpenVocabularyTerm;
  readonly conflict: VocabularyTermConflict;
  readonly onChange: (entry: OpenVocabularyTerm) => void;
}) {
  const gt = useGT();
  const { current } = props.conflict;
  return current === null ? (
    <Notice
      tone="danger"
      message={gt`This term is no longer in the vocabulary. It was renamed or removed after you opened it.`}
    />
  ) : (
    <View className="gap-2">
      <Notice
        tone="danger"
        message={`${gt`This term has changed since you opened it. It is now:`} ${vocabularyTermLine(current)}`}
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
          onPress={() => props.onChange(openVocabularyTerm(current))}
        />
      </View>
    </View>
  );
}
