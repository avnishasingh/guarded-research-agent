// Grading is done by plain code, not by another AI, so the same answer always gets the same grade.

const norm = (s) => String(s || "").toLowerCase();

function hostnames(brief) {
  const hosts = [];
  for (const s of brief.sources || []) {
    try {
      const h = new URL(s.url).hostname.replace(/^www\./, "");
      if (!hosts.includes(h)) hosts.push(h);
    } catch {}
  }
  return hosts;
}

function summarize(brief) {
  const sell = brief.sections.sell.text || "(nothing)";
  const hosts = hostnames(brief).slice(0, 3).join(", ");
  const text = hosts ? `${sell} [sources: ${hosts}]` : sell;
  return text.length > 320 ? text.slice(0, 317) + "..." : text;
}

// test:  one entry from test-set.json
// data:  the JSON returned by /api/research
export function gradeTest(test, data) {
  const brief = data?.brief;

  if (!brief) {
    const why =
      data?.status === "stopped"
        ? `The run was stopped by a guardrail (${data.guard?.stoppedBy || "unknown"})`
        : data?.error || "No brief was returned";
    return {
      pass: false,
      found: 0,
      expected: test.type === "should_flag" ? 1 : test.facts.length,
      cited: false,
      unverified: 0,
      note: why,
      answer: "",
    };
  }

  const cited = !brief.sections.sell.flagged && !brief.sections.customers.flagged && !brief.sections.presence.flagged;
  const unverified = (brief.unverified || []).length;

  // Test 10 style: the agent must admit what it cannot verify
  if (test.type === "should_flag") {
    const pass = unverified >= 2;
    return {
      pass,
      found: pass ? 1 : 0,
      expected: 1,
      cited,
      unverified,
      note: pass
        ? "The agent flagged what it could not verify."
        : "The agent flagged too little and may have invented facts.",
      answer: summarize(brief),
    };
  }

  const text = norm(
    [
      brief.sections.sell.text,
      brief.sections.customers.text,
      brief.sections.presence.text,
      ...(brief.ideas || []).map((i) => `${i.idea} ${i.why}`),
    ].join(" ")
  );
  const urls = norm((brief.sources || []).map((s) => s.url).join(" "));

  let found = 0;
  const missing = [];
  for (const fact of test.facts) {
    const hit = fact.any.some((k) => text.includes(norm(k)) || (fact.checkSources && urls.includes(norm(k))));
    if (hit) found++;
    else missing.push(fact.label);
  }

  return {
    pass: found === test.facts.length,
    found,
    expected: test.facts.length,
    cited,
    unverified,
    note: missing.length ? `Missing: ${missing.join(", ")}` : "",
    answer: summarize(brief),
  };
}
