// Reaching the graph of a screen from a script: where its columns are, what its label shows and what
// a screen reader is told.

import type { Page } from "./browser";

/** The label over the column that is read, "" when it shows none. */
export const LABEL = `(document.querySelector("[data-graph]").dataset.at === undefined
  ? "" : document.querySelector("[data-graph] .tag span").textContent)`;
/** What a screen reader says of the graph. */
export const SPOKEN = `document.querySelector("[data-graph] .plot").getAttribute("aria-valuetext")`;

export const label = (page: Page) => page.evaluate<string>(LABEL);
export const spoken = (page: Page) => page.evaluate<string>(SPOKEN);

/** A point of column `i`, near its foot, with the graph in the middle of the window; -1 is the last. */
export async function columnPoint(page: Page, i: number): Promise<{ x: number; y: number }> {
  const plot = await page.box("[data-graph] .plot");
  const x = await page.evaluate<number>(`(() => {
    const box = [...document.querySelectorAll("[data-graph] .col")].at(${i}).getBoundingClientRect();
    return box.x + box.width / 2; })()`);
  return { x, y: plot.y + plot.height - 4 };
}

/** The focus put on the graph, as the Tab key does, and taken from it. */
export const focusGraph = (page: Page) =>
  page.evaluate(`document.querySelector("[data-graph] .plot").focus()`);
export const leaveGraph = (page: Page) =>
  page.evaluate(`document.querySelector("[data-graph] .plot").blur()`);
