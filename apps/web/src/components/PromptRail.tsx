interface PromptRailProps {
  prompts: ReadonlyArray<{ id: string; preview: string }>;
  active: number;
  onJump: (index: number) => void;
}

/** One tick per prompt beside the thread. Wide pointer screens only: phones scroll by thumb. */
export function PromptRail({ prompts, active, onJump }: PromptRailProps) {
  if (prompts.length < 2) return null;
  return (
    <nav
      aria-label="Your prompts (Option + Up or Down)"
      className="absolute right-2.5 top-1/2 z-10 hidden max-h-[60%] -translate-y-1/2 flex-col items-end lg:[@media(pointer:fine)]:flex"
    >
      {prompts.map((prompt, index) => (
        <button
          key={prompt.id}
          type="button"
          aria-label={`Prompt ${index + 1} of ${prompts.length}: ${prompt.preview}`}
          aria-current={index === active ? "true" : undefined}
          onClick={() => onJump(index)}
          className="group relative flex h-[24px] min-h-0 w-[24px] shrink items-center justify-end"
        >
          <span
            aria-hidden
            className={`h-[2px] rounded-full transition-all group-hover:w-5 group-hover:bg-fg ${
              index === active ? "w-5 bg-accent" : "w-3 bg-fg-3"
            }`}
          />
          <span className="pointer-events-none absolute right-8 hidden w-max max-w-[320px] truncate rounded-md bg-surface-overlay px-2.5 py-1.5 text-left text-meta text-fg shadow-[var(--shadow-elevated)] hairline group-hover:block group-focus-visible:block">
            {prompt.preview}
          </span>
        </button>
      ))}
    </nav>
  );
}
