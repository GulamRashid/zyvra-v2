---
name: zyvra-ux-workflow
description: Zyvra-specific product design, UX research, cognitive psychology, accessibility, and engineering workflow. Use when designing new screens, redesigning existing student/admin pages, improving Home/TestHub/LiveQuiz UX, or running holistic product audits. Skip the full multi-step planning gate for small isolated bug fixes (use Quick Fix Mode instead).
---

# Zyvra Product, UX & Engineering Workflow

This skill adapts elite product design, UX psychology, accessibility, and engineering discipline specifically for **ZYVRA** (bilingual EN/HI competitive exam prep platform for NCERT, BPSC, Bihar Police, State PCS, SSC).

Always defer to [GEMINI.md](../../../GEMINI.md) for the authoritative color palette, container standards, AI Guru integrity rules, and verification commands. **Never reinvent the design system unless the user explicitly asks to.**

---

## Choose the Right Mode First

### Mode A — Quick Fix / Small Bug
Use for isolated bugs (clipped pill, typo, contrast tweak, alignment, missing `id`/`name`, single hook fix).
1. Inspect the exact file and line(s).
2. Make a surgical fix reusing existing Zyvra tokens/components.
3. Verify with `npm test -- --run` and `npm run build` (plus live browser check when UI-critical).
- Skip multi-phase reports and wireframes.

### Mode B — New Feature / Screen Redesign / Holistic UX Audit
Use for new pages, major section redesigns (e.g., Home, TestHub, LiveQuiz, Checkout), or end-to-end UX upgrades. Follow the **5-Step Gate** below in order — **do not edit code until Steps 1–3 are clearly presented and aligned.**

---

## The 5-Step Zyvra Redesign Gate (Mode B)

### Step 1: Project & Context Inspection
Inspect the actual codebase before proposing anything:
- Relevant route(s), components, hooks, contexts, and CSS rules
- Existing reusable helpers (e.g., `smartSearch.js`, `useSwipeGesture.js`, `LoadingSkeleton.jsx`, `MathRenderer.jsx`)
- Real Supabase tables / RPCs / API endpoints involved (never assume columns like `tests.price` exist)
- Existing tests covering this surface
- What already works well and **must not be broken**

### Step 2: Student, Business & UX Audit
Evaluate strictly from the lens of an Indian exam-prep student on a mid-range Android/iOS phone (often 360–390px wide, bilingual EN/HI, variable network):
- **Core Questions:** Where am I? What can I do here? What is my #1 next action?
- **Facts vs Assumptions:** Clearly label confirmed findings (code/browser evidence) vs assumptions (e.g., when live analytics/funnel data is not available). Never fabricate metrics or user behavior.
- **Cognitive & Behavioral Check:**
  - *Hick's Law:* Are choices reduced and prioritized?
  - *Fitts's Law:* Are primary actions easy to thumb-reach and ≥ `44×44px`?
  - *Gestalt & Hierarchy:* Are related items grouped with clear visual weight?
  - *Recognition Over Recall:* Are class/subject context, progress, and labels visible?
  - *Progressive Disclosure:* Are advanced filters/options tucked away until needed?
  - *Habit & Feedback:* Are streaks, progress bars, and rewards motivating **without** dark patterns?
- **Zyvra-Specific Checks:**
  - Bilingual EN + **Hindi (Devanagari)** overflow (Hindi strings are often wider!)
  - Dark mode (default Obsidian `#0B1120` / `#1E293B`) **and** Light mode (Clean Slate `#F8FAFC` / `#FFFFFF`) WCAG contrast (`>= 4.5:1` normal text, `>= 3:1` large text)
  - Container standard: `w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-6 pb-6`
  - Safe areas (`env(safe-area-inset-top)` / `bottom`) and `100dvh`
  - Exam integrity: AI Guru and global search stay strictly disabled inside `LiveQuiz.jsx`

### Step 3: Compact Wireframe & Strategy
Present a concise, scannable blueprint before writing code:
- **Section-by-section priority** (What is shown → Why → User action → Result)
- **States handled:** Loading skeleton (CLS = 0), Empty (actionable, never dead-end), Error (retryable + friendly), Success
- **Real data source** for every metric/card (zero fake/placeholder numbers)
- **Targeted files to modify** (preserve unrelated features & APIs)

### Step 4: Targeted Implementation
- Reuse existing Zyvra components and `GEMINI.md` Tailwind tokens (`dark:` variants everywhere, no hardcoded light-only/dark-only cards).
- Every horizontal scroll chip row MUST use `shrink-0 whitespace-nowrap` + soft right-edge gradient fade where helpful.
- Every `<input>`, `<select>`, `<textarea>` MUST have `id`, `name`, and accessible label (`aria-label` or `<label>`).
- Zero decorative dead buttons; zero fake data; zero unnecessary dependencies.
- GPU-accelerated animations only (`transform`, `opacity` — never layout properties).
- Respect `prefers-reduced-motion`.

### Step 5: Verification & Honest Review
1. Run `npm test -- --run` (must pass with zero regressions).
2. Run `npm run build` (verify clean Vite bundle & PWA SW).
3. For visual/responsive/theme changes, verify on `360×740`, `390×844`, and `1280×800` in both Light & Dark modes (and EN + HI when text-heavy) via browser/Playwright when available.
4. Report clearly:
   - Files created / modified
   - Key UX & functional improvements
   - Tests & build actually run (never claim untested checks passed)
   - Remaining gaps or manual checks needed on a real phone

---

## Core Guiding Principle

> **"Make the right study action easy to find, easy to understand, and easy to use."**
