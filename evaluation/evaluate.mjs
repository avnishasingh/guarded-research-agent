// Runs the 10-question test set against the running agent and writes evaluation/agent-evaluation.xlsx
//
//   1. In one terminal:   npm run dev
//   2. In a second one:   npm run evaluate
//
// Options:
//   --rerun        run every test again (default: skip tests that already finished)
//   --only=1,5     run only these test numbers
//   --setup        only build the spreadsheet (test set, no results)

import { readFileSync, writeFileSync, existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gradeTest } from "./grading.mjs";
import { writeWorkbook } from "./workbook.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const TESTS = JSON.parse(readFileSync(path.join(dir, "test-set.json"), "utf-8"));
const RESULTS_FILE = path.join(dir, "results.json");
const XLSX_FILE = path.join(dir, "agent-evaluation.xlsx");
const AGENT_URL = process.env.AGENT_URL || "http://localhost:3000/api/research";
const PAUSE_MS = Number(process.env.EVAL_PAUSE_MS ?? 8000); // gap between tests, to be kind to free-tier rate limits

const args = process.argv.slice(2);
const rerun = args.includes("--rerun");
const setupOnly = args.includes("--setup");
const onlyArg = args.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice(7).split(",").map(Number) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const load = () => (existsSync(RESULTS_FILE) ? JSON.parse(readFileSync(RESULTS_FILE, "utf-8")) : {});
const save = (results) => writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2));

async function callAgent(company) {
  const start = performance.now();
  const res = await fetch(AGENT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company }),
    signal: AbortSignal.timeout(5 * 60 * 1000),
  });
  const data = await res.json().catch(() => ({ error: `Bad response (HTTP ${res.status})` }));
  return { data, seconds: (performance.now() - start) / 1000 };
}

async function runTest(test) {
  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { data, seconds } = await callAgent(test.company);
      if (data.error && !data.brief) {
        lastError = data.error;
        // Free-tier limits: wait and try once more
        if (attempt === 1 && /busy|rate|limit|429/i.test(lastError)) {
          console.log("   rate limit, waiting 60 seconds and retrying...");
          await sleep(60000);
          continue;
        }
        break;
      }
      const grade = gradeTest(test, data);
      const g = data.guard || {};
      return {
        result: grade.pass ? "PASS" : "FAIL",
        found: grade.found,
        expected: grade.expected,
        cited: grade.cited,
        unverified: grade.unverified,
        time: Number(seconds.toFixed(1)),
        costUsd: Number((g.costUsd || 0).toFixed(5)),
        tokens: (g.tokensIn || 0) + (g.tokensOut || 0),
        searches: g.searches || 0,
        steps: g.steps || 0,
        answer: grade.answer,
        note: grade.note,
        at: new Date().toISOString(),
      };
    } catch (e) {
      lastError = e.name === "TimeoutError" ? "The run took longer than 5 minutes" : e.message;
      break;
    }
  }
  return {
    result: "ERROR",
    note: `Run could not finish: ${String(lastError).slice(0, 200)}`,
    answer: "",
    at: new Date().toISOString(),
  };
}

async function main() {
  let results = rerun && !only ? {} : load();

  if (setupOnly) {
    await writeWorkbook(TESTS, results, XLSX_FILE);
    console.log(`Spreadsheet created: ${path.relative(process.cwd(), XLSX_FILE)}`);
    return;
  }

  // Is the app running?
  try {
    await fetch(AGENT_URL.replace("/api/research", "/"), { signal: AbortSignal.timeout(8000) });
  } catch {
    console.error("\nCannot reach the app at " + AGENT_URL);
    console.error("Start it first in another terminal with:  npm run dev\n");
    process.exit(1);
  }

  const todo = TESTS.filter((t) => (!only || only.includes(t.id)) && (rerun || !results[t.id] || results[t.id].result === "ERROR"));
  console.log(`\nRunning ${todo.length} of ${TESTS.length} tests. Each one takes about 20 to 60 seconds.\n`);

  for (const [i, test] of todo.entries()) {
    process.stdout.write(`[${test.id}/${TESTS.length}] ${test.company} ... `);
    const r = await runTest(test);
    results[test.id] = r;
    save(results);
    await writeWorkbook(TESTS, results, XLSX_FILE);
    if (r.result === "ERROR") console.log(`ERROR  ${r.note}`);
    else console.log(`${r.result}  ${r.time}s  $${r.costUsd.toFixed(4)}  ${r.note}`);
    if (i < todo.length - 1) await sleep(PAUSE_MS);
  }

  const finished = TESTS.map((t) => results[t.id]).filter((r) => r && (r.result === "PASS" || r.result === "FAIL"));
  const passed = finished.filter((r) => r.result === "PASS").length;
  const avgTime = finished.length ? finished.reduce((a, r) => a + r.time, 0) / finished.length : 0;
  const totalCost = finished.reduce((a, r) => a + r.costUsd, 0);

  console.log("\n-------- Summary --------");
  console.log(`Passed:        ${passed} of ${finished.length}`);
  console.log(`Average time:  ${avgTime.toFixed(1)} s per task`);
  console.log(`Estimated cost: $${totalCost.toFixed(4)} in total`);
  const errors = TESTS.filter((t) => results[t.id]?.result === "ERROR").length;
  if (errors) console.log(`${errors} test(s) crashed. Run  npm run evaluate  again to retry only those.`);
  console.log(`\nSpreadsheet: ${path.relative(process.cwd(), XLSX_FILE)}\n`);
}

main();
