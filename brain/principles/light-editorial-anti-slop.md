# Luminous Bento and Frosted Tactile Light

- **v6 design system (`client/src/styles/tokens.css`, `112` live `--kds-*` tokens, `0` unused/`0` undefined):** Supersedes the flat archival v4/v5 restriction with an Apple Screen Time / Linear Light / Mercury inspired luminous surface hierarchy while still banning dark-neon AI slop.
- **Luminous canvas, frosted glass & 4-tier Slate ink:**
  - Canvas `--kds-bg: #f4f6fa` with whisper-subtle fixed radial atmospheric mist (`z-index: -1` inside `isolation: isolate`), pure white Bento cards `--kds-surface: #ffffff`, `--kds-surface-2: #f1f5f9`, `--kds-surface-3: #e2e8f0`.
  - Frosted glass chrome: `--kds-glass-bg: rgba(255, 255, 255, 0.80)`, `--kds-glass-popover: rgba(255, 255, 255, 0.94)`, `--kds-glass-blur: blur(18px) saturate(170%)` on docked Left App Rail, sticky Topbar, and portaled popovers.
  - Translucent borders (`rgba(15, 23, 42, 0.05 / 0.075 / 0.14)`) and 4-tier Slate ink (`#0f172a`, `#334155`, `#64748b`, `#94a3b8`).
- **Vibrant-calm brand & semantic palette:**
  - Brand Cobalt-Indigo: `--kds-accent: #2563eb`, `--kds-accent-hover: #1d4ed8`, `--kds-accent-grad: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)`, `--kds-accent-soft: #eff6ff`.
  - Semantics: Emerald Safe (`#10b981` / `#047857`), Amber Warn (`#f59e0b` / `#b45309`), Rose-Coral Danger (`#e11d48` / `#be123c`).
- **Tactile depth & organic geometry:** Multi-layer soft ambient shadows (`--kds-shadow-card`, `--kds-shadow-card-hover`, `--kds-shadow-control`, `--kds-shadow-popover`, `--kds-shadow-modal`, `--kds-shadow-toast`) and organic radii (`10/12/18/22px`, `9999px` pills) without heavy glow, neon slop, or dead pointer-spotlight reflow handlers (`Card.jsx` keeps pure CSS surfaces).
- **Vietnamese typography & numeric legibility:**
  - Self-hosted `Be Vietnam Pro` (`400`, `500`, `600` ceiling — never `700`/`bold` on Vietnamese copy; `vietnamese + latin`) + `JetBrains Mono Variable` (`100 800`, `latin`-only; `7` WOFF2 files total); integer `px` font sizes only.
  - Use `.kds-num` (`Be Vietnam Pro` `tabular-nums`, `-0.02em` tracking) for all parent-facing dates, times, percentages, KPIs, pagination, and weekday buttons (eliminates slashed zeros); reserve `.kds-mono` strictly for Android package IDs, emails, and IANA timezones.
- **Honest, tactile data visualizations:**
  - `<RadialQuotaRing>` (`stroke-linecap="round"`, unique `useId()` SVG `<linearGradient>`, HTML `.kds-num` `%` center) pairs with `<QuotaBullet>` (`9999px` pill gradient, unified `computeQuotaMetrics` `0.85` warn threshold, `max(4px, ...)` excess width) so over-100% ratios stay visually unmistakable.
  - `UsageChart` renders pill-top `<linearGradient>` Split-at-Limit bars with dynamic limit-tag width, even X-axis ticks, and `<560px` horizontal scroll auto-pinned to Today; `DailyHeatmap` uses 5-step Cobalt cells; `AppRanking` renders HTML labels with gradient bars and fixed `36px` tooltip strip.
- **Brand mark:** Cobalt-Indigo gradient rounded-square `<BrandMark>` (`useId()` SVG gradient) with crisp white geometric K-mark.
