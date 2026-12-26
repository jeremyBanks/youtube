Deno.permissions.request({ name: "read", path: "xxx://///example///\\" });

import {
  MissingCredentials,
  missingCredentialsMessage,
  oauthClientUrl,
  project,
  requireCredentials,
} from "./src/credentials.ts";

// The yaml storage suppresses Deno's default crash on an unhandled rejection so
// that in-memory data still reaches disk instead of being lost. That suppression
// used to swallow the failure as well: a run that aborted partway still exited
// 0, so an aborted publish looked exactly like a successful one. This asserts
// the process still reports failure, and that the flush to disk still happens.
Deno.test("an aborted run flushes storage and still exits non-zero", async () => {
  const repo = new URL(".", import.meta.url);
  const dir = await Deno.makeTempDir();
  try {
    const out = `${dir}/out.yaml`;
    const script = `${dir}/abort.ts`;
    await Deno.writeTextFile(
      script,
      [
        `import { z } from "zod";`,
        `import * as yaml from "${new URL("src/yaml.ts", repo).href}";`,
        `const rows = await yaml.open(${
          JSON.stringify(out)
        }, z.object({ a: z.number() }));`,
        `rows.push({ a: 1 });`,
        `throw new Error("simulated mid-run failure");`,
      ].join("\n"),
    );

    const { code } = await new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "--quiet",
        "--config",
        new URL("deno.jsonc", repo).pathname,
        "--allow-read",
        "--allow-write",
        "--allow-env",
        script,
      ],
      stdout: "null",
      stderr: "null",
    }).output();

    if (code !== 1) {
      throw new Error(`expected exit code 1 from an aborted run, got ${code}`);
    }

    // The whole point of suppressing the crash is that the data survives.
    const written = await Deno.readTextFile(out);
    if (!written.includes("a:")) {
      throw new Error(`storage was not flushed before exit, got: ${written}`);
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// The Dropout sitemap and episode-page parsers, against captured fixtures.
// The suite must stay offline, so these are literal excerpts of real pages.
import { entryFrom, mergeEntries } from "./src/bin/playlists.ts";
import {
  canonicalCollection,
  homeCollection,
  newArrivals,
  parseCollectionPage,
  parseEpisodePage,
  parseSitemap,
  parseSitemapCollections,
  stripCollectionSuffix,
} from "./src/bin/dropout.ts";

Deno.test("parseSitemap groups collections by slug and keeps lastmod", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://watch.dropout.tv/browse</loc><lastmod>2015-11-10</lastmod></url>
<url>
  <loc>https://watch.dropout.tv/dimension-20-gladlands-season-1/videos/welcome-to-the-wastes</loc>
  <lastmod>2026-01-08</lastmod>
</url>
<url>
  <loc>https://watch.dropout.tv/dip-your-toe-in/videos/welcome-to-the-wastes</loc>
</url>
<url>
  <loc>https://watch.dropout.tv/game-changer/videos/sam-says</loc>
  <lastmod>2021-11-01</lastmod>
</url>
</urlset>`;
  const items = parseSitemap(xml);
  if (items.size !== 2) throw new Error(`expected 2 items, got ${items.size}`);
  const wastes = items.get("welcome-to-the-wastes")!;
  if (
    wastes.collections.join(",") !==
      "dimension-20-gladlands-season-1,dip-your-toe-in"
  ) {
    throw new Error(`collections: ${wastes.collections}`);
  }
  if (wastes.lastmod?.toISOString().slice(0, 10) !== "2026-01-08") {
    throw new Error(`lastmod: ${wastes.lastmod}`);
  }
});

Deno.test("parseSitemap reads the season-qualified form the site moved to", () => {
  const xml = `<urlset>
<url><loc>https://watch.dropout.tv/adventuring-academy/season:1/videos/leveling-up</loc></url>
<url><loc>https://watch.dropout.tv/adventuring-academy-season-1/videos/leveling-up</loc></url>
<url><loc>https://watch.dropout.tv/adventuring-academy/season:2/videos/other</loc></url>
</urlset>`;
  const items = parseSitemap(xml);
  if (items.size !== 2) throw new Error(`expected 2 items, got ${items.size}`);
  const got = items.get("leveling-up")!.collections.join(",");
  if (got !== "adventuring-academy-season-1") {
    throw new Error(`collections: ${got}`);
  }
});

Deno.test("a sitemap that files nothing still lists items and collections", () => {
  const xml = `<urlset>
<url><loc>https://watch.dropout.tv/</loc></url>
<url><loc>https://watch.dropout.tv/browse</loc></url>
<url><loc>https://watch.dropout.tv/checkout/subscribe</loc></url>
<url><loc>https://watch.dropout.tv/videos/leveling-up</loc><lastmod>2026-12-24</lastmod></url>
<url><loc>https://watch.dropout.tv/mp3/season:1</loc></url>
<url><loc>https://watch.dropout.tv/mp3/season:2</loc></url>
<url><loc>https://watch.dropout.tv/featured</loc></url>
</urlset>`;
  const items = parseSitemap(xml);
  const item = items.get("leveling-up");
  if (items.size !== 1 || !item || item.collections.length || !item.lastmod) {
    throw new Error(JSON.stringify([...items]));
  }
  const collections = [...parseSitemapCollections(xml)].join(",");
  if (collections !== "mp3,featured") throw new Error(collections);
});

Deno.test("homeCollection files an episode beside its season's others", () => {
  const known = [{ collection: "make-some-noise-season-5", collectionId: 7 }];
  const renamed = { showSlug: "noise-boys", seasonNumber: 5 };
  const got = [
    homeCollection({ ...renamed, collectionId: 7 }, known),
    homeCollection({ ...renamed, collectionId: 8 }, known),
    homeCollection({}, known),
  ].join(",");
  if (got !== "make-some-noise-season-5,noise-boys-season-5,unfiled") {
    throw new Error(got);
  }
});

Deno.test("canonicalCollection prefers per-season over aggregates", () => {
  const got = canonicalCollection([
    "dimension-20-the-complete-series-season-28",
    "dimension-20-gladlands-the-complete-experience",
    "dip-your-toe-in",
    "dimension-20-gladlands-season-1",
  ]);
  if (got !== "dimension-20-gladlands-season-1") throw new Error(got);
  const bare = canonicalCollection(["game-changer", "dip-your-toe-in"]);
  if (bare !== "game-changer") throw new Error(bare);
});

Deno.test("parseEpisodePage extracts date, numbering, and title", () => {
  const html =
    `<meta property="og:title" content="Welcome to the Wastes - Season 1 - Dropout">
<a href=".../season:1">Season 1, Episode 1</a> &bull;
<a class="meta-data-link" data-similar-items-site="36348"
   data-meta-field-name="release_dates" data-meta-field-value="2026-01-07">07-Jan-2026</a>`;
  const got = parseEpisodePage(html);
  if (got.title !== "Welcome to the Wastes") throw new Error(got.title);
  if (got.seasonNumber !== 1 || got.episodeNumber !== 1) {
    throw new Error(`${got.seasonNumber}/${got.episodeNumber}`);
  }
  if (got.releaseDate !== "2026-01-07") {
    throw new Error(String(got.releaseDate));
  }
});

Deno.test("normalizeTitle strips numbering, punctuation, and case", async () => {
  const { normalizeTitle } = await import("./src/common.ts");
  if (normalizeTitle("101. The Beginning Begins") !== "the beginning begins") {
    throw new Error(normalizeTitle("101. The Beginning Begins"));
  }
  if (normalizeTitle("7a. Piss & Vinegar!") !== "piss and vinegar") {
    throw new Error(normalizeTitle("7a. Piss & Vinegar!"));
  }
  if (
    normalizeTitle("Don't Say It...") !== normalizeTitle("don t say it")
  ) {
    throw new Error("apostrophe/ellipsis normalization diverged");
  }
});

Deno.test("parseEpisodePage decodes entities and strips season decoration", () => {
  const ap = parseEpisodePage(
    `<meta property="og:title" content="A Bouquet of Teeth - Season 22: All About &quot;Gladlands&quot; - Dropout">`,
  );
  if (ap.title !== "A Bouquet of Teeth") throw new Error(ap.title);
  const amp = parseEpisodePage(
    `<meta property="og:title" content="Fireside Chat with Brennan &amp; Friends (Part 1) - Season 2 - Dropout">`,
  );
  if (amp.title !== "Fireside Chat with Brennan & Friends (Part 1)") {
    throw new Error(amp.title);
  }
  const apos = parseEpisodePage(
    `<meta property="og:title" content="Boys&#39; Night! (Roll20Con) - Dropout">`,
  );
  if (apos.title !== "Boys' Night! (Roll20Con)") throw new Error(apos.title);
});

Deno.test("parseCollectionPage pairs grid ids with slugs in order", () => {
  const html =
    `<meta property="og:title" content="Dimension 20: Mice &amp; Murder - Dropout">
<meta property="og:description" content="A deadly mystery.">
<a href="/mice-murder/season:1">Season 1</a>
<li class="js-collection-item collection-item-1443748" data-item-id="1443748">
  <a href="https://watch.dropout.tv/mice-murder/season:1/videos/it-was-a-dark-and-stormy-night">
<li class="js-collection-item collection-item-1422414" data-item-id="1422414">
  <a href="https://watch.dropout.tv/mice-murder/season:1/videos/a-scandal-in-britannia">`;
  const got = parseCollectionPage(html);
  if (got.title !== "Dimension 20: Mice & Murder") throw new Error(got.title);
  if (got.episodes?.[1] !== "a-scandal-in-britannia") {
    throw new Error(String(got.episodes));
  }
  if (got.itemIds?.[1] !== 1422414) throw new Error(String(got.itemIds));
  if (got.seasons?.[0] !== 1) throw new Error(String(got.seasons));
});

Deno.test("parseEpisodePage takes its own id from window.Page, not the embed", () => {
  const html =
    `<div data-trailer-url="https://embed.vhx.tv/videos/1415566"></div>
<script> window.Page = {"PROPERTIES":{"VIDEO_ID":1443748,"COLLECTION_ID":280925,
"CANONICAL_COLLECTION":{"id":280925,"parent":{"id":278430,"name":"Dimension 20: Mice \\u0026 Murder"}}}}; </script>
<a data-meta-field-name="tags" data-meta-field-value="tabletop rpg">tabletop rpg</a>
<li data-item-id="1422414">`;
  const got = parseEpisodePage(html);
  if (got.itemId !== 1443748) throw new Error(String(got.itemId));
  if (got.collectionId !== 280925) throw new Error(String(got.collectionId));
  if (got.showTitle !== "Dimension 20: Mice & Murder") {
    throw new Error(String(got.showTitle));
  }
  if (got.tags?.[0] !== "tabletop rpg") throw new Error(String(got.tags));
  if (got.upNextIds?.[0] !== 1422414) throw new Error(String(got.upNextIds));
});

Deno.test("newArrivals ignores the bootstrap batch, flags later ones", () => {
  const bootstrap = new Date("2026-08-31T02:00:00Z");
  const later = new Date("2026-09-07T02:00:00Z");
  const records = [
    { slug: "old-a", firstSeen: bootstrap },
    { slug: "old-b", firstSeen: bootstrap },
    { slug: "new-one", firstSeen: later },
  ];
  const isNew = newArrivals(records);
  if (isNew(records[0]) || isNew(records[1])) {
    throw new Error("bootstrap records must not count as new");
  }
  if (!isNew(records[2])) throw new Error("later record must count as new");
  // On a first run everything shares one timestamp, so nothing is "new"
  // and the ordering must fall through to the usual priorities.
  const firstRun = newArrivals(records.slice(0, 2));
  if (firstRun(records[0]) || firstRun(records[1])) {
    throw new Error("a uniform batch must yield no new arrivals");
  }
});

Deno.test("stripCollectionSuffix removes a trailing collection name", () => {
  const names = new Set([
    "Hank Green: Pissing Out Cancer",
    "Dimension 20 Live: Quangle Quest",
  ]);
  const hank = stripCollectionSuffix(
    "Get Your Act Together with Hank Green - Hank Green: Pissing Out Cancer",
    names,
  );
  if (hank !== "Get Your Act Together with Hank Green") throw new Error(hank);
  // Both halves can be the same, and the title must survive rather than empty.
  const same = stripCollectionSuffix(
    "Dimension 20 Live: Quangle Quest - Dimension 20 Live: Quangle Quest",
    names,
  );
  if (same !== "Dimension 20 Live: Quangle Quest") throw new Error(same);
  // A title that merely contains a dash is left alone.
  const plain = stripCollectionSuffix("A Dash - Of Something", names);
  if (plain !== "A Dash - Of Something") throw new Error(plain);
});

Deno.test("entryFrom records everything the entry reports", () => {
  const base = {
    contentDetails: {
      videoId: "abcdefghijk",
      videoPublishedAt: "2026-01-02T03:04:05Z",
    },
    snippet: {
      publishedAt: "2026-02-03T04:05:06Z",
      position: 3,
      title: "An Episode",
      description: "What happens in it.",
      videoOwnerChannelId: "UCsame",
      videoOwnerChannelTitle: "Dropout",
    },
    status: { privacyStatus: "public" },
  };
  const entry = entryFrom(base)!;
  if (entry.videoId !== "abcdefghijk") throw new Error(entry.videoId);
  if (entry.position !== 3) throw new Error(String(entry.position));
  if (entry.privacyStatus !== "public") throw new Error("privacy lost");
  // Nothing is withheld for duplicating what videos.yaml may hold: the
  // owner is recorded even when it is the playlist's own channel.
  if (entry.ownerChannelId !== "UCsame") throw new Error("owner dropped");
  if (entry.title !== "An Episode") throw new Error("title dropped");
  if (entry.description !== "What happens in it.") {
    throw new Error("description dropped");
  }
  if (entry.videoPublishedAt?.getUTCFullYear() !== 2026) {
    throw new Error("videoPublishedAt lost");
  }

  // Blank fields are omitted rather than stored empty.
  const bare = entryFrom({
    contentDetails: { videoId: "abcdefghijk" },
    snippet: { publishedAt: "2026-02-03T04:05:06Z", position: 0, title: " " },
  })!;
  if (bare.title !== undefined) throw new Error("stored a blank title");
  if (bare.description !== undefined) throw new Error("stored a blank desc");

  // An unlisted video never reaches a channel's uploads, so this entry is
  // the only record of it obtainable; a private one keeps its placeholder
  // for the same reason.
  const unlisted = entryFrom({
    ...base,
    status: { privacyStatus: "unlisted" },
  })!;
  if (unlisted.title !== "An Episode") throw new Error("unlisted title lost");
  const priv = entryFrom({
    ...base,
    snippet: { ...base.snippet, title: "Private video" },
    status: { privacyStatus: "private" },
  })!;
  if (priv.title !== "Private video") throw new Error("placeholder dropped");

  // An entry naming no video is not a record at all.
  if (entryFrom({ snippet: { publishedAt: "x" } })) {
    throw new Error("accepted an entry with no video");
  }
});

Deno.test("mergeEntries leaves departed entries where they were", () => {
  const now = new Date("2026-09-01T00:00:00Z");
  const at = (videoId: string, position: number) => ({
    videoId,
    position,
    addedAt: now,
  });
  // a, b, c, d in order; b and d then leave.
  const stored = [
    at("aaaaaaaaaaa", 0),
    at("bbbbbbbbbbb", 1),
    at("ccccccccccc", 2),
    at("ddddddddddd", 3),
  ];
  const observed = [at("ccccccccccc", 1), at("aaaaaaaaaaa", 0)];
  const merged = mergeEntries(stored, observed, now);
  // b stays behind a, d stays behind c, rather than both being swept to
  // the end.
  if (
    merged.map((e) => e.videoId[0]).join("") !== "abcd"
  ) {
    throw new Error(merged.map((e) => e.videoId[0]).join(""));
  }
  if (merged[0].removedBefore || merged[2].removedBefore) {
    throw new Error("a living entry was marked as gone");
  }
  if (merged[1].removedBefore?.getTime() !== now.getTime()) {
    throw new Error("departed entry not marked");
  }
  // Its recorded position describes where it was, and is not renumbered.
  if (merged[1].position !== 1) throw new Error(String(merged[1].position));

  // A later pass must not move an existing mark forward.
  const later = new Date("2026-10-01T00:00:00Z");
  const again = mergeEntries(merged, observed, later);
  if (again[1].removedBefore?.getTime() !== now.getTime()) {
    throw new Error("removal date was overwritten");
  }

  // An entry that led the playlist and then left stays at the front.
  const front = mergeEntries(
    [at("zzzzzzzzzzz", 0), at("aaaaaaaaaaa", 1)],
    [at("aaaaaaaaaaa", 0)],
    now,
  );
  if (front[0].videoId !== "zzzzzzzzzzz") {
    throw new Error(front.map((e) => e.videoId).join(","));
  }
});

Deno.test("mergeEntries remembers a video that has gone private", () => {
  const now = new Date("2026-12-26T00:00:00Z");
  const held = {
    videoId: "aaaaaaaaaaa",
    position: 0,
    addedAt: now,
    videoPublishedAt: now,
    ownerChannelTitle: "Dropout",
    title: "Johnny Cupid",
    description: "Looking for a comeback.",
  };
  const gone = {
    videoId: "aaaaaaaaaaa",
    position: 4,
    addedAt: now,
    privacyStatus: "private",
    title: "Private video",
    description: "This video is private.",
  };
  const [entry] = mergeEntries([held], [gone], now);
  if (
    entry.title !== held.title || entry.description !== held.description ||
    entry.ownerChannelTitle !== "Dropout" || !entry.videoPublishedAt
  ) {
    throw new Error(JSON.stringify(entry));
  }
  // What was observed about it now still wins.
  if (entry.privacyStatus !== "private" || entry.position !== 4) {
    throw new Error("observation lost");
  }
  // Never having known the title, the placeholder is what there is; and a
  // video made public again takes its real one.
  const [unknown] = mergeEntries([gone], [gone], now);
  if (unknown.title !== "Private video") throw new Error(unknown.title);
  const [back] = mergeEntries([gone], [held], now);
  if (back.title !== held.title) throw new Error(back.title);
});

// Unreleased episodes, against trimmed excerpts of real show pages.
import {
  comingDate,
  markReleased,
  nextPage,
  parseSeasonCards,
  recordUpcoming,
  showsToRead,
  sitemapSeasons,
} from "./src/upcoming.ts";
import type {
  DropoutCollection,
  DropoutEpisode,
  DropoutUpcoming,
} from "./src/storage.ts";

const RELEASED_CARD = `
<li class="js-collection-item
    collection-item-4327178 item-type-video"
    data-item-id="4327178" data-item-type="video">
  <a href="https://watch.dropout.tv/very-important-people/season:4/videos/purple-and-the-green" class="browse-item-link">
    <div class="duration-container
      is-locked
      "
    >
      26:14
    </div>
  </a>
  <strong title="Purple and the Green">Purple and the Green</strong>
  <span class='media-identifier media-episode'>Episode 2</span>
</li>`;
const UPCOMING_CARD = `
<li class="js-collection-item
    collection-item-4327185 item-type-video"
    data-item-id="4327185" data-item-type="video">
  <a href="https://watch.dropout.tv/very-important-people/season:4/videos/the-specter-of-the-studio" class="browse-item-link">
    <span
      style="background-color: #FFFFFF"
      data-testid="coming-soon-badge-text"
    >
      Coming Jan 7
    </span>
    <div class="duration-container
      is-locked
      "
    >
      17:35
    </div>
  </a>
  <strong title="The Specter of the Studio">
    The Specter of the Studio
  </strong>
  <span class='media-identifier media-episode'>Episode 3</span>
  <div
       class="tooltip background-white" id="collection-tooltip-4327185">
    <h4 class="transparent"><span class='media-identifier media-episode'>Episode 3</span> </h4>
    <div class="transparent padding-top-medium">
      <p>The Specter (Lou Wilson) proves the studio houses more than dusty equipment &amp; props.</p>
    </div>
  </div>
</li>`;

Deno.test("parseSeasonCards tells an announced episode from a released one", () => {
  const cards = parseSeasonCards(`<ul>${RELEASED_CARD}${UPCOMING_CARD}</ul>`);
  if (cards.length !== 2) throw new Error(String(cards.length));
  if (cards[0].badge !== undefined || cards[0].duration !== 1574) {
    throw new Error(JSON.stringify(cards[0]));
  }
  const got = JSON.stringify(cards[1]);
  const want = JSON.stringify({
    slug: "the-specter-of-the-studio",
    itemId: 4327185,
    showSlug: "very-important-people",
    seasonNumber: 4,
    episodeNumber: 3,
    title: "The Specter of the Studio",
    description:
      "The Specter (Lou Wilson) proves the studio houses more than dusty equipment & props.",
    duration: 1055,
    badge: "Coming Jan 7",
  });
  if (got !== want) throw new Error(got);

  // The last item of a long season is past the first page, so an unfollowed
  // "Show More" hides precisely what this looks for.
  const more = `<a data-load-more=""
     data-load-more-target="js-load-more-items-container"
     href="/smartypants?html=1&amp;page=2">Show More</a>`;
  if (nextPage(more) !== 2) throw new Error(String(nextPage(more)));
  if (nextPage(UPCOMING_CARD) !== undefined) throw new Error("no more pages");
});

Deno.test("comingDate supplies the year the badge leaves out", () => {
  const on = (badge: string, now: string) =>
    comingDate(badge, new Date(`${now}T20:00:00Z`));
  const got = [
    on("Coming Dec 28", "2026-12-26"),
    on("Coming Jan 7", "2026-12-26"),
    // A badge can outlive its day, across New Year included.
    on("Coming Dec 28", "2026-12-30"),
    on("Coming Dec 31", "2027-01-02"),
    on("Coming Soon", "2026-12-26"),
  ].join();
  if (got !== "2026-12-28,2027-01-07,2026-12-28,2026-12-31,") {
    throw new Error(got);
  }
});

Deno.test("an announcement is kept through revision, release and withdrawal", () => {
  const day = (d: number) => new Date(Date.UTC(2026, 11, d, 20));
  const [card] = parseSeasonCards(UPCOMING_CARD);
  const show = "very-important-people";
  const upcoming: Array<DropoutUpcoming> = [];
  recordUpcoming(upcoming, show, [card], day(26));
  // Read again unchanged, it is the same announcement.
  recordUpcoming(upcoming, show, [card], day(27));
  if (upcoming.length !== 1 || upcoming[0].former) {
    throw new Error(JSON.stringify(upcoming));
  }
  // Moved and renamed, slug and all, it still is.
  recordUpcoming(
    upcoming,
    show,
    [{
      ...card,
      slug: "the-ghost",
      title: "The Ghost",
      badge: "Coming Jan 14",
    }],
    day(28),
  );
  const [item] = upcoming;
  if (
    upcoming.length !== 1 || item.releaseDate !== "2027-01-14" ||
    item.former?.[0].title !== "The Specter of the Studio" ||
    item.former[0].releaseDate !== "2027-01-07" ||
    "description" in item.former[0]
  ) {
    throw new Error(JSON.stringify(upcoming));
  }

  // In the sitemap but still badged is not out; without the badge it is.
  const episodes = [
    { slug: "the-ghost", collection: "x", collections: [], firstSeen: day(1) },
  ] as Array<DropoutEpisode>;
  markReleased(upcoming, episodes, new Set([item.itemId]), day(29));
  if (item.releasedBefore) throw new Error("released while still badged");
  markReleased(upcoming, episodes, new Set(), day(30));
  if (upcoming[0].releasedBefore?.getTime() !== day(30).getTime()) {
    throw new Error("not marked released");
  }
  // Released, its absence from a later page is not a withdrawal.
  recordUpcoming(upcoming, show, [], day(31));
  if (item.withdrawnBefore) throw new Error("released item withdrawn");

  // Gone without coming out, it is; and only by its own show's page.
  const pending: Array<DropoutUpcoming> = [];
  recordUpcoming(pending, show, [card], day(26));
  recordUpcoming(pending, "smartypants", [], day(27));
  if (pending[0].withdrawnBefore) throw new Error("wrong show withdrew it");
  recordUpcoming(pending, show, [], day(27));
  if (!pending[0].withdrawnBefore) throw new Error("not withdrawn");
});

Deno.test("showsToRead finds active, new and returning shows", () => {
  const now = new Date("2026-12-26T20:00:00Z");
  const episode = (collection: string, releaseDate: string) => ({
    slug: collection,
    collection,
    collections: [collection],
    releaseDate,
    firstSeen: now,
  });
  const old = new Date("2026-09-01T00:00:00Z");
  const seasons = sitemapSeasons(
    [
      "smartypants/season:3",
      "smartypants/season:1",
      "badman/season:1",
      "game-changer/season:9",
      "spam-likely/season:1",
    ].map((p) => `<loc>https://watch.dropout.tv/${p}</loc>`).join(""),
  );
  if (seasons.get("smartypants") !== 3) throw new Error("newest season");
  const got = showsToRead(
    [
      episode("smartypants-season-3", "2026-12-25"),
      episode("badman-season-1", "2015-01-01"),
      // Last released long ago, but the sitemap names a season we lack.
      episode("game-changer-season-8", "2025-12-01"),
      // A list, not a show: nothing to read for all that it is active.
      episode("featured", "2026-12-16"),
    ],
    [
      { slug: "spam-likely", firstSeen: now },
      { slug: "a-single-film", firstSeen: now },
      { slug: "badman", firstSeen: old },
    ] as Array<DropoutCollection>,
    [],
    seasons,
    now,
  ).join();
  if (got !== "game-changer,smartypants,spam-likely") throw new Error(got);
});

