// The dashboard's one script, loaded in the head so the theme is set before the first paint.
// It only adds the theme switch (R54), the chart reading (R58), the snippet's Copy button (R49),
// the closing of the site picker and links that open in place; every page is complete without it
// (R46). The theme follows the device; the button switches to the other theme until the device's own
// scheme changes.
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
  const readoutOf = (chart) =>
    chart.ownerDocument.getElementById(chart.getAttribute("aria-describedby"));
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

  // Links open in place: the next screen is fetched, its body put in this document and its address
  // in the history, so nothing is loaded or set up again. The screens a tap can reach are fetched
  // ahead, in memory only. Whatever goes wrong, the browser loads the page itself.
  /** A page fetched ahead, or a screen left, is shown at once for this long; older, it is fetched. */
  const KEEP_MS = 300_000;
  /** A screen shown from a copy older than this is brought up to date right after. */
  const STALE_MS = 5_000;
  /** A screen left open is brought up to date this often while it is looked at. */
  const EVERY_MS = 60_000;
  const KEPT = 10;
  const AHEAD = 14;
  const LANES = 3;
  const WAIT_MS = 10_000;
  /** After this long without an answer the tapped tab shows as selected. */
  const MARK_MS = 100;
  /** Fetched pages by address: when, and a promise of the text (null: let the browser load it). */
  const fetched = new Map();
  /** Screens left, by history entry: their own nodes, so an opened list is still open. */
  const kept = new Map();
  let turn = 0;
  let entries = 0;
  const newEntry = () => ({ vigia: `${Date.now()}-${++entries}` });
  let shown = "";
  let shownAt = Date.now();
  /** The address of the screen shown; the location is ahead of it while a screen is on the way. */
  let shownHref = location.href;

  const page = (href, again = false) => {
    const had = fetched.get(href);
    if (had && !again && Date.now() - had.at < KEEP_MS) return had.text;
    const text = fetch(href, { signal: AbortSignal.timeout(WAIT_MS) })
      .then((answer) => {
        const type = answer.headers.get("content-type") || "";
        if (answer.redirected || answer.status >= 500 || !type.startsWith("text/html")) return null;
        return answer.text();
      })
      .catch(() => null);
    const entry = { at: Date.now(), text };
    fetched.set(href, entry);
    text.then((t) => {
      if (t === null && fetched.get(href) === entry) fetched.delete(href);
    });
    return text;
  };

  /** The style sheet and script a document runs on; a page made for others is loaded whole. */
  const files = (doc) =>
    [...doc.head.querySelectorAll("link[rel=stylesheet], script[src]")]
      .map((el) => el.getAttribute("href") || el.getAttribute("src"))
      .join(" ");

  /** Puts a screen in the document, keeping the one that was there. */
  const put = (nodes, title, screen, entry, at) => {
    for (const pick of document.querySelectorAll("details[data-pick][open]")) pick.open = false;
    const focus = document.activeElement?.closest("a, summary");
    const left = [...document.body.childNodes];
    kept.delete(shown);
    kept.set(shown, {
      nodes: left,
      title: document.title,
      screen: document.body.dataset.screen,
      at: shownAt,
      y: scrollY,
      focus,
    });
    if (kept.size > KEPT) kept.delete(kept.keys().next().value);
    document.body.replaceChildren(...nodes);
    document.body.dataset.screen = screen;
    document.title = title;
    shown = entry;
    shownAt = at;
    shownHref = location.href;
    label();
    setTimeout(() => {
      refresh();
      ahead();
    }, MARK_MS);
  };

  /** The page's text as a screen in this document; false when the browser has to load it. */
  const draw = (text, entry, at, before) => {
    if (text === null) return false;
    const doc = new DOMParser().parseFromString(text, "text/html");
    if (!doc.body.dataset.screen || files(doc) !== files(document)) return false;
    before?.();
    put([...doc.body.childNodes], doc.title, doc.body.dataset.screen, entry, at);
    return true;
  };

  /** Attributes the reader's own actions set: a refresh leaves them as they are. */
  const own = (el, name) =>
    (name === "open" && el.localName === "details") ||
    (name === "aria-label" && el.hasAttribute("data-theme-flip")) ||
    name === "data-copied";

  /** What tells a node from its siblings: a card's address, a list's heading; empty for the rest. */
  const nameOf = (node) =>
    node instanceof Element
      ? node.id || node.getAttribute("aria-labelledby") || node.getAttribute("href") || ""
      : "";

  /**
   * Makes a node like another by changing only what differs, so the scroll, the focus, the opened
   * lists and the ticked boxes of everything else stay. A named child is matched by its name, so a
   * row that moves is still the same row.
   */
  const patch = (from, to) => {
    if (from.isEqualNode(to)) return;
    if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName || from.id !== to.id) {
      from.replaceWith(to);
      return;
    }
    if (!(from instanceof Element)) {
      from.nodeValue = to.nodeValue;
      return;
    }
    for (const { name } of [...from.attributes])
      if (!to.hasAttribute(name) && !own(from, name)) from.removeAttribute(name);
    for (const { name, value } of [...to.attributes])
      if (from.getAttribute(name) !== value && !own(from, name)) from.setAttribute(name, value);
    const names = new Set([...to.childNodes].map(nameOf));
    let next = from.firstChild;
    for (const node of [...to.childNodes]) {
      const name = nameOf(node);
      let old = next;
      if (next && name !== nameOf(next)) {
        while (old && nameOf(old) !== name) old = old.nextSibling;
        // Not there before: it takes the place of one that is gone, or goes in between.
        if (!old && !names.has(nameOf(next))) old = next;
      }
      if (!old) from.insertBefore(node, next);
      else {
        if (old === next) next = next.nextSibling;
        else from.insertBefore(old, next);
        patch(old, node);
      }
    }
    while (next) {
      const gone = next;
      next = next.nextSibling;
      gone.remove();
    }
  };

  /** A finger or button is down: what is under it must not change before its click. */
  let pressed = false;
  let refreshing = false;
  /** When a refresh last asked, whatever came of it. */
  let askedAt = 0;

  /**
   * Brings the screen shown up to date in place when it comes from an older copy. Nothing says so:
   * the figures change where they stand. Without an answer the screen stays as it is. Add site is
   * left alone: it has no figures, and its error is not on the page a GET answers.
   */
  const refresh = async () => {
    if (refreshing || document.visibilityState !== "visible") return;
    if (document.body.dataset.screen === "add" || Date.now() - shownAt < STALE_MS) return;
    refreshing = true;
    const entry = shown;
    const at = Date.now();
    askedAt = at;
    const text = await page(shownHref, true);
    while (pressed && entry === shown) await new Promise((done) => setTimeout(done, MARK_MS));
    refreshing = false;
    if (entry !== shown) {
      // Another screen came meanwhile: the answer is not its own.
      refresh();
      return;
    }
    if (text === null || at < shownAt) return;
    const doc = new DOMParser().parseFromString(text, "text/html");
    if (!doc.body.dataset.screen || files(doc) !== files(document)) return;
    // A bar being read is read on the new screen before it goes in, so a reading that did not
    // change is not written again (a screen reader would say it again).
    const charts = [...document.querySelectorAll("[data-chart]")];
    for (const chart of charts) {
      const id = chart.getAttribute("aria-describedby");
      const fresh = doc.querySelector(`[data-chart][aria-describedby="${id}"]`);
      if (fresh && chart.dataset.at !== undefined) show(fresh, Number(chart.dataset.at));
      // What the readout goes back to is the new screen's, not the one remembered.
      if (fresh && defaults.has(fresh)) defaults.set(chart, defaults.get(fresh));
      else defaults.delete(chart);
    }
    const focus = document.activeElement;
    patch(document.body, doc.body);
    // A row that moved lost the focus it had.
    if (focus?.isConnected && document.activeElement !== focus)
      focus.focus({ preventScroll: true });
    document.title = doc.title;
    shownAt = at;
    label();
  };

  /** Undoes the mark on a tapped tab, if there is one. */
  let unmark = () => {};

  /** Shows a tapped tab as selected while its screen is on the way. */
  const mark = (link) => {
    const nav = link.closest(".tabs, .tabbar, .rail nav");
    if (!nav) return;
    const on = nav.querySelector("[aria-current]");
    const value = on?.getAttribute("aria-current") || "page";
    on?.removeAttribute("aria-current");
    link.setAttribute("aria-current", value);
    unmark = () => {
      unmark = () => {};
      link.removeAttribute("aria-current");
      on?.setAttribute("aria-current", value);
    };
  };

  const open = async (link, byKey) => {
    const mine = ++turn;
    const href = link.href;
    const same = href === location.href;
    unmark();
    const slow = setTimeout(() => {
      if (mine === turn) mark(link);
    }, MARK_MS);
    const pending = page(href, same);
    const at = fetched.get(href)?.at ?? Date.now();
    const text = await pending;
    clearTimeout(slow);
    if (mine !== turn) return;
    unmark();
    const entry = same ? history.state : newEntry();
    const drawn = draw(text, entry.vigia, at, () => {
      if (!same) history.pushState(entry, "", href);
    });
    if (!drawn) {
      location.assign(href);
      return;
    }
    scrollTo(0, 0);
    // From the keyboard the focus stays on the same link where the new screen has it.
    const again = byKey
      ? [...document.links].find(
          (a) =>
            a.href === href && a.textContent === link.textContent && a.getClientRects().length > 0,
        )
      : null;
    (again || document.querySelector("#main"))?.focus({ preventScroll: true });
  };

  const inPlace = (link) =>
    link instanceof HTMLAnchorElement &&
    link.origin === location.origin &&
    !link.hash &&
    !link.target &&
    !link.hasAttribute("download") &&
    link.hasAttribute("href");
  const linkOf = (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    return link && inPlace(link) ? link : null;
  };

  /** Fetches the screens a tap can reach from here, the range and the tabs before the rows. */
  const ahead = async () => {
    if (document.visibilityState !== "visible" || navigator.connection?.saveData) return;
    const now = Date.now();
    for (const [href, { at }] of fetched) if (now - at >= KEEP_MS) fetched.delete(href);
    const mine = turn;
    const links = [
      ...document.querySelectorAll("a[href]:not(.card)"),
      ...document.querySelectorAll("a.card[href]"),
    ].filter((a) => inPlace(a) && a.href !== location.href && a.getClientRects().length > 0);
    const queue = [...new Set(links.map((a) => a.href))].slice(0, AHEAD);
    const lane = async () => {
      while (queue.length > 0 && mine === turn) await page(queue.shift());
    };
    await Promise.all(Array.from({ length: LANES }, lane));
  };

  if (!root.hasAttribute("data-plain-links")) {
    if (!history.state?.vigia) history.replaceState(newEntry(), "");
    shown = history.state.vigia;
    // Screens put back in place are scrolled here; a page the browser loads is scrolled by it.
    history.scrollRestoration = "manual";
    addEventListener("pagehide", () => {
      history.scrollRestoration = "auto";
    });
    addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      history.scrollRestoration = "manual";
      refresh();
    });
    let lifted;
    const lift = () => {
      // On touch the click follows the lift a moment later.
      clearTimeout(lifted);
      lifted = setTimeout(() => {
        pressed = false;
      }, MARK_MS);
    };
    let byKeys = false;
    addEventListener("keydown", () => {
      byKeys = true;
    });
    addEventListener("pointerdown", () => {
      clearTimeout(lifted);
      pressed = true;
      byKeys = false;
    });
    addEventListener("pointerup", lift);
    addEventListener("pointercancel", lift);
    setInterval(() => {
      if (Date.now() - Math.max(shownAt, askedAt) >= EVERY_MS && !navigator.connection?.saveData)
        refresh();
    }, STALE_MS);
    addEventListener("load", () => setTimeout(ahead, MARK_MS));
    document.addEventListener("visibilitychange", () => {
      refresh();
      ahead();
    });
    // The finger is down for about 100 ms before the click: a page not at hand starts then.
    document.addEventListener("pointerdown", (event) => {
      const link = linkOf(event);
      if (link && event.button === 0 && link.href !== location.href) page(link.href);
    });
    document.addEventListener("click", (event) => {
      const link = linkOf(event);
      if (!link || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(link, event.detail === 0);
    });
    addEventListener("popstate", async (event) => {
      const entry = event.state?.vigia;
      if (!entry) return;
      const mine = ++turn;
      unmark();
      const was = kept.get(entry);
      if (was && Date.now() - was.at < KEEP_MS) {
        put(was.nodes, was.title, was.screen, entry, was.at);
        if (byKeys) was.focus?.focus({ preventScroll: true });
      } else {
        const pending = page(location.href);
        const at = fetched.get(location.href)?.at ?? Date.now();
        const text = await pending;
        if (mine !== turn) return;
        if (!draw(text, entry, at)) {
          location.reload();
          return;
        }
      }
      scrollTo(0, was?.y ?? 0);
    });
  }
})();
