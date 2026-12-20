// R17: referrer hosts and Android app packages that share one name. A host matches an entry when
// it equals it or is a subdomain of it (`www.` is already removed, lower case). Order matters:
// the first group that matches wins, so Gmail comes before Google.
//
// To update: add the host to the group it belongs to, or a new group at the end. Anything not
// listed stays a host in the dashboard, which is fine; only group what readers would add up by
// hand. Mastodon is a list of known instances because the software runs on any host.

export interface ReferrerGroup {
  readonly name: string;
  /** Hosts, matched as the host or any subdomain of it. */
  readonly hosts: readonly string[];
  /** Hosts matched by pattern, for names that exist under many country domains. */
  readonly patterns?: RegExp;
  /** Android app packages (`android-app://<package>`), matched exactly. */
  readonly packages?: readonly string[];
}

export const REFERRER_GROUPS: readonly ReferrerGroup[] = [
  { name: "Gmail", hosts: ["mail.google.com"], packages: ["com.google.android.gm"] },
  {
    name: "Outlook",
    hosts: ["outlook.live.com", "outlook.office.com", "outlook.office365.com", "outlook.com"],
    packages: ["com.microsoft.office.outlook"],
  },
  {
    name: "Yahoo Mail",
    hosts: ["mail.yahoo.com"],
    packages: ["com.yahoo.mobile.client.android.mail"],
  },
  {
    name: "Proton Mail",
    hosts: ["mail.proton.me", "mail.protonmail.com"],
    packages: ["ch.protonmail.android"],
  },
  {
    name: "Google",
    hosts: ["google.com"],
    patterns: /^(?:[a-z0-9-]+\.)*google\.(?:com?\.)?[a-z]{2,3}$/,
    packages: ["com.google.android.googlequicksearchbox", "com.google.android.apps.searchlite"],
  },
  { name: "Bing", hosts: ["bing.com", "cn.bing.com"], packages: ["com.microsoft.bing"] },
  {
    name: "DuckDuckGo",
    hosts: ["duckduckgo.com", "duck.com"],
    packages: ["com.duckduckgo.mobile.android"],
  },
  {
    name: "Yandex",
    hosts: ["yandex.com", "yandex.ru", "ya.ru", "yandex.net"],
    packages: ["ru.yandex.searchplugin"],
  },
  { name: "Yahoo", hosts: ["yahoo.com", "search.yahoo.com", "yahoo.co.jp"] },
  { name: "Ecosia", hosts: ["ecosia.org"], packages: ["com.ecosia.android"] },
  { name: "Brave Search", hosts: ["search.brave.com"] },
  {
    name: "Reddit",
    hosts: ["reddit.com", "redd.it", "old.reddit.com"],
    packages: ["com.reddit.frontpage"],
  },
  { name: "Hacker News", hosts: ["news.ycombinator.com", "hn.algolia.com"] },
  { name: "LinkedIn", hosts: ["linkedin.com", "lnkd.in"], packages: ["com.linkedin.android"] },
  {
    name: "Facebook",
    hosts: [
      "facebook.com",
      "fb.com",
      "fb.me",
      "l.facebook.com",
      "lm.facebook.com",
      "m.facebook.com",
    ],
    packages: ["com.facebook.katana", "com.facebook.lite"],
  },
  { name: "X", hosts: ["x.com", "twitter.com", "t.co"], packages: ["com.twitter.android"] },
  {
    name: "Mastodon",
    hosts: [
      "mastodon.social",
      "mastodon.online",
      "mastodon.world",
      "mstdn.social",
      "mas.to",
      "fosstodon.org",
      "hachyderm.io",
      "infosec.exchange",
      "techhub.social",
      "universeodon.com",
      "mastodon.green",
      "social.vivaldi.net",
      "mastodon.cloud",
      "mstdn.party",
      "toot.community",
    ],
    packages: ["org.joinmastodon.android"],
  },
  { name: "GitHub", hosts: ["github.com", "gist.github.com"], packages: ["com.github.android"] },
];
