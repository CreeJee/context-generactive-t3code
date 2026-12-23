import { assert, describe, it } from "@effect/vitest";

import { exitOneAnswers, withCommandAnswer } from "./commandAnswers.ts";

describe("exit code 1 of a context-agent command", () => {
  it.each([
    "grep -rn needle src",
    'grep -E "a|b; c" file.txt',
    "cd app && rg needle 2>/dev/null",
    "cat log | grep -v ok",
    "npm test 2>&1 | grep FAIL",
    "ls missing; diff a b",
    "LC_ALL=C /usr/bin/grep x y",
    "git -C app --no-pager diff --quiet",
    "test -f a || [ -d b ]",
    "command -v bun",
    "cat log |\ngrep ok",
    "echo '--- uses'\ngrep x y # none is fine",
  ])("answers no in %s", (script) => {
    assert.isTrue(exitOneAnswers(script, ""));
  });

  it.each([
    "npm test",
    "npm test && grep x y",
    "grep x y && npm test",
    "grep x y | head -5",
    "set -euo pipefail\nnpm test | grep x",
    "grep x $(make list)",
    "grep x y || exit 1",
    "npm run build &&\ngrep -q x dist/a.js",
    "npm run build && # then look\n\n  grep -q x dist/a.js",
    "npm test\n[ $? -eq 0 ]",
    'npm test; test "$?" -eq 0',
    "if grep x y; then npm test; fi",
    "npm test & grep x y",
    "find . -name x",
    "git push",
    "",
  ])("fails %s", (script) => {
    assert.isFalse(exitOneAnswers(script, ""));
  });

  it("fails a command that never reached its folder", () => {
    assert.isFalse(exitOneAnswers("cd gone && grep x y", "sh: cd: gone: No such file"));
  });
});

describe("a context-agent command that answered no", () => {
  const call = (exitCode: number) =>
    withCommandAnswer({
      toolCallId: "c1",
      kind: "execute",
      status: "failed",
      command: "grep x y",
      data: { rawOutput: { output: "", exitCode } },
    });

  it("completes without the exit code, which T3 would show as a failure", () => {
    const answered = call(1);
    assert.strictEqual(answered.status, "completed");
    assert.deepEqual(answered.data.rawOutput, { output: "" });
    assert.strictEqual(call(2).status, "failed");
  });
});
