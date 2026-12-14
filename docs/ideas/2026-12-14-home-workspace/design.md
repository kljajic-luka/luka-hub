# Build the selected surface

Use [the paired frames](gallery.md) at logical size. The room around the field is intentional. Within two seconds, Luka should know where the next words go and whether anything is waiting. Avoid headings above an empty field, feature tiles, extra spinners, persistent search, idle reassurance and decorative noise.

## Geometry

| Element | Mac | iPhone |
|---|---|---|
| Reference viewport | 1200 × 740. Also test 1440 × 900 | 390 × 844 including safe areas |
| Composer x, y, width, height | 410, 305, 646, 130 | 16, 358, 358, 128 |
| Inset top, right, bottom, left | 15, 15, 13, 17 | 14, 11, 10, 13 |
| Top row | Text area spans the surface. 54 high, 2 horizontal inset, 17/1.45 | Same. Support marked text, selection handles and Dynamic Type |
| Bottom row | Project with plus and chevron, Engine · Model, flexible space, mic, send | Project with plus and chevron, flexible space, mic, send |
| Project button | 172 max, 12 type, 16 radius | 128 max, 13 type, 20 radius |
| Controls | 8 gap, 34 square icons, 30 high model pill | ≥44 × 44 hit area even when the visible glyph is smaller |
| Status | 42 high slot, left 16, gap 10. Story above bar by 50 | Same slot, story above by 43. Allow two lines for the step |
| Destination thread bar at reference size | 393, 654, 680, 60 | 16, 746, 358, 58 |

- Centre on the remaining canvas after the 266 sidebar. Preserve saved widths, collapse, resizing and native title clearance. Limit desktop width to the available canvas with safe gutters. Phone width follows the viewport minus 32. Use safe areas and keyboard layout guides, never screen constants. Compare with the actual shared thread bar when it lands.
- Place the story independently of the editor. Clean through Morning have zero change to editor bounds at a fixed viewport. While editing, keep the caret visible and grow or scroll text within a bounded field. Give status, attachments and review their own space. Under keyboard or large text pressure use a concise persistent action to full detail, never cover text or clip a choice. Keep content reachable without drag precision.
- Use exactly **Describe a task or ask a question**. Preserve an accessible label with the full destination even when text truncates. The leading plus and project form one control. Full agent and model on Mac, reachable through plus on phone. Never infer an agent default from the example. Show availability, account implications, effort and disabled reasons in the picker where supported.
- Keep the sidebar stable across Home and Thread. Collapse, New thread, Inbox, two project rows and four idle threads yield nine targets. Project folder outlines distinguish groups. Only the draft destination receives the iris folder tint. Current thread selection is separate. Keep 28 px thread rows, quiet tabular relative time at idle, 16 px grid for active mini poses with a label. Preserve 44 pt touch rows. Use group spacing to reconcile taller sample headers with the product row gate. Don't add permanent row actions.
- Phone shows **Projects** and **Inbox** at top. Keep standard dismiss and Back, including swipe, Escape, focus restoration and access with one hand. Never duplicate simulated status bars or home indicators. Respect Reduce Transparency and Increase Contrast.

## Paint and type

Use semantic tokens in [styles.css](../../../apps/web/src/styles.css). The following values freeze the approved dark appearance. All oklch triples are L, C, h.

| Role | Value |
|---|---|
| Sidebar / canvas / raised | `16% .006 285` / `19% .006 285` / `22.5% .007 285` |
| Hover / selected / overlay | `25.5% .008 285` / `28.5% .009 285` / `26% .008 285` |
| Primary / secondary / muted | `94% .004 285` / `77.5% .008 285` / `68% .01 285` |
| Iris / hover / foreground | `55.5% .15 282` / `51% .15 282` / `79% .105 285` |
| Hairline / rim | White at 7% / 14% |
| Waiting copy / bright and shaded eyes | `#ffab83` / `#ffae85` / `#c87b5b`. Only Needs you |
| Failure / lighter text | `64% .19 25` / `78% .12 22`. Include “Failed” and the consequence |
| Success / lighter text | `65% .14 155` / `80% .15 155`. Avoid permanent idle green |

