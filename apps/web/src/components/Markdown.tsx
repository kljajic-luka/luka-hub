import { FileText } from "lucide-react";
import {
  createContext,
  createElement,
  memo,
  useContext,
  useMemo,
  type ComponentPropsWithoutRef,
  type ReactNode
} from "react";
import { marked } from "marked";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remend from "remend";
import remarkGfm from "remark-gfm";
import { Streamdown } from "streamdown";
import { CopyPayload } from "./CopyPayload.tsx";
import { markFenceEnding } from "../utils/copyPayload.ts";
import { runnableCommand } from "../utils/runCommand.ts";
import {
  isRelativeMarkdownHref,
  looksLikeMarkdownFilePath,
  stripLineSuffix
} from "../utils/markdownFile.ts";
import { isOutputHref, isOutputPathText } from "../utils/outputLinks.ts";
import { CommandPanel, RunButton, RunCommandContext, useCommandRun } from "./thread/CommandRun.tsx";

/** Set inside fenced code so the inline-code path chip never fires there. */
const InPreContext = createContext(false);

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

function CodeBlock({ children, ...rest }: ComponentPropsWithoutRef<"pre">) {
  const child = Array.isArray(children) ? children[0] : children;
  const className =
    child && typeof child === "object" && "props" in child
      ? String((child as { props: { className?: string } }).props.className ?? "")
      : "";
  const language = /language-([\w+-]+)/.exec(className)?.[1] ?? "";
  const code = textOf(children).replace(/\n$/, "");
  const ending = child && typeof child === "object" && "props" in child
    ? (child.props as { "data-fence-ending"?: string })["data-fence-ending"] ?? "" : "";
  const payload = code + ending;
  const prose = /^(?:prompt|text|plaintext|kickoff)$/i.test(language) || (!language && /^[A-Z][a-z]+ [^{};]{10,}/u.test(code));
  const scope = useContext(RunCommandContext);
  const command = scope ? runnableCommand(language, code) : null;
  const commandRun = useCommandRun(command ? scope : null, code);

  return (
    <div className="md-pre" data-jade-prompt={prose || undefined}>
      <div className="md-pre-head">
        <span className="mr-auto font-mono">{language || (prose ? "Text" : "Code")}</span>
        {command ? <RunButton command={command} state={commandRun} /> : null}
      </div>
      <pre className="thin-scroll" {...rest}>
        <InPreContext.Provider value={true}>{children}</InPreContext.Provider>
      </pre>
      <CopyPayload key={payload} text={payload} />
      {command && scope ? <CommandPanel scope={scope} source={code} state={commandRun} /> : null}
    </div>
  );
}

// Keep the block identity when unrelated document controls or file handlers change.
const RenderPre: NonNullable<Components["pre"]> = ({ node: _node, ...props }) => <CodeBlock {...props} />;

function normalizePathPrefix(p: string | null | undefined): string | null {
  if (!p) return null;
  const trimmed = p.replace(/\/+$/, "");
  return trimmed || null;
}

function resolveWorkspaceFileLink(
  href: string,
  worktreePath?: string | null,
  workspacePath?: string | null
): { absPath: string; relPath: string; lineLabel?: string } | null {
  const isFileUrl = href.startsWith("file://");
  if (!isFileUrl && !isOutputHref(href)) return null;
  const raw = isFileUrl ? href.slice("file://".length) : href;
  const [pathPart, hashPart] = raw.split("#");
  if (!pathPart) return null;
  let absPath = pathPart;
  try {
    absPath = decodeURIComponent(pathPart);
  } catch {
    absPath = pathPart;
  }

  let relPath = absPath;
  const wt = normalizePathPrefix(worktreePath);
  const ws = normalizePathPrefix(workspacePath);
  if (wt && absPath.startsWith(`${wt}/`)) {
    relPath = absPath.slice(wt.length + 1);
  } else if (ws && absPath.startsWith(`${ws}/`)) {
    relPath = absPath.slice(ws.length + 1);
  } else {
    const wtMarker = "/.hub/worktrees/";
    const idx = absPath.indexOf(wtMarker);
    if (idx >= 0) {
      const afterMarker = absPath.slice(idx + wtMarker.length);
      const slash = afterMarker.indexOf("/");
      if (slash >= 0) relPath = afterMarker.slice(slash + 1);
    }
  }

  let lineLabel: string | undefined;
  if (hashPart) {
    const lineMatch = /^L(\d+)(?:-L(\d+))?/i.exec(hashPart);
    if (lineMatch) {
      lineLabel = lineMatch[2] ? `:${lineMatch[1]}-${lineMatch[2]}` : `:${lineMatch[1]}`;
    }
  }
  return { absPath, relPath, lineLabel };
}

