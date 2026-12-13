"""Cluster engine ported from app/src/lib/query.ts."""
import re
import json
import os
from typing import Any
from urllib.parse import urlparse

STOPWORDS = {'a','an','and','are','around','as','at','be','by','for','from','has','have','in','into','is','it','of','on','or','that','the','their','them','this','to','with','without','no','not','very','more','most','show','showing','look','like','find','me','some'}

ALIASES = [
    ('wide','type_style','extended'),('font','format','type_specimen'),('typeface','format','type_specimen'),
    ('web','format','website'),('webpage','format','website'),('hero','composition','hero'),
    ('heroes','composition','hero'),('editorial','format','editorial_page'),('magazine','format','magazine_cover'),
    ('cover','format','book_cover'),('dither','technique','dithering'),('riso','technique','risograph'),
    ('screenprint','technique','screen_print'),('screen print','technique','screen_print'),
    ('serif','type_class','serif_old_style'),('sans','type_class','sans_grotesque'),('mono','type_class','monospace'),
    ('blackletter','type_class','blackletter'),('rust','hue','red'),('terracotta','hue','orange'),('cream','hue','neutral'),
]

REGION_HINTS = [('dithering','dither'),('dither','dither'),('halftone','halftone'),('wide','wide'),
    ('website','heroes'),('web','heroes'),('hero','heroes'),('didone','didone'),('editorial','didone'),
    ('red','rust'),('rust','rust'),('book','books'),('slab','slab'),('packaging','slab'),
    ('photocopy','copy'),('soft','soft')]

NORMALISE_MAP = {'colour':'color','colours':'color','gray':'grey','typography':'type'}


import difflib


def fuzzy_match(term, candidates, cutoff=0.75):
    """Return the best matching candidate or None."""
    matches = difflib.get_close_matches(term, candidates, n=1, cutoff=cutoff)
    return matches[0] if matches else None


def normalise(q):
    s = re.sub(r"[^a-z0-9]+", " ", q.lower().replace("\u2019", "").replace("'", ""))
    words = [NORMALISE_MAP.get(w, w) for w in s.split()]
    return " ".join(w for w in words if w)


def words(q):
    return [w for w in q.split() if len(w) > 1 and w not in STOPWORDS]


def phrase_in(q, phrase):
    if not phrase:
        return False
    return f" {q} ".find(f" {phrase} ") >= 0


def load_dict(path):
    with open(path) as f:
        return json.load(f)


