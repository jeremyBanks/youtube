import { parseArgs } from "@std/cli";
import { delay } from "@std/async";
import {
  openDropoutCollectionStorage,
  openDropoutStorage,
  openDropoutUpcomingStorage,
} from "../storage.ts";
import { getDropoutConfig } from "../config.ts";
import { decodeEntities, mapOptional, retryWithBackoff } from "../common.ts";
import {
  markReleased,
  nextPage,
  pacificDate,
  parseSeasonCards,
  recordUpcoming,
  type SeasonCard,
  showsToRead,
  sitemapSeasons,
} from "../upcoming.ts";

const BASE = "https://watch.dropout.tv";
const USER_AGENT =
  "jeb-youtube-catalogue (+https://github.com/jeremyBanks/youtube)";

// Above the call to main, which runs before anything declared below it.

/** Single-segment pages of the site that are not collections. */
const NOT_COLLECTIONS = new Set([
  "browse",
  "checkout",
  "faq",
  "login",
  "privacy",
  "tos",
]);

/** Where an item sits until something says which collection it belongs to. */
export const UNFILED = "unfiled";

/** A season grid shows 24 items to a page; no season has filled five pages. */
const MAX_PAGES = 5;

if (import.meta.main) {
  await main();
}

/**
 * One sitemap entry: which collections list this item, and its lastmod.
 */
export type SitemapItem = {
  collections: Array<string>;
  lastmod?: Date;
};

/**
 * Extracts every `/{collection}/videos/{slug}` entry from the sitemap,
 * grouped by the item slug. Slugs are unique site-wide; the same item is
 * listed under each collection that contains it.
 *
 * Since December 2026 the site lists every item once, as a bare
 * `/videos/{slug}` that names no collection. Such an item has an empty list
 * here, and `homeCollection` files it from its own page instead.
 */
export function parseSitemap(xml: string): Map<string, SitemapItem> {
  const items = new Map<string, SitemapItem>();
  for (
    const block of xml.matchAll(
      /<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g,
    )
  ) {
    const m = block[1].match(
      // The path may carry a season between the collection and `videos`, as
      // in `/adventuring-academy/season:1/videos/...`. The sitemap moved most
      // of its pages to that form in November 2026; the pattern rejected 3,948
      // of 5,513, saw 1,337 of 3,651 known items, and the shrink guard
      // refused to run.
      /^https:\/\/watch\.dropout\.tv\/([a-z0-9-]+)(?:\/season:(\d+))?\/videos\/([a-z0-9-]+)$/,
    ) ?? block[1].match(
      /^https:\/\/watch\.dropout\.tv()()\/videos\/([a-z0-9-]+)$/,
    );
    if (!m) {
      continue;
    }
    const [, show, season, slug] = m;
    // The per-season collection, in the name the old form gave it, which is
    // what `canonicalCollection` prefers and the linker groups by.
    const collection = season ? `${show}-season-${season}` : show;
    const item = items.get(slug) ?? { collections: [] };
    if (collection && !item.collections.includes(collection)) {
      item.collections.push(collection);
    }
    if (block[2]) {
      const lastmod = new Date(block[2]);
      if (!isNaN(lastmod.getTime())) {
        item.lastmod = item.lastmod && item.lastmod > lastmod
          ? item.lastmod
          : lastmod;
      }
    }
    items.set(slug, item);
  }
  for (const item of items.values()) {
    item.collections.sort();
  }
  return items;
}

/**
 * The show-level slug of every collection the sitemap names: from
 * `/{show}/season:{n}` and `/{show}`, which is where the December 2026 form
 * lists them, and from the front of any item url that still carries one.
 */
export function parseSitemapCollections(xml: string): Set<string> {
  const slugs = new Set<string>();
  for (
    const [, slug] of xml.matchAll(
      /<loc>https:\/\/watch\.dropout\.tv\/([a-z0-9-]+)(?:\/season:\d+)?<\/loc>/g,
    )
  ) {
    if (!NOT_COLLECTIONS.has(slug)) {
      slugs.add(slug);
    }
  }
  for (const item of parseSitemap(xml).values()) {
    for (const collection of item.collections) {
      slugs.add(collection.replace(/-season-\d+$/, ""));
    }
  }
  return slugs;
}