```css
/* Reference values, scoped to the selected dark Home. */
.canvas {
  background: radial-gradient(ellipse 84% 90% at 46% 0%, oklch(30% .038 282 / .88), transparent 85%), var(--color-surface-canvas);
}
.bar {
  border-radius: 16px;
  background: linear-gradient(#ffffff08, transparent), var(--color-surface-raised);
  --lift: 0 24px 60px -12px #000a, 0 5px 12px #0003;
  box-shadow: inset 0 1px #ffffff09, inset 0 0 0 1px var(--color-hairline-strong), var(--lift);
}
.bar:focus-within {
  box-shadow: inset 0 0 0 1.5px var(--color-accent-fg), var(--lift), 0 0 44px #8884ff15;
}
```

Disabled send has a 16% iris tint and light iris arrow. Ready uses solid iris with a white arrow. Keep actual disabled semantics and the existing file-only send policy. No glow on prose. Keep glass to control layers. Stay within the 4, 6, 8, 12, 16 radius family plus existing pills and circles.

Bundle licensed variable Inter locally, load before first stable measurement and match native metrics. See `@font-face` and OFL notices in [workspace.html](workspace.html). Prototype subsets cover Latin and Latin Extended. Retain notices, avoid remote fetches, verify Cyrillic, emoji, diacritics, monospaced code and fallback line heights. Preserve the existing typography gate with a narrowly scoped local exception if needed. No Manrope in production. Use system fallback and optical sizing. Use 11/12 for metadata, 13/450 for rows, 15 for reading, 17 for writing and 22/560 at 1.25 line height with −0.7 px tracking for a short question or diagnosis. No oversized greeting. Preserve the light theme using semantic counterparts and test contrast separately. No light artwork was approved.

## Soot and motion

- Compare `fuller(frame)`, `drawSoot32` and the 16-grid painter in [the source](workspace.html) with [Soot](../../../design/mascot/v2/soot.mjs). Keep the original ink and lilac eyes. Fuller changes body radii to 14 and 12.5 on the same 32 grid, with distinct seated, dim and raised-hand cases. Preserve hand and eye pixels. Align left on the bar edge within a 40 box. No fractional sprite scaling or smoothing. Snap final output on the device pixel grid. Animate changed sprite frames at 8 fps. Surface transitions use the display clock.
- Lively by default. Blink every 3 to 7 s, glance every 20 to 40 s, one of eight fidgets every 2 to 4 min without repeats. Three cursor positions within 120 px, at most every 250 ms. Sleep after 10 idle minutes, 3 from 23:00 to 06:00 local time. Never sleep during a run. Use the shared scheduler and cap from 0066. No second timer in Home.
- Freeze ambient motion through typing and 1.5 s after, through scroll and 3 s after, through selection, hidden or inactive windows, low power or thermal pressure. End ambient bursts within 5 s. At most six big moments a day and one per 30 minutes across surfaces. Quiet or Off removes idle art and shows text for work. Reduced motion keeps information with static poses. Reading wins over a flourish.
- Press 100 ms, release 200, appear ≤300, new text fade 150. Use shared springs. The exact sampled appear curve is in [measurements.json](measurements.json). No animation on keyboard actions. At 400 ms show the first real step if still pending. At 3 s one reserved placeholder in the reply, 10 s elapsed cue, 60 s seated stall cue. Preserve first words and prior text positions. Never add a second Home progress surface.
- For pointer and touch send, read bounds once, dispatch and render immediately, then move one painted composer shell and the new bubble in parallel. Interpolate from initial to final bounds for 260 ms. Child movement equals its screen delta **minus the parent's delta**. Retain one real input, one focus owner, one bubble and one accessible tree. Decorative layers ignore hits and assistive tech. Never wait for animation to start sending. On interruption, rotation, resizing or a second send, finish to the real layout and dispose clones, listeners and timers. No reverse bounce on rejection. Restore the draft safely. Use the thread's own timing for ordinary sends and 250 ms for attachments with existing catch limits.
- Tidy Flow reveals only new confirmed text in place as it arrives. A phrase can fade for 150 ms. No replay of previous lines, artificial wait for three words or simulated cadence. Keep Original available throughout recovery. A transcription delay, sample timer, Replay and fake “saved” reply demonstrate states only.
