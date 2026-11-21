// The two static files, served from the same origin. Structure only: the look is not decided here.

export const CSS_PATH = "/assets/vigia.css";
export const SCRIPT_PATH = "/assets/hover.js";
export const MARK_PATH = "/assets/mark.svg";

/**
 * The project mark: a domed lookout hut with one horizontal slit, drawn on a 16 px grid as one
 * shape. The namespace is what makes the file an image; nothing is fetched from it.
 */
export const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><title>Vigia</title><path fill="#1f9a96" fill-rule="evenodd" d="M1 15v-1.5h1.5V8a5.5 5.5 0 0 1 11 0v5.5H15V15zM4.5 7.5v2h7v-2z"/></svg>
`;

export const CSS = `body { margin: 0; padding: 1rem; overflow-wrap: anywhere; }
svg { max-width: 100%; height: auto; }
.scroll { overflow-x: auto; }
.bar { fill: currentColor; }
.bar.estimate { opacity: 0.55; }
em.own { font-style: italic; }
.bar.seg { stroke: Canvas; }
.bar.seg.c2xx { fill-opacity: 0.3; }
.bar.seg.c3xx { fill-opacity: 0.5; }
.bar.seg.c4xx { fill-opacity: 0.75; }
.bar.seg.cother { fill-opacity: 0.15; }
.bar.seg.s0 { fill-opacity: 1; }
.bar.seg.s1 { fill-opacity: 0.85; }
.bar.seg.s2 { fill-opacity: 0.7; }
.bar.seg.s3 { fill-opacity: 0.58; }
.bar.seg.s4 { fill-opacity: 0.46; }
.bar.seg.s5 { fill-opacity: 0.36; }
.bar.seg.s6 { fill-opacity: 0.27; }
.bar.seg.s7 { fill-opacity: 0.19; }
.bar.seg.s8 { fill-opacity: 0.12; }
.bar.zero { stroke: currentColor; }
.bar.partial { stroke: currentColor; stroke-dasharray: 2 2; fill-opacity: 0.5; }
.bar.seg.partial { stroke: currentColor; stroke-dasharray: 2 2; }
.bar.seg.estimate { opacity: 1; stroke: currentColor; stroke-dasharray: 1 2; }
.bar.seg.estimate.partial { stroke-dasharray: 4 2 1 2; }
.pending { fill: none; stroke: currentColor; stroke-dasharray: 1 3; }
.gap { fill: none; stroke: currentColor; stroke-dasharray: 2 2; }
.threshold { stroke-dasharray: 6 3; }
text.threshold-label { fill: currentColor; font-size: 10px; stroke: none; }
.axis line { stroke: currentColor; }
.axis text { fill: currentColor; font-size: 10px; }
.grid line { stroke: currentColor; stroke-opacity: 0.15; }
.avg { fill: none; stroke: currentColor; stroke-dasharray: 4 3; }
.legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; padding: 0; list-style: none; }
.dot { display: inline-block; width: 0.625rem; height: 0.625rem; margin-right: 0.4rem; background: currentColor; border-radius: 50%; }
`;

/** Shows the label a bar already carries; it computes no figure. */
export const SCRIPT = `for (const svg of document.querySelectorAll("svg[role=img]")) {
  const readout = document.createElement("p");
  readout.className = "readout";
  svg.insertAdjacentElement("afterend", readout);
  const show = (event) => {
    const bar = event.target.closest("[data-label]");
    readout.textContent = bar ? bar.getAttribute("data-label") : "";
  };
  svg.addEventListener("mouseover", show);
  svg.addEventListener("focusin", show);
  svg.addEventListener("mouseleave", () => {
    readout.textContent = "";
  });
}
`;