// Scheduling. Pure functions taking an explicit `now`, so the suite stays
// offline and never mocks the clock.
import {
  DAY_MS,
  durationMs,
  isDue,
  jitterFactor,
  SPREAD,
} from "./src/schedule.ts";

Deno.test("jitterFactor stays within the spread and is deterministic", () => {
  const at = new Date("2026-01-01T00:00:00Z");
  for (let i = 0; i < 2000; i += 1) {
    const f = jitterFactor(`key${i}`, at);
    if (f < 1 - SPREAD || f > 1 + SPREAD) {
      throw new Error(`factor ${f} outside +/-${SPREAD}`);
    }
  }
  if (jitterFactor("a", at) !== jitterFactor("a", at)) {
    throw new Error("same inputs must give the same factor");
  }
});

Deno.test("jitterFactor separates keys, and re-rolls per attempt", () => {
  const at = new Date("2026-01-01T00:00:00Z");
  const later = new Date("2026-02-01T00:00:00Z");
  if (jitterFactor("a", at) === jitterFactor("b", at)) {
    throw new Error("different keys must not share an offset");
  }
  if (jitterFactor("a", at) === jitterFactor("a", later)) {
    throw new Error("a later attempt must re-roll the offset");
  }
});

Deno.test("jitterFactor spreads a crowd rather than shifting it", () => {
  // Two draws averaged, so the distribution is triangular: most keys land
  // near the nominal interval. A flat histogram here would mean the two draws
  // are correlated and the average is really just one uniform.
  const at = new Date("2026-01-01T00:00:00Z");
  const bins = new Array(10).fill(0);
  const n = 4000;
  for (let i = 0; i < n; i += 1) {
    const f = jitterFactor(`key${i}`, at);
    bins[Math.min(9, Math.floor(((f - (1 - SPREAD)) / (2 * SPREAD)) * 10))] +=
      1;
  }
  const middle = bins[4] + bins[5];
  const edges = bins[0] + bins[9];
  if (middle <= edges * 2) {
    throw new Error(`not peaked in the middle: ${bins.join(" ")}`);
  }
});

