/* Vigia beacon. One hit per page view; nothing is stored on the device. The hit: body.ts */
((d, l, n) => {
  try {
    const g = (k) => Reflect.get(Document.prototype, k, d);
    const c = g("querySelector").call(d, "link[rel=canonical]");
    const u = g("currentScript").src.slice(0, -3);
    const h = (s, e) => s.slice(0, e).replace(/\p{Cs}$/u, "");
    let k;
    if (
      n.webdriver ||
      top !== self ||
      /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[|$)|\.(local|localhost)$/.test(
        l.hostname,
      )
    )
      return;
    const f = () => {
      if (k || g("visibilityState") !== "visible") return;
      k = 1;
      let p = (c && new URL(c.href).host === l.host ? c.href : l.href)
        .split(/[?#]/)[0]
        .slice(0, 300);
      const q = new URLSearchParams(l.search);
      for (const a of ["utm_campaign", "campaign", "utm_source", "ref", "src", "source"]) {
        const v = (q.get(a) || "").replace(/\p{Cc}+/gu, " ").trim();
        if (v) {
          p += `?${new URLSearchParams({ [a]: h(v.toLowerCase(), 64) })}`;
          break;
        }
      }
      const o = { p, t: h(g("title"), 200), r: h(g("referrer"), 300), w: screen.width };
      const b = () => `${new URLSearchParams(o)}`;
      while (b().length > 2048 && o.t + o.r) {
        const a = o.t ? "t" : "r";
        o[a] = h(o[a], -1);
      }
      try {
        if (n.sendBeacon(u, b())) return;
      } catch {}
      new Image().src = `${u}.gif?${b()}`;
    };
    f();
    g("addEventListener").call(d, "visibilitychange", f);
  } catch {}
})(document, location, navigator);
