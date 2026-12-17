# Design: Litter-ally

The locked system. Every Hallmark run reads this first and screens share it. Change it on purpose; the file is the rule.

## System
- Genre: editorial (app scope across workspace screens)
- Shape of the app: reference almanac and ledger workspace
- Theme: Almanac (`deal 1/3`, seed `visual-learning-workspace-reading-ce73·ac8a5152·2026-12-16·r0`)
- Axes: mid/grotesk-sans/chromatic-magenta · posture: restrained

## Tokens
`src/tokens.css` is the source of truth:
- Slate paper stock: `--color-paper: oklch(84% 0.012 245)`, `--color-paper-2: oklch(81% 0.012 245)`, `--color-paper-3: oklch(77% 0.012 245)`
- Printed sheet surface: `--color-sheet: oklch(93.5% 0.008 245)` topped with `--rule-bar` ink rules
- Blue-black ink hierarchy: `--color-ink`, `--color-ink-2`, `--color-muted`
- Signal: `--color-accent: oklch(45% 0.180 350)` (magenta <= 5% viewport), `--color-accent-ink: oklch(97% 0.006 245)`
- Fonts: `Hanken Grotesk` (`--font-display`), `Newsreader` (`--font-body`), `IBM Plex Mono` (`--font-outlier`, figures & citations only)
- Corners & rules: `--radius-card: 0`, `--radius-pill: 2px`, `--rule-hair: 1px`, `--rule-bar: 2px`, `--shadow-card: none`

## Controls
- Primary: magenta fill (`--color-accent` / `--color-accent-ink`), `2px` radius, `36px`–`40px` app height (`44px` hit target), `Hanken Grotesk` 500.
- Secondary: `1px` `--color-ink` or `--color-rule-2` outline on transparent/sheet ground, same radius and height.

## Motion
- Character: still (`--dur-micro` / `--dur-short`, `transform` and `opacity` only; instant `:focus-visible`).

## Exports
`src/tokens.css` and `src/base.css` in this project.