Deno.test("isDue treats never-looked-at as overdue", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  if (!isDue("a", undefined, 28 * DAY_MS, now)) {
    throw new Error("no previous attempt must count as due");
  }
});

Deno.test("isDue holds inside the interval and fires well past it", () => {
  const at = new Date("2026-01-01T00:00:00Z");
  const interval = 28 * DAY_MS;
  if (isDue("a", at, interval, at)) {
    throw new Error("must not be due immediately after an attempt");
  }
  // Inside the jitter band either answer is legitimate; outside it is not.
  const early = new Date(+at + interval * (1 - SPREAD) - 1000);
  if (isDue("a", early, interval, early)) {
    throw new Error("must not be due before the shortest possible interval");
  }
  const late = new Date(+at + interval * (1 + SPREAD) + 1000);
  if (!isDue("a", at, interval, late)) {
    throw new Error("must be due past the longest possible interval");
  }
});

Deno.test("durationMs reads the ISO durations the config uses", () => {
  if (durationMs("P32D") !== 32 * DAY_MS) {
    throw new Error(String(durationMs("P32D")));
  }
  if (durationMs("PT8H") !== 8 * 3600_000) {
    throw new Error(String(durationMs("PT8H")));
  }
  if (durationMs("PT4M") !== 4 * 60_000) {
    throw new Error(String(durationMs("PT4M")));
  }
});

