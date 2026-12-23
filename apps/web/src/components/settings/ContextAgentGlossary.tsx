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
import { useGT, useMessages } from "gt-react";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import type { ContextAgentProjectTarget } from "./contextAgentKnowledgeJobs";
import { toastCommandFailure } from "./contextAgentSettingsControls";

/** The word open in the form: a new one, or the one with this name. */
type OpenWord = { readonly replaces: string | null };

/**
 * The project's words, which every agent in the project reads. The user's changes are saved at
 * once; `editable` is false for an app that cannot take them.
 */
export function ContextAgentGlossary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly entries: ReadonlyArray<ContextAgentProjectGlossaryEntry>;
  readonly total: number;
  readonly editable: boolean;
  readonly onChanged: () => void;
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
    toastCommandFailure(result, failureTitle, m);
    if (!AsyncResult.isSuccess(result)) return;
    setOpen(null);
    props.onChanged();
  };

  const save = (command: ContextAgentProjectGlossaryCommand) =>
    void send(command, gt`Could not save the word`);

  const remove = async (term: string) => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      gt`Remove “${{ term }}” from the glossary?`,
    );
    if (!confirmed) return;
    await send(
      ContextAgentProjectGlossaryCommand.cases.Remove.make({ term }),
      gt`Could not remove the word`,
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {props.editable
            ? gt`Every agent in this project uses these words. Your changes are saved at once.`
            : gt`Update and restart the context-agent app to change the glossary.`}
        </p>
        {props.editable ? (
          <Button size="xs" disabled={saving} onClick={() => setOpen({ replaces: null })}>
            <PlusIcon aria-hidden />
            {gt`Add word`}
          </Button>
        ) : null}
      </div>

      {open !== null && open.replaces === null ? (
        <GlossaryForm
          initial={EMPTY_GLOSSARY_DRAFT}
          replaces={null}
          saving={saving}
          onSave={save}
          onCancel={() => setOpen(null)}
        />
      ) : null}

      {props.entries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
          {props.total === 0 ? gt`No words yet.` : gt`No word matches the filter.`}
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
            {props.entries.map((entry) =>
              open?.replaces === entry.term ? (
                <TableRow key={entry.term}>
                  <TableCell colSpan={5}>
                    <GlossaryForm
                      initial={glossaryDraftOf(entry)}
                      replaces={entry.term}
                      saving={saving}
                      onSave={save}
                      onCancel={() => setOpen(null)}
                      onRemove={() => void remove(entry.term)}
                    />
                  </TableCell>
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
                        onClick={() => setOpen({ replaces: entry.term })}
                      >
                        <PencilIcon aria-hidden />
                        {gt`Edit`}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      )}
    </div>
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
  const id = useId();
  const [draft, setDraft] = useState(props.initial);
  const command = glossaryPutOf(draft, props.replaces);
  const field = (
    key: keyof GlossaryDraft,
    label: string,
    options?: { readonly placeholder?: string; readonly maxLength?: number },
  ) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        size="sm"
        value={draft[key]}
        placeholder={options?.placeholder}
        maxLength={options?.maxLength}
        onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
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
      <div className="grid gap-2.5 sm:grid-cols-2">
        {field("term", gt({ context: "a term of the project's glossary" })`Word`, {
          maxLength: GLOSSARY_NAME_LIMIT,
        })}
        {field("codeTerm", gt`Code name`, {
          maxLength: GLOSSARY_NAME_LIMIT,
          placeholder: gt`Leave empty when the code has none`,
        })}
      </div>
      {field("meaning", gt`Meaning`, { maxLength: GLOSSARY_MEANING_LIMIT })}
      {field("forbiddenSynonyms", gt`Words to avoid`, {
        placeholder: gt`Up to 10, separated by commas`,
      })}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" type="submit" disabled={command === null || props.saving}>
          {props.saving ? <Spinner size="sm" /> : null}
          {gt`Save`}
        </Button>
        <Button size="xs" variant="outline" disabled={props.saving} onClick={props.onCancel}>
          {gt`Cancel`}
        </Button>
        {props.onRemove ? (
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
