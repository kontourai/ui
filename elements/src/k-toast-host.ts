import { appendClasses, textAttribute } from "./base.js";

type Tone = "positive" | "caution" | "negative" | "active" | "neutral";

export interface ToastOptions {
  tone?: Tone;
  title?: string;
  message: string;
  /** Auto-dismiss delay in ms. Use 0 to keep until manually dismissed. */
  duration?: number;
}

/**
 * Imperative toast stack. Mirrors the React `Toast`/`ToastHost` class contract
 * and owns the stateful behavior the pure React factories don't: queueing and
 * auto-dismiss timers. Call `host.notify({ tone, title, message, duration })`.
 */
export class KToastHost extends HTMLElement {
  static observedAttributes = ["placement"];

  connectedCallback() {
    this.applyHostClasses();
  }

  attributeChangedCallback() {
    this.applyHostClasses();
  }

  private applyHostClasses() {
    const placement = textAttribute(this, "placement", "bottom");
    this.className = appendClasses("toast-host", `toast-host--${placement}`, this.getAttribute("class-name"));
    this.setAttribute("role", "region");
    if (!this.getAttribute("aria-label")) this.setAttribute("aria-label", "Notifications");
  }

  notify(options: ToastOptions) {
    const tone: Tone = options.tone ?? "neutral";
    const duration = options.duration ?? 4000;

    const toast = document.createElement("div");
    toast.className = `toast toast--${tone}`;
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");

    const body = document.createElement("div");
    body.className = "toast__body";
    if (options.title) {
      const title = document.createElement("p");
      title.className = "toast__title";
      title.textContent = options.title;
      body.append(title);
    }
    const message = document.createElement("p");
    message.className = "toast__message";
    message.textContent = options.message;
    body.append(message);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "toast__close";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "×";

    let timer = 0;
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      if (timer) clearTimeout(timer);
      // The dismissal takes effect now: the toast leaves the accessibility
      // tree and takes no input, and the event fires. Only its removal waits
      // for the `.toast--leaving` fade, which reduced motion collapses (no
      // running animation means it is removed at once).
      toast.inert = true;
      toast.setAttribute("aria-hidden", "true");
      toast.classList.add("toast--leaving");
      this.dispatchEvent(new CustomEvent("k-toast-dismiss", { bubbles: true }));
      // Only the fade's own transitions: a consumer's looping animation on the
      // toast must not keep it on screen.
      const fading = (toast.getAnimations?.() ?? []).filter(
        (animation) => typeof CSSTransition !== "undefined" && animation instanceof CSSTransition,
      );
      if (fading.length === 0) toast.remove();
      else void Promise.allSettled(fading.map((animation) => animation.finished)).then(() => toast.remove());
    };
    close.addEventListener("click", dismiss);

    toast.append(body, close);
    this.append(toast);

    if (duration > 0) timer = setTimeout(dismiss, duration) as unknown as number;
    return dismiss;
  }
}
