# Proposal: a sync anyone can pick up, and an archive worth keeping

**Status, 2026-12-26: D1, D2 and D3 are done, and D6 in a different shape. D7 is
declined. Everything else awaits the owner's approval.** Until then, syncing
continues exactly as `CLAUDE.md` describes.

Written 2026-12-26, after about twenty syncs run from one long session, a
re-read of the whole repository, and the owner's request to reconsider the
approach for practical purposes and for archival preservation and the fan and
collector.

## The short version

The foundation is sound and I would leave it alone. The trouble is everything
around it: starting a session, finding what needs a decision, remembering what
was decided, and explaining the data to anyone who is not already inside it.

The clearest evidence is a mistake. Five weeks of This Week on Dropout
(2026-11-23 to 12-21) were never curated, because each sync worked out "what is
new" by hand and the hand-written filter dropped vertical uploads under a
minute. `CLAUDE.md` warns against exactly that filter. The warning existed, and
the tooling still made the mistake the easiest thing to do. The five entries
were added and published today, but the cause is still there.

Five groups of changes follow. A to C are the practical core and are about two
working sessions. D is a menu of small archive improvements. E is the move off
Deno.

| group | what                                                         | size                        |
| ----- | ------------------------------------------------------------ | --------------------------- |
| A     | Sessions start in the right environment, and the login lasts | minutes, mostly the owner's |
| B     | `sync`, `inbox`, and a file that records every decision      | one session                 |
| C     | `CLAUDE.md` cut to a runbook, the rest in `docs/`, a README  | one session                 |
| D     | Archive and fan-facing data: seven optional items            | one or two sessions         |
| E     | Deno to Rust, as a port checked against the files we have    | three to five sessions      |

## Decisions I need from you

Each can be answered in a line. My recommendation is in brackets.

1. Approve A, B and C as a block? [yes]
2. Which of D4 and D5? [both]
3. Rust before B, or after? [after: see E]
4. May the YouTube login's refresh token live in the environment's variables,
   beside the API key and client secret that are already there? [yes]
5. Should a playlist that matches Dropout's own stay listed until the match has
   held for two weeks? [yes: see F1]
6. Are Very Important People's "How We Made…" Shorts behind-the-scenes extras?
   The owner will watch some. The evidence so far says they are cut from Last
   Looks; see the appendix. [leave them out unless a viewing says otherwise]

Answered on 2026-12-26: MP3's official music videos are clips, not extras.
Channel-level announcements share a playlist with This Week on Dropout (D6).
There is to be no public copy of the archive (D7).

## What a sync costs today

Measured on this repository as of today: 23,437 videos across 24 channels, 2,287
curated entries in 154 season documents for 44 shows, and 80 published
playlists.

1. **A fresh sandbox has nothing.** No Deno, no keys, no login. The cause is
   simple and was found today: this session runs in the environment named
   "Default Cloud Environment", which holds no variables. The two keys you saved
   are in a different environment, "Dropout Curation", which also lists this
   repository. A running session cannot move between them.
2. **No tool says what is new.** `deno task curate` prints the structure of all
   154 season documents and then every uncurated video, which is 20,656 of the
   23,437, because the clips channels are scanned and almost never curated. So
   every sync instead diffed `data/videos/` against the previous curation commit
   with a filter written on the spot. No two syncs used the same filter.
3. **Decisions are not recorded.** About five uploads a day are deliberately
   left out: about 200 since 2026-11-18. Nothing records that they were looked
   at, so the next sync cannot tell "judged an excerpt" from "never seen". Open
   questions and standing expectations exist only in chat. The appendix lists
   the ones I am carrying.
4. **Three recurring events are caught only by luck.**
   - A members upload replaced by an identical re-upload, the old one going
     private: MP3 101 and Very Important People 401, twice in a month.
   - A free upload under a different title: Very Important People 312 went up as
     "An Interview with a Very Important Beauty Guru (ft. Katya)" and was
     matched by its synopsis.
   - A Dropout page that no entry links. It shows up only as a side effect, in
     the wording of a playlist description.