import { intervalFor } from "./src/bin/resolve.ts";

Deno.test("intervalFor picks the interval from the last verdict", () => {
  const days = (known: Parameters<typeof intervalFor>[0]) =>
    intervalFor(known) / DAY_MS;
  if (days(undefined) !== 21) throw new Error(String(days(undefined)));
  if (days({ absence: "deleted" }) !== 350) {
    throw new Error(String(days({ absence: "deleted" })));
  }
  if (days({ absence: "private" }) !== 42) {
    throw new Error(String(days({ absence: "private" })));
  }
  if (days({ privacyStatus: "unlisted" }) !== 28) {
    throw new Error(String(days({ privacyStatus: "unlisted" })));
  }
  if (days({ privacyStatus: "public" }) !== 21) {
    throw new Error(String(days({ privacyStatus: "public" })));
  }
  // A verdict outranks a stale privacyStatus from an earlier lookup.
  if (days({ privacyStatus: "public", absence: "deleted" }) !== 350) {
    throw new Error("absence must win over privacyStatus");
  }
});

import { embedSizeOf, observeVideo, videoDetails } from "./src/video.ts";
import type { Video } from "./src/storage.ts";

const EMBED = (w: number, h: number) =>
  `<iframe width="${w}" height="${h}" src="//www.youtube.com/embed/x"></iframe>`;

