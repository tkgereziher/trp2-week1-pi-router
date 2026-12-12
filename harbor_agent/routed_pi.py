"""Harbor agent: stock Harbor Pi adapter + the Copperline router plugin.

Used for configurations D and E (and A/B with routing off, so every configuration
runs the same adapter and emits the same receipts/traces).

    harbor run ... --agent-import-path harbor_agent.routed_pi:RoutedPi \
        --ak version=1.8.0 --ak router_engine=rules --ak router_mode=route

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
import os
import shlex
from pathlib import Path
from typing import Literal

from pydantic import Field

from harbor.agents.installed.pi import Pi, PiOptions

REPO = Path(__file__).resolve().parent.parent
PLUGIN_JS = REPO / "plugin" / "dist" / "router.js"
POLICY = REPO / "policy" / "router-policy.yaml"
WEIGHTS = REPO / "plugin" / "logreg-weights.json"
EXT_NAME = "copperline-router"
STAGING = "/tmp/copperline-router-staging"
NODE_TARBALL = REPO / "cache" / "node-v22.21.0-linux-x64.tar.gz"  # sha256 checked by scripts/fetch_node.sh


# Pi retry policy for every configuration: 8 retries, backoff 4 s doubling, each wait capped at 60 s
# (about 5 minutes in all). See configure().
PI_RETRY_SETTINGS = {"enabled": True, "maxRetries": 8, "baseDelayMs": 4000, "maxAgentDelayMs": 60000}


class RoutedPiOptions(PiOptions):
    """Pi's options plus the router's. No CLI/env annotation: they never reach Pi's argv."""

    router_engine: Literal["rules", "logreg"] = Field(default="rules", description="Decision engine.")
    router_mode: Literal["route", "pinned"] = Field(
        default="route", description="route = routing on (D/E); pinned = plugin loaded, routing off (A/B)."
    )
    router_run_id: str | None = Field(default=None, description="Trace run id; defaults to the trial name.")
    router_max_calls: int | None = Field(
        default=None,
        description="Cap on successful model calls per task (provider errors and retries do not count).",
    )


class RoutedPi(Pi):
    options_model = RoutedPiOptions
    options: RoutedPiOptions

    # Harbor resolves providers with LiteLLM names; Pi 1.8.0 names some differently.
    # Without this, `-m gemini/...` launches `pi --provider gemini`, which Pi does not know
    # (its Google provider is `google`, keyed by GEMINI_API_KEY).
    _PI_PROVIDER_NAMES = {"gemini": "google"}

    # Harbor gives Pi only the launch provider's key. A routed run (D/E/Best) also calls the
    # other provider in the policy pool, so its key is added to the trial's exec env here.
    # Values come from the host environment (`harbor run --env-file .env`); they are applied
    # per exec by Harbor's Trial and are not written to the job config under runs/.
    _ROUTING_KEY_NAMES = ("GEMINI_API_KEY", "OPENROUTER_API_KEY")
    # Policy v3.1 key rotation: second keys, copied into the variable Pi reads when the first key hits a
    # daily limit (policy `key_rotation`). Passed in every mode, like pacing, and only if set on the host.
    _ROTATION_KEY_NAMES = ("GEMINI_API_KEY_2", "OPENROUTER_API_KEY_2")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        names = list(self._ROTATION_KEY_NAMES)
        if self.options.router_mode == "route":
            names = list(self._ROUTING_KEY_NAMES) + names
        for name in names:
            value = os.environ.get(name)
            if value and name not in self._extra_env:
                self._extra_env[name] = value

    @classmethod
    def resolve_model_connection_config(cls, model_name, resolve_env, **options):  # type: ignore[override]
        from dataclasses import replace

        access = super().resolve_model_connection_config(model_name, resolve_env, **options)
        if access.provider in cls._PI_PROVIDER_NAMES:
            access = replace(access, provider=cls._PI_PROVIDER_NAMES[access.provider])
        return access

    async def install(self, environment) -> None:  # type: ignore[override]
        """Install Node without GitHub, then Pi from npm.

        The stock adapter runs nvm's installer, which `git clone`s nvm from GitHub in every
        trial. On this project's network that clone failed (runs/monday-pi-flashlite). Instead
        we upload a Node tarball downloaded once and checksum-verified on the host, and write a
        one-line ~/.nvm/nvm.sh because Harbor's run command sources that file before `pi`.
        """
        if not NODE_TARBALL.exists():
            raise RuntimeError(f"{NODE_TARBALL} missing: run scripts/fetch_node.sh first")
        version = self._version or "1.8.0"
        await environment.exec(command="mkdir -p /tmp/node-dl && chmod 777 /tmp/node-dl", user="root")
        await environment.upload_file(NODE_TARBALL, f"/tmp/node-dl/{NODE_TARBALL.name}")
        await environment.exec(command="chmod -R a+rX /tmp/node-dl", user="root")
        await self.exec_as_agent(
            environment,
            command=(
                "set -eu; "
                'NODE_HOME="$HOME/.local/node"; mkdir -p "$NODE_HOME" "$HOME/.nvm"; '
                f'tar -xzf /tmp/node-dl/{NODE_TARBALL.name} -C "$NODE_HOME" --strip-components=1; '
                'printf "%s\\n" "export PATH=\\"$NODE_HOME/bin:\\$PATH\\"" > "$HOME/.nvm/nvm.sh"; '
                '. "$HOME/.nvm/nvm.sh"; node --version; npm -v; '
                f"npm install -g --ignore-scripts @earendil-works/pi-coding-agent@{shlex.quote(version)}; "
                "pi --version"
            ),
        )

    async def configure(self, environment) -> None:  # type: ignore[override]
        await super().configure(environment)
        if not PLUGIN_JS.exists():
            raise RuntimeError(f"{PLUGIN_JS} missing: run `npm --prefix plugin run build` first")
        trial = self.logs_dir.parent.name
        task_id = trial.split("__")[0]
        runtime = {
            "PI_ROUTER_ENGINE": self.options.router_engine,
            "PI_ROUTER_OFF": "1" if self.options.router_mode == "pinned" else "0",
            "PI_ROUTER_TRACE_DIR": str(self.environment_logs_dir / "router"),
            "PI_ROUTER_RUN_ID": self.options.router_run_id or trial,
            "PI_ROUTER_TASK_ID": task_id,
            "PI_VERSION": self._version or "unknown",
        }
        if self.options.router_max_calls:
            runtime["PI_ROUTER_MAX_CALLS"] = str(self.options.router_max_calls)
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
        # Same retry budget for every configuration, merged into Pi's settings.json in both config
        # dirs. Pi 1.8.0's default (3 retries: 2 s, 4 s, 8 s) gives up during the free tiers' bursts
        # of 503 "high demand" (runs/aborted/README.md), which ends the task.
        merge = (
            "const fs=require('fs'),p=process.argv[1];let s={};"
            "try{s=JSON.parse(fs.readFileSync(p,'utf8'))}catch(e){}"
            f"s.retry=Object.assign({{}},s.retry,{json.dumps(PI_RETRY_SETTINGS)});"
            "fs.mkdirSync(require('path').dirname(p),{recursive:true});"
            "fs.writeFileSync(p,JSON.stringify(s,null,2))"
        )
        for d in ("$HOME/.pi/agent", "/tmp/harbor-pi-agent"):
            cmd += f' && . "$HOME/.nvm/nvm.sh" && node -e {shlex.quote(merge)} "{d}/settings.json"'
        cmd += f" && mkdir -p {shlex.quote(runtime['PI_ROUTER_TRACE_DIR'])}"
        await self.exec_as_agent(environment, command=cmd)
