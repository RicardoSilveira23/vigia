/* Vigia beacon: one hit per page view, nothing stored on device. See body.ts */
try {
  const d = document;
  const l = location;
  const g = (k) => Reflect.get(Document.prototype, k, d);
  const u = g("currentScript").src.slice(0, -3);
  const h = (s, e) => s.slice(0, e).replace(/\p{Cs}$/u, "");
  const e = (o) => `${new URLSearchParams(o)}`;
  const x =
    /^(localhost|(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254)\.|\[|$)|\.local(host)?$/;
  // d[u]: this script already runs here.
  if (d[u] === 1 || navigator.webdriver || top !== self || x.test(l.hostname)) throw 0;
  d[u] = 1;
  const m = () => {
    const q = new URLSearchParams(l.search);
    for (const a of ["utm_campaign", "campaign", "utm_source", "ref", "src", "source"]) {
      const v = (q.get(a) || "").replace(/\p{Cc}+/gu, " ").trim();
      if (v) return `?${e({ [a]: h(v.toLowerCase(), 64) })}`;
    }
    return "";
  };
  let k, z;
  let a = l.pathname;
  let r = g("referrer");
  let i = m();
  let q = i;
  let p = l.href;
  try {
    const c = g("querySelector").call(d, "link[rel=canonical]").href;
    if (new URL(c).host === l.host) p = c;
  } catch {}
  const j = async (body) => {
    const s = { referrerPolicy: "strict-origin" };
    try {
      await fetch(u, { ...s, method: "POST", mode: "no-cors", keepalive: true, body });
    } catch {
      Object.assign(new Image(), s).src = `${u}.gif?${body}`;
    }
  };
  const y = () => {
    if (!p) return;
    clearTimeout(z);
    k = 1;
    try {
      p = p.split(/[?#]/)[0].slice(0, 300) + q;
      const o = { p, t: h(g("title"), 200), r: h(r, 300), w: screen.width };
      p = i = "";
      while (e(o).length > 2048 && o.t + o.r) o[o.t ? "t" : "r"] = h(o.t || o.r, -1);
      j(e(o)).catch(() => {});
    } catch {}
  };
  const f = () => !k === (g("visibilityState") === "visible") && y();
  const v = () => {
    const s = l.pathname;
    if (k) {
      if (s === a) return;
      y();
      r = l.origin + a;
      z = setTimeout(y, 1e3);
    }
    if (s !== a) p = l.href;
    a = s;
    q = m() || i;
  };
  f();
  g("addEventListener").call(d, "visibilitychange", f);
  addEventListener("popstate", v);
  const w = {
    apply(...a) {
      const o = Reflect.apply(...a);
      try {
        v();
      } catch {}
      return o;
    },
  };
  for (const s of ["pushState", "replaceState"]) {
    const H = Object.hasOwn(history, s) ? history : History.prototype;
    H[s] = new Proxy(H[s], w);
  }
} catch {}
