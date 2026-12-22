/* Vigia beacon. One hit per page view; nothing is stored on the device.
Hit = text/plain body, a query string (URLSearchParams, UTF-8), POSTed to the script's URL with .js cut off,
or GET <that>.gif?<same body> when sendBeacon is missing or refuses. Fields, all present:
p page address: the canonical link when on the same host, else the location, without fragment (300)
t title (200)  r referrer (300, may be empty)  w screen width in CSS px */
((d, l, n) => {
  try {
    const g = (k) => Reflect.get(Document.prototype, k, d);
    const c = g("querySelector").call(d, "link[rel=canonical]");
    const u = g("currentScript").src.slice(0, -3);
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
      const b = `${new URLSearchParams({
        p: (c && new URL(c.href).host === l.host ? c.href : l.href).split("#")[0].slice(0, 300),
        t: g("title").slice(0, 200),
        r: g("referrer").slice(0, 300),
        w: screen.width,
      })}`;
      try {
        if (n.sendBeacon(u, b)) return;
      } catch {}
      new Image().src = `${u}.gif?${b}`;
    };
    f();
    g("addEventListener").call(d, "visibilitychange", f);
  } catch {}
})(document, location, navigator);
