// The dashboard's one script, loaded in the head so the theme is set before the first paint.
// It only adds the theme switch (R54) and, later, the chart reading (R58); every page is
// complete without it (R46). The theme follows the device; the button switches to the other
// theme until the device's own scheme changes.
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
})();
