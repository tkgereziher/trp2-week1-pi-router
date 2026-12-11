# Held-out tasks (Week 1 Final)

Received from the program team on 2026-12-11. The list below is copied unchanged; the same five tasks are run by every participant.

> Hi all, here are the held-out tasks for the Week 1 Final. Everyone runs the same five, from the SWE-rebench leaderboard dataset on Harbor:
>
> nesquena__hermes-webui-330_interface: https://hub.harborframework.com/tasks/swe-rebench/nesquena__hermes-webui-330_interface
> pyinfra-dev__pyinfra-1679_interface: https://hub.harborframework.com/tasks/swe-rebench/pyinfra-dev__pyinfra-1679_interface
> copier-org__copier-2646: https://hub.harborframework.com/tasks/swe-rebench/copier-org__copier-2646
> olofk__fusesoc-776_interface: https://hub.harborframework.com/tasks/swe-rebench/olofk__fusesoc-776_interface
> sigma67__ytmusicapi-909_interface: https://hub.harborframework.com/tasks/swe-rebench/sigma67__ytmusicapi-909_interface

## Machine-readable list

`tasks/heldout.txt` holds the same five ids in Harbor form (`swe-rebench/<id>`), for `scripts/run_config.sh`.

## Overlap with the tuning set

`copier-org__copier-2646` was also in the 20-task tuning set (`tasks/tuning.txt`, picked by `scripts/select_tuning.py` on 2026-12-07).
No tuning run had used it when the list arrived, so no tuning result was influenced by it. It is removed from every tuning list
(see `tasks/TUNING.md`). Four of the five held-out tasks are `_interface` variants, a format the tuning set excluded on purpose;
that gap is recorded in `KNOWN_GAPS.md`.
