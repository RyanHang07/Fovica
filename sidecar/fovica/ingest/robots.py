"""robots.txt gate for URL capture.

robots.txt governs crawling etiquette, not copyright. It is one input to a
capture decision, not permission on its own: `capture.terms_basis` records the
separate terms judgement.

The policy is per origin and cached for the life of one ingest run. A 401/403 is
a refusal, a 404/410 means "no rules", and a 5xx or network failure is treated
as a refusal rather than an accidental licence. The caller may override a
refusal for a single capture, but must record why.

The rule matcher is local rather than `urllib.robotparser`: the stdlib parser
drops a query string from a `Disallow` pattern (`Disallow: /websites/?` becomes
`/websites/`, blocking page 1 too) and percent-encodes `*` and `$` wildcards.
Here rules match the request target's path *and* query, with `*` wildcards,
a trailing `$` end anchor, longest-match precedence and Allow winning ties.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable
from urllib.parse import urlparse

from ..http import USER_AGENT, fetch

# The size RFC 9309 asks a crawler to read at least.
MAX_ROBOTS_BYTES = 500 * 1024

Fetcher = Callable[[str], "tuple[int, bytes]"]


@dataclass(frozen=True)
class RobotsDecision:
    """One answer for one URL, with enough detail to record it."""

    allowed: bool
    reason: str
    rule: str | None = None
    crawl_delay: float | None = None

    def to_dict(self) -> dict:
        return {
            "allowed": self.allowed,
            "reason": self.reason,
            "rule": self.rule,
            "crawl_delay": self.crawl_delay,
        }


class RobotsDisallowed(ValueError):
    """A capture was refused by robots.txt (or because robots was unreadable)."""

    def __init__(self, url: str, reason: str):
        super().__init__(f"robots: {reason}")
        self.url = url
        self.reason = reason


def fetch_robots(url: str, timeout: float = 5.0) -> tuple[int, bytes]:
    """Fetch robots.txt. Returns `(status, body)`; status 0 means unreachable."""
    status, body, _headers = fetch(
        url, timeout=timeout, public_only=True, max_bytes=MAX_ROBOTS_BYTES
    )
    return status, body


@dataclass(frozen=True)
class _Rule:
    allow: bool
    pattern: str

    def matches(self, target: str) -> bool:
        return _matches(self.pattern, target)

    @property
    def length(self) -> int:
        return len(self.pattern)

    def describe(self) -> str:
        return f"{'Allow' if self.allow else 'Disallow'}: {self.pattern}"


def _matches(pattern: str, target: str) -> bool:
    """`*` wildcards and a final `$`, matched left to right in one pass.

    Not a regular expression: a site's own rules full of `*` could make one
    backtrack for minutes.
    """
    anchored = pattern.endswith("$")
    first, *rest = (pattern[:-1] if anchored else pattern).split("*")
    if not target.startswith(first):
        return False
    position = len(first)
    if not rest:
        return not anchored or position == len(target)
    last = rest.pop() if anchored else ""
    for part in rest:
        found = target.find(part, position)
        if found < 0:
            return False
        position = found + len(part)
    return not anchored or (
        target.endswith(last) and len(target) - len(last) >= position
    )


@dataclass
class _Group:
    agents: list[str] = field(default_factory=list)
    rules: list[_Rule] = field(default_factory=list)
    crawl_delay: float | None = None


class _RobotsRules:
    """Parsed robots.txt groups and the match rules for one user agent."""

    def __init__(self, text: str, user_agent: str):
        groups = _parse_groups(text)
        agent = user_agent.lower()
        best_length = -1
        for group in groups:
            for token in group.agents:
                if token != "*" and token in agent:
                    best_length = max(best_length, len(token))
        if best_length >= 0:
            selected = [
                group
                for group in groups
                if any(
                    token != "*" and token in agent and len(token) == best_length
                    for token in group.agents
                )
            ]
        else:
            selected = [group for group in groups if "*" in group.agents]
        self.rules = [rule for group in selected for rule in group.rules]
        delays = [
            group.crawl_delay
            for group in selected
            if group.crawl_delay is not None
        ]
        self.crawl_delay = max(delays) if delays else None

    def matching_rule(self, target: str) -> _Rule | None:
        best: _Rule | None = None
        for rule in self.rules:
            if not rule.matches(target):
                continue
            if (
                best is None
                or rule.length > best.length
                or (rule.length == best.length and rule.allow and not best.allow)
            ):
                best = rule
        return best

    def allows(self, target: str) -> bool:
        rule = self.matching_rule(target)
        return rule is None or rule.allow


def _parse_groups(text: str) -> list[_Group]:
    groups: list[_Group] = []
    current: _Group | None = None
    in_rules = False
    for raw_line in text.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            current = None
            in_rules = False
            continue
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        key = key.strip().lower()
        value = value.strip()
        if key == "user-agent":
            if current is None or in_rules:
                current = _Group()
                groups.append(current)
                in_rules = False
            if value:
                current.agents.append(value.lower())
        elif key in ("allow", "disallow"):
            if current is None:
                continue
            in_rules = True
            if not value:
                # An empty Disallow (or Allow) means "no restriction".
                continue
            current.rules.append(
                _Rule(key == "allow", value)
            )
        elif key == "crawl-delay":
            if current is None:
                continue
            try:
                delay = float(value)
            except ValueError:
                continue
            if delay < 0:
                continue
            if current.crawl_delay is None:
                current.crawl_delay = delay
            else:
                current.crawl_delay = max(current.crawl_delay, delay)
    return groups


class RobotsPolicy:
    """Per-origin robots.txt policy with an injectable fetcher.

    `fetcher` exists so tests never touch the network and so a harvester can
    share one cache across a batch.
    """

    def __init__(
        self,
        fetcher: Fetcher | None = None,
        user_agent: str = USER_AGENT,
        timeout: float = 5.0,
    ):
        self.fetcher = fetcher or (lambda robots_url: fetch_robots(robots_url, timeout))
        self.user_agent = user_agent
        # origin -> ("rules", rules, reason) | ("allow", None, reason) | ("deny", None, reason)
        self._cache: dict[str, tuple[str, _RobotsRules | None, str]] = {}

    def check(self, url: str) -> RobotsDecision:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return RobotsDecision(False, "unsupported scheme")
        origin = f"{parsed.scheme}://{parsed.netloc}"
        kind, rules, reason = self._rules_for(origin)
        if kind == "allow":
            return RobotsDecision(True, reason)
        if kind == "deny":
            return RobotsDecision(False, reason)

        assert rules is not None
        path = parsed.path or "/"
        target = f"{path}?{parsed.query}" if parsed.query else path
        try:
            rule = rules.matching_rule(target)
        except Exception:
            return RobotsDecision(False, "robots.txt could not be parsed")
        allowed = rule is None or rule.allow
        return RobotsDecision(
            allowed,
            "allowed by robots.txt" if allowed else "disallowed by robots.txt",
            rule=rule.describe() if rule is not None else None,
            crawl_delay=rules.crawl_delay,
        )

    def _rules_for(self, origin: str) -> tuple[str, _RobotsRules | None, str]:
        cached = self._cache.get(origin)
        if cached is not None:
            return cached
        status, body = self.fetcher(f"{origin}/robots.txt")
        if status == 200:
            try:
                text = body.decode("utf-8", errors="replace")
                rules = _RobotsRules(text, self.user_agent)
                value = ("rules", rules, "robots.txt found")
            except Exception:
                value = ("deny", None, "robots.txt could not be parsed")
        elif status in (401, 403):
            value = ("deny", None, f"robots.txt returned {status}")
        elif status in (404, 410):
            value = ("allow", None, f"robots.txt returned {status}")
        elif status == 0:
            value = ("deny", None, "robots.txt could not be read")
        elif 500 <= status < 600:
            value = ("deny", None, f"robots.txt returned {status}")
        else:
            value = ("allow", None, f"robots.txt returned {status}")
        self._cache[origin] = value
        return value
