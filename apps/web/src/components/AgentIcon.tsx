import { useState } from "react";

interface AgentIconProps {
  agentId: string | null | undefined;
  size?: number;
  className?: string;
}

/**
 * Renders the native Mac app icon for Antigravity, Claude Code and Codex (the ChatGPT app's icon), a monochrome
 * slash-circle emblem for Grok, or a clean rounded initial badge fallback.
 */
export function AgentIcon({ agentId, size = 20, className = "" }: AgentIconProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const norm = (agentId ?? "claude").toLowerCase();

  if (norm === "antigravity" && !imgFailed) {
    return (
      <img
        src="/icons/antigravity.png"
        alt="Antigravity"
        width={size}
        height={size}
        onError={() => setImgFailed(true)}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-sm object-cover select-none ${className}`}
      />
    );
  }

  if (norm === "claude" && !imgFailed) {
    return (
      <img
        src="/icons/claude.png"
        alt="Claude"
        width={size}
        height={size}
        onError={() => setImgFailed(true)}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-sm object-cover select-none ${className}`}
      />
    );
  }

  if (norm === "codex" && !imgFailed) {
    return (
      <img
        src="/icons/codex.png"
        alt="Codex"
        width={size}
        height={size}
        onError={() => setImgFailed(true)}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-sm object-cover select-none ${className}`}
      />
    );
  }

  if (norm === "antigravity") {
    return (
      <span
        aria-hidden
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-sm bg-surface-raised text-fg hairline ${className}`}
      >
        <svg viewBox="0 0 24 24" className="h-[68%] w-[68%]" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 19L12 5l7 14" />
          <path d="M8.5 14.5h7" />
        </svg>
      </span>
    );
  }

  if (norm === "claude") {
    return (
      <span
        aria-hidden
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-sm bg-surface-raised text-fg hairline ${className}`}
      >
        <svg viewBox="0 0 24 24" className="h-[68%] w-[68%]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5L4.2 16.5" />
        </svg>
      </span>
    );
  }

  if (norm.startsWith("grok")) {
    return (
      <span
        aria-hidden
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-sm bg-surface-raised text-fg hairline ${className}`}
      >
        <svg viewBox="0 0 24 24" className="h-[72%] w-[72%]" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
          <circle cx="12" cy="12" r="7.5" strokeDasharray="36 12" transform="rotate(-35 12 12)" />
          <path d="M7.5 16.5L16.5 7.5" />
        </svg>
      </span>
    );
  }

  const letter = norm === "luka" || norm === "user" ? "L" : norm.slice(0, 1).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.52)) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-sm bg-surface-raised font-semibold text-fg-2 hairline ${className}`}
    >
      {letter}
    </span>
  );
}
