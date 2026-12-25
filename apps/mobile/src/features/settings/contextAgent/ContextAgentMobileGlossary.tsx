import {
  GLOSSARY_SYNONYM_LIMIT,
  type GlossaryDraft,
  glossaryDraftProblem,
  glossaryPutOf,
  glossaryWordConflict,
  type GlossaryWordConflict,
  glossaryWordLine,
  type OpenGlossaryWord,
  openGlossaryWord,
  withOpenGlossaryWord,
  withoutOpenGlossaryWord,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  ContextAgentProjectGlossaryCommand,
  type ContextAgentProjectGlossaryEntry,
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
import { commandFailureMessage } from "./contextAgentModelChoices";

/**
 * The project's words, which every agent in the project reads. The user's changes are saved at
 * once; `editable` is false for an app that cannot take them. The caller keeps the open words, so
 * what the user typed outlives this list.
 */
export function ContextAgentMobileGlossary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly glossary: ReadonlyArray<ContextAgentProjectGlossaryEntry>;
  /** The words of the glossary that the filter leaves. */
  readonly entries: ReadonlyArray<ContextAgentProjectGlossaryEntry>;
  readonly editable: boolean;
  readonly openWords: ReadonlyArray<OpenGlossaryWord>;
  readonly setOpenWords: Dispatch<SetStateAction<ReadonlyArray<OpenGlossaryWord>>>;
  /** Reads the glossary again. */
  readonly onChanged: () => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId, projectId } = props.target;
  const { openWords, setOpenWords } = props;
  const [saving, setSaving] = useState(false);
  const edit = useAtomCommand(contextAgentSettingsEnvironment.editProjectGlossary, {
    reportFailure: false,
  });

  const change = (word: OpenGlossaryWord) =>
    setOpenWords((current) => withOpenGlossaryWord(current, word));
  const close = (word: OpenGlossaryWord) =>
    setOpenWords((current) => withoutOpenGlossaryWord(current, word));

  const send = async (
    word: OpenGlossaryWord,
    command: ContextAgentProjectGlossaryCommand,
    failureTitle: string,
  ) => {
    setSaving(true);
    const result = await edit({ environmentId, input: { instanceId, projectId, command } });
    setSaving(false);
    const failure = commandFailureMessage(result, failureTitle, m);
    if (failure !== null) props.onError(`${failureTitle}: ${failure}`);
    if (AsyncResult.isSuccess(result)) close(word);
    // A refused change is read again too: the word may be another by now.
    props.onChanged();
  };

  const remove = (word: OpenGlossaryWord, asRead: ContextAgentProjectGlossaryEntry) => {
    const { term } = asRead;
    Dialog.confirm({
      title: gt`Remove “${{ term }}” from the glossary?`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void send(
          word,
          ContextAgentProjectGlossaryCommand.cases.Remove.make({ term, asRead }),
          gt`Could not remove the word`,
        ),
    });
  };

  const form = (word: OpenGlossaryWord) => {
    const { asRead } = word;
    return (
      <GlossaryForm
        key={asRead?.term ?? ""}
        word={word}
        conflict={glossaryWordConflict(word, props.glossary)}
        saving={saving}
        onChange={change}
        onSave={(command) => void send(word, command, gt`Could not save the word`)}
        onCancel={() => close(word)}
        {...(asRead === null ? {} : { onRemove: () => remove(word, asRead) })}
      />
    );
  };
  const openWordOf = (term: string) => openWords.find(({ asRead }) => asRead?.term === term);
  // A new word, and one the list does not show: the filter hides it, or it is gone.
  const openAboveList = openWords.filter(
    ({ asRead }) => !props.entries.some(({ term }) => term === asRead?.term),
  );

  return (
    <View className="gap-3">
      <Text textRole="footnote" className="text-foreground-muted">
        {props.editable
          ? gt`Every agent in this project uses these words. Your changes are saved at once.`
          : gt`Update and restart the context-agent app to change the glossary.`}
      </Text>

      {props.editable ? (
        <Button
          size="compact"
          icon="plus"
          label={gt`Add word`}
          disabled={saving || openWords.some(({ asRead }) => asRead === null)}
          onPress={() => change(openGlossaryWord(null))}
        />
      ) : null}

      {openAboveList.map(form)}

      {props.entries.length === 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.glossary.length === 0 ? gt`No words yet.` : gt`No word matches the filter.`}
        </Text>
      ) : (
        props.entries.map((entry) => {
          const openWord = openWordOf(entry.term);
          return openWord !== undefined ? (
            form(openWord)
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
                  onPress={() => change(openGlossaryWord(entry))}
                />
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

function GlossaryForm(props: {
  readonly word: OpenGlossaryWord;
  readonly conflict: GlossaryWordConflict | null;
  readonly saving: boolean;
  readonly onChange: (word: OpenGlossaryWord) => void;
  readonly onSave: (command: ContextAgentProjectGlossaryCommand) => void;
  readonly onCancel: () => void;
  readonly onRemove?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { word, conflict } = props;
  const problem = glossaryDraftProblem(word.draft);
  const command = conflict === null ? glossaryPutOf(word) : null;
  const field = (
    key: keyof GlossaryDraft,
    label: string,
    options?: { readonly placeholder?: string; readonly multiline?: boolean },
  ) => (
    <View className="gap-1">
      <Text textRole="caption" className="text-foreground-muted">
        {label}
      </Text>
      <AppTextInput
        accessibilityLabel={label}
        value={word.draft[key]}
        placeholder={options?.placeholder}
        multiline={options?.multiline}
        onChangeText={(text) => props.onChange({ ...word, draft: { ...word.draft, [key]: text } })}
      />
    </View>
  );
  return (
    <View className="gap-2.5 rounded-xl border border-border-subtle bg-subtle p-3">
      {conflict === null ? null : (
        <GlossaryConflictNotice word={word} conflict={conflict} onChange={props.onChange} />
      )}
      {field("term", gt({ context: "a term of the project's glossary" })`Word`)}
      {field("codeTerm", gt`Code name`, {
        placeholder: gt`Leave empty when the code has none`,
      })}
      {field("meaning", gt`Meaning`)}
      {field("forbiddenSynonyms", gt`Words to avoid`, {
        placeholder: gt`One on each line, up to ${{ limit: GLOSSARY_SYNONYM_LIMIT }}`,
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

/** What became of the word since the form opened, and which text goes on: the user picks. */
function GlossaryConflictNotice(props: {
  readonly word: OpenGlossaryWord;
  readonly conflict: GlossaryWordConflict;
  readonly onChange: (word: OpenGlossaryWord) => void;
}) {
  const gt = useGT();
  const { current } = props.conflict;
  return current === null ? (
    <Notice
      tone="danger"
      message={gt`This word is no longer in the glossary. It was renamed or removed after you opened it.`}
    />
  ) : (
    <View className="gap-2">
      <Notice
        tone="danger"
        message={`${gt`This word has changed since you opened it. It is now:`} ${glossaryWordLine(current)}`}
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          label={gt`Keep what I typed`}
          onPress={() => props.onChange({ ...props.word, asRead: current })}
        />
        <Button
          size="compact"
          label={gt`Use the new text`}
          onPress={() => props.onChange(openGlossaryWord(current))}
        />
      </View>
    </View>
  );
}
