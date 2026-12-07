# Routers found on Monday 2026-12-07 (check required by the brief)

The brief says that as of 2026-12-05 nothing open ran inside Pi, priced switches against the warm cache, and so on.
A web search on 2026-12-07 found several open Pi extensions that **claim** some of that. These descriptions come
from search-result summaries and READMEs. **None of their code has been reviewed yet**, and no claim below is verified.

| Project | Claimed behaviour relevant to us | Status |
|---|---|---|
| [nickpkg/pi-auto-model](https://github.com/nickpkg/pi-auto-model) | Cache-aware: stay priced at cache-read, switch at max(input, cache-write); cache treated as cold after compaction; explainable decisions; thinking-level control | Closest to our switch-cost model. Read before Tuesday |
| [pi-shift-router](https://pi.dev/packages/pi-shift-router) (listed ~2026-11-25) | Suppresses mid-session downgrades while the cache is warm | Same idea as our step-down payback rule |
| [yeliu84/pi-model-router](https://github.com/yeliu84/pi-model-router) | Per-turn tiers; sticky on tool-result continuations to keep the cache and thinking signatures | Per turn, no explicit pricing claimed |
| [@ygncode/pi-model-router](https://www.npmjs.com/package/@ygncode/pi-model-router) | LLM-based; `minSwitchConfidence` to avoid cache misses | Confidence gate, like our `engine_min_confidence` |
| [alpozcan/pi-triage](https://github.com/alpozcan/pi-triage) | Routes once, then only suggests upgrades; never downgrades | Upgrade-only design |
| [jsermersheim-hv/pi-smart-router](https://github.com/jsermersheim-hv/pi-smart-router), [beettlle fork](https://github.com/beettlle/pi-smart-router) | Local / economy / frontier tiers, session pinning, cache break-even | |
| [jiangge/pi-router](https://github.com/jiangge/pi-router) | Channel routing with a fallback chain | Not cost routing |
| pi-jev-router 0.5.0 (named in the brief) | Once per session via Jev (Vercel AI Gateway); built against Pi 0.85.1 | Not usable here: no gateway key |

What none of them claims (still to verify): a policy file separate from swappable engines, sub-task routing with a
written spec, per-decision JSONL traces with estimate against reported usage, or an evaluation on held-out tasks.

No code from any of these is used in this repository. If any is used later, it gets credited in the README.