Deno.test("videoDetails omits every field at its default", () => {
  // An ordinary public 16:9 episode: nothing here is worth a line.
  const details = videoDetails({
    snippet: {
      publishedAt: "2019-11-20T18:30:01Z",
      liveBroadcastContent: "none",
    },
    contentDetails: {
      duration: "PT1M40S",
      licensedContent: true,
      contentRating: {},
    },
    status: { uploadStatus: "processed", embeddable: true, madeForKids: false },
    player: { embedHtml: EMBED(1280, 720) },
  });
  const written = Object.entries(details)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key)
    .sort();
  if (written.join() !== "duration,uploadedAt") {
    throw new Error(`expected only duration and uploadedAt, got ${written}`);
  }
  if (details.duration !== 100) throw new Error(String(details.duration));
});

Deno.test("videoDetails records each field only when it is not the default", () => {
  const details = videoDetails({
    snippet: {
      publishedAt: "2020-01-01T00:00:00Z",
      liveBroadcastContent: "upcoming",
    },
    contentDetails: {
      duration: "PT30S",
      licensedContent: false,
      contentRating: { ytRating: "ytAgeRestricted" },
      regionRestriction: { blocked: ["US", "CA"] },
    },
    status: { uploadStatus: "rejected", embeddable: false, madeForKids: true },
    player: { embedHtml: EMBED(405, 720) },
  });
  if (details.ageRestricted !== true) throw new Error("ageRestricted");
  if (details.embeddable !== false) throw new Error("embeddable");
  if (details.uploadStatus !== "rejected") throw new Error("uploadStatus");
  if (details.liveBroadcast !== "upcoming") throw new Error("liveBroadcast");
  if (details.madeForKids !== true) throw new Error("madeForKids");
  if (details.licensedContent !== false) throw new Error("licensedContent");
  if (details.embedSize !== "405x720") throw new Error("embedSize");
  if (details.regionsBlocked?.join() !== "US,CA") throw new Error("regions");
});

