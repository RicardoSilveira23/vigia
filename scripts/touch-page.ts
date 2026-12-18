// The scripts `bun run touch` runs inside the page: they only measure and hand back plain records;
// whether a record breaks a requirement is decided in touch-checks.ts, where tests cover it.

import { HOURS_STEPS, SHARE_STEPS } from "../src/reporting/assets";

/**
 * Measures the page in view (R75, R77, R377, R147, R155, R162, R243 to R245). `cfg` says
 * what to read: the texts with their colours, and the geometry (targets, cards, rows, figures,
 * computed styles, charts); `stress` first sets every figure to 9,999,999. Selectors named in
 * `cfg.textExceptions` and `cfg.targetExceptions` are left out.
 */
export const SWEEP = `((cfg) => {
  const HOURS = ${JSON.stringify(HOURS_STEPS)};
  const SHARES = ${JSON.stringify(SHARE_STEPS)};
  const out = { texts: [], targets: [], layout: [], styles: [], charts: [], claims: [] };
  const name = (el) =>
    el.id ? el.tagName.toLowerCase() + "#" + el.id : el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => "." + c).join("");
  const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  const drawn = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const opaque = (c) => /^rgb\\(/.test(c) || (/^color\\(/.test(c) && !c.includes("/"));
  /* A gradient ground (the band) is read at its lightest stop, where text has the least contrast (R378). */
  const ground = (s) => {
    const stops = /gradient/.test(s.backgroundImage) ? s.backgroundImage.match(/rgba?\\([^)]*\\)/g) : null;
    if (!stops) return null;
    const light = (c) => c.match(/[\\d.]+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0);
    return stops.reduce((a, b) => (light(b) > light(a) ? b : a));
  };
  const skip = (el, list) => list.some((s) => el.matches(s));
  const lineOf = (el) => {
    const s = getComputedStyle(el);
    return parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.3;
  };
  /* A token's colour as the page resolves it: at the body, or beside the element at so a band's own values apply. */
  const probe = (token, at) => {
    const p = document.createElement("div");
    // A token by name, or a mix of tokens written out.
    p.style.color = token.includes("(") ? token : "var(--" + token + ")";
    let scope = at ? at.parentElement : document.body;
    while (scope instanceof SVGElement) scope = scope.parentElement;
    scope.append(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  };
  if (cfg.stress) {
    for (const details of document.querySelectorAll("details:not(.menu)")) details.open = true;
    for (const el of document.querySelectorAll(".num")) el.textContent = "9,999,999";
    for (const el of document.querySelectorAll(".c-views, .c-visits")) if (!el.querySelector(".num")) el.textContent = "9,999,999";
  }

  if (cfg.texts) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      const el = node.parentElement;
      if (!text || !el || el.closest("script, style, noscript") || skip(el, cfg.textExceptions)) continue;
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const cs = getComputedStyle(el);
      let opacity = 1;
      let found = false;
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        opacity *= Number(s.opacity);
        if (!found) {
          const g = ground(s);
          layers.push(g ?? s.backgroundColor);
          found = g !== null || opaque(s.backgroundColor);
        }
      }
      out.texts.push({ item: name(el), text: text.slice(0, 24), color: el instanceof SVGElement ? cs.fill : cs.color, layers, opacity, size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) });
    }
    for (const input of document.querySelectorAll("input[placeholder]")) {
      if (!drawn(input) || skip(input, cfg.textExceptions)) continue;
      const cs = getComputedStyle(input, "::placeholder");
      let opacity = Number(cs.opacity);
      let found = false;
      const layers = [];
      for (let e = input; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (e !== input) opacity *= Number(s.opacity);
        if (!found) {
          const g = ground(s);
          layers.push(g ?? s.backgroundColor);
          found = g !== null || opaque(s.backgroundColor);
        }
      }
      out.texts.push({ item: name(input) + "::placeholder", text: input.placeholder, color: cs.color, layers, opacity, size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) });
    }
  }
  if (!cfg.geometry) return out;

  for (const el of document.querySelectorAll("a[href], button, input, select, summary, textarea, .field")) {
    if (skip(el, cfg.targetExceptions) || !drawn(el)) continue;
    out.targets.push({ item: name(el) + " '" + el.textContent.trim().slice(0, 20) + "'", height: el.getBoundingClientRect().height });
  }

  const L = out.layout;
  L.push({ kind: "page", scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth });
  for (const card of document.querySelectorAll(".card, .banner")) {
    if (!drawn(card)) continue;
    const cardBox = box(card.getBoundingClientRect());
    for (const el of card.querySelectorAll("*")) {
      if (el.closest("svg") && el.tagName !== "svg") continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
      if ((!own && el.tagName !== "svg") || !drawn(el) || el.closest(".visually-hidden")) continue;
      const clips = getComputedStyle(el).overflowX !== "visible";
      L.push({ kind: "inside", item: name(el), box: box(el.getBoundingClientRect()), card: cardBox, spill: clips ? 0 : Math.max(0, el.scrollWidth - el.clientWidth) });
    }
  }
  const rows = document.querySelectorAll(cfg.rowSelector + ", .more-row, .page-cap, .col-head");
  for (const row of rows) {
    const card = row.closest(".card");
    if (!card || !drawn(row)) continue;
    const mine = [...card.querySelectorAll(cfg.rowSelector + ", .more-row")].filter(drawn);
    L.push({ kind: "row", item: name(row), box: box(row.getBoundingClientRect()), card: box(card.getBoundingClientRect()), head: row.matches(".col-head, .page-cap"), last: mine[mine.length - 1] === row, endsCard: card.classList.contains("rows-end") && !card.matches(".hl-pair > *, .list-pair > *, .share-pair > *") });
    const cells = [...row.children].filter((c) => drawn(c) && getComputedStyle(c).position !== "absolute").map((c) => ({ item: name(c), box: box(c.getBoundingClientRect()) }));
    L.push({ kind: "cells", item: name(row), cells });
  }
  /* A folded section of Health is a list of its own inside the one card of folded rows. */
  const lists = [...document.querySelectorAll(".card, .hl-fold-body")];
  for (const figure of document.querySelectorAll(".c-visits, .c-views, .hl-num")) {
    if (!drawn(figure)) continue;
    const card = figure.closest(".hl-fold-body, .card");
    const r = figure.getBoundingClientRect();
    const column = figure.className.split(" ")[0] + "#" + [...figure.parentElement.children].indexOf(figure) + " in card " + lists.indexOf(card);
    L.push({ kind: "figure", item: name(figure), column, right: r.right, height: r.height, lineHeight: lineOf(figure) });
  }
  for (const span of document.querySelectorAll(".hl-cap > span")) {
    const long = span.querySelector(".hl-long");
    const short = span.querySelector(".hl-short");
    if (!long || !short || !drawn(span)) continue;
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).display !== "none"; };
    L.push({ kind: "cap", item: name(span), long: seen(long), short: seen(short), wrapped: span.getBoundingClientRect().height > lineOf(span) * 1.5 });
  }

  const S = out.styles;
  for (const el of document.querySelectorAll("body *")) {
    const s = getComputedStyle(el);
    const rounded = [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius];
    const shadowed = s.boxShadow !== "none" || s.textShadow !== "none" || s.filter.includes("drop-shadow");
    if ((shadowed || rounded.some((c) => c !== "0px")) && !drawn(el)) continue;
    if (shadowed) S.push({ kind: "shadow", item: name(el), current: el.matches("[aria-current]") });
    if (rounded.some((c) => c !== "0px")) {
      const role = el.matches(".card, .banner")
        ? "card"
        : el.matches("a.step, input, button, select:not(.switcher select), .reading")
          ? "control"
          : el.matches('nav[aria-label="Tabs"] a')
            ? "tab"
            : el.matches(".chart-card summary, #banners summary")
              ? "inner"
              : "";
      S.push({ kind: "radius", item: name(el), value: rounded.join(" "), role });
    }
  }
  const colour = (selector, what, property, token) => {
    for (const el of document.querySelectorAll(selector)) {
      if (drawn(el)) S.push({ kind: "colour", item: name(el), what, value: getComputedStyle(el)[property], expected: probe(token, el) });
    }
  };
  colour(".unit", "colour", "color", "muted");
  for (const [state, token] of [["good", "pos"], ["warn", "warn"], ["bad", "neg"]]) colour("svg.state." + state, "fill", "fill", token);
  colour(".mark", "colour", "color", "accent");
  colour('a.measure:not([aria-current="true"]) .m-value', "figure colour", "color", "muted");
  colour('a.measure[aria-current="true"] .m-value', "figure colour", "color", "text");
  const value = (selector, what, read, expected) => {
    for (const el of document.querySelectorAll(selector)) {
      if (drawn(el)) S.push({ kind: "value", item: name(el), what, value: read(el), expected });
    }
  };
  /* The Pages tab heading is a page title (20/600) whose unit follows the frame at 14/400. */
  value(".unit:not(.page-title .unit)", "size", (el) => getComputedStyle(el).fontSize, "13px");
  value(".unit:not(.page-title .unit)", "weight", (el) => getComputedStyle(el).fontWeight, "400");
  for (const [property, expected] of [["fontSize", "14px"], ["fontWeight", "600"], ["textAlign", "right"]]) {
    value(".c-visits:not(.col-head *, .page-cap *), .c-views:not(.col-head *, .page-cap *), .hl-num:not(.hl-cap *)", property, (el) => getComputedStyle(el)[property], expected);
  }
  value(".card-head", "minimum height", (el) => getComputedStyle(el).minHeight, "28px");
  value(".all-link", "overlay", (el) => getComputedStyle(el, "::after").content, "none");
  value(".path-head", "alignment", (el) => getComputedStyle(el).alignItems, "baseline");
  /* The footer line of the frame: one centred row, 14 px between its parts. */
  value("body > footer", "alignment", (el) => getComputedStyle(el).alignItems, "center");
  value("body > footer", "gap between its parts", (el) => getComputedStyle(el).columnGap, "14px");
  for (const link of document.querySelectorAll(".all-link")) {
    if (drawn(link)) S.push({ kind: "atleast", item: name(link), what: "height", value: link.getBoundingClientRect().height, min: 44 });
  }
  for (const pair of document.querySelectorAll(".hl-pair, .list-pair, .share-pair")) {
    const kids = [...pair.children].filter(drawn);
    /* Side by side only: stacked, each keeps its own height. */
    const beside = kids.length > 1 && kids.every((k) => Math.abs(k.getBoundingClientRect().top - kids[0].getBoundingClientRect().top) < 1);
    if (beside) S.push({ kind: "equal", item: name(pair), what: "heights of paired cards", values: kids.map((k) => k.getBoundingClientRect().height) });
  }
  const baseline = (el) => {
    const mark = document.createElement("span");
    mark.style.cssText = "display:inline-block;width:0;height:0";
    el.append(mark);
    const y = mark.getBoundingClientRect().bottom;
    mark.remove();
    return y;
  };
  for (const state of document.querySelectorAll(".hl-state")) {
    if (!drawn(state)) continue;
    const r = state.getBoundingClientRect();
    for (const other of state.parentElement.children) {
      if (other === state || !drawn(other) || !other.textContent.trim()) continue;
      const o = other.getBoundingClientRect();
      /* Only what shares its line is read against it. */
      if (Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) < Math.min(r.height, o.height) / 2) continue;
      S.push({ kind: "equal", item: name(state), what: "baseline against " + name(other), values: [baseline(state), baseline(other)] });
    }
  }
  const [main, footer] = [document.querySelector("main"), document.querySelector("body > footer")];
  if (main && footer) S.push({ kind: "equal", item: "footer", what: "left edge against the column", values: [main.getBoundingClientRect().left, footer.getBoundingClientRect().left] });

  /* What the old string tests claimed of the sheet, read from the page: [selector, what, read, expected(narrow)]. */
  const css = (property, pseudo) => (el) => getComputedStyle(el, pseudo)[property];
  const gap = "16px";
  const stacked = ".tablebox table:has(td:nth-child(4))";
  const claims = [
    [".hl .hl-chart .read, .hl .hl-chart .reading", "display", css("display"), () => "none", true],
    ["a.measure", "opacity", css("opacity"), () => "1"],
    [".hl-chart .y-axis", "display", (el) => (getComputedStyle(el).display === "none" ? "hidden" : "shown"), () => "shown", true],
    [".banner", "display", css("display"), () => "flex"],
    [".notice-title, .look-title", "weight", css("fontWeight"), () => "600"],
    [".status dl.facts", "columns", (el) => String(getComputedStyle(el).gridTemplateColumns.split(" ").length), (narrow) => (narrow ? "2" : String(getComputedStyle(document.querySelector(".status dl.facts")).gridTemplateColumns.split(" ").length))],
    [".card:has(> .card-head)", "padding left", css("paddingLeft"), (narrow) => (narrow ? "16px" : "20px")],
    [".card:has(> .card-head)", "padding top", css("paddingTop"), () => "16px"],
    ["main > .card + :is(.card, .movers-pair)", "space above", css("marginTop"), () => gap],
    [".status, .traffic-lists, .hl, .hl-checks, .movers-pair", "gap", css("rowGap"), () => gap],
    [".totals", "gap", css("rowGap"), (narrow) => (narrow ? gap : null)],
    ["html", "scrollbar gutter", css("scrollbarGutter"), () => "stable"],
    ["main > section:has(> .back)", "space above", css("marginTop"), () => "12px"],
    [".hl-string", "wrapping", css("whiteSpace"), () => "normal", true],
    [".list-pair > .card, .share-pair > .card, .hl-pair > *", "content alignment", css("alignContent"), () => "start"],
    [".card-head .aside:not(.chart-readout, .busiest, :has(.all-link))", "display", css("display"), (narrow) => (narrow ? "none" : null), true],
    [".grains:not(.ctype)", "display", css("display"), (narrow) => (narrow ? "none" : null), true],
    [".y-axis span, .x-axis span", "size", css("fontSize"), () => "12px"],
    [".chev", "rotation", css("rotate"), () => (cfg.stress ? "180deg" : "none")],
    ["time", "wrapping", css("whiteSpace"), () => "nowrap"],
    /* R111: words and figures stay whole, a share row's name is cut with an ellipsis, a figures table never scrolls sideways and stacks below 700 px. */
    ["th, td", "words kept whole", (el) => { const s = getComputedStyle(el); return s.wordBreak + " / " + s.overflowWrap + " / " + s.hyphens; }, () => "keep-all / normal / manual", true],
    [".share-row, .share-name, .c-views, .c-share", "no break inside a word", css("wordBreak"), () => "normal"],
    [".trunc", "cut with an ellipsis on one line", (el) => { const s = getComputedStyle(el); return s.textOverflow + " / " + s.whiteSpace; }, () => "ellipsis / nowrap"],
    [".tablebox", "no sideways scroll", css("overflowX"), () => "visible", true],
    [stacked, "display", css("display"), (narrow) => (narrow ? "block" : "table"), true],
    [stacked + " tr", "display", css("display"), (narrow) => (narrow ? "grid" : "table-row"), true],
    [stacked + " td", "label before its figure", (el) => (getComputedStyle(el, "::before").content === '"' + el.dataset.label + '"' ? "its data-label" : getComputedStyle(el, "::before").content), (narrow) => (narrow ? "its data-label" : null), true],
    /* R122: the day bars. */
    ['svg.day-bars', "height", css("height"), () => "240px"],
    [".day-bars .pv-bar", "gap stroke", (el) => getComputedStyle(el).stroke + " " + getComputedStyle(el).strokeWidth, () => probe("card") + " 4px"],
    [".day-bars .pv-box", "fill", css("fill"), () => probe("ctl")],
    [".day-bars .slot.on .pv-bar", "fill", css("fill"), () => probe("barread")],
    [".day-plot", "bottom border", (el) => getComputedStyle(el).borderBottomWidth + " " + getComputedStyle(el).borderBottomColor, () => "1px " + probe("ctl")],
    /* R301, R299, R300, R314: a list has no row trend, and a head over a figure or change column ends where its figures end, at every width. */
    ["main", "no row trend", (el) => String(el.querySelectorAll(".row-trend, .c-series").length), () => "0", true],
    [".col-head", "head on the right edge of its column", (el) => { const row = el.closest("ul, ol, .card")?.querySelector(":is(.site-row, .page-row, .top-row, .hl-row):not(.col-head)"); if (!row) return "no row under it"; if (row.children.length !== el.children.length) return "columns " + el.children.length + " and " + row.children.length; const off = [...el.children].map((c, k) => (k === 0 ? 0 : Math.abs(c.getBoundingClientRect().right - row.children[k].getBoundingClientRect().right))).filter((d) => d > 1); return off.length === 0 ? "on it" : "off by " + off.map((d) => d.toFixed(1)).join(", "); }, () => "on it"],
    [".site-row, .mover-row, .top-row, .page-row, .hl-row", "display", css("display"), () => "grid"],
    [".site-row > .c-name, .site-row > .c-visits, .site-row > .c-change", "shown", (el) => (drawn(el) ? "drawn" : "hidden"), () => "drawn", true],
    /* R100, R365: the range is one flex row at every width: in the header from 1024 px, in its row under the band below. */
    ['nav[aria-label="Range"]', "one flex row", (el) => { const s = getComputedStyle(el); const mids = [...el.children].filter(drawn).map((c) => { const r = c.getBoundingClientRect(); return (r.top + r.bottom) / 2; }); return s.display + " / " + s.flexWrap + " / " + s.flexDirection + " / " + (Math.max(...mids) - Math.min(...mids) <= 1 ? "one row" : "wrapped"); }, () => "flex / nowrap / row / one row"],
    /* R365: the header's bar is 68 px from 700 px (the frame) on every page; on a phone it holds the 48 px site title. */
    ["header.top > .bar", "height", (el) => String(Math.round(el.getBoundingClientRect().height)), (narrow) => (narrow ? "48" : "68")],
    /* The icon buttons of the frame are 40 px; a phone keeps the 44 px target. */
    ["a.step", "size", (el) => { const r = el.getBoundingClientRect(); return Math.round(r.width) + " x " + Math.round(r.height); }, (narrow) => (narrow ? "44 x 44" : "40 x 40")],
    /* An inert step draws its arrow in the control colour of where it sits: the band's in the header, the page's in the row. */
    ["a.step:not([href]) > svg", "colour", (el) => (getComputedStyle(el).color === probe("ctl", el) ? "its scope's ctl" : getComputedStyle(el).color), () => "its scope's ctl"],
    /* The presets are shown at every width, once: the header copy or the row copy. */
    ["body:has(nav.range)", "preset groups shown", (el) => String([...el.querySelectorAll(".presets")].filter(drawn).length), () => "1", true],
    /* The phone's range row: each preset a 44 px row of the frame. */
    ["nav.in-row .presets a", "height", (el) => String(Math.round(el.getBoundingClientRect().height)), (narrow) => (narrow ? "44" : null)],
    /* The share menu's rows are 15 px type on 44 px rows (the frame), closed or open. */
    [".mn a", "size", css("fontSize"), () => "15px", true],
    [".mn", "ground", css("backgroundColor"), () => probe("float"), true],
    /* R119, R162: the hours grid's five steps, the share bar's parts, the full bar, the phone list's six rows. */
    ...[1, 2, 3, 4, 5].map((n) => [".hc.s" + n, "ground", css("backgroundColor"), () => probe(HOURS[n - 1])]),
    [".share-bar > div", "basis and floor", (el) => getComputedStyle(el).flexBasis + " / " + getComputedStyle(el).minWidth, () => "0px / 0px"],
    [".share-bar > div", "grow and colour of its share", (el) => { const s = getComputedStyle(el); const grow = /fg(\\d+)/.exec(el.className)[1]; const step = /sh(\\d)/.exec(el.className)[1]; return s.flexGrow === grow && s.backgroundColor === probe(SHARES[step - 1]) ? "its share" : s.flexGrow + " " + s.backgroundColor; }, () => "its share"],
    [".share-name > i.pw100", "full width", (el) => (Math.abs(el.getBoundingClientRect().width - el.parentElement.getBoundingClientRect().width) < 1 ? "full" : "short"), () => "full"],
    [".list-pair, .share-pair", "columns", (el) => String(getComputedStyle(el).gridTemplateColumns.split(" ").length), (narrow) => (narrow ? "1" : "2")],
    ["#referrers", "rows shown", (el) => String([...el.querySelectorAll(".share-row")].filter(drawn).length), (narrow) => (narrow ? "6" : null)],
    [".traffic-lists #top-pages", "rows shown", (el) => String([...el.querySelectorAll(".top-row:not(.col-head)")].filter(drawn).length), (narrow) => (narrow ? "6" : null)],
  ];
  /* Sizes that must reach a floor: [selector, what, read, floor(narrow)]; a null floor leaves the width out. */
  const rect = (el) => el.getBoundingClientRect();
  const floors = [
    /* R313: from 700 px every figure and change column of a list is at least 96 px wide. */
    [":is(.site-row, .page-row, .top-row, .mover-row, .share-row, .hl-row):not(.col-head) > :is(.c-visits, .c-views, .c-change, .c-share, .hl-num)", "figure column width", (el) => rect(el).width, (narrow) => (narrow ? null : 96)],
    [".mover-row", "padding above", (el) => parseFloat(getComputedStyle(el).paddingTop), () => 6],
    [".measure-head", "height", (el) => rect(el).height, (narrow) => (narrow ? null : 42)],
    ["section .chart-readout", "room under the line limit (two lines on a phone, one from 700 px)", (el, narrow) => (narrow ? 48 : 26) - rect(el).height, () => 0],
  ];
  /* Each floor is counted like a claim: the run fails one that read no element on any view. */
  for (const [selector, what, read, floor] of floors) {
    let checked = 0;
    for (const el of document.querySelectorAll(selector)) {
      const min = floor(cfg.narrow);
      if (min !== null && drawn(el)) {
        checked++;
        S.push({ kind: "atleast", item: name(el), what, value: read(el, cfg.narrow), min });
      }
    }
    out.claims.push({ claim: selector + " | " + what, checked });
  }
  /* Each claim says how many elements it checked on this page, so the run can fail one that never checked any. */
  for (const [selector, what, read, expected, any] of claims) {
    let checked = 0;
    for (const el of document.querySelectorAll(selector)) {
      if (!any && !drawn(el)) continue;
      const want = expected(cfg.narrow);
      if (want === null) continue;
      checked++;
      S.push({ kind: "value", item: name(el), what, value: read(el), expected: want });
    }
    out.claims.push({ claim: selector + " | " + what, checked });
  }
  /* A card's padding below is 0 where a list ends it; a field fills the phone's width; tracks of the Pages list. */
  for (const field of document.querySelectorAll(".page-tools .field")) {
    if (drawn(field) && cfg.narrow) S.push({ kind: "equal", item: name(field), what: "width against its row", values: [field.getBoundingClientRect().width, field.parentElement.clientWidth - parseFloat(getComputedStyle(field.parentElement).paddingLeft) - parseFloat(getComputedStyle(field.parentElement).paddingRight)] });
  }
  for (const tile of document.querySelectorAll("svg.hl-spark")) {
    if (!drawn(tile)) continue;
    const parent = tile.parentElement;
    const gutter = parent.querySelector("svg.hl-gutter");
    const inner = parent.clientWidth - parseFloat(getComputedStyle(parent).paddingLeft) - parseFloat(getComputedStyle(parent).paddingRight) - (gutter ? gutter.getBoundingClientRect().width + parseFloat(getComputedStyle(parent).columnGap) : 0);
    S.push({ kind: "equal", item: name(tile), what: "width against its box less the gutter", values: [tile.getBoundingClientRect().width, inner] });
  }
  for (const chart of document.querySelectorAll(".chart")) {
    const plot = chart.querySelector(".plot");
    const labels = [...chart.querySelectorAll(".x-axis > span")].filter(drawn);
    if (!plot || labels.length < 2) continue;
    const ink = labels.map((label) => { const r = document.createRange(); r.selectNodeContents(label); return r.getBoundingClientRect(); });
    const p = plot.getBoundingClientRect();
    S.push({ kind: "equal", item: name(chart), what: "first label's left edge against the plot", values: [ink[0].left, p.left] });
    S.push({ kind: "equal", item: name(chart), what: "last label's right edge against the plot", values: [ink[ink.length - 1].right, p.right] });
    L.push({ kind: "cells", item: name(chart) + " x-axis", cells: ink.map((r, i) => ({ item: "label " + (i + 1), box: box(r) })) });
  }
  for (const chart of document.querySelectorAll(".chart")) {
    /* The Traffic chart's bars are an svg of their own, in pixels of the plot, laid under the chart's. */
    const layer = chart.querySelector(".plot > svg.bars");
    const svg = layer || chart.querySelector(".plot > svg");
    if (!svg || !drawn(svg)) continue;
    const marks = [...svg.querySelectorAll("path.now, path.then, [class~=bar]")].map((m) => m.getBBox());
    if (marks.length === 0) continue;
    const view = layer ? { y: 0, height: layer.getBoundingClientRect().height } : svg.viewBox.baseVal;
    const top = chart.querySelector(".y-axis span");
    const peak = chart.closest(".chart-card, .card")?.querySelector(".chart-readout .r-cur .r-val, .chart-readout .r-val");
    out.charts.push({ item: name(svg), boxTop: view.y, boxBottom: view.y + view.height, markTop: Math.min(...marks.map((b) => b.y)), markBottom: Math.max(...marks.map((b) => b.y + b.height)), topLabel: top ? top.textContent : "", peak: peak ? peak.textContent : null });
  }
  return out;
})`;