interface MarkdownProps {
  children: string;
  turnId?: string;
  isStreaming?: boolean;
  size?: "base" | "sm";
  className?: string;
  workspacePath?: string | null;
  worktreePath?: string | null;
  onOpenWorkspaceFile?: (relPath: string, absPath: string, opts?: OpenFileOpts) => void;
  /** Anchor ids for headings, keyed by their 1-based source line (whole-document render only). */
  headingIds?: ReadonlyMap<number, string>;
  /** Extra controls after a heading's text, such as "copy this section". */
  renderHeadingAction?: (line: number) => ReactNode;
}

export interface OpenFileOpts {
  /** The path came from a relative link inside a document, so resolve it against that document. */
  relativeToDocument?: boolean;
}

function FileChip({ label, title, onClick }: { label: string; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="md-file-chip mx-0.5 inline-flex items-center gap-1 rounded-sm bg-surface-raised px-1.5 py-0.5 align-baseline font-mono text-[0.86em] font-medium text-accent-fg no-underline transition-colors hover:bg-surface-hover hairline"
    >
      <FileText className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </button>
  );
}

function InlineCode({
  children,
  className,
  onOpen,
  worktreePath,
  workspacePath,
  ...rest
}: ComponentPropsWithoutRef<"code"> & {
  onOpen?: MarkdownProps["onOpenWorkspaceFile"];
  worktreePath?: string | null;
  workspacePath?: string | null;
}) {
  const inPre = useContext(InPreContext);
  const text = textOf(children);
  const outputPath = isOutputPathText(text.trim());
  if (!inPre && !className && onOpen && (outputPath || looksLikeMarkdownFilePath(text))) {
    const clean = outputPath ? text.trim().replace(/^file:\/\//, "") : stripLineSuffix(text.trim());
    const resolved = clean.startsWith("/")
      ? resolveWorkspaceFileLink(`file://${clean}`, worktreePath, workspacePath)
      : { absPath: clean, relPath: clean.replace(/^\.\//, "") };
    if (resolved) {
      return (
        <FileChip
          label={outputPath ? resolved.relPath.split("/").pop()! : text.trim()}
          title={`Open ${resolved.relPath}`}
          onClick={() => onOpen(resolved.relPath, resolved.absPath)}
        />
      );
    }
  }
  return (
    <code className={className} {...rest}>
      {children}
    </code>
  );
}

const MemoMarkdownBlock = memo(function MemoMarkdownBlock({
  block,
  components
}: {
  block: string;
  components: Components;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK}
      components={components}
      urlTransform={(url, key) =>
        key === "href" && url.startsWith("file://") ? url : defaultUrlTransform(url)
      }
    >
      {block}
    </ReactMarkdown>
  );
});

/**
 * Streamdown's own renderers carry shadcn Tailwind classes; the thread keeps the `.md`
 * typography instead, so every element it styles renders as the plain tag.
 */
const PLAIN_TAGS = [
  "p", "ul", "ol", "li", "blockquote", "strong", "em", "del", "hr", "img", "sup", "sub",
  "h1", "h2", "h3", "h4", "h5", "h6", "thead", "tbody", "tr", "th", "td"
] as const;
const PLAIN_COMPONENTS = Object.fromEntries(
  PLAIN_TAGS.map((tag) => [tag, ({ node: _node, ...props }: Record<string, unknown>) => createElement(tag, props)])
) as Components;
const NO_PLUGINS: never[] = [];
const REMARK = [remarkGfm, markFenceEnding];
const fileUrlTransform = (url: string, key: string) =>
  key === "href" && url.startsWith("file://") ? url : defaultUrlTransform(url);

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

export function splitMarkdownBlocks(source: string, isStreaming: boolean): string[] {
  const tokens = marked.lexer(source, { gfm: true });
  const blockTokens = tokens.filter((token) => token.type !== "space");
  const blocks = blockTokens.map((token) => token.raw);
  const tailIndex = blocks.length - 1;
  if (isStreaming && tailIndex >= 0) {
    blocks[tailIndex] = remend(holdBackTableHeader(blocks[tailIndex]!, blockTokens[tailIndex]!.type), { katex: false, linkMode: "text-only" });
  }
  // Reference links can be defined after the block that uses them.
  const definitions = tokens.filter((token) => token.type === "def").map((token) => token.raw);
  return definitions.length === 0 ? blocks : blocks.map((block, index) =>
    blockTokens[index]?.type !== "def" && blockTokens[index]?.type !== "code" && block.includes("]")
      ? [block, ...definitions].join("\n\n")
      : block
  );
}

/**
 * GitHub-flavoured Markdown for agent output. Raw HTML is not rendered
 * (react-markdown's default), so agent text can never inject markup.
 */
export const Markdown = memo(function Markdown({
  children,
  turnId,
  isStreaming = false,
  size = "base",
  className,
  workspacePath,
  worktreePath,
  onOpenWorkspaceFile,
  headingIds,
  renderHeadingAction
}: MarkdownProps) {
  const components = useMemo<Components>(
    () => ({
      pre: RenderPre,
      a: ({ node: _node, href, children: linkChildren, ...props }) => {
        const resolved = href
          ? resolveWorkspaceFileLink(href, worktreePath, workspacePath)
          : null;
        if (resolved && onOpenWorkspaceFile) {
          const textLabel = textOf(linkChildren).trim();
          const base =
            textLabel || resolved.relPath.split("/").pop() || resolved.relPath;
          const display =
            resolved.lineLabel && !base.includes(":")
              ? `${base}${resolved.lineLabel}`
              : base;
          return (
            <FileChip
              label={display}
              title={`Open ${resolved.relPath}`}
              onClick={() => onOpenWorkspaceFile(resolved.relPath, resolved.absPath)}
            />
          );
        }
        if (href && onOpenWorkspaceFile && isRelativeMarkdownHref(href)) {
          return (
            <a
              href={href}
              {...props}
              onClick={(e) => {
                e.preventDefault();
                onOpenWorkspaceFile(href, href, { relativeToDocument: true });
              }}
            >
              {linkChildren}
            </a>
          );
        }
        if (resolved) return <span>{linkChildren}</span>;
        return <a href={href} {...props} target="_blank" rel="noopener noreferrer">{linkChildren}</a>;
      },
      code: ({ node: _node, ...props }) => (
        <InlineCode
          {...props}
          onOpen={onOpenWorkspaceFile}
          worktreePath={worktreePath}
          workspacePath={workspacePath}
        />
      ),
      ...(headingIds
        ? Object.fromEntries(
            (["h1", "h2", "h3", "h4", "h5", "h6"] as const).map((Tag) => [
              Tag,
              ({ node, children: hChildren, ...props }: ComponentPropsWithoutRef<"h1"> & { node?: { position?: { start: { line: number } } } }) => {
                const line = node?.position?.start.line ?? 0;
                const id = headingIds.get(line);
                return (
                  <Tag id={id} data-line={line} className="md-heading group" {...props}>
                    {id ? (
                      <span className="md-anchor" aria-hidden="true">
                        #
                      </span>
                    ) : null}
                    {hChildren}
                    {renderHeadingAction ? renderHeadingAction(line) : null}
                  </Tag>
                );
              }
            ])
          )
        : {}),
      table: ({ node: _node, ...props }) => (
        <div className="md-table thin-scroll">
          <table {...props} />
        </div>
      )
    }),
    [worktreePath, workspacePath, onOpenWorkspaceFile, headingIds, renderHeadingAction]
  );

  const streamComponents = useMemo(() => ({ ...PLAIN_COMPONENTS, ...components }), [components]);
  const splitBlocks = useMemo(
    () => (markdown: string) => splitMarkdownBlocks(markdown, isStreaming),
    [isStreaming]
  );

  const blocks = useMemo(
    () => !turnId && isStreaming ? splitMarkdownBlocks(children, isStreaming) : [children],
    [children, isStreaming, turnId]
  );

  // Thread turns render through Streamdown (ADR 0048 C2): it keeps finished blocks memoized
  // while the tail streams. Our splitter does the block split and heals only the open tail,
  // raw HTML is skipped, and file:// links survive for the file chips.
  if (turnId) {
    return (
      <Streamdown
          // Streamdown's root becomes the `.md` element, so `.md > p` and friends still apply;
          // tailwind-merge swaps its own `space-y-4` for `space-y-0`.
          className={`md md-stream space-y-0 ${size === "sm" ? "md-sm" : ""} ${className ?? ""}`}
          // Always the block renderer: "static" is a different tree, so finishing a turn would
          // remount every block and lose the reader's scroll anchor (C3). Healing is already
          // limited to the open tail by splitBlocks; isAnimating carries the live state.
          mode="streaming"
          isAnimating={Boolean(isStreaming)}
          parseIncompleteMarkdown={false}
          parseMarkdownIntoBlocksFn={splitBlocks}
          skipHtml
          remarkPlugins={REMARK}
          rehypePlugins={NO_PLUGINS}
          urlTransform={fileUrlTransform}
          controls={false}
          components={streamComponents}
        >
          {children}
        </Streamdown>
    );
  }

  return (
    <div className={`md ${size === "sm" ? "md-sm" : ""} ${className ?? ""}`}>
      {blocks.map((block, idx) => (
        <MemoMarkdownBlock key={`${turnId ?? "markdown"}-b-${idx}`} block={block} components={components} />
      ))}
    </div>
  );
});