Deno.test("videoDetails yields nothing for a video the API would not serve", () => {
  for (const value of Object.values(videoDetails(undefined))) {
    if (value !== undefined) throw new Error(String(value));
  }
});

Deno.test("embedSizeOf reads the shape, and only 16:9 counts as default", () => {
  // 405x720 and 406x720 are both vertical Shorts, which is why the stored
  // value is the measurement rather than a `vertical` flag.
  if (embedSizeOf(EMBED(406, 720)) !== "406x720") throw new Error("406");
  if (embedSizeOf(EMBED(960, 720)) !== "960x720") throw new Error("4:3");
  if (embedSizeOf(undefined) !== undefined) throw new Error("absent");
  const short = videoDetails({ player: { embedHtml: EMBED(406, 720) } });
  if (short.embedSize !== "406x720") throw new Error(String(short.embedSize));
  const wide = videoDetails({ player: { embedHtml: EMBED(1280, 720) } });
  if (wide.embedSize !== undefined) throw new Error(String(wide.embedSize));
});

Deno.test("observeVideo dates a new video, and merges over a known one", () => {
  const scanned = (more: Partial<Video>): Video => ({
    videoId: "abcdefghijk",
    channelId: "UCaaaaaaaaaaaaaaaaaaaaaa",
    publishedAt: new Date("2026-12-01T00:00:00Z"),
    title: "Making Your DM Kiss Your Dice",
    duration: 61,
    ...more,
  });
  const first = new Date("2026-12-01T12:00:00Z");
  const later = new Date("2026-12-02T12:00:00Z");
  const videos: Array<Video> = [];
  observeVideo(videos, scanned({ membersOnly: true }), first);
  const video = videos[0];
  if (video.firstSeen !== first) throw new Error("firstSeen not set");

  // The case that matters: a scan re-seeing a video must not erase what
  // `resolve` concluded about it, nor when we first saw it.
  video.privacyStatus = "unlisted";
  observeVideo(videos, scanned({ membersOnly: undefined }), later);
  if (videos.length !== 1) throw new Error(String(videos.length));
  if (video.privacyStatus !== "unlisted") throw new Error("verdict erased");
  if (video.firstSeen !== first) throw new Error("firstSeen moved");
  if (video.membersOnly !== undefined) throw new Error("flag not cleared");
  if (video.formerTitles) throw new Error("an unchanged title was recorded");

  // A retitle keeps the title it replaces.
  const now = new Date("2026-12-03T12:00:00Z");
  observeVideo(videos, scanned({ title: "Bullying Your DM" }), now);
  if (video.title !== "Bullying Your DM") throw new Error(video.title);
  const [former] = videos[0].formerTitles ?? [];
  if (
    former?.title !== "Making Your DM Kiss Your Dice" ||
    former.replacedBefore !== now
  ) {
    throw new Error(JSON.stringify(video.formerTitles));
  }
});

// The playlist diff is not exported, so this exercises the same subsequence
// logic the real one uses: keep the largest already-ordered subset, move the
// rest. A copy of an algorithm is a thing that drifts, but the alternative is
// exporting internals of a module that opens an authenticated client on import.
function keepIndices(wanted: Array<number>): Array<number> {
  const keepable = wanted.map((w, i) => ({ w, i })).filter((x) => x.w >= 0);
  const tails: Array<number> = [];
  const previous: Array<number> = new Array(keepable.length).fill(-1);
  for (let i = 0; i < keepable.length; i += 1) {
    let low = 0, high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (keepable[tails[mid]].w < keepable[i].w) low = mid + 1;
      else high = mid;
    }
    previous[i] = low > 0 ? tails[low - 1] : -1;
    tails[low] = i;
  }
  const out: Array<number> = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0;) {
    out.push(keepable[i].i);
    i = previous[i];
  }
  return out.reverse();
}

Deno.test("a playlist already in order keeps every entry", () => {
  const keep = keepIndices([0, 1, 2, 3, 4]);
  if (keep.length !== 5) throw new Error(String(keep));
});

Deno.test("moving one entry to the end costs one move, not the whole tail", () => {
  // The Rick Perry case: live order is [trailer, moved, ...448 others], and the
  // moved entry now belongs near the end. The greedy scan kept `moved` and threw
  // away all 448; the subsequence keeps the 449 and moves the one.
  const n = 450;
  const wanted = [0, n - 1, ...Array.from({ length: n - 2 }, (_, i) => i + 1)];
  const keep = keepIndices(wanted);
  if (keep.length !== n - 1) {
    throw new Error(`kept ${keep.length}, expected ${n - 1}`);
  }
  if (keep.includes(1)) {
    throw new Error("should have moved the out-of-place one");
  }
});

Deno.test("entries not wanted at all are always removed", () => {
  const keep = keepIndices([0, -1, 1, -1, 2]);
  if (keep.join() !== "0,2,4") throw new Error(keep.join());
});

Deno.test("a fully reversed playlist keeps one entry", () => {
  const keep = keepIndices([4, 3, 2, 1, 0]);
  if (keep.length !== 1) throw new Error(String(keep));
});

// A missing credential used to surface as "attempted to unwrap falsey value
// (undefined)" and a stack trace, which says nothing about the console page
// that fixes it. These pin the parts of the replacement that are easy to break
// without noticing: that the link names the project, that asking for one
// credential does not lecture about the other two, and that every name asked
// for is actually reported as missing.
Deno.test("the advice links to the project's own credentials page", () => {
  const message = missingCredentialsMessage(["YOUTUBE_API_KEY"]);
  if (!message.includes(`?project=${project()}`)) {
    throw new Error("no project-scoped link:\n" + message);
  }
  if (!message.includes("YOUTUBE_API_KEY=...")) {
    throw new Error("does not say where to put it:\n" + message);
  }
});

Deno.test("the advice covers only the credentials that are missing", () => {
  const key = missingCredentialsMessage(["YOUTUBE_API_KEY"]);
  if (key.includes("YOUTUBE_CLIENT_SECRET")) {
    throw new Error("mentions OAuth when only the key is missing:\n" + key);
  }
  const oauth = missingCredentialsMessage([
    "YOUTUBE_CLIENT_ID",
    "YOUTUBE_CLIENT_SECRET",
  ]);
  if (!oauth.includes("--headless")) {
    throw new Error("does not say how to authorise:\n" + oauth);
  }
  if (oauth.split("YOUTUBE_API_KEY").length > 2) {
    throw new Error("dwells on the key that is already set:\n" + oauth);
  }
});

