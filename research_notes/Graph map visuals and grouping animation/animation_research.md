# Animated transitions for graphs, clusters and grouped data: evidence for timing, staging and the mental map

Scope: what visualization and HCI studies say about when animated transitions help, how to stage and time them, and how to keep the viewer's mental map. Written for Fovica's regrouping animation (about 10 named clusters, about 120 nodes, GSAP tweens).

Source status:
- **Read in full text this session:** Heer & Robertson 2007, Dragicevic et al. 2011, Robertson et al. 2008, Friedrich & Eades 2002 and Tversky et al. 2002. I extracted these from the PDFs with pdftotext.
- **Seen only as an abstract or search snippet:** Archambault et al. 2011, Chevalier et al. 2014, Bach et al. 2014 and Rodrigues et al. 2024. These are marked as such below.
- **Second-hand:** marked "(second-hand)".

---

## 1. Heer & Robertson (InfoVis 2007): staging, durations, and when animation beats static

### Takeaway
Animated transitions between statistical graphics beat static transitions on both object tracking and estimating value change. **Simple** staging (for example, rescale the axis, then move the values) helped a little and was strongly preferred. **Heavy** staging ("do one thing at a time", with many sub-stages) increased error. The tested durations were 1.25 s for the whole transition, then 2 s for multi-stage transitions. The authors recommend about **1 s per stage**, not about 0.5 s.

