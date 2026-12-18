---
status: current
subject: Motion tokens and primitive motion
decided: 2026-12-17
evidence:
  - kind: doc
    ref: DESIGN.md
  - kind: doc
    ref: docs/consumer-guide.md
  - kind: adr
    ref: docs/adr/0001-console-kit-token-contract.md
---

# Motion tokens and primitive motion

## Decision

The token layer ships a motion scale of roles. `--k-ease` and `--k-dur` keep
their names and values; `--k-ease-in`, `--k-ease-in-out`,
`--k-ease-emphasized`, `--k-dur-fast`, and `--k-dur-slow` sit beside them.
DESIGN.md's Motion section names each role; the values live in
`tokens/tokens.css`.

Reduced motion collapses every duration token to `0.01ms`, and nothing else.
Two rules in `tokens/tokens.css` carry it: `:root` inside
`@media (prefers-reduced-motion: reduce)`, and `[data-motion="reduce"]`, the
consumer contract for a product's own Reduced choice (set on the document root;
on another element it scopes to that subtree). Durations are declared nowhere
else, so no theme or mode scope can undo the collapse. The kit adds no global
animation or transition reset; a product owns that policy.

The overlay primitives move: `Dialog` and its backdrop enter and exit, the
`Popover` panel and `Toast` enter, `Tooltip` fades both ways, and
`k-toast-host` fades a dismissed toast out before removing it. They animate
opacity and transforms only, time every step with a duration token, and never
delay the behavior a user or assistive technology relies on: focus, the close
and dismiss events, and inertness take effect at once.

## Rationale

Station, the main adopter, maps its own motion tokens onto the kit and offers
an in-app Reduced choice through `data-motion="reduce"`; the kit's tokens and
primitives now follow the same switch without the adopter restyling them. A
near-zero step rather than zero keeps `transitionend` and animation promises
settling, so code that waits on them cannot hang. Opacity and transforms run
on the compositor; layout, shadow, and filter transitions repaint or reflow on
every frame.

## Boundary

- The roles and the reduced-motion contract were adopted as proposed. The exact
  values stay OPEN in DESIGN.md: the owner may retune any value without
  renaming a role.
- `npm run check:tokens` enforces the contract: the original pair's values,
  every role's presence, the collapse in both scopes, durations only at
  `:root`, and, in `react/styles.css`, transitions that name compositor or color
  properties and read `--k-dur*` tokens. Infinite activity loops (spinner,
  skeleton) keep literal periods.
- A popover and a React toast close without an exit: React unmounts them, and
  delaying the unmount would delay the close. The elements match.
- The dialog's exit needs the CSS `overlay` property. Without it the dialog
  closes instantly, because it would leave the top layer while still displayed.