/** Every element that moves under reduced motion: an animation, or a transition with a duration. */
export const MOVING = `(() => {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => "." + c).join("");
  const found = [];
  for (const el of document.querySelectorAll("*")) {
    const s = getComputedStyle(el);
    const timed = s.transitionDuration.split(",").some((d) => parseFloat(d) > 0);
    if (s.animationName !== "none" || timed) found.push({ item: name(el), animation: s.animationName, transition: s.transitionDuration });
  }
  return { found, running: document.getAnimations().length };
})()`;

/** The transitions of every element that has one, as property lists and durations in milliseconds. */
export const TRANSITIONS = `(() => {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => "." + c).join("");
  const found = new Map();
  for (const el of document.querySelectorAll("*")) {
    const s = getComputedStyle(el);
    const durations = s.transitionDuration.split(",").map((d) => parseFloat(d) * (d.trim().endsWith("ms") ? 1 : 1000));
    if (!durations.some((d) => d > 0)) continue;
    const key = name(el);
    found.set(key, { item: key, properties: s.transitionProperty.split(",").map((p) => p.trim()), durations });
  }
  return [...found.values()];
})()`;

/** Recorded on a new document: the animations running two frames after the page's content is parsed. */
export const RECORD_ANIMATIONS = `document.addEventListener("DOMContentLoaded", () => {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => "." + c).join("");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.__animations = document.getAnimations().filter((a) => a instanceof CSSAnimation).map((a) => {
      const frames = a.effect.getKeyframes();
      const timing = a.effect.getTiming();
      const skipped = ["offset", "computedOffset", "easing", "composite"];
      return {
        item: name(a.effect.target), name: a.animationName, duration: Number(timing.duration), delay: Number(timing.delay), iterations: timing.iterations,
        easing: [...new Set(frames.map((f) => f.easing))],
        properties: [...new Set(frames.flatMap((f) => Object.keys(f).filter((k) => !skipped.includes(k))))],
      };
    });
  }));
});`;

