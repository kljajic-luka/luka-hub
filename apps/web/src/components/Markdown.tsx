import { Check, Copy } from "lucide-react";
import { memo, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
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

const components: Components = {
  pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
  table: ({ node: _node, ...props }) => (
    <div className="md-table thin-scroll">
      <table {...props} />
    </div>
  )
};

interface MarkdownProps {
  children: string;
  size?: "base" | "sm";
  className?: string;
}

/**
 * GitHub-flavoured Markdown for agent output. Raw HTML is not rendered
 * (react-markdown's default), so agent text can never inject markup.
 */
export const Markdown = memo(function Markdown({ children, size = "base", className }: MarkdownProps) {
  return (
    <div className={`md ${size === "sm" ? "md-sm" : ""} ${className ?? ""}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});
