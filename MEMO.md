# To: VP of Engineering, Copperline · From: tooling team · Re: should we route models in Pi?

> **DRAFT.** The decision rule below was written on 2026-12-11, before B or Best ran on a held-out task, and is
> committed before those runs. The recommendation will be whatever the rule gives; ⏳ marks figures still to come.

## Recommendation

⏳ **One of the two, chosen by the rule below:**

- **Do not turn routing on.** On five of our kind of tasks it did not show a saving worth a failed task. Keep every
  session pinned to one model. The plugin stays useful switched off, for its receipts and traces.
- **Pilot routing on one team, switched on by default but with the off switch advertised**, and decide after a month of
  real sessions. It saved ⏳ per passed task and failed no task that the pinned model passed.

**Decision rule, fixed before the results:** recommend the pilot only if Best passes every task that A passed **and**
costs less than A per passed task at list price. Otherwise, do not turn routing on. Five tasks cannot show a small
drop in quality, so we count any lost task as a real loss.

## What it saved and what it cost, on five held-out tasks

| | Pinned to the stronger model (A) | Pinned to the cheapest model (B) | With the router (Best) |
|---|---|---|---|
| Tasks passed | 1 of 5 | ⏳ of 5 | ⏳ of 5 |
| Cost per passed task, at list price | $0.40 | ⏳ | ⏳ |
| Share of input served from the provider's cache | 69% | ⏳ | ⏳ |
| Model switches | 0 | 0 | ⏳ |

What this does **not** show: five tasks, one run each, every task stopped at 20 model calls. One task more or less is
within chance. Both models were on free tiers, so we spent $0. Costs are what the same tokens would cost at published
prices. Our models were the cheapest pair whose free tiers could run the test, not the models Copperline pays for today,
so the absolute numbers will not carry over to our bill. The method will: run the same comparison on your own models.
Full detail: RESULTS.md, KNOWN_GAPS.md.

Where the router lost: ⏳ (stated plainly, task by task).

## What an engineer sees

- Nothing changes in how they work. Before each model call the router picks a model and effort and writes one line
  explaining why.
- `/route` shows the last five decisions in plain words: which model and which rule, and why. The priced estimate of
  staying versus switching is in each decision's trace record.
- At the end of each task, a receipt: model mix, cost, cache hit rate, and an estimate of the cost of staying on one model.
- Work under `payments/` or `auth/` always runs on the strongest tier. Nothing in a ticket can lower that.

## How to turn it off

- One engineer, one session: type `/route off`. Pi stays on one model for the rest of the session.
- Everyone: set `routing_enabled: false` in `policy/router-policy.yaml`, or start Pi with `PI_ROUTER_OFF=1`.
- The rules are one file, `POLICY.md`, written to be read without code.
