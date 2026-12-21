# Design System — Vercel × Obsidian

EDMS Saraban uses a refined, monochrome-first **Vercel × Obsidian Design System** built on CSS custom properties in `src/index.css` and reusable React primitives in `src/components/ui/index.tsx`. Official Thai government print typography (`TH Sarabun New` / `TH SarabunPSK`) is strictly preserved for A4 previews and printed correspondence.

---

## 1. Color Tokens

### Light Mode (`:root`)
| Token | Value | Usage |
|---|---|---|
| `--bg-base` | `#FFFFFF` | Primary canvas & main workspace |
| `--bg-secondary` | `#FAFAFA` | Sidebar & muted structural panels |
| `--bg-surface` / `--bg-card` | `#FFFFFF` | Cards, tables, dialogs |
| `--bg-elevated` | `#F5F5F5` | Hover states, subtle fills |
| `--text-primary` | `#171717` | Primary headings & body text |
| `--text-secondary` | `#737373` | Supporting labels & metadata |
| `--border-light` | `#E5E5E5` | 1px hairline borders |
| `--primary-color` | `#171717` | Primary monochrome button fill |

### Dark Mode (`.dark` — Obsidian)
| Token | Value | Usage |
|---|---|---|
| `--bg-base` | `#09090B` | Deep obsidian canvas |
| `--bg-secondary` | `#0F0F12` | Sidebar & structural chrome |
| `--bg-surface` / `--bg-card` | `#111113` | Flat elevated cards |
| `--bg-elevated` | `#18181B` | Hover surfaces & popovers |
| `--text-primary` | `#FAFAFA` | Crisp primary copy |
| `--text-secondary` | `#A1A1AA` | Muted metadata & icons |
| `--border-light` | `#27272A` | Crisp 1px hairline borders |
| `--primary-color` | `#FAFAFA` | High-contrast monochrome action |

---

## 2. Typography & Numeric Precision
- **UI Typography**: Clean sans-serif stack (`Inter`, `IBM Plex Sans Thai`, `Sarabun`, system-ui).
- **Tabular Numerals**: All KPI metrics, document counts, timestamps, and table numbers use `font-mono tabular-nums` (`.tabular-nums`) for vertical alignment.
- **Official Correspondence Print**: `@media print` and A4 preview components retain `'TH Sarabun New'`, `'TH SarabunPSK'`, and exact 15–16pt Thai government formatting rules.

---

## 3. Shared UI Primitives (`src/components/ui/index.tsx`)
Standard reusable primitives created for incremental adoption across all views:
- `Button` — monochrome primary, subtle secondary, ghost, and destructive variants
- `Card` — flat 1px bordered container (`--bg-card` + `--border-light`)
- `KpiCard` — minimal executive metric card with tabular numeric display
- `SectionHeader` — crisp title, subtitle, and right-aligned action slot
- `Input` / `Select` — hairline inputs with accessible `:focus-visible` outlines
- `EmptyState` — calm zero-data state
- `Skeleton` — subtle flat loading placeholder
- `ModalShell` — consistent overlay and dialog container
- `DataTable`, `Th`, `Td` — scannable enterprise data table primitives

---

## 4. Accessibility & Motion Principles
- Clear `:focus-visible` outline rings across interactive controls.
- `@media (prefers-reduced-motion: reduce)` honored globally.
- Removed decorative blur orbs, bouncing/pulsing KPI badges, and competing rainbow gradients from `Login.tsx`, `Dashboard.tsx`, and `Overview.tsx`.
- Fixed layout geometry: Sidebar `260px` expanded / `72px` collapsed; Topbar `64px` with contextual breadcrumb and clean theme toggle.
