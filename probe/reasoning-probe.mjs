#!/usr/bin/env node
/**
 * Daily probe of the reasoning_effort values each ClinePass model accepts.
 *
 * Strategy (cheap + token-free): POST a chat completion with a deliberately
 * invalid `reasoning_effort`. ClinePass rejects it with a 400 whose error
 * message lists the accepted enum — ONE request per model, zero tokens burned.
 * If a model instead ignores the invalid value (HTTP 200), fall back to
 * probing each candidate individually with `max_tokens: 1` (still cheap).
 *
 * Output: reasoning-probe-results.json
 *   { probedAt, models: { "<cline-pass/model>": { status, efforts[] } } }
 *
 * Usage:  CLINE_API_KEY=... node probe/reasoning-probe.mjs
 * Env:    CLINE_API_BASE (default https://api.cline.bot)
 *         PROBE_OUT      (default reasoning-probe-results.json)
 */
import { writeFile } from "node:fs/promises";

const API_BASE = (process.env.CLINE_API_BASE ?? "https://api.cline.bot").replace(/\/+$/, "");
const KEY = process.env.CLINE_API_KEY;
const OUT = process.env.PROBE_OUT ?? "reasoning-probe-results.json";
const CANDIDATES = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const INVALID = "__pier_probe_does_not_exist__";

if (!KEY) {
  console.error("CLINE_API_KEY is required");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "X-CLIENT-TYPE": "pi" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET/POST with a tiny 429 backoff. */
async function fetchJson(path, init = {}, retries = 3) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
    if (res.status === 429 && attempt < retries) {
      const delay = 1000 * 2 ** attempt;
      console.warn(`  429, backing off ${delay}ms`);
      await sleep(delay);
      continue;
    }
    return res;
  }
}

/**
 * Extract the accepted enum from a ClinePass validation error. The message
 * looks like: `expected one of \"none\"|\"minimal\"|...,"max\"` — backslash /
 * quote noise varies (double escaping through nested JSON), so we collect the
 * alphabetic tokens and de-dupe.
 */
function extractEffectiveEnum(text) {
  const m = text.match(/expected one of (.*?)\\",/);
  if (!m) return null;
  const tokens = m[1].match(/[a-z]+/g) ?? [];
  return [...new Set(tokens)];
}

/** Fallback: probe each candidate with a real (tiny) completion. */
async function probeEachCandidate(model) {
  const accepted = [];
  for (const effort of CANDIDATES) {
    const res = await fetchJson("/api/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model, messages: [{ role: "user", content: "x" }], max_tokens: 1, reasoning_effort: effort }),
    });
    if (res.ok) accepted.push(effort);
    else if (res.status === 401 || res.status === 403) {
      throw new Error(`auth error probing ${model}: ${(await res.text()).slice(0, 160)}`);
    }
    await sleep(120);
  }
  return accepted;
}

async function probeModel(model) {
  const res = await fetchJson("/api/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model, messages: [{ role: "user", content: "x" }], max_tokens: 1, reasoning_effort: INVALID }),
  });
  if (!res.ok) {
    const text = await res.text();
    const efforts = extractEffectiveEnum(text);
    if (efforts) return { status: "enum", efforts };
    return { status: "unparsed", http: res.status, detail: text.slice(0, 200) };
  }
  // Invalid value was accepted/ignored → probe each candidate individually.
  const efforts = await probeEachCandidate(model);
  return { status: "per-value", efforts };
}

// Advertised ClinePass set.
const recommended = await (await fetchJson("/api/v1/ai/cline/recommended-models")).json();
const advertised = Array.isArray(recommended?.clinePass) ? recommended.clinePass : [];
const models = advertised.map((e) => e?.id).filter(Boolean);
if (models.length === 0) {
  console.error("no clinePass models advertised");
  process.exit(2);
}

console.log(`probing ${models.length} models…`);
const results = { probedAt: new Date().toISOString(), models: {} };
for (const model of models) {
  process.stdout.write(`  ${model}: `);
  try {
    const r = await probeModel(model);
    results.models[model] = r;
    console.log(r.status === "enum" ? JSON.stringify(r.efforts) : `${r.status} ${JSON.stringify(r.efforts)}`);
  } catch (e) {
    results.models[model] = { status: "error", detail: String(e?.message ?? e).slice(0, 200) };
    console.log("error:", e?.message);
  }
  await sleep(200); // stay well under ClinePass rate limits
}

await writeFile(OUT, JSON.stringify(results, null, 2));
console.log(`\nwrote ${OUT}`);
