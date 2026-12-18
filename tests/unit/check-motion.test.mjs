import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

// Runs check:tokens, check:contrast, and check:design's generator against a
// copy of the repo with one injected motion violation, so the motion rules'
// rejection paths keep running (docs/decisions/motion.md). node_modules is
// linked; the copy holds only what the scripts read.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const pristine = { "react/styles.css": read("react/styles.css"), "tokens/tokens.css": read("tokens/tokens.css"), "tokens/themes.css": read("tokens/themes.css") };
const work = mkdtempSync(path.join(tmpdir(), "kui-check-motion-"));
after(() => rmSync(work, { recursive: true, force: true }));

let copies = 0;
function run(script, overrides) {
  const dir = path.join(work, String(copies++));
  for (const entry of ["scripts", "tokens", "contrast", "react", "DESIGN.md"]) cpSync(path.join(root, entry), path.join(dir, entry), { recursive: true });
  for (const [file, text] of Object.entries(overrides)) writeFileSync(path.join(dir, file), text);
  symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir");
  const result = spawnSync(process.execPath, [path.join(dir, "scripts", script), ...(script === "generate-design-md.mjs" ? ["--check"] : [])], { encoding: "utf8" });
  const message = /^Error: (.*)$/m.exec(result.stderr)?.[1] ?? null;
  return { ...result, message };
}

