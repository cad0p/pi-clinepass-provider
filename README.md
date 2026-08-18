# pi-clinepass-provider — simplified: full reasoning levels for every model

Fork plan for [jellydn/pi-clinepass-provider](https://github.com/jellydn/pi-clinepass-provider).

## Design (final, simplified)

**Every cline-pass model gets the FULL `reasoning_effort` enum** (`off:none …
max:max`). No per-model tables, no override file, no heuristic gating.

Why this is safe (all verified live, 2026-08-18/19):
1. An invalid-value probe returns the full enum on **all 13 advertised models**
   — the ClinePass validator accepts every value on every model.
2. Every model genuinely reasons (real-inference check: reasoning tokens on all).
3. Some models honor the knob (minimax-m3: `none`→0 reasoning tokens,
   `max`→722), others don't scale (DeepSeek V4 Flash: always-on, non-monotonic,
   cosmetic — on both clinepass and opencode-go). Either way, no value 400s.
4. `supported_parameters` under-reports and is not worth gating on.

So sending `max` (or any level) is always valid; offering the whole range is a
real dial where the model honors it, and harmless where it doesn't.

## Code changes (`src/models.ts`)

- `FULL_EFFORT_MAP` constant, applied to every model (`thinkingLevelMap:
  FULL_EFFORT_MAP` in both the static `MODELS` mapping and the dynamic
  `buildRemoteModel`).
- Dynamic model list (NOT the 404 `/api/v1/models`):
  - `/api/v1/ai/cline/models` → catalog (name / context / max tokens / pricing)
  - `/api/v1/ai/cline/recommended-models` → the `clinePass` advertised set
  - matched across endpoints by `familyKey()` (strips `~`, `:suffix`,
    date/-latest suffixes)
- Static `MODELS_BASE` remains purely an availability fallback for API outages.

Deleted: `deriveThinkingLevelMap`, `supportsParameter`,
`effort-overrides.generated.ts`, and the probe→codegen pipeline.

## Optional: one-off verification probe

`probe/reasoning-probe.mjs` sends one token-free invalid-value request per
advertised model and prints the accepted enum — useful to (re)confirm the "all
levels valid" assumption manually after a ClinePass change:

```bash
CLINE_API_KEY=… node probe/reasoning-probe.mjs
```

Not wired into CI (by design — no workflow).

## Local (throwaway) install
Applied to the installed npm copy at `~/.pi/agent/npm/node_modules/.pnpm/
pi-clinepass-provider@1.2.0/node_modules/pi-clinepass-provider/src/models.ts`
(original at `models.ts.bak`). Reinstall/upgrade wipes it — the durable home is
your fork.
