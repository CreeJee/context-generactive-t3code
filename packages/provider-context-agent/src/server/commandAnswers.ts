/**
 * Tells a command that answered "no" from one that failed. The engine calls every exit code but 0
 * a failure, yet `grep` exits 1 when nothing matches and `diff` when two files differ.
 *
 * @module provider-context-agent/server/commandAnswers
 */
import type { AcpToolCallState } from "@t3tools/provider-acp/server/runtimeModel";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Programs that answer "no" with 1 and report trouble with another code. */
const ANSWERING_PROGRAMS: ReadonlySet<string> = new Set([
  "[",
  "[[",
  "cmp",
  "diff",
  "egrep",
  "fgrep",
  "grep",
  "pgrep",
  "rg",
  "test",
  "which",
]);
const ANSWERING_GIT_COMMANDS: ReadonlySet<string> = new Set([
  "check-ignore",
  "diff",
  "grep",
  "merge-base",
]);
/** Steps that only prepare or label the one that answers. */
const PREPARING_PROGRAMS: ReadonlySet<string> = new Set(["cd", "echo", "export", "printf", "pwd"]);

/** The program of one step and its arguments, without the variables set for it. */
const wordsOf = (step: string): ReadonlyArray<string> => {
  const words = step.trim().split(/\s+/u);
  const start = words.findIndex((word) => !/^\w+=/u.test(word));
  return start === -1 ? [] : words.slice(start);
};

const programOf = (step: string): string => wordsOf(step)[0]?.replace(/^.*\//u, "") ?? "";

const stepAnswers = (step: string): boolean => {
  const program = programOf(step);
  if (program === "command") return /^\S+\s+-[vV]\s/u.test(wordsOf(step).join(" "));
  if (program !== "git") return ANSWERING_PROGRAMS.has(program);
  const subcommand = wordsOf(step.replace(/\s-[Cc]\s+\S+/gu, ""))
    .slice(1)
    .find((word) => !word.startsWith("-"));
  return subcommand !== undefined && ANSWERING_GIT_COMMANDS.has(subcommand);
};

/**
 * Whether exit code 1 of this script is an answer. A script it cannot read for certain, such as
 * one that also runs a program whose 1 is a failure, is not: a failure must not look like success.
 */
export const exitOneAnswers = (script: string, output: string): boolean => {
  const plain = script
    .replace(/\\\r?\n/gu, " ")
    .replace(/\\./gu, "_")
    // Quoted text can hold the very signs that part steps: `grep "a|b"`.
    .replace(/'[^']*'|"[^"]*"/gu, "_")
    .replace(/(^|\s)#[^\n]*/gu, "$1")
    // A line that ends in `&&`, `||` or `|` goes on in the next one.
    .replace(/(&&|\|)\s*\n/gu, "$1 ")
    .replace(/&>>?\s*[^\s;|&()]+|\d*(?:>>?|<)(?:&[\d-]|\s*[^\s;|&()<>]+)/gu, " ");
  // A step that reads `$?` passes on the failure of the one before it, quoted or not.
  if (script.includes("$?")) return false;
  // Substitutions, groups, here documents, and shells that stop at another step's failure.
  if (/[`(){}<>'"]|\bpipefail\b|\berrexit\b|\bset\s+-\w*e/u.test(plain)) return false;
  // `;` and a new line drop the code of what ran before them; `&&` and `||` can pass it on.
  const last = plain
    .split(/;|\n/u)
    .filter((list) => list.trim() !== "")
    .at(-1);
  // Only the last program of a pipeline gives the exit code.
  const steps = (last ?? "").split(/&&|\|\|/u).map((step) => step.split("|").at(-1) ?? "");
  if (steps.some((step) => step.includes("&"))) return false;
  if (steps.some((step) => programOf(step) === "cd") && /\bcd: /u.test(output)) return false;
  return (
    steps.some(stepAnswers) &&
    steps.every((step) => stepAnswers(step) || PREPARING_PROGRAMS.has(programOf(step)))
  );
};

const decodeScript = Schema.decodeUnknownOption(Schema.Struct({ command: Schema.String }));
const decodeExitOne = Schema.decodeUnknownOption(
  Schema.Struct({ output: Schema.String, exitCode: Schema.Literal(1) }),
);

/**
 * Shows a command that answered "no" as completed. Its exit code goes, because T3 marks any code
 * but 0 as a failure; Claude's adapter leaves it out the same way.
 */
export const withCommandAnswer = (toolCall: AcpToolCallState): AcpToolCallState => {
  if (toolCall.kind !== "execute" || toolCall.status !== "failed") return toolCall;
  // `rawInput` keeps the script's lines, which part its steps.
  const script = Option.match(decodeScript(toolCall.data.rawInput), {
    onNone: () => toolCall.command ?? "",
    onSome: ({ command }) => command,
  });
  return Option.match(decodeExitOne(toolCall.data.rawOutput), {
    onNone: () => toolCall,
    onSome: ({ output }) =>
      exitOneAnswers(script, output)
        ? { ...toolCall, status: "completed", data: { ...toolCall.data, rawOutput: { output } } }
        : toolCall,
  });
};