/**
 * The collection of an item the sitemap did not file, from what its page
 * says. The page's numeric collection id is the season's, so an episode we
 * already hold with the same id names the season as our data does, which
 * matters for a renamed show. The first episode of a season has no such
 * sibling, and takes the name the old sitemap would have given it. A trailer
 * belongs to neither and stays unfiled.
 */
export function homeCollection(
  item: { collectionId?: number; showSlug?: string; seasonNumber?: number },
  known: Array<{ collection: string; collectionId?: number }>,
): string {
  const sibling = item.collectionId === undefined ? undefined : known.find((
    e,
  ) => e.collectionId === item.collectionId && e.collection !== UNFILED);
  if (sibling) {
    return sibling.collection;
  }
  if (!item.showSlug) {
    return UNFILED;
  }
  return item.seasonNumber === undefined
    ? item.showSlug
    : `${item.showSlug}-season-${item.seasonNumber}`;
}

/**
 * Aggregate collections re-list episodes that already live under their own
 * show, so they never count as an item's home.
 */
function isAggregate(collection: string): boolean {
  return /complete-(series|experience)/.test(collection) ||
    collection === "dip-your-toe-in" ||
    collection === "dropout-24-7";
}

/**
 * Picks the collection an item canonically belongs to: a per-season
 * collection if there is one, otherwise the shortest non-aggregate slug,
 * otherwise the shortest of whatever is left.
 */
export function canonicalCollection(
  collections: Array<string>,
): string | undefined {
  const byLength = (a: string, b: string) =>
    a.length - b.length || a.localeCompare(b);
  const seasons = collections
    .filter((c) => !isAggregate(c) && /-season-\d+$/.test(c))
    .sort(byLength);
  if (seasons.length) {
    return seasons[0];
  }
  const plain = collections.filter((c) => !isAggregate(c)).sort(byLength);
  if (plain.length) {
    return plain[0];
  }
  return [...collections].sort(byLength).at(0);
}

/**
 * Returns a test for whether a record arrived after the index was first
 * built, which is what "new content" means here.
 *
 * The whole catalogue is discovered in a single run — one `now` for the
 * whole sitemap pass — so every bootstrapped record shares one exact
 * firstSeen, and anything later than that earliest value appeared
 * afterwards. That avoids a tunable age threshold, and it degrades
 * correctly on the first run, where nothing is newer than the bootstrap
 * and the ordering falls through to the usual priorities.
 */
export function newArrivals<T extends { firstSeen: Date }>(
  records: Array<T>,
): (record: T) => boolean {
  let bootstrap = Infinity;
  for (const record of records) {
    bootstrap = Math.min(bootstrap, record.firstSeen.getTime());
  }
  return (record) => record.firstSeen.getTime() > bootstrap;
}

/**
 * Lifts the `window.Page = {...}` blob a page declares about itself and
 * returns its PROPERTIES. Brace-counted rather than regexed, since the
 * object nests. Returns undefined rather than throwing on anything
 * unexpected: this is a bonus source, never a required one.
 */
function parsePageProperties(
  html: string,
): Record<string, unknown> | undefined {
  const start = html.indexOf("window.Page = {");
  if (start === -1) {
    return undefined;
  }
  const from = html.indexOf("{", start);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < html.length; i += 1) {
    const c = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (c === "\\") {
        escaped = true;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
    } else if (c === "{") {
      depth += 1;
    } else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(from, i + 1));
          return parsed?.PROPERTIES ?? undefined;
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

/** Every string taken off a page goes through here, so that decoding is
 * the default rather than something each new field has to remember. */
function text(raw: string): string {
  return decodeEntities(raw).trim();
}

/**
 * Pulls the release date, season/episode numbers, and title out of an
 * episode page. Every field is optional: trailers have no episode number,
 * and a page that fails to parse just yields nothing.
 */
