import { describe, expect, it } from "vitest";
import { splitMarkdownBlocks } from "../src/components/Markdown.tsx";
import { maskStreamingHubQuestions } from "../src/utils/streamReducer.ts";

describe("streaming Markdown", () => {
  const code = "```ts\nconst value = 1;\n```";
  const table = "| Key | Value |\n| --- | --- |\n| a | b |";
  const prefix = [code, table].join("\n\n");

  it("keeps GFM tables, fenced code, and loose lists as whole top-level blocks", () => {
    const list = "- First\n\n- Second";
    expect(splitMarkdownBlocks(`${prefix}\n\n${list}\n\nTail`, true))
      .toEqual([code, table, list, "Tail"]);
  });

  it("heals only the visible tail and removes healing when the stream settles", () => {
    const source = "A **literal\n\nThe **answer";
    expect(splitMarkdownBlocks(source, true)).toEqual(["A **literal", "The **answer**"]);
    expect(splitMarkdownBlocks(source, false)).toEqual(["A **literal", "The **answer"]);
  });

  it("keeps the closed block slices stable while the tail grows", () => {
    for (let chunks = 1; chunks <= 200; chunks++) {
      const appended = "text ".repeat(chunks);
      const blocks = splitMarkdownBlocks(`${prefix}\n\n${appended}`, true);
      expect(blocks.slice(0, 2)).toEqual([code, table]);
    }
  });

  it("passes reference definitions to earlier Markdown blocks", () => {
    const definition = "[guide]: https://example.com";
    expect(splitMarkdownBlocks(`See [the guide][guide].\n\n${definition}`, false)[0])
      .toBe(`See [the guide][guide].\n\n${definition}`);
  });

  it("excludes the reserved choices fence before healing the tail", () => {
    const { displayText, preparingQuestions } = maskStreamingHubQuestions(
      `${prefix}\n\nChoices\n\n\`\`\`hub-questions\n[{"secret": true}`, true
    );
    expect(preparingQuestions).toBe(true);
    expect(splitMarkdownBlocks(displayText, true)).toEqual([code, table, "Choices"]);
  });
});
