# Vela FX Capsule Implementation Plan

review_round: 6/3 (user-authorized continuation; count not reset)

## Review routing history

W14's post-Build audit found implementation/layout issues and initiated this corrective spec/plan cycle. W16 pre-Build review round 1 returned **REVISE**:

- Current-folder/project boundary was ambiguous in historical setup notes → the File map and Task 2 now identify `.` as the existing project and explicitly prohibit new project/template creation.
- Band 10 evidence asked for only one capture → Task 5 requires fresh top, controls, and bottom screenshots with geometry measurements and text-fit/no-truncation evidence.
- Band 9 had no owner disposition → it is now explicitly deferred/out of this delivery's acceptance scope by the user's latest authorization; do not report it passed or treat it as a blocker.

**Prior route:** W17 independent pre-Build review, round 2/3.

W17 pre-Build review round 2 confirmed the prior W16 corrections and returned **REVISE** for two remaining gaps:

- Spec radii lacked units and Band 9 mapping → the approved geometry criteria define all Figma geometry as Band 10 CSS design px, give the 192/212 scaling examples for Band 9, separate CSS px from physical dp, and label Band 9 rendering unverified without a local profile.
- Geometry evidence lacked measurement method/tolerance → Task 5 requires an unscaled native framebuffer PNG at the exact viewport dimensions, pixel-edge bounds/radius checks (or actual layout inspector plus screenshot confirmation), and ±2 physical-px tolerance for Band 10 geometry and centered header.

W18 pre-Build review round 3 returned **REVISE**. The user authorized one final Spec/Plan revision and independent review, making this explicitly round 4/4:

- Band 9 button-height/44dp mapping was unresolved → current delivery scope is now Band 10 only; Figma's 160×88 design px map directly to 160×88 physical px on Band 10, approximately 80×44dp. Band 9 is deferred, not passed and not a blocker.
- Task 5 lacked an exact regression-test path → Task 5 now names `tests/layout.test.cjs`, requires test-first order, and gives the exact focused and full-suite commands.

W19 pre-Build review round 4 returned **REVISE**:

- Spec required hide/destroy timer cleanup and exactly-one timer on show, but Task 5 omitted runtime lifecycle verification → Task 5 now specifies a repeatable Band 10 hide/resume observation, source regression assertions, and blocked/unverified disposition if the local simulator cannot perform it safely.
- Spec required ≥44×44dp clickable controls and ≥4.5:1 secondary contrast, but Task 5 omitted verification methods → Task 5 now requires regression assertions, emulator inspector/DPR-based runtime hit-bound evidence, and WCAG contrast computation from actual source color tokens.

The user authorized this revision and necessary independent review/fix iterations within this task's scope. This does not authorize unrelated work or system-permission changes.

**Next route:** W20 fresh independent pre-Build review, round 5/5.

W20 pre-Build review round 5 returned **REVISE**:

- Lifecycle runtime instructions lacked observable state evidence → Task 5 now requires timestamped Vela IDE inspector/watch snapshots of `state.price`, full `state.history`, and `timer`, with before-hide, immediate-resume, and timed cadence comparisons plus a repeated hide/resume.
- Contrast coverage did not enumerate foreground/background pairs → Task 5 now requires a selector-to-nearest-painted-background inventory covering every distinct rendered text pair, actual token ratios, and explicit ≥4.5:1 checks.

The user's continuing authorization covers necessary independent review/fix iterations within this task's existing Band 10 documentation scope. It does not authorize unrelated changes or system-permission changes.

W21 fresh independent pre-Build review returned **PASS_STANDARD** with no findings. It verified lifecycle observability, all-pair contrast coverage, Band 10-only scope, exact test commands, and geometry measurement criteria.

**Next route:** W22 Build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement task-by-task. Steps use checkboxes for tracking. No commits are authorized.

**Goal:** Build a local-only wearable FX simulation for Xiaomi Vela capsule bands.

**Architecture:** One native UX page binds a pure, deterministic JavaScript game model to simulated prices and one contextual position. Scrollable dp-sized controls and width-relative flex layout target Band 10; Band 9 is deferred.

**Tech Stack:** Xiaomi Vela JS Quick App UX/JS/CSS, official AIoT-IDE watch toolkit; Node built-in `node:test` and `node:assert/strict` for model tests.

