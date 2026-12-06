# Text2Task redesign — Round 1 (approved 2026-12-02)

These files are the **approved design mockups** for the Text2Task app redesign.
They are reference material for implementation, not production code.

- Source canvas (owner only): https://claude.ai/artifact/7HwzexYAYVksvqxeqfgzg4
- Each `*.dc.html` file is one screen. Open it as text: the markup uses inline styles,
  so every color, size, spacing and radius is readable directly.
- `/_blob/...` image URLs point to the logo inside the canvas; in the app use `public/text2task-logo.png`.
- `{{...}}`, `<x-dc>`, `<helmet>` and the `data-dc-script` block are mockup-tool syntax. Ignore them.

| File | Screen |
|---|---|
| `DesignSystem.dc.html` | Tokens and components: colors, type, buttons, status, deadline and AI labels, fields, cards |
| `Main.dc.html` | **Today** (replaces the current Dashboard) |
| `Projects.dc.html` | **Projects** list (replaces "Task CRM") |
| `Project.dc.html` | **Open project** |

## Design tokens

| Token | Value | Use |
|---|---|---|
| brand | `#0071FD` | primary buttons, active nav, links |
| brand-hover | `#005FE0` | |
| brand-soft / brand-on-soft | `#EAF3FF` / `#0059D1` | active nav background / text |
| ai | `#5A3BF3` | AI and client-message accents only |
| ai-soft / ai-on-soft | `#F0EDFF` / `#4A2FD6` | |
| ink | `#041835` | primary text (logo wordmark color) |
| text-2 | `#3B4A63` | secondary text |
| text-3 | `#5F6C84` | meta text |
| bg | `#F7F8FB` | page background |
| surface | `#FFFFFF` | cards |
| border | `#E4E8F0` | card borders, inputs |
| divider | `#EEF1F6` | row dividers, progress track |
| danger / on-soft / soft | `#D92D20` / `#B42318` / `#FEF1F0` | overdue |
| warning / on-soft / soft | `#E08A00` / `#8A4B00` / `#FFF4E0` | due soon, waiting on client |
| success / on-soft / soft | `#12A150` / `#087443` / `#EAF7EF` | done |
| neutral-status | `#8A94A6` | not started |

Fonts: **DM Sans** for headings (28 page title, 16 section, 700), **Inter** for text (14 body, 13 meta, 12 labels).
Cards: white, 1px border, 10px radius, no shadow. Buttons: 36px high, 8px radius.

## Rules
1. Deadlines show relative time first, colored by urgency ("3 days overdue", "Due today", "In 2 days · Fri").
2. Values are displayed as text and badges, not always-open form fields. Edit on click.
3. One primary (blue) button per screen.
4. No number repeated in several places.
5. Must work at 1280px without horizontal overflow or truncated dates.
6. No marketing footer inside the logged-in app.
7. Destructive actions (Revoke, Rotate, Delete, Archive) go in a "⋯" menu or a separate danger area.
8. Hebrew / RTL names render correctly (`dir="auto"`).
9. No ALL-CAPS labels; no negative letter-spacing on small text.
10. Naming: Today · Projects · Client updates · Calendar. A Project belongs to a Client and has Tasks.
