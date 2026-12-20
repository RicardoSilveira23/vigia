/* Vigia beacon. One hit per page view; no cookie, no storage.
Hit = text/plain body, a query string (URLSearchParams, UTF-8), POSTed to the script's URL with .js cut off,
or GET <that>.gif?<same body> when sendBeacon is missing or refuses. Fields, all present:
p page address: the canonical link when on the same host, else the location (300 chars)
t title (200)  r referrer (300, may be empty)  w screen width in CSS px */
((d, l, n) => {
  try {
    var c = d.querySelector("link[rel=canonical]"),
      u = d.currentScript.src.slice(0, -3),
      k;
    if (
      n.webdriver ||
      top != self ||
      /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[|$)|\.(local|localhost)$/.test(
        l.hostname,
      )
    )
      return;
    function f() {
      if (k || d.visibilityState != "visible") return;
      k = 1;
      var b =
        "" +
        new URLSearchParams({
          p: (c && c.host == l.host ? c.href : l.href).slice(0, 300),
          t: d.title.slice(0, 200),
          r: d.referrer.slice(0, 300),
          w: screen.width,
        });
      try {
        if (n.sendBeacon(u, b)) return;
      } catch (e) {}
      new Image().src = u + ".gif?" + b;
    }
    f();
    d.addEventListener("visibilitychange", f);
  } catch (e) {}
})(document, location, navigator);