Deno.test("requireCredentials reports every absent name at once", () => {
  // Not the client id: that one resolves from builtIn now, which is what the
  // test below asserts. These two are the ones with no value in source.
  Deno.env.delete("YOUTUBE_API_KEY");
  Deno.env.delete("YOUTUBE_CLIENT_SECRET");
  try {
    requireCredentials("YOUTUBE_API_KEY", "YOUTUBE_CLIENT_SECRET");
  } catch (error) {
    if (!(error instanceof MissingCredentials)) throw error;
    if (error.missing.join() !== "YOUTUBE_API_KEY,YOUTUBE_CLIENT_SECRET") {
      throw new Error(error.missing.join());
    }
    return;
  }
  throw new Error("should have thrown");
});

// The point of builtIn: a credential that is in source is never asked for, so
// setting up a new machine is the secret and nothing else.
Deno.test("a built-in credential satisfies the requirement by itself", () => {
  Deno.env.delete("YOUTUBE_CLIENT_ID");
  const got = requireCredentials("YOUTUBE_CLIENT_ID");
  if (!got.YOUTUBE_CLIENT_ID.endsWith(".apps.googleusercontent.com")) {
    throw new Error(got.YOUTUBE_CLIENT_ID);
  }
});

// The consent URL is built from the client id, the redirect, the scope and the
// access type -- `generateAuthUrl` reads nothing else -- so `publish
// --headless`, which prints that URL and exits, must not demand the secret.
// Requiring both up front broke exactly that, on the machine least likely to
// hold a secret.
Deno.test("the client id alone is enough to ask for", () => {
  Deno.env.set("YOUTUBE_CLIENT_ID", "0-example.apps.googleusercontent.com");
  Deno.env.delete("YOUTUBE_CLIENT_SECRET");
  try {
    const got = requireCredentials("YOUTUBE_CLIENT_ID");
    if (!got.YOUTUBE_CLIENT_ID.endsWith(".apps.googleusercontent.com")) {
      throw new Error(got.YOUTUBE_CLIENT_ID);
    }
  } finally {
    Deno.env.delete("YOUTUBE_CLIENT_ID");
  }
});

// Knowing the client id is what turns "find your client in this list" into a
// link at the one page showing its secret, so the id being in source pays for
// itself twice: once in not being asked for, once here. The override is set
// explicitly rather than relying on builtIn, so this still says something if
// builtIn is ever emptied -- at which point oauthClientUrl returns undefined
// and the message falls back to listing the clients.
Deno.test("a known client id links straight at its secret", () => {
  Deno.env.set("YOUTUBE_CLIENT_ID", "0-example.apps.googleusercontent.com");
  try {
    const message = missingCredentialsMessage(["YOUTUBE_CLIENT_SECRET"]);
    const url = oauthClientUrl();
    if (url === undefined) throw new Error("no url for a known client");
    if (!url.includes("/oauthclient/0-example.apps.googleusercontent.com")) {
      throw new Error(url);
    }
    if (!message.includes(url)) throw new Error(message);
  } finally {
    Deno.env.delete("YOUTUBE_CLIENT_ID");
  }
});

import { expectedDate } from "./src/release-date.ts";

// The members upload is scheduled ahead of release, so a date taken from it
// is early; the catalogue date is the release. Crown of Candy episode 2 was
// uploaded on 03-07 and released 04-15.
Deno.test("a catalogue date replaces a members-upload date in either direction", () => {
  const early = expectedDate({
    catalogue: { date: "2020-04-15", source: "dropout" },
    members: "2020-03-07",
    curated: "2020-03-08",
  });
  const late = expectedDate({
    catalogue: { date: "2021-11-15", source: "dropout" },
    members: "2023-05-10",
    curated: "2023-05-10",
  });
  if (early?.date !== "2020-04-15" || late?.date !== "2021-11-15") {
    throw new Error(`${early?.date} ${late?.date}`);
  }
});

// Breaking News went to YouTube before Dropout listed it, so the public
// upload is the release and Dropout's date is a platform-add.
Deno.test("an earlier public upload beats the catalogue", () => {
  const got = expectedDate({
    catalogue: { date: "2019-10-14", source: "dropout" },
    public: "2019-10-02",
    curated: "2019-10-02",
  });
  if (got?.date !== "2019-10-02" || got.source !== "public") {
    throw new Error(JSON.stringify(got));
  }
});

// Badman's 2009 sketches were re-uploaded in 2024. Without a catalogue, a
// later upload never moves a date.
Deno.test("without a catalogue a date only ever moves earlier", () => {
  const kept = expectedDate({ public: "2024-06-07", curated: "2009-11-23" });
  const lowered = expectedDate({ public: "2019-01-10", curated: "2019-01-15" });
  if (kept?.date !== "2009-11-23" || lowered?.date !== "2019-01-10") {
    throw new Error(`${kept?.date} ${lowered?.date}`);
  }
});

// Starstruck 10 carried its members-upload date, which the audio-only page
// shows to be a week early; the audio date is the release.
Deno.test("the audio page's date replaces a date that is only the members upload", () => {
  const got = expectedDate({
    audio: "2022-03-16",
    members: "2022-03-09",
    curated: "2022-03-09",
  });
  if (got?.date !== "2022-03-16" || got.source !== "audio") {
    throw new Error(JSON.stringify(got));
  }
});

// The audio page is released with or after the video, so a catalogue date
// later than it is wrong: Tiny Heist 6 is 02-29 on Dropout and 02-13 as audio.
Deno.test("the audio page bounds the catalogue from above", () => {
  const got = expectedDate({
    catalogue: { date: "2020-02-29", source: "dropout" },
    audio: "2020-02-13",
    curated: "2020-01-15",
  });
  if (got?.date !== "2020-02-13") throw new Error(JSON.stringify(got));
});

import {
  describeExtras,
  type ExtraKind,
  watchable,
} from "./src/bin/aggregate.ts";

Deno.test("watchable refuses what has gone and what nobody can see", () => {
  const removedBefore = new Date("2026-01-01");
  const all = Array.from({ length: 249 }, (_, i) => `R${i}`);
  const cases: Array<[string, Parameters<typeof watchable>[0], boolean]> = [
    ["nothing known against it", {}, true],
    // Left the uploads listing, then found alive by a direct lookup.
    ["removed, then found unlisted", {
      removedBefore,
      privacyStatus: "unlisted",
    }, true],
    ["removed, never looked up", { removedBefore }, false],
    ["private", { absence: "private" }, false],
    ["blocked in every region", { regionsBlocked: all }, false],
    ["blocked in most", { regionsBlocked: all.slice(3) }, true],
    ["allowed nowhere", { regionsAllowed: [] }, false],
    ["allowed in one", { regionsAllowed: ["US"] }, true],
  ];
  for (const [label, video, expected] of cases) {
    if (watchable(video) !== expected) {
      throw new Error(`${label}: expected ${expected}`);
    }
  }
});

