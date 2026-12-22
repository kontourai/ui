---
status: current
subject: Status tones as text
decided: 2026-12-22
evidence:
  - kind: doc
    ref: DESIGN.md
  - kind: doc
    ref: docs/consumer-guide.md
  - kind: adr
    ref: docs/adr/0001-console-kit-token-contract.md
---

# Status tones as text

## Decision

`--k-positive`, `--k-caution`, `--k-negative`, and `--k-active` are readable as
normal text on their own `--k-*-soft` fill, over `--k-bg`, `--k-panel`, and
`--k-panel-raised`, in every theme and mode. Eight light-mode values are darker
to meet that: four in `tokens/tokens.css` and four in Console's light block in
`tokens/themes.css`. Dark values and the 14% fills are unchanged.

## Rationale

DESIGN.md describes the soft fills as sitting behind status text, and products
use them that way. The contrast check rated a tone against the page as a mark
(3:1) and as a filled background, but never as text on its own fill. In light
mode those labels measured as low as 3.57:1.

A lighter fill could not solve it. The default green measured 4.37:1 on
`--k-bg` with no fill at all, so the tone itself had to change.

Darkening each tone on its own would have brought amber and red much closer
together under deuteranopia (0.062 to 0.028 apart in OKLab), and Console's
green and teal together under tritanopia. The values were instead chosen to
pass contrast and keep the four tones apart. The default blue keeps the hue it
had: an indigo passed the same checks but no longer read as the same blue. For
the default palette the search also kept them apart from a teal (`#0e7c64`) and
a violet (`#7c3aed`) accent. The closest default pair is 0.048 apart, up from
0.013, under normal vision, protanopia, deuteranopia, and tritanopia. The
closest Console pair is 0.027 apart, up from 0.025.

## Boundary

- `npm run check:contrast` composites each fill over each surface and enforces
  4.5:1. The color-blindness separation was measured for this decision and is
  not enforced.
- Color is never the only cue: DESIGN.md still requires a label or glyph.
- Trust states have their own inks and fills and did not change.
