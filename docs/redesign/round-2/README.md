# Text2Task redesign — Round 2 (approved 2026-12-02)

Approved design mockups, part 2. Same tokens and rules as `../round-1/README.md` (read that first).
Source canvas (owner only): https://claude.ai/artifact/7HwzexYAYVksvqxeqfgzg4

| File | Screen |
|---|---|
| `Board.dc.html` | Projects: Kanban board (Not started / In progress / Waiting on client / Done) |
| `Extract.dc.html` | New request: empty state (one box for text + screenshot, "Try a sample message") |
| `ExtractLoading.dc.html` | New request: extracting (real steps, Cancel; loading only in the running card) |
| `ExtractReview.dc.html` | Review before saving (unique project name with client, summary sentence, deadline flagged "please check" with source text, existing-client notice, always-visible Save panel) |
| `ClientUpdate.dc.html` | Client update: review dialog (each change = type tag + quote from the message + checkbox; deadline shown as old → new) |
| `ClientUpdateDone.dc.html` | Client update: saved (summary, Undo, offer to notify the client) |
| `Files.dc.html` | Files & links dialog (one drop zone, "Shared with client" tag, actions in "⋯") |
| `Share.dc.html` | Share: choose what the client sees + live preview (Budget off by default) |
| `ShareManage.dc.html` | Share: link ready (Copy / WhatsApp / Email / Preview; Pause, Replace, Revoke collapsed under "Link security") |
| `ClientPage.dc.html` | Public client page `/share/...` (freelancer name, correct status, reply box, "Try Text2Task free" footer) |
| `Calendar.dc.html` | Calendar month view (deadlines colored by urgency, legend, no huge empty space) |

Dialogs: white, 14px radius, shadow `0 24px 64px rgba(4,24,53,.25)`, backdrop `rgba(4,24,53,.45)`.

New capabilities these screens assume (check the code before building; build or drop them explicitly):
- "Undo" after applying a client update.
- "Last viewed" time for a client link.
- Uncheck a task in Review to leave it out; "Add a change manually" in Client update.
