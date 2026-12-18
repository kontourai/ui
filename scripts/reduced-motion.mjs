// The reduced-motion token scopes in tokens/tokens.css, shared by the scripts that
// read token rules (check:tokens, check:contrast, generate-design-md).
//
// Two rules collapse the duration tokens, and nothing else may be conditional:
//   @media (prefers-reduced-motion: reduce) { :root { --k-dur*: 0.01ms } }
//   [data-motion="reduce"] { --k-dur*: 0.01ms }
// The first follows the operating system; the second is the consumer contract for a
// product's own Reduced choice. check:tokens pins their contents; the other scripts
// only recognize them, so a rule of any other shape still fails where it did before.
export const REDUCED_MOTION_MEDIA = "(prefers-reduced-motion: reduce)";
export const REDUCED_MOTION_SELECTOR = '[data-motion="reduce"]';
export const DURATION_TOKEN = /^--k-dur(?:-[a-z]+)?$/;
export const REDUCED_DURATION = "0.01ms";

const squash = (text) => text.replace(/\s+/g, "").toLowerCase();

// "media" or "attribute" for a postcss rule that is one of the two scopes, else null.
export function reducedMotionScope(rule) {
  const parent = rule.parent;
  if (parent?.type === "root" && squash(rule.selector) === squash(REDUCED_MOTION_SELECTOR)) return "attribute";
  if (
    parent?.type === "atrule"
    && parent.name.toLowerCase() === "media"
    && parent.parent?.type === "root"
    && squash(parent.params) === squash(REDUCED_MOTION_MEDIA)
    && rule.selector.trim() === ":root"
  ) return "media";
  return null;
}

// Whether a top-level at-rule is the reduced-motion @media block holding only
// :root rules, so a script that refuses tokens in at-rules can let it through.
export function isReducedMotionMedia(atrule) {
  return atrule.type === "atrule"
    && atrule.name.toLowerCase() === "media"
    && squash(atrule.params) === squash(REDUCED_MOTION_MEDIA)
    && (atrule.nodes ?? []).every((node) => node.type === "comment" || (node.type === "rule" && reducedMotionScope(node) === "media"));
}
