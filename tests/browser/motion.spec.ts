import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, test, type Page } from "@playwright/test";

// The motion contract (docs/decisions/motion.md), observed in the browser:
// the overlay primitives run their enter and exit transitions with full
// motion, every transition collapses to the reduced step under either
// reduced-motion trigger, and motion never delays the behavior it decorates
// (focus, close and dismiss events, inertness). Each action starts and is
// measured inside one page.evaluate, so a transition cannot finish between
// the action and the reading.
//
// The elements are exercised on elements/demo.html. The React primitives are
// bundled from the built dist/react with the real react-dom (esbuild), since
// Dialog and Popover use hooks and only a real runtime runs them.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REDUCED_MS = 0.01;

type Mode = "full" | "os" | "attribute";
const MODES: Mode[] = ["full", "os", "attribute"];

async function load(page: Page, mode: Mode, url = "/elements/demo.html") {
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: mode === "os" ? "reduce" : "no-preference" });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(document.querySelector("k-dialog dialog") && customElements.get("k-toast-host") && document.querySelector("k-popover .popover__panel")), null, { polling: 50 });
  if (mode === "attribute") await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduce"));
  // A summary of the running transitions on an element (and its ::backdrop).
  await page.evaluate(() => {
    (window as unknown as { motionOf: unknown }).motionOf = (element: Element) =>
      element.getAnimations({ subtree: true })
        .filter((animation) => animation.playState === "running")
        .map((animation) => {
          const effect = animation.effect as KeyframeEffect;
          return {
            property: (animation as CSSTransition).transitionProperty ?? (animation as CSSAnimation).animationName,
            pseudo: effect.pseudoElement ?? "",
            duration: Number(effect.getTiming().duration),
          };
        });
  });
  return errors;
}

type Motion = Array<{ property: string; pseudo: string; duration: number }>;
const durationOf = (motion: Motion, property: string, pseudo = "") =>
  motion.find((entry) => entry.property === property && entry.pseudo === pseudo)?.duration;
// With motion reduced, nothing runs longer than the reduced step.
const expectReduced = (motion: Motion) => {
  for (const entry of motion) expect(entry.duration, `${entry.pseudo}${entry.property}`).toBeLessThanOrEqual(REDUCED_MS);
};

