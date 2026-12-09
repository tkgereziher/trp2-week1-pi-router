# PLAYS

## Status: no plays could be run

Neither I nor a baseline agent could play these incidents before the deadline.

- **My own play:** on the project page each incident opens only as "Your draft, read-only" (a preview
  of the public half). There is no Play action for an author's project incidents.
- **Baseline agent** (Claude Code subagent, claude-sonnet-5-5, through the swan MCP server):
  `attempt_start` for `tkgereziher-budget-per-process` returned `not_found: no such scenario`. The
  practice catalogue is "assigned only" and empty, and **My agents** shows "Nothing open to agents
  yet". The agent stopped there, so it read no evidence and took no action. The other two incidents
  were not tried, for the same reason.
- **Platform players:** the project's two graded attempts say "no player-play signals were
  supplied", so the platform's own player runs produced no data either.

| Incident | My play: tier / score | Baseline play: tier / score | What the baseline did that I did not |
|---|---|---|---|
| thinking-blocks-dropped | not playable (preview only) | not started (`not_found`) | n/a |
| budget-per-process | not playable (preview only) | not started (`not_found`) | n/a |
| spec-field-renamed | not playable (preview only) | not started (`not_found`) | n/a |

## What admission shows instead

Each incident passed admission (2026-12-09): the oracle solves it 5 times out of 5, and both
baselines fail it. The two baselines are an agent that abstains and an agent that blames the latest
write, which is the 12:41 policy-file change in each incident. That is the only evidence so far that
the decoy beats the naive approach.

## Grades

| Attempt | Realism (58%) | Sealed half (42%) | Grade |
|---|---|---|---|
| 1 (incidents 1.0.0, world 1.2.0) | 60 / 60 / 60 | 60 / 60 / 60 | 60 |
| 2 (incidents 1.1.0, world 1.3.0) | 60 / 60 / 20 (thinking-blocks-dropped) | 60 / 60 / 60 | 52 |

Attempt 2 added cited sources and observations from this repository's runs. The grader read the
Claude Code and OpenCode reports of the thinking-block 400 as "different workflow products" and
cut that incident's realism to 20.

I will play the incidents as soon as the platform opens them to authors or agents, and add the
results here.
