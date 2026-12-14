# Canvas and board tools: how they group items and animate grouping

Scope note: 18 searches and fetches, run 2026-11-17. Some primary pages blocked automated fetching: help.miro.com returned 403 and wiki.heptabase.com/section returned 404 to the fetcher. For those, the text below relies on search-engine extracts of the official pages, and is marked as such. Most products do not document their motion in writing, and I could not watch videos in this session. So nearly all animation detail below is either explicitly marked as undocumented or comes from a written review.

## Q1. Miro: Cluster, Sort and AI clustering

### Takeaway
Miro's clustering takes selected sticky notes and arranges them into **containers**, one per group. Each container is titled automatically: by the tag name, by AI-generated keywords, or as Positive, Neutral or Negative for sentiment. Users then fix the result by hand, dragging notes between clusters. No written source describes the animation.

### Cited Findings
- Miro's help centre says the clustering tool arranges sticky notes into containers and can sort by **tag, color, author and keywords**. Tag clusters are titled automatically, and a note with several tags is **duplicated** into each matching cluster. (Search-engine extract of the help article; direct fetch blocked.) — [Miro Help](https://help.miro.com/hc/en-us/articles/4409706795410)
- To run it: select notes, then **Miro AI > Cluster**, then choose **By keywords** or **By sentiment**. — [Miro Help (extract)](https://help.miro.com/hc/articles/28781881506834)
- **Cluster by sentiment** creates three containers: **Positive, Neutral, Negative**. Notes that don't fit a group tend to land in Neutral. (Extract.) — [Miro Help](https://help.miro.com/hc/articles/28781881506834)
- **Cluster by Keyword** (community product-news post): an AI model finds similar text and groups notes into containers, each with an **AI-generated keyword title**. Users drag a note into the cluster they want and can move a whole cluster at once. The post includes a GIF demo, but its text describes no layout rules or animation. — [Miro Community](https://community.miro.com/product-news-31/cluster-by-keyword-an-easy-intelligent-way-to-analyze-input-11735)
- The only user feedback in that thread is about failures: one user hit an error, and a responder suggested trying batches of 20 to 30 notes. — [Miro Community](https://community.miro.com/product-news-31/cluster-by-keyword-an-easy-intelligent-way-to-analyze-input-11735)
- Each Miro AI action, such as organising stickies, costs one AI credit on every plan. — [Miro: online sticky notes](https://miro.com/online-sticky-notes/)

### Inferences
- The pattern across Miro: a **titled container per group**, a **fixed and readable vocabulary** of group names (tag names, or the three sentiment buckets), and the AI's grouping treated as a draft the user corrects by dragging. This fits Fovica's roughly 10 named clusters drawn from a closed vocabulary.
- Multi-tag duplication, where one item appears in several clusters, is a choice Fovica should make on purpose. On a spatial map, the alternative is to place the item once, at its strongest cluster, and draw edges to the other clusters it belongs to.

### Gaps
- I found no written description of whether notes animate from where they were into their clusters, or simply appear. The only motion evidence is the GIF in the community post, which I did not watch.

## Q2. FigJam and Figma: sections, Sort stickies, readability at low zoom

### Takeaway
FigJam's **Organize > Sort stickies** copies the selected stickies into a **new section**, grouped by your chosen criterion, and leaves the originals in place. That makes the result easy to undo, though it is not an in-place rearrangement. Figma's section labels at low zoom are a long-running source of complaints: labels overlap and cover the designs, and FigJam simply hides them when zoomed far out.

### Cited Findings
- **Sort stickies:** select stickies, open **Organize** in the selection toolbar, then **Sort stickies**. Criteria are **Topic, Color, Author, Stamp count, Stamp type**. FigJam AI "creates a copy of the selected stickies and places them in a new section", and you can adjust the result by hand. The article describes no animation or loading state. It requires edit access on a paid plan. — [Figma Help](https://help.figma.com/hc/en-us/articles/18711926790423)
- The sibling feature **Summarize** creates a separate, uneditable summary object on the board. — [Figma Help](https://help.figma.com/hc/en-us/articles/18711926790423)
- A Figma staff member said sorting applies only to real stickies, not shapes with text. A separate forum thread asks for AI organisation of more than stickies. — [Figma Forum](https://forum.figma.com/suggest-a-feature-11/suggestion-allow-ai-organization-of-more-than-sticky-notes-in-figjam-40029)
- A user hit a rate limit after sorting hundreds of stickies in a day. — [Figma Forum](https://forum.figma.com/ask-the-community-7/is-there-a-limit-to-sort-stickies-by-topics-using-beta-ai-in-figjam-18833)
- Section labels at low zoom, from a 2024 Figma Forum thread: with nested sections and the canvas zoomed out, the name headers overlap one another and sit over the designs. The name bubble is the same colour as the section background, so it blends in. The user asks for names to show only when zoomed in, or to sit above the designs. Staff replied (Aug 14, 2024) only that the feedback would be passed on. — [Figma Forum](https://forum.figma.com/suggest-a-feature-11/section-header-name-bubbles-obstructing-designs-and-other-section-names-28119)
- Another thread reports that section labels scale up as you zoom out, then eventually overflow into the section area. A responder says that in **FigJam, zooming out too far hides the section name**. — [Figma Forum (RSS)](https://forum.figma.com/t/section-labels-break-when-zoomed-out-far/50998.rss)
- Related open requests: a way to hide section names (a 2024 staff reply said it isn't possible), better readability of frame and section titles, and frame names that are too small to read. — [Figma Forum: hide section names](https://forum.figma.com/suggest-a-feature-11/hide-section-names-in-figma-11040); [Figma Forum: improve readability](https://forum.figma.com/t/improve-readability-of-frame-and-section-titles/60885); [Figma Forum: names too small](https://forum.figma.com/suggest-a-feature-11/artboard-frame-names-website-page-app-screen-on-background-is-too-small-to-read-47019)

### Inferences
- Figma uses counter-scaled labels, which grow on screen as you zoom out. That keeps them readable but causes collisions when there are many or nested groups. With only about 10 flat clusters, Fovica can counter-scale labels safely, but it should cap the maximum on-screen size and resolve collisions, for example by placing labels outside the cluster's hull or culling the lower-priority one.
- Users' own suggestions point to two zoom-dependent rules: label legibility should depend on zoom, and labels should sit above content without covering it.

### Gaps
- I found no official spec for Figma section-label scaling, and no documentation of how auto layout or Smart Animate transitions apply to canvas grouping. Smart Animate is a prototyping feature, not a way to animate canvas regrouping.
- Whether Sort stickies animates the copies into place is undocumented.

## Q3. Heptabase, tldraw, Kosmik, Milanote, Muse, Scrintal, Freeform, Are.na, Eagle, Cosmos, Savee, mymind, Pinterest, Notion

### Takeaway
Of these tools, **Heptabase** is the clearest documented match for Fovica. Its sections exist so that titles stay readable when the whiteboard is zoomed far out. **tldraw** is the only tool with a documented animation timing for regrouping: about 220 ms, ease-in-out, in its frame-layout example. The inspiration-library tools (Eagle, Cosmos, mymind) group mainly through filters and AI tags, not spatial clusters. **mymind** is the one that ships automatic, system-generated **Clusters**.

### Cited Findings
- **Heptabase sections:** the wiki says that with sections, even when you zoom the whiteboard out to a small scale to see the big picture, you can still read each section's title clearly. (Search extract; direct fetch returned 404.) — [Heptabase Wiki: Sections](https://wiki.heptabase.com/section)
- Heptabase 1.0 positions nested whiteboards, sections and mind maps with **auto-layout** as its tools for structure. — [Heptabase 1.0](https://wiki.heptabase.com/version-one)
- The Heptabase roadmap lists **"Whiteboard: Tidy up sections"** shipping in v1.104.0 on 2026-08-19, and MCP support for creating and organising whiteboards, sections, connections and mind maps. (Search extract.) — [Heptabase Roadmap](https://wiki.heptabase.com/roadmap)
- Heptabase mind maps can use cards as nodes. — [Heptabase Wiki: Mindmap](https://wiki.heptabase.com/mindmap); the Nov 2024 newsletter adds multi-select of mind-map nodes and a whiteboard location panel. — [Heptabase newsletter 2024-11-29](https://wiki.heptabase.com/newsletters/2024-11-29)
- **tldraw:** the frame-layout example re-lays out a frame's children with `editor.animateShapes` at a **220 ms duration with ease-in-out easing**. (From a search extract of the example page.) — [tldraw: Frame layout modes](https://tldraw.dev/examples/frame-layouts)
- **Kosmik:** described by a third party as an infinite canvas with a built-in browser and AI auto-tagging, letting users organise by visual grouping or tags. I found no auto-arrange documentation. — [Listicler: Kosmik](https://listicler.com/tools/kosmik)
- **Milanote:** a user praises its columns, where dropped images, notes and checkboxes fit into place automatically. The same user contrasts this with Obsidian Canvas groups, where you must resize the group by hand afterwards. — [Obsidian Forum](https://forum.obsidian.md/t/milanote-esque-functions/70000)
- **Eagle:** smart folders gather every image that matches the conditions you set, and colour is one condition, matched as "almost the same" or "similar". — [Eagle docs: Smart folders](https://docs-en.eagle.cool/article/559-smart-folders)
- Eagle's image list has a **Justified layout** (the default, no cropping) and a **Waterfall layout** (suited to long images and screenshots), switched with Alt+1 and Alt+2. — [Eagle docs: Switching layouts](https://docs-en.eagle.cool/article/555-switching-layouts)
- Eagle 2.0 rebuilt its colour-analysis algorithm and calls the colour filter one of its most important features. — [Eagle changelog](https://eagle.cool/changelog)
- **Cosmos:** "clusters" are collections made by users, like mood boards, and can be private or public. AI tags every saved item. Search works by keyword, hex colour or visual similarity. — [Wix Studio blog on Cosmos](https://www.wix.com/studio/blog/cosmos-app); Cosmos raised a $15M Series A and relaunched in January 2026 — [TBPN digest](https://tbpn-digest.vercel.app/story/2026-01-20/cosmos-raises-15m-series-a-to-build-a-creative-first-visual-search-engine-and-inspiration-driven-commerce-platform); Cosmos V2 brought a full redesign and free collaboration in April 2026 — [AlternativeTo](https://alternativeto.net/news/2026/4/cosmos-v2-launches-with-full-redesign-and-free-collaboration)
- **mymind:** the May 2025 Clusters update automatically organises saved content into **system-generated Base Clusters**, with sub-clusters planned. — [AlternativeTo](https://alternativeto.net/news/2025/5/mymind-debuts-enhanced-clusters-for-better-content-organization-and-search). mymind separately introduced **Stacks** on 2025-07-01; I did not look into what it does. — [mymind](https://mymind.com/%CB%97%CB%8F%CB%8B-introducing-stacks-%CB%8E%CB%97)
- **Pinterest board sections** have existed since November 2017 as sub-groups inside a board. Guides disagree on whether they're worth using. — [Simple Pin Media](https://www.simplepinmedia.com/pinterest-board-sections/)
- **Notion board view** groups cards by a property and supports a second layer of sub-grouping. One help page lists formula and relation as groupable; another says they aren't, so the pages conflict. — [Notion Help: Board view](https://www.notion.com/help/boards)

### Inferences
- Two families exist. **Spatial-canvas tools** (Miro, FigJam, Heptabase, tldraw) put a titled region around the group. **Library tools** (Eagle, Cosmos, mymind, Pinterest, Notion) treat a group as a filter, folder or column. Fovica's map sits in the first family but is fed by the second family's automatic tagging. Heptabase's "titles readable when zoomed out" and mymind's system-made clusters are the closest precedents.
- tldraw's 220 ms ease-in-out is a reasonable lower bound for re-layout of a few shapes. Moving about 120 items across a map probably needs longer, staggered motion. This is inference, not sourced.

### Gaps
- **Apple Freeform, Muse, Scrintal, Savee, Are.na (channels and connection views):** no useful sources surfaced within budget. I did not verify whether Muse is still maintained; check its status before citing it.
- Kosmik and Milanote animation: undocumented in what I found.
- Cosmos and Savee AI auto-grouping: I could not confirm that either has one. Cosmos clusters appear to be made by users.
- Whether Heptabase's "Tidy up sections" animates is undocumented.

## Q4. Photo libraries: Apple Photos and Google Photos zoom-to-regroup

### Takeaway
Apple Photos is the reference case for zooming between grouping levels. It has **Years, Months, Days and All Photos** views. Its pinch transition follows the user's fingers, keeps the photo under the pinch fixed, and crossfades the photos at the edges rather than flying them across the screen. Google Photos offers a similar pinch between layout densities (**Comfortable, Day, Month**), but I found no description of its animation.

### Cited Findings
- Apple's 2019 tech brief: the Photos tab has four views, **All Photos, Days, Months, Years**, each with a different level of curation. — [Apple Photos Tech Brief (PDF)](https://apple.com/ph/ios/photos/pdf/Photos_Tech_Brief_Sept_2019.pdf)
- MacStories' iOS 13 review describes several pinch-controlled zoom levels in All Photos and says the iPad shows the transitions best. — [MacStories](https://macstories.net/stories/ios-and-ipados-13-the-macstories-review/10)
- Picking a group in Months opens Days for that group, which reinforces the hierarchy. — [Six Colors](https://sixcolors.com/post/2019/09/13-features-of-ios-13-photos/)
- An essay on the iOS 26 Photos pinch transition, which it calls "a zoom and reflow", lists four choices:
  - the transition follows the fingers rather than a fixed duration
  - the photo under the pinch gets priority, on the assumption that it's where the user is looking
  - thumbnails change from square crops to their native aspect ratio as they grow
  - photos at the edges crossfade instead of moving in straight lines, which the author says would distract

  Its only criticism: the crossfades are not tied to the fingers, so you can't stop them partway. The author calls the transition "very precise". — [Unsung (aresluna)](https://unsung.aresluna.org/they-had-the-simplest-task-in-the-world/)
- Apple Community threads from early 2026 report that on iOS 26.2.1 the library grid no longer pinches out far enough to show year-level thumbnails. Users miss the old gradual pinch out to years and months. — [Apple Community](https://discussions.apple.com/thread/256238375); [Apple Community](https://discussions.apple.com/thread/256234546?page=1)
- Apple's archived CollectionViewTransition sample code uses a pinch to move between a grid and a stack, with a 1.0 s transition duration. — [Apple Developer sample](https://developer.apple.com/library/archive/samplecode/CollectionViewTransition/Listings/CollectionViewTransition_APLTransitionManager_m.html)
- **Google Photos:** pinch changes the library layout among **Comfortable, Day and Month**, which are also selectable from the overflow menu. One user says the yearly view was removed long ago. — [TestingCatalog](https://testingcatalog.com/how-to-change-grid-layout-on-google-photos-for-android); [Android Central forum](https://forums.androidcentral.com/threads/comfortable-view-in-google-photos.1000347)
- Google lowers grid density above 600 dp (tablets) and 1008 dp (laptops). — [Android Developers: Google Photos story](https://developer.android.com/stories/apps/google-photos?authuser=1)
- Day and Month layouts now show some thumbnails larger than others, and version 7.92.0 added a toggle to turn this off. — [Android Authority](https://androidauthority.com/google-photos-consistent-home-layout-apk-teardown-3709729)
- Google's web grid divides photos into sections by month. — [Google Design: Building the Google Photos Web UI](https://medium.com/google-design/45b714dfbed1)

### Inferences
- For Fovica's zoom from about 10 clusters down to individual items, the Apple pattern transfers directly:
  - tie the transition to the zoom gesture, not a timer
  - keep the item under the cursor fixed
  - move nearby items continuously, and crossfade items at the edges
  - change item shape (square crop to native aspect) as detail increases
- The 2026 backlash suggests users value continuous zoom across the whole hierarchy, and notice when a level is removed.

### Gaps
- Neither Apple nor Google publishes curves or timings for these transitions. Google Photos' motion is undescribed in the sources I found.
- Memories and People clustering visuals were not researched within budget.

## Q5. Grouping on the desktop: macOS Stacks

### Takeaway
macOS desktop Stacks gather loose files into groups by **kind, date or Finder tags**, turned on with **View > Use Stacks** (Control-Command-0). Apple documents the behaviour but not the animation.

### Cited Findings
- Apple says desktop stacks organise desktop files into groups. Turn them on with **View > Use Stacks** or Control-Command-0, and choose the grouping under **View > Group Stacks By**: kind, date, or tags. — [Apple Mac User Guide](https://support.apple.com/en-au/guide/mac-help/mh35846)
- 9to5Mac says stacks expand and collapse instantly with a single click. — [9to5Mac](https://9to5mac.com/2018/10/08/how-to-use-stacks-macos-mojave-video/)
- Background on Stacks history, including the Dock stacks that fan out: [Wikipedia: Stacks (Mac OS)](https://en.wikipedia.org/wiki/Stacks_(Mac_OS))

### Inferences
- A Stack represents a group compactly. It collapses into a single pile labelled by its group key, and expands in place when clicked. A similar model could work for Fovica's clusters at overview zoom.

### Gaps
- Apple publishes no written spec for the animation that slides files into a stack or fans them out. Describing it would need first-hand observation or video, which I did not do.

## Q6. What designers praise and criticise

### Takeaway
Praise goes to grouping that keeps itself tidy (Milanote columns, Heptabase titles readable at low zoom) and to transitions that follow the gesture and keep the user oriented (Apple Photos). Criticism centres on labels that collide or blend in at low zoom (Figma), AI sorting that fails or only handles one item type (Miro, FigJam), and removing zoom levels users relied on (Apple Photos on iOS 26).

### Cited Findings
- Milanote praised for columns that fit dropped items automatically; Obsidian Canvas groups criticised because they must be resized by hand. — [Obsidian Forum](https://forum.obsidian.md/t/milanote-esque-functions/70000)
- Figma section labels overlap and cover designs when zoomed out, and the label bubble blends into the section background. — [Figma Forum](https://forum.figma.com/suggest-a-feature-11/section-header-name-bubbles-obstructing-designs-and-other-section-names-28119)
- Apple Photos pinch transition praised as "very precise"; the only fault is crossfades that can't be stopped partway. — [Unsung](https://unsung.aresluna.org/they-had-the-simplest-task-in-the-world/)
- Year-level zoom regression on iOS 26 criticised. — [Apple Community](https://discussions.apple.com/thread/256238375)
- Miro Cluster by Keyword errors, with a suggested workaround of batches of 20 to 30 notes. — [Miro Community](https://community.miro.com/product-news-31/cluster-by-keyword-an-easy-intelligent-way-to-analyze-input-11735)
- FigJam sort ignores shapes with text; users request it for more object types. — [Figma Forum](https://forum.figma.com/suggest-a-feature-11/suggestion-allow-ai-organization-of-more-than-sticky-notes-in-figjam-40029)

### Inferences
- Design rules for Fovica that these sources support:
  - group labels that stay readable at overview zoom but never cover content, with contrast independent of the group's fill
  - a regrouping transition tied to the gesture, with the focal item kept fixed
  - automatic grouping presented as an editable draft
  - consistent behaviour for every item type: images, fonts, PDFs and URLs alike

### Gaps
- I did not find Twitter/X threads or longer design-blog critiques specifically about grouping animation in Miro or FigJam. Evidence of praise and criticism is mostly forum posts and one essay.