5. **Manual syncs repeat workarounds.** `scan` skips a channel scanned in the
   last eight hours, so every sync adds a forced window scan by hand. Every
   publish is three full passes over all 80 playlists: dry run, publish, and a
   second dry run to confirm.
6. **`CLAUDE.md` is three documents interleaved.** It is 811 lines and 41 KB,
   loaded into every session: a runbook, a data dictionary, and a history of
   incidents. Parts are stale. It says to commit with `save`, which does not
   exist in a cloud sandbox. Its `curate` example produces the output described
   in point 2. Its test count has drifted twice.
7. **`README.md` is empty.** Someone who finds the repository learns nothing
   from its front page.
8. **Dropout's site changes under us.** The sitemap changed shape twice in six
   weeks, in November and again on 2026-12-24. Each time the Dropout scan
   stopped safely, and each time it stayed stopped until a manual sync happened
   to notice.

## A. Environment

No code except A3.

- **A1. Start sync sessions in "Dropout Curation".** It already has
  `YOUTUBE_API_KEY`, `YOUTUBE_CLIENT_SECRET` and this repository.
- **A2. Give that environment a setup script that installs Deno**, pinned to a
  version. `npm install -g deno` is what has worked in this sandbox. A session
  running in that environment can propose the script, and you approve it once.
- **A3. Let the login survive a new sandbox.** The OAuth tokens live in Deno's
  local storage, so every new sandbox needs the browser round trip.
  `publish --auth-url` would print the refresh token once, for pasting into the
  environment as `YOUTUBE_REFRESH_TOKEN`, and `publish` would use that variable
  when it has no stored token. About thirty lines in `src/client.ts`.
  Environment variables are stored in plain text on the environment, which is
  where the client secret already is. Nothing is committed.
- **A4. Drop `save` from `CLAUDE.md`** and state the commit trailer plainly.

## B. `sync`, `inbox`, and a file that records every decision

This is the main change.

### B1. `curation/triage.yaml`

One hand-readable file holding what a sync looked at and decided, so the next
sync starts where the last one stopped.

```yaml
since: 2026-11-18 # nothing uploaded before this is in scope

watching: # standing expectations, printed at the top of every inbox
  - Starstruck Odyssey season 1 goes free on Tuesdays about 18:30 UTC;
    episodes 1 to 10 are done.
  - Spam Likely premieres 2027-01-08 and needs a `season: Season 1` doc.

deferred: # needs a person or a watch; printed until resolved
  - ids: [szvQUKoI4Lw, 5tTZf98apS4, 3m77I9kDNSg]
    question: MP3 "sing with us" Shorts. Original footage, or a cut of the
      music video?

skipped: # looked at and left out, one line each
  - xSfam9UQ77Y excerpt johnny-cupid # 2026-12-12 Meet Johnny Cupid
  - "-mJZP7GoBi0 merch" # 2026-12-23 Dropout 2026 T-Shirt Merch Collection
```

A skipped line is an id, a reason, and where known the Dropout page of the thing
it was cut from. The reasons are a short fixed list: `excerpt`, `promo`,
`merch`, `other`. The trailing comment is written by the tool so the file can be
reviewed by eye. The exact layout is the implementer's choice; the constraints
are one line per video, appended by a command, and editable by hand.

`config/scan.toml` gains one key per channel, `inbox = false`, for channels
scanned for the archive whose new uploads are not candidates: LoadingReadyRun,
Dorkly, Drawfee, Jake and Amir, and Critical Role outside the shows we carry.

### B2. `deno task inbox`

Replaces the output of `curate`. It prints only what needs a decision, and
nothing is ever hidden for its shape or length.

1. **Health.** The age of the last successful YouTube scan and Dropout scan. A
   scan that has been failing since Tuesday is the first thing a sync says.
