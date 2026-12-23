// The service worker: it shows a push message and opens the page a tapped one names (R459e). It has
// no fetch listener, so it answers no page load, and it keeps nothing.
// A message reads { web_push: 8030, notification: { title, body, lang, navigate, tag } }.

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