export function parseEpisodePage(html: string): {
  title?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  releaseDate?: string;
  url?: string;
  showTitle?: string;
  showSlug?: string;
  description?: string;
  tags?: Array<string>;
  itemId?: number;
  collectionId?: number;
  upNextIds?: Array<number>;
} {
  const out: ReturnType<typeof parseEpisodePage> = {};
  const date = html.match(
    /data-meta-field-name="release_dates" data-meta-field-value="(\d{4}-\d{2}-\d{2})"/,
  );
  if (date) {
    // Kept as written. The page gives a date and no time, so building a
    // Date here would invent a midnight that Dropout never stated.
    out.releaseDate = date[1];
  }
  const se = html.match(/Season (\d+), Episode (\d+)/);
  if (se) {
    out.seasonNumber = Number(se[1]);
    out.episodeNumber = Number(se[2]);
  }
  const title = html.match(/<meta property="og:title" content="([^"]+)"/);
  if (title) {
    // Titles arrive with a trailing site/season decoration, in more than one
    // shape: plain episodes end " - Season 1 - Dropout", while Adventuring
    // Party names the campaign it discusses, as
    // "A Bouquet of Teeth - Season 22: All About \"Gladlands\"".
    out.title = decodeEntities(title[1])
      .replace(/ - Season \d+: .*$/, "")
      .replace(/ - Season \d+ - Dropout$/, "")
      .replace(/ - Dropout$/, "")
      .trim();
  }
  // The canonical url names the collection and season for an item that
  // lives in one ("/mice-murder/season:1/videos/<slug>"). A standalone
  // trailer has neither, and its url is just "/videos/<slug>".
  const url = html.match(/<meta property="og:url" content="([^"]+)"/);
  if (url) {
    out.url = decodeEntities(url[1]);
  }
  const description = html.match(
    /<meta property="og:description" content="([^"]*)"/,
  );
  if (description?.[1]) {
    out.description = text(description[1]);
  }
  // The series link gives the show's display name and its slug together,
  // which is what lets a collection be named rather than guessed at.
  const series = html.match(
    /series-title[^>]*>\s*<a href="\/([a-z0-9-]+)"[^>]*>([^<]+)</,
  );
  if (series) {
    out.showSlug = series[1];
    out.showTitle ??= text(series[2]);
  }
  const tags = [
    ...html.matchAll(
      /data-meta-field-name="tags" data-meta-field-value="([^"]+)"/g,
    ),
  ].map((m) => text(m[1]));
  if (tags.length) {
    out.tags = [...new Set(tags)];
  }
  // The page states its own identity in a JSON blob. Nothing in the visible
  // markup does, and the embed urls are a trap: when logged out the player
  // is loaded with the show's *trailer*, so its id is not this item's.
  const page = parsePageProperties(html);
  if (typeof page?.VIDEO_ID === "number") {
    out.itemId = page.VIDEO_ID;
  }
  if (typeof page?.COLLECTION_ID === "number") {
    out.collectionId = page.COLLECTION_ID;
  }
  const parent = (page?.CANONICAL_COLLECTION as
    | { parent?: { name?: string } }
    | undefined)?.parent;
  if (typeof parent?.name === "string") {
    out.showTitle = text(parent.name);
  }
  const upNext = [...html.matchAll(/data-item-id="(\d+)"/g)].map((m) =>
    Number(m[1])
  );
  if (upNext.length) {
    out.upNextIds = [...new Set(upNext)];
  }
  return out;
}

/**
 * Removes a trailing " - <collection name>" from an episode title.
 *
 * Pages decorate og:title in more than one way. Most append the season and
 * the site ("Title - Season 1 - Dropout"), which parseEpisodePage strips on
 * its own, but some append the collection's display name instead, with no
 * season and nothing else to recognise it by: "Get Your Act Together with
 * Hank Green - Hank Green: Pissing Out Cancer". Only the catalogue of
 * collection names can tell that apart from a title that genuinely contains
 * a dash, so this is applied by the scan rather than by the parser.
 */
export function stripCollectionSuffix(
  title: string,
  collectionTitles: Set<string>,
): string {
  for (const name of collectionTitles) {
    const suffix = ` - ${name}`;
    if (title.length > suffix.length && title.endsWith(suffix)) {
      return title.slice(0, -suffix.length).trim();
    }
  }
  return title;
}

/**
 * Pulls a collection's display name, synopsis, artwork, season list and
 * episode ordering off its page. The ordering is the part the sitemap
 * cannot give: it lists membership, but not sequence.
 */