2. **Watching and deferred**, from the triage file.
3. **New uploads** that no entry names and no skip covers, oldest first, one
   line each: id, channel, date, length, shape, free or members, title. Under
   each, its best lead where there is one:
   - "Same title and length as `<entry>`, whose video has left its listing": a
     replacement.
   - "Free upload of `<entry>`", by title, or by how much of Dropout's synopsis
     reappears in the description, which is what `link` already measures.
   - "Same length as trailer `<entry>`, vertical": its `public short`.
   - "Dropout page `<slug>`, released `<date>`, in `<collection>`", with the
     YAML stanza ready to paste under the right season document.
   - "Resembles `<show>`": same channel, shape and length as that show's recent
     entries. This is the lead that would have caught This Week on Dropout.
4. **Dropout pages no entry links**, with release date and collection.
5. **Curated videos that changed state**: left a listing, went private, were
   deleted, or became watchable by nobody. Entries left with no watchable video
   are named.
6. **Rhythm.** For each show with an entry in the last 60 days, the date of the
   last one and the usual gap, flagged when the next is late.

`deno task inbox --skip <reason> <id>…` appends to the triage file and prints
what it wrote. `--skip-rest <reason>` does the same for everything still listed
that has no lead.

**Acceptance test.** The repository's own history is the test. For every
curation commit since 2026-11-18, check out the data as of the scan before it
and confirm the inbox lists every id that commit went on to add. That is about
seventy ids, including the five weekly announcements and both re-uploads.

### B3. `deno task sync` and `deno task preflight`

`sync` is the mechanical first half in one command: `scan`, then
`scan --window=P3D` on every channel so the eight-hour skip cannot hide a
same-day upload, then `resolve --due`, then `scan-dropout`, then `inbox`. A
failing step does not stop the later ones. It commits nothing.

`preflight` is the mechanical second half: `aggregate`, `verify-dates`, `check`
and `publish --dry-run`. The warnings from the first two are written to a
committed report file, so a new warning appears as a diff. Today the 28 known
`order:` lines scroll past on every run and a 29th would not stand out.

`publish` ends with one summary line: how many playlists changed, how many were
already right, how many failed. That makes the confirming dry run unnecessary.

The whole runbook then fits in a few lines:

```
git checkout trunk && git pull
deno task sync            # then commit data/ on its own
# act on the inbox: edit curation/seasons.yaml, skip the rest
deno task preflight       # read the playlist diff and the dry run
git commit, git push
deno task publish
```

### B4. Seed the triage file

Fill `curation/triage.yaml` for 2026-11-18 onward from the decisions already
made in this session, and enter the appendix below as its `watching` and
`deferred` sections.

## C. Instructions and documentation

- **C1. `CLAUDE.md` becomes the runbook plus the curation conventions**, about
  200 lines. Everything a sync needs every time stays; everything else moves.
- **C2. The rest moves to `docs/`, verbatim.** No lesson is deleted.

  | `CLAUDE.md` today                                                  | goes to                                        |
  | ------------------------------------------------------------------ | ---------------------------------------------- |
  | When the user asks to "update"                                     | stays, rewritten around B                      |
  | Numbering, spin-offs, `seasons.yaml`, type and id fields, excerpts | stays                                          |
  | Before concluding something is absent                              | the rule stays; the cases to `docs/lessons.md` |
  | Finding an episode by cadence; a private video in a playlist       | `docs/lessons.md`                              |
  | Credentials                                                        | `docs/credentials.md`                          |
  | Video records, channel playlists, auto-generated playlists, dates  | `docs/data.md`                                 |
  | The less-used tasks: `resolve`, `link`, `verify-playlists`         | `docs/tasks.md`                                |
  | When one of ours duplicates an official one                        | `docs/playlists.md`                            |
  | Workflow, common tasks, tips, git conventions                      | folded into the runbook                        |

  `dates.md`, `gaps.md`, `dropout-originals.md` and `design.txt` move under
  `docs/` too.
- **C3. `docs/data.md` is written as a data dictionary**: every file and every
  field, for a reader who has never seen the code. It doubles as the
  specification for E.
- **C4. `README.md`**: what this is, the playlists channel it feeds, what the
  data holds and how far back, and where to browse it.