**Spec:** `docs/superpowers/specs/2026-11-09-vela-fx-capsule-design.md`

## Global constraints

- Scope R1–R6 and all exact business/layout values in the spec; no real market/network/auth or copied source/artwork; original local icon is allowed.
- Band 10 212×520 is the only current delivery target; Band 9 192×490 is reference context only and deferred. `config.designWidth=212`, `minAPILevel=3`; dp is not design px.
- No persistence/background operation; no commits/pushes; preserve pre-existing user files and do not overwrite template collisions.
- Before Build, Tower must arrange a fresh independent spec/plan review; implementation begins only after review passes or findings are fixed.
- Tool installation may require approval under workspace rules; use existing tools first and explicitly report blockers. Do not claim tests/build/screenshots/device evidence without actually running them.

## Review focus and test owners

1. Hidden/resumed page must not accumulate tick timers → Task 3 lifecycle check.
2. Flat/short history or zero range must render without division by zero → Task 3 visual and chart tests.
3. Insufficient cash, repeated open/close and nonfinite inputs must leave state intact → Task 1 tests.
4. Liquidation boundary and overshoot must never create debt or settle twice → Task 1 tests.
5. Reset with an open position/cancel confirmation must not silently lose funds → Tasks 1 and 3 tests.

## File map and checkpoints

Historical setup note: the original implementation plan expected creation of `src/common/game.js`, `tests/game.test.cjs`, the official-template project files (`package.json`, `src/app.ux`, `src/manifest.json`, `src/pages/index/index.ux` and supporting build files), and original `src/common/icon.png`; `dist/` and `build/` are generated outputs only. That setup work is complete. The current configured project at `.` is used directly; do not create another project or generate a new template. The earlier “directory was empty … not a Git repository” statement describes the initial planning snapshot only and is not current workspace guidance. This plan's checkboxes are the handoff checkpoints; no git/ledger checkpoint is claimed.

### Task 1 — Deterministic game model (R3, R5)

**Files:** Create `src/common/game.js`, `tests/game.test.cjs`. **Prerequisite:** independent review PASS. **Interfaces:** CommonJS exports `newGame()`, `tick(state, randomValue)`, `open(state, direction)`, `close(state)`, `reset()`; each returns a new state or throws on invalid inputs; rejected valid-but-unavailable actions return the unchanged state. State: `{cash, price, history, position, notice}`; position null or `{direction, entry, margin, leverage}`. Caller owns lifecycle/timer, reset confirmation and display formatting. No DOM/API dependencies. Direction is `long` or `short`; randomValue is finite in [0,1].

- [x] Write Node tests first (`node:test`, strict assertions), including: fresh state cash 10000, price 1.09298, 16 initial history entries all equal; opening long deducts 500 and stores entry/leverage 20; repeat open/insufficient cash unchanged; opening short works; input NaN/out-of-range/direction rejected without mutation. Run `node --test tests/game.test.cjs`; observed expected missing-model failure.
- [x] Implement `newGame()` and `open` exactly as spec, with immutable state and cent cash. Tests passed after correcting two test expectation errors (insufficient state identity; settlement includes reserved margin return).
- [x] Add tests for ticks using injected 0, 0.5, 1 and clamps, 16-point ring; P/L on 1.09298→1.09398 is approximately +9.1493 long and −9.1493 short; close credits rounded margin plus P/L, rejects repeat close; liquidate at ≤−500 including overshoot without negative settlement; reset after open returns exact fresh state.
- [x] Implement `tick`, `close`, `reset`; exported `pnl(state)`; liquidation before rendering and notice retained until user action. Model tests pass.

### Task 2 — Vela project and package (R1, R2, R5)

**Historical completed setup:** The implementation used the already configured project at `.`; no new project or template was created. The files listed below were added to that project, preserving Task 1 files. This description is historical, not an instruction to create another project/template. **Prerequisite:** Task 1 model contract and passing tests. **Interface:** entry `index/index.ux` renders a minimal local page; manifest uses values in spec. **Deliverable:** valid debug RPK, if toolkit is available.

