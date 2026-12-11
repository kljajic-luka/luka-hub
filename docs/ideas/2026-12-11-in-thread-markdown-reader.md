# In-thread Markdown reader

*Claude Code (Opus 5.5), 2026-12-11*

## Problem

An agent finishes with "paste the instructions from `docs/ideas/x.md`". Clicking the file chip only
copied its path (unless the file was in the diff), so Luka had to open the file elsewhere, select
everything and paste it back.

## Current practice (late 2026)

- **Side reader, not a modal.** Claude artifacts, ChatGPT Canvas, Cursor and the Claude desktop file pane
  all open documents beside the conversation so the chat stays visible and the reader is wide.
- **Rendered by default, source one click away.** GitHub, VS Code and Obsidian pair a Preview/Code toggle
  with an outline ("On this page") and anchors on hover.
- **Copy at more than one grain.** Whole document, one code block, and increasingly one section
  (Notion's "copy block", Mintlify's "copy page as Markdown" for LLMs).
- **Send to the agent instead of copy.** AI-native tools replace copy-paste with "add to chat" or
  "use as context" (Cursor `@file`, Claude "add to project").
- **Phones get a bottom sheet** with actions within thumb reach.

## What shipped (option A)

`MarkdownFileSheet`: any `.md` a thread mentions (a `file://` link, inline code such as
`docs/ideas/x.md`, or a relative link inside a document) opens beside the thread:

- Read / Raw (line numbers), outline with the current heading tracked, reading time and size.
- **Copy** the whole file (button or `C`), **Copy section** on every heading (the heading and its
  sub-sections), copy path, existing copy on every code block.
- **Use in message** puts the file into the composer, so the paste step is gone.
- Relative links to other `.md` files open in the same sheet with Back.
- Diff button when the file has uncommitted changes. Bottom sheet with swipe-to-close on phones.

It reuses `/api/git/file`, which reads only Markdown inside the thread's worktree or workspace (2 MB
cap, no `..`, `.git` or `.hub`). Files outside the workspace show a clear message and a Copy path button.

## Bolder options not built yet

| Option | What | Cost | Risk |
| --- | --- | --- | --- |
| B. Inline expand | The chip expands in place into a folded preview inside the message (first section, "show all") | ~0.5 day | Long threads get taller; needs a fold rule |
| C. Section → composer | **Built 2026-12-11** (`feat/md-section-to-thread`): every heading has Copy · To message · New thread, and the header has New thread for the whole file. Text is sent with a `From \`path\`, section "…":` line. New thread uses the current agent and leaves the text in the message box, unsent. | done | — |
| D. Annotate and send back (boldest) | Select text in the reader, comment on it, and send the comments to the agent as a revision request; the agent edits the file and the reader shows the change as a rendered diff | ~3–4 days | Medium: conflicts with agent writes, new review model, needs ADR |
| E. Live doc | The reader follows the file while the agent writes it (file watch or SSE), with a "changed" pulse on edited sections | ~1–2 days | File watching across worktrees; noisy while streaming |

D best fits the north star (it removes the copy-edit-paste loop for plans and kickoffs), and it is the most expensive.
C is built. B and E are the cheaper next steps.