- **C5. Stop stating counts that rot**, such as the number of tests.

## D. Archive and fan-facing data

Each is small, additive and independent.

- **D1. `firstSeen` on video records. Done.** When our scan first observed a
  video, which `publishedAt` does not say. Written on new records only, so the
  23,437 existing ones are untouched and an absent field means "before this
  began".
- **D2. Former titles. Done**, with 58 recovered from git history. A retitle
  overwrites the stored title and survives only in git history, which a shallow
  clone does not have. When a scan sees a different title, keep the old one with
  the date it was last seen. One title change appeared in the last 17 days of
  scans, so the churn is negligible.
- **D3. Upcoming episodes. Done**, in `data/dropout-upcoming.yaml`. You pointed
  out that show pages now describe episodes before release. Confirmed today:
  Very Important People's season 4 page lists episode 3, "The Specter of the
  Studio", as "Coming Jan 7", with its synopsis and item id. The sitemap does
  not list it yet. Re-reading the current season page of each recently active
  show is about ten requests, two minutes at the 12-second delay. It gives the
  inbox what to expect, preserves each synopsis as first published, and restores
  which collection holds what, which the sitemap stopped saying on 2026-12-24.
- **D4. Clip to episode.** Nothing is being lost here: the link is in the
  description, which is stored. This is about making it easy to use. 114 of the
  144 Shorts posted to Dropout's show channels since 2026-11-18 link the Dropout
  page of the episode they were cut from, and all 114 links resolve to a page we
  hold. Recording that link on the skip line costs nothing and yields every clip
  Dropout cut from each episode.
- **D5. A catalogue a person can read.** `aggregate` also writes Markdown under
  `catalogue/`, which GitHub renders with no hosting:
  - an index of every show with its seasons, counts, our playlist and Dropout's
    page;
  - a page per show, with a table per season: number, title, release date, free
    since, and links to the free upload, the members upload and Dropout's page;
  - `gone.md`: every curated upload that no longer exists, every Dropout page
    since removed, and shows such as Lonely and Horny that survive only as
    entries, each with its last known title and dates.
- **D6. A home for channel-level announcements. Done**, as the owner preferred:
  the This Week on Dropout playlist became "Dropout Announcements". It also
  takes a new season-less `show: Dropout` document holding price changes,
  anniversaries, tours and the like, along with announcements such as the return
  to the Dome that stay filed under their own shows too.
- **D7. Copies outside GitHub. Declined.** Do not submit the repository to any
  public archive.

Considered and not proposed: thumbnails and captions. Images would bloat the
repository, and a thumbnail's address follows from the video id while the video
lives.

## E. Deno to Rust

You mentioned Deno is losing support. I have not checked that independently, and
nothing here depends on it.

**What a port involves.** About 7,100 lines of TypeScript and 1,150 of tests,
behind eleven tasks. The Deno-specific surface is small: file access, arguments,
environment, a local listener for the OAuth redirect, local storage for the
tokens, and the test runner. The Google client library is used for about ten
endpoints, which are plain HTTPS calls.

**The hard part is YAML fidelity.** The data files are written by a 220-line
emitter with its own layout. A port whose output differs by a space rewrites 44
MB in its first commit and buries every later diff. So the rule is
byte-identical output, and the files we already have are the test:

1. Load and save every data file: no diff.
2. `aggregate` on the committed inputs: an identical `data/playlists.yaml`.
3. The parser fixtures from `test.ts`, carried over.
4. `publish --dry-run`: identical output.

Each command switches when its test passes, and the TypeScript is deleted when
the last one has. The sandbox already has `cargo` 1.97.

**Order.** I recommend A to D first, in TypeScript, then the port. Every helper
the new tools need already exists there, the new tools add about 600 lines to a
7,100-line port, and `docs/data.md` from C3 becomes the port's specification.
Porting first would delay the fix for the problem that caused today's miss.

**Until then**, pin the Deno version. Both workflows float on `v2.x`.

