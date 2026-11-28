// News for Week Blueprint: /api/live?action=news fetches the RSS feeds below (cached 30 min by Vercel).
// Responses are cached by Vercel's CDN, so visitors can't hammer Whoop or the feeds.
import { decodeXml, parseRssItems } from "./rss.js";

const FEEDS = [
  { name: "Stronger By Science", url: "https://www.strongerbyscience.com/feed/" },
  { name: "The Marginalian", url: "https://www.themarginalian.org/feed/" },
  { name: "Skift", url: "https://skift.com/feed/" },
  { name: "Hackaday", url: "https://hackaday.com/blog/feed/" },
  { name: "Kottke", url: "https://feeds.kottke.org/main" },
  { name: "Nautilus", url: "https://nautil.us/feed/" },
];

const cache = (res, seconds) => res.setHeader("Cache-Control", `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 4}`);

const stripHtml = (s) => decodeXml(s).replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

// POST {feeds:[{name,url}]} uses your own list (up to 20 https feeds); GET uses the defaults above
async function news(req, res) {
  const custom = req.method === "POST" && Array.isArray(req.body?.feeds)
    ? req.body.feeds.filter((f) => f && typeof f.name === "string" && /^https:\/\//i.test(String(f.url || ""))).slice(0, 20)
    : null;
  const list = custom && custom.length ? custom : FEEDS;
  const results = await Promise.allSettled(list.map(async (feed) => {
    const r = await fetch(feed.url, {
      headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml", "User-Agent": "TimeBloxx live dashboard" },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`${feed.name}: ${r.status}`);
    const xml = await r.text();
    const blocks = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
    return parseRssItems(xml).slice(0, 5).map((item, i) => {
      const block = blocks[i] || "";
      const desc = /<(description|summary)[^>]*>([\s\S]*?)<\/\1>/i.exec(block)?.[2] || "";
      const summary = stripHtml(desc);
      const published = item.publishedAt ? new Date(item.publishedAt) : null;
      return {
        source: feed.name,
        title: stripHtml(item.title),
        link: item.link && /^https:\/\//i.test(item.link.trim()) ? item.link.trim() : null,
        date: published && !Number.isNaN(published.getTime()) ? published.toISOString() : null,
        summary: summary.length > 220 ? `${summary.slice(0, 217).trimEnd()}…` : summary,
      };
    });
  }));
  const items = results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).filter((i) => i.link);
  const failed = results.map((r, i) => (r.status === "rejected" ? list[i].name : null)).filter(Boolean);
  cache(res, 1800);
  res.status(200).json({ items, failed, updatedAt: new Date().toISOString() });
}

export default async function handler(req, res) {
  const action = req.query?.action;
  try {
    if (action === "news") return await news(req, res);
    res.status(400).json({ error: "Unsupported action" });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "upstream", message: error instanceof Error ? error.message : "Something went wrong" });
  }
}