class ClusterEngine:
    def __init__(self, assets, regions, facet_dict_path):
        self.assets = assets
        self.regions = {r['id']: r for r in regions}
        self.region_list = regions
        self.fd = load_dict(facet_dict_path)
        # v1 shipped an explicit order; v2 keeps insertion order in `facets`.
        self.facet_order = self.fd.get('facetOrder') or list(self.fd['facets'].keys())
        self.facets = self.fd['facets']
        # value label lookup
        self.value_labels = {}
        for fn, fd in self.facets.items():
            vals = fd.get('values', {})
            if isinstance(vals, dict):
                for v, meta in vals.items():
                    self.value_labels[(fn, v)] = meta.get('label', v) if isinstance(meta, dict) else str(meta)
            else:
                for item in vals:
                    self.value_labels[(fn, item['value'])] = item.get('label', item['value'])
        # build FACET_DEFS list
        self.facet_defs = []
        for name in self.facet_order:
            fd = self.facets[name]
            vals = fd['values']
            if isinstance(vals, dict):
                vlist = [
                    {'value': v, 'label': meta.get('label', v) if isinstance(meta, dict) else str(meta)}
                    for v, meta in vals.items()
                ]
            else:
                vlist = vals
            self.facet_defs.append({'name': name, 'label': fd['label'], 'hue': '', 'badge': '', 'values': vlist})
        # df
        self.df = {}
        for a in assets:
            for fn in self.facet_order:
                for v in a.get('facets', {}).get(fn, []):
                    key = f"{fn}:{v}"
                    self.df[key] = self.df.get(key, 0) + 1

    def value_label(self, facet, value):
        fd = self.facets.get(facet, {})
        vals = fd.get('values', {})
        if isinstance(vals, dict):
            meta = vals.get(value)
            if isinstance(meta, dict):
                return meta.get('label', value)
            return meta if meta is not None else value
        for v in vals:
            if v.get('value') == value:
                return v.get('label', value)
        return value

    def parse_query(self, query):
        n = normalise(query)
        found = []
        claimed = set()
        def claim(facet, value):
            if facet in claimed:
                return
            claimed.add(facet)
            found.append({'facet': facet, 'value': value, 'label': self.value_label(facet, value)})
        # aliases longest first
        for phrase, facet, value in sorted(ALIASES, key=lambda x: -len(x[0])):
            if phrase_in(n, phrase):
                claim(facet, value)
        # facet defs
        for fd in self.facet_defs:
            for v in sorted(fd['values'], key=lambda x: -len(x.get('label', ''))):
                forms = {normalise(v.get('label', '')), normalise(v['value'].replace('_', ' '))}
                for form in forms:
                    if phrase_in(n, form):
                        claim(fd['name'], v['value'])
                        break
            # fuzzy fallback for single-word queries
            if not claimed and len(n.split()) == 1:
                term = n.split()[0]
                labels = [normalise(v.get('label', '')) for v in fd['values']]
                match = fuzzy_match(term, labels)
                if match:
                    for v in fd['values']:
                        if normalise(v.get('label', '')) == match:
                            claim(fd['name'], v['value'])
                            break
        # unknown words
        matched_words = set()
        for slot in found:
            for w in normalise(slot['label']).split():
                matched_words.add(w)
            for w in normalise(slot['value'].replace('_', ' ')).split():
                matched_words.add(w)
        for alias in ALIASES:
            for w in alias[0].split():
                matched_words.add(w)
        unknown = [w for w in words(n) if w not in matched_words]
        return {'normalised': n, 'slots': found, 'unknown': unknown}

    def slot_matches(self, asset, slot):
        return slot['value'] in asset.get('facets', {}).get(slot['facet'], [])

    def slot_match_count(self, asset, slots):
        return sum(1 for s in slots if self.slot_matches(asset, s))

    def summary_hits(self, asset, terms):
        if not terms:
            return 0
        haystack = (asset.get('label','') + ' ' + asset.get('regionName','') + ' ' + asset.get('summary','') + ' ' +
                    ' '.join(self.value_label(f, v) for f in self.facet_order for v in asset.get('facets',{}).get(f,[]))).lower()
        return sum(1 for t in terms if t in haystack)

    def origin_key(self, asset):
        """A stable identity for the institution behind a reference.

        Seeded rows historically stored `local/corpus` for every asset, which
        made a library from four institutions look like one origin. When the
        stored host is local, recover it from the source URL; an Internet
        Archive item is its own publication, so keep the item id.
        """
        srcs = asset.get('sources', [])
        if not srcs:
            return 'unknown/unknown'
        src = srcs[0]
        host = (src.get('host') or '').strip()
        collection = (src.get('collection') or '').strip()
        uri = src.get('uri') or ''
        parsed = urlparse(uri)
        if parsed.scheme in ('http', 'https') and parsed.hostname:
            if not host or host == 'local':
                host = parsed.hostname
            parts = [part for part in parsed.path.split('/') if part]
            if len(parts) >= 2 and parts[0] == 'details':
                collection = parts[1]
        return f"{host or 'unknown'}/{collection or 'unknown'}"

    def unique_origins(self, assets):
        return list(set(self.origin_key(a) for a in assets))

    def unique_sources(self, assets):
        keys = set()
        for a in assets:
            for s in a.get('sources', []):
                keys.add(f"{s.get('host','')}/{s.get('collection','')}")
        return list(keys)

    def region_info(self, region_id):
        """The group an answer belongs to, with its full size."""
        if not region_id:
            return None
        region = self.regions.get(region_id)
        if not region:
            return None
        size = sum(1 for a in self.assets if a.get('region') == region_id)
        return {
            'id': region_id,
            'name': region.get('name', region_id),
            'count': size or region.get('count', 0),
        }

    def region_affinity(self, region_id, candidates, all_assets):
        region = self.regions.get(region_id, {'name': 'Nearest group', 'count': 0})
        region_assets = [a for a in all_assets if a.get('region') == region_id]
        count = sum(1 for a in candidates if a.get('region') == region_id)
        return {
            'id': region_id,
            'name': region.get('name', 'Nearest group'),
            'count': len(region_assets),
            'score': (count / len(region_assets)) if region_assets else 0,
            'reason': (f"Shares the visual temperature, but only {count} of its {len(region_assets)} references answer the full question."
                       if count else f"Close in the field, but none of its {len(region_assets)} references carry the anchors."),
        }

    def build(self, query, assets=None):
        if assets is None:
            assets = self.assets
        trimmed = query.strip()
        parsed = self.parse_query(trimmed)
        slots = parsed['slots']
        unknown = parsed['unknown']
        normalised = parsed['normalised']

        hint_region = None
        for phrase, rid in REGION_HINTS:
            if phrase_in(normalised, phrase):
                hint_region = rid
                break

        all_slot_matches = [a for a in assets if slots and all(self.slot_matches(a, s) for s in slots)]
        any_slot_matches = [a for a in assets if self.slot_match_count(a, slots) > 0]
        text_matches = []
        if unknown:
            scored = sorted(assets, key=lambda a: -self.summary_hits(a, unknown))
            text_matches = [a for a in scored if self.summary_hits(a, unknown) > 0]

        if slots:
            pool = all_slot_matches if all_slot_matches else any_slot_matches
        else:
            pool = text_matches

        forced_nothing = len(unknown) >= 2 and len(slots) <= 1
        nothing = (not trimmed or forced_nothing or
                   (len(slots) == 0 and len(text_matches) == 0) or
                   (len(slots) > 0 and len(any_slot_matches) == 0))

        if nothing:
            if slots:
                nearest = sorted(assets, key=lambda a: -self.slot_match_count(a, slots))[:3]
            else:
                nearest = assets[:3]
            nearest_values = []
            for s in slots:
                nearest_values.append({'facet': s['facet'], 'value': s['value'], 'label': s['label'],
                    'count': sum(1 for a in assets if self.slot_matches(a, s)),
                    'df': self.df.get(f"{s['facet']}:{s['value']}", 1)})
            for key in ['composition:diagonal', 'color_treatment:pastel', 'technique:vector_flat', 'style:y2k']:
                if len(nearest_values) >= 4:
                    break
                f, v = key.split(':')
                if any(nv['facet'] == f and nv['value'] == v for nv in nearest_values):
                    continue
                nearest_values.append({'facet': f, 'value': v, 'label': self.value_label(f, v),
                    'count': sum(1 for a in assets if v in a.get('facets', {}).get(f, [])),
                    'df': self.df.get(key, 1)})
            member_ids = [a['id'] for a in nearest]
            winner = nearest[0] if nearest else None
            runner_id = None
            for r in self.region_list:
                if r['id'] != (winner.get('region') if winner else None):
                    runner_id = r['id']
                    break
            if runner_id is None and self.region_list:
                runner_id = self.region_list[0]['id']
            runner_up = self.region_affinity(runner_id, [], assets)
            if runner_up['score'] <= 0:
                runner_up = None
            return {
                'query': trimmed or 'the field',
                'anchor': ' × '.join(s['label'] for s in slots) if slots else ' '.join(unknown),
                'title': trimmed or 'the field',
                'definition': (definition_for(slots) if slots else 'References nearest to this question, with their receipts.'),
                'grade': 'nothing',
                'score': 0,
                'confidence': confidence_for('nothing', 0, 0, slots, unknown),
                'components': slots,
                'evidence': [{'assetId': a['id'], 'reason': 'Nearest reference. Inspect it, but do not treat it as a match.'} for a in nearest],
                # Nothing clears the bar, so `references` stays zero. The
                # nearest references are still lit so the card's "nearest 3"
                # and the map's highlighted set are the same rows.
                'memberIds': member_ids,
                'winner': self.region_info(winner.get('region') if winner else None),
                'runnerUp': runner_up,
                'alternatives': [runner_up] if runner_up else [],
                'nearMisses': [],
                'stats': {'references': 0, 'origins': 0, 'sources': 0, 'nearest': len(member_ids)},
                'winnerRegion': winner.get('region') if winner else None,
                'facetChips': [],
                'nearestValues': nearest_values[:4],
            }

        if not slots:
            winner_asset = pool[0] if pool else None
            winner_region = winner_asset.get('region') if winner_asset else (self.region_list[0]['id'] if self.region_list else None)
            cluster = list(dict.fromkeys(a['id'] for a in pool[:9]))
            cluster_assets = [next(a for a in assets if a['id'] == cid) for cid in cluster]
            references = len(cluster_assets)
            origins = len(self.unique_origins(cluster_assets))
            grade = 'strong' if (references >= 3 and origins >= 3) else ('emerging' if (references >= 3 and origins >= 2) else 'thin')
            runner_id = None
            for r in self.region_list:
                if r['id'] != winner_region:
                    runner_id = r['id']
                    break
            if runner_id is None and self.region_list:
                runner_id = self.region_list[0]['id'] if len(self.region_list) < 2 else self.region_list[1]['id']
            runner_up = self.region_affinity(runner_id, pool, assets)
            if runner_up['score'] <= 0:
                runner_up = None
            return {
                'query': trimmed,
                'anchor': ' '.join(unknown),
                'title': trimmed,
                'definition': 'References whose summaries and traits answer the words in the query.',
                'grade': grade,
                'score': score_for(grade, references, origins),
                'confidence': confidence_for(grade, references, origins, slots, unknown),
                'components': [],
                'evidence': [{'assetId': a['id'], 'reason': f"Mentions {' and '.join(t for t in unknown if self.summary_hits(a, [t]) > 0) or 'the query'} in its own record."} for a in cluster_assets[:6]],
                # The lit subgraph must match stats.references, not the six
                # evidence samples shown beside it.
                'memberIds': cluster,
                'winner': self.region_info(winner_region),
                'runnerUp': runner_up,
                'alternatives': [runner_up] if runner_up else [],
                'nearMisses': [],
                'stats': {'references': references, 'origins': origins, 'sources': len(self.unique_sources(cluster_assets))},
                'winnerRegion': winner_region,
                'facetChips': self.facet_chips(cluster_assets, [], {}),
            }

        # main path
        region_counts = []
        for r in self.region_list:
            in_region = [a for a in any_slot_matches if a.get('region') == r['id']]
            tight = [a for a in in_region if all(self.slot_matches(a, s) for s in slots)]
            region_counts.append({'region': r, 'any': in_region, 'tight': tight, 'count': (len(tight) if tight else len(in_region))})
        hint_boost = lambda rc: 1 if (hint_region == rc['region']['id'] and rc['any']) else 0
        region_counts.sort(key=lambda rc: (-(hint_boost(rc)), -(len(rc['tight'])), -(len(rc['any']))))

        winner = region_counts[0]
        # A conjunction is two anchors that no single reference carries together.
        # One full match is thin evidence, not a conjunction.
        conjunction = len(slots) > 1 and len(all_slot_matches) == 0
        if len(all_slot_matches) >= 2:
            cluster = list(dict.fromkeys(a['id'] for a in all_slot_matches))
        else:
            cluster = list(dict.fromkeys(a['id'] for a in winner['tight'] + winner['any']))
        cluster_assets = [next(a for a in assets if a['id'] == cid) for cid in cluster]
        if len(cluster_assets) < 3:
            extras = sorted([a for a in any_slot_matches if a['id'] not in set(cluster)],
                            key=lambda a: -self.slot_match_count(a, slots))[:3 - len(cluster_assets)]
            cluster_assets = list(dict.fromkeys(a['id'] for a in cluster_assets + extras))
            cluster_assets = [next(a for a in assets if a['id'] == cid) for cid in cluster_assets]
        # Padding can add references after the original cluster was built.
        # `memberIds` must be the same set that `stats.references` counts.
        cluster = [a['id'] for a in cluster_assets]
        references = len(cluster_assets)
        origins = len(self.unique_origins(cluster_assets))
        if conjunction:
            grade = 'thin-conjunction'
            # Every asset that carries at least one anchor is a partial match;
            # the map lights exactly this set and the card names it as partial.
            member_assets = any_slot_matches
            references = 0
            origins = 0
        else:
            member_assets = cluster_assets
            if len(all_slot_matches) < 3:
                grade = 'thin'
            else:
                grade = grade_for(references, origins, False)
        member_ids = [a['id'] for a in member_assets]
        cluster_ids = set(member_ids)

        runner_region = None
        for rc in region_counts:
            if rc['region']['id'] != winner['region']['id']:
                runner_region = rc
                break
        if runner_region is None:
            runner_region = region_counts[1] if len(region_counts) > 1 else region_counts[0]
        runner_up = {
            'id': runner_region['region']['id'],
            'name': runner_region['region']['name'],
            'count': runner_region['region'].get('count', len([a for a in assets if a.get('region') == runner_region['region']['id']])),
            'score': len(runner_region['any']) / max(1, runner_region['region'].get('count', 1)),
            'reason': (f"Shares {self.value_label(slots[0]['facet'], runner_region['any'][0]['facets'][slots[0]['facet']][0]) if runner_region['any'] and runner_region['any'][0].get('facets',{}).get(slots[0]['facet']) else slots[0]['label'].lower()}, but only {len(runner_region['any'])} of its {runner_region['region'].get('count',0)} references carry {label_list(slots)}."
                       if runner_region['any'] else f"Close in the field, but none of its {runner_region['region'].get('count',0)} references carry {label_list(slots)}."),
        }
        # A runner-up with nothing in common is not a comparison, it is a zero.
        # Keep it only when it actually shares something with the query.
        if not runner_region['any']:
            runner_up = None

        third = None
        for rc in region_counts:
            if rc['region']['id'] != winner['region']['id'] and (
                runner_up is None or rc['region']['id'] != runner_up['id']
            ) and rc['any']:
                third = rc
                break
        alternatives = [runner_up] if runner_up else []
        if third:
            alternatives.append({
                'id': third['region']['id'],
                'name': third['region']['name'],
                'count': third['region'].get('count', 0),
                'score': len(third['any']) / max(1, third['region'].get('count', 1)),
                'reason': f"A smaller group, with {len(third['any'])} partial matches and no shared anchor.",
            })

        if conjunction:
            evidence_assets = []
            seen = set()
            # Three samples per anchor, up to six: a conjunction has to show
            # both sides, not only whichever anchor happens to sort first.
            for s in slots:
                taken = 0
                for a in assets:
                    if taken >= 3:
                        break
                    if a['id'] in seen or not self.slot_matches(a, s):
                        continue
                    evidence_assets.append(a)
                    seen.add(a['id'])
                    taken += 1
            evidence_assets = evidence_assets[:6]
        else:
            evidence_assets = cluster_assets[:6]

        evidence = []
        for a in evidence_assets:
            hits = self.slot_match_count(a, slots)
            if hits == len(slots):
                reason = f"Carries {' and '.join(s['label'].lower() for s in slots)}."
            elif hits == 0:
                reason = 'Nearest reference. It does not carry the anchors.'
            else:
                reason = f"Carries {' and '.join(s['label'].lower() for s in slots if self.slot_matches(a, s))} only."
            evidence.append({'assetId': a['id'], 'reason': reason})

        winner_region_def = next((r for r in self.region_list if r['id'] == winner['region']['id']), self.region_list[0] if self.region_list else None)
        near_misses = make_near_misses(cluster_ids, slots, assets)
        facet_chips = self.facet_chips(member_assets if conjunction else cluster_assets, slots, {})

        return {
            'query': trimmed,
            'anchor': ' × '.join(s['label'] for s in slots),
            'title': trimmed,
            'definition': (conjunction and f"Two anchors, {' and '.join(s['label'].lower() for s in slots)}, with no single reference showing both.") or definition_for(slots),
            'grade': grade,
            'score': score_for(grade, references, origins),
            'confidence': confidence_for(grade, references, origins, slots, unknown),
            'components': slots,
            'evidence': evidence,
            # The field lights exactly `memberIds`. For a conjunction these are
            # the partial matches; `stats.partial` is their count. For every
            # other grade they are the references, and `stats.references` counts
            # the same rows.
            'memberIds': member_ids,
            'winner': self.region_info(winner_region_def['id']) if winner_region_def else None,
            'runnerUp': runner_up,
            'alternatives': alternatives,
            'nearMisses': near_misses,
            'stats': ({'references': 0, 'origins': 0, 'sources': 0, 'partial': len(member_ids)} if conjunction else
                      {'references': references, 'origins': origins, 'sources': len(self.unique_sources(cluster_assets))}),
            'winnerRegion': winner_region_def['id'] if winner_region_def else None,
            'facetChips': facet_chips,
        }

    def facet_chips(self, cluster, slots, _dict):
        counts = {}
        for a in cluster:
            for fn in self.facet_order:
                for v in a.get('facets', {}).get(fn, []):
                    key = f"{fn}:{v}"
                    counts[key] = counts.get(key, 0) + 1
        chips = []
        for key, count in counts.items():
            fn, v = key.split(':', 1)
            chips.append({'facet': fn, 'value': v, 'label': self.value_label(fn, v), 'count': count,
                          'df': self.df.get(key, 1)})
        for s in slots:
            if not any(c['facet'] == s['facet'] and c['value'] == s['value'] for c in chips):
                chips.insert(0, {'facet': s['facet'], 'value': s['value'], 'label': s['label'],
                                 'count': sum(1 for a in cluster if self.slot_matches(a, s)),
                                 'df': self.df.get(f"{s['facet']}:{s['value']}", 1)})
        chips.sort(key=lambda c: (c['df'], -c['count']))
        # dedup
        seen = set()
        out = []
        for c in chips:
            k = (c['facet'], c['value'])
            if k in seen:
                continue
            seen.add(k)
            out.append(c)
        return out[:6]

    def make_near_misses(self, cluster_ids, slots, assets, limit=3):
        if not slots or len(slots) < 2:
            return []
        result = []
        for a in assets:
            if a['id'] in cluster_ids:
                continue
            hits = self.slot_match_count(a, slots)
            if hits != 1:
                continue
            missing = next((s for s in slots if not self.slot_matches(a, s)), None)
            if not missing:
                continue
            actual = a.get('facets', {}).get(missing['facet'], [None])[0]
            result.append({
                'assetId': a['id'],
                'label': a['label'],
                'actual': self.value_label(missing['facet'], actual) if actual else 'no value',
                'reason': f"Looks close, but is {(self.value_label(missing['facet'], actual).lower() if actual else 'unlabelled')}, not {missing['label'].lower()}.",
            })
            if len(result) >= limit:
                break
        return result


