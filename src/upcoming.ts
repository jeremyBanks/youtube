import { decodeEntities } from "./common.ts";
import type { DropoutCollection, DropoutEpisode } from "./storage.ts";
import type { DropoutUpcoming } from "./storage.ts";

/**
 * What a show page on watch.dropout.tv says about episodes that are not out
 * yet. Since December 2026 the season grid lists them ahead of release, with
 * their title and synopsis and a "Coming Jan 7" badge. The sitemap does not,
 * so the show page is the only place they can be seen.
 */

/** How recently a show must have released something for its page to be read. */
export const ACTIVE_DAYS = 90;

/** One item in a season grid. */
export type SeasonCard = {
  slug: string;
  itemId: number;
  /** the show and season its own link names, when it names them */
  showSlug?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  title?: string;
  description?: string;
  duration?: number;
  /** the badge over an unreleased item, verbatim: "Coming Jan 7" */
  badge?: string;
};

const plain = (html: string) =>
  decodeEntities(
    html.replace(/<\/p>\s*<p[^>]*>|<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, ""),
  ).replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim();

/** "17:35" or "1:02:03", as seconds. */
const seconds = (clock: string) =>
  clock.split(":").reduce((total, part) => total * 60 + Number(part), 0);

/** Every item in a page's season grid, in the order the page shows them. */
export function parseSeasonCards(html: string): Array<SeasonCard> {
  const cards: Array<SeasonCard> = [];
  for (
    const [card] of html.matchAll(
      /<li[^>]*js-collection-item[\s\S]*?<\/li>/g,
    )
  ) {
    const link = card.match(
      /href="https:\/\/watch\.dropout\.tv(?:\/([a-z0-9-]+)(?:\/season:(\d+))?)?\/videos\/([a-z0-9-]+)"/,
    );
    const itemId = card.match(/data-item-id="(\d+)"/) ??
      card.match(/collection-item-(\d+)/);
    if (!link || !itemId) continue;
    const pick = (pattern: RegExp) => {
      const found = card.match(pattern)?.[1];
      return found === undefined ? undefined : plain(found) || undefined;
    };
    const episode = pick(/media-episode['"]>([^<]*)</)?.match(/(\d+)/);
    const clock = pick(/duration-container[^>]*>\s*([\d:]+)\s*</);
    cards.push({
      slug: link[3],
      itemId: Number(itemId[1]),
      showSlug: link[1],
      seasonNumber: link[2] ? Number(link[2]) : undefined,
      episodeNumber: episode ? Number(episode[1]) : undefined,
      title: pick(/<strong title="([^"]*)"/),
      description: pick(
        /id="collection-tooltip-\d+"[\s\S]*?<div class="transparent padding-top-medium">([\s\S]*?)<\/div>/,
      ),
      duration: clock ? seconds(clock) : undefined,
      badge: pick(/coming-soon-badge-text"\s*>([\s\S]*?)<\/span>/),
    });
  }
  return cards;
}

/** The page number the grid's "Show More" link leads to, if it has one. */
export function nextPage(html: string): number | undefined {
  const link = html.match(/<a data-load-more[\s\S]*?href="([^"]+)"/);
  const page = link?.[1].match(/[?&;]page=(\d+)/);
  return page ? Number(page[1]) : undefined;
}

/** Today's date where Dropout is, which is how it writes its own. */
export const pacificDate = (now: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" })
    .format(now);

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/**
 * The day a badge names. It gives no year, so this takes the one that puts
 * the date nearest ahead of today, allowing a week behind for a badge that
 * outlives its day. Undefined for wording that names no date, in which case
 * the badge itself is all there is.
 */
export function comingDate(
  badge: string | undefined,
  now: Date,
): string | undefined {
  const match = badge?.match(/\b([A-Za-z]{3})[a-z]*\.? (\d{1,2})\b/);
  const month = MONTHS.indexOf(match?.[1].toLowerCase() ?? "");
  if (!match || month === -1) return undefined;
  const weekAgo = pacificDate(new Date(now.getTime() - 7 * 86_400_000));
  const year = Number(weekAgo.slice(0, 4));
  const day = `${String(month + 1).padStart(2, "0")}-${
    match[2].padStart(2, "0")
  }`;
  return `${year}-${day}` >= weekAgo ? `${year}-${day}` : `${year + 1}-${day}`;
}

/**
 * The newest season the sitemap names for each show that has seasons, from
 * its `/{show}/season:{n}` pages.
 */
export function sitemapSeasons(xml: string): Map<string, number> {
  const seasons = new Map<string, number>();
  for (
    const [, show, season] of xml.matchAll(
      /<loc>https:\/\/watch\.dropout\.tv\/([a-z0-9-]+)\/season:(\d+)<\/loc>/g,
    )
  ) {
    seasons.set(show, Math.max(seasons.get(show) ?? 0, Number(season)));
  }
  return seasons;
}

/**
 * The shows whose pages are worth reading for unreleased episodes: those that
 * released something lately, those with an announcement outstanding, those
 * the sitemap has only just started listing, and those it lists a season of
 * that we hold nothing from. The last two are how a new show, a new campaign
 * and a returning one are noticed before their first episode.
 */
export function showsToRead(
  episodes: Array<DropoutEpisode>,
  collections: Array<DropoutCollection>,
  upcoming: Array<DropoutUpcoming>,
  seasons: Map<string, number>,
  now: Date,
): Array<string> {
  const horizon = new Date(now.getTime() - ACTIVE_DAYS * 86_400_000);
  const since = horizon.toISOString().slice(0, 10);
  const shows = new Set<string>();
  const held = new Map<string, number>();
  for (const episode of episodes) {
    for (const collection of episode.collections) {
      const match = collection.match(/^(.*)-season-(\d+)$/);
      if (!match) continue;
      held.set(match[1], Math.max(held.get(match[1]) ?? 0, Number(match[2])));
    }
    const home = episode.collection.match(/^(.*)-season-\d+$/);
    if (
      home && !episode.removedBefore && (episode.releaseDate ?? "") >= since
    ) {
      shows.add(home[1]);
    }
  }
  for (const [show, season] of seasons) {
    if (season > (held.get(show) ?? 0)) shows.add(show);
  }
  for (const collection of collections) {
    if (!collection.removedBefore && collection.firstSeen >= horizon) {
      shows.add(collection.slug);
    }
  }
  for (const item of upcoming) {
    if (!item.releasedBefore && !item.withdrawnBefore) shows.add(item.showSlug);
  }
  // Only pages with a season grid. A show the sitemap lists without one is a
  // single film, or a list such as `featured`, and announces nothing.
  return [...shows].filter((show) => seasons.has(show)).sort();
}

/** The parts of an announcement Dropout may reword before release. */
const REVISABLE = ["title", "description", "releaseDate"] as const;

/**
 * Records what one show's page says is coming, having read all of it.
 *
 * An announcement is kept for good, as it was first made: a synopsis reworded
 * or a date moved leaves the old wording in `former`. One that disappears
 * from the page without ever coming out is marked `withdrawnBefore`, not
 * dropped. Matching is by Dropout's numeric id, since a slug follows the
 * title and can change with it.
 */
export function recordUpcoming(
  upcoming: Array<DropoutUpcoming>,
  show: string,
  cards: Array<SeasonCard>,
  now: Date,
): { announced: number; revised: number; withdrawn: number } {
  const counts = { announced: 0, revised: 0, withdrawn: 0 };
  for (const card of cards) {
    if (!card.badge) continue;
    const seen = {
      title: card.title,
      description: card.description,
      releaseDate: comingDate(card.badge, now),
    };
    const known = upcoming.find((u) => u.itemId === card.itemId);
    if (!known) {
      upcoming.push({
        itemId: card.itemId,
        slug: card.slug,
        showSlug: show,
        seasonNumber: card.seasonNumber,
        episodeNumber: card.episodeNumber,
        ...seen,
        duration: card.duration,
        badge: card.badge,
        firstSeen: now,
      });
      counts.announced += 1;
      continue;
    }
    // A field the page stops giving is not a revision, and is kept.
    const changed = REVISABLE.filter((key) =>
      seen[key] !== undefined && known[key] !== undefined &&
      seen[key] !== known[key]
    );
    if (changed.length) {
      known.former = [...(known.former ?? []), {
        ...Object.fromEntries(changed.map((key) => [key, known[key]])),
        replacedBefore: now,
      }];
      counts.revised += 1;
    }
    known.slug = card.slug;
    known.title = seen.title ?? known.title;
    known.description = seen.description ?? known.description;
    known.releaseDate = seen.releaseDate ?? known.releaseDate;
    known.episodeNumber = card.episodeNumber ?? known.episodeNumber;
    known.duration = card.duration ?? known.duration;
    known.badge = card.badge;
    known.withdrawnBefore = undefined;
  }
  const listed = new Set(cards.map((card) => card.itemId));
  for (const item of upcoming) {
    if (
      item.showSlug === show && !item.releasedBefore &&
      !item.withdrawnBefore && !listed.has(item.itemId)
    ) {
      item.withdrawnBefore = now;
      counts.withdrawn += 1;
    }
  }
  return counts;
}

/**
 * Marks the announcements that have come out: their page is in the sitemap
 * and no badge says otherwise.
 */
export function markReleased(
  upcoming: Array<DropoutUpcoming>,
  episodes: Array<DropoutEpisode>,
  stillComing: Set<number>,
  now: Date,
): number {
  const slugs = new Set<string>();
  const ids = new Set<number>();
  for (const episode of episodes) {
    if (episode.removedBefore) continue;
    slugs.add(episode.slug);
    if (episode.itemId !== undefined) ids.add(episode.itemId);
  }
  let released = 0;
  for (const item of upcoming) {
    if (item.releasedBefore || stillComing.has(item.itemId)) continue;
    if (ids.has(item.itemId) || slugs.has(item.slug)) {
      item.releasedBefore = now;
      released += 1;
    }
  }
  return released;
}
