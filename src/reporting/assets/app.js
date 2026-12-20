// The dashboard's one script, loaded in the head so the theme is set before the first paint.
// It only adds the theme switch (R54), the chart reading (R58), the snippet's Copy button (R49)
// and the closing of the site picker; every page is complete without it (R46). The theme follows
// the device; the button switches to the other theme until the device's own scheme changes.
(() => {
  const KEY = "vigia-theme";
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  const device = () => (media.matches ? "dark" : "light");
  const current = () => root.dataset.theme || device();

  /**
   * The picked theme, kept only while the device scheme it was picked against holds. A pick made
   * against another scheme is forgotten, so it does not come back when the device turns again.
   */
  const read = () => {
    try {
      const kept = JSON.parse(localStorage.getItem(KEY) || "null");
      if (kept && (kept.theme === "light" || kept.theme === "dark") && kept.device === device()) {
        return kept.theme;
      }
      if (kept !== null) localStorage.removeItem(KEY);
    } catch {
      // No storage, or a value not written here: follow the device.
    }
    return null;
  };
  const write = (theme) => {
    try {
      if (theme) localStorage.setItem(KEY, JSON.stringify({ theme, device: device() }));
      else localStorage.removeItem(KEY);
    } catch {
      // Storage refused: the switch still holds for this page.
    }
  };
  const label = () => {
    const other = current() === "dark" ? "light" : "dark";
    for (const button of document.querySelectorAll("[data-theme-flip]")) {
      button.setAttribute("aria-label", `Switch to ${other} theme`);
    }
  };
  const apply = (theme) => {
    if (theme && theme !== device()) root.dataset.theme = theme;
    else delete root.dataset.theme;
    label();
  };

  apply(read());
  media.addEventListener("change", () => {
    write(null);
    apply(null);
  });
  document.addEventListener("DOMContentLoaded", label);
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest("[data-theme-flip]")) return;
    const next = current() === "dark" ? "light" : "dark";
    const picked = next === device() ? null : next;
    write(picked);
    apply(picked);
  });

  /**
   * Copy puts the snippet on the clipboard and says "Copied" for two seconds. Without the clipboard
   * API (a page not served over https or from loopback) the selected line is copied the old way;
   * where that fails too, the line stays selected so it can be copied by hand.
   */
  const COPIED_MS = 2000;
  document.addEventListener("click", (event) => {
    const target = event.target;
    const button = target instanceof Element ? target.closest("[data-copy]") : null;
    const code = button?.parentElement?.querySelector("code");
    if (!button || !code) return;
    const status = button.parentElement.parentElement.querySelector("[data-copy-status]");
    const say = (text) => {
      if (status) status.textContent = text;
    };
    const select = () => {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    const copied = () => {
      button.setAttribute("data-copied", "");
      say("Snippet copied");
      clearTimeout(button.vigiaTimer);
      button.vigiaTimer = setTimeout(() => button.removeAttribute("data-copied"), COPIED_MS);
    };
    const refused = () => {
      select();
      let done = false;
      try {
        done = document.execCommand("copy");
      } catch {
        // No copy command here: the line stays selected.
      }
      if (done) copied();
      else say("Copy failed: select the line and copy it");
    };
    const text = code.textContent || "";
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(copied, refused);
    else refused();
  });

  // The chart reading (R58): touching, hovering or arrow-keying a bar names it under the chart;
  // leaving the chart puts the busiest day back. Text only, never markup.
  const defaults = new WeakMap();
  const readoutOf = (chart) => document.getElementById(chart.getAttribute("aria-describedby"));
  const barsOf = (chart) => [...chart.querySelectorAll("g.b")];
  const show = (chart, index) => {
    const out = readoutOf(chart);
    if (!out) return;
    if (!defaults.has(chart))
      defaults.set(
        chart,
        [...out.childNodes].map((n) => n.cloneNode(true)),
      );
    const bars = barsOf(chart);
    for (const bar of bars) bar.classList.remove("sel");
    if (index === null) {
      delete chart.dataset.at;
      out.replaceChildren(...defaults.get(chart).map((n) => n.cloneNode(true)));
      return;
    }
    const at = Math.max(0, Math.min(bars.length - 1, index));
    const bar = bars[at];
    if (!bar) return;
    chart.dataset.at = String(at);
    bar.classList.add("sel");
    const bold = document.createElement("b");
    bold.textContent = bar.dataset.b || "";
    out.replaceChildren(bold, document.createTextNode(bar.dataset.t || ""));
  };
  const indexAt = (chart, x) => {
    const box = chart.getBoundingClientRect();
    return Math.floor(((x - box.left) / box.width) * barsOf(chart).length);
  };
  const chartFrom = (event) =>
    event.target instanceof Element ? event.target.closest("[data-chart]") : null;
  document.addEventListener("pointermove", (event) => {
    const chart = chartFrom(event);
    if (chart && event.pointerType === "mouse") show(chart, indexAt(chart, event.clientX));
  });
  document.addEventListener("pointerdown", (event) => {
    const chart = chartFrom(event);
    if (chart) show(chart, indexAt(chart, event.clientX));
  });
  document.addEventListener("pointerout", (event) => {
    const chart = chartFrom(event);
    if (!chart || event.pointerType !== "mouse") return;
    if (chart.contains(event.relatedTarget) || document.activeElement === chart) return;
    show(chart, null);
  });
  document.addEventListener("focusout", (event) => {
    const chart = chartFrom(event);
    if (chart) show(chart, null);
  });
  document.addEventListener("keydown", (event) => {
    const chart = chartFrom(event);
    if (!chart) return;
    const count = barsOf(chart).length;
    const at = chart.dataset.at === undefined ? null : Number(chart.dataset.at);
    const next = {
      ArrowLeft: at === null ? count - 1 : at - 1,
      ArrowRight: at === null ? 0 : at + 1,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      show(chart, next);
    } else if (event.key === "Escape") show(chart, null);
  });

  // Site: the site picker closes on a tap or click outside it and on Escape, giving the focus
  // back to its name; "Keep it" closes Remove in place. Without script both still work: the
  // picker closes from its name, "Keep it" reloads the screen.
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    for (const pick of document.querySelectorAll("details[data-pick][open]")) {
      if (!target || !pick.contains(target)) pick.open = false;
    }
    const keep = target?.closest("[data-keep]");
    const tool = keep?.closest("details");
    if (keep && tool) {
      event.preventDefault();
      tool.open = false;
      // From the keyboard (a click with no pointer behind it) the focus goes back to the row it
      // left; after a tap or a mouse click it stays where the pointer put it, with no ring.
      if (event.detail === 0) tool.querySelector("summary")?.focus();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const pick of document.querySelectorAll("details[data-pick][open]")) {
      pick.open = false;
      pick.querySelector("summary")?.focus();
    }
  });
})();