- [x] Checked Node/npm and installed toolchain; inspected the configured AIoT IDE project. Node v24.14.0/npm 11.9.0; local `aiot-toolkit` 2.0.5 is installed. No template was generated and no dependencies were installed for this validation.
- [x] Added manifest, app entry, UX page and original 192×192 icon. Manifest/layout validation is part of final verification. Official docs confirm `display.backgroundColor` is the UI background property; project uses API 3 and designWidth 212.
- [x] Built the native debug RPK with `npm run build` (AIoT toolkit 2.0.5); build succeeded and produced `dist/com.example.fxcapsule.debug.1.0.0.rpk` (16,252 bytes). RPK archive contents were inspected; no prior `dist/` or `build/` output existed before this build.

### Task 3 — Capsule screen and lifecycle (R2–R5)

**Files:** Modify `src/pages/index/index.ux`, possibly create `src/common/chart.js` and `tests/chart.test.cjs` if chart computation is separated. **Prerequisites:** Tasks 1–2; official docs for UX supported controls. **Interface:** calls model exports with state; displays `pnl(state)` formatted to cents; user actions `open`, `close`, `reset`, inline confirm/cancel; tick timer passes `Math.random()`.

- [x] Applied approved spec wireframe and delegated build authorization; implemented one-page native scroll list, wearable labels, stacked 44dp controls, inline reset, original local bar chart, safe margins and high-contrast palette. W4 set `.actions` to 124dp and `.position` to 108dp; W5 follow-up separates `.reset-confirm` at 124dp from `.reset-normal` at 64dp. Source-derived regression test enumerates interactive rows and checks child fit/slack at both target widths. No existing UI to replace.
- [x] Bound simulation and actions; one guarded 1.5s timer, show resumes, hide/destroy clear; reset confirm/cancel and unavailable actions report text.
- [x] Chart empty/one/flat/rising Node tests and source-derived all-interactive-row fit regression test pass, including reset confirmation content and controls. Band 10 simulator runtime verified long, short, and close actions; screen-hide/resume lifecycle runtime remains unverified.
- [x] Rebuilt with the discovered `npm run build` command; debug RPK is nonempty and all 11 deterministic/source tests pass. Source check confirms no `@system.fetch`, `@system.request`, network URLs or declared permissions are used by game runtime.

### Task 4 — Band 10 evidence and final handoff (R1–R6)

**Files:** existing product files; screenshots/logs in the implementation session's designated evidence location, not spec assets. **Prerequisites:** Tasks 1–3 built; official AIoT-IDE simulator with compatible API 3+ profile. **Deliverable:** actual evidence or explicit blockers.

- [x] Started the existing `xiaomi_band_10` virtual device with the installed AIoT IDE Vela Emulator extension 1.7.22 (SDK emulator 32.1.15.0; Vela image `vela-pre-4.0`). Runtime reported 212×520 and pill-shaped. Native display screenshots: `local-temporary-directory` (top content), `w13-band10-after-short-close.png` (available balance and both actions), `w13-band10-long.png` (long position and close), and `w13-band10-short-pnl.png` (short position, signed −$7.65 P/L, close). Both entry actions and the close action were exercised. Subsequent review found that the top screenshot clips the final “杠…” portion of the margin/leverage line; Task 5 owns the correction and fresh screenshot. The prior inventory found no Band 9 profile; Band 9 is now explicitly deferred/out of this delivery's acceptance scope.
- [x] Band 10 native simulator interaction **was run**: long, short, and close actions were exercised as documented above. This does not verify Band 9, hide/resume lifecycle behavior, or a physical device.
Band 9 runtime was not exercised; it is deferred/out of current acceptance, not passed and not a blocker. Hide/resume runtime remains unverified; physical-device verification was not attempted.
- [x] Previously ran `node --test tests/*.test.cjs` (11/11) and `npm run build` (success; debug RPK at `dist/com.example.fxcapsule.debug.1.0.0.rpk`). RPK archive inspected. No build or source test rerun was needed during simulator continuation.
- [x] R1 native debug build verified; R2 Band 10 native display evidence captured; R3 deterministic model tests and Band 10 long/short/close runtime pass; R4 current Band 10 screenshot exposes a margin/leverage text clipping defect, with geometry/text-fit correction pending in Task 5. Band 9 is deferred and not counted as passed or blocking acceptance. R5 source/model/icon inspected; R6 source tests, native build and Band 10 simulator preview verified. Screen-hide/resume lifecycle and physical-device verification remain unverified. Independent review must pass before Task 5 Build. No git commit, release signing or publication.