def grade_for(references, origins, conjunction):
    if conjunction:
        return 'thin-conjunction'
    if references >= 3 and origins >= 3:
        return 'strong'
    if references >= 3 and origins >= 2:
        return 'emerging'
    return 'thin'


def score_for(grade, references, origins):
    base = {'strong': 0.78, 'emerging': 0.65, 'thin': 0.47, 'thin-conjunction': 0.4, 'nothing': 0}.get(grade, 0)
    return min(0.94, base + min(references, 12) * 0.01 + min(origins, 6) * 0.008)


def confidence_for(grade, references, origins, slots, unknown):
    labels = ' and '.join(s['label'].lower() for s in slots)
    noun = 'reference' if references == 1 else 'references'
    if grade == 'strong':
        return f"{references} {noun} from {origins} independent origins agree on {labels}."
    if grade == 'emerging':
        return f"{references} {noun} from {origins} origins line up, but the pattern needs another source."
    if grade == 'thin-conjunction':
        return f"{slots[0]['label'] if len(slots)==2 else 'The first anchor'} and {slots[1]['label'].lower() if len(slots)>1 else 'the second anchor'} exist separately, but no single reference shows both."
    if grade == 'thin':
        return f"{references} {noun} {'is' if references == 1 else 'are'} close enough to point at, but the group is not yet consistent."
    slot_text = labels
    unknown_text = ' '.join(unknown)
    missing = (f"{slot_text} with {unknown_text}" if (slot_text and unknown_text) else slot_text or unknown_text or 'this combination')
    return f"No reference combines {missing}. The nearest values are below."