export function parseCollectionPage(html: string): {
  title?: string;
  description?: string;
  seasons?: Array<number>;
  episodes?: Array<string>;
  itemIds?: Array<number>;
} {
  const out: ReturnType<typeof parseCollectionPage> = {};
  const title = html.match(/<meta property="og:title" content="([^"]+)"/);
  if (title) {
    out.title = text(title[1]).replace(/ - Dropout$/, "").trim();
  }
  const description = html.match(
    /<meta property="og:description" content="([^"]*)"/,
  );
  if (description?.[1]) {
    out.description = text(description[1]);
  }
  const seasons = [
    ...new Set(
      [...html.matchAll(/season:(\d+)/g)].map((m) => Number(m[1])),
    ),
  ].sort((a, b) => a - b);
  if (seasons.length) {
    out.seasons = seasons;
  }
  // Each grid entry carries its numeric id and its link together, so the
  // two lists stay aligned and in the order the page presents them. Loose
  // "/videos/<slug>" matches would also pick up hero and promo links from
  // elsewhere on the page, which is why this reads the grid items.
  const episodes: Array<string> = [];
  const itemIds: Array<number> = [];
  for (
    const m of html.matchAll(
      /data-item-id="(\d+)"[\s\S]{0,1200}?\/videos\/([a-z0-9][a-z0-9-]*)/g,
    )
  ) {
    if (!episodes.includes(m[2])) {
      episodes.push(m[2]);
      itemIds.push(Number(m[1]));
    }
  }
  if (episodes.length) {
    out.episodes = episodes;
    out.itemIds = itemIds;
  }
  return out;
}

/**
 * A polite fetch: waits the configured delay first, identifies itself,
 * reuses one session cookie for the whole run (what a browser would do,
 * rather than minting a session per request), and treats any rate limiting
 * or denial as a reason to stop the run entirely rather than push through.
 */
async function politeFetch(
  url: string,
  state: { cookie?: string; delaySeconds: number },
): Promise<Response> {
  await delay(state.delaySeconds * 1000, { persistent: false });
  // Only the fetch itself is retried, and fetch rejects on network failure
  // alone: an HTTP status, including a refusal, resolves normally and is
  // dealt with below. So a dropped connection is ridden out while a 429 is
  // still never retried. Without this a single reset ends a long run.
  const response = await retryWithBackoff(
    () =>
      fetch(url, {
        headers: {
          "user-agent": USER_AGENT,
          ...(state.cookie ? { cookie: state.cookie } : {}),
        },
      }),
    {
      maxRetries: 4,
      initialDelayMs: 30_000,
      onRetry: (attempt, error) =>
        console.warn(
          `  network error on ${url} (attempt ${attempt}): ${error}`,
        ),
    },
  );
  for (const cookie of response.headers.getSetCookie()) {
    const session = cookie.match(/^(_session=[^;]+)/);
    if (session) {
      state.cookie = session[1];
    }
  }
  if (response.status === 429 || response.status === 403) {
    await response.body?.cancel();
    throw new Error(
      `HTTP ${response.status} from ${url}; aborting the run rather than pushing through`,
    );
  }
  return response;
}

/**
 * Every item on a show's newest season, following "Show More" to the end:
 * an unreleased episode is the last item, so it is the first page's limit
 * that would hide it. Undefined unless the whole grid was read, since part of
 * one cannot say that anything has been withdrawn.
 */
async function seasonCards(
  show: string,
  state: { cookie?: string; delaySeconds: number },
): Promise<Array<SeasonCard> | undefined> {
  const cards: Array<SeasonCard> = [];
  let number: number | undefined = 1;
  while (number !== undefined) {
    if (number > MAX_PAGES) {
      console.warn(`  ${show} runs past ${MAX_PAGES} pages; not recording it`);
      return undefined;
    }
    const suffix = number === 1 ? "" : `?page=${number}`;
    const page = await politeFetch(`${BASE}/${show}${suffix}`, state);
    if (!page.ok) {
      console.warn(`  skipping ${show}${suffix}: HTTP ${page.status}`);
      await page.body?.cancel();
      return undefined;
    }
    const html = await page.text();
    const found = parseSeasonCards(html);
    if (found.length === 0) {
      // A show without a page answers with the home page, which has no grid.
      console.warn(`  no season grid on ${show}${suffix}`);
      return undefined;
    }
    cards.push(...found);
    const next = nextPage(html);
    number = next !== undefined && next > number ? next : undefined;
  }
  return cards;
}

