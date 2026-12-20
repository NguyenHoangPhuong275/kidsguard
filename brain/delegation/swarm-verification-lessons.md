# Swarm Verification Lessons

- **Static screenshots are blind to interaction bugs:** Passing 11/11 full-page PNG inspections still missed Chrome's `5px auto` UA focus outline on SVG `<g>`, concentric double focus boxes on `<select>`/`<input>`, 1-frame page-wipe flickers on switch/tab clicks, and `52px` vs `44px` control height mismatches.
- **Always run interactive DOM/geometry probes:** Pair screenshot review with a Playwright script measuring nested interactive elements, toolbar child heights and `centerY`, live computed `outline`/`outlineOffset` after mouse clicks, and `body.scrollHeight` during async mutations.
- **Disjoint file ownership prevents merge collisions:** Splitting parallel workers strictly across `server/src/**`, `client/src/**/*.{js,jsx}`, `client/src/styles/**`, and `tests/** + infra` achieved zero edit conflicts across 4 concurrent writers.
- **Version screenshot filenames to beat viewer caching:** Reusing `01-login.png` caused stale image previews; prefix outputs (`v3-*.png`, `v4-*.png`) and copy into a fresh artifact subdirectory.
- **Check exact Vitest selectors before refactoring UI:** Document hard DOM contracts (`<h2>Hồ sơ trẻ thật</h2>`, `data-child-card`, `data-rule-card`, `viewBox="0 0 680 248"`, `getByText` uniqueness) in worker briefs to prevent test churn.
- **Replace underperforming builders early:** When repeated visual/interaction regressions occur, audit from first principles with fresh specialist roles rather than patching symptoms.
