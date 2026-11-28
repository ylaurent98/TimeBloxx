// Public live dashboard data (no login): /api/live?action=whoop and /api/live?action=news.
// Responses are cached by Vercel's CDN, so visitors can't hammer Whoop or the feeds.
import { liveStoreReady, readSecret, writeSecret } from "./_lib/live-store.js";
import { asIsoRange, buildWeeklyMetrics, fetchWhoopCollection, refreshWhoopAccessToken } from "./whoop.js";
import { decodeXml, parseRssItems } from "./rss.js";

const FEEDS = [
  { name: "Stronger By Science", url: "https://www.strongerbyscience.com/feed/" },
  { name: "The Marginalian", url: "https://www.themarginalian.org/feed/" },
  { name: "Skift", url: "https://skift.com/feed/" },
  { name: "Hackaday", url: "https://hackaday.com/blog/feed/" },
  { name: "Kottke", url: "https://feeds.kottke.org/main" },
  { name: "Nautilus", url: "https://nautil.us/feed/" },
];

const dateKey = (d) => d.toISOString().slice(0, 10);
const cache = (res, seconds) => res.setHeader("Cache-Control", `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 4}`);

async function whoop(res) {
  if (!liveStoreReady()) {
    res.status(503).json({ error: "setup", message: "The server isn't set up for Whoop yet (SUPABASE_SERVICE_ROLE_KEY is missing)." });
    return;
  }
  let tokens = await readSecret("whoop");
  if (!tokens?.refreshToken && !tokens?.accessToken) {
    res.status(404).json({ error: "not_connected", message: "Whoop isn't connected yet." });
    return;
  }
  // refresh a little before the access token runs out; Whoop gives a new refresh token each time, so save it
  const expiresSoon = !tokens.expiresAt || Date.parse(tokens.expiresAt) < Date.now() + 5 * 60 * 1000;
  if (expiresSoon && tokens.refreshToken) {
    tokens = await refreshWhoopAccessToken(tokens.refreshToken);
    await writeSecret("whoop", tokens);
  }
  const end = new Date();
  const start = new Date(end.getTime() - 13 * 86400000);
  const query = { start: asIsoRange(dateKey(start), "start"), end: asIsoRange(dateKey(end), "end"), limit: 25 };
  const load = (token) => Promise.all([
    fetchWhoopCollection(token, "/recovery", query),
    fetchWhoopCollection(token, "/activity/sleep", query),
    fetchWhoopCollection(token, "/cycle", query),
  ]);
  let data;
  try {
    data = await load(tokens.accessToken);
  } catch (error) {
    if (Number(error?.status) !== 401 || !tokens.refreshToken) throw error;
    tokens = await refreshWhoopAccessToken(tokens.refreshToken);
    await writeSecret("whoop", tokens);
    data = await load(tokens.accessToken);
  }
  const [recoveries, sleeps, cycles] = data;
  const metrics = buildWeeklyMetrics({ recoveries, sleeps, cycles, startDate: dateKey(start), endDate: dateKey(end) });
  cache(res, 900);
  res.status(200).json({ metrics, updatedAt: new Date().toISOString() });
}

const stripHtml = (s) => decodeXml(s).replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

async function news(res) {
  const results = await Promise.allSettled(FEEDS.map(async (feed) => {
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
  const failed = results.map((r, i) => (r.status === "rejected" ? FEEDS[i].name : null)).filter(Boolean);
  cache(res, 1800);
  res.status(200).json({ items, failed, updatedAt: new Date().toISOString() });
}

export default async function handler(req, res) {
  const action = req.query?.action;
  try {
    if (action === "whoop") return await whoop(res);
    if (action === "news") return await news(res);
    res.status(400).json({ error: "Unsupported action" });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "upstream", message: error instanceof Error ? error.message : "Something went wrong" });
  }
}