### Cited findings
- **Study design.**
  - 24 participants.
  - Experiment 1 (object tracking): 3 s of the initial view, then either a static transition or a **1.25 s** animated one; the display was masked 3 s after the transition started.
  - Experiment 2 (estimating value change): animations were "lengthened to **2 seconds** … to comfortably accommodate the multi-staged animations."
  - [Heer & Robertson 2007 PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Animation beat static in every Experiment 1 condition** (RM-ANOVA F(2,286) ≥ 22.03, p < 0.001). Staged animation beat direct animation significantly for Zoom & Filter (p = .026), and marginally for Sort Bars (p = .051) and Bar→Donut (p = .071) — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Where staging hurt.** The only Experiment 1 case where staging raised error was a timestep in a scatter plot (p = .002): "two transitions (a rescale and then movement) in a short time period, potentially compounding opportunity for error." The authors hypothesise that "multiple stages with shorter durations provide more opportunities for losing targets." — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Explicit timing recommendation:** "we endorse the use of staged animation for scatter plots, but recommend timing each stage around a full second, rather than around a half-second each." Participants also said they "preferred slower animations." — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Heavy staging failed.** Multi-stage stacked-bar and donut transitions, in which objects never change position and value at the same time, increased error. They were also the only cases where staging was not significantly preferred. The authors conclude "it is preferable to minimize unnecessary motion than perform 'do one thing at a time' staging." Most participants laughed the first time they saw the multi-staged stacked-bar transition. — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Preferences.** Staged animation was preferred to direct animation, and direct animation to static; staged beat direct with p < 0.003 for all transitions except the two heavily staged ones. Mean Likert ratings (5-point): "easier to understand" M = 4.20, "fun and engaging" M = 4.54. — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Why staging helped:** "Simple staging proved beneficial, though the advantages are not overwhelming … We suspect this was largely due to minimizing occlusion." — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **More elements, more error.** Tracking error increased with the number of elements in most transitions. — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Design principles the paper states:**
  - Congruence: keep semantic and syntactic consistency, and respect the semantics of the change.
  - Apprehension: group similar transitions (Gestalt common fate); minimise occlusion; maximise predictability (which favours slow-in/slow-out); use simple transitions ("translation and divergence … easier to understand than rotation"); use staging for complex transitions.
  - "Make transitions as long as needed, but no longer." Citing Robertson et al.'s polyarchy work, they recommend about 1 s, with faster transitions possible for minimal movement.
  - All DynaVis animations used slow-in/slow-out.
  - [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Enter and exit.** Filtered items were faded in and out with alpha blending (not grown or dropped) to avoid "non-meaningful changes." Old axis labels fade out first, then new ones fade in. — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Staggering in sorting.** Direct sorting created occlusion "particularly when three or more items overlapped," so DynaVis added small staggered onset delays. This was a design observation, not a tested condition. — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **When not to animate:** "animation is only appropriate when there is a data dimension shared between the starting and ending states … In such cases, we advocate using either static or dissolve transitions." — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Polyarchy precedent (second-hand, as cited by Heer & Robertson).** In Robertson et al.'s polyarchy studies, simple transitions (translation rather than rotation) of about 1 s performed best, "though user preferences varied." — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **Limitation the authors state:** no pauses were inserted between stages other than the pause slow-in/slow-out provides. Timing and dwell times need more study. — [same PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)

### Inferences
- For a Fovica regroup, use at most two or three **meaningful** stages (exit, move, enter), not one stage per property. Give the main movement stage about 0.6–1 s, and avoid squeezing several stages into about 1 s total.
- If the before and after views share no dimension (for example, a totally different query), a crossfade is the evidence-backed choice over motion.

### Gaps
- The stimuli were bar, pie and scatter charts with 2 tracked targets, not node-link maps or clusters. The size condition was small, a few to tens of marks; I did not extract the exact counts.

---

## 2. Robertson et al. (InfoVis 2008), "Effectiveness of Animation in Trend Visualization": when animation hurts

### Takeaway
Gapminder-style trend animation (as opposed to transition animation) was the **least effective** form for analysis: slowest, and less accurate than small multiples. It was fastest for presentation and was rated most fun and exciting, but participants found it confusing ("the dots flew everywhere").

### Cited findings
- **Accuracy.** Small multiples were significantly more accurate than animation (p < .001). Traces could not be distinguished from either. — [Robertson et al. 2008 PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf)
- **Analysis time.** Animation took 83.10 s, versus 45.69 s for small multiples (about 82% slower) and 55.01 s for traces (about 51% slower); both p < .001. — [same PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf)
- **Presentation time.** Animation took 15.80 s, versus 25.30 s for small multiples and 27.80 s for traces. — [same PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf)
- **Stimulus.** The animated play-through lasted 10 s. Ratings showed participants found the animation speed neither too fast nor too slow. — [same PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf)
- **Authors' conclusion:** a clean story can be confused "by having too many data points, by data points that reverse their tracks over time, or by having points that do not move in synchrony." For analysis, static depictions were more effective. — [same PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf)
- **Authors' distinction:** "Unlike transition animations, which primarily help the user stay in context, trend animation conveys meaning." — [same PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf)

### Inferences
- Fovica's regroup is a **transition** animation (keeping context), not a trend animation, so the Heer & Robertson evidence applies more directly. Robertson et al. still warn against non-synchronous, many-object, crossing motion. Clusters moving as coherent units (in synchrony) fit their advice.
- Do not make the user *analyse* from the motion. The settled end state should be readable on its own.

### Gaps
- I did not extract the participant count from the full text.

---

## 3. Tversky, Morrison & Bétrancourt (2002), "Animation: can it facilitate?"

### Takeaway
Many claimed benefits of animation disappear once animated and static graphics carry **equivalent information**. Animation helps only when it obeys **Congruence** (change over time maps onto the concept) and **Apprehension** (the motion can be perceived and understood). Animation that is interactive, slow and schematic is favoured.

### Cited findings
- **Congruence Principle:** "The structure and content of the external representation should correspond to the desired structure and content of the internal representation." — [Tversky et al. 2002 PDF](https://hci.stanford.edu/courses/cs448b/papers/Tversky_AnimationFacilitate_IJHCS02.pdf)
- **Apprehension Principle:** "The structure and content of the external representation should be readily and accurately perceived and comprehended." — [same PDF](https://hci.stanford.edu/courses/cs448b/papers/Tversky_AnimationFacilitate_IJHCS02.pdf)
- "Most, if not all, of the successes of animation seem to be due to advantages in extra information conveyed or additional procedures, rather than the animation of the information per se." — [same PDF](https://hci.stanford.edu/courses/cs448b/papers/Tversky_AnimationFacilitate_IJHCS02.pdf)
- **Interactivity** (stop, start, replay, controlling speed) "may be the key to overcoming the drawbacks of animation." — [same PDF](https://hci.stanford.edu/courses/cs448b/papers/Tversky_AnimationFacilitate_IJHCS02.pdf)

### Inferences
- In Fovica, the motion's meaning is "these references now belong to this group." That is congruent, because the change in membership is the content. Purely decorative motion (drifting, bouncing) has no congruence justification.
- Interruptibility is the cheap form of interactivity here: a new query mid-tween should retarget smoothly rather than queue up.

### Gaps
- This is a review of instructional-animation studies, not of data-vis transitions. It gives no numeric timing guidance.

---

## 4. Dynamic graph drawing and the mental map

### Takeaway
- Staged graph animation goes: fade out removed elements → coherent, rigid motion of the whole → individual node moves → fade in added elements. This is long-standing design guidance (Friedrich & Eades) and was later used and evaluated in GraphDiaries.
- Controlled studies show **mixed value for mental-map preservation**. Archambault et al. found that preserving stable layout had little effect on errors or time. Animation was more accurate than small multiples on "what was added" tasks, but slower overall.

### Cited findings
- **Friedrich & Eades (JGAA 2002), "Graph Drawing in Motion": criteria.** Movements easy to follow; movements structured (uniform, symmetric, rigid-like); smooth transitions; avoid displaying non-existent structures; each frame should be a good drawing. — [Friedrich & Eades 2002 PDF](https://jgaa.info/index.php/jgaa/article/download/paper57/2914)
- **Friedrich & Eades: measures.** Minimise temporary edge crossings; keep a minimal distance between nodes that do not move uniformly; maximise structured movement; minimise path length; adequate speed. On speed: "If the speed is too slow the user will become impatient … If it is too fast the user will not be able to keep track of the nodes." — [same PDF](https://jgaa.info/index.php/jgaa/article/download/paper57/2914)
- **Friedrich & Eades: stages.** (3.1) hide vanishing nodes and edges, for example by fading out; (3.2) a rigid-motion stage, an affine transformation of the whole drawing that brings nodes as close as possible to their targets; (3.3) move nodes to their final positions (straight-line or force-directed paths); (3.4) show new elements, either in one step or with a slower fade-in. The paper gives no user study and no durations. — [same PDF](https://jgaa.info/index.php/jgaa/article/download/paper57/2914)
- **Friedrich & Houle (second-hand, via search snippet).** Straight-line node motion often gave poor results, which motivated cluster-based movement. — [JGAA listing](https://jgaa.info/index.php/jgaa/article/view/paper57)
- **Bach, Pietriga & Fekete, GraphDiaries (IEEE TVCG 2014; abstract only).**
  - Features: staged animated transitions, difference highlighting, small multiples and adaptive layout stability.
  - Compared with a flip-book and with linear-interpolation animation, it "outperforms them in terms of both task time and errors for several of these tasks."
  - [record](https://bvbvf1.bib-bvb.de/vufind/PrimoRecord/cdi_hal_primary_oai_HAL_hal_00906597v1); [Bach thesis](https://aviz.fr/~bbach/homepage/benjamin-bach_thesis_2014.pdf)
- **Second-hand, unverified timings attributed to the Bach et al. 2012 precursor paper ("Temporal Navigation in Dynamic Networks"), via a search-result summary:** removed elements fade out over **300 ms**, layout transition **600 ms**, new elements appear over **300 ms**. Links are not animated. I could not open the full text to confirm. — [academia.edu listing](https://www.academia.edu/2845461/Temporal_Navigation_in_Dynamic_Networks)
- **Archambault, Purchase & Pinaud (IEEE TVCG 2011).** Small multiples were significantly faster than animation overall and on each of 5 tasks. Animation had significantly fewer errors on tasks about which nodes and edges were added in the same timeslice. Preserving the mental map "had little influence in terms of error rate and response time." Design: within-subjects; animation vs small multiples × mental map on/off; datasets Threads2 and Vast. — [Swansea record](https://cronfa.swansea.ac.uk/Record/cronfa13909); [PubMed](https://pubmed.ncbi.nlm.nih.gov/20498503/)

### Inferences
- The Friedrich & Eades rigid-motion stage maps naturally onto Fovica: move each **cluster as a unit** first (translate its centroid), then let members settle. This turns about 120 independent motions into about 10 group motions, using common fate.
- A 300 / 600 / 300 ms (exit / move / enter) budget, about 1.2 s in total, matches the about 1–1.25 s range Heer & Robertson tested. Treat it as a starting point to tune, not a validated optimum.
- Archambault's null result on mental-map preservation is about *between-timeslice layout stability* in comprehension tasks. It does not license random relayout. A deterministic home layout (already Fovica's choice) still serves re-finding things across sessions.

### Gaps
- **Misue, Eades, Lai & Sugiyama (1995)**, "Layout adjustment and the mental map" (JVLC). From prior knowledge only, not verified this session: it defines mental-map preservation through orthogonal ordering, proximity (clusters) and topology.
- **Diehl & Görg (2002)**, offline dynamic graph drawing (Foresighted Layout). Not retrieved this session; no findings recorded.
- I could not retrieve the GraphDiaries full text, so its per-stage timings and effect sizes are unverified.

---

## 5. Staggering and temporal distortion (easing) for object tracking

### Takeaway
- **Staggering does not help** multiple object tracking and may hurt, because it destroys common-motion grouping and the predictability of when each object starts.
- **Slow-in/slow-out** (ease-in-out) significantly improved single-object tracking over constant, fast-in/fast-out and adaptive pacing in 1 s transitions.

### Cited findings
- **Chevalier, Dragicevic & Franconeri (IEEE TVCG 2014; abstract and summaries only).**
  - Main result: staggering has "a negligible, or even negative, impact on multiple object tracking performance."
  - Their simulations show staggering can reduce crowding in dot-cloud transitions.
  - Proposed costs: "a loss of common-motion grouping information about which objects travel in similar paths, and less predictability about when any specific object would begin to move."
  - [HAL record](https://hal.archives-ouvertes.fr/hal-01054408v1); [author materials](https://www.cs.toronto.edu/~fanny/animations/index.html)
- **Dragicevic, Bezerianos, Javed, Elmqvist & Fekete (CHI 2011), "Temporal Distortion for Animated Transitions".**
  - Setup: 12 participants; 2,280 trials. Point-cloud transitions with 200 points (generated) or 1,038 points (real); 16 px squares in an 800 × 800 px area. **Animations lasted one second**, at 60 Hz. Single-target tracking.
  - Error: slow-in/slow-out was significantly more accurate than every other technique across distractor profiles (generated data F(3,33) = 35.1, p < .0001).
  - Fully correct answers, generated data: slow-in/slow-out 38%, constant 31%, fast-in/fast-out 15%, adaptive 14%.
  - Fully correct answers, real data: slow-in/slow-out 36%, adaptive 34%, constant 32%, fast-in/fast-out 20%.
  - [Dragicevic et al. 2011 PDF](https://cs.au.dk/~elm/pdf/timedistort.pdf)
- **Dragicevic et al.: rationale.** Predictability is what makes slow-in/slow-out work. Smooth pursuit needs about 100 ms of ballistic open-loop response, about 100 ms of latency to detect that motion has stopped, and about 100 ms to stop the eye, "around 30% of the duration" of a 1 s animation. They also hypothesise a principle P3: "keep velocity variations as low as possible." — [same PDF](https://cs.au.dk/~elm/pdf/timedistort.pdf)
- **Dragicevic et al.: limitations stated.** Only one tracked object; participants triggered the transitions themselves, which may make onsets more predictable than unexpected transitions; results may not hold for very different durations or curved paths ("our intuition suggests that this would again decrease the predictability"). — [same PDF](https://cs.au.dk/~elm/pdf/timedistort.pdf)

### Inferences
- Use a symmetric ease-in-out (for example GSAP `power2.inOut` or `sine.inOut`) for node and cluster moves. Avoid overshoot, `back` and `elastic` eases: they add velocity changes and break predictability (P3).
- Do **not** stagger nodes within a cluster. If anything is offset in time, it should be whole **semantic stages** (exit → move → enter), not object-by-object cascades. Prefer straight paths.

### Gaps
- I could not retrieve the Chevalier et al. full text (northwestern.edu refused the connection; HAL is behind bot protection). Exact target counts, stagger delays and durations are not recorded.

---

## 6. Multiple object tracking limits

### Takeaway
Viewers can track about 4 independent objects at once (Pylyshyn & Storm 1988). Beyond that, individual identity is lost, and motion is read as group or flow structure.

### Cited findings
- Dragicevic et al. cite the vision-science view that "most humans are capable of tracking up to four or more objects at the same time," referencing Pylyshyn & Storm (1988) and Cavanagh & Alvarez (2005). This is second-hand: the primary papers were not retrieved. — [Dragicevic et al. 2011 PDF](https://cs.au.dk/~elm/pdf/timedistort.pdf)
- Heer & Robertson observed tracking error rising with element count, and occlusion problems once three or more items overlapped. — [Heer & Robertson 2007 PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)

### Inferences
- With about 120 nodes, users will not track individual nodes. Design for tracking **about 3–4 salient units**: the focused or selected node(s), plus the clusters whose membership changes. Make clusters move with common fate so each reads as one trackable unit.
- If more than about 4 clusters change materially at once, add a stage (for example, settle unchanged clusters first, or just let them stay put) or fall back to a fade. This rule is my inference, not a tested one.

### Gaps
- I found no study on MOT capacity specifically for clustered node-link transitions.

---

## 7. Animating groups specifically: clusters, sets, hulls

### Takeaway
There is little direct evidence. The one recent controlled study on scatter-plot transitions found **no significant differences in how well clusters could be traced** across animation techniques, although point tracing did differ. I found no study evaluating morphing hulls or regions.

### Cited findings
- **Rodrigues, Dennig, Brandt, Keim & Weiskopf (arXiv 2024), "Comparative Evaluation of Animated Scatter Plot Transitions".** Crowdsourced study; a search snippet reports 170 participants (not confirmed in the abstract). Orthographic rotation and staged depth-axis expansion significantly beat other techniques for tracing points. The authors "could not find any significant differences for the traceability of clusters," and a snippet adds that "cluster-centric approaches of spline-based animation did not work well for the point task." — [arXiv](https://arxiv.org/abs/2401.04692); [PDF](https://arxiv.org/pdf/2401.04692)
- **Mizuno et al. (EuroVis 2019), "Optimizing Stepwise Animation in Dynamic Set Diagrams" (abstract-level only).** A user study found stepwise animation helps identify detailed transitions in set diagrams. — [TU Wien listing](https://cg.tuwien.ac.at/node/1107)
- **Wang et al. (IEEE TVCG 2018), "A vector field design approach to animated transitions".** Smooth non-linear transitions for clustered data; I did not retrieve its evaluation details. — [listing](https://experts.arizona.edu/en/publications/a-vector-field-design-approach-to-animated-transitions/)

### Inferences
- Clusters seem robust to the choice of technique, while individual points are not. Prioritise legible group identity (stable colour and label, label riding with the centroid) over clever per-node paths.
- Hull or region morphing is unevaluated. Treat it as optional. If used, fade the old hull out and the new one in, or interpolate the hull alongside the centroid move, and never let hulls imply membership that does not exist (Friedrich & Eades' "non-existing structures").

### Gaps
- I found no user study on convex-hull or region morphing, Sankey or alluvial regrouping animations, or "animated transitions between cluster layouts" as a named evaluation.

---

## 8. Motion and accessibility

### Takeaway
WCAG 2.3.3 (AAA) requires that motion triggered by interaction can be disabled unless it is essential. Opacity and colour changes do not count as motion, so a **crossfade** is the standard reduced-motion substitute. Apple warns against removing meaningful animation outright: replace it with a dissolve or highlight fade instead.

### Cited findings
- **WCAG 2.3.3, Animation from Interactions (Level AAA):** "Motion animation triggered by interaction can be disabled, unless the animation is essential." Motion can cause dizziness, nausea and headaches for people with vestibular disorders. Elements that move or resize count as motion; an element appearing instantly does not; colour or opacity changes are not motion. Sufficient techniques include C39 (CSS `prefers-reduced-motion`) and SCR40 (the same query in JavaScript). — [W3C Understanding 2.3.3](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html)
- **Apple App Store Connect, Reduced Motion criteria.**
  - Problem triggers: depth simulation and parallax, animated blur, multi-axis motion, multi-speed motion, spinning or vortex, scaling, peripheral motion, ongoing motion.
  - Substitutes: dissolve, highlight fade, colour shift; "reduce full screen motion."
  - "Don't remove all animations prematurely": meaningful animations should get a motion-free alternative rather than be dropped.
  - [Apple](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria)
- **Apple HIG Motion page (via search snippet):** when Reduce Motion is on, minimise or eliminate animations. — [Apple HIG Motion](https://developer-mdn.apple.com/design/human-interface-guidelines/foundations/motion)

### Inferences
- Fovica's regroup with many objects moving at once, plus zoom or scale, is exactly the "multi-speed, multi-axis, scaling" kind Apple flags. Under `prefers-reduced-motion: reduce`, crossfade from the old layout to the new one (about 150–250 ms, opacity only). Keep a brief highlight on the target cluster to preserve the "where did it go" cue.
- Camera zoom and pan should also become an instant cut or a fade.

### Gaps
- None critical. The exact Apple HIG wording on cross-dissolve was not retrieved.

---

## 9. Practitioner syntheses: Material, Apple, Disney principles

### Takeaway
Material 3 tokens run from 50 ms to 1000 ms. Duration should grow with the distance or area covered, and large transitions use the 450–600 ms "long" tokens. This is shorter than the about 1 s per stage that research found good for tracking many data marks, so the two serve different goals (UI responsiveness vs. tracking data).

### Cited findings
- **Material 3 duration tokens:**
  - short1–4: 50, 100, 150, 200 ms
  - medium1–4: 250, 300, 350, 400 ms
  - long1–4: 450, 500, 550, 600 ms
  - extra-long1–4: 700, 800, 900, 1000 ms
  - [material-components-android Motion docs](https://github.com/material-components/material-components-android/blob/master/docs/theming/Motion.md)
- **Material 3 easing tokens:**
  - standard: cubic-bezier(0.2, 0, 0, 1)
  - standard decelerate: (0, 0, 0, 1)
  - standard accelerate: (0.3, 0, 1, 1)
  - emphasized decelerate: (0.05, 0.7, 0.1, 1)
  - emphasized accelerate: (0.3, 0, 0.8, 0.15)
  - "Duration should increase as the area or distance an animation covers increases."
  - [same](https://github.com/material-components/material-components-android/blob/master/docs/theming/Motion.md)
- **Disney principles in data vis.** Heer & Robertson note that earlier UI work drew on cartoon principles (anticipation, staging, slow-in slow-out). They "eschew principles which promote the agency of animated items over the semantics" (for example squash and stretch, exaggeration) and keep staging and slow-in/slow-out. — [Heer & Robertson 2007 PDF](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf)
- **"One-second transitions remain an informal guideline for interaction design"** (Dragicevic et al., citing earlier literature). — [Dragicevic et al. 2011 PDF](https://cs.au.dk/~elm/pdf/timedistort.pdf)

### Inferences
- Use the shorter Material-scale timings (150–300 ms) for UI chrome (panels, labels, fades), and the research-scale timings (about 600–1000 ms) for the map movement the user must track.
- Material's standard easing (0.2, 0, 0, 1) is asymmetric and front-loaded. For tracked node motion, the symmetric slow-in/slow-out that Dragicevic et al. validated fits the evidence better. This is my inference: Material's curves were not tested for tracking.

### Gaps
- I did not fetch the Material 3 site itself (it renders client-side) or the full Apple HIG motion page text. The Lasseter and Chang & Ungar Disney-principles sources were not retrieved.

---

### Consolidated design inference for Fovica (not evidence; derived from the findings above)

1. **When to animate.** Animate only when the before and after states share nodes, which is the usual case for a regroup. If the query replaces most of the set, crossfade instead (Heer & Robertson's "dissolve" rule).
2. **Stages, in order.**
   1. Fade out nodes that leave, plus their edges (about 250–300 ms).
   2. Move whole clusters as rigid units to their new centroids, with members settling inside them, slow-in/slow-out, straight paths (about 600–900 ms).
   3. Fade in entering nodes, edges, hulls and labels (about 250–300 ms).

   Total about 1.1–1.5 s. No per-node stagger, and no extra sub-stages.
3. **Keep the number of tracked units small.** Aim for at most about 4 clusters changing materially at once, with the label riding with each cluster. Keep unchanged clusters stationary.
4. **Avoid crossing and occlusion where cheap.** Order cluster moves or route them to cut crossings, and dim nodes in motion slightly. Heer & Robertson credit most of staging's benefit to reduced occlusion.
5. **Make it interruptible.** A new query retargets from the current positions.
6. **Reduced motion.** Under `prefers-reduced-motion`, use an opacity crossfade of about 200 ms plus a highlight, and no camera motion.