Deno.test("a description names only the kinds of extra the playlist holds", () => {
  const cases: Array<[Array<[ExtraKind, number]>, string, string]> = [
    [[["trailer", 2]], "", "2 trailers"],
    [[["trailer", 1]], "", "1 trailer"],
    [
      [["bts", 1], ["trailer", 1]],
      "",
      "2 extras (trailers and behind-the-scenes videos)",
    ],
    [
      [["bts", 3], ["trailer", 1], ["talkback", 8]],
      "free ",
      "12 free extras (talkbacks, trailers, and behind-the-scenes videos)",
    ],
  ];
  for (const [kinds, qualifier, expected] of cases) {
    const got = describeExtras(new Map(kinds), qualifier);
    if (got !== expected) throw new Error(`${got} !== ${expected}`);
  }
});

import { filingProblems } from "./src/filing.ts";

Deno.test("filing finds ids in the wrong field, and the twin a vertical public hides", () => {
  const at = new Date("2026-05-21T17:00:00Z");
  const later = new Date("2026-05-21T20:30:00Z");
  const videos = [
    { videoId: "free", channelId: "C", duration: 31 },
    {
      videoId: "paid",
      channelId: "C",
      duration: 31,
      membersOnly: true as const,
    },
    { videoId: "wide", channelId: "C", duration: 86, publishedAt: at },
    {
      videoId: "tall",
      channelId: "C",
      duration: 86,
      publishedAt: later,
      embedSize: "405x720",
    },
    {
      videoId: "cut",
      channelId: "C",
      duration: 20,
      publishedAt: later,
      embedSize: "405x720",
    },
  ];
  const problems = (entry: Parameters<typeof filingProblems>[0][0]["entry"]) =>
    filingProblems(
      [{ where: "w", entry }],
      videos,
      new Set(Object.values(entry)),
    );
  const cases: Array<[string, Parameters<typeof problems>[0], RegExp | null]> =
    [
      ["a well-filed entry", { public: "free", members: "paid" }, null],
      ["members naming a free upload", { members: "free" }, /is a free upload/],
      [
        "a copy that is members-only",
        { "public copy": "paid" },
        /members-only/,
      ],
      [
        "a short that is not vertical",
        { "public short": "wide" },
        /not vertical/,
      ],
      [
        "a short that is a cut-down",
        { public: "wide", "public short": "cut" },
        /cut-down/,
      ],
      ["a vertical public beside its twin", { public: "tall" }, /horizontal/],
      [
        "the twin, once curated",
        { public: "wide", "public short": "tall" },
        null,
      ],
      // A vertical upload with nothing horizontal beside it is the video.
      ["a Short made for its own sake", { public: "cut" }, null],
    ];
  for (const [label, entry, expected] of cases) {
    const found = problems(entry);
    if (
      expected === null ? found.length : !found.some((p) => expected.test(p))
    ) {
      throw new Error(`${label}: ${JSON.stringify(found)}`);
    }
  }
});

import { episodeNumber, orderProblems } from "./src/order.ts";
import { singular } from "./src/bin/aggregate.ts";

Deno.test("order flags what is out of release order and excuses the conventions", () => {
  const day = (d: string) => new Date(`${d}T17:00:00Z`);
  const problems = (videos: Parameters<typeof orderProblems>[0][0]["videos"]) =>
    orderProblems([{ where: "w", videos }]);
  const cases: Array<[string, Parameters<typeof problems>[0], number]> = [
    ["release order", [
      { episode: "1. A", published: day("2020-01-01") },
      { bts: "B", published: day("2020-01-02") },
    ], 0],
    ["a trailer dated after the premiere leads anyway", [
      { trailer: "T", published: day("2020-01-08") },
      { episode: "1. A", published: day("2020-01-01") },
    ], 0],
    ["a trailer sits before the special it trails", [
      { episode: "1. A", published: day("2020-01-01") },
      { trailer: "T", published: day("2020-02-08") },
      { special: "S", published: day("2020-02-01") },
    ], 0],
    ["episodes keep Dropout's numbering", [
      { episode: "204. D", published: day("2019-10-21") },
      { episode: "205. E", published: day("2019-09-25") },
    ], 0],
    ["an animation beside its moment", [
      { episode: "1. A", published: day("2020-01-01") },
      { animation: "X", published: day("2022-01-01") },
      { episode: "2. B", published: day("2020-01-08") },
    ], 0],
    ["an extra filed after a later one", [
      { bts: "late", published: day("2020-03-01") },
      { bts: "early", published: day("2020-02-01") },
    ], 1],
    ["an extra filed before the episode it follows", [
      { bts: "B", published: day("2020-01-09") },
      { episode: "1. A", published: day("2020-01-01") },
    ], 1],
    ["episodes out of both orders", [
      { episode: "2. B", published: day("2020-01-08") },
      { episode: "1. A", published: day("2020-01-01") },
    ], 1],
  ];
  for (const [name, videos, expected] of cases) {
    const got = problems(videos);
    if (got.length !== expected) {
      throw new Error(
        `${name}: ${got.length} problems, expected ${expected}: ${
          got.join("; ")
        }`,
      );
    }
  }
  if (
    episodeNumber("206. Yes or No") !== 206 ||
    episodeNumber("Live") !== undefined
  ) {
    throw new Error("episodeNumber");
  }
});

Deno.test("a count of one takes a singular noun, wherever the noun sits", () => {
  const cases: Array<[string, string]> = [
    ["1 videos are free and 2 require", "1 video is free and 2 require"],
    ["1 full-length movies from Dropout", "1 full-length movie from Dropout"],
    ["1 weekly schedule announcements", "1 weekly schedule announcement"],
    ["1 free episodes of Dimension 20", "1 free episode of Dimension 20"],
    [
      "playlist of 11 episodes and 1 Extras",
      "playlist of 11 episodes and 1 Extra",
    ],
    ["All 1 videos require", "All 1 video require"],
    ["1 series", "1 series"],
    ["1 extra and 3 videos", "1 extra and 3 videos"],
    ["1 trailer from 2 seasons", "1 trailer from 2 seasons"],
    ["2021 videos", "2021 videos"],
  ];
  for (const [input, expected] of cases) {
    const got = singular(input);
    if (got !== expected) {
      throw new Error(`${JSON.stringify(got)} !== ${JSON.stringify(expected)}`);
    }
  }
});
