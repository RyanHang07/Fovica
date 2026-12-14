# Data journalism and explorable pieces that regroup dots into clusters, and how they were built

Scope note: NYTimes.com and FlowingData.com both blocked automated fetching (NYT: "unable to fetch"; FlowingData: HTTP 403). I could not watch any of the NYT or FlowingData animations. Everything said about them below comes from secondary descriptions or tutorials that cite them, and is marked that way. Primary technical write-ups I did read in full: Vallandingham (2012 and the D3 v4 rewrite), Beshai (2017 canvas, 2017 regl, 2019 deck.gl), Bostock "Object Constancy" (2012), Heer & Robertson InfoVis 2007 (full PDF text), and Shirley Wu's Hamilton process write-up (2017).

## 1. NYT regrouping pieces (budget bubbles 2012, "How Different Groups Spend Their Day" 2009, "512 Paths" 2012): how were they built?

### Takeaway
The 2012 Obama budget bubbles (Shan Carter, NYT) are the canonical "bubbles split into groups" piece. It was built with D3. Per Vallandingham, D3's force layout drove "the transitions, animations, and collisions." Its signature move is that a bubble splits when it divides into sub-types and the swarm re-sorts into labelled groups. "How Different Groups Spend Their Day" (2009) and "512 Paths" are not dot-regrouping pieces as far as the sources describe. The first is a time-use interactive filtered by demographic group; the second (from memory, unverified) is a decision tree.

