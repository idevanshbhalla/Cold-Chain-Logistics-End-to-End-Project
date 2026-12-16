# Design system: Reefer Data Plate

The UI for Cold-Chain Logistics, recorded from the built app (`frontend/src`). Operate mode: a dispatcher's working tool, dark-first, with a light theme.

## Idea

Every record reads like a reefer container's stamped data plate: fixed engraved fields, figures in stencil-white, and one verdict line per SOP rule. Regions of the screen are divided by 1px seams, not shadows or rounded card stacks.

## Colour (CSS variables in `src/index.css`, mapped to Tailwind tokens)

| Token | Dark | Light | Job |
|---|---|---|---|
| `ground` | #14171a | #e9ecee | Page background (graphite container steel) |
| `panel` | #1a1e22 | #f7f8f9 | Panel surface |
| `raised` | #21262b | #ffffff | Table headers, inputs, footers |
| `hover` | #262c32 | #eef1f3 | Hover rows and buttons |
| `seam` / `seam-strong` | #2b3138 / #3a424a | #d3d9dd / #b9c1c7 | 1px dividers; strong seams frame data plates |
| `ink` / `ink-2` / `ink-3` | #e6eaed / #aab3bb / #8a949d | #15191c / #47515a / #5c6670 | Primary, secondary and label text |
| `accent` | #3cc6d8 | #0a7584 | Selection, the active nav item, primary action. Never decoration |
| `crit` | #ef5a5f | #c4282e | §1 breach, §3 Tier 2, High Risk, failures |
| `warn` | #e6a83f | #925c00 | §2 divert, Moderate Risk, below-range temperature |
| `ok` | #46bd91 | #16714f | Within range, Low Risk, healthy services |

Each status colour has a `-soft` variant (10–14% alpha) used as the fill behind stamps. Red, amber and green appear only on statuses and SOP verdicts.

## Type

- **Geist Variable** (self-hosted via @fontsource) for all UI text. Body 14px; tables 13px.
- **Geist Mono Variable** with tabular numerals (`.fig`) for every measured value: temperatures, probabilities, timestamps, durations, counts.
- `.plate-label`: 11px, weight 500, tracking 0.08em, uppercase, `ink-3`. Used for engraved field labels and table headers.
- `.panel-title`: 12px, weight 600, tracking 0.09em, uppercase.
- There is no display face; the page heading is 15px semibold in the top bar.

## Components

- **Panel**: a bordered region with a 40px header (title, muted meta that hides below `md`, and actions on the right) and no shadow.
- **Field**: a plate cell, label above a mono value with an optional sub-line. Laid out in `.seam-grid`, a 1px gap over the seam colour.
- **Stamp**: square bordered status mark in uppercase 11px, with tone crit/warn/ok/accent/muted. Used for risk class, SOP rules and run status.
- **DataPlate**: the signature component. A 3×3 field grid, then three verdict rows (§1 temperature, §2 congestion, §3 escalation) computed from SOP v2.4 thresholds, then "Analyze with AI" and "Mark reviewed". It enters by revealing top to bottom (a 220ms clip-path animation).
- **RecordTable**: a sticky `raised` header with sortable buttons (`aria-sort`). A guide-words strip above it names the first and last timestamps in view. Reviewed records show a check and muted text. Pagination sits below.
- **Buttons**: 2px radius. `primary` is filled accent; `secondary` is raised with a strong seam; `ghost`; `danger` is outlined crit. Heights 28/32/40px.
- Inputs and selects are native controls styled to raised/seam-strong. Segmented controls use `radiogroup`.
- Charts (Recharts) use the CSS variables directly. The SOP 0–4 °C band is an `ok` tint, and the 4 °C threshold is a dashed `crit` line.
- Maps (Leaflet/OSM) are dark-filtered tiles with circle markers coloured by risk. Each cluster ring's colour shows its share of High Risk records.

## Layout

- App shell: a 232px left rail (collapses to 56px, and auto-collapses below 1024px when no preference is saved), a 48px top bar holding live connection dots, and a filter bar under it on the data pages.
- Content padding is 12px (16px from `md`), with a 12px gap between panels.
- Two-column work areas (table plus plate) apply from `xl`; below that everything stacks in one column (`grid-cols-1`, `minmax(0,1fr)`).

## Motion

- 150–200ms colour transitions on interactive elements.
- One authored motion: the data plate's reveal.
- A streaming phase indicator in the copilot.
- `prefers-reduced-motion` disables animation.

## Browser surfaces

Text selection uses accent on accent-ink. The caret is accent, focus rings are a 2px accent outline, thin scrollbars use `seam-strong`, and date-picker icons are inverted in dark mode.