/** Command-line entry point. */
export async function main() {
  const config = await getDropoutConfig();
  const args = parseArgs(Deno.args, {
    string: ["budget", "only"],
    boolean: ["collections", "complete-collections"],
  });
  const budget = args.budget ? Number(args.budget) : config.budget;
  // Restrict the detail pass to slugs or collections matching a pattern.
  // For targeted fetches and for verifying known answers.
  const only = args.only ? new RegExp(args.only) : undefined;

  const episodes = await openDropoutStorage();
  const collections = await openDropoutCollectionStorage();
  const upcoming = await openDropoutUpcomingStorage();
  const now = new Date();
  const state = {
    cookie: undefined as string | undefined,
    delaySeconds: config.delaySeconds,
  };

  // -- existence pass: one request covers the entire catalogue --

  console.info("Fetching sitemap...");
  const response = await politeFetch(`${BASE}/sitemap.xml`, state);
  if (!response.ok) {
    throw new Error(`sitemap fetch failed: HTTP ${response.status}`);
  }
  const sitemap = await response.text();
  const current = parseSitemap(sitemap);
  if (current.size === 0) {
    throw new Error("sitemap parsed to zero items; marking nothing");
  }
  const tier = (collection: string) => {
    const i = config.priority.findIndex((p) => collection.startsWith(p));
    return i === -1 ? config.priority.length : i;
  };

  const live = episodes.filter((e) => !e.removedBefore);
  if (live.length > 0 && current.size < live.length * 0.8) {
    // The empty-or-truncated-response trap: a sudden shrink is far more
    // likely a bad fetch than a mass takedown. Mark nothing, fail loudly.
    throw new Error(
      `sitemap shrank to ${current.size} items from ${live.length} known; ` +
        `refusing to mark removals`,
    );
  }

  let added = 0;
  for (const [slug, item] of current) {
    const existing = episodes.find((e) => e.slug === slug);
    if (existing) {
      // Merged with what is already known: the site renames shows without
      // renaming the per-season slugs we recorded (make-some-noise-season-2
      // is now listed under noise-boys), and a record should not lose its
      // home because the sitemap stopped repeating it.
      existing.collections = [
        ...new Set([...existing.collections, ...item.collections]),
      ].sort();
      existing.collection = canonicalCollection(existing.collections) ??
        existing.collection;
      existing.lastmod = item.lastmod ?? existing.lastmod;
    } else {
      episodes.push({
        slug,
        collection: canonicalCollection(item.collections) ?? UNFILED,
        collections: item.collections,
        lastmod: item.lastmod,
        firstSeen: now,
      });
      added += 1;
    }
  }
  let removed = 0;
  for (const episode of episodes) {
    if (!current.has(episode.slug) && !episode.removedBefore) {
      episode.removedBefore = now;
      removed += 1;
    }
  }
  console.info(
    `Sitemap: ${current.size} items; ${added} new, ${removed} newly removed.`,
  );

  // The sitemap names every collection too, so the index costs nothing
  // extra. The page that exists is the show-level one: fetching
  // "mice-murder-season-1" lands on the subscription wall, so the seasons
  // collapse into their show. Sizes count what our own records list under
  // each, since the sitemap no longer says which items a collection holds.
  const sizes = new Map<string, number>();
  for (const slug of parseSitemapCollections(sitemap)) {
    sizes.set(slug, 0);
  }
  if (sizes.size === 0) {
    throw new Error("sitemap names no collections; marking nothing");
  }
  for (const episode of episodes) {
    if (episode.removedBefore) continue;
    for (const collection of episode.collections) {
      const show = collection.replace(/-season-\d+$/, "");
      const size = sizes.get(show);
      if (size !== undefined) {
        sizes.set(show, size + 1);
      }
    }
  }
  let newCollections = 0;
  for (const [slug, size] of sizes) {
    const existing = collections.find((c) => c.slug === slug);
    if (existing) {
      existing.size = size;
    } else {
      collections.push({ slug, size, firstSeen: now });
      newCollections += 1;
    }
  }
  let goneCollections = 0;
  for (const collection of collections) {
    if (!sizes.has(collection.slug) && !collection.removedBefore) {
      collection.removedBefore = now;
      goneCollections += 1;
    }
  }
  console.info(
    `Collections: ${sizes.size}; ${newCollections} new, ` +
      `${goneCollections} newly removed.`,
  );

  // -- collection pass: the small, high-value layer, so it runs first --

  const newCollection = newArrivals(collections);
  const collectionQueue = collections
    .filter((c) => !c.scrapedAt && !c.removedBefore)
    .filter((c) => !only || only.test(c.slug))
    .sort((a, b) =>
      Number(newCollection(b)) - Number(newCollection(a)) ||
      tier(a.slug) - tier(b.slug) || (b.size ?? 0) - (a.size ?? 0) ||
      a.slug.localeCompare(b.slug)
    );
  console.info(
    `${collectionQueue.length} collections lack details; ` +
      `fetching up to ${budget}.`,
  );
  let collectionsScraped = 0;
  for (const collection of collectionQueue.slice(0, budget)) {
    const page = await politeFetch(`${BASE}/${collection.slug}`, state);
    if (!page.ok) {
      console.warn(`  skipping ${collection.slug}: HTTP ${page.status}`);
      await page.body?.cancel();
      continue;
    }
    const details = parseCollectionPage(await page.text());
    if (details.title === "Dropout Subscription") {
      // Not a collection page: the site answers with the subscription wall
      // for a slug that has no page. Record the visit so it is not fetched
      // again, but keep the wall's title and blurb out of the data.
      console.warn(`  ${collection.slug} has no collection page`);
      collection.scrapedAt = new Date();
      continue;
    }
    collection.title = details.title ?? collection.title;
    collection.description = details.description ?? collection.description;
    collection.seasons = details.seasons ?? collection.seasons;
    collection.episodes = details.episodes ?? collection.episodes;
    collection.itemIds = details.itemIds ?? collection.itemIds;
    collection.scrapedAt = new Date();
    collectionsScraped += 1;
    console.info(
      `  ${collectionsScraped}/${
        Math.min(budget, collectionQueue.length)
      } ${collection.slug}: ${details.title ?? "?"} ` +
        `(${details.episodes?.length ?? 0} listed)`,
    );
  }
  if (args.collections) {
    const left = collections.filter((c) => !c.scrapedAt && !c.removedBefore);
    console.info(
      `Done: ${collectionsScraped} collections scraped, ${left.length} remaining.`,
    );
    return;
  }

  // -- detail pass: write-once, budgeted, new arrivals then priority --

  // Anything discovered since the index was built goes first, whatever show
  // it belongs to. Without this, priority tiers decide everything, and a new
  // episode of a show outside the priority list queues behind the entire
  // unscraped back catalogue - months of waiting at a daily budget.
  const newEpisode = newArrivals(episodes);
  // Finishing whole collections rather than spreading a budget thinly
  // across many. Coverage is all-or-nothing per collection — a description
  // links a collection only when every episode of it is present — so a
  // budget spread evenly can leave dozens of collections nearly done and
  // nothing to show. Most recently updated first, then smallest first, so
  // the cheapest recent wins land soonest.
  const completionRank = new Map<string, number>();
  if (args["complete-collections"]) {
    const ranked = collections
      .filter((c) => !c.removedBefore)
      .map((c) => {
        const season = `${c.slug}-season-`;
        const members = episodes.filter((e) =>
          !e.removedBefore &&
          e.collections.some((x) => x === c.slug || x.startsWith(season))
        );
        const lastmod = Math.max(
          0,
          ...members.map((e) => e.lastmod?.getTime() ?? 0),
        );
        return { slug: c.slug, season, members, lastmod };
      })
      .filter((c) => c.members.some((e) => !e.scrapedAt || !e.url))
      .sort((a, b) =>
        b.lastmod - a.lastmod || a.members.length - b.members.length ||
        a.slug.localeCompare(b.slug)
      );
    for (const [rank, collection] of ranked.entries()) {
      for (const episode of collection.members) {
        const seen = completionRank.get(episode.slug);
        if (seen === undefined || rank < seen) {
          completionRank.set(episode.slug, rank);
        }
      }
    }
  }

  const collectionTitles = new Set(
    collections.map((c) => c.title).filter((t): t is string => !!t),
  );
  const episodeBudget = Math.max(0, budget - collectionsScraped);
  const queue = episodes
    // `url` is set by every successful parse, so its absence marks a record
    // scraped before the richer fields existed, and requeues it.
    .filter((e) => (!e.scrapedAt || !e.url) && !e.removedBefore)
    .filter((e) =>
      !only || only.test(e.slug) || only.test(e.collection) ||
      e.collections.some((c) => only.test(c))
    )
    .sort((a, b) =>
      Number(newEpisode(b)) - Number(newEpisode(a)) ||
      (completionRank.get(a.slug) ?? Infinity) -
        (completionRank.get(b.slug) ?? Infinity) ||
      tier(a.collection) - tier(b.collection) ||
      (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0) ||
      a.slug.localeCompare(b.slug)
    );

  console.info(
    `${queue.length} items lack details; fetching up to ${episodeBudget}.`,
  );
  let scraped = 0;
  for (const episode of queue.slice(0, episodeBudget)) {
    const url = `${BASE}/videos/${episode.slug}`;
    const page = await politeFetch(url, state);
    if (!page.ok) {
      console.warn(`  skipping ${episode.slug}: HTTP ${page.status}`);
      await page.body?.cancel();
      continue;
    }
    const details = parseEpisodePage(await page.text());
    episode.title = mapOptional(
      details.title,
      (t) => stripCollectionSuffix(t, collectionTitles),
    ) ?? episode.title;
    episode.seasonNumber = details.seasonNumber ?? episode.seasonNumber;
    episode.episodeNumber = details.episodeNumber ?? episode.episodeNumber;
    episode.releaseDate = details.releaseDate ?? episode.releaseDate;
    episode.url = details.url ?? episode.url;
    episode.showTitle = details.showTitle ?? episode.showTitle;
    episode.showSlug = details.showSlug ?? episode.showSlug;
    episode.description = details.description ?? episode.description;
    episode.tags = details.tags ?? episode.tags;
    episode.itemId = details.itemId ?? episode.itemId;
    episode.collectionId = details.collectionId ?? episode.collectionId;
    episode.upNextIds = details.upNextIds ?? episode.upNextIds;
    if (episode.collections.length === 0) {
      episode.collection = homeCollection(episode, episodes);
      if (episode.collection !== UNFILED) {
        episode.collections = [episode.collection];
      }
    }
    episode.scrapedAt = new Date();
    scraped += 1;
    if (!details.releaseDate) {
      console.warn(`  no release date on ${episode.slug}`);
    }
    console.info(
      `  ${scraped}/${Math.min(budget, queue.length)} ${episode.slug}: ` +
        `${details.releaseDate ?? "?"}`,
    );
  }

  const remaining =
    episodes.filter((e) => (!e.scrapedAt || !e.url) && !e.removedBefore).length;
  console.info(
    `Done: ${scraped} scraped this run, ${remaining} remaining.`,
  );
  if (only) {
    return;
  }

  // -- upcoming pass: what the active shows say is on its way --

  // Last, and outside the budget, which exists to spread a backlog out. These
  // pages change, so they are read every run, and there are about a dozen.
  const shows = showsToRead(
    episodes,
    collections,
    upcoming,
    sitemapSeasons(sitemap),
    now,
  );
  console.info(`Reading ${shows.length} show pages for what is coming.`);
  const stillComing = new Set<number>();
  const totals = { announced: 0, revised: 0, withdrawn: 0 };
  for (const show of shows) {
    const cards = await seasonCards(show, state);
    if (!cards) {
      continue;
    }
    for (const card of cards) {
      if (card.badge) {
        stillComing.add(card.itemId);
      }
      // Which collection holds what, which the sitemap stopped saying. The
      // record's home is left alone: it is settled when its page is read.
      const episode = episodes.find((e) => e.slug === card.slug);
      if (episode && card.seasonNumber !== undefined) {
        const collection = `${show}-season-${card.seasonNumber}`;
        if (!episode.collections.includes(collection)) {
          episode.collections = [...episode.collections, collection].sort();
        }
      }
    }
    const counts = recordUpcoming(upcoming, show, cards, now);
    totals.announced += counts.announced;
    totals.revised += counts.revised;
    totals.withdrawn += counts.withdrawn;
  }
  const released = markReleased(upcoming, episodes, stillComing, now);
  console.info(
    `Upcoming: ${totals.announced} newly announced, ${totals.revised} ` +
      `revised, ${released} now out, ${totals.withdrawn} withdrawn.`,
  );
  for (
    const item of upcoming
      .filter((u) => !u.releasedBefore && !u.withdrawnBefore)
      .sort((a, b) =>
        (a.releaseDate ?? "~").localeCompare(b.releaseDate ?? "~")
      )
  ) {
    const late = item.releaseDate && item.releaseDate < pacificDate(now)
      ? " (overdue)"
      : "";
    console.info(
      `  ${item.releaseDate ?? item.badge}${late}  ${item.showSlug}  ` +
        `${item.episodeNumber ? `${item.episodeNumber}. ` : ""}${item.title}`,
    );
  }
}
