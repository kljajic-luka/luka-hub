/** Count physical source lines: the final newline terminates a line, it is not an extra one. */
export function copyStats(text: string) {
  const lines = text === "" ? 0 : text.split(/\r\n|\n|\r/).length - Number(/[\r\n]$/.test(text));
  const characters = Array.from(text).length;
  const words = Array.from(text.trim());
  const first = words.slice(0, 18).join("").replace(/\s+/g, " ").trimEnd();
  const last = words.slice(-18).join("").replace(/\s+/g, " ").trimStart();
  const excerpt = !first ? "" : words.length <= 36 ? words.join("").replace(/\s+/g, " ") : first + " … " + last;
  return { lines, characters, excerpt };
}

// Markdown renderers append a display newline even for an unfinished fence. Preserve the
// actual terminator from Markdown, not that display artifact or the surrounding reply.
interface SyntaxNode {
  type: string; children?: SyntaxNode[]; position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { hProperties?: Record<string, unknown> };
}
export function markFenceEnding() {
  return (tree: SyntaxNode, file: { value: unknown }) => {
    const source = String(file.value);
    function walk(node: SyntaxNode) {
      if (node.type === "code" && node.position) {
        const raw = source.slice(node.position.start.offset, node.position.end.offset);
        const opener = /^([\x60~]{3,})[^\r\n]*(?:\r\n|\n|\r)/.exec(raw);
        if (opener) {
          const body = raw.slice(opener[0].length);
          const closing = new RegExp("(?:^|([\\r\\n]+))[^\\S\\r\\n>]*(?:>\\s*)*" + opener[1][0] + "{" + opener[1].length + ",}[ \\t]*$").exec(body);
          const ending = closing ? (closing[1]?.match(/(?:\r\n|\n|\r)$/)?.[0] ?? "") : (body.match(/(?:\r\n|\n|\r)$/)?.[0] ?? "");
          node.data ??= {};
          node.data.hProperties = { ...node.data.hProperties, dataFenceEnding: ending };
        }
      } else node.children?.forEach(walk);
    }
    walk(tree);
  };
}