### Task 5 — Approved geometry and text-visibility follow-up (R2, R4, R6)

**Status:** Partially completed; source tests and build pass, but required simulator rendering and lifecycle runtime evidence are blocked. The current Band 10 top screenshot `local-temporary-directory` visibly clips the final “杠…” portion of the margin/leverage line. The approved visual source is `local-temporary-directory`, design references `10:204` and `10:363`; formal geometry and no-truncation criteria are in the spec's “Approved Figma geometry and visibility criteria”.

**W22 Build evidence (2026-11-10):** `tests/layout.test.cjs` was extended first and `node --test tests/layout.test.cjs` showed the expected regression (5 failing assertions against the prior source: missing approved card/chip/action/header geometry, control dimensions, painted surfaces/contrast, and 1500ms lifecycle assertion expression). After the UX correction, focused tests passed 6/6; `node --test tests/*.test.cjs` passed 16/16. `npm run build` succeeded with AIoT toolkit 2.0.5 (Node v24.14.0); readable nonempty RPK: `dist/com.example.fxcapsule.debug.1.0.0.rpk`, 16,500 bytes. Source assertions verify the text/value labels, full signed P/L formatter, centered header, card radius 20px, margin-chip radius 14px, actions 160×88px at x=26px, ≥44×44dp target minima, and start/stop interval wiring. These are source/test results, not simulator layout measurements.

**Correction:** the W22 source-token contrast report above used a hard-coded list and was incomplete; it omitted actual occurrences such as eyebrow text on balance/position cards and leverage on the position surface. It must not be treated as exhaustive. W24 replaces that list with a template-derived inventory and reports the actual distinct combinations below.

**W23 independent post-Build audit:** **REVISE**. Findings: the text test did not prove rendered glyph fit or assert wrapping; clickable hit-box checks covered only selected shared selectors and did not enumerate template controls; contrast used an incomplete hard-coded list rather than exhaustive text-class/nearest-painted-surface mapping.

**W24 focused fix evidence (2026-11-10):** Only `tests/layout.test.cjs` and this plan were changed; `src/pages/index/index.ux` was not changed. The source test now explicitly retains the template text pieces for margin, both leverage instances, P/L and entry, checks source declarations for no nowrap/ellipsis/clamp/hidden overflow and normal wrapping, and labels its limits: glyph fit still requires native Band 10 screenshots. Its click-target inventory parses every template element with `onclick`, resolves source CSS dimensions/minimums/padding and converts design px to dp at Band 10 DPR 2. The six controls—平仓、做多 · 买入、做空 · 卖出、重新开始、确认重置、取消—each resolve to 88×44dp. This is source CSS evidence only, not runtime hit-bound evidence.

The contrast test derives every rendered `<text>` and clickable `<input>` occurrence from the template, resolves effective source foreground declarations and the nearest ancestor/self painted background, and asserts exact coverage of 20 distinct class/surface pairs (unmapped or newly added pairs fail). WCAG sRGB source-token ratios: `eyebrow@page` #b8c0cc/#000000 11.45:1; `pair@page` #ffffff/#000000 21.00:1; `quote@page` #ffffff/#000000 21.00:1; `chart@page` #42d392/#000000 10.96:1; `eyebrow@balance-card` #b8c0cc/#11151b 9.98:1; `money@balance-card` #ffffff/#11151b 18.31:1; `margin-chip@margin-chip` #ffffff/#20242b 15.57:1; `eyebrow@position-card` #b8c0cc/#11151b 9.98:1; `leverage@position-card` #c0c7d2/#11151b 10.76:1; `pnl@position-card` #ffffff/#11151b 18.31:1; `detail@position-card` #c0c7d2/#11151b 10.76:1; `action@close` #ffffff/#087f5b 5.00:1; `leverage@page` #c0c7d2/#000000 12.34:1; `action@long` #ffffff/#087f5b 5.00:1; `action@short` #ffffff/#9f343f 6.91:1; `noticeText@notice` #ffd166/#000000 14.56:1; `reset@reset` #ffffff/#20242b 15.57:1; `detail@page` #c0c7d2/#000000 12.34:1; `action@confirm` #ffffff/#087f5b 5.00:1; `footnoteText@page` #b8c0cc/#000000 11.45:1. All derived pairs meet 4.5:1.

