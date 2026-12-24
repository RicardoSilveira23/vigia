// The service worker. It shows a push message and opens the page a tapped one names (R459e), and it
// answers page loads from the screens the page script gives it to keep (R470 to R473).
// A push message reads { web_push: 8030, notification: { title, body, lang, navigate, tag } }.
// A page's message reads { keep: { href, at, headers, text, files } }, a screen that was shown,
// { forget: true }, delete them all, { drop: href }, delete that one, or { has: href }, can that one
// be shown. The last three are answered on the port that comes with them, once done. The page script
// judges what may be kept and what has to go; this file holds it and gives it back.

const text = (value) => (typeof value === "string" ? value : "");

/** The notification in a message. One that cannot be read still shows: a browser asks for that. */
const messageOf = (data) => {
  try {
    return data.json().notification || {};
  } catch {
    return {};
  }
};

/** The address to open: one of this dashboard, else Home. Put together again from its parts. */
const addressOf = (navigate) => {
  const { origin } = self.location;
  try {
    const url = new URL(text(navigate), origin);
    if (url.origin === origin) return `${origin}${url.pathname}${url.search}`;
  } catch {
    // Not an address: Home.
  }
  return `${origin}/`;
};

self.addEventListener("push", (event) => {
  const { title, body, lang, navigate, tag } = messageOf(event.data);
  event.waitUntil(
    self.registration.showNotification(text(title) || "Vigia", {
      body: text(body),
      lang: text(lang),
      tag: text(tag),
      icon: "/icon-192.png",
      data: { navigate: addressOf(navigate) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Read again: only what is checked here is opened.
  const address = addressOf(event.notification.data?.navigate);
  const open = async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const there = windows.find((client) => client.url === address);
    // Another page is left as it is, with what may be typed there.
    return there ? there.focus() : self.clients.openWindow(address);
  };
  event.waitUntil(open());
});

// A new version takes over at once: the pages open are its own from then on, and so is the push
// subscription, which belongs to the registration.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  const start = async () => {
    await self.registration.navigationPreload?.enable();
    await self.clients.claim();
  };
  event.waitUntil(start());
});

/** How many screens are kept, and how old their figures may be (R470, R471). */
const MOST = 30;
const WEEK_MS = 7 * 24 * 3_600_000;
/** A store that has not answered by then is left alone: the request goes to the server. */
const LOOK_MS = 1_000;
/** How many page loads that sent a form are remembered until the page they lead to is asked for. */
const POSTS = 20;
/** On every page answer of the dashboard (R472). */
const PAGE_HEADER = "x-vigia-page";

