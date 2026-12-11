/* ============================================================================
   Fovica — synthetic development fixture
   synthetic-data.js — vocabulary, synthetic reference generation, deterministic seed.

   Everything in this file is invented. The nine facets and their values come
   from schema/facet-dictionary.json (v2). The references, names, summaries,
   origins and counts do not. This module is a UI fixture only; the sidecar is
   the source of truth in the real app.
   ========================================================================== */

const SEED = 0x5f0f1ca;

  const FACETS = {
    format: {
      label: "Format",
      values: {
        poster: "Poster", book_cover: "Book cover", album_cover: "Album cover",
        magazine_cover: "Magazine cover", editorial_page: "Editorial page",
        packaging: "Packaging", website: "Website", app: "App",
        type_specimen: "Type specimen", logo: "Logo", signage: "Signage",
        other: "Other"
      }
    },
    composition: {
      label: "Composition",
      values: {
        hero: "Hero", centred: "Centred", asymmetric: "Asymmetric", grid: "Grid",
        diagonal: "Diagonal", full_bleed: "Full bleed", dense: "Dense", sparse: "Sparse"
      }
    },
    type_class: {
      label: "Type class",
      values: {
        serif_old_style: "Old-style serif", serif_didone: "Didone",
        serif_slab: "Slab serif", sans_grotesque: "Grotesque",
        sans_geometric: "Geometric sans", sans_humanist: "Humanist sans",
        script: "Script", blackletter: "Blackletter", monospace: "Monospace",
        display: "Display", none: "No type"
      }
    },
    type_style: {
      label: "Type style",
      values: {
        condensed: "Condensed", extended: "Extended", light: "Light",
        bold: "Bold", black: "Black", high_contrast: "High contrast",
        monoline: "Monoline"
      }
    },
    hue: {
      label: "Hue",
      values: {
        red: "Red", orange: "Orange", yellow: "Yellow", green: "Green",
        blue: "Blue", purple: "Purple", pink: "Pink", brown: "Brown",
        neutral: "Neutral"
      }
    },
    color_treatment: {
      label: "Colour treatment",
      values: {
        monochrome: "Monochrome", duotone: "Duotone", limited: "Limited palette",
        muted: "Muted", pastel: "Pastel", vivid: "Vivid",
        high_contrast: "High contrast", low_contrast: "Low contrast"
      }
    },
    image_kind: {
      label: "Image kind",
      values: {
        photograph: "Photograph", illustration: "Illustration",
        render_3d: "3D render", type_only: "Type only", mixed: "Mixed"
      }
    },
    technique: {
      label: "Technique",
      values: {
        dithering: "Dithering", halftone: "Halftone", risograph: "Risograph",
        screen_print: "Screen print", photocopy: "Photocopy", grain: "Grain",
        glitch: "Glitch", pixel_art: "Pixel art", vector_flat: "Flat vector",
        collage: "Collage", cutout: "Cutout", none: "None"
      }
    },
    style: {
      label: "Style",
      values: {
        swiss: "Swiss / International", bauhaus: "Bauhaus", art_deco: "Art Deco",
        art_nouveau: "Art Nouveau", constructivist: "Constructivist",
        midcentury: "Mid-century", psychedelic: "Psychedelic", memphis: "Memphis",
        grunge: "Grunge", y2k: "Y2K", brutalist: "Brutalist", none: "No style"
      }
    }
  };

  const FACET_ORDER = [
    "format", "composition", "type_class", "type_style", "hue",
    "color_treatment", "image_kind", "technique", "style"
  ];

  const SOURCES = [
    { name: "Hatch Archive", host: "hatch.example", collection: "print scans" },
    { name: "Margin Index", host: "margin.example", collection: "editorial" },
    { name: "Common Press", host: "commonpress.example", collection: "posters" },
    { name: "Specimen Room", host: "specimen.example", collection: "type sheets" },
    { name: "Field Notes", host: "fieldnotes.example", collection: "studio log" },
    { name: "Second Shelf", host: "secondshelf.example", collection: "book jackets" },
    { name: "Night School", host: "nightschool.example", collection: "web captures" },
    { name: "Copy Room", host: "copyroom.example", collection: "photocopies" },
    { name: "Tin & Board", host: "tinboard.example", collection: "packaging" },
    { name: "Quiet Paper", host: "quietpaper.example", collection: "editions" },
    { name: "Screen Door", host: "screendoor.example", collection: "riso proofs" },
    { name: "Blue Hour", host: "bluehour.example", collection: "digital studies" }
  ];

  const REGION_DEFS = [
    {
      id: "halftone", name: "Halftone press", seed: { x: -1080, y: -680 }, radius: 190,
      blurb: "Coarse screens, newsprint and mid-century print logic.",
      count: { image: 7, font: 3, pdf: 3, web: 0 },
      formats: {
        image: ["poster", "poster", "editorial_page", "magazine_cover", "book_cover"],
        font: ["type_specimen", "poster", "type_specimen"],
        pdf: ["editorial_page", "editorial_page", "magazine_cover"],
        web: []
      },
      compositions: ["dense", "full_bleed", "grid", "asymmetric"],
      typeClasses: ["serif_slab", "sans_grotesque", "display", "serif_old_style"],
      typeStyles: ["bold", "condensed", "high_contrast"],
      hues: ["neutral", "neutral", "brown", "red", "orange"],
      treatments: ["monochrome", "limited", "muted"],
      imageKinds: ["photograph", "mixed", "photograph"],
      techniques: ["halftone", "halftone", "halftone", "screen_print", "none"],
      styles: ["midcentury", "none", "constructivist"],
      nouns: ["Press sheet", "Newsprint", "Roto study", "Screen proof", "Coarse grid"],
      leads: [
        "A newsprint sheet that trusts the screen more than the photograph.",
        "The image arrives second; the dot lattice is the first thing you see.",
        "A warm press proof with the mesh still visible in the flat areas.",
        "Printed matter from the moment before reproduction became invisible."
      ]
    },
    {
      id: "dither", name: "Dither & early screen", seed: { x: -520, y: -960 }, radius: 175,
      blurb: "One-bit screens, early digital texture and constrained colour.",
      count: { image: 4, font: 3, pdf: 1, web: 4 },
      formats: {
        image: ["poster", "album_cover", "poster", "magazine_cover"],
        font: ["type_specimen", "logo", "type_specimen"],
        pdf: ["editorial_page"],
        web: ["website", "app", "website", "app"]
      },
      compositions: ["grid", "sparse", "centred", "dense"],
      typeClasses: ["monospace", "sans_geometric", "display", "monospace"],
      typeStyles: ["light", "monoline", "bold", "condensed"],
      hues: ["blue", "green", "purple", "neutral", "blue"],
      treatments: ["limited", "vivid", "monochrome", "limited"],
      imageKinds: ["illustration", "render_3d", "mixed", "type_only"],
      techniques: ["dithering", "dithering", "dithering", "pixel_art", "glitch", "none"],
      styles: ["y2k", "grunge", "memphis", "none", "y2k"],
      nouns: ["One-bit study", "Dithered field", "Early screen", "Quantise test", "Low-res plate"],
      leads: [
        "Tone is faked with a grid of decisions, not a continuous gradient.",
        "A one-bit image holding more atmosphere than its palette should allow.",
        "An early-screen experiment with the quantiser left audible.",
        "The pattern is the image: every value is a threshold."
      ]
    },
    {
      id: "rust", name: "Rust field", seed: { x: 330, y: -880 }, radius: 200,
      blurb: "Red and terracotta ink carrying posters, packs and covers.",
      count: { image: 7, font: 5, pdf: 1, web: 1 },
      formats: {
        image: ["poster", "poster", "packaging", "book_cover", "magazine_cover"],
        font: ["type_specimen", "poster", "logo", "signage", "type_specimen"],
        pdf: ["book_cover"],
        web: ["website"]
      },
      compositions: ["hero", "diagonal", "asymmetric", "full_bleed", "centred"],
      typeClasses: ["display", "sans_grotesque", "serif_slab", "display"],
      typeStyles: ["black", "bold", "condensed", "extended"],
      hues: ["red", "red", "orange", "yellow", "brown"],
      treatments: ["vivid", "limited", "high_contrast", "vivid"],
      imageKinds: ["mixed", "photograph", "illustration", "mixed"],
      techniques: ["screen_print", "screen_print", "none", "collage", "halftone"],
      styles: ["constructivist", "midcentury", "brutalist", "constructivist"],
      nouns: ["Rust poster", "Vermilion field", "Terracotta sheet", "Red plate", "Warm ground"],
      leads: [
        "A warm red that behaves like a structural material, not a colour choice.",
        "Rust ink laid down flat, with the paper doing the modelling.",
        "The composition is built from one temperature and a hard edge.",
        "A red field where the type has to shout over the ground."
      ]
    },
    {
      id: "wide", name: "Wide grotesque", seed: { x: 1240, y: -380 }, radius: 200,
      blurb: "Extended sans letterforms, tracked wide and set in systems.",
      count: { image: 2, font: 9, pdf: 1, web: 1 },
      formats: {
        image: ["poster", "signage"],
        font: ["type_specimen", "type_specimen", "logo", "signage", "poster", "type_specimen", "logo", "signage", "type_specimen"],
        pdf: ["type_specimen"],
        web: ["website"]
      },
      compositions: ["grid", "centred", "asymmetric", "sparse"],
      typeClasses: ["sans_grotesque", "sans_geometric", "sans_humanist"],
      typeStyles: ["extended", "extended", "extended", "extended", "bold", "light", "monoline"],
      hues: ["neutral", "neutral", "red", "blue", "neutral"],
      treatments: ["monochrome", "high_contrast", "limited", "monochrome"],
      imageKinds: ["type_only", "mixed", "type_only"],
      techniques: ["vector_flat", "none", "vector_flat", "none"],
      styles: ["swiss", "brutalist", "none", "swiss"],
      nouns: ["Wide grotesque", "Extended sheet", "Tracker study", "Wide setting", "System grotesque"],
      leads: [
        "Letterforms widened until the counters become architecture.",
        "A system face with the tracking opened up and the margins kept honest.",
        "The wide cut changes the rhythm of the page before you read a word.",
        "Extended sans, set as a field of intervals rather than a headline."
      ]
    },
    {
      id: "didone", name: "Didone editorial", seed: { x: 820, y: 260 }, radius: 210,
      blurb: "Hairline serifs, generous columns and magazine restraint.",
      count: { image: 2, font: 6, pdf: 5, web: 2 },
      formats: {
        image: ["magazine_cover", "editorial_page"],
        font: ["type_specimen", "type_specimen", "logo", "poster", "type_specimen", "type_specimen"],
        pdf: ["editorial_page", "editorial_page", "editorial_page", "editorial_page", "editorial_page"],
        web: ["website", "app"]
      },
      compositions: ["grid", "sparse", "centred", "asymmetric"],
      typeClasses: ["serif_didone", "serif_didone", "serif_didone", "serif_didone", "serif_didone", "serif_old_style"],
      typeStyles: ["high_contrast", "light", "condensed", "high_contrast"],
      hues: ["neutral", "neutral", "brown", "red", "neutral"],
      treatments: ["monochrome", "muted", "low_contrast", "limited", "monochrome"],
      imageKinds: ["mixed", "type_only", "type_only"],
      techniques: ["none", "grain", "none", "halftone"],
      styles: ["none", "art_deco", "none", "art_nouveau"],
      nouns: ["Didone spread", "Editorial page", "Hairline sheet", "Magazine setting", "Column study"],
      leads: [
        "A spread that uses the page edge as punctuation.",
        "Hairline serifs at reading scale, with the white space left intact.",
        "The contrast is in the type, not the image.",
        "Editorial pacing: one large gesture, then a long quiet column."
      ]
    },
    {
      id: "heroes", name: "Website heroes", seed: { x: 880, y: 840 }, radius: 200,
      blurb: "Opening screens, oversized headlines and first-fold decisions.",
      count: { image: 3, font: 6, pdf: 1, web: 3 },
      formats: {
        image: ["website", "poster", "editorial_page"],
        font: ["type_specimen", "type_specimen", "logo", "type_specimen", "logo", "type_specimen"],
        pdf: ["editorial_page"],
        web: ["website", "website", "website"]
      },
      compositions: ["hero", "hero", "hero", "grid", "centred"],
      typeClasses: ["sans_grotesque", "sans_humanist", "serif_didone", "display", "sans_grotesque"],
      typeStyles: ["bold", "black", "extended", "light", "bold"],
      hues: ["neutral", "blue", "orange", "green", "neutral"],
      treatments: ["vivid", "limited", "muted", "high_contrast"],
      imageKinds: ["mixed", "illustration", "type_only", "mixed"],
      techniques: ["vector_flat", "grain", "none", "vector_flat"],
      styles: ["swiss", "brutalist", "y2k", "none", "swiss"],
      nouns: ["Hero study", "First fold", "Landing sheet", "Opening screen", "Above the fold"],
      leads: [
        "The first screen is treated as a poster, not a container.",
        "A hero that earns the scroll by refusing to explain itself immediately.",
        "Oversized type and one image competing for the same air.",
        "A landing view with the navigation pushed to the edge of politeness."
      ]
    },
    {
      id: "books", name: "Quiet books", seed: { x: -600, y: 980 }, radius: 170,
      blurb: "Sparse covers, old-style serifs and muted paper.",
      count: { image: 2, font: 3, pdf: 4, web: 1 },
      formats: {
        image: ["book_cover", "editorial_page"],
        font: ["type_specimen", "type_specimen", "logo"],
        pdf: ["book_cover", "book_cover", "editorial_page", "book_cover"],
        web: ["website"]
      },
      compositions: ["sparse", "centred", "sparse", "grid"],
      typeClasses: ["serif_old_style", "serif_slab", "serif_didone", "serif_old_style"],
      typeStyles: ["light", "bold", "high_contrast", "light"],
      hues: ["neutral", "brown", "green", "neutral"],
      treatments: ["muted", "low_contrast", "pastel", "monochrome"],
      imageKinds: ["type_only", "mixed", "type_only"],
      techniques: ["none", "grain", "none"],
      styles: ["art_nouveau", "none", "art_nouveau", "none"],
      nouns: ["Quiet cover", "Edition", "Title page", "Paper jacket", "Small book"],
      leads: [
        "A cover that lowers its voice and trusts the shelf.",
        "Old-style serifs on uncoated stock, with almost nothing else.",
        "The title sits in the middle distance; the paper does the rest.",
        "An edition designed to look inevitable rather than new."
      ]
    },
    {
      id: "slab", name: "Slab & packaging", seed: { x: -1120, y: 500 }, radius: 185,
      blurb: "Heavy serifs, shelf presence and warm commercial print.",
      count: { image: 5, font: 3, pdf: 1, web: 2 },
      formats: {
        image: ["packaging", "packaging", "poster", "magazine_cover", "packaging"],
        font: ["type_specimen", "poster", "logo"],
        pdf: ["magazine_cover"],
        web: ["website", "app"]
      },
      compositions: ["centred", "dense", "full_bleed", "centred"],
      typeClasses: ["serif_slab", "display", "sans_grotesque", "serif_slab"],
      typeStyles: ["black", "bold", "condensed", "bold"],
      hues: ["orange", "brown", "yellow", "green", "orange"],
      treatments: ["vivid", "limited", "high_contrast", "limited"],
      imageKinds: ["illustration", "mixed", "photograph", "illustration"],
      techniques: ["screen_print", "none", "screen_print", "none"],
      styles: ["midcentury", "art_deco", "none", "midcentury"],
      nouns: ["Pack study", "Shelf label", "Slab poster", "Tin wrapper", "Board pack"],
      leads: [
        "A shelf object where the type has to survive the aisle.",
        "Warm ink, heavy serifs and a surface built for repetition.",
        "Packaging treated as a small poster with a barcode problem.",
        "Commercial print with the registration marks left in the charm."
      ]
    },
    {
      id: "copy", name: "Photocopy grain", seed: { x: -1440, y: -160 }, radius: 165,
      blurb: "Toner, smear and high-contrast reproduction.",
      count: { image: 4, font: 1, pdf: 2, web: 2 },
      formats: {
        image: ["poster", "editorial_page", "book_cover", "poster"],
        font: ["type_specimen"],
        pdf: ["editorial_page", "book_cover"],
        web: ["website", "app"]
      },
      compositions: ["dense", "asymmetric", "grid", "dense"],
      typeClasses: ["sans_grotesque", "monospace", "display", "sans_grotesque"],
      typeStyles: ["bold", "condensed", "light", "black"],
      hues: ["neutral", "neutral", "neutral"],
      treatments: ["monochrome", "high_contrast", "monochrome"],
      imageKinds: ["photograph", "mixed", "photograph"],
      techniques: ["photocopy", "photocopy", "grain", "collage", "photocopy"],
      styles: ["grunge", "constructivist", "none", "grunge"],
      nouns: ["Toner sheet", "Copy study", "Smear proof", "Grain page", "Hard copy"],
      leads: [
        "The copy is the original; the artefacts are the point.",
        "Toner crushed into the paper until the black goes soft at the edge.",
        "A reproduction that admits every pass through the machine.",
        "High contrast, low fidelity, no apology."
      ]
    },
    {
      id: "soft", name: "Soft digital", seed: { x: -80, y: 1120 }, radius: 180,
      blurb: "Pale interfaces, rounded forms and synthetic light.",
      count: { image: 4, font: 1, pdf: 1, web: 4 },
      formats: {
        image: ["app", "poster", "album_cover", "website"],
        font: ["type_specimen"],
        pdf: ["editorial_page"],
        web: ["app", "website", "app", "website"]
      },
      compositions: ["sparse", "diagonal", "centred", "asymmetric"],
      typeClasses: ["sans_geometric", "sans_humanist", "display", "sans_geometric"],
      typeStyles: ["light", "monoline", "extended", "light"],
      hues: ["purple", "pink", "blue", "green", "purple"],
      treatments: ["pastel", "low_contrast", "muted", "pastel"],
      imageKinds: ["render_3d", "illustration", "render_3d", "mixed"],
      techniques: ["vector_flat", "none", "grain", "vector_flat"],
      styles: ["y2k", "memphis", "none", "y2k"],
      nouns: ["Soft screen", "Pale interface", "Synthetic light", "Drift study", "Light field"],
      leads: [
        "A screen with the contrast turned down and the edges sanded off.",
        "Soft geometry floating in a field of almost-white.",
        "A digital surface that wants to feel like paper and light at once.",
        "Pale forms and a diagonal current running under the layout."
      ]
    }
  ];

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  const article = (word) => (/^[aeiou]/i.test(word) ? "an" : "a");
  const titleCase = (s) => s.replace(/(^|\s)\S/g, (c) => c.toUpperCase());

  function uniquePicks(rng, arr, count) {
    const pool = arr.slice();
    const out = [];
    while (pool.length && out.length < count) {
      const i = Math.floor(rng() * pool.length);
      out.push(pool.splice(i, 1)[0]);
    }
    // Source lists repeat a value on purpose (two neutral inks in one region).
    // The picks must still be distinct: one reference cannot carry the same
    // facet value twice. Dedupe after the draw keeps the RNG sequence stable.
    return [...new Set(out)];
  }

  function facetLabel(facet, value) {
    return FACETS[facet] && FACETS[facet].values[value] || value;
  }

  const TECH_LINES = {
    dithering: "One-bit dithering breaks the tone into a visible threshold grid.",
    halftone: "A coarse halftone screen holds the flat areas together.",
    risograph: "Riso ink sits slightly off register, doubling every edge.",
    screen_print: "The ink is pushed flat, with a hard edge where the squeegee stopped.",
    photocopy: "Photocopy artefacts smear the darks and bleach the mid-tones.",
    grain: "A fine grain keeps the flat colour from feeling synthetic.",
    glitch: "A controlled glitch interrupts the scan lines.",
    pixel_art: "Every value is hand-placed at a low resolution.",
    vector_flat: "The forms are flat vector shapes with no continuous tone.",
    collage: "Cut fragments overlap without pretending to be seamless.",
    cutout: "The shapes read as paper cut hard against the ground.",
    none: "There is no reproduction trick beyond the printing itself."
  };

  const STYLE_LINES = {
    swiss: "The grid is Swiss: asymmetric, exact, unornamented.",
    bauhaus: "Primary geometry carries the Bauhaus logic.",
    art_deco: "Stepped symmetry gives it an Art Deco pulse.",
    art_nouveau: "A whiplash line keeps the Art Nouveau memory alive.",
    constructivist: "The diagonal and red-black pairing is Constructivist in temper.",
    midcentury: "Warm ink and confident spacing place it in mid-century print.",
    psychedelic: "The type warps through a psychedelic density.",
    memphis: "Memphis squiggles and primaries keep the surface restless.",
    grunge: "Distress and layering give it a grunge edge.",
    y2k: "Chrome-adjacent gloss and early-digital optimism place it near Y2K.",
    brutalist: "The structure is left exposed, Brutalist by temperament.",
    none: "No movement owns it; the decisions stay local."
  };

  function buildAssets() {
    const rng = mulberry32(SEED);
    const assets = [];
    let serial = 0;

    REGION_DEFS.forEach((def) => {
      const kinds = [];
      ["image", "font", "pdf", "web"].forEach((kind) => {
        for (let i = 0; i < def.count[kind]; i++) kinds.push(kind);
      });
      // Stable but non-blocky kind order.
      for (let i = kinds.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
      }

      kinds.forEach((kind, indexInRegion) => {
        serial++;
        const id = "ref-" + String(serial).padStart(3, "0");
        const assetSeed = hashString(SEED + ":" + id);
        const r = mulberry32(assetSeed);

        const formatPool = def.formats[kind].length ? def.formats[kind] : ["other"];
        const format = pick(r, formatPool);
        const composition = uniquePicks(r, def.compositions, r() < 0.62 ? 1 : 2);
        const typeClass = pick(r, def.typeClasses);
        const typeStyle = uniquePicks(r, def.typeStyles, r() < 0.55 ? 1 : 2);
        const hue = uniquePicks(r, def.hues, r() < 0.62 ? 1 : (r() < 0.8 ? 2 : 3));
        const treatment = uniquePicks(r, def.treatments, r() < 0.6 ? 1 : 2);
        const imageKind = kind === "font"
          ? "type_only"
          : kind === "web" || kind === "pdf"
            ? pick(r, ["mixed", "type_only", "illustration"])
            : pick(r, def.imageKinds);
        const technique = uniquePicks(r, def.techniques, r() < 0.55 ? 1 : 2);
        const style = pick(r, def.styles);

        const facets = {
          format: [format],
          composition,
          type_class: [typeClass],
          type_style: typeStyle,
          hue,
          color_treatment: treatment,
          image_kind: [imageKind],
          technique,
          style: [style]
        };

        const sourceCount = 1 + Math.floor(r() * 2) + (r() < 0.12 ? 1 : 0);
        const sources = uniquePicks(r, SOURCES, Math.min(sourceCount, SOURCES.length));

        const hueWords = hue.map((h) => facetLabel("hue", h).toLowerCase());
        const huesText = hueWords.length > 1
          ? hueWords.slice(0, -1).join(", ") + " and " + hueWords[hueWords.length - 1]
          : hueWords[0];
        const compLabel = facetLabel("composition", composition[0]).toLowerCase();
        const typeLabel = facetLabel("type_class", typeClass).toLowerCase();
        const styleLabel = facetLabel("type_style", typeStyle[0]).toLowerCase();
        const tech = technique[0];
        const techniqueLine = TECH_LINES[tech] || TECH_LINES.none;
        const styleLine = STYLE_LINES[style] || STYLE_LINES.none;
        const formatLabel = facetLabel("format", format).toLowerCase();
        const imageLabel = facetLabel("image_kind", imageKind).toLowerCase();
        const lead = pick(r, def.leads);
        let main;

        if (kind === "font") {
          const templates = [
            `${article(typeLabel)} ${styleLabel} ${typeLabel} specimen, set ${compLabel} in ${huesText}.`,
            `A ${styleLabel} ${typeLabel} sheet with ${compLabel} spacing and ${huesText} ink.`,
            `Letterforms in ${typeLabel}, ${styleLabel} and tracked with the ${compLabel} page in mind.`,
            `A ${formatLabel} built around ${article(typeLabel)} ${typeLabel}, ${styleLabel} and ${huesText}.`
          ];
          main = pick(r, templates);
        } else if (kind === "pdf") {
          const templates = [
            `A ${formatLabel} on a ${compLabel} grid, ${typeLabel} carrying the text in ${huesText}.`,
            `A printed ${formatLabel} where ${typeLabel} and ${imageLabel} share a ${compLabel} page.`,
            `Columns, folios and a ${compLabel} opening; the ${typeLabel} does the arguing.`,
            `A ${formatLabel} with ${compLabel} pacing and ${huesText} held to the margins.`
          ];
          main = pick(r, templates);
        } else if (kind === "web") {
          const templates = [
            `A ${formatLabel} whose ${compLabel} opening holds ${typeLabel} over ${imageLabel}.`,
            `A first fold for a ${formatLabel}: ${compLabel}, ${typeLabel}, ${huesText}.`,
            `A ${formatLabel} screen with a ${compLabel} hero and ${article(imageLabel)} ${imageLabel} surface.`,
            `A digital ${formatLabel} where ${typeLabel} and ${huesText} set the temperature.`
          ];
          main = pick(r, templates);
        } else {
          const templates = [
            `A ${compLabel} ${formatLabel} in ${huesText}, built around ${article(imageLabel)} ${imageLabel}.`,
            `An image-led ${formatLabel}, ${compLabel} and printed in ${huesText}.`,
            `A ${formatLabel} whose ${compLabel} surface gives ${article(imageLabel)} ${imageLabel} room.`,
            `A ${formatLabel} in ${huesText} where the ${imageLabel} is cropped into the ${compLabel} structure.`
          ];
          main = pick(r, templates);
        }

        const label = `${pick(r, def.nouns)} ${String(indexInRegion + 1).padStart(2, "0")}`;
        const regionIndex = REGION_DEFS.findIndex((d) => d.id === def.id);

        assets.push({
          id,
          index: serial - 1,
          region: def.id,
          regionName: def.name,
          regionIndex,
          label,
          kind,
          facets,
          summary: `${lead} ${main} ${techniqueLine} ${styleLine}`.replace(/\s+/g, " "),
          sources,
          sourceCount: sources.length,
          seed: assetSeed
        });
      });
    });

    return assets;
  }

  const assets = buildAssets();

export {
  SEED,
  FACETS,
  FACET_ORDER,
  REGION_DEFS,
  SOURCES,
  assets,
  mulberry32,
  hashString,
  facetLabel
};