W24 TDD: first focused run after strengthening failed as intended (5/6 passed, 1 failed at the exhaustive pair inventory; it reported missing/unexpected mappings including the formerly omitted card pairs). After refining only the parser/mapping, `node --test tests/layout.test.cjs` passed 6/6; `node --test tests/*.test.cjs` passed 16/16. These tests are source-derived safeguards, not proof of rendered glyph fit, runtime geometry, runtime hit bounds, or lifecycle behavior. Required post-fix native captures, rendered geometry, runtime hit-bound evidence, and lifecycle inspector/watch evidence remain **blocked/unverified**. Existing isolated IDE PID 52752 / CDP port 9223 cleanup limitation remains known and was not retried; PID 63029 remains protected.

Simulator attempt: the existing `xiaomi_band_10` profile (pill-shaped, pre-4.0 image) was launched from the installed local emulator SDK and appeared at ADB as `emulator-5554` (`Emulator-Vela`, runtime reports 12.0.0). `aiot getConnectedDevices` confirmed the connection, but `aiot start` prompted “there is only one emulator, need to Run?” and, after accepting, returned `Start run by :xiaomi_band_10` followed by `this emulator is unavailable, please create a new emulator.` There is no deployed app/rendering; thus no fresh 212×520 top/controls/bottom captures, visual glyph/geometry measurements, or runtime state watch snapshots were obtained. Runtime hit areas and hide/resume cadence remain **blocked/unverified**; source lifecycle assertions do not substitute for the required inspector evidence. No physical watch or Band 9 was used.

**W22 continuation root-cause comparison:** The failed W22 path started the SDK emulator executable directly, then used `aiot start`; it supplied ADB visibility but not the IDE extension's manager-owned Vela runtime registration. Installed extension 1.7.22 exposes its launch flow as a webview `startEmulator` event which calls `Se.startVvd(e, true)`; that flow records the running VVD and delegates to `vvdManager.startVvd` with `origin: IDE`, callbacks and Vela agent/gRPC setup. W13 reports this extension path successfully started the same profile (Android Emulator 32.1.15.0, `vela-pre-4.0`). On continuation, the profile `.ini`/`.vvd`, skin, referenced pre-4.0 image and emulator executable were all present; the executable reports 32.1.15.0. ADB was empty before this diagnostic and no emulator process was running. **Hypothesis:** the prior CLI “unavailable” is a manager/IDE-runtime registration mismatch rather than a missing profile or SDK. For a focused test, a second AIoT IDE process (PID 52752) was launched with fresh user data under the approved temp directory, installed extensions directory, and CDP 9223; PID 63029 was untouched. Agent-browser 0.41.2 connected through the local absolute Node entrypoint. The installed Vela Emulator extension activated and its isolated IDE logs registered `aiot-emulator` and `aiot-sdkmanager` views, but the exposed UI remained at Welcome/Settings and did not expose an actionable manager view or `startEmulator` event. Per the one-attempt limit, no other launcher was tried; no simulator was started, no RPK deployed, and no new Band10 screenshots or lifecycle snapshots were produced. The agent-browser session is closed and ADB is empty. Cleanup is **incomplete**: Meta+Q, CDP `Browser.close`, `window.close()` and SIGTERM to isolated PID 52752 did not terminate it; CDP 9223 remained listening at the last check. PID 63029 and profile files remained unchanged. Do not use force-kill or affect PID 63029; request a safe cleanup action if the isolated process remains. Runtime layout, hit bounds and hide/resume evidence therefore remain blocked/unverified.

**Owner/dependency:** W21 fresh independent pre-Build review returned PASS_STANDARD and routed to W22 Build. Build depends on that review PASS and the existing Task 1–3 implementation; this gate passed.

**Files:** Build owner may modify `src/pages/index/index.ux` and `tests/layout.test.cjs`; no unrelated product changes. This W15 revision itself changes only the spec and plan.