/** The outline of the element in focus, and whether it matches :focus-visible. */
export const FOCUS = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const s = getComputedStyle(el);
  return { item: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + [...el.classList].slice(0, 2).map((c) => "." + c).join(""), href: el.getAttribute("href"), visible: el.matches(":focus-visible"), ring: { style: s.outlineStyle, width: parseFloat(s.outlineWidth), colour: s.outlineColor } };
})()`;

/**
 * Clicks synthetic links of every kind and says which the script took (it calls preventDefault
 * before the window's own listener sees the event). Run last on a page: a swap may start.
 */
export const CLICKS = `(() => {
  const cases = [
    ["a page of this origin", "/status", {}, true],
    ["a page with a query", "/site/example.com?range=7d", {}, true],
    ["a CSV of this origin", "/site/example.com?format=csv", {}, false],
    ["an asset", "/assets/vigia.css", {}, false],
    ["a page of another origin", "https://example.org/", {}, false],
    ["a click with Ctrl", "/status", { ctrlKey: true }, false],
    ["a click with Shift", "/status", { shiftKey: true }, false],
    ["a click with Alt", "/status", { altKey: true }, false],
    ["a click with Meta", "/status", { metaKey: true }, false],
    ["a click with the middle button", "/status", { button: 1 }, false],
    ["a link for another window", "/status", {}, false, { target: "_blank" }],
    ["a link to download", "/status", {}, false, { download: "" }],
    ["a link to a place on this page", location.pathname + location.search + "#top", {}, false],
  ];
  const seen = { prevented: false };
  const listener = (event) => { seen.prevented = event.defaultPrevented; event.preventDefault(); };
  window.addEventListener("click", listener);
  const out = [];
  for (const [name, href, init, expected, attributes = {}] of cases) {
    const link = document.createElement("a");
    link.href = href;
    for (const key in attributes) link.setAttribute(key, attributes[key]);
    document.body.append(link);
    seen.prevented = false;
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
    link.remove();
    out.push({ name, expected, intercepted: seen.prevented });
  }
  window.removeEventListener("click", listener);
  return out;
})()`;

/** R316 to R320: the peak mark of a one-page view as drawn, or null where the view has none. */
export const PEAK_SEEN = `(() => {
  const ring = document.querySelector(".day-plot .peak-dot");
  const tag = document.querySelector(".day-plot .peak-tag span");
  const plot = document.querySelector(".day-plot");
  const card = document.querySelector(".path-card");
  if (!ring || !tag || !plot || !card) return null;
  const r = ring.getBoundingClientRect();
  const t = tag.getBoundingClientRect();
  const p = plot.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  return {
    ringX: r.left + r.width / 2, ringY: r.top + r.height / 2, ringR: r.width / 2,
    tagLeft: t.left, tagRight: t.right, tagTop: t.top, tagBottom: t.bottom,
    plotLeft: p.left, plotRight: p.right, plotTop: p.top, plotBottom: p.bottom,
    cardLeft: c.left, cardRight: c.right, cardTop: c.top, cardBottom: c.bottom,
  };
})()`;
