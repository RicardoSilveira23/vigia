// R14a: referrer hosts that send fake visits. A hit whose referrer host is one of these, or a
// subdomain of one, is dropped. Lower case, no `www.`.
//
// To update: add the registrable host that appears in the referrer, one per line. Do not add a
// real site; a wrong entry silently hides real visits.

export const SPAM_REFERRERS: readonly string[] = [
  "semalt.com",
  "buttons-for-website.com",
  "buttons-for-your-website.com",
  "best-seo-offer.com",
  "best-seo-solution.com",
  "100dollars-seo.com",
  "savetubevideo.com",
  "free-share-buttons.com",
  "get-free-traffic-now.com",
  "hulfingtonpost.com",
  "ilovevitaly.com",
  "social-buttons.com",
  "blackhatworth.com",
  "event-tracking.com",
  "trafficmonetize.org",
  "trafficmonetizer.org",
  "webmonetizer.net",
  "darodar.com",
  "econom.co",
  "kambasoft.com",
  "makemoneyonline.com",
  "o-o-6-o-o.com",
  "priceg.com",
  "simple-share-buttons.com",
  "sharemyfile.ru",
  "video--production.com",
  "videos-for-your-business.com",
  "webxtrakt.com",
  "cenoval.ru",
];