// `screens`: { href, at, shown, headers, text, files }, `at` when its figures were read. `files`:
// { href, headers, body }. `notes`: "deleted", { at, posts, gone }, the last time every screen was
// deleted, the page loads that sent a form and have not come to its page yet, by client id, and the
// screens deleted alone since then, { href, at }.
const STORES = ["screens", "files", "notes"];
let opening = null;
const database = () => {
  opening ??= new Promise((done, fail) => {
    const asked = indexedDB.open("vigia", 1);
    asked.onupgradeneeded = () => {
      asked.result.createObjectStore("screens", { keyPath: "href" });
      asked.result.createObjectStore("files", { keyPath: "href" });
      asked.result.createObjectStore("notes");
    };
    asked.onsuccess = () => {
      asked.result.onclose = () => {
        opening = null;
      };
      done(asked.result);
    };
    asked.onerror = () => fail(asked.error);
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
};

const got = (request) =>
  new Promise((done, fail) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });

/**
 * Runs `work` on the stores in one step: all of it is written, or none. A step begun later waits for
 * one that writes, so a look made after a deletion finds nothing.
 */
const inStore = async (mode, work) => {
  const all = (await database()).transaction(STORES, mode);
  const written = new Promise((done, fail) => {
    all.oncomplete = done;
    all.onabort = () => fail(all.error || new Error("not written"));
  });
  written.catch(() => {});
  try {
    const value = await work(...STORES.map((name) => all.objectStore(name)));
    await written;
    return value;
  } catch (error) {
    try {
      all.abort();
    } catch {
      // Over already.
    }
    throw error;
  }
};

const young = ({ at }) => Date.now() - at >= 0 && Date.now() - at <= WEEK_MS;

/** Lets go of what is too old or too many, and of the files no screen names. */
const tidy = async (screens, files, notes) => {
  const all = (await got(screens.getAll())).sort((a, b) => b.shown - a.shown);
  const stay = all.filter(young).slice(0, MOST);
  for (const screen of all) if (!stay.includes(screen)) screens.delete(screen.href);
  const named = new Set(stay.flatMap((screen) => screen.files));
  for (const href of await got(files.getAllKeys())) if (!named.has(href)) files.delete(href);
  // The clock was set back: a deletion still to come would keep everything out until then.
  const deleted = await got(notes.get("deleted"));
  const now = Date.now();
  const { at = 0, gone = [] } = deleted || {};
  if (at > now || gone.some((one) => one.at > now))
    notes.put(
      {
        ...deleted,
        at: Math.min(at, now),
        gone: gone.map((one) => ({ ...one, at: Math.min(one.at, now) })),
      },
      "deleted",
    );
};
const sweep = () => inStore("readwrite", tidy).catch(() => {});

/**
 * Deletes every kept screen. `sending` is the page load that sends a form, `sent` the one that came
 * to the form's page (R473).
 */
const forget = ({ sending, sent } = {}) =>
  inStore("readwrite", async (screens, _files, notes) => {
    screens.clear();
    const { posts = [] } = (await got(notes.get("deleted"))) || {};
    const left = [...posts, sending].filter((id) => id && id !== sent).slice(-POSTS);
    notes.put({ at: Date.now(), posts: left }, "deleted");
  })
    // With no room left to note it, the screens go all the same.
    .catch(() => inStore("readwrite", (screens) => void screens.clear()))
    .catch(() => {});

/** Deletes the kept screen of one address: its page is gone (R472). */
const drop = (href) =>
  inStore("readwrite", async (screens, _files, notes) => {
    screens.delete(href);
    const deleted = { at: 0, posts: [], ...(await got(notes.get("deleted"))) };
    const others = (deleted.gone || []).filter((one) => one.href !== href);
    const gone = [...others, { href, at: Date.now() }].slice(-MOST);
    notes.put({ ...deleted, gone }, "deleted");
  })
    .catch(() => inStore("readwrite", (screens) => void screens.delete(href)))
    .catch(() => {});

/** A file of the dashboard, or null when it is not the version its address names (R470d). */
const fileAt = async (href) => {
  try {
    const answer = await fetch(href, { redirect: "error" });
    // A proxy that changes the encoding marks the tag as weak: the version is the same.
    const tag = (answer.headers.get("etag") || "").replace(/^W\//, "");
    if (answer.status !== 200 || tag !== `"${new URL(href).searchParams.get("v")}"`) return null;
    return { href, headers: [...answer.headers], body: await answer.arrayBuffer() };
  } catch {
    return null;
  }
};

/** Keeps a screen with its files, unless it was deleted since it was asked for (R472c). */
const keep = async ({ href, at, headers, text, files }) => {
  const have = await inStore("readonly", (_screens, kept) => got(kept.getAllKeys()));
  const missing = files.filter((file) => !have.includes(file));
  const fetched = await Promise.all(missing.map(fileAt));
  if (fetched.includes(null)) return;
  await inStore("readwrite", async (screens, kept, notes) => {
    const deleted = await got(notes.get("deleted"));
    const older = await got(screens.get(href));
    const gone = deleted?.gone?.find((one) => one.href === href);
    if (at > Math.max(deleted?.at ?? 0, gone?.at ?? 0) && at >= (older?.at ?? 0)) {
      for (const file of fetched) kept.put(file);
      const there = await got(kept.getAllKeys());
      if (files.every((file) => there.includes(file)))
        screens.put({ href, at, shown: Date.now(), headers, text, files });
    }
    await tidy(screens, kept, notes);
  });
};

/** The kept screen of an address, when it can be shown: young enough and with all its files. */
const look = (href, id) =>
  inStore("readonly", async (screens, files, notes) => {
    if ((await got(notes.get("deleted")))?.posts.includes(id)) return { sent: id };
    const screen = await got(screens.get(href));
    if (!screen || !young(screen)) return {};
    const keys = await Promise.all(screen.files.map((file) => got(files.getKey(file))));
    return keys.includes(undefined) ? {} : { screen };
  });

/** What the store gives, or `none` when it fails or takes too long. */
const soon = (found, none) =>
  Promise.race([found.catch(() => none), new Promise((done) => setTimeout(done, LOOK_MS, none))]);

/** The pages answered with a kept screen, by client id, and the files each names. */
const answered = new Map();

/** Whether an answer passed on says that the dashboard is still there: its own page, or no news. */
const ours = ({ status, headers }) =>
  status >= 500 || (headers.has(PAGE_HEADER) && status !== 401 && status !== 403);

/** The kept screen of the address, else the answer of the browser's own request (R470a). */
const answerPage = async (event) => {
  const { request, resultingClientId: id } = event;
  // Without the id its files could not be answered.
  const looked = id ? look(request.url.split("#")[0], id).catch(() => ({})) : Promise.resolve({});
  // The page a sent form led to: what another tab kept before the form was taken is old.
  event.waitUntil(looked.then(({ sent }) => sent && forget({ sent })));
  const { screen } = await soon(looked, {});
  if (screen) {
    answered.set(id, screen.files);
    // The browser asked all the same; the page script asks again and judges that answer.
    event.waitUntil(Promise.resolve(event.preloadResponse).catch(() => {}));
    event.waitUntil(sweep());
    // The page script reads there how old the figures are (R470c).
    const text = screen.text.replace("<html", `<html data-read="${Number(screen.at)}"`);
    return new Response(text, { headers: screen.headers });
  }
  const answer = (await event.preloadResponse) || (await fetch(request));
  event.waitUntil(ours(answer) ? sweep() : forget());
  return answer;
};

const answerFile = async (request) => {
  const file = await soon(
    inStore("readonly", (_screens, files) => got(files.get(request.url))),
    null,
  );
  return file ? new Response(file.body, { headers: file.headers }) : fetch(request);
};

// Without navigation preload nothing is kept or answered (R470b).
if (self.registration.navigationPreload) {
  sweep();
  self.addEventListener("message", (event) => {
    const { data } = event;
    const answer = (work) =>
      event.waitUntil(work.then((value) => event.ports[0]?.postMessage(value ?? true)));
    if (data?.keep) event.waitUntil(keep(data.keep).catch(() => {}));
    if (data?.forget) answer(forget());
    if (data?.drop) answer(drop(data.drop));
    if (data?.has)
      answer(
        look(data.has).then(
          ({ screen }) => Boolean(screen),
          () => false,
        ),
      );
  });
  self.addEventListener("fetch", (event) => {
    const { method, mode, destination, url } = event.request;
    if (method === "POST") event.waitUntil(forget({ sending: event.resultingClientId }));
    else if (method === "GET" && mode === "navigate" && destination === "document")
      event.respondWith(answerPage(event));
    else if (answered.get(event.clientId)?.includes(url))
      event.respondWith(answerFile(event.request));
  });
}
