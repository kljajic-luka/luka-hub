# Obsidian Soot-Sprite Mascot — Generation Prompt Pack

Drop generated horizontal sprite-sheet PNGs into `apps/web/public/mascot/<state>.png` and click **Reload assets from disk** in **Mascot Lab** (`⌘K` → *Open Mascot Lab*, or `?lab=mascot`). No rebuild required.

---

## Sprite-Sheet Spec

- **Layout:** Single horizontal row (`6 frames` side-by-side, left to right, equal cell widths).
- **Recommended canvas:** `384×64` px (`64×64` per frame) for crisp pixel art, or `768×128` px (`128×128` per frame) for illustrated/chibi sprites.
- **Background:** Pure transparent alpha (`PNG-32`). Never bake a dark square background behind the character.
- **Palette:** Matte obsidian charcoal body (`#141418`–`#1d1d24`), subtle soft iris rim highlight (`#8b8cff`), luminous pastel-iris eyes (`#8b8cff` / `#b4b5ff`), tiny expressive obsidian hands/paws.

> **Tip:** If your generator produces a `6×1` strip with uneven spacing or a solid background, run it through Aseprite / PixelLab / background removal so each frame is centered inside an exact `64×64` (or `128×128`) grid cell, then adjust `apps/web/public/mascot/manifest.json` if a state has a different frame count or size.

---

## Master Character Style Prompt (use as base / reference)

```text
Cute cozy obsidian soot-sprite / ink-blob coding companion character, matte charcoal-black fuzzy ink silhouette (#141418) with soft subtle violet-iris (#8b8cff) rim glow on the upper edge, two large expressive glowing iris-violet eyes (#8b8cff with #ededef pinpoint highlights), tiny detached floating obsidian hands, minimalist indie-game aesthetic (Hollow Knight meets Playdate / Studio Ghibli soot sprite), crisp clean silhouette readable at 24px, transparent background, consistent character proportions across every frame, no text, no watermark.
```

---

## State Sprite-Sheet Prompts (6-frame horizontal strips)

### 1. `idle.png` — Calm breathing & blink
```text
Horizontal 6-frame pixel/illustrated sprite sheet strip (384x64 or 768x128, single row, 6 equal frames left to right, transparent PNG background). Cute cozy obsidian soot-sprite coding buddy with glowing violet-iris eyes (#8b8cff) and tiny hands: gentle idle breathing bob up and down 1-2px, soft ear-tuft sway, blinking cleanly on frame 4-5, calm friendly posture, centered in each cell, consistent proportions, no text.
```

### 2. `thinking.png` — Head tilt & floating spark
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): tilting head thoughtfully, one tiny hand tucked near chin, eyes glancing up-right, a tiny glowing iris-violet thought spark orbiting gently above its head across the 6 frames, centered per cell, no text.
```

### 3. `typing.png` — Rapid coding paws
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): leaning slightly forward enthusiastically, tiny hands alternating rapidly tapping an invisible/minimal glowing miniature keyboard bar beneath its paws, focused determined eyes with subtle screen-glow reflection, centered per cell, no text.
```

### 4. `terminal.png` — Running CLI / welding sparks
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): wearing tiny translucent iris-tinted safety goggles pushed onto its forehead/eyes, operating a tiny terminal spark/wrench with 1-2 crisp violet and green (#4ade80) micro-sparks popping across the 6 frames, energetic studio vibe, centered per cell, no text.
```

### 5. `searching.png` — Magnifying glass sweep
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): holding a tiny glowing-rimmed magnifying glass in one hand, leaning left-to-right scanning carefully across frames 1-6, eyes widening slightly when spotting a clue on frame 5, centered per cell, no text.
```

### 6. `waiting.png` — Sipping coffee while tests run
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): holding a tiny warm mug with a subtle wisp of steam rising across the 6 frames, relaxed patient half-lidded eyes, occasional gentle foot/body tap, cozy late-night coder vibe, centered per cell, no text.
```

### 7. `celebrating.png` — Green build confetti hop
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): joyful bouncy hop in the air, happy curved ^_^ eyes, both tiny hands raised cheering, 3 tiny emerald (#4ade80) and iris (#8b8cff) pixel-sparkles bursting around it across frames 2-5, centered per cell, no text.
```

### 8. `dizzy.png` — Hit a snag / error wobble
```text
Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): gentle comical wobble side-to-side, cute spiral/crossed eyes tinted warm amber-coral (#f87171), tiny sweat drop or crooked little antenna spark, endearing "oops" expression rather than scary, centered per cell, no text.
```

---

## Tuning `manifest.json`

If your generated strips use a different grid (for example `128×128` frames, `8` frames, or non-pixel illustrated smoothing), edit `apps/web/public/mascot/manifest.json`:

```json
{
  "frameWidth": 128,
  "frameHeight": 128,
  "frames": 6,
  "fps": 10,
  "pixelated": false
}
```

You can also override `frames`, `fps`, `frameWidth`, or `frameHeight` per state inside `states.<stateName>`.