for (const mode of MODES) {
  test.describe(`motion: ${mode === "full" ? "full motion" : mode === "os" ? "prefers-reduced-motion" : 'data-motion="reduce"'}`, () => {
    test("duration tokens follow the motion mode; easings never change", async ({ page }) => {
      const errors = await load(page, mode);
      const tokens = await page.evaluate(() => {
        const read = (element: Element) => {
          const style = getComputedStyle(element);
          return Object.fromEntries(["--k-dur-fast", "--k-dur", "--k-dur-slow", "--k-ease", "--k-ease-in", "--k-ease-in-out", "--k-ease-emphasized"]
            .map((name) => [name, style.getPropertyValue(name).trim()]));
        };
        return { root: read(document.documentElement), dialog: read(document.querySelector("k-dialog dialog")!) };
      });
      const durations = mode === "full" ? ["0.12s", "0.16s", "0.24s"] : ["0.01ms", "0.01ms", "0.01ms"];
      for (const scope of [tokens.root, tokens.dialog]) {
        expect([scope["--k-dur-fast"], scope["--k-dur"], scope["--k-dur-slow"]]).toEqual(durations);
        expect(scope["--k-ease"]).toBe("cubic-bezier(0.22, 1, 0.36, 1)");
        expect(scope["--k-ease-in"]).toBe("cubic-bezier(0.4, 0, 1, 1)");
        expect(scope["--k-ease-in-out"]).toBe("cubic-bezier(0.4, 0, 0.2, 1)");
        expect(scope["--k-ease-emphasized"]).toBe("cubic-bezier(0.2, 0, 0, 1)");
      }
      expect(errors).toEqual([]);
    });

    test("k-dialog enters and exits without delaying focus or close", async ({ page }) => {
      const errors = await load(page, mode);
      const opened = await page.evaluate(() => {
        const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
        const host = document.getElementById("demo-dialog")!;
        const opener = document.getElementById("open-dialog") as HTMLButtonElement;
        const dialog = host.querySelector("dialog")!;
        opener.focus();
        host.setAttribute("open", "");
        return { open: dialog.open, focusInside: dialog.contains(document.activeElement), motion: motionOf(dialog) };
      });
      expect(opened.open).toBe(true);
      expect(opened.focusInside).toBe(true);
      if (mode === "full") {
        for (const property of ["opacity", "translate", "scale"]) expect(durationOf(opened.motion, property)).toBe(240);
        expect(durationOf(opened.motion, "opacity", "::backdrop")).toBe(240);
      } else expectReduced(opened.motion);

      // Let the entrance settle, then close.
      await page.evaluate(() => Promise.all(document.querySelector("k-dialog dialog")!.getAnimations({ subtree: true }).map((animation) => animation.finished)));
      const closed = await page.evaluate(async () => {
        const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
        const host = document.getElementById("demo-dialog") as HTMLElement & { close(): void };
        const dialog = host.querySelector("dialog")!;
        let closeEvents = 0;
        let renderedAtEvent: boolean | null = null;
        host.addEventListener("k-dialog-close", () => {
          closeEvents += 1;
          renderedAtEvent = dialog.checkVisibility();
        });
        host.close();
        const now = {
          open: dialog.open,
          focusReturned: document.activeElement?.id === "open-dialog",
          pointerEvents: getComputedStyle(dialog).pointerEvents,
          motion: motionOf(dialog),
        };
        // The close event is a queued task; it must not wait for the fade.
        for (let tries = 0; closeEvents === 0 && tries < 50; tries += 1) await new Promise((resolve) => setTimeout(resolve, 0));
        const afterTask = { closeEvents, renderedAtEvent, openAttribute: host.hasAttribute("open") };
        await Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { now, afterTask, finallyRendered: dialog.checkVisibility() };
      });
      expect(closed.now.open).toBe(false);
      expect(closed.now.focusReturned).toBe(true);
      expect(closed.now.pointerEvents).toBe("none");
      expect(closed.afterTask.closeEvents).toBe(1);
      expect(closed.afterTask.openAttribute).toBe(false);
      if (mode === "full") {
        for (const property of ["opacity", "translate", "scale"]) expect(durationOf(closed.now.motion, property)).toBe(120);
        expect(durationOf(closed.now.motion, "opacity", "::backdrop")).toBe(120);
        // The close event fired while the exit still kept the dialog rendered
        // in the top layer: the fade did not hold it back.
        expect(closed.afterTask.renderedAtEvent).toBe(true);
      } else expectReduced(closed.now.motion);
      expect(closed.finallyRendered).toBe(false);
      expect(errors).toEqual([]);
    });

    test("k-popover's panel drops in on open and closes at once", async ({ page }) => {
      const errors = await load(page, mode);
      const result = await page.evaluate(() => {
        const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
        const host = document.querySelector("k-popover") as HTMLElement & { open(): void; close(): void };
        const panel = host.querySelector<HTMLElement>(".popover__panel")!;
        host.open();
        const opened = { hidden: panel.hidden, motion: motionOf(panel) };
        host.close();
        return { opened, closed: { hidden: panel.hidden, rendered: panel.checkVisibility() } };
      });
      expect(result.opened.hidden).toBe(false);
      if (mode === "full") {
        expect(durationOf(result.opened.motion, "opacity")).toBe(160);
        expect(durationOf(result.opened.motion, "translate")).toBe(160);
      } else expectReduced(result.opened.motion);
      expect(result.closed).toEqual({ hidden: true, rendered: false });
      expect(errors).toEqual([]);
    });

    test("k-tooltip fades in on focus and stays visible while it fades out", async ({ page }) => {
      const errors = await load(page, mode);
      const shown = await page.evaluate(() => {
        const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
        const tip = document.querySelector("k-tooltip .tooltip")!;
        document.querySelector<HTMLButtonElement>("k-tooltip button")!.focus();
        return { visibility: getComputedStyle(tip).visibility, motion: motionOf(tip) };
      });
      expect(shown.visibility).toBe("visible");
      if (mode === "full") {
        expect(durationOf(shown.motion, "opacity")).toBe(160);
        expect(durationOf(shown.motion, "translate")).toBe(160);
      } else expectReduced(shown.motion);

      await page.evaluate(() => Promise.all(document.querySelector("k-tooltip .tooltip")!.getAnimations().map((animation) => animation.finished)));
      const hidden = await page.evaluate(async () => {
        const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
        const tip = document.querySelector("k-tooltip .tooltip")!;
        (document.activeElement as HTMLElement).blur();
        const now = { visibility: getComputedStyle(tip).visibility, motion: motionOf(tip) };
        await Promise.all(tip.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
        return { now, settled: getComputedStyle(tip).visibility };
      });
      if (mode === "full") {
        expect(hidden.now.visibility).toBe("visible");
        expect(durationOf(hidden.now.motion, "opacity")).toBe(120);
      } else expectReduced(hidden.now.motion);
      expect(hidden.settled).toBe("hidden");
      expect(errors).toEqual([]);
    });

    test("k-toast-host: a toast rises in, and a dismissal takes effect before the fade", async ({ page }) => {
      const errors = await load(page, mode);
      const result = await page.evaluate(async () => {
        const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
        const host = document.getElementById("demo-toast-host") as HTMLElement & { notify(options: { message: string; duration: number }): () => void };
        const dismiss = host.notify({ message: "Readiness met", duration: 0 });
        const toast = host.lastElementChild as HTMLElement;
        const entered = motionOf(toast);
        await Promise.all(toast.getAnimations().map((animation) => animation.finished));
        let dismissEvents = 0;
        host.addEventListener("k-toast-dismiss", () => { dismissEvents += 1; });
        dismiss();
        dismiss(); // a second call (timer and button racing) is a no-op
        const now = { dismissEvents, inert: toast.inert, ariaHidden: toast.getAttribute("aria-hidden"), connected: toast.isConnected, motion: motionOf(toast) };
        const start = performance.now();
        while (toast.isConnected && performance.now() - start < 2000) await new Promise((resolve) => requestAnimationFrame(resolve));
        return { entered, now, removedAfter: toast.isConnected ? null : performance.now() - start, dismissEvents };
      });
      expect(result.now.dismissEvents).toBe(1);
      expect(result.dismissEvents).toBe(1);
      expect(result.now.inert).toBe(true);
      expect(result.now.ariaHidden).toBe("true");
      expect(result.removedAfter).not.toBeNull();
      if (mode === "full") {
        expect(durationOf(result.entered, "opacity")).toBe(160);
        expect(durationOf(result.entered, "translate")).toBe(160);
        expect(result.now.connected).toBe(true);
        expect(durationOf(result.now.motion, "opacity")).toBe(120);
      } else {
        expectReduced(result.entered);
        expectReduced(result.now.motion);
        // Removed within a couple of frames, not after a fade.
        expect(result.removedAfter!).toBeLessThan(100);
      }
      expect(errors).toEqual([]);
    });
  });
}

// React, with the real react-dom.
let reactBundle: string | null = null;
async function reactHarness(page: Page) {
  reactBundle ??= (await build({
    stdin: {
      contents: `
        import { createElement } from "react";
        import { flushSync } from "react-dom";
        import { createRoot } from "react-dom/client";
        import { Dialog, Popover, Tooltip } from "./dist/react/index.js";
        window.kuiReact = { createElement, flushSync, createRoot, Dialog, Popover, Tooltip };
      `,
      resolveDir: repo,
      loader: "js",
    },
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  })).outputFiles[0].text;
  await page.addScriptTag({ content: reactBundle });
}

for (const mode of ["full", "attribute"] as const) {
  test(`React Dialog and Popover run the same motion (${mode === "full" ? "full motion" : 'data-motion="reduce"'})`, async ({ page }) => {
    const errors = await load(page, mode);
    await reactHarness(page);
    const result = await page.evaluate(async () => {
      type Kui = { createElement: Function; flushSync: Function; createRoot: Function; Dialog: unknown; Popover: unknown; Tooltip: unknown };
      const { createElement: h, flushSync, createRoot, Dialog, Popover } = (window as unknown as { kuiReact: Kui }).kuiReact;
      const motionOf = (window as unknown as { motionOf: (element: Element) => Motion }).motionOf;
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

      // Listener churn: count close listeners added to and removed from a
      // dialog while the consumer re-renders it with a new inline onClose.
      let added = 0;
      let removed = 0;
      const add = EventTarget.prototype.addEventListener;
      const remove = EventTarget.prototype.removeEventListener;
      EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
        if (this instanceof HTMLDialogElement && type === "close") added += 1;
        return (add as Function).call(this, type, ...rest);
      } as typeof add;
      EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
        if (this instanceof HTMLDialogElement && type === "close") removed += 1;
        return (remove as Function).call(this, type, ...rest);
      } as typeof remove;

      const mount = document.createElement("div");
      document.body.append(mount);
      const root = createRoot(mount);
      const calls: number[] = [];
      const render = (open: boolean, generation: number) =>
        flushSync(() => root.render(h(Dialog, { open, title: "Confirm merge", onClose: () => calls.push(generation) }, "Body")));
      render(false, 0);
      const dialog = mount.querySelector("dialog")!;
      render(true, 1);
      while (!dialog.open) await frame();
      const opened = { focusInside: dialog.contains(document.activeElement), motion: motionOf(dialog) };
      for (let generation = 2; generation <= 6; generation += 1) render(true, generation);
      const churn = { added, removed };
      EventTarget.prototype.addEventListener = add;
      EventTarget.prototype.removeEventListener = remove;

      await Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished));
      dialog.close();
      const closing = { open: dialog.open, motion: motionOf(dialog) };
      for (let tries = 0; calls.length === 0 && tries < 50; tries += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      const closeCalls = [...calls];

      // Popover: the panel mounts on a click and runs its entrance.
      const popoverMount = document.createElement("div");
      document.body.append(popoverMount);
      flushSync(() => createRoot(popoverMount).render(h(Popover, { trigger: h("button", { type: "button" }, "Actions") }, "Menu")));
      popoverMount.querySelector("button")!.click();
      while (!popoverMount.querySelector(".popover__panel")) await Promise.resolve();
      const panel = popoverMount.querySelector(".popover__panel")!;
      return { opened, churn, closing, closeCalls, popover: motionOf(panel) };
    });
    expect(result.opened.focusInside).toBe(true);
    // React binds the native close event once, when the dialog mounts; a
    // re-render with a new onClose swaps the handler without touching the DOM.
    expect(result.churn).toEqual({ added: 1, removed: 0 });
    expect(result.closing.open).toBe(false);
    // The newest handler runs, once.
    expect(result.closeCalls).toEqual([6]);
    if (mode === "full") {
      expect(durationOf(result.opened.motion, "opacity")).toBe(240);
      expect(durationOf(result.opened.motion, "opacity", "::backdrop")).toBe(240);
      expect(durationOf(result.closing.motion, "opacity")).toBe(120);
      expect(durationOf(result.popover, "opacity")).toBe(160);
    } else {
      expectReduced(result.opened.motion);
      expectReduced(result.closing.motion);
      expectReduced(result.popover);
    }
    expect(errors).toEqual([]);
  });
}
