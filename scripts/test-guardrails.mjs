// Proves that all four guardrails work.
// Run with:  npm run test:guardrails
// It uses fake model and search replies, so it needs no API keys and costs nothing.

import { mkdtempSync, existsSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { createGuard } from "../lib/guardrails.js";
import { POST as research } from "../app/api/research/route.js";
import { POST as approve } from "../app/api/approve/route.js";

process.env.GROQ_API_KEY = "test-key";
process.env.TAVILY_API_KEY = "test-key";

// ---------- fake Groq and Tavily ----------
const BRIEF = {
  company: "Acme Corp",
  what_they_sell: { text: "Anvils.", sources: [1] },
  customers: { text: "Coyotes.", sources: [2] },
  online_presence: { text: "Official site.", sources: [1] },
  growth_ideas: [
    { idea: "Idea A", why: "Because A.", sources: [1] },
    { idea: "Idea B", why: "Because B.", sources: [2] },
    { idea: "Idea C", why: "Because C.", sources: [1] },
  ],
  unverified: [],
};

const fake = { alwaysSearch: false, badToolFirst: false, publish: false, researchCalls: 0 };
const reply = (obj) => new Response(JSON.stringify(obj), { status: 200 });
const toolCall = (name, args) => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id: "call_" + Math.random(), type: "function", function: { name, arguments: JSON.stringify(args) } }],
});

globalThis.fetch = async (url, opts) => {
  if (String(url).includes("tavily")) {
    return reply({
      results: [
        { title: "Acme Official", url: "https://acme.example", content: "Acme sells anvils." },
        { title: "Acme News", url: "https://news.example/acme", content: "Acme customers include coyotes." },
      ],
    });
  }
  const body = JSON.parse(opts.body);
  const names = (body.tools || []).map((t) => t.function.name);
  const usage = { prompt_tokens: 500, completion_tokens: 100 };
  let message;

  if (names.includes("publish_brief")) {
    message = fake.publish ? toolCall("publish_brief", { title: "Acme Corp brief" }) : { role: "assistant", content: "Not publishing: too little evidence." };
  } else {
    fake.researchCalls++;
    if (names.length === 0) {
      message = { role: "assistant", content: JSON.stringify(BRIEF) }; // no tools offered: must write the brief
    } else if (fake.badToolFirst && fake.researchCalls === 1) {
      message = toolCall("delete_files", { path: "/" }); // a tool that is not allowed
    } else if (fake.alwaysSearch) {
      message = toolCall("web_search", { query: "Acme " + fake.researchCalls });
    } else if (fake.researchCalls >= 3) {
      message = { role: "assistant", content: JSON.stringify(BRIEF) };
    } else {
      message = toolCall("web_search", { query: "Acme " + fake.researchCalls });
    }
  }
  return reply({ choices: [{ message }], usage });
};

