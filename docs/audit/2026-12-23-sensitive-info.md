# Sensitive information, 2026-12-23

Before the handoff to Claude Duet. Checked: all 865 file versions in the Git history of
every branch, commit messages, pull request texts, image metadata, the screenshots in
`docs/`, and what lies in the project folder without being tracked. The scan used our own
patterns, not gitleaks or trufflehog, so an unusual key format could be missed.

| Checked | Result |
|---|---|
| Keys, tokens, passwords, private keys, logins in links | None, now or in the history |
| Local library, databases, `.env` files | Never committed |
| The Windows user name | Not in any current file. In older versions of `PRODUCT.md`, `app/README.md` and `evals/report.md` |
| Commit author | Name and Gmail address, on every commit made here |
| Screenshots and image metadata | Sample data only, no metadata |
| The repo | Private, one person has access, no forks, pages, releases or stored secrets |
| Launch token of the installed app | Random at every start. The fixed `dev` token is for development only |
| `sourcing/queue.jsonl`, `corpus/manifest.jsonl` | Public websites and open licences, with the public names of designers. The queue shows which sites were collected |

Fixed: `audit/importtime.log` is removed (a stray 800 KB debug log), and `opencode.json`
is ignored, because it holds paths of this computer.

## Handing over

- **Give access to the private repo, not a copy of the folder.** The folder also holds
  ignored files that must not leave: copies of the library database in `audit/.work`,
  `audit/.work-run` and `evals/.work`, plus `opencode.json` and
  `docs/planning-visual-design-knowledge-graph.json` with personal paths.
- **The third-party skill** in `.claude/skills/impeccable` (69 files) was
  flagged as a critical risk when it was installed. Its launcher downloads a program from
  GitHub and runs it, after comparing it with a checksum. An assistant working in the
  repo can pick it up by itself. Nothing in the app needs it. Open: keep or remove.
- **The history** keeps the user name and the email address. Removing them means
  rewriting every commit; not worth it while the repo is private.