**Acceptance and test method:**

1. In `tests/layout.test.cjs`, first add/update regression tests proving the margin/leverage text and full signed P/L are visible without clipping, ellipsis, or truncation; assert wrapping/splitting without reducing text below 12dp. Also assert every clickable control's source/layout bounds are ≥44×44dp; enumerate every distinct rendered text foreground/background pair using actual source tokens/selectors—primary and secondary text on page background, balance/position cards, margin chip, notice/reset surfaces, each long/short/close/confirm/cancel label on its actual action fill, plus any other distinct pair discovered—and map each selector to its nearest painted background (do not assume black). Compute and record each pair's WCAG sRGB relative-luminance ratio (`c_lin=c/12.92` when `c≤0.04045`, otherwise `((c+0.055)/1.055)^2.4`; `L=0.2126R+0.7152G+0.0722B`; contrast `(L_lighter+0.05)/(L_darker+0.05)`) to ≥2 decimals; require ≥4.5:1 for secondary and normal-size/action text pairs. Inspect lifecycle source wiring for `onShow→startTicks`, hide/destroy→`stopTicks`, the non-null start guard, and clear+null behavior. **TDD order:** write/update these failing tests before the UX fix, run `node --test tests/layout.test.cjs` to establish the regression, implement the fix, rerun that command, then run `node --test tests/*.test.cjs`.
2. In the same `tests/layout.test.cjs`, add/update Band 10 geometry assertions for the centered header, r=20 balance/open-position cards, r=14 margin chip, and r=22 long/short/close actions; these Figma values are CSS design px in Band 10's 212×520 frame. Assert actions at 160×88 design/physical px on Band 10, centered x=26px (≈80×44dp), with every clickable control ≥44dp high and wide. Test geometry with layout/source assertions and runtime evidence below; do not imply Band 9 acceptance.
3. In `src/pages/index/index.ux`, make the narrowest layout/text-fit correction needed to satisfy the approved geometry and visibility contract; retain the existing simulation content/order and full signed P/L.
4. After the focused and full test commands above pass, run `npm run build`; record actual outputs and generated RPK path.
5. Capture and inspect fresh Band 10 212×520 simulator screenshots of all three states—top, controls, and bottom. Use an unscaled native framebuffer PNG at exactly 212×520 and verify the saved file dimensions; do not use a scaled IDE-window screenshot. Measure visible card/action fill or border pixel edges for action bounding boxes and center inset plus card, margin-chip, and action corner radii; alternatively use the simulator's actual layout inspector and confirm the geometry against the screenshot. Accept within ±2 physical px of actions x=26, width=160, height=88; balance/position card radius 20; margin-chip radius 14; action radius 22; and header centered within ±2px. Inspect every text line in these captures for complete glyphs, full signed P/L, and no clipping. Record tool/version, file dimensions, measured bounds/radii, and text-fit result. Existing Band 10 action interaction evidence remains valid; it need not be repeated solely for this visual correction unless the build changes interactions.
6. Runtime hit-area evidence: in the Band 10 emulator, use the layout/accessibility inspector to read actual clickable-node bounds in dp. If only framebuffer evidence is available, measure the unscaled 212×520 capture and convert physical bounds using emulator-reported DPR (Band 10's 212px/106dp = DPR 2); verify every clickable target is ≥44dp in both dimensions. Record inspected nodes and dimensions. For contrast, enumerate every distinct rendered text foreground/background pair from actual source tokens/selectors, map each to the nearest painted background (including page, balance/position cards, margin chip, notice/reset surfaces, and text labels on long/short/close/confirm/cancel fills, plus any other distinct pair), compute each WCAG ratio with step 1's formula, and record pair name, actual tokens, and ratio to ≥2 decimals; require ≥4.5:1 for secondary and normal-size/action text pairs.
7. Runtime lifecycle: in the Band 10 Vela IDE runtime inspector/watch, observe `state.price`, the full `state.history` contents, and `timer`; take timestamped snapshots. Record normal foreground values, then capture a pre-hide snapshot; background/hide for ≥3 seconds; resume and immediately snapshot before the next ~1.5-second tick—the price and full history must be unchanged, proving no hidden update. Then sample at approximately 1-second intervals for ≥6 seconds; require exactly one history advance per ~1.5-second cadence, no bursts/multiple advances, and `timer` non-null exactly once after show. Repeat the hide/resume once. Capture lifecycle event/interval counters if exposed. Source regression must check `onShow→startTicks`, hide/destroy→`stopTicks`, the non-null start guard, and clear+null behavior. If runtime inspector cannot expose page state or the simulator cannot perform this safely, record lifecycle runtime blocked/unverified; do not infer from screenshots or silently pass.
8. Band 9 is deferred/out of scope for this delivery. Do not spend time configuring or testing it; keep it explicitly unverified and do not report it passed or as a blocker. Physical-device verification also remains unverified.

**Evidence limits:** Only Band 10 simulator evidence is in current acceptance. Band 9 is deferred/out of scope, unverified, and neither passed nor a blocker. Hide/resume runtime and physical-device behavior remain unverified unless separately tested; do not claim either as passing based on this follow-up.

### W25 post-build independent two-pass re-audit — BLOCKED

W25 returned **BLOCKED** (not PASS_STANDARD). This closeout records the audit result; it does not claim task completion.

- **W24 verification confirmed:** `tests/layout.test.cjs` derives 20 text-class/painted-surface pairs from the template; every source-token WCAG contrast ratio is at least 4.5:1. All six actual template `onclick` controls resolve from source CSS declarations to 88×44dp at Band 10 DPR 2. The focused layout suite and full suite passed. The tests explicitly retain their source-level limits. W24 changed only tests and this plan, not product source.
- **W25 verification:** independently ran `node --test tests/*.test.cjs`, which passed 16/16. Checked existing `dist/com.example.fxcapsule.debug.1.0.0.rpk` (16,500 bytes); `unzip -t` passed. No fresh build was run during the audit. The RPK predates W24's test-only edits; because W24 changed no product source, no new runtime artifact was generated.
- **R1 — build: met/partial.** A valid existing debug RPK is present and its archive integrity passed `unzip -t`; there was no fresh build in W25, so record this as the existing artifact, not a fresh W25 build.
- **R2 — rendered layout/text fit: partial, runtime unverified.** No post-fix native Band 10 212×520 screenshot, rendered card/action geometry, or glyph-fit measurement exists. The old W13 top screenshot predates the fix and visibly clips margin/leverage text.
- **R3 — model/lifecycle: partial; lifecycle runtime blocked.** The full source test suite passed, but no Band 10 hide/resume inspector evidence for `state.price`, full `state.history`, and `timer` was obtained. Static source checks do not replace runtime observation.
- **R4 — contrast/hit targets: source evidence present; runtime unverified.** W24's exhaustive template-derived source contrast inventory passes, and all six source-declared control dimensions resolve to 88×44dp. No runtime hit-node bounds or rendered Band 10 evidence was obtained.
- **R5 — source-level met.** W25's full 16-test suite passed; the audit found no new source-level failure. This is not a claim of physical-device verification.
- **R6 — partial.** Tests and existing RPK integrity passed, but required fresh Band 10 rendering, runtime hit bounds, and lifecycle inspector evidence remain outstanding.
- **Simulator/cleanup block:** In W25, `aiot start` reported “this emulator is unavailable, please create a new emulator”; the isolated extension-loaded IDE exposed no usable manager view. No new simulator was created and no cleanup attempt was made in W25. Isolated IDE PID 52752 / CDP port 9223 remained after Meta+Q, `Browser.close`/`window.close`, SIGTERM, and one SIGINT; no force kill was used. PID 63029 was untouched and ADB was empty. Any normal-quit cleanup now requires manual action; do not signal or kill either process in this closeout.
- **Scope:** Band 10 only. Band 9 remains deferred/out of scope, not passed and not blocking. Physical-device verification remains out of scope/unverified.
- **Minimal recovery condition:** Obtain a safely operable, configured Band 10 Vela emulator path and have PID 52752 / port 9223 closed normally. Then capture fresh native top/controls/bottom screens at 212×520; record measured geometry and text fit, actual clickable-node bounds, and inspector hide/resume snapshots for `state.price`, full `state.history`, and `timer`. Until that evidence exists, retain **BLOCKED** and make no completion claim.
