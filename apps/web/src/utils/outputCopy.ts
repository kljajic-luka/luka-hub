import type { RunOutputRecord } from "../types.ts";

export const MAX_PREFETCH_OUTPUT_BYTES = 2 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".log",
  ".json",
  ".csv",
  ".html",
  ".htm",
  ".svg",
  ".xml",
  ".yaml",
  ".yml",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  ".sh",
  ".sql"
]);

/**
 * Returns true when an indexed run output holds copyable text/markup/source
 * rather than an opaque binary or raster image.
 */
export function isTextCopyableOutput(
  output: Pick<RunOutputRecord, "kind" | "mimeType" | "filename">
): boolean {
  if (output.kind === "report" || output.kind === "mockup") return true;

  const mime = output.mimeType.toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("svg") ||
    mime.includes("xml") ||
    mime.includes("javascript") ||
    mime.includes("typescript") ||
    mime.includes("yaml")
  ) {
    return true;
  }

  const name = output.filename.toLowerCase();
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? name.slice(dot) : "";
  return TEXT_EXTENSIONS.has(ext);
}

export function isMarkdownPath(filePath: string | null | undefined): boolean {
  return Boolean(filePath && /\.(md|markdown)$/i.test(filePath.trim()));
}

/**
 * Picks the workspace Markdown file eligible for quick Copy in DiffDrawer:
 * - If a specific file is selected, it must be Markdown and not deleted.
 * - If viewing "All files" and there is exactly one non-deleted Markdown file, use it.
 */
export function resolveDiffCopyMarkdownPath(
  selectedFile: string | null,
  files: Array<{ path: string; status?: string }>
): string | null {
  if (selectedFile) {
    if (!isMarkdownPath(selectedFile)) return null;
    const entry = files.find((f) => f.path === selectedFile);
    if (entry?.status === "D") return null;
    return selectedFile;
  }
  if (files.length === 1) {
    const only = files[0];
    if (only && isMarkdownPath(only.path) && only.status !== "D") {
      return only.path;
    }
  }
  return null;
}

/**
 * Copies a run output's text to the clipboard.
 * Uses `ClipboardItem` with a Promise-wrapped Blob when available so Safari and
 * iOS WKWebView preserve user-gesture activation across an uncached fetch.
 */
export async function copyOutputToClipboard(opts: {
  outputId: string;
  cachedText?: string | null;
  fetchText: (id: string) => Promise<string>;
  copyText: (text: string) => Promise<boolean>;
}): Promise<{ ok: boolean; text?: string; error?: string }> {
  if (opts.cachedText !== null && opts.cachedText !== undefined) {
    const ok = await opts.copyText(opts.cachedText);
    return {
      ok,
      text: opts.cachedText,
      ...(ok ? {} : { error: "Clipboard write failed" })
    };
  }

  const canPromiseClipboardItem =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined";

  if (canPromiseClipboardItem) {
    const textPromise = opts.fetchText(opts.outputId);
    const blob = textPromise.then(t => new Blob([t], { type: "text/plain" }));
    // Clipboard permission can fail before the browser consumes the blob.
    // Observe its rejection too. The fallback below still reports the original error.
    void blob.catch(() => undefined);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": blob
        })
      ]);
      const text = await textPromise;
      return { ok: true, text };
    } catch {
      try {
        const text = await textPromise;
        const ok = await opts.copyText(text);
        return {
          ok,
          text,
          ...(ok ? {} : { error: "Clipboard write failed" })
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Failed to load file"
        };
      }
    }
  }

  try {
    const text = await opts.fetchText(opts.outputId);
    const ok = await opts.copyText(text);
    return {
      ok,
      text,
      ...(ok ? {} : { error: "Clipboard write failed" })
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to load file"
    };
  }
}
