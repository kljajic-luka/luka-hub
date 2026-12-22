import { marked } from "marked";
import remend from "remend";

/**
 * While streaming, a table's header row arrives before its `|---|` row and would paint as a
 * raw "| Run |" paragraph for a moment. Hold those trailing pipe lines back until the
 * delimiter row turns them into a table.
 */
function holdBackTableHeader(block: string, type: string): string {
  if (type !== "paragraph") return block;
  const lines = block.replace(/\n+$/, "").split("\n");
  let keep = lines.length;
  while (keep > 0 && /^\s*\|/.test(lines[keep - 1]!)) keep -= 1;
  return keep === lines.length ? block : lines.slice(0, keep).join("\n");
}

/**
 * A path in inline code turns into its file only when all of it is there (ADR 0082): until its
 * closing mark it is held back, so half a path is never shown, and never the wrong file.
 */
function holdBackPath(block: string): string {
  const open = /(?:^|[^`\\])(`)(?:file:|\/|(?:\.\/)?\.hub)[^`\n]*$/.exec(block);
  if (!open) return block;
  const at = open.index + open[0].indexOf("`");
  return (block.slice(0, at).match(/`/g)?.length ?? 0) % 2 ? block : block.slice(0, at);
}

/** `holdPaths`: the reply draws its files in the words. */
export function splitMarkdownBlocks(source: string, isStreaming: boolean, holdPaths = false): string[] {
  const tokens = marked.lexer(source, { gfm: true });
  const blockTokens = tokens.filter((token) => token.type !== "space");
  const blocks = blockTokens.map((token) => token.raw);
  const tailIndex = blocks.length - 1;
  if (isStreaming && tailIndex >= 0) {
    const { type } = blockTokens[tailIndex]!;
    const tail = holdPaths && type !== "code" ? holdBackPath(blocks[tailIndex]!) : blocks[tailIndex]!;
    blocks[tailIndex] = remend(holdBackTableHeader(tail, type), { katex: false, linkMode: "text-only" });
  }
  // Reference links can be defined after the block that uses them.
  const definitions = tokens.filter((token) => token.type === "def").map((token) => token.raw);
  return definitions.length === 0 ? blocks : blocks.map((block, index) =>
    blockTokens[index]?.type !== "def" && blockTokens[index]?.type !== "code" && block.includes("]")
      ? [block, ...definitions].join("\n\n")
      : block
  );
}