function replaceOnce(text, from, to) {
  const at = text.indexOf(from);
  assert.notEqual(at, -1, `anchor not found: ${from}`);
  assert.equal(text.indexOf(from, at + 1), -1, `anchor not unique: ${from}`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}
const styles = (css) => ({ "react/styles.css": `${pristine["react/styles.css"]}\n${css}\n` });
const tokens = (from, to) => ({ "tokens/tokens.css": replaceOnce(pristine["tokens/tokens.css"], from, to) });
const ATTRIBUTE_SCOPE = '[data-motion="reduce"] {\n  --k-dur-fast: 0.01ms;';

test("the shipped motion contract passes every token script (control)", () => {
  for (const script of ["check-tokens.mjs", "check-contrast.mjs", "generate-design-md.mjs"]) {
    const result = run(script, {});
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
  }
});

const rejected = [
  { name: "transition: all", files: styles(".consumer-probe { transition: all var(--k-dur) var(--k-ease); }"), says: /never all/ },
  { name: "a box-shadow transition", files: styles(".consumer-probe { transition: box-shadow var(--k-dur) var(--k-ease); }"), says: /box-shadow is not a compositor or color property/ },
  { name: "a layout transition", files: styles(".consumer-probe { transition: height var(--k-dur) var(--k-ease); }"), says: /height is not a compositor or color property/ },
  { name: "a literal transition duration", files: styles(".consumer-probe { transition: opacity 200ms var(--k-ease); }"), says: /200ms is a literal duration/ },
  { name: "a transition with no duration token", files: styles(".consumer-probe { transition: opacity; }"), says: /reads a --k-dur\* token/ },
  { name: "a transition that reads a non-motion token", files: styles(".consumer-probe { transition: opacity var(--k-space-1); }"), says: /motion reads only --k-dur\* and --k-ease\* tokens/ },
  { name: "a one-shot animation with a literal duration", files: styles(".consumer-probe { animation: k-spinner-spin 0.3s linear; }"), says: /0\.3s is a literal duration/ },
  { name: "the original --k-dur value changed", files: tokens("  --k-dur: 0.16s;\n  --k-dur-slow", "  --k-dur: 0.2s;\n  --k-dur-slow"), says: /--k-dur must stay 0\.16s/ },
  { name: "a zero duration step at :root", files: tokens("  --k-dur-fast: 0.12s;", "  --k-dur-fast: 0s;"), says: /--k-dur-fast: 0s must be a positive literal time/ },
  { name: "a missing role token", files: tokens("  --k-ease-emphasized: cubic-bezier(0.2, 0, 0, 1);\n", ""), says: /missing motion token --k-ease-emphasized/ },
  { name: "the media scope misses a duration", files: tokens("    --k-dur-slow: 0.01ms;\n  }", "  }"), says: /@media \(prefers-reduced-motion: reduce\) \{ :root \}: --k-dur-slow must collapse/ },
  { name: "the attribute scope collapses to zero", files: tokens(ATTRIBUTE_SCOPE, '[data-motion="reduce"] {\n  --k-dur-fast: 0s;'), says: /\[data-motion="reduce"\]: --k-dur-fast must collapse to 0\.01ms/ },
  { name: "the attribute scope sets a spacing token", files: tokens(ATTRIBUTE_SCOPE, `${ATTRIBUTE_SCOPE}\n  --k-space-1: 2px;`), says: /declares --k-space-1; a reduced-motion scope collapses durations and declares nothing else/ },
  { name: "the attribute scope is missing", files: tokens(ATTRIBUTE_SCOPE, '[data-motion="calm"] {\n  --k-dur-fast: 0.01ms;'), says: /durations are declared only at :root|missing the reduced-motion scope/ },
  { name: "a theme sets a duration", files: { "tokens/themes.css": pristine["tokens/themes.css"].replace(/\.theme-flow \{\n/, ".theme-flow {\n  --k-dur: 0.3s;\n") }, says: /\.theme-flow: declares --k-dur; durations are declared only at :root/ },
];

for (const entry of rejected) {
  test(`check:tokens rejects: ${entry.name}`, () => {
    for (const [file, text] of Object.entries(entry.files)) assert.notEqual(text, pristine[file], "the injection changed nothing");
    const result = run("check-tokens.mjs", entry.files);
    assert.notEqual(result.status, 0, `check:tokens passed with the violation:\n${result.stdout}`);
    assert.ok(result.message, `no Error line in stderr:\n${result.stderr}`);
    assert.match(result.message, entry.says);
  });
}

const accepted = [
  { name: "transition: none", files: styles(".consumer-probe { transition: none; }") },
  { name: "a zero-length transition", files: styles(".consumer-probe { transition: opacity 0s; }") },
  { name: "an infinite activity loop with a literal period", files: styles(".consumer-probe { animation: k-spinner-spin 0.9s linear infinite; }") },
  { name: "a discrete display transition", files: styles(".consumer-probe { transition: opacity var(--k-dur) var(--k-ease), display var(--k-dur) allow-discrete; }") },
];
for (const entry of accepted) {
  test(`check:tokens accepts: ${entry.name}`, () => {
    const result = run("check-tokens.mjs", entry.files);
    assert.equal(result.status, 0, result.stderr);
  });
}

// The other token scripts let the reduced-motion scopes through and nothing
// wider: a color hidden in the media scope still fails check:contrast's
// at-rule refusal, and the generator refuses a non-duration in either scope.
test("check:contrast still refuses a color token in a non-motion media block", () => {
  const files = { "tokens/tokens.css": `${pristine["tokens/tokens.css"]}\n@media (min-width: 1px) {\n  :root {\n    --k-dur: 0.01ms;\n  }\n}\n` };
  const result = run("check-contrast.mjs", files);
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.message ?? "", /tokens inside @media \(min-width: 1px\) are not rated/);
});

test("the DESIGN.md generator refuses a non-duration in a reduced-motion scope", () => {
  const result = run("generate-design-md.mjs", tokens(ATTRIBUTE_SCOPE, `${ATTRIBUTE_SCOPE}\n  --k-ease: linear;`));
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.message ?? "", /declares --k-ease; only --k-dur\* tokens may be conditional/);
});

test("the DESIGN.md generator refuses reduced-motion scopes that disagree", () => {
  const result = run("generate-design-md.mjs", tokens(ATTRIBUTE_SCOPE, '[data-motion="reduce"] {\n  --k-dur-fast: 0.02ms;'));
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.message ?? "", /reduced-motion scopes disagree on --k-dur-fast/);
});