**If the worry is only Deno's future**, there is a cheaper way out: Node 22 runs
TypeScript directly, and the Deno-specific calls outside the tests number about
fifty. That is a day's work, not a rewrite. Rust is the better choice if you
want it for its own sake, and a single binary with no runtime to install would
also simplify A2.

## F. Smaller things

- **F1. Listed and unlisted will flap during a season.** A playlist of ours goes
  unlisted when Dropout's own has exactly the same videos. MP3 has already gone
  unlisted, listed, unlisted and listed again across four syncs. Spam Likely and
  Heroless are both unlisted today on one trailer each, and will flip each week
  as we and Dropout add episodes at different hours. Requiring the match to have
  held for 14 days would stop that.
- **F2. Two entries link Dropout pages that no longer exist**: Toylight's
  "Playtime Is Over" teaser, removed 2026-12-16, and the Make Some Noise season
  5 teaser. `verify-dates` reports both on every run. I would keep the links,
  since they record where the page was, and mark them so the report stops
  repeating.
- **F3. The cloud session's branch rule and `CLAUDE.md` disagree.** The session
  is told to develop on a `claude/…` branch; `CLAUDE.md` says to push sync work
  to `trunk`. I have followed `CLAUDE.md`. The runbook should say so in one
  line.

## What I would leave alone

- `curation/seasons.yaml` as the hand-edited source of truth, and its vocabulary
  of entry kinds and id fields.
- Removal is not deletion; the `resolve` verdicts and their cadence.
- The daily bot, and scan data committed apart from editorial decisions.
- Publishing only a diff that has been read.
- The date evidence ranking in `verify-dates`.
- Tools that report and never edit the curation.

## Appendix: what I am carrying that the repository is not

This is the seed for B4.

**Watching**

- Starstruck Odyssey season 1 is being released free on Tuesdays at about 18:30
  UTC. Episodes through 10 are done; 11 is expected 2026-12-29.
- Spam Likely premieres 2027-01-08. Its playlist exists (`PLP6psjcqCfEA`); the
  first episode needs a `season: Season 1` document.
- Dimension 20: Heroless premieres 2027-01-13. Its playlist exists
  (`PLLG09mNzTw3g`).
- Very Important People 403, "The Specter of the Studio", is announced for
  2027-01-07.
- Dropout re-uploads members episodes shortly after release. Check any new
  members upload against existing entries by title and length.

**Deferred**

- MP3 Shorts that may be original footage, from the 2026-11-30 review:
  `1yNIHpDMn4E`, `qx0s4DpIpBk`, `Bb5lcgTYXaw`, `kKMkFIOyA7U`, `YUQZTXwn2RY`.
- Cast and guest videos made for the show channels, in no episode and on no
  Dropout page. Whether these are extras of their shows is a question for the
  owner. Um, Actually's guest questions: `PvzGMpRkAnI`, `ZJkY7-SGMoE`,
  `8jgyxmAkOMI`, `wC9ek_rYEBs`, `tMc32izDvW8`, `INKz5SwYEjw`, `GpOznbPpXXY`,
  `qJMgkOm8S0Q`, `Cayz8RjF5qI`. Pass the phone: `YMXJcha9CkE`, `hpjMhvjwoik`. A
  street photographer: `Iuv_a1AemOc`.
- Very Important People "How We Made…" Shorts: `gmtzIA4qPgI`, `hm1iCrPgeo4`,
  `w45KUbM-wN0`, `Z1JhcK1CbWM`. The first two send viewers to Linda Elizabeth
  Marie Braintree's Last Looks for the rest of the makeover. The other two cover
  Ben Schwartz's costume and Vic's new look, which are the two things Dropout's
  synopsis for Johnny Cupid's Last Looks promises. That points to clips, but
  nobody has compared the footage.
- "Every Time Vic Michaelis Breaks in Very Important People (Seasons 1-3)",
  `4lnnyhI9nrU`, a 16-minute official compilation left out as an excerpt.
- Fatal Decision: four private 2016 uploads still unplaced, listed in the
  comment at the top of its season document.
