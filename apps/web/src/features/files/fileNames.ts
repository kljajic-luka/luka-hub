import { codedPath, linkedPath, nameLabel } from "./placement.ts";

interface Node {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  identifier?: string;
  children?: Node[];
  data?: { hName?: string; hProperties?: Record<string, string> };
}

const wordsOf = (node: Node): string => node.value ?? node.alt ?? (node.children ?? []).map(wordsOf).join("");
/** What closes a sentence or a bracket after a name. It stays on the name's line. */
const CLOSING = /^[.,;:!?…)\]}»”’"']+/;

function nameNode(node: Node, urls: Map<string, string>): Node | null {
  const url = /Reference$/.test(node.type) ? urls.get(node.identifier ?? "") : node.url;
  const path = node.type === "inlineCode" ? codedPath(node.value ?? "") : /^(?:link|image)/.test(node.type) && url ? linkedPath(url) : null;
  if (!path) return null;
  // The words stay inside: a name that turns out to be no file is drawn as it was written.
  return { type: "fileName", children: [node], data: { hName: "hub-file", hProperties: { dataPath: path, dataLabel: nameLabel(wordsOf(node), path), dataAfter: "" } } };
}

/** The name a node is, also as `**[Lagoon](…)**`. */
const soleName = (node: Node | undefined): Node | null =>
  node?.type === "fileName" ? node : node && /^(?:strong|emphasis|delete)$/.test(node.type) && node.children?.length === 1 ? soleName(node.children[0]) : null;

/**
 * Marks every link, picture and inline code of a reply that may be a file (ADR 0082 rule 1), and
 * hands it the full stop after it, so that never stands alone on the next line. Which of them are
 * files is decided when they are drawn: a file can arrive after its name.
 */
export function markFileNames() {
  return (tree: Node) => {
    const urls = new Map<string, string>();
    const define = (node: Node) => {
      if (node.type === "definition" && node.identifier && node.url) urls.set(node.identifier, node.url);
      node.children?.forEach(define);
    };
    const walk = (node: Node) => {
      const kids = node.children;
      if (!kids || node.type === "link" || node.type === "linkReference") return;
      kids.forEach((kid, i) => {
        const name = nameNode(kid, urls);
        if (name) kids[i] = name;
        else walk(kid);
      });
      kids.forEach((kid, i) => {
        const name = soleName(kid);
        const next = kids[i + 1];
        const closing = name && next?.type === "text" && CLOSING.exec(next.value ?? "")?.[0];
        if (!closing) return;
        name.data!.hProperties!.dataAfter = closing;
        next.value = next.value!.slice(closing.length);
      });
    };
    define(tree);
    walk(tree);
  };
}
