# Redesign round 3 (approved by the owner, 10 Dec 2026)

Mockups for the marketing site and Settings. Same design system as rounds 1–2
(`docs/redesign/round-1/DesignSystem.dc.html`). Open in a browser for layout reference;
`/_blob/...` image paths are the Text2Task logo from the design canvas (use the app's own logo asset).

| File | Screen |
|---|---|
| `Home.dc.html` | 11 · Homepage |
| `Pricing.dc.html` | 12 · Pricing page |
| `SettingsAccount.dc.html` | 13a · Settings: Account (editable business name, Danger zone) |
| `SettingsBilling.dc.html` | 13b · Settings: Plan & billing (Pro, paying) |
| `SettingsStates.dc.html` | 13c · Plan card + sidebar meter, every state |

Notes:
- Testimonial text in `Home.dc.html` is a bracketed placeholder: render the real approved quotes
  from `public_customer_stories`; never invent quotes.
- Dates are examples. Show only dates the system actually knows (no invented renewal dates).
- Settings replaces the old Account center (`/dashboard/profile`) and absorbs `/dashboard/billing`
  (keep old URLs as redirects).