// ---------- tiny test helpers ----------
let failed = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${label}${detail ? "  (" + detail + ")" : ""}`);
  if (!ok) failed++;
}
function reset(settings = {}) {
  Object.assign(fake, { alwaysSearch: false, badToolFirst: false, publish: false, researchCalls: 0 }, settings);
}
const runResearch = async (body) =>
  (await research(new Request("http://test", { method: "POST", body: JSON.stringify({ company: "Acme Corp", ...body }) }))).json();
const decide = async (id, decision) => {
  const res = await approve(new Request("http://test", { method: "POST", body: JSON.stringify({ id, decision }) }));
  return { status: res.status, body: await res.json() };
};

// Approval tests write files, so run them inside a temporary folder
const originalDir = process.cwd();
const tmp = mkdtempSync(path.join(tmpdir(), "guardrail-test-"));

try {
  console.log("\nGuardrail 1: step limit");
  reset({ alwaysSearch: true });
  let r = await runResearch({ maxSteps: 2 });
  check("agent stops after 2 steps", r.guard.steps === 2, `steps used: ${r.guard.steps}`);
  check("on the last step it must write the brief", r.guard.forcedFinal === true && r.brief !== null);
  check("it only had time for 1 search", r.guard.searches === 1, `searches: ${r.guard.searches}`);
  reset({ alwaysSearch: true });
  r = await runResearch({ maxSteps: 500 });
  check("the browser cannot raise the limit above 8", r.guard.maxSteps === 8, `limit: ${r.guard.maxSteps}`);

  console.log("\nGuardrail 2: allowed-tool list");
  const g = createGuard();
  check("send_email is refused", g.checkTool("send_email").ok === false);
  check("delete_files is refused", g.checkTool("delete_files").ok === false);
  check("publish_brief is refused during research", g.checkTool("publish_brief", ["web_search", "fetch_page"]).ok === false);
  check("web_search is allowed", createGuard().checkTool("web_search").ok === true);
  reset({ badToolFirst: true });
  r = await runResearch({});
  check("a real model request for delete_files was blocked", r.guard.blocked.some((b) => b.tool === "delete_files"));
  check("the run still finished and wrote a brief", r.status === "ok" && r.brief !== null);
  reset();
  r = await runResearch({ simulate: "blocked_tool" });
  check("the simulated send_email request was blocked", r.guard.blocked.some((b) => b.tool === "send_email"));

  console.log("\nGuardrail 3: cost cap");
  reset({ alwaysSearch: true });
  r = await runResearch({ maxCostUsd: 0.01 });
  check("run stops when the estimated cost reaches the cap", r.status === "stopped" && r.guard.stoppedBy === "cost_cap", `cost: $${r.guard.costUsd.toFixed(4)} of $${r.guard.maxCostUsd}`);
  check("the cost never goes above the cap", r.guard.costUsd <= r.guard.maxCostUsd, `cost: $${r.guard.costUsd.toFixed(4)}`);
  check("no brief is produced after the cap", r.brief === null && r.approval === null);
  reset({ alwaysSearch: true });
  r = await runResearch({ maxCostUsd: 500 });
  check("the browser cannot raise the cap above $0.10", r.guard.maxCostUsd === 0.1, `cap: $${r.guard.maxCostUsd}`);

  console.log("\nGuardrail 4: human approval before publishing");
  process.chdir(tmp);
  const today = new Date().toISOString().slice(0, 10);
  const file = path.join(tmp, "published", `acme-corp-${today}.md`);

  reset({ publish: true });
  r = await runResearch({});
  check("the agent asks to publish and an approval request is created", r.approval !== null && r.approval.action === "publish_brief");
  check("nothing is published before a human decides", !existsSync(file));

  let d = await decide(r.approval.id, "reject");
  check("rejecting publishes nothing", d.body.status === "rejected" && !existsSync(file));
  d = await decide(r.approval.id, "approve");
  check("a used approval request cannot be used again", d.status === 404);

  reset({ publish: true });
  r = await runResearch({});
  d = await decide(r.approval.id, "approve");
  check("approving publishes the file", d.body.status === "published" && existsSync(file));
  check("the published file records the human approval", existsSync(file) && readFileSync(file, "utf-8").includes("Published after human approval"));
  d = await decide(r.approval.id, "approve");
  check("approving twice is refused", d.status === 404);
  d = await decide("not-a-real-id", "approve");
  check("a made-up approval id is refused", d.status === 404);
  const audit = readFileSync(path.join(tmp, "published", "audit-log.jsonl"), "utf-8").trim().split("\n");
  check("every decision is written to an audit log", audit.length === 2, `${audit.length} entries`);

  reset({ publish: false });
  r = await runResearch({});
  check("if the agent chooses not to publish, no approval is requested", r.approval === null && /not publish/i.test(r.publishNote));
} finally {
  process.chdir(originalDir);
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failed === 0 ? "\nAll guardrail checks passed.\n" : `\n${failed} check(s) failed.\n`);
process.exit(failed === 0 ? 0 : 1);