### Cited Findings
- The NYT 2013 budget proposal interactive (Feb 2012, Shan Carter) offers "four distinct views" of the budget. In its transitions "the existing bubble itself divides into the two types." Bubbles are coloured by proposed cut or increase, and clicking the view buttons regroups them. — [SCU dataviz blog](https://blogs.scu.edu/dataviz/?p=63); [FlowingData, Feb 15 2012](https://flowingdata.com/2012/02/15/slicing-obamas-2013-budget-proposal-four-ways/) (search snippet, not fetched)
- FlowingData says the piece was largely "handled with Mike Bostock's D3." — [FlowingData](https://flowingdata.com/2012/02/15/slicing-obamas-2013-budget-proposal-four-ways/) (search snippet)
- Shan Carter gave a lightning talk on "the process behind the Obama spending bubbles." FlowingData posted the slides on Feb 22 2012, but I could not retrieve them (403). — [FlowingData](https://flowingdata.com/2012/02/22/bubble-talk-slides)
- Vallandingham (Feb 21 2012) wrote his tutorial as a reverse-engineering of this piece. He says the NYT chart has "nice, organic, animations, and smooth transitions" and that D3's force layout powers it. He also notes that FlowingData commenters questioned whether bubbles were the right encoding. — [Vallandingham, Creating Animated Bubble Charts in D3 (2012)](https://vallandingham.me/bubble_charts_in_d3.html)
- Mike Bostock and Shan Carter discuss NYT graphics and D3 in Data Stories episode 22 (not listened to). — [Data Stories #22](https://datastori.es/data-stories-22-nyt-graphics-and-d3-with-mike-bostock-and-shan-carter/)
- "How Different Groups Spend Their Day" was published July 31 2009 and uses 2008 American Time Use Survey data. It filters by gender, race, age, education and employment at 10-minute resolution. FlowingData credits Shan Carter, Amanda Cox, Kevin Quealy and Amy Schoenfeld; a reprint of the companion article lists only Cox, Quealy and Schoenfeld. — [FlowingData 2009](https://flowingdata.com/2009/08/10/how-people-in-america-spend-their-day/); [SmartDataCollective](https://www.smartdatacollective.com/?p=4261)

### Inferences
- Based on the "bubble divides into two types" description, the budget piece probably pre-split nodes, giving each sub-item its own node that starts at the parent's position, so a split reads as cell division and not as a teleport. This is inference, not documented.
- For Fovica, the budget piece's key lesson is to keep the same marks (object constancy) and change only the attractor targets plus a few labelled group headers per view.

### Gaps
- Carter's slides and the original NYT source could not be fetched, so the exact force parameters, bubble count, transition timing, and label behaviour of the NYT original are undocumented here.
- I found no source describing "512 Paths to the White House" (2012) as a dot-regrouping animation. From memory, it is a branching tree of state outcomes, not verified in this session.
- From memory, "How Different Groups Spend Their Day" is a stacked-area streamgraph with no regrouping dots. I could not verify this because NYT blocks fetching.

## 2. Pudding, FiveThirtyEight, Reuters, Bloomberg, WaPo, FT: who regroups dots, and do they describe the technique?

### Takeaway
The Pudding's Hamilton piece (Shirley Wu, 2017) is the best-documented case. It used a D3 force intro that "explodes out and zooms back together" and switched from SVG to Canvas at roughly 1,700 elements because scrolling lagged. I found no first-party Reuters, Bloomberg, WaPo or FT write-up describing regl/WebGL dot regrouping. The closest newsroom artefact is an FT journalist's public gist "Animating 50,000 points with WebGL."

### Cited Findings
- **Hamilton (Shirley Wu, The Pudding × Data Sketches, March 2017):**
  - Wu first drew one dot per line and found it "messy and abundant." She then grouped consecutive lines by the same singer into a single mark, drawn as circles or long, narrow bars. — [datasketch.es process write-up](https://www.datasketch.es/project/an-interactive-visualization-of-every-line-in-hamilton)
  - The intro uses D3's (then new) force layout. Dots scatter, explode out, and come back together. The layout moves from a vertical by-song view to a horizontal view with theme arcs, and scrolling highlights the song being discussed. — [datasketch.es](https://www.datasketch.es/project/an-interactive-visualization-of-every-line-in-hamilton)
  - Performance: at about 1,700 SVG path elements, scrolling lagged. On Sarah Drasner's advice ("Canvas! You need Canvas.") Wu converted everything to Canvas, with a hidden canvas for hover hit detection. A retina bug followed: both canvases were scaled 2x but hover lookups were not, so tooltips appeared at about half the true x and y. — [datasketch.es](https://www.datasketch.es/project/an-interactive-visualization-of-every-line-in-hamilton)
  - Filter-state design: each mark has four states: selected, highlighted by another filter, present but grey, and absent with a dotted outline. Characters filter with AND, conversations and themes with OR. — [datasketch.es](https://www.datasketch.es/project/an-interactive-visualization-of-every-line-in-hamilton)
  - On clarity: Wu deliberately made the intro long to "ease them in slowly" for readers new to this kind of chart, and used animation to "delight the viewer to stick around." She removed a staff-based timeline because it "created confusion" in testing, and dropped diamond glyphs for recurring phrases as "too cluttered" next to the colour coding. — [datasketch.es](https://www.datasketch.es/project/an-interactive-visualization-of-every-line-in-hamilton)
  - It won the 2017 Information is Beautiful Awards bronze in Art, Entertainment & Pop Culture. — [IIB showcase](https://www.informationisbeautifulawards.com/showcase/2346); [Wikipedia: Shirley Wu](https://en.wikipedia.org/wiki/Shirley_Wu)
- **Film Dialogue (Hanah Anderson & Matt Daniels, Pudding, April 2016):** covers about 2,000 screenplays, with one dot per film arranged by share of male dialogue. 1,513 films are over 60% male, and 22% of films give women the most dialogue. Construction details were not found. — [The Pudding](https://pudding.cool/2017/03/film-dialogue/); [Matt Daniels FAQ](https://medium.com/@matthew_daniels/faq-for-the-film-dialogue-by-gender-project-40078209f751)
- **FT:** John Burn-Murdoch's public gist, "Animating 50,000 points with WebGL," includes a WebGL toggle (search snippet only; not opened). — [gist](https://gist.github.com/johnburnmurdoch/87f26ebff0609915e7c2fb9a535e36af)
- **Reuters:** profiles describe the team as collaborative and deadline-driven but say nothing about a regl dot pipeline. — [Design Week 2020](https://www.designweek.co.uk/issues/27-january-2-february-2020/in-house-teams-how-reuters-graphics-visualises-catastrophic-world-events/); [Online Journalism Blog 2020](https://onlinejournalismblog.com/2020/12/16/striking-the-balance-between-graphic-design-and-data-journalism-design-is-a-conversation/)
- Eurostat's open-source `regl-map-animation` animates point data on a map and turns it into a bar chart. It credits Peter Beshai's regl tutorial as inspiration. — [npm regl-map-animation](https://www.npmjs.com/package/regl-map-animation)

### Inferences
- Wu's switch at about 1,700 elements is a useful data point: SVG/DOM falls over in the low thousands, and Canvas 2D handles thousands. Fovica's Canvas 2D choice is sound for its corpus size (120 assets now, and even 10k would be fine; see Beshai below).
- Wu's four-state filter scheme (selected / co-highlighted / present-grey / absent-outline) maps directly onto "light up the answer to a question" without moving anything.

### Gaps
- No primary source found for a Reuters regl dot-regrouping piece. The premise that Reuters uses regl for thousands of moving dots is unverified here.
- No regrouping-technique write-ups were found for FiveThirtyEight, Bloomberg or the Washington Post within the search budget.
- "The Language of Hip Hop" was not researched (out of budget).

## 3. Award winners whose central interaction is clustering or regrouping

### Takeaway
"A Day in the Life of Americans" (Nathan Yau, FlowingData, Dec 2015) is the archetype of dots migrating between named activity clusters. It shows 1,000 simulated people driven by a minute-by-minute Markov model and laid out as a force-directed "moving bubbles" chart. Hamilton (IIB 2017 bronze) is the clearest award winner with a documented force-regroup technique.

### Cited Findings
- **A Day in the Life of Americans (2015):** Yau tabulated activity-to-activity transition probabilities for every minute of the day, giving 1,440 transition matrices that model a day as a time-varying Markov chain. He then simulated one day for 1,000 representative Americans. — [FlowingData 2015](https://flowingdata.com/2015/12/15/a-day-in-the-life-of-americans/) (via search snippet; page returned 403)
- FlowingData's "Moving Bubbles" chart type is described as a force-directed graph in which bubbles move between clusters to show grouping over time. FlowingData has a members' tutorial, "Make a Moving Bubbles Chart to Show Clustering and Distributions." — [FlowingData chart type: Moving Bubbles](https://flowingdata.com/charttype/moving-bubbles) (search snippet)
- Follow-ups reuse the form: "A Day in the Life: Work and Home" (2017, ATUS 2011–2015, listed in the IIB showcase) and "Women and Men" (2019). — [IIB showcase: This is an American Workday](https://www.informationisbeautifulawards.com/showcase/1901-this-is-an-american-workday); [FlowingData 2017](https://flowingdata.com/2017/05/17/american-workday/)
- Hamilton: IIB 2017 bronze (see section 2).

### Inferences
- From memory, not verified this session: in A Day in the Life, each activity is a fixed, labelled cluster centre arranged roughly in a ring, dots are coloured by their current activity, and a clock with per-cluster percentages drives the timeline. Dots re-target one at a time as their simulated person changes activity, so motion is continuous and sparse rather than everything moving at once. That sparseness is likely why 1,000 moving dots stay readable.
- For Fovica, about 10 fixed, named cluster anchors (labels stay put) with dots that move between them is exactly the Moving Bubbles grammar. Labels anchored to stationary cluster centres never have to move.

### Gaps
- Malofiej, SND and Kantar winners were not checked (out of budget). No confirmed award record was found for "A Day in the Life of Americans" itself.
- Exact force parameters, colours and timings for A Day in the Life could not be verified because FlowingData returned 403.

## 4. Implementation write-ups: force-to-cluster targets, interpolation, regl/WebGL, deck.gl

### Takeaway
There are two families of technique. (a) Physics: swap the forceX/forceY target for each node to its cluster centre, then reheat the simulation with alpha(1).restart(). This gives organic, jostling motion with no explicit duration. (b) Tweening: precompute each layout's target x,y, then interpolate start to end with cubic in-out over about 1–1.5 s. Use Canvas 2D for up to roughly 5–10k points and regl/WebGL shaders (`mix()` in the vertex shader) for 100k. Per-point delays (staggering) turn a mass jump into a readable wave.

### Cited Findings
**Vallandingham, "Creating Animated Bubble Charts in D3" (Feb 21 2012, D3 v2/v3, NYT-budget style)**
- Settings: `gravity(-0.01)`, charge per node `-Math.pow(d.radius, 2.0) / 8` (bigger bubbles repel more, which avoids overlap without collision detection), and `friction(0.9)` ("really velocity decay"). — [vallandingham.me (2012)](https://vallandingham.me/bubble_charts_in_d3.html)
- A custom tick pulls nodes toward the centre or toward per-year centres. Damper is `0.1`, the centre pull is scaled by `(damper + 0.02) * alpha`, and the year pull is multiplied by `1.1` to speed the split. Alpha starts at about 0.1 and the simulation stops around 0.005. Year centres sit at width/3, width/2 and 2·width/3, all at height/2. — [vallandingham.me (2012)](https://vallandingham.me/bubble_charts_in_d3.html)
- He calls the post "very old and no longer represents the current state of how to use D3 properly." — [vallandingham.me (2012)](https://vallandingham.me/bubble_charts_in_d3.html)

**Vallandingham, D3 v4 rewrite**
- Settings: `velocityDecay(0.2)`, and `forceX` and `forceY` at strength `0.03` toward the centre. He prefers these to forceCenter so nodes "jostle." Charge is `forceManyBody` with strength `-forceStrength * r^2`. The tick handler sets cx/cy, with no tweened transitions. — [vallandingham.me (v4)](https://vallandingham.me/bubble_charts_with_d3v4.html)
- To split, replace the x force (`simulation.force('x', d3.forceX().x(d => yearCenters[d.year].x))`), keep y and charge, then call `simulation.alpha(1).restart()`. — [vallandingham.me (v4)](https://vallandingham.me/bubble_charts_with_d3v4.html)
- The NYT-style approach also commonly uses `d3.forceCollide` to prevent overlap. — [Columbia Journalism School tutorial](https://data.journalism.columbia.edu/content/making-interactive-bubble-chart-d3-v-4) (search snippet)

**Peter Beshai, "Smoothly animate thousands of points with HTML5 Canvas and D3" (Bocoup, Mar 16 2017)**
- The demo has 7,000 points. Performance degrades around 5,000–10,000, and he recommends WebGL/regl beyond that. Each transition takes 1,500 ms with `d3.easeCubic`. — [Bocoup](https://bocoup.com/blog/smoothly-animate-thousands-of-points-with-html5-canvas-and-d3)
- Each point stores source (sx, sy) and target (tx, ty). On each d3-timer tick it computes `x = sx*(1-t) + tx*t` and redraws, stopping when t reaches 1. Layouts (grid, phyllotaxis, spiral, sine) are pure functions that set targets. The core idea is "a draw function that draws points at their current position." There is no staggering. — [Bocoup](https://bocoup.com/blog/smoothly-animate-thousands-of-points-with-html5-canvas-and-d3); [gist](https://gist.github.com/pbeshai/51d05995c5410a52116f89738144c622)

**Peter Beshai, "Beautifully animate points with WebGL and regl" (May 2017)**
- The demo has 100,000 points. He notes that 2D canvas "doesn't scale too well beyond 10,000 points" and must fit in about 17 ms per frame. — [peterbeshai.com](https://peterbeshai.com/blog/2017-05-26-beautifully-animate-points-with-webgl-and-regl/)
- Per-point attributes are `positionStart`, `positionEnd`, `colorStart` and `colorEnd`. The vertex shader computes `t = clamp(elapsed/duration, 0, 1)`, applies a GLSL `easeCubicInOut` (ported from d3-ease, also available via glslify), then calls `mix(start, end, t)` for both position and colour. The CPU only updates uniforms. — [peterbeshai.com](https://peterbeshai.com/blog/2017-05-26-beautifully-animate-points-with-webgl-and-regl/)

**Peter Beshai, deck.gl point animation (Aug 10 2019)**
- The demo animates 17,000+ US public libraries. A custom `DelayedPointLayer` uses `getDelayFactor(d)` in [0,1], for example a `scaleLinear` over longitude with range [1,0], which gives a right-to-left wipe. `animationProgress` runs 0 to 1, and `pointDuration` (e.g. 0.25) is each point's share of the timeline, so the last point starts at `1 - pointDuration`. The total is 3,000 ms via anime.js. A simpler demo uses deck.gl's built-in prop transitions with 3,000 ms and `d3.easeBackInOut` on radius. Additive blending (ONE/ONE, depth test off) produces a glow. — [peterbeshai.com 2019](https://peterbeshai.com/blog/2019-08-10-deckgl-point-animation/); [GitHub repo](https://github.com/pbeshai/deckgl-point-animation)
- deck.gl's built-in transitions animate a layer prop "from the old value to the new value." More advanced effects need external animation code. — [deck.gl docs](https://deck.gl/docs/developer-guide/animations-and-transitions)

### Inferences
- Physics vs tween for Fovica: physics (re-targeted forceX/forceY plus collide) looks organic and handles overlap for free, but its duration and settle point are non-deterministic. That conflicts with Fovica's "deterministic home" commit. A hybrid is common: run the simulation offline to convergence for each target grouping, then tween from current to settled positions with cubic in-out over about 1 s. You get organic final packing with deterministic, timed motion.
- At Fovica's scale (120 to a few thousand items), Canvas 2D with per-frame lerp is entirely sufficient. regl/WebGL only matters past roughly 10k.
- Beshai's `getDelayFactor` maps directly onto staggering by distance from the target cluster, or by cluster order, which gives a "wave" that is legible and also reduces occlusion (Heer & Robertson, below).

### Gaps
- Bostock's "Multi-Foci Force Layout" / clustered force blocks and his Observable "animated transitions" notebooks were not fetched within the budget.
- No Observable notebook was verified that specifically morphs between force layouts.

## 5. Labels, colour, motion order, and what makes regrouping understandable

### Takeaway
The research basis is Heer & Robertson (InfoVis 2007). Animated transitions beat static cuts. Simple staging helps mainly by reducing occlusion. Use slow-in slow-out easing, about 1 s per stage, staggering to reduce overlap, and alpha fades for entering and exiting items, and keep marks the same throughout (object constancy). Over-staging (four or more stages) increased errors, and test subjects laughed at it. Labels and axes should fade in and out rather than fly.

### Cited Findings
- Design principles (Heer & Robertson 2007, Apprehension section):
  - "Group similar transitions" (Gestalt common fate).
  - "Minimize occlusion."
  - "Maximize predictability," which implies slow-in slow-out timing.
  - "Use simple transitions": translation and expand/contract are easier to follow than rotation.
  - "Use staging for complex transitions."
  - "Make transitions as long as needed, but no longer," citing Robertson et al.'s recommendation of about 1 second.
  - [Heer & Robertson 2007 PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- All DynaVis animations use slow-in slow-out timing. Filtered items enter and exit by alpha blending, which avoids "non-meaningful" movement. For sorting, occlusion hurt tracking "particularly when three or more items overlapped." Staggering (small onset delays) gave "small but noticeable decreases in the amount of overlap." Axis labels and gridlines fade in and out when the scale changes. — [Heer & Robertson 2007](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- Experiment 1 used 1.25 s animated transitions. Animation was significantly better than static in all conditions, and staged beat direct except for timestep scatter plots. Experiment 2 used longer durations. Subjects said they "preferred slower animations," and the authors recommend "timing each stage around a full second, rather than around a half-second each." Heavy multi-stage animations (four-stage donut, stacked bars) increased error, and "most subjects laughed upon first viewing" one. Conclusion: "simple staging proved beneficial, though the advantages are not overwhelming," likely "largely due to minimizing occlusion." They suggest alpha blending and outlining marks as further occlusion aids. — [Heer & Robertson 2007](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- A later reading (Kim et al. 2019, via search snippet) says multi-stage animations were preferred but did not significantly outperform single-stage ones. — [search result summary of CGF 2019 / UW lecture](https://courses.cs.washington.edu/courses/cse442/18au/lectures/CSE442-Animation.pdf)
- Bostock, "Object Constancy" (May 16 2012): tracking a mark through a transition replaces label re-scanning. Data-join key functions let update elements move, resize and relabel while enter and exit elements fade. Joining by index "can mislead." "Animation should be meaningful," and unrelated datasets should cross-fade or cut instead. — [bost.ocks.org/mike/constancy](https://bost.ocks.org/mike/constancy/)
- Shirley Wu: a long, slow intro to teach the encoding, colour reserved for character identity, and clutter (extra glyphs) removed when it competed with colour. — [datasketch.es](https://www.datasketch.es/project/an-interactive-visualization-of-every-line-in-hamilton)

### Inferences
- A motion order consistent with the evidence, for a Fovica "question to regroup" moment:
  1. Fade out old cluster labels and non-matching emphasis (about 150–250 ms).
  2. Move the dots with cubic in-out easing over about 0.8–1.2 s, staggered by a small per-dot delay (for example a 0–30% delay factor by cluster or by distance).
  3. Fade in new labels at the settled cluster centroids.

  This follows Heer & Robertson's fade-for-enter/exit, stagger-for-occlusion and about-1-s-per-stage findings plus Bostock's object constancy. It is not a recipe any single source prescribes.
- For "light up" queries, highlighting without moving (Wu's four-state scheme, and Fovica's single cyan signal colour against greyed non-matches) should be the default. Reserve regrouping for when the grouping itself changes, per Bostock's "animation should be meaningful."
- Keep about 10 cluster labels anchored to fixed centres where possible, as in A Day in the Life (from memory). Labels that never move are the cheapest way to avoid label fly-around.

### Gaps
- None of the sources found states explicit label fade durations. The values in the motion-order inference above are my suggestions, not documented numbers.
- Critic commentary on why the NYT budget bubbles read clearly was not retrieved beyond FlowingData commenters' doubts about bubble encoding (via Vallandingham).
