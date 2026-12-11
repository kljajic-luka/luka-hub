import { describe, expect, it } from "vitest";
import { ansiSpans, durationText, outputMessage, plainOutput, runnableCommand } from "../src/utils/runCommand.ts";

/** ADR 0054: which code blocks can run, and how their output reads. */

describe("runnableCommand", () => {
  it("only shell blocks with something to run", () => {
    expect(runnableCommand("bash", "npm test\n")).toBe("npm test");
    expect(runnableCommand("zsh", "# tests\nnpm test")).toBe("# tests\nnpm test");
    expect(runnableCommand("ts", "npm test")).toBeNull();
    expect(runnableCommand("", "npm test")).toBeNull();
    expect(runnableCommand("bash", "# just a note\n")).toBeNull();
  });

  it("takes the typed lines out of a pasted session, not its output", () => {
    expect(runnableCommand("console", "$ npm test\n 12 passed\n$ git add \\\n    a.ts\ndone")).toBe("npm test\ngit add \\\n    a.ts");
  });

  it("leaves shell variables and heredocs alone", () => {
    const code = "cat <<EOF > a.txt\n$HOME\nEOF";
    expect(runnableCommand("sh", code)).toBe(code);
  });
});

describe("terminal output", () => {
  it("keeps colours and weight, drops every other control code", () => {
    expect(ansiSpans("\x1b[32m✓\x1b[39m ok \x1b[1;31mbad\x1b[0m end\x1b[2K\x1b]0;title\x07")).toEqual([
      { text: "✓", color: "green" },
      { text: " ok " },
      { text: "bad", color: "red", bold: true },
      { text: " end" }
    ]);
    expect(plainOutput("\x1b[38;5;196mred\x1b[48;2;1;2;3m\x1b[0m")).toBe("red");
  });

  it("a progress line shows its last state, and half an escape code waits", () => {
    expect(plainOutput("10%\r50%\r100%\nnext\r\n")).toBe("100%\nnext\n");
    expect(plainOutput("abc\x1b[3")).toBe("abc");
  });
});

describe("outputMessage", () => {
  const run = { command: "npm test", status: "exited", exitCode: 1 };

  it("asks for a fix after a failure, and just reports a success", () => {
    const failed = outputMessage(run, "\x1b[31mAssertionError\x1b[0m\n");
    expect(failed).toBe("Find out why this failed and fix it.\n\nI ran this:\n\n```bash\nnpm test\n```\n\nIt failed with exit code 1. Its output:\n\n```text\nAssertionError\n```");
    expect(outputMessage({ ...run, exitCode: 0 }, "")).toBe("I ran this:\n\n```bash\nnpm test\n```\n\nIt worked. It printed nothing.");
  });

  it("keeps the end of a long output, inside a fence the output can't close", () => {
    const text = outputMessage(run, `${Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n")}\n\`\`\`\n`);
    expect(text).toContain("The end of its output");
    expect(text).toContain("line 499");
    expect(text).not.toContain("line 300\n");
    expect(text).toContain("````text");
  });
});

it("durations read like a clock", () => {
  expect([12, 900, 12_400, 125_000, 3_780_000].map(durationText)).toEqual(["0.1 s", "0.9 s", "12 s", "2 min 5 s", "1 h 3 min"]);
});
