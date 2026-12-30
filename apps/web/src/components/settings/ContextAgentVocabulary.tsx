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
import type { ContextAgentProjectTarget } from "./contextAgentMemoryBatches";
import { toastCommandFailure } from "./contextAgentSettingsControls";

/**
 * The project's vocabulary, which every agent in the project reads. The user's changes are saved
 * at once. The caller keeps the open entries, so what the user typed outlives this list.
 */
export function ContextAgentVocabulary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly vocabulary: ReadonlyArray<ContextAgentVocabularyEntry>;
  /** The entries of the vocabulary that the filter leaves. */
  readonly entries: ReadonlyArray<ContextAgentVocabularyEntry>;
  readonly openEntries: ReadonlyArray<OpenVocabularyEntry>;
  readonly setOpenEntries: Dispatch<SetStateAction<ReadonlyArray<OpenVocabularyEntry>>>;
  /** Reads the vocabulary again. */
  readonly onChanged: () => void;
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
    toastCommandFailure(result, failureTitle, m);
    if (AsyncResult.isSuccess(result)) close(entry);
    // A refused change is read again too: the entry may be another by now.
    props.onChanged();
  };

  const remove = async (entry: OpenVocabularyEntry, asRead: ContextAgentVocabularyEntry) => {
    const { koreanName } = asRead;
    const confirmed = await ensureLocalApi().dialogs.confirm(
      gt`Remove “${{ koreanName }}” from the vocabulary?`,
    );
    if (!confirmed) return;
    await send(
      entry,
      ContextAgentProjectVocabularyCommand.cases.Remove.make({ koreanName, asRead }),
      gt`Could not remove the entry`,
    );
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
        {...(asRead === null ? {} : { onRemove: () => void remove(entry, asRead) })}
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
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {gt`Words and phrases every agent in this project uses. Your changes are saved at once.`}
        </p>
        <Button
          size="xs"
          disabled={saving || openEntries.some(({ asRead }) => asRead === null)}
          onClick={() => change(openVocabularyEntry(null))}
        >
          <PlusIcon aria-hidden />
          {gt`Add entry`}
        </Button>
      </div>

      {openAboveList.map(form)}

      {props.entries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
          {props.vocabulary.length === 0 ? gt`No entries yet.` : gt`No entry matches the filter.`}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{gt`Korean name`}</TableHead>
              <TableHead>{gt`English name`}</TableHead>
              <TableHead className="min-w-56">{gt`Meaning`}</TableHead>
              <TableHead>{gt`Expressions to avoid`}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.entries.map((entry) => {
              const openEntry = openEntryOf(entry.koreanName);
              return openEntry !== undefined ? (
                <TableRow key={entry.koreanName}>
                  <TableCell colSpan={5}>{form(openEntry)}</TableCell>
                </TableRow>
              ) : (
                <TableRow key={entry.koreanName} className="align-top">
                  <TableCell>
                    <span className="font-medium text-foreground">{entry.koreanName}</span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono">{entry.englishName}</span>
                  </TableCell>
                  <TableCell className="whitespace-normal">{entry.meaning}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="text-muted-foreground">
                      {entry.forbiddenSynonyms.join(", ")}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={saving}
                      aria-label={gt`Edit “${{ koreanName: entry.koreanName }}”`}
                      onClick={() => change(openVocabularyEntry(entry))}
                    >
                      <PencilIcon aria-hidden />
                      {gt`Edit`}
                    </Button>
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
  const id = useId();
  const { entry, conflict } = props;
  const problem = vocabularyDraftProblem(entry.draft);
  const command = conflict === null ? vocabularyPutOf(entry) : null;
  const typed = (key: keyof VocabularyDraft, text: string) =>
    props.onChange({ ...entry, draft: { ...entry.draft, [key]: text } });
  const field = (key: keyof VocabularyDraft, label: string, placeholder?: string) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        size="sm"
        value={entry.draft[key]}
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
        <VocabularyConflictNotice entry={entry} conflict={conflict} onChange={props.onChange} />
      )}
      <div className="grid gap-2.5 sm:grid-cols-2">
        {field("koreanName", gt`Korean name`)}
        {field("englishName", gt`English name`, gt`Names in code follow it. Optional`)}
      </div>
      {field("meaning", gt`Meaning`)}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-forbiddenSynonyms`}>{gt`Expressions to avoid`}</Label>
        <Textarea
          id={`${id}-forbiddenSynonyms`}
          size="sm"
          value={entry.draft.forbiddenSynonyms}
          placeholder={gt`One on each line, up to ${{ limit: VOCABULARY_SYNONYM_LIMIT }}`}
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

/** What became of the entry since the form opened, and which text goes on: the user picks. */
function VocabularyConflictNotice(props: {
  readonly entry: OpenVocabularyEntry;
  readonly conflict: VocabularyEntryConflict;
  readonly onChange: (entry: OpenVocabularyEntry) => void;
}) {
  const gt = useGT();
  const { current } = props.conflict;
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/5 p-2 text-xs"
    >
      {current === null ? (
        <p>{gt`This entry is no longer in the vocabulary. It was renamed or removed after you opened it.`}</p>
      ) : (
        <>
          <p>
            {gt`This entry has changed since you opened it. It is now:`}{" "}
            <span className="font-medium text-foreground">{vocabularyEntryLine(current)}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onChange({ ...props.entry, asRead: current })}
            >
              {gt`Keep what I typed`}
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onChange(openVocabularyEntry(current))}
            >
              {gt`Use the new text`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