def definition_for(slots):
    if not slots:
        return 'References nearest to this question, with their receipts.'
    if len(slots) == 1:
        return f"References where {slots[0]['label'].lower()} is the organising idea."
    return f"References that carry {' and '.join(s['label'].lower() for s in slots)} together."


def label_list(slots):
    if not slots:
        return 'the query'
    return ' and '.join(s['label'].lower() for s in slots)


def make_near_misses(cluster_ids, slots, assets, limit=3):
    if not slots or len(slots) < 2:
        return []
    result = []
    for a in assets:
        if a['id'] in cluster_ids:
            continue
        hits = sum(1 for s in slots if s['value'] in a.get('facets', {}).get(s['facet'], []))
        if hits != 1:
            continue
        missing = next((s for s in slots if s['value'] not in a.get('facets', {}).get(s['facet'], [])), None)
        if not missing:
            continue
        actual_vals = a.get('facets', {}).get(missing['facet'], [])
        actual = actual_vals[0] if actual_vals else None
        result.append({
            'assetId': a['id'],
            'label': a['label'],
            'actual': (actual and None) or 'no value',
            'reason': f"Looks close, but is {'unlabelled' if not actual else actual.lower()}, not {missing['label'].lower()}.",
        })
        if len(result) >= limit:
            break
    return result