# Tags and review friction, 2026-12-23

Checked on a copy of the live database (250 references: 210 websites, 40 fonts).
The review itself changed nothing in the real library; step 3 did, later that day.

**Status:** steps 1 and 2 (findings 1 to 12) are done, checked on a library copy.
Step 3 is applied to the real library, except relabelling type style and composition with
a stronger model. See "Step 3, applied" at the end. Parts 1 and 2 describe the state before.

## Part 1: the tags

2,548 tags, about 10 per reference, all from one run of a small model
(`deepseek-v4.1-flash-free`). No tag has ever been corrected by hand.

How they were checked: counts over all 250, tags compared with the measured palette
and font facts, and 30 random websites compared with their pictures by eye. The
sample figures are one reader's judgement, not an exact error rate.

| Facet | State | Evidence |
|---|---|---|
| Format | Right, but tells you nothing new | Always "website" or "type specimen", the same as the kind |
| Composition | Second value is useful, first is not | All 210 websites are "hero". It takes one of two slots, so 85 better claims were left out |
| Type class | Mostly right | About 3 of 30 wrong, such as Buffet (a sans tagged Didone) and Editorial (a slab tagged Didone). Archivo Black has two values where one is allowed |
| Type style | "Condensed" is unreliable | About 6 of the 8 in the sample are not condensed. 5 references have a type style but type class "none" |
| Hue | Unreliable | About 8 of 30 have a clearly wrong hue. Plastic Human is pure blue, tagged pink and purple. Across the library 122 hue tags have no match in the measured palette (rough check, small accents can be missed) |
| Color treatment | "Monochrome" is overused | On 170 of 250. 79 of those also carry one or more real hues |
| Image kind | Weak | "Mixed" on 91 |
| Technique | Nearly empty | "None" on 234 of 250 |
| Style | Empty | No reference has one |

- 694 of the 2,548 tags (27%) are "website", "type specimen", "hero" on a website, or
  technique "none". They make every reference look alike.
- 5 captures are not designs: three Vercel security pages and two error pages. They
  are kept out of answers but still sit in the library with full tags.
- Some captures show a loading screen (La boite à slides, LIDO Map) or a cookie banner.
- Titles are raw page titles: 93 of 250 contain a separator such as "Home | Buffet",
  and 62 are over 40 characters.

## Part 2: checking tags, titles and node information

### Broken

1. **Accept does not add the tag.** Accepting a claim records the decision, but the tag
   never reaches the reference. Only conflicts work. `sidecar/fovica/review.py`, `_accept`.
2. **69 unsure claims on 60 references are never shown.** Claims at 0.55 or above are
   added, and only those below 0.50 are listed as Uncertain. Everything between
   disappears. `UNCERTAIN_CONFIDENCE` in `review.py`, `PROMOTE_CONFIDENCE` in
   `enrich/service.py`.
3. **All 178 "Not merged" claims vanish on opening Approve.** They arrive marked
   accepted, so the list treats them as finished and animates them away. The tab says
   178 and the page says "Nothing in not merged". `ReviewQueue.tsx`, `isLeaving`.
4. **Some buttons do nothing.** Re-analyze only shows "Queued". Place in graph and Add to
   cluster change only their own label. Notes are lost when you leave the reference.
5. **The 8 conflicts are false.** Variable font files report their thinnest weight as
   the default, so the bold sample looks like a contradiction.

### Slow

6. **Titles cannot be edited,** in the app or through the service.
7. **Nothing records that you checked a reference,** so you cannot stop and continue, or
   see what is left. The status "Enriched" only means the agent ran.
8. **Tags appear twice** in a reference: under Tags, and again under Concept
   associations with their own accept, reject and edit. Only the second shows
   confidence and evidence, about 1,200 px further down.
9. **The Approve list goes claim by claim** with a 48 px picture. You have to open
   the reference to judge it.
10. **Approve has no undo,** while tag edits do.
11. **Fonts open as a stand-in letter in another typeface.** Bitter, a slab serif, shows
    as a large sans M. The real specimen is a small thumbnail.
12. **The panel is long:** 2,460 px in a 505 px space at 1024 × 768. License and source
    appear twice.

What already works: T to jump to the tag box, Alt+Down to move on while typing, J and
K to step, undo for tag edits, and batch tagging in the Library.

## Proposed order

1. **Repair (1 to 5).** Accept adds the tag, every unsure claim is listed, Not merged
   offers "swap in", false conflicts go, and buttons that do nothing go.
2. **One review screen (6 to 12).** Approve steps reference by reference: large picture,
   editable title, one tag list with unsure tags marked first. Enter means "looks
   right, next". Progress is saved ("38 of 250 checked") and every step can be undone.
3. **Better tags, so there is less to check.** Take hue and monochrome from the measured
   pixels. Fill format automatically and stop showing it as a tag. Drop "hero" on
   websites and "none". Suggest shorter titles. Set the 5 broken captures aside.
   Then relabel type style and composition with a stronger model.

Steps 1 and 2 come first because step 3 changes the real library, which needs a
backup and a preview of every change.

## Step 3, applied

Applied on 2026-12-23 with `audit/apply_better_tags.py`, after a preview and a backup
(`fovica.db.bak-20261223-014005-before-better-tags`, next to the live database).

- Shown tags went from 2,548 to 1,685, and unsure tags from 253 to 36.
- Hue and color treatment follow the pixels (`sidecar/fovica/colors.py`). New captures
  use the same rule, and agent claims that the pixels contradict are not merged.
- 103 titles are shorter. The imported title is kept, searchable, and can be put back.
- 6 captures are hidden (`retired_at`), not deleted: 3 security checks, a missing
  site, an error page and a parked domain. 244 references are left.
- "Hero" on websites and technique "none" are gone. Format stays stored, because search
  uses it, but is not shown on websites and fonts. "Hero" in a search means websites.
- No reference was marked as checked, and no point on the map moved.

Regrouped later that day with `audit/regroup_captures.py`: 34 of the 67 captures in
Warm, Cool and Rose moved to the group their pixels support, each checked by eye. The map
was laid out again, so every point has a new position. Backup:
`fovica.db.bak-20261223-014652-before-regroup`.

With `--all`, 7 more moved from Light, Mid-tone and Dark into Warm and Cool. Backup:
`fovica.db.bak-20261223-014923-before-regroup-7`. Every capture is now in the group the
rule gives it.

Then open: 24 captures showed a loading page (first counted as 14; replaced
later that day, see "Loading pages, replaced"), and Archivo Black has two type classes.

## Loading pages, replaced

Fovica took its picture about 0.5 s after the network went quiet. On 24 websites that
was a loader, a counter or a half-faded page; the real page came 3 to 20 s later.

- A capture now waits until the picture has content and holds still, 4 to 25 s
  (`settle` in `ingest/url.py`). It can still be fooled by an intro that pauses.
- The 24 were captured again, checked by eye, and swapped in with `audit/recapture.py`.
  LIDO Map needed a fixed 15 s wait. Titles and gallery sources carried over; the old
  captures stay in the database, hidden. Backup:
  `fovica.db.bak-20261223-100234-before-recapture`.
- They have measured color tags only. The old judgement tags described the loaders, so
  they were not copied; the references wait for the tagging agent like any new import.
- Left as they were: Threejs-Punk Drive and No Mercy Michel never finish loading here,
  and the robots.txt of The Feminist Welding Club could not be read.
