import { Check, Copy, FileText } from "lucide-react";
import { memo, useMemo, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { copyToClipboard } from "../utils/format.ts";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

function CodeBlock({ children, ...rest }: ComponentPropsWithoutRef<"pre">) {
  const [copied, setCopied] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const className =
    child && typeof child === "object" && "props" in child
      ? String((child as { props: { className?: string } }).props.className ?? "")
      : "";
  const language = /language-([\w+-]+)/.exec(className)?.[1] ?? "";
  const code = textOf(children).replace(/\n$/, "");

  return (
    <div className="md-pre">
      <div className="md-pre-head">
        <span className="font-mono">{language || "code"}</span>
        <button
          type="button"
          className="btn-icon btn-icon-sm"
          aria-label={copied ? "Copied" : "Copy code"}
          onClick={async () => {
            if (await copyToClipboard(code)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
      <pre className="thin-scroll" {...rest}>
        {children}
      </pre>
    </div>
  );
}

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
  if (!href.startsWith("file://")) return null;
  const raw = href.slice("file://".length);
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
  size?: "base" | "sm";
  className?: string;
  workspacePath?: string | null;
  worktreePath?: string | null;
  onOpenWorkspaceFile?: (relPath: string, absPath: string) => void;
}

const MemoMarkdownBlock = memo(function MemoMarkdownBlock({
  block,
  components
}: {
  block: string;
  components: Components;
}) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {block}
    </ReactMarkdown>
  );
});

/** Splits long Markdown into fence-safe top-level blocks so streaming only re-parses the tail block. */
function splitMarkdownBlocks(src: string): string[] {
  if (src.length < 1500) return [src];
  const lines = src.split("\n");
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1][0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
    }
    if (!inFence && trimmed === "" && buf.length > 0) {
      blocks.push(buf.join("\n"));
      buf = [];
      continue;
    }
    buf.push(line);
  }
  if (buf.length > 0) blocks.push(buf.join("\n"));
  return blocks.length > 0 ? blocks : [src];
}

/**
 * GitHub-flavoured Markdown for agent output. Raw HTML is not rendered
 * (react-markdown's default), so agent text can never inject markup.
 */
export const Markdown = memo(function Markdown({
  children,
  size = "base",
  className,
  workspacePath,
  worktreePath,
  onOpenWorkspaceFile
}: MarkdownProps) {
  const components = useMemo<Components>(
    () => ({
      pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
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
            <button
              type="button"
              onClick={() => onOpenWorkspaceFile(resolved.relPath, resolved.absPath)}
              title={`${resolved.relPath} (click to open in Diff Drawer or copy path)`}
              className="mx-0.5 inline-flex items-center gap-1 rounded-md bg-[var(--bg-card)] px-1.5 py-0.5 align-baseline font-mono text-[0.86em] font-medium text-[var(--accent-fg)] no-underline transition-colors hover:bg-[var(--bg-hover)] hairline"
            >
              <FileText className="h-3 w-3 shrink-0" />
              <span>{display}</span>
            </button>
          );
        }
        return <a href={href} {...props} target="_blank" rel="noopener noreferrer">{linkChildren}</a>;
      },
      table: ({ node: _node, ...props }) => (
        <div className="md-table thin-scroll">
          <table {...props} />
        </div>
      )
    }),
    [worktreePath, workspacePath, onOpenWorkspaceFile]
  );

  const blocks = useMemo(() => splitMarkdownBlocks(children), [children]);

  return (
    <div className={`md ${size === "sm" ? "md-sm" : ""} ${className ?? ""}`}>
      {blocks.map((block, idx) => (
        <MemoMarkdownBlock key={idx} block={block} components={components} />
      ))}
    </div>
  );
});
