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
import { useGT, useMessages } from "gt-react";
import { PencilIcon, PlusIcon } from "lucide-react";
import { type Dispatch, type SetStateAction, useId, useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Textarea } from "../ui/textarea";
import type { ContextAgentProjectTarget } from "./contextAgentKnowledgeJobs";
import { toastCommandFailure } from "./contextAgentSettingsControls";

/**
 * The project's words, which every agent in the project reads. The user's changes are saved at
 * once; `editable` is false for an app that cannot take them. The caller keeps the open words, so
 * what the user typed outlives this list.
 */
export function ContextAgentGlossary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly glossary: ReadonlyArray<ContextAgentProjectGlossaryEntry>;
  /** The words of the glossary that the filter leaves. */
  readonly entries: ReadonlyArray<ContextAgentProjectGlossaryEntry>;
  readonly editable: boolean;
  readonly openWords: ReadonlyArray<OpenGlossaryWord>;
  readonly setOpenWords: Dispatch<SetStateAction<ReadonlyArray<OpenGlossaryWord>>>;
  /** Reads the glossary again. */
  readonly onChanged: () => void;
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
    toastCommandFailure(result, failureTitle, m);
    if (AsyncResult.isSuccess(result)) close(word);
    // A refused change is read again too: the word may be another by now.
    props.onChanged();
  };

  const remove = async (word: OpenGlossaryWord, asRead: ContextAgentProjectGlossaryEntry) => {
    const { term } = asRead;
    const confirmed = await ensureLocalApi().dialogs.confirm(
      gt`Remove “${{ term }}” from the glossary?`,
    );
    if (!confirmed) return;
    await send(
      word,
      ContextAgentProjectGlossaryCommand.cases.Remove.make({ term, asRead }),
      gt`Could not remove the word`,
    );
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
        {...(asRead === null ? {} : { onRemove: () => void remove(word, asRead) })}
      />
    );
  };
  const openWordOf = (term: string) => openWords.find(({ asRead }) => asRead?.term === term);
  // A new word, and one the list does not show: the filter hides it, or it is gone.
  const openAboveList = openWords.filter(
    ({ asRead }) => !props.entries.some(({ term }) => term === asRead?.term),
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {props.editable
            ? gt`Every agent in this project uses these words. Your changes are saved at once.`
            : gt`Update and restart the context-agent app to change the glossary.`}
        </p>
        {props.editable ? (
          <Button
            size="xs"
            disabled={saving || openWords.some(({ asRead }) => asRead === null)}
            onClick={() => change(openGlossaryWord(null))}
          >
            <PlusIcon aria-hidden />
            {gt`Add word`}
          </Button>
        ) : null}
      </div>

      {openAboveList.map(form)}

      {props.entries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
          {props.glossary.length === 0 ? gt`No words yet.` : gt`No word matches the filter.`}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{gt({ context: "a term of the project's glossary" })`Word`}</TableHead>
              <TableHead>{gt`Code name`}</TableHead>
              <TableHead className="min-w-56">{gt`Meaning`}</TableHead>
              <TableHead>{gt`Words to avoid`}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.entries.map((entry) => {
              const openWord = openWordOf(entry.term);
              return openWord !== undefined ? (
                <TableRow key={entry.term}>
                  <TableCell colSpan={5}>{form(openWord)}</TableCell>
                </TableRow>
              ) : (
                <TableRow key={entry.term} className="align-top">
                  <TableCell>
                    <span className="font-medium text-foreground">{entry.term}</span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono">{entry.codeTerm}</span>
                  </TableCell>
                  <TableCell className="whitespace-normal">{entry.meaning}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="text-muted-foreground">
                      {entry.forbiddenSynonyms.join(", ")}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    {props.editable ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={saving}
                        aria-label={gt`Edit “${{ term: entry.term }}”`}
                        onClick={() => change(openGlossaryWord(entry))}
                      >
                        <PencilIcon aria-hidden />
                        {gt`Edit`}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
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
  const id = useId();
  const { word, conflict } = props;
  const problem = glossaryDraftProblem(word.draft);
  const command = conflict === null ? glossaryPutOf(word) : null;
  const typed = (key: keyof GlossaryDraft, text: string) =>
    props.onChange({ ...word, draft: { ...word.draft, [key]: text } });
  const field = (key: keyof GlossaryDraft, label: string, placeholder?: string) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        size="sm"
        value={word.draft[key]}
        placeholder={placeholder}
        onChange={(event) => typed(key, event.target.value)}
      />
    </div>
  );
  return (
    <form
      className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-muted/20 p-3 whitespace-normal"
      onSubmit={(event) => {
        event.preventDefault();
        if (command !== null && !props.saving) props.onSave(command);
      }}
    >
      {conflict === null ? null : (
        <GlossaryConflictNotice word={word} conflict={conflict} onChange={props.onChange} />
      )}
      <div className="grid gap-2.5 sm:grid-cols-2">
        {field("term", gt({ context: "a term of the project's glossary" })`Word`)}
        {field("codeTerm", gt`Code name`, gt`Leave empty when the code has none`)}
      </div>
      {field("meaning", gt`Meaning`)}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-forbiddenSynonyms`}>{gt`Words to avoid`}</Label>
        <Textarea
          id={`${id}-forbiddenSynonyms`}
          size="sm"
          value={word.draft.forbiddenSynonyms}
          placeholder={gt`One on each line, up to ${{ limit: GLOSSARY_SYNONYM_LIMIT }}`}
          onChange={(event) => typed("forbiddenSynonyms", event.target.value)}
        />
      </div>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {m(problem)}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" type="submit" disabled={command === null || props.saving}>
          {props.saving ? <Spinner size="sm" /> : null}
          {gt`Save`}
        </Button>
        <Button size="xs" variant="outline" disabled={props.saving} onClick={props.onCancel}>
          {gt`Cancel`}
        </Button>
        {props.onRemove && conflict === null ? (
          <Button
            size="xs"
            variant="destructive-outline"
            className="ms-auto"
            disabled={props.saving}
            onClick={props.onRemove}
          >
            {gt`Remove`}
          </Button>
        ) : null}
      </div>
    </form>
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
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/5 p-2 text-xs"
    >
      {current === null ? (
        <p>{gt`This word is no longer in the glossary. It was renamed or removed after you opened it.`}</p>
      ) : (
        <>
          <p>
            {gt`This word has changed since you opened it. It is now:`}{" "}
            <span className="font-medium text-foreground">{glossaryWordLine(current)}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onChange({ ...props.word, asRead: current })}
            >
              {gt`Keep what I typed`}
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onChange(openGlossaryWord(current))}
            >
              {gt`Use the new text`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
