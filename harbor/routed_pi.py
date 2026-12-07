"""Harbor agent: stock Harbor Pi adapter + the Copperline router plugin.

Used for configurations D and E (and A/B with routing off, so every configuration
runs the same adapter and emits the same receipts/traces).

    harbor run ... --agent-import-path harbor.routed_pi:RoutedPi \
        --ak router_engine=rules --ak router_mode=route

router_mode:
    route   - plugin loaded, routing on (D/E)
    pinned  - plugin loaded, routing off: Pi stays on --model (A/B); traces + receipt still written

How it is wired: Pi auto-discovers <config-dir>/extensions/<name>/index.js. We upload the
bundled plugin (plugin/dist/router.js), the policy file and a small runtime JSON there, for
both the default config dir (~/.pi/agent) and Harbor's isolated one (/tmp/harbor-pi-agent).
The plugin writes its JSONL trace and receipt under the agent logs dir, which Harbor copies
back into the trial directory (runs/<job>/<trial>/agent/router/).
"""

from __future__ import annotations

import json
import shlex
from pathlib import Path
from typing import Any

from harbor.agents.installed.pi import Pi

REPO = Path(__file__).resolve().parent.parent
PLUGIN_JS = REPO / "plugin" / "dist" / "router.js"
POLICY = REPO / "policy" / "router-policy.yaml"
WEIGHTS = REPO / "plugin" / "logreg-weights.json"
EXT_NAME = "copperline-router"
STAGING = "/tmp/copperline-router-staging"


class RoutedPi(Pi):
    def __init__(
        self,
        *args: Any,
        router_engine: str = "rules",
        router_mode: str = "route",
        router_run_id: str | None = None,
        **kwargs: Any,
    ) -> None:
        if router_engine not in {"rules", "logreg"}:
            raise ValueError(f"router_engine must be rules|logreg, got {router_engine}")
        if router_mode not in {"route", "pinned"}:
            raise ValueError(f"router_mode must be route|pinned, got {router_mode}")
        super().__init__(*args, **kwargs)
        self._router_engine = router_engine
        self._router_mode = router_mode
        self._router_run_id = router_run_id

    async def configure(self, environment) -> None:  # type: ignore[override]
        await super().configure(environment)
        if not PLUGIN_JS.exists():
            raise RuntimeError(f"{PLUGIN_JS} missing: run `npm --prefix plugin run build` first")
        trial = self.logs_dir.parent.name
        task_id = trial.split("__")[0]
        runtime = {
            "PI_ROUTER_ENGINE": self._router_engine,
            "PI_ROUTER_OFF": "1" if self._router_mode == "pinned" else "0",
            "PI_ROUTER_TRACE_DIR": str(self.environment_logs_dir / "router"),
            "PI_ROUTER_RUN_ID": self._router_run_id or trial,
            "PI_ROUTER_TASK_ID": task_id,
            "PI_VERSION": self._version or "unknown",
        }
        await environment.exec(command=f"mkdir -p {STAGING} && chmod 777 {STAGING}", user="root")
        await environment.upload_file(PLUGIN_JS, f"{STAGING}/index.js")
        await environment.upload_file(POLICY, f"{STAGING}/router-policy.yaml")
        if WEIGHTS.exists():
            await environment.upload_file(WEIGHTS, f"{STAGING}/logreg-weights.json")
        await self._upload_config_text(
            environment,
            content=json.dumps(runtime, indent=2) + "\n",
            remote_path=f"{STAGING}/router-runtime.json",
            filename="router-runtime.json",
        )
        await environment.exec(command=f"chmod -R a+rX {STAGING}", user="root")
        dests = ["$HOME/.pi/agent/extensions/" + EXT_NAME, "/tmp/harbor-pi-agent/extensions/" + EXT_NAME]
        cmd = " && ".join(f'mkdir -p "{d}" && cp -r {STAGING}/. "{d}/"' for d in dests)
        cmd += f" && mkdir -p {shlex.quote(runtime['PI_ROUTER_TRACE_DIR'])}"
        await self.exec_as_agent(environment, command=cmd)
