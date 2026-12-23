"""Scripted design sourcing: queue, allowlist-gated harvest, capture bridge.

The gallery harvest only collects *links*; capture happens at the target site
as a separate, reviewed step. `sourcing/allowlist.json` is the gate, not this
package: a collector runs only when its entry has `enabled: true`, a recorded
`terms_checked_at`, and explicit link rules.
"""
