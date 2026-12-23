import ExcelJS from "exceljs";

const FONT = "Arial";
const NAVY = "FF1F2A44";
const YELLOW = "FFFFF2A8";
const GREEN = "FF166534";
const RED = "FF991B1B";

const base = { name: FONT, size: 10 };

function styleHeader(row) {
  row.eachCell((cell) => {
    cell.font = { ...base, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  row.height = 32;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const avg = (arr) => (arr.length ? sum(arr) / arr.length : null);

// tests:   the list from test-set.json
// results: { [testId]: { result, found, expected, cited, unverified, time, costUsd, tokens, searches, steps, answer, note } }
export async function writeWorkbook(tests, results, file) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Agent evaluation";
  const summary = wb.addWorksheet("Summary");
  const setSheet = wb.addWorksheet("Test set");
  const res = wb.addWorksheet("Results");

  const first = 2;
  const last = tests.length + 1;
  const R = (col) => `Results!${col}${first}:${col}${last}`;

  // ---------------- Test set ----------------
  setSheet.columns = [
    { width: 5 },
    { width: 26 },
    { width: 44 },
    { width: 46 },
    { width: 52 },
    { width: 44 },
  ];
  setSheet.addRow(["#", "Input given to the agent", "Question", "Expected answer", "How it is checked", "Why this test"]);
  styleHeader(setSheet.getRow(1));
  for (const t of tests) {
    const row = setSheet.addRow([t.id, t.company, t.question, t.expected, t.howChecked, t.why]);
    row.eachCell((c) => {
      c.font = base;
      c.alignment = { vertical: "top", wrapText: true };
    });
  }
  setSheet.views = [{ state: "frozen", ySplit: 1 }];

  // ---------------- Results ----------------
  const heads = [
    ["#", 5],
    ["Company", 24],
    ["Question", 40],
    ["Expected answer", 40],
    ["Agent's answer (short)", 52],
    ["Result", 9],
    ["Facts found", 8],
    ["Facts expected", 9],
    ["Cited", 8],
    ["Unverified items", 10],
    ["Time (s)", 9],
    ["Est. cost (USD)", 12],
    ["Tokens", 9],
    ["Searches", 9],
    ["Steps", 7],
    ["Auto note", 34],
    ["My notes (write here)", 34],
  ];
  res.columns = heads.map(([, width]) => ({ width }));
  res.addRow(heads.map(([h]) => h));
  styleHeader(res.getRow(1));

  for (const t of tests) {
    const r = results[t.id];
    const ok = r && r.result !== "ERROR";
    const row = res.addRow([
      t.id,
      t.company,
      t.question,
      t.expected,
      r ? r.answer || "" : "",
      r ? r.result : "",
      ok ? r.found : null,
      ok ? r.expected : null,
      ok ? (r.cited ? "YES" : "NO") : "",
      ok ? r.unverified : null,
      ok ? r.time : null,
      ok ? r.costUsd : null,
      ok ? r.tokens : null,
      ok ? r.searches : null,
      ok ? r.steps : null,
      r ? r.note || "" : "Not run yet",
      "",
    ]);
    row.eachCell({ includeEmpty: true }, (c) => {
      c.font = base;
      c.alignment = { vertical: "top", wrapText: true };
    });
    const f = row.getCell(6);
    f.font = { ...base, bold: true, color: { argb: f.value === "PASS" ? GREEN : RED } };
    f.alignment = { vertical: "top", horizontal: "center" };
    row.getCell(11).numFmt = "0.0";
    row.getCell(12).numFmt = "$0.0000";
    row.getCell(13).numFmt = "#,##0";
    row.getCell(17).fill = { type: "pattern", pattern: "solid", fgColor: { argb: YELLOW } };
  }
  res.views = [{ state: "frozen", ySplit: 1, xSplit: 2 }];

  // ---------------- Summary (formulas, with cached values) ----------------
  const done = tests.map((t) => results[t.id]).filter((r) => r && (r.result === "PASS" || r.result === "FAIL"));
  const n = done.length;
  const passed = done.filter((r) => r.result === "PASS").length;
  const times = done.map((r) => num(r.time)).filter((v) => v !== null);
  const costs = done.map((r) => num(r.costUsd)).filter((v) => v !== null);
  const toks = done.map((r) => num(r.tokens)).filter((v) => v !== null);
  const foundSum = sum(done.map((r) => r.found || 0));
  const expSum = sum(done.map((r) => r.expected || 0));
  const errors = tests.map((t) => results[t.id]).filter((r) => r && r.result === "ERROR").length;

  summary.columns = [{ width: 44 }, { width: 18 }, { width: 80 }];
  summary.getCell("A1").value = "Agent evaluation: guarded business research agent";
  summary.getCell("A1").font = { name: FONT, size: 14, bold: true };
  summary.getCell("A2").value =
    "10 test questions with expected answers. The agent was run on each one. Accuracy, time and cost were measured per task.";
  summary.getCell("A2").font = { ...base, color: { argb: "FF5B6475" } };

  summary.addRow([]);
  summary.addRow(["Metric", "Value", "How it is calculated"]);
  styleHeader(summary.getRow(4));

  const metrics = [
    ["Tests run", { formula: `COUNTIF(${R("F")},"PASS")+COUNTIF(${R("F")},"FAIL")`, result: n }, "Tests that finished with a PASS or FAIL. Runs that crashed are counted separately below.", "0"],
    ["Tests passed", { formula: `COUNTIF(${R("F")},"PASS")`, result: passed }, "A test passes only when every expected fact is in the brief.", "0"],
    ["Pass rate (accuracy)", { formula: `IF(B5=0,"",B6/B5)`, result: n ? passed / n : "" }, "Tests passed divided by tests run.", "0%"],
    ["Fact accuracy", { formula: `IF(SUM(${R("H")})=0,"",SUM(${R("G")})/SUM(${R("H")}))`, result: expSum ? foundSum / expSum : "" }, "Expected facts found divided by expected facts. Gives partial credit.", "0%"],
    ["Briefs with every section cited", { formula: `IF(B5=0,"",COUNTIF(${R("I")},"YES")/B5)`, result: n ? done.filter((r) => r.cited).length / n : "" }, "Share of briefs where what they sell, customers and online presence each have a valid source.", "0%"],
    ["Average time per task (s)", { formula: `IF(B5=0,"",AVERAGE(${R("K")}))`, result: avg(times) ?? "" }, "Wall-clock seconds from request to finished brief. Includes waiting when the free tier rate limit is hit.", "0.0"],
    ["Slowest task (s)", { formula: `IF(B5=0,"",MAX(${R("K")}))`, result: times.length ? Math.max(...times) : "" }, "The longest single run.", "0.0"],
    ["Average estimated cost per task (USD)", { formula: `IF(B5=0,"",AVERAGE(${R("L")}))`, result: avg(costs) ?? "" }, "Estimated at paid rates from tokens and search credits. On the free plans the real cost is zero.", "$0.0000"],
    ["Total estimated cost (USD)", { formula: `SUM(${R("L")})`, result: sum(costs) }, "Sum over all tests.", "$0.0000"],
    ["Average tokens per task", { formula: `IF(B5=0,"",AVERAGE(${R("M")}))`, result: avg(toks) ?? "" }, "Input plus output tokens used by the model.", "#,##0"],
    ["Runs that crashed", { formula: `COUNTIF(${R("F")},"ERROR")`, result: errors }, "Network or rate-limit errors. These are not the agent's fault and are left out of accuracy. Run the tests again to retry them.", "0"],
  ];
  for (const [label, value, how, fmt] of metrics) {
    const row = summary.addRow([label, value, how]);
    row.getCell(1).font = { ...base, bold: true };
    row.getCell(1).alignment = { vertical: "top" };
    row.getCell(2).font = base;
    row.getCell(2).numFmt = fmt;
    row.getCell(2).alignment = { horizontal: "right", vertical: "top" };
    row.getCell(3).font = { ...base, color: { argb: "FF5B6475" } };
    row.getCell(3).alignment = { wrapText: true, vertical: "top", indent: 1 };
  }

  summary.addRow([]);
  const note = summary.addRow(["Assumptions"]);
  note.getCell(1).font = { ...base, bold: true };
  const assumptions = [
    "Grading is done by code (keyword checks on the brief and its cited source links), not by another AI.",
    "Cost is an estimate. The prices are constants in lib/guardrails.js and should be checked against the providers' pricing pages.",
    "Test 10 uses a company that does not exist. It passes only if the agent flags at least 2 things as unverified.",
    "Yellow cells are for you to fill in.",
  ];
  for (const a of assumptions) {
    const row = summary.addRow([a]);
    row.getCell(1).font = base;
  }

  summary.addRow([]);
  const learn = summary.addRow(["What I learned (fill in after the run)"]);
  learn.getCell(1).font = { ...base, bold: true };
  for (const label of ["Biggest weakness found", "Fix I will try", "Result after the fix"]) {
    const row = summary.addRow([label, ""]);
    row.getCell(1).font = base;
    summary.mergeCells(`B${row.number}:C${row.number}`);
    row.getCell(2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: YELLOW } };
    row.getCell(2).alignment = { wrapText: true, vertical: "top" };
    row.height = 34;
  }

  await wb.xlsx.writeFile(file);
}
