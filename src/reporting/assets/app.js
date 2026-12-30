// The dashboard's one script, loaded in the head so the theme is set before the first paint.
// It only adds the choice of a theme (R544), the graph (R526 to R528), the button that copies the code
// (R546), the lists for a day that is read (R531), the focus after a list is opened by keys (R541c), links
// that open in place, the way back to the screen seen before (R505), the small bar at the top of a phone
// (R551) and the small form of the one at its foot (R550), the notification switches (R451), the first
// visit of a new site when it comes (R546) and the copies of screens the worker answers page loads with
// (R470); every page is complete without it, and what needs it shows only with it (R506). A finger also
// pulls the total of a phone up to its graph and down again (R522) and a sheet away, and what changed
// between two screens moves there (R560).
(() => {
  const KEY = "vigia-theme";
  const root = document.documentElement;
  root.dataset.script = "";

  /** The theme chosen on this device; null to follow it. */
  const chosen = () => {
    try {
      const kept = localStorage.getItem(KEY);
      // 2.3 kept the device's own scheme beside it: {"theme":"dark","device":"light"}.
      const theme = kept?.startsWith("{") ? JSON.parse(kept).theme : kept;
      return theme === "light" || theme === "dark" ? theme : null;
    } catch {
      // No storage, or a value not written here.
      return null;
    }
  };
  /** Marks the theme chosen in Settings. */
  const showTheme = () => {
    for (const radio of document.querySelectorAll(".seg input"))
      radio.checked = radio.value === (root.dataset.theme ?? "auto");
  };
  /** The colours of the bars around the page, each for a scheme and a width (R552). */
  const bars = [...document.querySelectorAll("meta[name=theme-color]")].map((bar) => ({
    bar,
    media: bar.media,
  }));
  /** A theme that is chosen has its own bars, whatever the device's scheme. */
  const tint = () => {
    const picked = root.dataset.theme;
    for (const { bar, media: own } of bars) {
      const [clause, scheme] = /(?: and )?\(prefers-color-scheme: (\w+)\)/.exec(own) || [];
      if (!picked) bar.media = own;
      else bar.media = scheme === picked ? own.replace(clause, "") || "all" : "not all";
    }
  };
  const apply = (theme) => {
    if (theme) root.dataset.theme = theme;
    else delete root.dataset.theme;
    tint();
    showTheme();
  };

  apply(chosen());
  document.addEventListener("DOMContentLoaded", showTheme);
  document.addEventListener("change", ({ target }) => {
    if (!target.matches(".seg input")) return;
    const theme = target.value === "auto" ? null : target.value;
    try {
      if (theme) localStorage.setItem(KEY, theme);
      else localStorage.removeItem(KEY);
    } catch {
      // Storage refused: the choice holds for this page.
    }
    apply(theme);
  });
  // Chosen in another tab.
  addEventListener("storage", ({ key }) => {
    if (key === KEY || key === null) apply(chosen());
  });

  /**
   * Copies the code and says so. Without the clipboard API (a page not served over https or from
   * loopback) the selected line is copied the old way; where that fails too, it stays selected so it can
   * be copied by hand.
   */
  document.addEventListener("click", (event) => {
    const target = event.target;
    const button = target instanceof Element ? target.closest("[data-copy]") : null;
    const code = button?.parentElement?.querySelector("code");
    if (!code) return;
    const copied = () => say("Code copied");
    const refused = () => {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      let done = false;
      try {
        done = document.execCommand("copy");
      } catch {
        // No copy command here: the line stays selected.
      }
      if (done) copied();
      else say("Copying is blocked here. Select the text and copy it.");
    };
    const text = code.textContent || "";
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(copied, refused);
    else refused();
  });

  // The rest of a list, opened in place (R541c): its button goes, so after keys the focus goes on to
  // the first link, or button of a note, among the rows it opened.
  document.addEventListener("click", (event) => {
    const target = event.target;
    const button = target instanceof Element ? target.closest(".rest summary") : null;
    // Keys and screen readers press without a count of clicks.
    if (!button || event.detail > 0) return;
    event.preventDefault();
    button.parentElement.open = true;
    let row = button.closest("li").nextElementSibling;
    while (row && !row.querySelector("a, button")) row = row.nextElementSibling;
    row?.querySelector("a, button").focus();
  });

  // The graph (R526 to R528): what is read of a day, by finger, mouse or keys, and the days before.
  // A graph carries its own state, so that a screen put back is as it was left: `data-at` is the day
  // read, `data-held` the one that stays read once the finger, the pointer or the focus is gone.
  /** A press that moved less than this is a tap. */
  const TAP_PX = 6;
  /** The words of a note keep this far from its line and from the next one. */
  const NOTE_GAP = 8;
  /** The days before are shown on every graph that has them, until the app is loaded again (R526). */
  let compared = false;
  const graphsIn = (doc) => [...doc.querySelectorAll("[data-graph]")];
  const plotIn = (graph) => graph.querySelector(".plot");
  const columnsOf = (graph) => [...graph.querySelectorAll(".col")];
  const middle = (box) => box.left + box.width / 2;

  /** Puts the label over the day read, as far to a side as the edges let it. */
  const placeTag = (graph) => {
    const column = graph.querySelector(".col.on");
    if (!column) return;
    const [before, label] = graph.querySelector(".tag").children;
    const plot = graph.querySelector(".cols").getBoundingClientRect();
    const half = label.getBoundingClientRect().width / 2;
    const x = middle(column.getBoundingClientRect()) - plot.left - half;
    before.setAttribute("width", String(Math.max(0, Math.min(plot.width - 2 * half, x))));
  };

  /**
   * Shows the words of each note that fit beside its line, the newest first: to the right, else to the
   * left, as far as the edges, the words already shown and the lines that stand alone leave room
   * (R527). A line under words that are shown starts below them.
   */
  const placeNotes = (graph) => {
    const plot = graph.querySelector(".cols").getBoundingClientRect();
    const notes = [...graph.querySelectorAll(".col bdi")].reverse().map((words) => ({
      column: words.parentElement,
      x: middle(words.parentElement.getBoundingClientRect()) - plot.left,
      width: words.getBoundingClientRect().width + NOTE_GAP,
    }));
    const taken = [];
    for (const { column, x, width } of notes) {
      if (taken.some(([from, to]) => x > from && x < to)) {
        column.dataset.note = "under";
        continue;
      }
      const right = Math.min(plot.width, ...taken.map(([from]) => from).filter((at) => at >= x));
      const left = Math.max(0, ...taken.map(([, to]) => to).filter((at) => at <= x));
      const side = x + width <= right ? "right" : x - width >= left ? "left" : null;
      if (side === null) delete column.dataset.note;
      else column.dataset.note = side;
      taken.push([
        x - NOTE_GAP - (side === "left" ? width : 0),
        x + NOTE_GAP + (side === "right" ? width : 0),
      ]);
    }
  };
  const placeWords = (graph) => {
    placeNotes(graph);
    placeTag(graph);
  };
  /** Told before the first paint of a graph and whenever its width changes. */
  const sized = new ResizeObserver((entries) => {
    for (const { target } of entries) if (target.isConnected) placeWords(target.parentElement);
  });

  /** What the label and a screen reader say of a graph: the day read, or the range's total. */
  const sayDay = (graph) => {
    const plot = plotIn(graph);
    const columns = columnsOf(graph);
    const at = columns.findIndex((column) => column.classList.contains("on"));
    let text = plot.dataset.total;
    if (at >= 0) {
      const { name, says, earlier, notes } = columns[at].dataset;
      const read = [name, says, compared ? earlier : undefined].filter(Boolean).join(", ");
      // The notes last, apart: their direction of writing is their own.
      const own = document.createElement("bdi");
      own.textContent = notes ?? "";
      // Beside the rows, which say the figures, the label is the day alone.
      const label = graph.closest(".total") ? name : read;
      graph.querySelector(".tag span").replaceChildren(notes ? `${label}, ` : label, own);
      text = notes ? `${read}, ${notes}` : read;
      placeTag(graph);
    }
    // Only what is new is written: a screen reader says it again whenever it is.
    const value = { "aria-valuenow": at < 0 ? columns.length : at + 1, "aria-valuetext": text };
    for (const [key, now] of Object.entries(value))
      if (plot.getAttribute(key) !== String(now)) plot.setAttribute(key, String(now));
  };

  /**
   * The one place where a day is read, held and let go: `day` is the one to read and `held` the one to
   * hold, null for none. The graph shows it, and the event tells the rest of the screen: `detail` is
   * the day read and whether it is held, a day by its key ("2026-12-07", or "2026-12" for a month).
   */
  const readDay = (graph, day, held = graph.dataset.held ?? null) => {
    const was = { at: graph.dataset.at ?? null, held: graph.dataset.held ?? null };
    if (was.at === day && was.held === held) return;
    for (const [key, value] of [
      ["at", day],
      ["held", held],
    ]) {
      if (value === null) delete graph.dataset[key];
      else graph.dataset[key] = value;
    }
    if (was.at !== day) {
      for (const column of columnsOf(graph))
        column.classList.toggle("on", column.dataset.day === day);
      sayDay(graph);
    }
    graph.dispatchEvent(
      new CustomEvent("vigia:day", {
        bubbles: true,
        detail: { day, held: day !== null && held === day },
      }),
    );
  };
  /** Back to the day that is held, or to none. */
  const rest = (graph) => readDay(graph, graph.dataset.held ?? null);
  /** Lets the day read or held on the screen go; false when there was none. */
  const letGo = () => {
    const reading = graphsIn(document).filter((graph) => graph.dataset.at !== undefined);
    for (const graph of reading) readDay(graph, null, null);
    return reading.length > 0;
  };

  /** Shows or hides the days before: the server drew the graph for both, so each height is swapped. */
  const compare = (doc) => {
    for (const button of doc.querySelectorAll("[data-compare]"))
      button.setAttribute("aria-pressed", String(compared));
    for (const graph of graphsIn(doc)) {
      if (graph.hasAttribute("data-compared") === compared || !graph.querySelector(".was"))
        continue;
      graph.toggleAttribute("data-compared", compared);
      for (const part of graph.querySelectorAll("[data-beside]")) {
        const height = part.getAttribute("height");
        part.setAttribute("height", part.dataset.beside);
        part.dataset.beside = height;
      }
      if (graph.dataset.at !== undefined) sayDay(graph);
    }
  };

  /**
   * Makes the graphs of a page controls, with what the reader had set: on the screen shown, or on a
   * fetched one before its figures go in, which then keeps the day `from` holds (R566).
   */
  const equip = (doc, from = []) => {
    graphsIn(doc).forEach((graph, i) => {
      const plot = plotIn(graph);
      if (plot.getAttribute("role") !== "slider") {
        plot.setAttribute("role", "slider");
        plot.setAttribute("aria-label", plot.dataset.keys);
        plot.setAttribute("aria-valuemin", "1");
        plot.setAttribute("aria-valuemax", String(columnsOf(graph).length));
        plot.tabIndex = 0;
        sayDay(graph);
      }
      const { at = null, held = null } = from[i]?.dataset ?? {};
      const has = (day) => columnsOf(graph).some((column) => column.dataset.day === day);
      if (has(at)) readDay(graph, at, has(held) ? held : null);
    });
    for (const button of doc.querySelectorAll("[data-compare][hidden]")) {
      button.hidden = false;
      button.previousElementSibling.hidden = true;
    }
    compare(doc);
  };
  /** The graphs of the screen that has just been put in the document. */
  const showGraphs = () => {
    equip(document);
    sized.disconnect();
    for (const graph of graphsIn(document)) sized.observe(plotIn(graph));
  };
  document.addEventListener("DOMContentLoaded", showGraphs);
  // The words are measured again in the typeface that came.
  document.fonts.addEventListener("loadingdone", () => graphsIn(document).forEach(placeWords));

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-compare]")) {
      compared = !compared;
      move.watch("figures", true);
      compare(document);
      move.on();
      return;
    }
    // The cross beside the day over a list (R530); it goes with the day, so after keys the focus is
    // the graph's again.
    if (target?.closest("[data-let-go]")) {
      const [graph] = graphsIn(document);
      letGo();
      if (event.detail === 0) plotIn(graph).focus({ preventScroll: true });
      return;
    }
    // A press beside the graph, on the ground it stands on, lets the day go (R530).
    const ground = target?.closest(".plot, a, button, summary") ? null : target?.closest("section");
    if (ground?.querySelector("[data-graph][data-at]")) letGo();
  });

  const graphAt = (event) =>
    event.target instanceof Element
      ? (event.target.closest(".plot[role=slider]")?.parentElement ?? null)
      : null;
  const dayAt = (graph, x) => {
    const box = plotIn(graph).getBoundingClientRect();
    const columns = columnsOf(graph);
    const at = Math.floor(((x - box.left) / box.width) * columns.length);
    return columns[Math.max(0, Math.min(columns.length - 1, at))].dataset.day;
  };
  /** Where the finger or the button went down on a graph; null while it is up. */
  let down = null;
  document.addEventListener("pointerdown", (event) => {
    const graph = event.button === 0 ? graphAt(event) : null;
    if (!graph) return;
    down = { x: event.clientX, y: event.clientY, graph };
    plotIn(graph).setPointerCapture(event.pointerId);
    readDay(graph, dayAt(graph, event.clientX));
  });
  document.addEventListener("pointermove", (event) => {
    const graph = graphAt(event);
    if (graph && (event.pointerType === "mouse" || down?.graph === graph))
      readDay(graph, dayAt(graph, event.clientX));
  });
  document.addEventListener("pointerup", (event) => {
    const from = down;
    down = null;
    if (from === null) return;
    const { graph } = from;
    const tap = Math.hypot(event.clientX - from.x, event.clientY - from.y) < TAP_PX;
    const day = dayAt(graph, event.clientX);
    // A tap holds the day, and lets it go when it was held; a finger that was drawn along lets go.
    if (tap) {
      const held = graph.dataset.held === day ? null : day;
      readDay(graph, held, held);
    } else if (event.pointerType !== "mouse") rest(graph);
  });
  // The page scrolls under the finger, or the pointer is taken away: the reading ends.
  document.addEventListener("pointercancel", () => {
    if (down) rest(down.graph);
    down = null;
  });
  document.addEventListener("pointerout", (event) => {
    const graph = graphAt(event);
    if (graph && !down && !plotIn(graph).contains(event.relatedTarget)) rest(graph);
  });
  document.addEventListener("focusout", (event) => {
    const graph = graphAt(event);
    if (graph) rest(graph);
  });
  document.addEventListener("keydown", (event) => {
    // Over a sheet the keys are the sheet's: Escape closes it and leaves the day.
    if (sheet) return;
    if (event.key === "Escape") {
      if (!document.querySelector("details[data-pick][open]") && letGo()) event.preventDefault();
      return;
    }
    const graph = graphAt(event);
    if (!graph || event.ctrlKey || event.metaKey || event.altKey) return;
    const days = columnsOf(graph).map((column) => column.dataset.day);
    const { at: day, held } = graph.dataset;
    const last = days.length - 1;
    const at = day === undefined ? null : days.indexOf(day);
    const next = {
      ArrowLeft: at === null ? last : Math.max(0, at - 1),
      ArrowRight: at === null ? last : Math.min(last, at + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      // A day that is held moves along with the keys.
      readDay(graph, days[next], held === undefined ? null : days[next]);
    } else if ((event.key === "Enter" || event.key === " ") && day !== undefined) {
      event.preventDefault();
      readDay(graph, day, held === day ? null : day);
    }
  });

  // Overview (R520 to R523). Until the app is loaded again the sites keep the order chosen, on the way
  // through the other screens too. The graph of all visits stays open or closed as the reader left it, in
  // a tab after a load too: a phone short of memory loads the app again when the reader comes back to it.
  // Beside the list the graph is that of the site pointed at.
  const WIDE = matchMedia("(min-width: 1000px)");
  /** A pointer that only passes over a row changes nothing; one that leaves is not kept waiting. */
  const POINT_MS = 70;
  const LEAVE_MS = 90;
  const SVG = "http://www.w3.org/2000/svg";
  /** The order chosen, as an address says it; empty for the most visits first. */
  let order = "";
  /** A tab, or an installed app, notes there that the graph of a phone is open. */
  const OPENED = "vigia-graph-open";
  const openedBefore = () => {
    try {
      return sessionStorage.getItem(OPENED) !== null;
    } catch {
      return false;
    }
  };
  /** Whether the graph of a phone is open: closed until the reader opens it, also after a load (R522). */
  let opened = openedBefore();
  const setOpened = (open) => {
    opened = open;
    try {
      if (open) sessionStorage.setItem(OPENED, "1");
      else sessionStorage.removeItem(OPENED);
    } catch {
      // Nothing is noted: a load closes it.
    }
  };

  /**
   * Takes the order from the address of Overview; on the other screens of the app the links to it,
   * which the server wrote without one, get the order chosen (R521).
   */
  const keepOrder = (doc, href) => {
    if (doc.body.dataset.screen === "home") {
      const asked = new URL(href).searchParams.get("order");
      order = asked === "change" || asked === "name" ? asked : "";
      return;
    }
    for (const link of doc.querySelectorAll('a[href="/"], a[href^="/?"]')) {
      const query = new URLSearchParams(link.getAttribute("href").slice(2));
      query.delete("order");
      const parts = [order && `order=${order}`, query.toString()].filter(Boolean);
      link.setAttribute("href", parts.length > 0 ? `/?${parts.join("&")}` : "/");
    }
  };
  /** Gives the screen that has just been put in the document what the reader had set. */
  const showOverview = () => {
    hand.drop();
    keepOrder(document, location.href);
    const graph = document.querySelector(".total details");
    if (graph) graph.open = opened;
  };
  document.addEventListener("DOMContentLoaded", showOverview);
  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("summary") : null;
    const total = button?.closest(".total");
    if (total) {
      setOpened(!button.parentElement.open);
      if (hand.turn(total, opened)) event.preventDefault();
    }
    // The button of the list is gone once pressed: after keys the first row it opened has the focus.
    if (!button?.closest(".more-sites") || event.detail > 0) return;
    event.preventDefault();
    button.parentElement.open = true;
    button.closest("li").nextElementSibling.querySelector("a").focus();
  });

  /** The row whose site has the graph, and what gives the graph back to all sites. */
  let pointed = null;
  let unpoint = () => {};
  /** Writes the line over the graph again from the row it is of, which may show a day meanwhile. */
  let retell = () => {};
  let aiming = 0;
  /** The lines of a scale: "50:73.3 100:46.5", their visits and how far from the top they are. */
  const linesOf = (scale) =>
    scale
      .split(" ")
      .filter(Boolean)
      .flatMap((one) => {
        const [words, y] = one.split(":");
        const line = document.createElementNS(SVG, "line");
        const text = document.createElementNS(SVG, "text");
        for (const [key, value] of [
          ["x2", "100%"],
          ["y1", `${y}%`],
          ["y2", `${y}%`],
        ])
          line.setAttribute(key, value);
        text.setAttribute("x", "100%");
        text.setAttribute("y", `${y}%`);
        text.textContent = words;
        return [line, text];
      });
  /**
   * Turns the graph beside the list into that of a row's site, in its colour, with the line over it
   * (R523); null gives it back to all sites. The days are in the row, so nothing is asked for.
   */
  const point = (row) => {
    clearTimeout(aiming);
    if (row === pointed) return;
    unpoint();
    const total = document.querySelector(".total");
    if (!row || !total) return;
    const graph = total.querySelector("[data-graph]");
    const scale = graph.querySelector(".scale");
    const line = total.querySelector(".total-line");
    const days = row.dataset.days.split(" ");
    const most = Math.max(1, ...days.map((day) => Number(day) || 0));
    const colour = [...row.classList].find((name) => name.startsWith("site-"));
    const columns = columnsOf(graph).map((column) => {
      const bar = column.querySelector(".bar");
      return { column, bar, name: column.className, height: bar.getAttribute("height") };
    });
    const lines = [...scale.childNodes];

    columns.forEach(({ column, bar }, i) => {
      column.classList.toggle("none", days[i] === "-");
      column.classList.toggle("zero", days[i] === "0");
      bar.setAttribute("height", `${((Number(days[i]) || 0) / most) * 100}%`);
    });
    graph.classList.add("own", colour);
    scale.replaceChildren(...linesOf(row.dataset.scale));
    const own = line.cloneNode(true);
    const [name, figure, words] = own.children;
    // The row says it already.
    own.setAttribute("aria-hidden", "true");
    name.textContent = row.querySelector(".nm").textContent;
    retell = () => {
      figure.textContent = row.querySelector(".v").textContent;
      words.replaceChildren(...row.querySelector(".c").cloneNode(true).childNodes);
    };
    retell();
    line.hidden = true;
    line.after(own);

    pointed = row;
    unpoint = () => {
      pointed = null;
      unpoint = () => {};
      retell = () => {};
      for (const { column, bar, name: was, height } of columns) {
        const read = column.classList.contains("on");
        column.className = was;
        column.classList.toggle("on", read);
        bar.setAttribute("height", height);
      }
      graph.classList.remove("own", colour);
      scale.replaceChildren(...lines);
      own.remove();
      line.hidden = false;
    };
  };
  const aim = (row) => {
    clearTimeout(aiming);
    const turn = () => move.turn(() => point(row));
    if (row !== pointed) aiming = setTimeout(turn, row ? POINT_MS : LEAVE_MS);
  };
  /** The row of a counted site an event is on, where the graph stands beside the list. */
  const rowAt = (target) =>
    WIDE.matches && target instanceof Element ? target.closest(".site[data-days]") : null;
  // Only a mouse points: a tap, also on a wide touch screen, opens the site.
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "mouse") aim(rowAt(event.target));
  });
  document.addEventListener("pointerout", (event) => {
    if (event.relatedTarget === null) aim(null);
  });
  document.addEventListener("focusin", (event) => {
    const row = rowAt(event.target);
    if (row?.matches(":focus-visible")) aim(row);
  });
  document.addEventListener("focusout", (event) => {
    if (rowAt(event.target)) aim(null);
  });
  WIDE.addEventListener("change", () => point(null));

  // A day that is read (R530 to R538): every row, band and figure that has a value for it shows it, from
  // the days that came with the page. What the server wrote is laid aside as it is and put back once the
  // day is let go, before the screen is left and before new figures come in: nothing is worked out twice.
  // The words and figures are the server's own (`figures`, made of ui/figures.ts).
  const { barPieces, changeTone, dayChangeWords, formatNumber } = figures;
  const { newWords, percentOf, rowFigure, share, siteDayWords } = figures;
  /** Rows out of sight that are written in one frame: a slow phone has time for the graph beside them. */
  const ROWS_A_FRAME = 10;
  /** Visits by day; null for a day that was not counted. */
  const daysIn = (text) => text.split(" ").map((one) => (one === "-" ? null : Number(one)));
  const later = (make) => {
    let made;
    return () => {
      made ??= make();
      return made;
    };
  };

  /** What the server sent of each element that shows a day: its nodes, and the attributes changed. */
  const sentNodes = new Map();
  const sentMarks = new Map();
  const rewrite = (el, ...nodes) => {
    if (!sentNodes.has(el)) sentNodes.set(el, [...el.childNodes]);
    // From day to day most stay a word or a figure, and many stay the same one.
    else if (nodes.length === 1 && typeof nodes[0] === "string" && el.childNodes.length === 1) {
      const [text] = el.childNodes;
      if (text.nodeType === Node.TEXT_NODE) {
        if (text.data !== nodes[0]) text.data = nodes[0];
        return;
      }
    }
    el.replaceChildren(...nodes);
  };
  const setMark = (el, name, value) => {
    if (value === null) el.removeAttribute(name);
    else el.setAttribute(name, value);
  };
  const remark = (el, name, value) => {
    const had = sentMarks.get(el) ?? new Map();
    if (!had.has(name)) had.set(name, el.getAttribute(name));
    sentMarks.set(el, had);
    if (el.getAttribute(name) !== value) setMark(el, name, value);
  };

  const piece = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = text;
    return el;
  };
  /** A figure as a row shows it and as it is spoken, the same nodes as `spoken` of ui/lists.ts. */
  const writeFigure = (el, visits) => {
    const shown = visits === null ? "–" : rowFigure(visits);
    const full = visits === null ? "not counted" : formatNumber(visits);
    if (shown === full) return rewrite(el, shown);
    const seen = piece("span", "", shown);
    seen.setAttribute("aria-hidden", "true");
    rewrite(el, seen, piece("span", "sr", full));
  };

  /** A row with a bar: its figure, its share and the length of the bar (R515). */
  const sourceRow = (el) => {
    const parts = later(() => ({
      days: daysIn(el.dataset.days),
      whole: daysIn(el.closest("[data-whole]").dataset.whole),
      figure: el.querySelector(".count"),
      part: el.querySelector(".part"),
      bar: el.querySelector(".track svg"),
    }));
    const draw = (at) => {
      const { days, whole, figure, part, bar } = parts();
      const visits = days[at];
      writeFigure(figure, visits);
      rewrite(part, visits === null ? "" : share(visits, whole[at] ?? 0));
      remark(bar, "width", `${percentOf(visits ?? 0, whole[at] ?? 0)}%`);
    };
    return { el, draw };
  };
  /** A row of a page: its figure. */
  const pageRow = (el) => {
    const days = later(() => daysIn(el.dataset.days));
    return { el, draw: (at) => writeFigure(el.querySelector(".count b"), days()[at]) };
  };
  /** A band: the length of each part and its share of the day (R541). */
  const bandRow = (el) => {
    const parts = later(() =>
      [...el.querySelectorAll("[data-days]")].map((name, i) => ({
        days: daysIn(name.dataset.days),
        figure: name.querySelector("b"),
        bar: el.querySelectorAll(".band svg")[i],
      })),
    );
    const draw = (at) => {
      const whole = parts().reduce((sum, { days }) => sum + (days[at] ?? 0), 0);
      for (const { days, figure, bar } of parts()) {
        const visits = days[at];
        rewrite(figure, visits === null ? "–" : share(visits, whole));
        remark(bar, "width", `${percentOf(visits ?? 0, whole)}%`);
      }
    };
    return { el, draw };
  };

  /** The days of a site, or of all of them, and what is usual on each (R533). */
  const usualsIn = ({ dataset }, days) => ({
    days: daysIn(days),
    usual: daysIn(dataset.usual),
    fresh: dataset.new ? daysIn(dataset.new) : [],
    soFar: Number(dataset.soFar),
  });
  /** What a day changed, today on both sides up to the hours that have ended (R534); null without a usual. */
  const changeOn = ({ days, usual, fresh, soFar }, at, running) => {
    if (days[at] === null || usual[at] === null) return null;
    const now = running ? soFar : days[at] - (fresh[at] ?? 0);
    return { diff: now - usual[at], before: usual[at] };
  };
  /** A site: its figure, what changed against its usual and its bar, whose mark is that usual (R514). */
  const siteRow = (el, all) => {
    const own = all.find((site) => site.el === el);
    const [name, figure, words, bar] = [".nm", ".v", ".c", ".bar"].map((q) => el.querySelector(q));
    /** The pieces of its bar, the same ones from day to day. */
    const drawn = Array.from({ length: 3 }, () => document.createElementNS(SVG, "svg"));
    const draw = (at, { running, usual }) => {
      const visits = own.days[at];
      const change = changeOn(own, at, running);
      const tone = change && changeTone(change);
      const said = visits === null ? "not counted" : change ? dayChangeWords(change.diff) : "";
      const most = Math.max(
        ...all.map(({ days, usual: before }) => Math.max(days[at], before[at])),
      );
      const pieces = visits === null ? [] : barPieces(visits, change?.before ?? null, most);
      rewrite(figure, visits === null ? "–" : rowFigure(visits));
      rewrite(words, tone ? piece("b", tone, said) : said);
      remark(words, "class", change ? "c" : "c none");
      pieces.forEach(([kind, width], i) => {
        drawn[i].setAttribute("class", kind);
        drawn[i].setAttribute("width", `${width}%`);
      });
      const count = sentNodes.has(bar) ? bar.childElementCount : -1;
      if (count !== pieces.length) rewrite(bar, ...drawn.slice(0, pieces.length));
      const told = siteDayWords(name.textContent, visits, change?.diff ?? null, usual);
      remark(el, "aria-label", told);
    };
    return { el, draw };
  };

  /** The rows of the screen shown, each with how it draws a day. */
  const rowsOf = () => {
    const all = (what) => [...document.querySelectorAll(what)];
    const sites = all(".site[data-days]").map((el) => ({ el, ...usualsIn(el, el.dataset.days) }));
    return [
      ...sites.map(({ el }) => siteRow(el, sites)),
      ...all(".src[data-days]").map(sourceRow),
      ...all(".page-row[data-days]").map(pageRow),
      ...all(".band-of").map(bandRow),
    ];
  };

  /** What stands once on a screen: the day over each list, the total and the small bar at the top. */
  const drawAround = (graph, column, at) => {
    const { name, short } = column.dataset;
    const running = column.classList.contains("now");
    for (const button of document.querySelectorAll("[data-let-go]")) {
      const all = document.querySelector(".lengths [aria-current]").getAttribute("aria-label");
      const whole = button.closest(".caption") && !running;
      rewrite(button.querySelector("span"), whole ? name : short);
      remark(button, "aria-label", `${short}, back to all ${all}`);
    }

    const visits = daysIn(graph.dataset.days)[at];
    const shown = visits === null ? "–" : rowFigure(visits);
    const bar = document.querySelector(".top-bar .when");
    if (bar) {
      rewrite(bar, short);
      rewrite(bar.nextElementSibling, shown);
    }

    const total = graph.closest(".total");
    if (!total) return { running, usual: "" };
    const legend = document.querySelector(".stands-for");
    const usual = legend.dataset.usual.split("|")[at];
    const own = usualsIn(total, graph.dataset.days);
    const change = changeOn(own, at, running);
    const added = change && newWords(own.fresh[at] ?? 0);
    rewrite(legend.querySelector("span"), usual);
    remark(legend, "hidden", own.usual[at] === null ? "" : null);
    for (const line of total.querySelectorAll(".total-line:not([aria-hidden]), summary")) {
      const figure = line.querySelector(":scope > b");
      rewrite(figure, shown);
      remark(figure, "aria-label", visits === null ? "not counted" : formatNumber(visits));
      rewrite(
        line.querySelector(".words"),
        change ? dayChangeWords(change.diff) : "",
        ...(added ? [" ", piece("span", "added", added)] : []),
      );
    }
    return { running, usual };
  };

  /** The day the screen shows: which column it is, its rows, and those that do not show it yet. */
  let reading = null;
  let frame = 0;
  /** Everything as the server sent it. */
  const asSent = () => {
    cancelAnimationFrame(frame);
    if (reading === null) return;
    reading = null;
    for (const [el, nodes] of sentNodes) el.replaceChildren(...nodes);
    for (const [el, marks] of sentMarks)
      for (const [name, value] of marks) setMark(el, name, value);
    sentNodes.clear();
    sentMarks.clear();
    document.body.removeAttribute("data-day");
    retell();
  };
  const inSight = ({ el }) => {
    const { top, bottom } = el.getBoundingClientRect();
    return bottom > top && bottom > 0 && top < innerHeight;
  };
  /**
   * Brings the screen to the day its graph has. While a finger moves along it only what is in sight has
   * to keep up: the rows out of sight follow, some in each frame, or `whole` all at once.
   */
  const follow = (whole = false) => {
    cancelAnimationFrame(frame);
    const graph = document.querySelector("[data-graph][data-at]");
    const columns = graph ? columnsOf(graph) : [];
    const at = columns.findIndex((column) => column.dataset.day === graph.dataset.at);
    if (at < 0) return asSent();
    let now = ROWS_A_FRAME;
    if (reading?.at !== at) {
      light(null);
      const rows = reading?.rows ?? rowsOf();
      const seen = whole ? rows : rows.filter(inSight);
      const rest = whole ? [] : rows.filter((row) => !seen.includes(row));
      document.body.setAttribute("data-day", "");
      reading = { at, rows, due: [...seen, ...rest], words: drawAround(graph, columns[at], at) };
      now = seen.length;
    }
    for (const row of reading.due.splice(0, now)) row.draw(at, reading.words);
    retell();
    if (reading.due.length > 0) frame = requestAnimationFrame(() => follow());
  };
  document.addEventListener("vigia:day", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => move.figuresIn(follow));
  });

  /** The row whose part of every column is lit (R538). */
  let lit = null;
  /** Lights a row's part of the columns, where the rows are parts of them; null puts it out. */
  const light = (row) => {
    if (row === lit) return;
    lit = row;
    const graph = document.querySelector("[data-graph][data-parts]");
    if (!graph) return;
    for (const part of graph.querySelectorAll(".lit")) part.remove();
    graph.toggleAttribute("data-lit", row !== null);
    if (row === null) return;
    // The graph may still be that of a site.
    point(null);
    const all = daysIn(graph.dataset.days);
    const own = daysIn(row.dataset.days);
    columnsOf(graph).forEach((column, i) => {
      if (!own[i] || !all[i]) return;
      const bar = column.querySelector(".bar");
      const part = document.createElementNS(SVG, "svg");
      part.setAttribute("class", "lit");
      const height = Number.parseFloat(bar.getAttribute("height")) * Math.min(1, own[i] / all[i]);
      part.setAttribute("height", `${height}%`);
      bar.after(part);
    });
  };
  /** The row an event is on that can light its part: when wide, and not while a day is read. */
  const partAt = (target) =>
    WIDE.matches && target instanceof Element && !document.querySelector("[data-graph][data-at]")
      ? target.closest(".src[data-days], .page-row[data-days]")
      : null;
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "mouse") light(partAt(event.target));
  });
  document.addEventListener("pointerout", (event) => {
    if (event.relatedTarget === null) light(null);
  });
  document.addEventListener("focusin", (event) => {
    const row = partAt(event.target);
    light(row?.matches(":focus-visible") ? row : null);
  });
  document.addEventListener("focusout", (event) => {
    if (event.target === lit) light(null);
  });
  WIDE.addEventListener("change", () => light(null));

  // Movement (R560 to R567, R575): the frame stands still and only what changed moves. The next screen
  // is in the document first, whole and in use, and what is drawn of it is then led there from where it
  // was drawn before. So nothing waits for the movement, and when it fails the screen is there all the
  // same (R565). Pieces are told apart by where they stand and by the names the server gave them
  // (`data-part`, `data-row`, the day of a column), never by their words. All places are read before
  // anything is written, a movement ends by itself, and it leaves nothing behind in a screen.
  const move = (() => {
    /** How far what is new comes from, in px, by the way to it (R561); in a list that stays, a row. */
    const WAYS = { figures: [0, 0], tab: [0, 10], deeper: [22, 0], back: [-22, 0] };
    const ROW_WAY = [0, 8];
    /** The dates of a step in time come from its side. */
    const STEP_PX = 14;
    /** On another screen a piece further from its old place than this is another one. */
    const NEAR_PX = 24;
    /** What stood out of sight and further away than this is not led from there. */
    const FAR_PX = 240;
    /** Less than this apart, two screens stand at the same height, and so do the feet of two graphs. */
    const SAME_PX = 4;
    /** The mark of the side list does not run past a long list. */
    const SLIDE_PX = 200;

    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const asleep = () => calm.matches || document.hidden;
    /** The times and easings of R560, from tokens.css. */
    const readPace = () => {
      const style = getComputedStyle(root);
      const read = (kind, names, as) =>
        Object.fromEntries(names.map((name) => [name, as(style, `--${kind}-${name}`)]));
      const times = [
        ...["out", "wait", "meet", "in", "count", "place", "bar", "far"],
        ...["beside", "notes", "before"],
      ];
      return {
        times: read("time", times, (from, name) => Number.parseFloat(from.getPropertyValue(name))),
        eases: read("ease", ["in", "place", "beside"], (from, name) =>
          from.getPropertyValue(name).trim(),
        ),
      };
    };
    let paces = null;
    const pace = () => {
      paces ??= readPace();
      return paces;
    };

    // ----- what runs

    /** The animations under way in the screen, each with what is put away at its end. */
    const moving = new Map();
    /** The bars that grow or shrink: a new length takes the place of the one before. */
    const stretching = new WeakMap();
    /** The copies of what is gone. They end by themselves, also when another change comes meanwhile. */
    const veils = new Set();
    /** The figures that count: from, to, what follows the number, and since when. */
    const counts = new Map();

    const drop = (animation) => {
      const done = moving.get(animation);
      moving.delete(animation);
      animation.cancel();
      done?.();
    };
    /** What `done` puts away is put there after this: where nothing moves, nothing stays behind. */
    const play = (el, frames, { time = "in", ease = "in", wait, done, ...more } = {}) => {
      const { times, eases } = pace();
      const animation = el.animate(frames, {
        duration: times[time],
        delay: wait ? times[wait] : 0,
        easing: eases[ease] ?? ease,
        fill: "backwards",
        ...more,
      });
      moving.set(animation, done);
      animation.onfinish = () => {
        moving.delete(animation);
        done?.();
      };
      return animation;
    };
    /** How long what is new waits: until the old has gone, or only until it is half gone. */
    let newWait = "wait";
    /** Comes in from a little aside. */
    const enter = (el, [x, y] = WAYS.figures, wait = newWait) =>
      play(el, [{ opacity: 0, ...(x || y ? { translate: `${x}px ${y}px` } : {}) }, {}], { wait });
    /** Goes to its place from another one, and to its size. */
    const glide = (el, x, y, scale = 1) => {
      const transformOrigin = "0 0";
      play(
        el,
        [
          { transform: `translate(${x}px, ${y}px) scale(${scale})`, transformOrigin },
          { transform: "none", transformOrigin },
        ],
        { time: "place", ease: "place" },
      );
    };
    /**
     * A bar or a column goes to its length from another one, both in px. It is drawn longer or shorter,
     * which costs no layout; a mark, whose end alone is seen, is moved. What stands beside or over a bar
     * of a band or of a week goes along with it, so those do change their size.
     */
    const stretch = (el, side, from, to, how = { time: "bar", ease: "place" }) => {
      const before = stretching.get(el);
      if (moving.has(before)) drop(before);
      const up = side === "height";
      const start = () => {
        if (el.closest(".band, .week")) return { [side]: `${from}px` };
        if (el.matches(".was"))
          return { transform: up ? `translateY(${to - from}px)` : `translateX(${from - to}px)` };
        return { transform: `scale${up ? "Y" : "X"}(${from / to})` };
      };
      const transformOrigin = el.matches(".note") ? "top" : up ? "bottom" : "left";
      stretching.set(el, play(el, [{ ...start(), transformOrigin }, { transformOrigin }], how));
    };

    // Numbers count in what is drawn alone: the element holds the end from the start, and its place is
    // that of the end. What counts is drawn over it (`data-count`, app.css).
    const PLAIN = /^([\d,]+)(%?)$/;
    const written = (figure) => figure.firstChild?.textContent ?? "";
    const drawn = (figure) => figure.dataset.count ?? written(figure);
    /** The width of each digit in the type of the main figure, in em: there they differ. */
    const digits = later(() => {
      const { fontFamily, fontSize, fontWeight, letterSpacing } = getComputedStyle(
        document.querySelector(".figure"),
      );
      const ink = document.createElement("canvas").getContext("2d");
      ink.font = `${fontWeight} 100px ${fontFamily}`;
      const widths = Array.from({ length: 10 }, (_, digit) => ink.measureText(digit).width / 100);
      const mean = (widths.reduce((sum, one) => sum + one) / 10 + Math.max(...widths)) / 2;
      const apart = (Number.parseFloat(letterSpacing) || 0) / Number.parseFloat(fontSize);
      return { widths, mean, apart };
    });
    /** Has them measured while nothing goes on, not in the first frame that counts. */
    const measure = () => {
      if (!asleep() && document.querySelector(".figure")) globalThis.requestIdleCallback?.(digits);
    };
    document.addEventListener("DOMContentLoaded", measure);
    /**
     * The main figure on its way: each digit has a place of its own, or it would tremble. It goes from
     * the width of the digit that was there to that of the one that comes, by way of one for all.
     */
    const places = (text, from, to, part) => {
      const { widths, mean, apart } = digits();
      const [old, end] = [from, to].map((one) => one.replace(/\D/g, ""));
      const even = Math.min(1, part / 0.2, (1 - part) / 0.3);
      let left = text.replace(/\D/g, "").length;
      return [...text].map((sign) => {
        if (!/\d/.test(sign)) return sign;
        const [was, next] = [old, end].map((all) => widths[all.at(-left) ?? sign] ?? widths[sign]);
        left -= 1;
        const own = was + (next - was) * part;
        const place = document.createElement("i");
        place.textContent = sign;
        place.style.width = `${own + (mean - own) * even + apart}em`;
        return place;
      });
    };
    const uncount = (figure) => {
      counts.delete(figure);
      delete figure.dataset.count;
      figure.querySelector(".digits")?.remove();
    };
    let ticking = 0;
    const tick = (now) => {
      ticking = 0;
      for (const [figure, count] of counts) {
        if (count.since === undefined) {
          // Its first frame, which the new screen comes in too, shows what was there already.
          count.since = now;
          continue;
        }
        const part = Math.min(1, (now - count.since) / pace().times.count);
        if (part === 1) {
          uncount(figure);
          continue;
        }
        const value = count.from + (count.to - count.from) * (1 - (1 - part) ** 3);
        const text = formatNumber(Math.round(value)) + count.unit;
        if (figure.dataset.count !== text) figure.dataset.count = text;
        count.places?.replaceChildren(...places(text, count.start, count.end, part));
      }
      if (counts.size > 0) nextTick();
    };
    const nextTick = () => {
      if (ticking === 0) ticking = requestAnimationFrame((now) => safely(() => tick(now)));
    };
    /** Lets a figure count to what it says from what was drawn; false where one is no plain number. */
    const count = (figure, start) => {
      const end = written(figure);
      const [was, is] = [start, end].map((text) => PLAIN.exec(text));
      uncount(figure);
      if (!was || !is || was[2] !== is[2]) return false;
      if (start === end) return true;
      const [from, to] = [was, is].map(([, number]) => Number(number.replaceAll(",", "")));
      const counting = { from, to, unit: is[2], start, end };
      figure.dataset.count = start;
      if (figure.matches(".figure")) {
        counting.places = figure.appendChild(piece("span", "digits", start));
        counting.places.setAttribute("aria-hidden", "true");
      }
      counts.set(figure, counting);
      nextTick();
      return true;
    };

    /** Ends what moves in the screen: it stands where it belongs. */
    const stop = () => {
      for (const animation of [...moving.keys()]) drop(animation);
      for (const figure of [...counts.keys()]) uncount(figure);
    };
    /** The same, and what was still going is gone. */
    const end = () => {
      stop();
      for (const veil of [...veils]) veil.remove();
      veils.clear();
      // Of a movement that failed before it began.
      for (const nav of document.querySelectorAll("[data-sliding]"))
        nav.removeAttribute("data-sliding");
    };
    /** Whatever goes wrong here, the screen is drawn (R565). */
    const safely = (run) => {
      try {
        return run();
      } catch (error) {
        end();
        console.error(error);
        return undefined;
      }
    };

    // ----- what is gone

    /** Of a copy only what its look depends on, as a switch that is on: no name, no focus, nothing for the script. */
    const NAMED =
      /^(id|href|name|for|role|tabindex|popover.*|aria-(?!(?:pressed|current|checked|disabled|invalid)$).*|data-(?!part$|rows$|note$|at$|compared$|count$|flown$).*)$/;
    const mute = (copy) => {
      for (const el of [copy, ...copy.querySelectorAll("*")])
        for (const name of el.getAttributeNames()) if (NAMED.test(name)) el.removeAttribute(name);
      return copy;
    };
    /** What stands in the window however far the page is scrolled. */
    const still = (el) => el.closest(WIDE.matches ? ".side" : ".total, .top-bar") !== null;
    /** How much of a piece was still see-through: a copy of the screen holds it for each part. */
    const strength = (el) => (el ? Number(el.style.opacity || 1) * strength(el.parentElement) : 1);
    /**
     * A layer for what is gone, over the screen and beside the body, so that it is part of no screen:
     * each piece where it was drawn, in copies of what held it, which only pass their look on.
     */
    const makeVeil = (day, lag) => {
      const layer = document.createElement("div");
      layer.className = "leaving";
      layer.toggleAttribute("data-day", day);
      layer.inert = true;
      layer.setAttribute("aria-hidden", "true");
      const holders = new Map();
      const around = (el) => {
        if (!el || el === document.body) return layer;
        if (!holders.has(el)) {
          const copy = mute(el.cloneNode(false));
          copy.classList.add("around");
          copy.style.display = "contents";
          holders.set(el, copy);
          around(el.parentElement).append(copy);
        }
        return holders.get(el);
      };
      const add = (own, { left, top, width, height }, unseen = []) => {
        const copy = own.cloneNode(true);
        const rows = copy.querySelectorAll("li");
        for (const i of unseen) rows[i].remove();
        mute(copy);
        Object.assign(copy.style, {
          position: "absolute",
          inset: "auto",
          left: `${left}px`,
          top: `${top + (still(own) ? 0 : lag)}px`,
          // A hair wider, or a line that just fitted would be cut.
          width: `${width + 0.02}px`,
          height: `${height}px`,
          minHeight: 0,
          margin: 0,
          zIndex: "auto",
          transform: "none",
          translate: "none",
          opacity: strength(own),
        });
        around(own.parentElement).append(copy);
        return copy;
      };
      /** Shows it until its last movement ends. */
      const show = (frames, time, easing = "linear") => {
        // Where no line was copied for it, the browser would write one of its own.
        for (const bare of layer.querySelectorAll("details:not(:has(> summary))"))
          bare.prepend(piece("summary", "bare", ""));
        root.append(layer);
        veils.add(layer);
        const { times } = pace();
        layer.animate(frames, {
          duration: times[time],
          easing,
          fill: "forwards",
        }).onfinish = () => {
          layer.remove();
          veils.delete(layer);
        };
      };
      return { layer, add, show };
    };

    // ----- what is drawn

    const shown = ({ width, height }) => width > 0 && height > 0;
    /** The foot of the window: asking for it is no less work than asking for a place. */
    let foot = 0;
    const visible = (box) => shown(box) && box.top < foot && box.bottom > 0;
    const boxOf = (el) => el.getBoundingClientRect();

    /** How long a bar or a column is drawn; of a mark, how far its end is from the foot. */
    const drawnLength = (el, side) => {
      const box = boxOf(el);
      if (!el.matches(".was") || !shown(box)) return box[side];
      const around = boxOf(el.parentElement);
      return side === "height" ? around.bottom - box.top : box.right - around.left;
    };

    /** What stands once on a screen. */
    const ONCE = [
      ".head > [data-back]",
      ":is(.head, .choose) > .mark",
      ".head > :is(.letter, .flag)",
      ".choose > :is(.letter, .flag)",
      ".choose > .tt",
      ".choose > .i",
      ".title > .tt:not(.narrow)",
      ".title > .narrow",
      ".title > .under",
      ".title > .whole",
      ".today",
      ".days b",
      ".hero .label",
      ".hero .label span",
      ".figure",
      ".hero > :is(.say, .say-part)",
      ".notice",
      ".top-bar .tt",
      ".top-bar .when",
    ];
    /** What is never changed for another one: it only comes, goes and finds its place. */
    const FRAME = [".range", ".side-head", ".side-sites"];
    /** What goes on inside: its figures count, its bars grow, its words change. */
    const LINES = ".total-line, .total summary, .top-bar p";
    const ROWS = "[data-row], .sites li, .rest";
    const FIGURES =
      ".v, .src .count, .count b, .part, .legend b, .week b, .total-line > b, summary > b, .top-bar b";
    const WORDS = [".c", ".change", ".count small", ".moved", ".words", ".wait"];
    const BARS = ".track svg, .band svg, .bar svg, .week svg";

    /** The pieces of a screen by name, what holds others before them; the rows only where they go on. */
    const piecesOf = (parts, same) => {
      const pieces = new Map();
      const all = (what) => parts.flatMap((part) => [...part.querySelectorAll(what)]);
      const add = (name, el, kind) => {
        if (el && !pieces.has(name)) pieces.set(name, { el, kind });
      };
      for (const what of FRAME) add(what, all(what)[0], "frame");
      for (const what of ONCE) add(what, all(what)[0], "once");
      for (const el of all(".head > .round:not([data-back])"))
        add(`to ${el.getAttribute("popovertarget") ?? el.pathname.split("/").at(-1)}`, el, "once");
      for (const el of all(same ? `${LINES}, .week` : LINES))
        add(el.className || el.localName, el, same ? "line" : "once");
      for (const el of all(".sites, .sheet [data-part]")) add(el.dataset.part, el, "part");
      if (!same) return pieces;
      const partOf = (el) => el.closest("[data-part]").dataset.part;
      for (const el of all(".caption > *, .sheet [data-part] > *, .sec-head > *")) {
        const holds = el.matches(".sec-head") || el.querySelector(ROWS) !== null;
        if (!el.matches(`${ROWS}, .week`))
          add(`${partOf(el)} > ${el.classList[0] ?? el.localName}`, el, holds ? "holder" : "body");
      }
      for (const el of all(ROWS)) add(`${partOf(el)} / ${el.dataset.row ?? el.id}`, el, "row");
      return pieces;
    };

    /** What goes on inside a line or a row, as it is drawn; `own` is its copy, or itself. */
    const lineOf = (el, own = el) => {
      const owns = own.querySelectorAll(FIGURES);
      const side = el.matches(".week") ? "height" : "width";
      // The parts of a band and the days of a week have names of their own.
      const named = [...el.querySelectorAll("[data-name]")].map(({ dataset }) => dataset.name);
      const nameIn = (figure) => {
        const { name = "" } = figure.closest("[data-name]")?.dataset ?? {};
        return `${name} ${figure.classList[0] ?? figure.localName}`;
      };
      const figures = [...el.querySelectorAll(FIGURES)].map((figure, i) => {
        return [
          nameIn(figure),
          { el: figure, own: owns[i], box: boxOf(figure), text: drawn(figure) },
        ];
      });
      const bars = [...el.querySelectorAll(BARS)].map((bar, i) => {
        return [bar.classList[0] ?? named[i] ?? "", { el: bar, px: drawnLength(bar, side) }];
      });
      return {
        side,
        named: named.join(),
        figures: new Map(figures),
        bars: new Map(bars),
        words: WORDS.map((what) => {
          const words = el.querySelector(what);
          return words && { el: words, own: own.querySelector(what), box: boxOf(words) };
        }),
      };
    };

    const graphOf = (main, own) => {
      const el = main.querySelector("[data-graph]");
      // Under the line of a phone's total it may be closed.
      if (!el || (!WIDE.matches && el.closest("details:not([open])"))) return null;
      const box = boxOf(plotIn(el));
      const cols = el.querySelector(".cols");
      const lines = [...el.querySelectorAll(".scale > *")];
      const style = getComputedStyle(el);
      return {
        ...{ el, box, cols },
        tint: ["--column-first", "--column-last"].map((name) => [
          name,
          style.getPropertyValue(name),
        ]),
        own: own.querySelector("[data-graph]"),
        whole: boxOf(el),
        aside: boxOf(cols).left - box.left,
        length: [...el.classList].find((name) => name.startsWith("in-")),
        compared: el.hasAttribute("data-compared"),
        beside: WIDE.matches && el.closest(".total") !== null,
        columns: columnsOf(el).map((column) => ({
          el: column,
          day: column.dataset.day,
          note: column.dataset.notes,
          heights: [...column.children]
            .filter((part) => part.matches(".bar, .was, .note"))
            .map((part) => [part.classList[0], part, drawnLength(part, "height")]),
        })),
        scale: lines.map((line) => ({ line, top: boxOf(line).top })),
      };
    };

    /** Where the mark of what is chosen stands in each part of the navigation, also on its way. */
    const marksOf = () =>
      [".tabs", ".side", ".side-sites", ".lengths"].map((what) => {
        const nav = document.querySelector(what);
        const on = [...(nav?.children ?? [])].find((link) => link.hasAttribute("aria-current"));
        if (!on || on.offsetWidth === 0) return null;
        const { offsetLeft: x, offsetTop: y, offsetWidth: width } = on;
        if (!nav.hasAttribute("data-sliding")) return { nav, on, x, y, width };
        const { a, e, f } = new DOMMatrix(getComputedStyle(on, "::before").transform);
        return { nav, on, x: x + e, y: y + f, width: width * a };
      });
    const leadMarks = (was, now) => {
      now.forEach((mark, i) => {
        const old = was[i];
        if (!old || !mark) return;
        const { nav, on } = mark;
        const [x, y, scale] = [old.x - mark.x, old.y - mark.y, old.width / mark.width];
        if (Math.abs(x) + Math.abs(y) < 0.5 || Math.abs(y) > SLIDE_PX) return;
        // First: the mark is a part of its own only with it.
        nav.setAttribute("data-sliding", "");
        play(
          on,
          [
            {
              transform: `translate(${x}px, ${y}px) scaleX(${scale})`,
              transformOrigin: "0 0",
            },
            { transform: "none", transformOrigin: "0 0" },
          ],
          {
            time: "place",
            ease: "place",
            pseudoElement: "::before",
            done: () => nav.removeAttribute("data-sliding"),
          },
        );
      });
    };

    /** A copy of a part of the screen as it is drawn at this moment, on its way or not. */
    const copyOf = (part) => {
      const copy = part.cloneNode(true);
      const running = new Map();
      for (const { effect } of moving.keys())
        if (!effect.pseudoElement)
          running.set(effect.target, {
            ...running.get(effect.target),
            ...effect.getKeyframes()[0],
          });
      if (running.size === 0) return copy;
      const copies = copy.querySelectorAll("*");
      part.querySelectorAll("*").forEach((el, i) => {
        const frame = running.get(el);
        if (!frame) return;
        const style = getComputedStyle(el);
        for (const name of ["opacity", "transform", "translate", "width", "height"])
          if (name in frame) copies[i].style[name] = style[name];
      });
      return copy;
    };

    /**
     * The screen as it is drawn: the places of its pieces, and the nodes a copy can be made of. Those
     * are its own once it was left; `copied` where they are about to change.
     */
    const look = (same, inPlace, copied) => {
      foot = innerHeight;
      const main = document.querySelector("#main");
      const parts = [main, document.querySelector(".side")];
      if (inPlace && root.hasAttribute("data-past")) parts.push(document.querySelector(".top-bar"));
      const owns = copied ? parts.map(copyOf) : parts;
      const small = document.querySelector(".top-bar");
      const pieces = piecesOf(parts, same);
      const sites = main.querySelector(".sites ul");
      const { gridTemplateColumns, columnGap } = sites ? getComputedStyle(sites) : {};
      const columns = { gridTemplateColumns, columnGap };
      const others = copied ? piecesOf(owns, same) : pieces;
      for (const [name, one] of pieces) {
        one.own = others.get(name).el;
        one.box = boxOf(one.el);
        const goes = one.kind === "line" || one.kind === "row";
        one.line = goes && visible(one.box) ? lineOf(one.el, one.own) : null;
        if (name === ".figure") one.text = drawn(one.el);
        // A long list goes without the rows nobody saw.
        if (one.kind === "part" && visible(one.box))
          one.unseen = [...one.el.querySelectorAll("li")].flatMap((row, i) =>
            visible(boxOf(row)) ? [] : [i],
          );
        // A row of the sites has its columns from the list, which a copy of it is not in.
        if (one.kind === "row" && one.el.matches(".sites li")) one.columns = columns;
      }
      const letters = (from) => [...from.querySelectorAll("a.site .letter")];
      const ownLetters = same || WIDE.matches ? [] : letters(owns[0]);
      const groundOf = (what) => {
        const [el, own] = [main, owns[0]].map((one) => one.querySelector(what));
        return el && { el, own, box: boxOf(el) };
      };
      return {
        pieces,
        path: new URL(shownHref).pathname,
        day: document.body.hasAttribute("data-day"),
        top: boxOf(main).top,
        // Between the cards of a wide screen the page itself is seen.
        page: { own: owns[0], box: boxOf(main) },
        // The small bar at the top of a phone, once the page is scrolled.
        small: { el: small, own: copied ? copyOf(small) : small, box: boxOf(small) },
        // On a phone the white sheet: on Overview the total, whatever else is there.
        ground: WIDE.matches ? null : (groundOf(".total") ?? groundOf(".sheet")),
        panel: { ...groundOf(".panel"), low: main.querySelector(".panel.low") !== null },
        graph: graphOf(main, owns[0]),
        marks: marksOf(),
        letters: ownLetters.map((own, i) => {
          const el = letters(main)[i];
          return { el, own, box: boxOf(el), path: el.closest("a").pathname };
        }),
      };
    };

    /** What a piece looks like, as text: without where it leads and what is there for the script. */
    const UNSEEN =
      / (?:href|id|title|tabindex|role|popover\w*|aria-(?!pressed)[a-z]+|data-[\w-]+)="[^"]*"/g;
    const looks = (el) =>
      el.matches(".label") ? el.firstChild.textContent : el.outerHTML.replace(UNSEEN, "");

    // ----- from the one to the other

    /** Rows in their new order: the longest run that kept its order glides, those that overtook it do not. */
    const overtakers = (rows) => {
      const best = rows.map(({ rests }) => rests);
      const before = rows.map(() => -1);
      rows.forEach((row, i) => {
        for (let j = 0; j < i; j++)
          if (rows[j].was < row.was && best[j] + row.rests > best[i]) {
            best[i] = best[j] + row.rests;
            before[i] = j;
          }
      });
      const stay = new Set();
      for (let i = best.indexOf(Math.max(...best)); i >= 0; i = before[i]) stay.add(rows[i]);
      return rows.filter((row) => !stay.has(row));
    };

    /** Where a piece of a bar starts: where it was drawn, or where the piece ended that it comes from. */
    const startOf = (name, bars) => {
      const from = { gained: ["gained", "kept"], lost: ["was", "kept"] }[name] ?? [name];
      return from.map((one) => bars.get(one)?.px).find((px) => px !== undefined);
    };
    /** Lets a line go on from how it was drawn; what cannot count or grow goes to `change`. */
    const goOnIn = (line, old, change) => {
      for (const [name, figure] of line.figures) {
        const was = old.figures.get(name);
        if (!was || (!count(figure.el, was.text) && was.text !== written(figure.el)))
          change(figure, was);
      }
      line.words.forEach((words, i) => {
        const was = old.words[i];
        if (words && was && looks(words.el) === looks(was.own)) return;
        if (words || was) change(words, was);
      });
      for (const [name, { el, px }] of line.bars) {
        const from = startOf(name, old.bars);
        if (from === undefined) enter(el);
        else if (Math.abs(from - px) > 0.5) stretch(el, line.side, from, px);
      }
    };

    /** A step in time: -1 to an earlier range, 1 to a later one, 0 where the two have days in common. */
    const stepOf = (was, now) => {
      if (!was || !now || was.length !== now.length) return 0;
      const [first, last] = [was.columns[0].day, was.columns.at(-1).day];
      return now.columns.at(-1).day < first ? -1 : now.columns[0].day > last ? 1 : 0;
    };

    const leadGraph = (was, now, { same, apart, step, veil, goneFrom, newVeil }) => {
      const seen = was !== null && visible(was.box);
      const there =
        seen && !apart && (same || Math.abs(was.box.bottom - (now?.box.bottom ?? 0)) <= SAME_PX);
      if (!now || !visible(now.box)) {
        if (seen) goneFrom(was.own).add(was.own, was.whole);
        return;
      }
      const notes = (graph) =>
        graph.columns.map(({ day, note }) => note && `${day} ${note}`).join();
      const noted = there && notes(was) === notes(now);
      const each = (what, run) => {
        for (const { el } of now.columns) for (const part of el.querySelectorAll(what)) run(part);
      };
      if (!noted) each(".note, bdi", (part) => enter(part, WAYS.figures, "notes"));

      const lines = (graph) => graph.scale.map(({ line }) => line.textContent).join();
      const measured = there && lines(was) === lines(now);
      if (measured)
        now.scale.forEach(({ line, top }, i) => {
          const y = was.scale[i].top - was.box.top - (top - now.box.top);
          if (Math.abs(y) > 0.5) glide(line, 0, y);
        });
      else if (now.scale.length > 0) enter(now.scale[0].line.parentElement);

      if (there && step !== 0) {
        // The old columns and the new ones pass by sideways, as time does.
        const { width } = now.whole;
        const passing = newVeil();
        const old = passing.add(was.own, was.whole);
        for (const part of old.querySelectorAll(".scale, .tag")) part.remove();
        const { times, eases } = pace();
        const how = { duration: times.place, easing: eases.place, fill: "forwards" };
        old.setAttribute("data-passing", "");
        old
          .querySelector(".cols")
          .animate(
            [
              { transform: `translateX(${was.aside}px)` },
              { transform: `translateX(${-step * width}px)` },
            ],
            how,
          );
        const fade = (what, duration) => {
          for (const part of old.querySelectorAll(what))
            part.animate({ opacity: 0 }, { duration, easing: eases.in, fill: "forwards" });
        };
        fade("small", 2 * times.out);
        fade(".note, bdi", times.out);
        passing.show([], "place");
        play(
          now.cols,
          [{ transform: `translateX(${step * width + was.aside}px)` }, { transform: "none" }],
          { time: "place", ease: "place", done: () => now.el.removeAttribute("data-passing") },
        );
        now.el.setAttribute("data-passing", "");
        return;
      }

      // Beside the list of a wide screen its columns are dimmer.
      if (there && String(was.tint) !== String(now.tint))
        play(now.el, [Object.fromEntries(was.tint), {}], { time: "place", ease: "linear" });
      const how = now.beside
        ? { time: "beside", ease: "beside" }
        : { time: "bar", ease: "place", ...(there ? {} : { wait: newWait }) };
      const olds = there ? was.columns : [];
      const both = there && was.compared;
      const byDay = new Map(olds.map((column) => [column.day, column]));
      const alike = there && was.length === now.length;
      now.columns.forEach(({ day, heights }, i) => {
        // Another length of range has other days: its columns start from the shape there was.
        const at = Math.min(
          olds.length - 1,
          Math.floor(((i + 0.5) / now.columns.length) * olds.length),
        );
        const old = alike ? byDay.get(day) : olds[at];
        for (const [name, part, px] of heights) {
          // What comes with its own movement does not grow as well.
          if ((name === "note" && !noted) || (name === "was" && !both)) continue;
          const from = old?.heights.find(([one]) => one === name)?.[2] ?? 0;
          if (px > 0 && Math.abs(from - px) > 0.5) stretch(part, "height", from, px, how);
        }
      });
      if (now.compared && !both)
        each(".was", (part) =>
          play(part, [{ opacity: 0, transform: "scaleX(0.2)" }, {}], { wait: "before" }),
        );
      if (!alike) each("small", (word) => enter(word));
      if (there && !alike) play(now.cols, [{ opacity: 0 }, {}], { time: "out", ease: "linear" });
      // Of the graph there was, what this one does not go on from.
      const stays = [
        ...(alike ? [".bar", "small"] : []),
        ...(alike && was.compared === now.compared ? [".was"] : []),
        ...(measured ? [".scale"] : []),
        ...(noted ? [".note", "bdi"] : []),
      ];
      if (!seen || stays.length === 6) return;
      const old = goneFrom(was.own).add(was.own, was.whole);
      for (const part of old.querySelectorAll([".tag", ...stays].join())) part.remove();
    };

    /** On a phone the letter of a site goes from its row to the head of its screen, and back. */
    const flightOf = (was, now, way) => {
      if (WIDE.matches || (way !== "deeper" && way !== "back")) return null;
      const [list, screen] = way === "deeper" ? [was, now] : [now, was];
      const row = list.letters.find(({ path }) => path === screen.path);
      const head = screen.pieces.get(".choose > :is(.letter, .flag)");
      if (!row || !head || !visible(row.box) || !visible(head.box)) return null;
      return way === "deeper" ? { from: row, to: head } : { from: head, to: row };
    };

    const lead = (was, now, way) => {
      const same = way === "figures";
      /** The page itself may stand elsewhere: far enough, all there was in sight goes as one. */
      const slid = now.top - was.top;
      const apart = Math.abs(slid) > (same ? FAR_PX : SAME_PX);
      /** Else the pieces of it are taken as if they had stood where the page is now. */
      const lag = same && !apart ? slid : 0;
      const step = same ? stepOf(was.graph, now.graph) : 0;
      const wide = WIDE.matches;
      // Settings has no range, and nothing keeps its place on a page left half-way down: the window
      // would be empty while the old has gone and the new waits. A phone's sheet has its longest way there.
      const framed = [was, now].every(({ pieces }) => pieces.has(".range"));
      const bare = !same && (apart || !framed);
      newWait = bare ? "meet" : "wait";
      const glideTime = bare ? "far" : "bar";
      const swept = wide && was.panel.low !== now.panel.low;
      /** How much higher the panel of a wide screen has got with its list. */
      const grown =
        same && wide && !apart ? Math.round(now.panel.box.height - was.panel.box.height) : 0;
      /** What moves with everything on it: the element and how far, across and down. */
      const held = [];
      const shiftOf = (el) => {
        const on = held.filter(([one]) => one.contains(el));
        return [1, 2].map((at) => on.reduce((sum, one) => sum + one[at], 0));
      };
      const came = [];
      const left = [];
      const within = (list, el) => list.some((one) => one.contains(el));
      const stays = new Set();
      const newVeil = () => makeVeil(was.day, lag);
      const veil = newVeil();
      /** On a phone the old sheet goes along with the new one. */
      const riding = newVeil();
      /** The layer for a piece that is gone: that of the sheet it was on, or the one that stands still. */
      const onSheet = (el) => el.closest(".sheet, .total") !== null;
      const goneFrom = (own) => (rise !== 0 && onSheet(own) ? riding : veil);
      /** How far a piece that goes is taken along by the one in its place: not from one ground to the other. */
      const alongWith = (own, next) => {
        if (!next || onSheet(own) !== onSheet(next)) return undefined;
        const [x, y] = shiftOf(next);
        return [x, onSheet(own) ? y - rise : y];
      };

      /** An old piece goes, along with what comes in its place. */
      const leave = ({ own, box, columns, unseen }, [x, y] = [0, 0]) => {
        const copy = goneFrom(own).add(own, box, unseen);
        Object.assign(copy.style, columns);
        if (Math.abs(x) + Math.abs(y) < 0.5) return;
        const { times, eases } = pace();
        copy.animate(
          { transform: `translate(${-x}px, ${-y}px)` },
          { duration: times.place, easing: eases.place, fill: "forwards" },
        );
      };

      const ground = ({ own, box }) => {
        if (visible(box)) veil.add(own.cloneNode(false), box);
      };
      if (swept && !now.panel.low) enter(now.panel.el);
      if (apart && wide) ground(was.page);
      if (apart || (swept && now.panel.low)) ground(was.panel);
      if (apart && was.ground) ground(was.ground);

      // The white sheet of a phone goes on from where it stood.
      let rise = 0;
      if (!same && !apart && was.ground && now.ground && now.ground.box.top < foot)
        rise = Math.round(Math.min(foot, was.ground.box.top) - now.ground.box.top);
      if (rise !== 0) {
        held.push([now.ground.el, 0, rise]);
        play(now.ground.el, [{ transform: `translateY(${rise}px)` }, { transform: "none" }], {
          time: glideTime,
          ease: "place",
          done: () => root.removeAttribute("data-gliding"),
        });
        root.setAttribute("data-gliding", "");
      }

      /**
       * How much lower a piece stood than it does now. What is on a row of the sites is in its middle, and
       * those rows get higher where there are fewer of them.
       */
      const higher = (el, box, old) =>
        old.top - box.top + (el.matches(".sites li") ? (old.height - box.height) / 2 : 0);

      /** With a sheet that comes all that way under it, a tab's new content moves with that alone. */
      const comes = bare && rise !== 0 && way === "tab" ? WAYS.figures : WAYS[way];

      const flight = flightOf(was, now, way);
      const fly = () => {
        const { from, to } = flight;
        const [x, y] = [from.box.left - to.box.left, from.box.top - to.box.top];
        glide(to.el, x, y, from.box.width / to.box.width);
      };

      /** Rows that overtook others, and whole lists whose rows stand in other columns now. */
      const swapped = later(() => {
        const lists = new Map();
        for (const [name, { el, kind, box }] of now.pieces) {
          const old = was.pieces.get(name);
          if (kind !== "row" || !shown(box) || !old || !shown(old.box)) continue;
          const list = el.closest("[data-part]");
          const [x, y] = shiftOf(el);
          const top = old.box.top + lag;
          const rests = Math.abs(higher(el, box, old.box) + lag - y) < 1 ? 99 : 1;
          const aside = Math.abs(old.box.left - box.left - x) > 1;
          lists.set(list, [...(lists.get(list) ?? []), { name, was: top, rests, aside }]);
        }
        const out = [...lists.values()].flatMap((rows) =>
          rows.some(({ aside }) => aside) ? rows : overtakers(rows),
        );
        return new Set(out.map(({ name }) => name));
      });

      /** How far the row over a new one moves: the new one comes along, or one would run over the other. */
      const above = new Map();
      const comeIn = (el, kind) => {
        came.push(el);
        if (kind === "row") {
          const y = above.get(el.closest("[data-part]")) ?? 0;
          if (y > 1) glide(el, 0, y);
          enter(el, y > 1 ? WAYS.figures : ROW_WAY);
        } else if (kind === "part" && wide && el.matches(".sheet *")) {
          // A card is there at once and what is on it comes after.
          enter(el, WAYS.figures, same || swept ? newWait : null);
          if (!same) for (const child of el.children) enter(child, WAYS[way]);
        } else if (flight && way === "back" && el.matches(".sites")) {
          fly();
          const own = flight.to.el.closest("li");
          enter(el.querySelector(".caption"), WAYS[way]);
          for (const { el: letter, box } of now.letters)
            if (letter !== flight.to.el && visible(box)) enter(letter.closest("li"), WAYS[way]);
          for (const one of own.querySelectorAll(".nm, .v, .bar, .c")) enter(one, WAYS[way]);
        } else enter(el, step !== 0 && el.matches(".days b") ? [step * STEP_PX, 0] : comes);
      };

      for (const [name, piece] of now.pieces) {
        const { el, kind, box, line } = piece;
        if (within(came, el)) continue;
        if (el === flight?.to.el) {
          fly();
          continue;
        }
        // The list at the side of a wide screen stands still however far the page was scrolled.
        const old = apart && !(wide && still(el)) ? undefined : was.pieces.get(name);
        const [sx, sy] = shiftOf(el);
        if (!shown(box)) continue;
        // In sight where it ends or where it starts from.
        const near = visible(box) || (box.top + sy < foot && box.bottom + sy > 0);
        if (!old || !shown(old.box)) {
          if (near && kind !== "holder") comeIn(el, kind);
          continue;
        }
        const x = old.box.left - box.left - sx;
        const y = higher(el, box, old.box) + (still(el) ? 0 : lag) - sy;
        const far = Math.hypot(x, y);
        const fixed = kind === "frame" || kind === "holder";
        const lost = far > FAR_PX && !(visible(old.box) && (near || grown !== 0));
        const other =
          (!same && !fixed && far > NEAR_PX) ||
          (kind === "part" && (lost || Math.abs(x) > 1)) ||
          (kind === "row" && (lost || swapped().has(name))) ||
          (kind === "part" && !same && looks(el) !== looks(old.own));
        if (other) {
          if (near) comeIn(el, kind);
          else if (kind === "part") came.push(el);
          continue;
        }
        const goes = line && old.line && line.figures.size > 0 && line.named === old.line.named;
        const alike =
          fixed || goes || kind === "part" || kind === "line" || looks(el) === looks(old.own);
        if (alike) {
          stays.add(name);
          if (far > 0.5 && (near || visible(old.box))) {
            glide(el, x, y);
            held.push([el, x, y]);
          }
          if (kind === "row") above.set(el.closest("[data-part]"), y);
          const opacity = strength(old.own);
          if (opacity < 1 && near) play(el, [{ opacity }, {}]);
          if (goes)
            goOnIn(line, old.line, (next, gone) => {
              if (next) enter(next.el);
              if (gone) leave(gone, [sx + x, sy + y]);
            });
          continue;
        }
        if (!near) continue;
        const label = ".hero .label";
        if (
          same &&
          name === ".figure" &&
          looks(now.pieces.get(label).el) === looks(was.pieces.get(label).own) &&
          count(el, old.text)
        ) {
          stays.add(name);
          continue;
        }
        comeIn(el, kind);
      }

      const flown = flight?.from.own;
      const leaveAll = () => {
        for (const [name, old] of was.pieces) {
          const { own, kind, box } = old;
          if (stays.has(name) || kind === "holder" || !visible(box) || within(left, own)) continue;
          left.push(own);
          if (own === flown) continue;
          const part = own.closest("[data-part]")?.dataset.part;
          const next = now.pieces.get(name)?.el ?? now.pieces.get(part)?.el;
          leave(old, alongWith(own, next));
        }
      };
      // The letter that flies is not in its old place as well, which the old screen itself keeps.
      flown?.setAttribute("data-flown", "");
      try {
        leaveAll();
      } finally {
        flown?.removeAttribute("data-flown");
      }
      leadGraph(was.graph, now.graph, { same, apart, step, veil, goneFrom, newVeil });
      if (!same && visible(was.small.box)) veil.add(was.small.own, was.small.box);

      if (grown !== 0) {
        // What is under the panel goes along with its foot.
        const { el } = now.panel;
        play(
          el,
          [
            { height: `${now.panel.box.height - grown}px`, marginBottom: `${grown}px` },
            { height: `${now.panel.box.height}px`, marginBottom: 0 },
          ],
          { time: "place", ease: "place", done: () => el.removeAttribute("data-growing") },
        );
        el.setAttribute("data-growing", "");
      }
      if (veil.layer.hasChildNodes()) {
        const { times, eases } = pace();
        const [x, y] = apart || swept || rise ? [0, 0] : WAYS[way];
        if (rise !== 0) {
          // What stood on the panel goes behind the sheet that comes over it.
          const { top } = now.ground.box;
          const over = (edge) => ({ clipPath: `inset(0 0 ${Math.max(0, foot - edge)}px)` });
          veil.layer.animate([over(top + rise), over(top)], {
            duration: times[glideTime],
            easing: eases.place,
            fill: "forwards",
          });
        }
        veil.show(
          [{ opacity: 1 }, { opacity: 0, translate: `${-x / 2}px ${-y / 2}px` }],
          "out",
          step === 0 ? "linear" : eases.in,
        );
      }
      if (riding.layer.hasChildNodes()) {
        const { times, eases } = pace();
        riding.layer.animate(
          { transform: `translateY(${-rise}px)` },
          { duration: times[glideTime], easing: eases.place, fill: "forwards" },
        );
        riding.show([{ opacity: 1 }, { opacity: 0 }], "out");
      }
      // Last: the browser works the styles out before it lets a part without an element of its own move.
      leadMarks(was.marks, now.marks);
    };

    // ----- the calls

    /** What was drawn before the change that is about to be made, and the way it goes. */
    let was = null;
    /**
     * Right before a change: remembers what is drawn, and what moved in it stops. `way` is one of WAYS;
     * `inPlace` says that the screen stays and only parts of it are written anew.
     */
    const watch = (way, inPlace = false) => {
      was = safely(() => {
        if (asleep()) return null;
        const copied = inPlace || reading !== null || moving.size > 0;
        const wide = WIDE.matches;
        return { way, wide, inPlace, ...look(way === "figures", inPlace, copied) };
      });
      safely(stop);
    };
    /** Right after it, once the page is scrolled to where it belongs; null as the way moves nothing. */
    const on = (way = was?.way) => {
      const from = was;
      was = null;
      if (!from || !way || asleep() || from.wide !== WIDE.matches) return;
      safely(() => lead(from, look(way === "figures", from.inPlace, false), way));
      measure();
    };
    /** Writes other figures in the rows of the screen; those in sight go on from what they showed. */
    const figuresIn = (change) => {
      const lines = safely(() => {
        foot = innerHeight;
        const seen = asleep() ? [] : [...document.querySelectorAll(ROWS)];
        const all = seen.filter((el) => visible(boxOf(el))).map((el) => [el, lineOf(el)]);
        // The main figure is written anew too, and what it counts with is no part of it.
        for (const figure of [...counts.keys()]) uncount(figure);
        return all;
      });
      change();
      safely(() => {
        const both = (lines ?? []).map(([el, old]) => [lineOf(el), old]);
        for (const [line, old] of both) goOnIn(line, old, () => {});
      });
    };
    /** Turns the graph beside the list into another one: its columns go there by themselves (app.css). */
    const turn = (change) => {
      const words = () => document.querySelectorAll(".total-line:not([hidden]), .total .scale");
      const veil = safely(() => {
        if (asleep()) return null;
        const layer = makeVeil(document.body.hasAttribute("data-day"), 0);
        for (const el of words()) layer.add(el, boxOf(el));
        return layer;
      });
      change();
      if (!veil) return;
      safely(() => {
        veil.show([{ opacity: 1 }, { opacity: 0 }], "out");
        for (const el of words()) enter(el);
      });
    };
    /** Marks something else in the navigation as chosen: the mark goes there. */
    const choose = (change) => {
      const old = safely(() => {
        const marks = asleep() ? null : marksOf();
        for (const animation of [...moving.keys()])
          if (animation.effect.pseudoElement) drop(animation);
        return marks;
      });
      change();
      if (old) safely(() => leadMarks(old, marksOf()));
    };

    // The rest of a list, opened in place: it is there before the next frame.
    document.addEventListener(
      "click",
      ({ target }) => {
        if (!(target instanceof Element) || !target.closest(".rest summary, .more-sites summary"))
          return;
        watch("figures", true);
        requestAnimationFrame(() => on());
      },
      true,
    );
    // What a finger can draw along or pull stands still under it.
    document.addEventListener(
      "pointerdown",
      ({ target }) => {
        if (target instanceof Element && target.closest(".plot, .total summary, .total-head"))
          end();
      },
      true,
    );
    // Another width is another layout: nothing goes there (R562), and nobody sees a hidden page.
    WIDE.addEventListener("change", () => {
      end();
      for (const animation of document.getAnimations())
        if (animation instanceof CSSTransition) animation.finish();
    });
    calm.addEventListener("change", () => {
      paces = null;
      end();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) end();
    });
    const busy = () =>
      counts.size + veils.size > 0 || [...moving.keys()].some((one) => one.playState === "running");
    return { watch, on, figuresIn, turn, choose, busy, asleep };
  })();

  // What follows a finger (R522, R560, R563, R564): a sheet, from its grip and its name, and the total of
  // a phone, from its line and the head of the open graph. Let go, each goes on to its end from where it
  // is drawn; opened or closed by a press it goes the same way, and a message rises. Whether a sheet or
  // the total is open is settled before it moves, so a press meanwhile is answered like any other, and
  // what cannot move is at its end all the same (R565). With reduced motion it is there at once.
  const hand = (() => {
    const { asleep } = move;

    /** Let go at this speed, in px per ms, the total ends the way it was thrown, however short that was. */
    const THROW = 0.25;
    /** The speed at the end is that of the last moves within this time. */
    const THROW_MS = 80;
    /** Pulled slowly this much of the way, the total goes on to the other end; short of it, back. */
    const PULLED = 1 / 3;
    /** A sheet closes once it is pulled down this far, or this much of its height where that is less. */
    const SHUT_PX = 140;
    const SHUT = 0.3;
    /** Let go at this speed it closes sooner, if it was pulled at all. */
    const SHUT_THROW = 0.45;
    const SHUT_THROW_PX = 24;
    /** How much lighter the page behind a sheet gets on its way down. */
    const LIGHTER = 0.7;

    const between = (least, value, most) => Math.max(least, Math.min(most, value));
    /** Moves something in the time and with the easing of these names (tokens.css). */
    const run = (el, frames, time, ease, more) => {
      const style = getComputedStyle(root);
      return el.animate(frames, {
        duration: Number.parseFloat(style.getPropertyValue(`--time-${time}`)),
        easing: ease ? style.getPropertyValue(`--ease-${ease}`).trim() : "ease",
        ...more,
      });
    };
    /** Takes away the styles written here. Asked for it first, the browser leaves no empty attribute. */
    const unstyle = (el) => {
      if (el.hasAttribute("style")) el.removeAttribute("style");
    };
    /** Whatever goes wrong here, `rest` puts what should have moved at its end. */
    const safely = (start, rest) => {
      try {
        start();
      } catch (error) {
        rest();
        console.error(error);
      }
    };

    // ----- a sheet

    /** What brings the open sheet to its place. */
    let coming = [];
    const still = () => {
      for (const one of coming) one.cancel();
      coming = [];
    };
    /** What is still drawn of a sheet that is closed: its dialog, a copy, the dimming, their layer. */
    let closing = null;
    const clear = () => {
      closing?.layer.remove();
      closing = null;
    };

    /** How a sheet is drawn: where, and how dark the page is behind it. */
    const drawn = (el, behind) => {
      const { transform, opacity } = getComputedStyle(el);
      return { transform, ...(WIDE.matches && { opacity }), dim: behind.opacity };
    };
    const drawnOpen = (dialog) => drawn(dialog, getComputedStyle(dialog, "::backdrop"));
    /** Brings a sheet to its place, and the dimming to its strength. */
    const come = (dialog, { dim, ...from }, time, ease, dimTime, dimEase) =>
      safely(() => {
        coming.push(run(dialog, [from, {}], time, ease));
        const pseudoElement = "::backdrop";
        coming.push(run(dialog, [{ opacity: dim }, {}], dimTime, dimEase, { pseudoElement }));
      }, still);
    /** A sheet has opened: it comes from below, or from where it still was on its way down. */
    const open = (dialog) => {
      const again = closing?.dialog === dialog;
      const { copy, dimming } = closing ?? {};
      const from = again ? drawn(copy, getComputedStyle(dimming)) : { dim: 0 };
      if (again) clear();
      else if (WIDE.matches)
        Object.assign(from, { transform: "translateY(10px) scale(0.985)", opacity: 0 });
      else from.transform = "translateY(100%)";
      if (!asleep()) come(dialog, from, "dialog-open", "dialog-open", "dim");
    };

    /** What a copy must not keep, or it would be found in place of the sheet. */
    const NAMED = /^(id|href|name|for|role|tabindex|popover.*|aria-label.*|data-.*)$/;
    /** A sheet is about to close: a copy of what is drawn of it goes, over the page in use again. */
    const close = (dialog, moved) => {
      const { dim, ...from } = drawnOpen(dialog);
      held = null;
      still();
      clear();
      delete dialog.dataset.pull;
      // Without a press since it was opened, the browser closes it before it says so.
      if (moved || asleep() || !dialog.open) return;
      safely(() => {
        const layer = piece("div", "leaving closing", "");
        layer.inert = true;
        layer.setAttribute("aria-hidden", "true");
        const dimming = piece("div", "dimming", "");
        const copy = dialog.cloneNode(true);
        for (const el of [copy, ...copy.querySelectorAll("*")])
          for (const name of el.getAttributeNames()) if (NAMED.test(name)) el.removeAttribute(name);
        layer.append(dimming, copy);
        closing = { dialog, copy, dimming, layer };
        root.append(layer);
        const list = ".dialog-body";
        copy.querySelector(list).scrollTop = dialog.querySelector(list).scrollTop;
        const to = WIDE.matches
          ? { transform: "scale(0.98)", opacity: 0 }
          : { transform: "translateY(100%)" };
        const fill = "forwards";
        const both = [
          run(copy, [from, to], "dialog-close", "dialog-close", { fill }),
          run(dimming, [{ opacity: dim }, { opacity: 0 }], "undim", "in", { fill }),
        ];
        const ended = () => both.every(({ playState }) => playState === "finished");
        for (const one of both) one.onfinish = () => ended() && closing?.layer === layer && clear();
      }, clear);
    };

    /**
     * Something a finger has taken hold of: `from` is how far it was from open, in px, and `most` how
     * far it goes; `put` moves it there, `release` lets it go, `back` lets it go where it was on its
     * way to, and `rest` stands it there at once.
     */
    const takeSheet = (dialog) => {
      const { transform, dim } = drawnOpen(dialog);
      const from = new DOMMatrix(transform).f;
      const height = dialog.offsetHeight;
      const dark = (at) => 1 - LIGHTER * Math.min(1, at / height);
      // Taken on its way, the page behind is lighter than that.
      const lag = dim - dark(from);
      still();
      dialog.dataset.pull = "";
      const put = (at) => {
        dialog.style.transform = `translateY(${at}px)`;
        dialog.style.setProperty("--dim", between(0, dark(at) + lag, 1));
      };
      const rest = () => {
        delete dialog.dataset.pull;
        for (const name of ["transform", "--dim"]) dialog.style.removeProperty(name);
      };
      const back = () => {
        const now = drawnOpen(dialog);
        rest();
        if (!asleep()) come(dialog, now, "dialog-back", "place", "dialog-back", "place");
      };
      put(from);
      return {
        ...{ from, most: Number.POSITIVE_INFINITY, put, back, rest },
        release: (at, speed) => {
          const went = at - from;
          const thrown = speed > SHUT_THROW && went > SHUT_THROW_PX;
          if (thrown || went > Math.min(SHUT_PX, SHUT * height)) shut();
          else back();
        },
      };
    };

    // ----- the total: held or on its way it is laid out open (`data-pull`, app.css) and only moved, and
    // its graph made to appear, so a move lays out nothing

    /** The total on its way, and what moves. */
    let gliding = null;
    /** Stands the total at one of its ends. */
    const stand = ({ total, details, graph }, end) => {
      for (const one of gliding?.moves ?? []) one.cancel();
      gliding = null;
      details.open = end;
      for (const el of [total, graph]) unstyle(el);
      delete total.dataset.pull;
    };
    /** Lets the total go to one of its ends, from where it is held. */
    const send = (one, end) => {
      const { total, details, graph, way } = one;
      details.open = end;
      const { translate } = total.style;
      const { opacity } = graph.style;
      if (asleep()) {
        stand(one, end);
        return;
      }
      safely(
        () => {
          const fill = "forwards";
          const to = { translate: `0 ${end ? 0 : way}px` };
          gliding = { ...one, moves: [] };
          gliding.moves.push(run(total, [{ translate }, to], "place", "beside", { fill }));
          const show = [{ opacity }, { opacity: Number(end) }];
          gliding.moves.push(run(graph, show, end ? "graph" : "ungraph", "", { fill }));
          for (const el of [total, graph]) unstyle(el);
          const { moves } = gliding;
          moves[0].onfinish = () => gliding?.moves === moves && stand(one, end);
        },
        () => stand(one, end),
      );
    };
    const takeTotal = (total) => {
      const details = total.querySelector("details");
      const line = details.querySelector("summary");
      const graph = details.querySelector("[data-graph]");
      const { top } = line.getBoundingClientRect();
      const seen = gliding ? Number(getComputedStyle(graph).opacity) : Number(details.open);
      for (const one of gliding?.moves ?? []) one.cancel();
      gliding = null;
      total.dataset.pull = "";
      const way = graph.getBoundingClientRect().height;
      const from = top - line.getBoundingClientRect().top;
      const one = { total, details, graph, way };
      // Taken on its way, the graph shows more or less than that.
      const lag = seen - (1 - from / way);
      const put = (at) => {
        total.style.translate = `0 ${at}px`;
        graph.style.opacity = between(0, 1 - at / way + lag, 1);
      };
      put(from);
      return {
        ...{ from, most: way, put },
        send: (end) => send(one, end),
        // A throw decides by its direction, a slow pull by how much of the way it went.
        release: (at, speed) => {
          const stays = details.open ? PULLED : 1 - PULLED;
          const end = Math.abs(speed) >= THROW ? speed < 0 : at < way * stays;
          if (end !== details.open) setOpened(end);
          send(one, end);
        },
        back: () => send(one, details.open),
        rest: () => stand(one, details.open),
      };
    };
    /** The total can be moved: in the flow of the page and beside the list it cannot (R522a). */
    const loose = (total) => getComputedStyle(total).position === "fixed";
    /** Opens or closes the total by a press on its line; false where the browser does it. */
    const turn = (total, end) => {
      if (!loose(total)) return false;
      takeTotal(total).send(end);
      return true;
    };

    // ----- the finger

    /**
     * The finger that is down: where, its last moves, and `take`, which takes hold of what it is on;
     * `one` is that once it pulls, or at once when it was on its way. Null without a finger on it.
     */
    let held = null;
    /** When the last pull ended: the click that may follow it is not a tap. */
    let pulledAt = Number.NEGATIVE_INFINITY;
    /** Gives the pull up: what it held goes back. */
    const giveBack = () => {
      if (held?.one) {
        held.one.back();
        pulledAt = performance.now();
      }
      held = null;
    };
    /** Ends a pull, and what the total was still doing after one, at once. */
    const drop = () => {
      if (held?.one) {
        held.one.rest();
        pulledAt = performance.now();
      }
      held = null;
      if (gliding) stand(gliding, gliding.details.open);
    };

    /** What there is to take hold of under a finger, and whether it is on its way; null for nothing. */
    const gripOf = (target) => {
      const grip = target.closest(".total :is(summary, .total-head), .dialog-head");
      if (!grip) return null;
      if (grip.matches(".dialog-head")) {
        const { dialog } = sheet ?? {};
        if (WIDE.matches || !dialog?.contains(grip) || target.closest("button")) return null;
        // One that is scrolled stays where it is.
        if (dialog.querySelector(".dialog-body").scrollTop > 0) return null;
        const moves = coming.some(({ playState }) => playState !== "finished");
        return { grip, moves, take: () => takeSheet(dialog) };
      }
      const total = grip.closest(".total");
      return loose(total) ? { grip, moves: gliding !== null, take: () => takeTotal(total) } : null;
    };
    document.addEventListener("pointerdown", (event) => {
      // A second finger ends the pull of the first.
      giveBack();
      if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
      pulledAt = Number.NEGATIVE_INFINITY;
      const found = gripOf(event.target);
      if (!found) return;
      const { grip, moves, take } = found;
      grip.setPointerCapture(event.pointerId);
      const { pointerId: id, clientX: x, clientY: y, timeStamp: time } = event;
      // What moves stands still under the finger.
      held = { id, x, y, trail: [{ y, time }], take, one: moves ? take() : null, pulls: false };
    });
    const heldAt = ({ one, y }, now) => between(0, one.from + now - y, one.most);
    document.addEventListener("pointermove", (event) => {
      if (event.pointerId !== held?.id) return;
      const { clientX: x, clientY: y, timeStamp: time } = event;
      if (!held.pulls) {
        if (Math.hypot(x - held.x, y - held.y) < TAP_PX) return;
        // Sideways first, it is no pull, whatever the finger does next.
        if (!held.one && Math.abs(x - held.x) >= Math.abs(y - held.y)) {
          held = null;
          return;
        }
        held.pulls = true;
        held.one ??= held.take();
      }
      held.trail = [...held.trail.filter((was) => time - was.time <= THROW_MS), { y, time }];
      held.one.put(heldAt(held, y));
    });
    document.addEventListener("pointerup", (event) => {
      if (event.pointerId !== held?.id) return;
      const { clientY: y, timeStamp: time } = event;
      const { one, pulls, trail } = held;
      const at = one ? heldAt(held, y) : 0;
      held = null;
      if (pulls) {
        const from = trail.find((was) => time - was.time <= THROW_MS) ?? { y, time };
        one.release(at, (y - from.y) / Math.max(1, time - from.time));
        pulledAt = time;
      } else one?.back();
    });
    document.addEventListener("pointercancel", (event) => {
      if (event.pointerId === held?.id) giveBack();
    });
    document.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0 || event.timeStamp - pulledAt >= MARK_MS) return;
        event.preventDefault();
        event.stopPropagation();
      },
      true,
    );

    // ----- a message

    /** What lets the message rise. */
    let rising = null;
    const rise = (line) => {
      if (asleep()) return;
      safely(
        () => {
          rising = run(line, [{ translate: "-50% 24px", opacity: 0 }, {}], "message", "press");
          // Only there it is seen whether it stands over the panel.
          rising.onfinish = tone;
        },
        () => {},
      );
    };

    // ----- what ends all of it

    // A phone that is turned, or another app over this one: the finger may never come up here.
    addEventListener("resize", drop);
    const settleAll = () => {
      drop();
      still();
      clear();
      rising?.cancel();
    };
    WIDE.addEventListener("change", settleAll);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) settleAll();
    });
    const busy = () => gliding !== null || closing !== null;
    return { open, close, turn, drop, rise, busy };
  })();

  /** The reader did something since the page was loaded. */
  let begun = false;
  for (const name of ["pointerdown", "keydown", "wheel"])
    addEventListener(name, () => (begun = true), { capture: true, once: true, passive: true });
  /** The small bar at the top of a phone stands once the heading and its figure have gone (R551). */
  const track = () => {
    const end = document.querySelector(".panel")?.getBoundingClientRect().bottom ?? 0;
    const back = document.querySelector(".head [data-back]");
    root.toggleAttribute("data-scrolled", scrollY > 6);
    root.toggleAttribute("data-past", scrollY > 24 && (back !== null || end < 150));
    tone();
    settleBar();
    // Loaded again, the browser scrolls to where the page was: that is its first drawing still (R562).
    if (begun) return;
    for (const one of document.getAnimations()) if (one instanceof CSSTransition) one.finish();
  };
  addEventListener("scroll", track, { passive: true });
  // Brought back by the browser, or loaded again and scrolled to where it was: a new screen too.
  addEventListener("pageshow", () => {
    turned = null;
    track();
  });

  // The bar at the foot of a phone (R550): its icons alone while the page is read downwards, whole
  // again once the page moves up and on every new screen; with the focus it is whole (app.css). Only
  // the reader makes it change: not the bounce at either end, a page that grew or shrank, an open
  // sheet or a phone's keyboard, which move the page as well.
  /** It shrinks only below this. */
  const BAR_FROM = 80;
  /** How far the page moves one way before the bar changes: a finger at rest trembles less. */
  const BAR_MOVE = 8;
  /** The furthest the page was the way it last went, from where a turn is measured; null on a new screen. */
  let turned = null;
  /** Where the page stood last, and how high it was. */
  let stood = 0;
  let high = 0;
  const TYPED = "textarea, input:not([type=radio], [type=checkbox])";
  const settleBar = () => {
    const height = root.scrollHeight;
    const most = Math.max(0, height - innerHeight);
    const y = Math.min(Math.max(scrollY, 0), most);
    const anew = turned === null || document.readyState !== "complete";
    const moved =
      height !== high || stood > most || sheet || document.activeElement?.matches(TYPED);
    const was = !anew && root.hasAttribute("data-small-bar");
    if (anew || moved) turned = y;
    else turned = was ? Math.max(turned, y) : Math.min(turned, y);
    const small = was
      ? turned - y < BAR_MOVE && y > BAR_FROM - BAR_MOVE
      : y > BAR_FROM && y - turned >= BAR_MOVE;
    if (small !== was) turned = y;
    root.toggleAttribute("data-small-bar", small);
    stood = y;
    high = height;
  };

  /** The last thing used was a key: only then does the focus go where it draws a ring. */
  let byKeys = false;
  addEventListener("keydown", ({ key, target }) => {
    // Typing on a phone's own keyboard is touch.
    byKeys = key === "Tab" || !target.matches?.("input") || matchMedia("(hover: hover)").matches;
  });
  addEventListener("pointerdown", () => {
    byKeys = false;
  });

  // The second press of a double click is no press on what the first one brought there or uncovered.
  /** Within this time and this near, two presses are one double click. */
  const TWICE_MS = 500;
  const TWICE_PX = 24;
  /** Where and when a press did what is done only once; null after any other press. */
  let acted = null;
  /** The press going on is the second one: nothing hears of it. */
  let second = false;
  const onlyOnce = ({ detail, clientX, clientY }) => {
    if (detail > 0) acted = { x: clientX, y: clientY, at: performance.now() };
  };
  for (const name of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"])
    addEventListener(
      name,
      (event) => {
        if (name === "pointerdown") {
          second =
            acted !== null &&
            performance.now() - acted.at < TWICE_MS &&
            Math.hypot(event.clientX - acted.x, event.clientY - acted.y) < TWICE_PX;
          if (!second) acted = null;
        }
        // A click without a press is one of the keys.
        if (!second || (name === "click" && event.detail === 0)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );

  // A message at the foot of the screen, for a moment (R543): over an open sheet it is part of it, for
  // nothing beside the sheet can be reached.
  /** How long a message stands; from the start again once nothing points at it. */
  const MESSAGE_MS = 7_000;
  /** This soon after a message came, Enter was meant for what it answers. */
  const MEANT_MS = 600;
  /** Said when no answer came. It is over with the next screen; every other message stays its time. */
  const LOST = "No connection";
  let message = null;
  const hush = () => {
    clearTimeout(message?.timer);
    message?.line.remove();
    message = null;
  };
  /** Over the dark panel a message is light. */
  const tone = () => {
    if (!message) return;
    const { top, height } = message.line.getBoundingClientRect();
    const end = document.querySelector(".panel")?.getBoundingClientRect().bottom ?? 0;
    message.line.toggleAttribute("data-on-panel", end > top + height / 2);
  };
  /** Says something; `undo` takes back what it says. By keys Undo has the focus at once. */
  const say = (text, undo) => {
    hush();
    const from = document.activeElement;
    const line = document.createElement("div");
    line.className = line.id = "message";
    line.setAttribute("role", "status");
    const words = line.appendChild(document.createElement("span"));
    const end = () => {
      const had = line.contains(document.activeElement);
      hush();
      // What was pressed may be gone with what it did.
      const back = from?.isConnected && from !== document.body ? from : null;
      if (had) (back ?? document.querySelector("#main"))?.focus({ preventScroll: true });
    };
    const stay = () => clearTimeout(message?.timer);
    const wait = () => {
      stay();
      if (message?.line === line) message.timer = setTimeout(end, MESSAGE_MS);
    };
    for (const come of ["pointerenter", "focusin"]) line.addEventListener(come, stay);
    for (const go of ["pointerleave", "focusout"]) line.addEventListener(go, wait);
    line.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      end();
    });
    if (undo) {
      const button = line.appendChild(document.createElement("button"));
      const born = performance.now();
      button.type = "button";
      button.textContent = "Undo";
      button.addEventListener("click", (event) => {
        if (event.detail === 0 && performance.now() - born < MEANT_MS) return;
        onlyOnce(event);
        end();
        undo();
      });
    }
    (sheet?.dialog ?? document.body).append(line);
    // Over a sheet, not in it: it stays where it is when a finger moves the sheet.
    if (sheet) {
      line.popover = "manual";
      line.showPopover?.();
    }
    message = { line, timer: 0, over: text === LOST && !undo };
    wait();
    tone();
    hand.rise(line);
    // Put in once the line is there: only a change of it is spoken.
    requestAnimationFrame(() => {
      words.textContent = text;
    });
    if (undo && byKeys) line.lastChild.focus({ preventScroll: true });
  };

  // Links open in place: the next screen is fetched, its body put in this document and its address
  // in the history, so nothing is loaded or set up again. The screens a tap can reach are fetched
  // ahead, in memory only. Whatever goes wrong, the browser loads the page itself.
  /** A page fetched ahead, or a screen left, is shown at once for this long; older, it is fetched. */
  const KEEP_MS = 300_000;
  /** A screen shown from a copy older than this is brought up to date right after. */
  const STALE_MS = 5_000;
  /** A screen left open is brought up to date this often while it is looked at. */
  const EVERY_MS = 60_000;
  /** With no connection it is tried again this often. */
  const RETRY_MS = 3_000;
  /** After this long without an answer a request may be lost: the next one is sent beside it. */
  const AGAIN_MS = 2_000;
  /** The most requests on their way: a lost one holds one of the browser's six connections. */
  const MOST = 4;
  /** How often the page looks whether one of these is due. */
  const TICK_MS = 1_000;
  const KEPT = 10;
  /** On the screen of a site: the ranges, the places of the bar, every page and the first sources. */
  const AHEAD = 20;
  const LANES = 3;
  const WAIT_MS = 10_000;
  /** After this long without an answer the tapped tab shows as selected. */
  const MARK_MS = 100;
  /** The id of what holds the notification switches and their sentence. */
  const ROW = "notifications";
  /** Fetched pages by address: when, and a promise of the text (null: let the browser load it). */
  const fetched = new Map();
  /** Screens left, by history entry: their own nodes, so an opened list is still open. */
  const kept = new Map();
  let turn = 0;
  let entries = 0;
  /**
   * The state of an entry: its name, where it stands among those of this document, and where the
   * screen stands that Back returns to; none on the first screen of a way (R505).
   */
  const newEntry = (at, from) => ({
    vigia: `${Date.now()}-${++entries}`,
    place: at,
    ...(from === undefined ? {} : { from }),
  });
  /** Where the entry of the screen shown stands among those of this document. */
  let place = 0;
  /** Where the screen stands that Back returns to from it, as its entry says. */
  let origin;
  let shown = "";
  /** When the figures shown were read: a kept screen says when, on its root element (R470c). */
  let shownAt = Number(root.dataset.read) || Date.now();
  /** The address of the screen shown; the location is ahead of it while a screen is on the way. */
  let shownHref = location.href;

  /** The server cannot be reached: set by a fetch that got no answer, cleared by one that did. */
  let offline = false;
  /** The last answer was 500 or more: something in front answers, Vigia does not. */
  let failing = false;
  /** Answers so far: a fetch that fails after a later one was answered says nothing about now. */
  let answers = 0;
  /** The first of some requests to be answered, or the last to be lost when none is. */
  const first = (asks) =>
    new Promise((done) => {
      let left = asks.length;
      for (const asked of asks)
        asked.text.then(() => {
          left -= 1;
          if (!asked.lost || left === 0) done(asked);
        });
    });

  /**
   * Whether screens are kept on this device: in a secure context, in a browser that asks for a page
   * while its worker looks (R470b), and never on sample data, as in the published demo (R476).
   */
  const keeping =
    !root.hasAttribute("data-sample") &&
    isSecureContext &&
    Boolean(navigator.serviceWorker) &&
    "navigationPreload" in ServiceWorkerRegistration.prototype;
  /** On every page answer of the dashboard (R472). */
  const PAGE_HEADER = "x-vigia-page";
  /**
   * Neither kept nor brought up to date: a form has no figures and may hold an error that is not on the
   * page a GET answers, and what loaded an error page could load it again (R472a).
   */
  const FORMS = ["add", "marks", "remove", "missing"];

  /** How long the worker may take to answer a message. */
  const WORKER_MS = 2_000;

  /** The worker of the dashboard, also of a page loaded past it; null without one (R475). */
  const workerOf = async () => {
    if (!keeping) return null;
    const { controller } = navigator.serviceWorker;
    if (controller) return controller;
    return (await navigator.serviceWorker.getRegistration("/").catch(() => null))?.active ?? null;
  };

  /** What the worker answers to a message, once it has done what it says; null without an answer. */
  const askWorker = async (message) => {
    const worker = await workerOf();
    if (!worker) return null;
    const { port1, port2 } = new MessageChannel();
    return new Promise((done) => {
      port1.onmessage = ({ data }) => done(data);
      worker.postMessage(message, [port2]);
      setTimeout(done, WORKER_MS, null);
    }).finally(() => port1.close());
  };

  /**
   * Has the worker delete screens; over once it has. Asked again when no answer came: a worker being
   * replaced may have lost it.
   */
  const clear = async (message) => (await askWorker(message)) ?? askWorker(message);

  /** An address as it is kept: without its fragment. */
  const plain = (href) => href.split("#")[0];

  /** The style sheet and script a document runs on; a page made for others is loaded whole. */
  const files = (doc) =>
    [...doc.head.querySelectorAll("link[rel=stylesheet], script[src]")]
      .map((el) => el.getAttribute("href") || el.getAttribute("src"))
      .join(" ");

  /** A tab notes there the addresses a refresh had it load (R472a). */
  const LOADED = "vigia-loaded ";
  /** Notes the load of an address; false when it was noted before, or cannot be: then no refresh loads it. */
  const noteLoad = (href) => {
    try {
      if (sessionStorage.getItem(LOADED + plain(href)) !== null) return false;
      sessionStorage.setItem(LOADED + plain(href), "1");
      return true;
    } catch {
      return false;
    }
  };
  const unnoteLoad = (href) => {
    try {
      sessionStorage.removeItem(LOADED + plain(href));
    } catch {
      // Nothing is noted.
    }
  };

  /**
   * The text of an answer to a request for a page, or null when it is no use. With a worker the
   * answer is judged, whoever asked for it, and what it says is deleted (R472, R472b): that address
   * when its page is gone, every screen when it is another version or not the dashboard's at all, as
   * a sign-in. `cleared` is then the end of that deletion, and says that the browser has to load the
   * address. Without a worker nothing is kept and nothing is judged.
   */
  const judge = async (asked, answer) => {
    const { status, headers } = answer;
    const own = headers.has(PAGE_HEADER) && status !== 401 && status !== 403;
    // Without a worker too: one may be there by the time the screen is shown.
    if (own && status === 200) asked.headers = [...headers];
    if (!(await workerOf())) {
      const html = (headers.get("content-type") || "").startsWith("text/html");
      return html && status < 500 ? answer.text() : null;
    }
    if (status >= 500) return null;
    if (own && status === 200) {
      const text = await answer.text();
      // The head alone names the files: the rest is not read for a page that may never be shown.
      const head = new DOMParser().parseFromString(text.split("</head>")[0], "text/html");
      if (files(head) === files(document)) {
        unnoteLoad(asked.href);
        return text;
      }
    } else answer.body?.cancel().catch(() => {});
    if (own && status !== 200) asked.cleared = clear({ drop: plain(asked.href) });
    else {
      asked.all = true;
      asked.cleared = clear({ forget: true });
      // Fetched before: they are of the same time as what was deleted.
      for (const [href, { waiting: due }] of fetched) if (!due) fetched.delete(href);
    }
    return null;
  };

  /**
   * Gives the screen shown to the worker to keep, as the server sent it, with the time it was asked
   * for and the files it names. `doc` is that answer, read.
   */
  const keep = (asked, text, doc) => {
    const worker = keeping ? navigator.serviceWorker.controller : null;
    if (!worker || !asked.headers || FORMS.includes(doc.body.dataset.screen)) return;
    if (document.querySelector("[aria-invalid]")) return;
    const links = doc.head.querySelectorAll("link[rel=stylesheet], link[rel=preload], script[src]");
    const named = [...links].map(
      (el) => new URL(el.getAttribute("href") || el.getAttribute("src"), location.origin).href,
    );
    const { at, headers } = asked;
    worker.postMessage({ keep: { href: plain(shownHref), at, headers, text, files: named } });
  };

  /** The requests on their way, the oldest first. */
  const waiting = new Set();
  /** The address a tap or Back waits for, if one does. */
  let wanted = null;

  /**
   * Sends a request for a page. Past MOST one is given up: the oldest one fetched ahead, else the
   * refresh of the page shown. When all are for the page wanted, the oldest of them stays, as the
   * likeliest to be answered on a slow network. `waiting` lasts until it is answered or lost.
   */
  const send = (href) => {
    const before = answers;
    const end = new AbortController();
    const timer = setTimeout(() => end.abort(), WAIT_MS);
    const asked = { href, at: Date.now(), text: null, lost: true, waiting: true, dropped: false };
    asked.headers = null;
    asked.cleared = null;
    asked.all = false;
    asked.drop = () => {
      waiting.delete(asked);
      if (fetched.get(href) === asked) fetched.delete(href);
      asked.dropped = true;
      end.abort();
    };
    if (waiting.size >= MOST) {
      const all = [...waiting];
      const spare = all.filter((old) => old.href !== wanted);
      (spare.find((old) => old.href !== shownHref) || spare[0] || all[1]).drop();
    }
    waiting.add(asked);
    // A redirect is the browser's to follow: it may lead to another origin, a sign-in say.
    // Past the browser's cache, which holds no page anyway: it would keep a second request for an
    // address waiting for the first.
    asked.text = fetch(href, { redirect: "manual", cache: "no-store", signal: end.signal })
      .then((answer) => {
        asked.lost = false;
        answers += 1;
        failing = answer.status >= 500;
        if (offline) {
          // Any answer will do: the figures follow.
          offline = false;
          setTimeout(refresh);
        }
        return judge(asked, answer);
      })
      .catch(() => {
        // Out of time counts too: a network that drops what is sent never says no.
        // An answer that broke off is lost as well.
        asked.lost = true;
        // One given up here says nothing about the connection.
        if (answers === before && !asked.dropped) offline = true;
        return null;
      })
      .finally(() => {
        clearTimeout(timer);
        waiting.delete(asked);
        asked.waiting = false;
      });
    return asked;
  };

  /**
   * A screen's request: when it was made, its text (null when it is no use) and, once that is known,
   * its headers, whether it was lost (no answer came at all) and what was deleted for it. `again`
   * asks anew; the copy there is stays at hand until the new one has arrived. One that has waited too
   * long may be lost with the network it was sent into: another is sent beside it, and the first
   * answer serves both.
   */
  const page = (href, again = false) => {
    const had = fetched.get(href);
    const age = had ? Date.now() - had.at : 0;
    if (had && !again && age < (had.waiting ? AGAIN_MS : KEEP_MS)) return had;
    let asked = send(href);
    if (had?.waiting) {
      const both = [asked, had];
      asked = { at: asked.at, text: null, lost: true, waiting: true };
      const joined = asked;
      joined.text = first(both).then((one) => {
        joined.at = one.at;
        joined.lost = one.lost;
        joined.headers = one.headers;
        joined.cleared = one.cleared;
        joined.all = one.all;
        joined.waiting = false;
        return one.text;
      });
    }
    const keeps = again && had !== undefined;
    if (!keeps) fetched.set(href, asked);
    asked.text.then((text) => {
      const held = fetched.get(href);
      if (text !== null) {
        if (!held || held.at <= asked.at) fetched.set(href, asked);
      } else if (held === asked || (held === had && !asked.lost)) fetched.delete(href);
    });
    return asked;
  };

  /**
   * The request that answers a tap: asked again beside the first while no answer comes, so a tap
   * made as the connection returns does not wait for one that was lost. It is lost when all are, or
   * after WAIT_MS. Null once `mine` is over.
   */
  const reach = async (href, again, mine) => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    wanted = href;
    const end = wait(WAIT_MS).then(() => ({ at: Date.now(), text: null, lost: true }));
    const asks = [page(href, again)];
    for (;;) {
      const asked = await Promise.race([first(asks), end, wait(AGAIN_MS)]);
      if (mine !== turn) return null;
      if (asked) {
        wanted = null;
        return asked;
      }
      asks.push(page(href, again));
    }
  };

  /** The list of sites stays where it was scrolled to, unless the site chosen is out of its sight. */
  const settleSide = (y) => {
    const list = document.querySelector(".side-sites");
    if (!list) return;
    list.scrollTop = y;
    const on = list.querySelector("[aria-current]");
    if (!on) return;
    const { top, bottom } = list.getBoundingClientRect();
    const row = on.getBoundingClientRect();
    if (row.top < top || row.bottom > bottom)
      list.scrollTop += (row.top + row.bottom - top - bottom) / 2;
  };

  /** The way to the screen that comes, from its entry and that of the one shown (R561). */
  const wayTo = (screen) => {
    const next = history.state ?? {};
    if (next.from === place) return "deeper";
    if (origin !== undefined && next.place === origin) return "back";
    return screen === document.body.dataset.screen ? "figures" : "tab";
  };

  /** Puts a screen in the document, keeping the one that was there. A message stays where it is. */
  const put = (nodes, title, screen, entry, at) => {
    move.watch(wayTo(screen));
    unmark();
    if (message?.over) hush();
    turned = null;
    const focus = document.activeElement?.closest("a, button, summary");
    const side = document.querySelector(".side-sites")?.scrollTop ?? 0;
    // A day that is only pointed at is not found again on the way back; one that is held is (R536).
    graphsIn(document).forEach(rest);
    point(null);
    light(null);
    asSent();
    const left = [...document.body.childNodes].filter((node) => node !== message?.line);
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
    for (const node of left) node.remove();
    document.body.prepend(...nodes);
    document.body.dataset.screen = screen;
    document.title = title;
    showGraphs();
    showOverview();
    follow(true);
    shown = entry;
    owed = null;
    shownAt = at;
    shownHref = location.href;
    place = history.state?.place;
    origin = history.state?.from;
    showTheme();
    settleSide(side);
    readDevice();
    setTimeout(() => {
      refresh();
      ahead();
    }, MARK_MS);
  };

  const read = (text) => new DOMParser().parseFromString(text, "text/html");

  /** The page asked for as a screen in this document; false when the browser has to load it. */
  const draw = (asked, text, entry, before) => {
    if (text === null) return false;
    const doc = asked.doc ?? read(text);
    // Its nodes go into this document: another time it is read again.
    asked.doc = null;
    if (!doc.body.dataset.screen || files(doc) !== files(document)) return false;
    before?.();
    put([...doc.body.childNodes], doc.title, doc.body.dataset.screen, entry, asked.at);
    keep(asked, text, doc);
    return true;
  };

  /** Attributes the reader's own actions set: a refresh leaves them as they are. */
  const own = (el, name) =>
    (name === "open" && el.localName === "details") ||
    (name === "aria-busy" && el.localName === "form");

  /** A form that says why it was refused, or where something was typed: it is the reader's (R421). */
  const held = (form) =>
    form.querySelector("[aria-invalid]") !== null ||
    [...form.elements].some((el) => el.localName === "input" && el.value !== el.defaultValue);

  /** What tells a node from its siblings: a card's address, a list's heading; empty for the rest. */
  const nameOf = (node) =>
    node instanceof Element
      ? node.id || node.getAttribute("aria-labelledby") || node.getAttribute("href") || ""
      : "";

  /**
   * Makes a node like another by changing only what differs, so the scroll, the focus, the opened
   * lists and the ticked boxes of everything else stay. A named child is matched by its name, so a
   * row that moves is still the same row. An open sheet and a form in use are left alone; `whole`
   * changes a form all the same.
   */
  const patch = (from, to, whole = false) => {
    if (from.isEqualNode(to) || from === sheet?.dialog) return;
    // The notification switches are this device's, not the new screen's (R459g).
    if (from.id === ROW && to.id === ROW) return;
    if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName || from.id !== to.id) {
      from.replaceWith(to);
      return;
    }
    if (!(from instanceof Element)) {
      from.nodeValue = to.nodeValue;
      return;
    }
    if (!whole && from.localName === "form" && held(from)) return;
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
        patch(old, node, whole);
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
  /** The screen shown came with a page load: it is asked for once more, whatever its age (R470). */
  let once = false;

  const inUse = () => sheet !== null || [...document.forms].some(held);
  /** The entry whose screen a refresh found to be loaded by the browser, until that is done. */
  let owed = null;
  /** The load on its way: its address, and whether a refresh made it, not the reader. */
  let going = null;
  /** The browser is on its way to another page: a refresh does not take the reader elsewhere. */
  let leaving = false;

  /** The browser loads an address: a GET of it, never a reload, which could send a form again (R472). */
  const load = (href, how = "assign", due = false) => {
    leaving = true;
    going = { href, due };
    // From an open sheet the page takes the place of the sheet's entry.
    location[atSheet ? "replace" : how](plain(href));
  };

  /** Gives up the load on its way, if there is one; one that a refresh made is owed again. */
  const halt = () => {
    if (going === null) return;
    // What the page itself waits for ends with it, and says nothing about the connection.
    for (const asked of [...waiting]) asked.drop();
    stop();
    unnoteLoad(going.href);
    if (going.due) owed = shown;
    going = null;
    leaving = false;
  };

  /**
   * The load a refresh found due: once for an address in a tab (R472a), and not while a form holds
   * something (R472d), a finger is down, a notification switch is on its way, the reader is on the
   * way to another screen or Vigia cannot be reached.
   */
  const settle = () => {
    if (owed === null) return;
    const away = leaving || wanted !== null || plain(location.href) !== plain(shownHref);
    if (owed !== shown) owed = null;
    else if (offline || failing || refreshing || document.hidden) return;
    else if (!away && !pressed && !switching && !inUse()) {
      owed = null;
      if (noteLoad(shownHref)) load(shownHref, "replace", true);
    }
  };

  /**
   * Brings the screen shown up to date in place when it comes from an older copy. Nothing says so:
   * the figures change where they stand. Without an answer the screen stays as it is (R553). `given` is
   * an answer there already is, as to a form.
   */
  const refresh = async (given) => {
    if (refreshing || document.visibilityState !== "visible") return;
    // Not before the whole page is there to compare with.
    if (document.readyState === "loading") return;
    if (FORMS.includes(document.body.dataset.screen)) return;
    if (!offline && !once && Date.now() - shownAt < STALE_MS) return;
    refreshing = true;
    once = false;
    const entry = shown;
    const at = given?.at ?? Date.now();
    askedAt = at;
    const asked = given ?? page(shownHref, true);
    const text = await asked.text;
    // Nor while something moves: new figures go on from where it ends.
    while ((pressed || move.busy() || hand.busy()) && entry === shown)
      await new Promise((done) => setTimeout(done, MARK_MS));
    refreshing = false;
    if (entry !== shown) {
      // Another screen came meanwhile: the answer is not its own.
      refresh();
      return;
    }
    if (at < shownAt) return;
    if (asked.cleared) {
      await asked.cleared;
      if (entry !== shown || at < shownAt) return;
      owed = entry;
      settle();
      return;
    }
    if (text === null) return;
    // Good again, as after a sign-in in another tab.
    owed = null;
    const doc = new DOMParser().parseFromString(text, "text/html");
    if (!doc.body.dataset.screen || files(doc) !== files(document)) return;
    // A form in use or an open sheet has no place on the new screen (its site was removed): the old
    // one stays.
    const mine = [...[...document.forms].filter(held), ...(sheet ? [sheet.dialog] : [])];
    if (mine.some(({ id }) => !doc.getElementById(id))) return;
    // One in a sheet stays with the sheet.
    if (message?.line.parentElement === document.body)
      doc.body.append(message.line.cloneNode(true));
    // The day read is read on the new screen before it goes in, so a reading that did not change is
    // not written again (a screen reader would say it again).
    equip(doc, graphsIn(document));
    keepOrder(doc, shownHref);
    const focus = document.activeElement;
    const waited = document.querySelector("main[data-waits]") !== null;
    // The new figures are those of all sites: the site pointed at has the graph again after them.
    // A day that is read is read again in them, and a row whose part is lit lights it again.
    const row = pointed;
    const part = lit;
    move.watch("figures", true);
    point(null);
    light(null);
    asSent();
    patch(document.body, doc.body);
    follow(true);
    point(row?.isConnected && row.dataset.days ? row : null);
    light(part?.isConnected ? partAt(part) : null);
    // Under a sheet it says nothing: the sheet has a line of its own for it.
    // A screen with a range has figures: it does not wait because its last site was removed.
    const counted =
      !document.querySelector("main[data-waits]") && document.querySelector(".lengths");
    if (waited && !sheet && counted) tell(FIRST_CAME);
    graphsIn(document).forEach(placeWords);
    move.on();
    // A row that moved lost the focus it had.
    if (focus?.isConnected && document.activeElement !== focus)
      focus.focus({ preventScroll: true });
    document.title = doc.title;
    shownAt = at;
    showTheme();
    keep(asked, text, doc);
    // Switches that came with this answer are as the server wrote them, without what this device gets.
    if (
      unsure !== null ||
      !alerts.known ||
      document.querySelector(`#${ROW} [data-kind]:not([aria-busy])`)
    )
      readDevice();
  };

  // Sheets (R506, R507): a list of links or a form over the screen it is part of. Open, it is a modal
  // dialog: the page behind it rests and the focus stays in it. An entry of the history stands for it,
  // so that the device's Back closes it; closed in another way, it takes that entry back.
  /** The open sheet: its dialog, what opened it, and what it held before. */
  let sheet = null;
  /** The entry shown is one of a sheet. */
  let atSheet = Boolean(history.state?.sheet);
  /** Over once the entry of a closed sheet is left. */
  let stepped = Promise.resolve();
  let arrive = null;

  /** The sheet a control opens: the list it names, or the form of the page it leads to. */
  const dialogOf = (control) => {
    const name = control.getAttribute("popovertarget");
    if (name !== null) return document.getElementById(name);
    if (!(control instanceof HTMLAnchorElement) || control.origin !== location.origin) return null;
    const leads = ({ dataset }) => new URL(dataset.opens, location.href).pathname;
    const forms = [...document.querySelectorAll("dialog[data-opens]")];
    return forms.find((dialog) => leads(dialog) === control.pathname) ?? null;
  };

  /** The screen on its way, or a load, is given up: what the reader did since counts. */
  const giveUp = () => {
    halt();
    unmark();
    turn++;
    wanted = null;
  };

  /**
   * Closes the open sheet as it was before; `back` also leaves its entry. It moves, but where the
   * browser itself has `moved` the screen.
   */
  const shut = (back = true, moved = false) => {
    if (!sheet) return;
    const { dialog, opener, held } = sheet;
    sheet = null;
    acted = null;
    if (back) giveUp();
    if (message && dialog.contains(message.line)) {
      message.line.removeAttribute("popover");
      document.body.append(message.line);
      // On a phone it stands at the foot from now on.
      if (!WIDE.matches) hand.rise(message.line);
    }
    hand.close(dialog, moved);
    dialog.close();
    dialog.replaceChildren(...held);
    if (dialog.hasAttribute("style")) dialog.removeAttribute("style");
    // The browser gave the focus back already; it is given again, with a ring only after keys.
    document.activeElement?.blur();
    opener.focus({ preventScroll: true, focusVisible: byKeys });
    if (!back || arrive) return;
    stepped = new Promise((done) => {
      arrive = done;
    });
    history.back();
  };

  /** A press beside the sheet, from its start to its end. */
  let aside = false;
  const beside = ({ target, clientX, clientY }) => {
    if (target !== sheet?.dialog) return false;
    const { top, right, bottom, left } = target.getBoundingClientRect();
    return clientY < top || clientY > bottom || clientX < left || clientX > right;
  };

  /** A phone's keyboard lies over the foot of the page: the sheet stands on it, all of it in sight. */
  const overKeys = () => {
    if (!sheet || !window.visualViewport) return;
    const { height, offsetTop, scale } = visualViewport;
    const covered = scale > 1.01 ? 0 : Math.round(innerHeight - height - offsetTop);
    if (covered <= 0) {
      for (const name of ["--covered", "--seen"]) sheet.dialog.style.removeProperty(name);
      return;
    }
    sheet.dialog.style.setProperty("--covered", `${covered}px`);
    sheet.dialog.style.setProperty("--seen", `${Math.round(height)}px`);
    const { activeElement } = document;
    if (sheet.dialog.contains(activeElement)) activeElement.scrollIntoView({ block: "nearest" });
  };
  for (const change of ["resize", "scroll"])
    window.visualViewport?.addEventListener(change, overKeys);

  /** Opens a sheet, in place of the one that is open. */
  const unfold = (dialog, control) => {
    // A screen on its way would take the sheet with it, and what is typed in it.
    giveUp();
    const opener = sheet?.opener ?? control;
    if (sheet) shut(false);
    else if (!arrive) {
      history.replaceState({ ...history.state, y: scrollY }, "");
      history.pushState({ ...history.state, sheet: true }, "");
      atSheet = true;
    }
    sheet = { dialog, opener, held: [...dialog.childNodes].map((node) => node.cloneNode(true)) };
    recall(dialog);
    dialog.showModal();
    // On the dialog itself: a phone sends no click from beside its controls to the document.
    dialog.onclick = (event) => {
      if (aside && beside(event)) shut();
    };
    overKeys();
    hand.open(dialog);
    // A field that brings up a phone's keyboard has the focus only where it is all there is to do.
    const field = dialog.querySelector(
      matchMedia("(hover: hover)").matches ? "[data-focus]" : "[data-focus=always]",
    );
    const first = byKeys ? dialog.querySelector(".dialog-body :is(a, button, input)") : null;
    (field ?? first ?? dialog.querySelector("h2")).focus({ preventScroll: true });
  };

  document.addEventListener("pointerdown", (event) => {
    aside = beside(event);
  });
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const control =
      event.target instanceof Element ? event.target.closest("a[href], button") : null;
    if (!control) return;
    if (sheet && (control.matches("[data-close], [data-back]") || control.href === location.href)) {
      event.preventDefault();
      shut();
      return;
    }
    // Opened before the script was there, a list is a popover, which its own Close closes.
    if (control.matches("[data-close]")) return;
    const dialog = dialogOf(control);
    if (dialog) {
      event.preventDefault();
      unfold(dialog, control);
      // Last: a sheet that gives its place to this one forgets the press.
      onlyOnce(event);
    }
  });
  // Escape, or a phone's own way to close.
  document.addEventListener(
    "cancel",
    (event) => {
      if (event.target !== sheet?.dialog) return;
      event.preventDefault();
      shut();
    },
    true,
  );
  // The browser has closed it by itself.
  document.addEventListener(
    "close",
    (event) => {
      // It comes late: a sheet opened since is not the one that closed.
      if (event.target === sheet?.dialog && !sheet.dialog.open) shut();
    },
    true,
  );
  addEventListener("popstate", (event) => {
    const was = atSheet;
    atSheet = Boolean(event.state?.sheet);
    const left = arrive;
    arrive = null;
    left?.();
    if (!was && !atSheet) return;
    if ((event.state?.vigia ?? "") !== shown) {
      // On to another screen, which the handler of links puts there.
      shut(false, event.hasUAVisualTransition);
      return;
    }
    event.stopImmediatePropagation();
    if (atSheet) history.back();
    else if (!left) {
      giveUp();
      shut(false, event.hasUAVisualTransition);
    } else if (sheet) {
      // Opened before the entry of the last one was left.
      history.pushState({ ...history.state, sheet: true }, "");
      atSheet = true;
    }
    // A load that waited for the sheet waits no more.
    settle();
  });
  // Loaded again on the entry of a sheet: the sheet is not open.
  addEventListener("load", () => {
    if (atSheet && !sheet) history.back();
  });
  // Brought back by the browser as it was left: a page loaded from an open sheet took its entry.
  addEventListener("pageshow", ({ persisted }) => {
    if (!persisted) return;
    leaving = false;
    atSheet = Boolean(history.state?.sheet);
    if (!atSheet) shut(false);
    else if (!sheet) history.back();
  });

  // The forms of the sheets and the list of notes are sent in place (R507, R543): what a form refuses
  // comes back in it, and what was done shows on the screen under it. A form that is a page of its own
  // is the browser's to send, once the server answers: without a connection its page would be lost (R553).
  /** Sends a form; null when no answer came. */
  const post = async (href, fields) => {
    // The worker sees the posts of the pages it controls; one loaded past it has to say (R473).
    if (keeping && !navigator.serviceWorker.controller)
      (await navigator.serviceWorker.getRegistration("/"))?.active?.postMessage({ forget: true });
    try {
      const answer = await fetch(href, {
        method: "POST",
        body: new URLSearchParams(fields),
        cache: "no-store",
        signal: AbortSignal.timeout(WAIT_MS),
      });
      const text = await answer.text();
      const asked = { at: Date.now(), text, headers: [...answer.headers], cleared: null };
      return { ...asked, answer, own: answer.headers.has(PAGE_HEADER) };
    } catch {
      return null;
    }
  };
  /** Every other screen there is a copy of is older than what was sent. */
  const outdate = () => {
    for (const asked of [...waiting]) if (asked.href !== wanted) asked.drop();
    fetched.clear();
    for (const was of kept.values()) was.at = Math.min(was.at, Date.now() - STALE_MS);
  };
  /** Brings the screen shown up to date after a form: with its answer, when that is this screen. */
  const renew = async (sent) => {
    outdate();
    refreshing = false;
    once = true;
    const same = sent.own && sent.answer.ok && plain(sent.answer.url) === plain(shownHref);
    await refresh(same ? sent : undefined);
    ahead();
  };
  /** The day of a note in short, with its year when it is not this one. */
  const shortDay = (day) => {
    const date = new Date(`${day}T00:00:00Z`);
    const month = date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" }).slice(0, 3);
    const year = day.slice(0, 4) === String(new Date().getFullYear()) ? "" : ` ${day.slice(0, 4)}`;
    return `${date.getUTCDate()} ${month}${year}`;
  };
  /** Says why a form was not taken: over its button, or where a message stands. */
  const fail = (form, words) => {
    const line = [...form.querySelectorAll(".err")].at(-1);
    if (line) line.textContent = words;
    else say(words);
  };
  /** Why Vigia refused what was sent, in the words of its form. */
  const reasonIn = (doc) =>
    [...doc.querySelectorAll(".err")].find((line) => line.textContent !== "")?.textContent ??
    FAILED;

  /** What was sent from a sheet that was closed before it failed, by the address it is sent to. */
  const unsent = new Map();
  const addressOf = (form) => new URL(form.action).pathname;
  /** Puts that back in the form of a sheet, once: that form, or null where something is typed by now. */
  const recall = (dialog) => {
    const form = [...dialog.querySelectorAll("form")].find((one) => unsent.has(addressOf(one)));
    if (!form || held(form)) return null;
    for (const [name, value] of Object.entries(unsent.get(addressOf(form)))) {
      const field = form.elements.namedItem(name);
      if (field) field.value = value;
    }
    unsent.delete(addressOf(form));
    return form;
  };
  /** Says why a form was not taken, also when it is not there any more: its text waits for the next. */
  const refuse = (form, fields, words) => {
    if (form.isConnected) {
      fail(form, words);
      return;
    }
    unsent.set(addressOf(form), fields);
    const again = sheet ? recall(sheet.dialog) : null;
    if (again) fail(again, words);
    else say(words);
  };
  /** The answer is for the page the form leads to once it was taken, whoever gave it. */
  const led = ({ id, dataset }, { redirected, url }) => {
    if (!redirected || !dataset.to) return false;
    const to = new URL(dataset.to, location.href).href;
    // The name of a new site ends the address.
    return id === "add-form" ? url.startsWith(to) : url === to;
  };

  /** Puts a note back, or takes it away again. Not done, it is offered again: the note is only here. */
  const undo = async (href, fields) => {
    const sent = await post(href, fields);
    if (sent?.own && sent.answer.ok) {
      await renew(sent);
      return;
    }
    const again = () => undo(href, fields);
    if (!sent) say(LOST, again);
    else if (!sent.own || sent.answer.status >= 500) say(FAILED, again);
    else say(reasonIn(new DOMParser().parseFromString(sent.text, "text/html")));
  };

  /** The form the browser is sending now. */
  let sending = null;
  const goOn = async (form, submitter) => {
    form.setAttribute("aria-busy", "true");
    const answer = await fetch(form.action, {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(WAIT_MS),
    }).catch(() => null);
    // Led elsewhere, to sign in again for one: the browser would send nothing, and say nothing.
    const refused = answer === null ? LOST : answer.type === "opaqueredirect" ? FAILED : null;
    if (refused !== null || !form.isConnected) {
      form.removeAttribute("aria-busy");
      if (form.isConnected) fail(form, refused);
      return;
    }
    // Busy until its page comes: pressed again meanwhile, it is not sent twice.
    sending = form;
    form.requestSubmit(submitter);
    sending = null;
  };
  addEventListener("pageshow", ({ persisted }) => {
    if (persisted)
      for (const form of document.querySelectorAll("form[aria-busy]"))
        form.removeAttribute("aria-busy");
  });

  document.addEventListener("submit", async (event) => {
    const form = event.target;
    if (event.defaultPrevented || form === sending) return;
    event.preventDefault();
    if (form.hasAttribute("aria-busy")) return;
    const { submitter } = event;
    if (!form.matches(".dialog form, #marks-list")) {
      goOn(form, submitter);
      return;
    }
    const fields = Object.fromEntries(new FormData(form));
    if (submitter?.name) fields[submitter.name] = submitter.value;
    const removed = submitter?.closest("li")?.querySelector("bdi")?.textContent;
    const entry = shown;
    /** The reader is still where it was sent from and began nothing else: the next screen may come. */
    const here = () =>
      shown === entry && wanted === null && !leaving && (sheet?.dialog.contains(form) || !inUse());
    form.setAttribute("aria-busy", "true");
    const sent = await post(form.action, fields);
    form.removeAttribute("aria-busy");
    if (!sent) {
      refuse(form, fields, LOST);
      return;
    }
    const { answer, text, own: ours } = sent;
    if (!ours) {
      // Taken, but something in front answered for the page it leads to: the browser goes there.
      if (!led(form, answer)) refuse(form, fields, FAILED);
      else if (here()) load(answer.url);
      else renew(sent);
      return;
    }
    const doc = new DOMParser().parseFromString(text, "text/html");
    const open = sheet?.dialog.contains(form) ? sheet.dialog : null;
    if (!answer.ok) {
      const again = form.isConnected ? doc.getElementById(form.id) : null;
      if (again) patch(form, again, true);
      else refuse(form, fields, reasonIn(doc));
      if (open) form.querySelector("[aria-invalid]")?.focus();
      return;
    }
    // What failed before is not wanted any more once the same was taken.
    if (unsent.get(addressOf(form))?.day === fields.day) unsent.delete(addressOf(form));
    if (form.id === "add-form") {
      if (open) {
        // The next step is the page the answer holds: its name and its card.
        open.querySelector("h2").textContent = doc.querySelector("h1 .tt").textContent;
        open
          .querySelector(".dialog-body")
          .replaceChildren(...doc.querySelector("[data-part=add]").childNodes);
        open.querySelector(byKeys ? ".dialog-body button" : "h2").focus({ preventScroll: true });
      }
      await renew(sent);
      return;
    }
    const said = form.dataset.said.replace("{day}", () => shortDay(fields.day));
    if (form.dataset.undo) {
      if (open) shut();
      const note = { day: fields.day, text: fields.text ?? removed };
      const back = new URL(form.dataset.undo, location.href).href;
      await renew(sent);
      say(said, () => undo(back, note));
      return;
    }
    // The site is gone, and its screens with it: on to where the answer led.
    outdate();
    await stepped;
    if (!here()) {
      await renew(sent);
      say(said);
      return;
    }
    const next = newEntry(place + 1);
    const asked = { ...sent, text: null };
    if (!draw(asked, text, next.vigia, () => enter(next, answer.url))) return load(answer.url);
    kept.delete(entry);
    scrollTo(0, 0);
    track();
    move.on();
    document.querySelector("#main")?.focus({ preventScroll: true });
    say(said);
  });

  // The first visit (R546): while the last step of adding a site, or the screen of one that waits, is in
  // sight, the page asks whether the visit came. The server answers with nothing until it did, then with
  // the page.
  /** From an answer to the next question; the tick of a second makes three of it. */
  const FIRST_MS = 2_500;
  /** Without an answer the next try waits twice as long, up to this. */
  const FIRST_SLOWEST_MS = 60_000;
  /** Looked at for so long without a visit, the page asks no more until the reader comes back to it. */
  const FIRST_FOR_MS = 1_800_000;
  const FIRST_CAME = "The first visit is here";
  /** What is asked for: its address, since when, when next, and how long an answer is waited out. */
  let watch = { of: "", from: 0, due: 0, gap: FIRST_MS };
  /** Says something to a screen reader alone. */
  const tell = (text) => {
    const line = document.body.appendChild(document.createElement("p"));
    line.className = "sr";
    line.setAttribute("role", "status");
    requestAnimationFrame(() => {
      line.textContent = text;
    });
    setTimeout(() => line.remove(), MESSAGE_MS);
  };
  const askFirst = async () => {
    if (document.visibilityState !== "visible") return;
    // The sheet over a screen that waits too is what the reader looks at.
    const place =
      document.querySelector(".live[data-waits]") ?? document.querySelector("main[data-waits]");
    const of = place ? new URL(place.dataset.waits, shownHref).href : "";
    const now = Date.now();
    if (of !== watch.of) watch = { of, from: now, due: now + FIRST_MS, gap: FIRST_MS };
    const mine = watch;
    if (!place || now < mine.due || now - mine.from > FIRST_FOR_MS) return;
    mine.due = Number.POSITIVE_INFINITY;
    const answer = await fetch(of, {
      headers: { "x-vigia-waits": "1" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(WAIT_MS),
    }).catch(() => null);
    const came = answer?.status === 200 && answer.headers.has(PAGE_HEADER);
    const text = came ? await answer.text().catch(() => null) : null;
    if (text === null) {
      mine.gap = answer?.status === 204 ? FIRST_MS : Math.min(2 * mine.gap, FIRST_SLOWEST_MS);
      mine.due = Date.now() + mine.gap;
      return;
    }
    if (mine !== watch || !place.isConnected) return;
    if (place.matches(".live")) {
      delete place.dataset.waits;
      place.textContent = FIRST_CAME;
    }
    const focus = document.activeElement;
    await renew({ at: now, text, headers: [...answer.headers], cleared: null, answer, own: true });
    // The button that copied the code went with the screen that waited.
    if (!focus?.isConnected) document.querySelector("#main")?.focus({ preventScroll: true });
  };
  /** Asks anew at once: the reader is back, or the connection. */
  const askAnew = () => {
    watch = { ...watch, from: Date.now(), due: 0, gap: FIRST_MS };
    askFirst();
  };

  // Notifications (R451, R452): the switches in Settings show what this device gets. The device
  // is known by a random id kept here; the server tells its switches by it, and they are believed only
  // when the push address it holds is this browser's (R459f).
  const DEVICE = "vigia-device";
  const REFUSED = {
    full: "10 devices get notifications already. Turn them off on one of those first.",
    address: "Vigia does not send to the push service of this browser.",
  };
  const FAILED = "That did not work. Try again.";
  const SILENT = "Vigia did not answer. Try again.";
  const UNKNOWN = "Vigia did not answer. The switches can be used once it does.";
  const GONE = "This device was no longer kept. Turn the switches on again.";
  /** How long a browser may take to subscribe before the switch gives up. */
  const SUBSCRIBE_MS = 30_000;
  const LAST = {
    unanswered: "The push service did not answer when the last notification was sent.",
    refused:
      "The push service refused the last notification. Turn both switches off, then on again.",
  };
  /** What Settings shows: `known` once the switches are, `problem` in place of the sentence (R544a). */
  let alerts = { known: false, weekly: false, busy: false, problem: "" };
  /**
   * The switch on its way, the browser's question included: its kind and where it was put. It shows so
   * from the press on, and goes back when that fails (R567).
   */
  let switching = null;
  /** How often this device was added: what a browser gives an earlier time is not for a later one. */
  let adds = 0;
  let reads = 0;
  /**
   * The push address a switch was about whose answer was lost, until the server says what it holds;
   * null when nothing is open.
   */
  let unsure = null;
  /** How long the server has to say so before the reader is told. */
  const HELD_MS = 3_000;
  /** What the sentence says when nothing is in the way, by the line it stands in. */
  const sentences = new WeakMap();

  const deviceId = () => {
    try {
      return localStorage.getItem(DEVICE);
    } catch {
      return null;
    }
  };

  /** Why no notification can reach this browser, or null (R452). */
  const barrier = () => {
    if (!isSecureContext) return "Notifications need a secure connection. Open Vigia over https.";
    const apple =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (apple && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches)
      return "On an iPhone or iPad, add Vigia to the Home Screen and open it from there.";
    if (!navigator.serviceWorker || !window.PushManager || !window.Notification)
      return "This browser does not take notifications.";
    if (Notification.permission === "denied")
      return "This browser blocks notifications from Vigia. Allow them in its settings.";
    return null;
  };

  const drawDevice = () => {
    const row = document.getElementById(ROW);
    if (!row) return;
    const off = row.hasAttribute("data-off");
    const why = off ? null : barrier();
    const usable = !off && why === null && alerts.known;
    for (const button of row.querySelectorAll("[data-kind]")) {
      const { kind } = button.dataset;
      const on = usable && (switching?.kind === kind ? switching.on : alerts[kind]);
      button.setAttribute("aria-checked", String(on));
      button.disabled = !usable;
      button.setAttribute("aria-busy", String(switching !== null));
    }
    const line = row.querySelector("[role=status]");
    if (!sentences.has(line)) sentences.set(line, line.textContent);
    const says = why ?? ((!off && alerts.problem) || sentences.get(line));
    // Only what is new is written: a screen reader says it again whenever it is.
    if (line.textContent !== says) line.textContent = says;
  };

  /** Asks the server about this device; null when Vigia gave no answer of its own. */
  const askDevice = async (path, init) => {
    try {
      const answer = await fetch(`/notifications${path}`, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(WAIT_MS),
        ...init,
      });
      if (!(answer.headers.get("content-type") || "").startsWith("application/json")) return null;
      return { status: answer.status, body: await answer.json() };
    } catch {
      return null;
    }
  };
  const postDevice = async (path, fields) => {
    // The worker sees the posts of the pages it controls; one loaded past it has to say (R473).
    if (keeping && !navigator.serviceWorker.controller)
      (await navigator.serviceWorker.getRegistration("/"))?.active?.postMessage({ forget: true });
    return askDevice(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(fields),
    });
  };

  const subscription = async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return (await registration?.pushManager.getSubscription()) ?? null;
  };

  const base64url = (bytes) =>
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  /** SHA-256 of the push address, as the server gives it. */
  const digestOf = async (address) =>
    base64url(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address))),
    );

  const stateOf = ({ weekly, busy, last }) => ({
    known: true,
    weekly: weekly === true,
    busy: busy === true,
    problem: LAST[last] || "",
  });
  const OFF = stateOf({});

  /** What the server holds of the device with this id: all off when it knows none, null without an answer. */
  const heldOf = async (id, ms = WAIT_MS) => {
    const headers = { "x-vigia-device": id };
    const answer = await askDevice("", { headers, signal: AbortSignal.timeout(ms) });
    if (answer?.status === 404) return OFF;
    if (answer?.status !== 200) return null;
    const own = await subscription().catch(() => null);
    const same = own !== null && (await digestOf(own.endpoint)) === answer.body.digest;
    return same ? stateOf(answer.body) : OFF;
  };
  /** Ends the subscription of this browser; with an address, only when it is still that one. */
  const unsubscribe = async (address) => {
    const own = await subscription().catch(() => null);
    if (address === undefined || own?.endpoint === address)
      await own?.unsubscribe().catch(() => {});
  };

  /** Reads the switches of this device and shows them. */
  const readDevice = async () => {
    const row = document.getElementById(ROW);
    if (!row) return;
    if (switching) {
      // Settings opened anew meanwhile: its row shows, and the switch on its way sets it.
      drawDevice();
      return;
    }
    const id = deviceId();
    if (row.hasAttribute("data-off") || barrier() !== null || !id) {
      reads += 1;
      alerts = OFF;
      drawDevice();
      return;
    }
    drawDevice();
    const mine = ++reads;
    const held = await heldOf(id);
    if (mine !== reads) return;
    alerts = held ?? { ...OFF, known: false, problem: UNKNOWN };
    drawDevice();
    if (held === null) return;
    const lost = unsure;
    unsure = null;
    // Another tab may have subscribed since: that one is not for this tab to end.
    if (lost !== null && !held.weekly && !held.busy) await unsubscribe(lost);
  };

  /** Subscribes anew and adds this device with one kind on; gives the state to show. */
  const addDevice = async (kind) => {
    // Throws where nothing is kept: a device without its id could not be switched off again.
    localStorage.setItem(DEVICE, deviceId() || "");
    // First, while the click still counts as the reader's: Safari asks at no other time.
    if ((await Notification.requestPermission()) !== "granted") return OFF;
    const made = await postDevice("/key", {});
    if (made?.status !== 200) return { ...OFF, problem: made ? FAILED : SILENT };
    await navigator.serviceWorker.register("/worker.js");
    const { pushManager } = await navigator.serviceWorker.ready;
    await (await pushManager.getSubscription())?.unsubscribe();
    const key = atob(made.body.key.replaceAll("-", "+").replaceAll("_", "/"));
    const mine = ++adds;
    const given = pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: Uint8Array.from(key, (c) => c.charCodeAt(0)),
    });
    const own = await Promise.race([
      given,
      new Promise((_, late) => setTimeout(late, SUBSCRIBE_MS)),
    ]).catch((why) => {
      // One that comes later is given up, unless the device was added since: the browser has only one.
      given
        .then(async (late) => {
          const held = deviceId() ? await heldOf(deviceId()) : null;
          if (mine === adds && !held?.weekly && !held?.busy) await late.unsubscribe();
        })
        .catch(() => {});
      throw why;
    });
    const { endpoint, keys } = own.toJSON();
    const { p256dh, auth } = keys;
    const { origin } = location;
    // Its id is kept before it is sent and is the same each time: whatever became of an answer, the
    // server has one device by it at most, which is found again or takes the place of the last (R459f).
    const id = deviceId() || base64url(crypto.getRandomValues(new Uint8Array(24)));
    localStorage.setItem(DEVICE, id);
    const fields = { id, endpoint, p256dh, auth, origin, kind, replaces: id };
    const added = await postDevice("/add", fields);
    const held = added === null ? await heldOf(id, HELD_MS) : null;
    if (added === null && held === null) {
      unsure = endpoint;
      return { ...OFF, problem: SILENT };
    }
    unsure = null;
    if (added?.status === 201 || held?.[kind]) {
      // Set anew, so that the other tabs hear of it and read it now that it is there.
      localStorage.removeItem(DEVICE);
      localStorage.setItem(DEVICE, added?.body.id ?? id);
      return held ?? { ...OFF, [kind]: true };
    }
    await own.unsubscribe();
    return { ...OFF, problem: added ? REFUSED[added.body.error] || FAILED : SILENT };
  };

  /** Switches a kind of a device that is on; the last one off ends its subscription too. */
  const switchDevice = async (kind, on) => {
    const last = !on && !(alerts.weekly && alerts.busy);
    const id = deviceId();
    const answer = await postDevice("/switch", { id, kind, on });
    if (answer && answer.status !== 200 && answer.status !== 404)
      return { ...alerts, problem: FAILED };
    const held = answer === null ? await heldOf(id, HELD_MS) : null;
    if (answer === null && held === null) {
      unsure = (await subscription().catch(() => null))?.endpoint ?? "";
      return { ...alerts, problem: SILENT };
    }
    unsure = null;
    const state = held ?? (answer.status === 200 ? stateOf(answer.body) : OFF);
    if (state.weekly || state.busy)
      return held && held[kind] !== on ? { ...held, problem: SILENT } : state;
    // With the answer lost the id stays: the server may hold the device with another address.
    if (answer) localStorage.removeItem(DEVICE);
    await unsubscribe();
    // No longer kept, as after the push service gave it up: all is off, and can be turned on anew.
    return last ? OFF : { ...OFF, problem: GONE };
  };

  document.addEventListener("click", async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest(`#${ROW} [data-kind]`);
    if (!button || switching) return;
    if (going?.due) halt();
    const { kind } = button.dataset;
    const on = !alerts[kind];
    switching = { kind, on };
    // From here on they move (app.css): not when this device's are read first.
    button.closest(`#${ROW}`).dataset.used = "";
    // A read still on its way knows nothing of this switch.
    reads += 1;
    alerts = { ...alerts, problem: "" };
    drawDevice();
    try {
      alerts = alerts.weekly || alerts.busy ? await switchDevice(kind, on) : await addDevice(kind);
    } catch {
      // The browser would not subscribe, or keeps nothing.
      alerts = { ...alerts, problem: FAILED };
    }
    switching = null;
    drawDevice();
  });
  // Coming back to it reads it again: a permission can change meanwhile.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") readDevice();
  });
  addEventListener("storage", (event) => {
    if (event.key === DEVICE) readDevice();
  });
  document.addEventListener("DOMContentLoaded", readDevice);

  /** Undoes the mark on a tapped tab, if there is one. */
  let unmark = () => {};

  /** Shows a tapped tab as selected while its screen is on the way. */
  const mark = (link) => {
    const nav = link.parentElement;
    if (!nav?.matches(".tabs, .lengths, .side, .side-sites, .choices")) return;
    const on = [...nav.children].find((one) => one.hasAttribute("aria-current"));
    const value = on?.getAttribute("aria-current") || "page";
    move.choose(() => {
      on?.removeAttribute("aria-current");
      link.setAttribute("aria-current", value);
    });
    unmark = () => {
      unmark = () => {};
      link.removeAttribute("aria-current");
      on?.setAttribute("aria-current", value);
    };
  };

  /**
   * The browser loads the page of a tap or of Back that cannot be drawn here (R472e), once what its
   * answer deletes is gone. It counts as the load a refresh would make of that address (R472a).
   */
  const loadFor = async (asked, href, mine, how) => {
    if (asked.cleared) {
      // Before the wait: a refresh that ends meanwhile does not load the screen left.
      leaving = true;
      await asked.cleared;
      if (mine !== turn) {
        leaving = false;
        return;
      }
      noteLoad(href);
    }
    load(href, how);
  };

  /**
   * Where Back returns to from the screen a link opens (R505): the screen it is on, or where that one
   * returns to for another range or order of it. The navigation, the list of sites and "All" start
   * anew, and so does Back itself where nothing was seen before.
   */
  const cameFrom = (link) => {
    if (link.closest("[data-root], [data-back]")) return undefined;
    return link.closest(".range, .today, #dialog-order") ? history.state?.from : place;
  };

  /** A new screen gets its entry in the history: after the one shown, or in place of a sheet's. */
  const enter = (entry, href) => {
    if (sheet) {
      shut(false);
      atSheet = false;
      history.replaceState(entry, "", href);
      return;
    }
    history.replaceState({ ...history.state, y: scrollY }, "");
    history.pushState(entry, "", href);
  };

  const open = async (link, byKey) => {
    // A load still on its way would take the reader from the screen tapped now.
    halt();
    const mine = ++turn;
    const href = link.href;
    const same = href === location.href;
    unmark();
    const slow = setTimeout(() => {
      if (mine === turn) mark(link);
    }, MARK_MS);
    const asked = await reach(href, same, mine);
    clearTimeout(slow);
    if (!asked) return;
    const text = await asked.text;
    if (text === null && asked.lost) {
      unmark();
      // The browser could show a kept screen (R472e), or else only its error page: then stay on what
      // there is, and say so (R553).
      const there = await askWorker({ has: plain(href) });
      if (mine !== turn) return;
      if (there === true && !same) return load(href);
      offline = true;
      say(LOST);
      return;
    }
    await stepped;
    if (mine !== turn) return;
    const entry = same ? history.state : newEntry(place + 1, cameFrom(link));
    const drawn = draw(asked, text, entry.vigia, () => {
      if (!same) enter(entry, href);
    });
    if (!drawn) {
      unmark();
      await loadFor(asked, href, mine);
      return;
    }
    scrollTo(0, 0);
    track();
    // From the keyboard the focus stays on the same link where the new screen has it.
    const again = byKey
      ? [...document.links].find(
          (a) =>
            a.href === href && a.textContent === link.textContent && a.getClientRects().length > 0,
        )
      : null;
    (again || document.querySelector("#main"))?.focus({ preventScroll: true });
    move.on(link.hasAttribute("data-back") ? "back" : undefined);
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

  /** When the browser has nothing else to do; one that does not tell gets it soon. */
  const idle = () =>
    new Promise((done) => (globalThis.requestIdleCallback ?? globalThis.setTimeout)(done));
  /** Lays a part of a page out where nobody sees it, gone again before anything is drawn. */
  const layOut = (part) => {
    const box = document.createElement("div");
    box.className = "trial";
    let copy = document.importNode(part, true);
    for (let el = part.parentElement; el.localName !== "body"; el = el.parentElement) {
      const holder = document.importNode(el, false);
      holder.append(copy);
      copy = holder;
    }
    box.append(copy);
    // In the body: the typeface is set there.
    document.body.append(box);
    box.getBoundingClientRect();
    box.remove();
  };
  /** The kinds of screens that were laid out before. */
  const laidOut = new Set([document.body?.dataset.screen]);
  /**
   * Reads a page fetched ahead while nothing else goes on, so that its tap does not wait for that (R575).
   * What a new screen takes longest for is its first text in each size and weight of the typeface: the
   * first of each kind is laid out as well, a part at a time.
   */
  const prepare = async (asked, mine) => {
    const text = await asked.text;
    await idle();
    if (text === null || asked.doc || mine !== turn) return;
    asked.doc = read(text);
    const kind = asked.doc.body.dataset.screen;
    if (laidOut.has(kind)) return;
    laidOut.add(kind);
    for (const part of asked.doc.querySelectorAll("#main section")) {
      await idle();
      if (mine !== turn) {
        laidOut.delete(kind);
        return;
      }
      layOut(part);
    }
  };

  /** Fetches the screens a tap can reach from here, in the order they are likely to be asked for. */
  const ahead = async () => {
    if (document.visibilityState !== "visible" || navigator.connection?.saveData) return;
    const now = Date.now();
    for (const [href, { at }] of fetched) if (now - at >= KEEP_MS) fetched.delete(href);
    const mine = turn;
    const links = [
      ...document.querySelectorAll(".range a, .today, .tabs a, .side > a"),
      ...document.querySelectorAll("#main a:not(.row, .page-row, .src, .go)"),
      ...document.querySelectorAll("#main a:is(.row, .page-row)"),
      ...document.querySelectorAll("#main a.src"),
      ...document.querySelectorAll("#main a.go"),
      ...document.querySelectorAll(".side-sites a"),
    ].filter(
      (a) =>
        inPlace(a) && a.href !== location.href && a.getClientRects().length > 0 && !dialogOf(a),
    );
    const queue = [...new Set(links.map((a) => a.href))].slice(0, AHEAD);
    const lane = async () => {
      while (queue.length > 0 && mine === turn) {
        const asked = page(queue.shift());
        prepare(asked, mine);
        await asked.text;
        // Lost or given up: the rest would only take the place of what the reader asked for.
        // Signed out or upgraded: the rest would be answered the same.
        if (asked.lost || asked.all) return;
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
  };

  document.addEventListener("DOMContentLoaded", () => {
    settleSide(0);
    track();
  });

  if (!history.state?.vigia) history.replaceState(newEntry(0), "");
  shown = history.state.vigia;
  place = history.state.place;
  origin = history.state.from;
  // Screens put back in place are scrolled here; a page the browser loads is scrolled by it.
  history.scrollRestoration = "manual";
  addEventListener("pagehide", () => {
    history.scrollRestoration = "auto";
  });
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    history.scrollRestoration = "manual";
    if (keeping) {
      // It was left on the way to a page the browser loaded: it starts again (R472a).
      unnoteLoad(shownHref);
      leaving = refreshing = false;
      unsure = going = null;
      once = true;
    }
    refresh();
  });
  // A form on its way is not cut short by a load. It takes the place of one there was.
  addEventListener("submit", (event) => {
    if (event.defaultPrevented) return;
    leaving = true;
    going = null;
  });
  // Typed while such a load is on its way: it waits like any other (R472d).
  addEventListener("input", () => {
    if (going?.due && inUse()) halt();
  });
  let lifted;
  const lift = () => {
    // On touch the click follows the lift a moment later.
    clearTimeout(lifted);
    lifted = setTimeout(() => {
      pressed = false;
    }, MARK_MS);
  };
  addEventListener("pointerdown", () => {
    clearTimeout(lifted);
    pressed = true;
  });
  addEventListener("pointerup", lift);
  addEventListener("pointercancel", lift);
  setInterval(() => {
    settle();
    askFirst();
    if (
      Date.now() - Math.max(shownAt, askedAt) < (offline ? RETRY_MS : EVERY_MS) ||
      navigator.connection?.saveData
    )
      return;
    // With no connection one still waiting does not hold up the next.
    if (offline) refreshing = false;
    refresh();
  }, TICK_MS);
  /** A screen the browser loaded is asked for once more, to be kept; a kept one to be renewed. */
  const askOnce = () => {
    once = true;
    refresh();
  };
  // A kept screen is as old as its figures, so it does not wait for the page to load (R470c).
  if (root.dataset.read) document.addEventListener("DOMContentLoaded", askOnce);
  addEventListener("load", () =>
    setTimeout(() => {
      if (keeping) {
        // Here on the first visit, or once a new version of it has taken over.
        navigator.serviceWorker.addEventListener("controllerchange", askOnce);
        navigator.serviceWorker.register("/worker.js").catch(() => {});
        if (navigator.serviceWorker.controller && !root.dataset.read) askOnce();
      }
      ahead();
    }, MARK_MS),
  );
  addEventListener("online", () => {
    // One still waiting was sent into a network that is gone.
    refreshing = false;
    refresh();
    askAnew();
  });
  document.addEventListener("visibilitychange", () => {
    refresh();
    ahead();
    askAnew();
  });
  // The finger is down for about 100 ms before the click: a page not at hand starts then.
  document.addEventListener("pointerdown", (event) => {
    const link = linkOf(event);
    if (link && event.button === 0 && link.href !== location.href && !dialogOf(link))
      page(link.href);
  });
  document.addEventListener("click", (event) => {
    const link = linkOf(event);
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const from = link.hasAttribute("data-back") ? history.state?.from : undefined;
    if (from !== undefined) history.go(from - place);
    else open(link, event.detail === 0);
  });
  /** The next popstate only brings the address back to the screen that stayed. */
  let returning = false;
  addEventListener("popstate", async (event) => {
    const entry = event.state?.vigia;
    if (returning || !entry) {
      returning = false;
      return;
    }
    const mine = ++turn;
    // The tap it follows, or the load, is given up.
    wanted = null;
    halt();
    unmark();
    const was = kept.get(entry);
    const putBack = () => {
      put(was.nodes, was.title, was.screen, entry, was.at);
      if (byKeys) was.focus?.focus({ preventScroll: true });
    };
    if (was && (offline || Date.now() - was.at < KEEP_MS)) putBack();
    else {
      const { href } = location;
      const asked = await reach(href, false, mine);
      if (!asked) return;
      const text = await asked.text;
      // With no connection an old screen beats the browser's error page.
      if (text === null && asked.lost && was) {
        offline = true;
        putBack();
      } else if (!draw(asked, text, entry)) {
        if (asked.lost) {
          const there = await askWorker({ has: plain(href) });
          const back = place - event.state.place;
          if (mine !== turn) return;
          if (there !== true && back) {
            // Nothing to show there: the screen shown stays, and the address goes back to it (R553).
            offline = true;
            say(LOST);
            returning = true;
            history.go(back);
            return;
          }
        }
        await loadFor(asked, href, mine, "replace");
        return;
      }
    }
    scrollTo(0, was?.y ?? event.state.y ?? 0);
    track();
    // A browser that moved the screen itself, as under a finger, has done it.
    move.on(event.hasUAVisualTransition ? null : undefined);
    // The entry is that of a sheet, which is not open any more.
    if (atSheet) history.back();
  });
})();
