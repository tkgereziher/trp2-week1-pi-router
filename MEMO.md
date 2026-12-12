# To: VP of Engineering, Copperline · From: tooling team · Re: should we route models in Pi?

## Recommendation

**Pilot routing on one team, switched on by default but with the off switch advertised, and decide after a month
of real sessions.** That is what our rule gives: the router failed no task the pinned model passed, and cost 16% less
per passed task at list price ($0.33 against $0.40).

**Decision rule, fixed before the results** (written 2026-12-11 and committed before B or Best ran on a held-out task):
recommend the pilot only if Best passes every task that A passed **and** costs less than A per passed task at list
price. Otherwise, do not turn routing on. Five tasks cannot show a small drop in quality, so we count any lost task
as a real loss.

**Read the pilot as a test, not a rollout.** The 16% is not evidence that routing saves money. It comes from one task,
on which both setups used the same model; the router's run happened to get much more of its prompt from Google's
cache, which the router does not control. On the four tasks neither setup solved, the router cost 3% more. What the
test does show is that routing did no harm here: it lost no task, every call went to the model it chose, and it is
easy to switch off. A month of real sessions with receipts is how we find out whether it saves anything.

## What it saved and what it cost, on five held-out tasks

| | Pinned to the stronger model (A) | Pinned to the cheapest model (B) | With the router (Best) |
|---|---|---|---|
| Tasks passed | 1 of 5 | 0 of 5 | 1 of 5 (the same task as A) |
| Cost per passed task, at list price | $0.40 | none passed ($0.02 for all five) | $0.33 |
| Share of input served from the provider's cache | 69% | 84% | 77% |
| Model switches | 0 | 0 | 1 to the cheap model, for 6 of 100 calls; plus 6 changes of reasoning effort |

What this does **not** show: five tasks, one run each, every task stopped at 20 model calls. One task more or less is
within chance. Both models were on free tiers, so we spent $0. Costs are what the same tokens would cost at published
prices. Our models were the cheapest pair whose free tiers could run the test, not the models Copperline pays for today,
so the absolute numbers will not carry over to our bill. The method will: run the same comparison on your own models.
Full detail: RESULTS.md, KNOWN_GAPS.md.

Where the router lost, task by task: it lost no task. It cost more than the pinned model on two tasks it failed:
67% more on one (its conversation grew larger, so it also ran 2 minutes longer) and 1% more on another. In practice the
router ran our stronger model at its normal effort on nearly every call: it started cheaply, judged after five calls
that each task was stuck, and stepped up.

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
