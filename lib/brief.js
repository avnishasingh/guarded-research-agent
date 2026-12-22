// Turns the model's JSON into a verified brief. Citations are checked against the real sources.

export function slugify(text) {
  return (
    String(text || "company")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "company"
  );
}

export function buildBrief(parsed, sources, fallbackName) {
  const validIds = new Set(sources.map((s) => s.id));
  const cite = (arr) =>
    [...new Set((Array.isArray(arr) ? arr : []).map(Number))].filter((n) => validIds.has(n));

  const unverified = Array.isArray(parsed.unverified) ? parsed.unverified.map(String) : [];

  function section(label, obj) {
    const text = String(obj?.text || "");
    const ids = cite(obj?.sources);
    if (!text || ids.length === 0) {
      unverified.push(`${label}: no verified source was found`);
      return { text, sources: [], flagged: true };
    }
    return { text, sources: ids, flagged: false };
  }

  const sell = section("What they sell", parsed.what_they_sell);
  const customers = section("Customers", parsed.customers);
  const presence = section("Online presence", parsed.online_presence);

  const ideas = (Array.isArray(parsed.growth_ideas) ? parsed.growth_ideas : []).slice(0, 3).map((g) => {
    const ids = cite(g.sources);
    if (ids.length === 0) unverified.push(`Growth idea "${String(g.idea).slice(0, 60)}": no supporting source`);
    return { idea: String(g.idea || ""), why: String(g.why || ""), sources: ids, flagged: ids.length === 0 };
  });

  const usedIds = new Set([
    ...sell.sources,
    ...customers.sources,
    ...presence.sources,
    ...ideas.flatMap((g) => g.sources),
  ]);

  return {
    company: String(parsed.company || fallbackName),
    date: new Date().toDateString(),
    sections: { sell, customers, presence },
    ideas,
    unverified,
    sources: sources.filter((s) => usedIds.has(s.id)).map(({ id, title, url }) => ({ id, title, url })),
  };
}

export function briefToMarkdown(brief, title) {
  const tag = (s) => (s.flagged ? "(unverified) " : "");
  const refs = (ids) => (ids.length ? " " + ids.map((i) => `[${i}]`).join("") : "");
  const lines = [
    `# ${title || brief.company}`,
    "",
    `Business research brief, ${brief.date}`,
    "",
    "## What they sell",
    `${tag(brief.sections.sell)}${brief.sections.sell.text}${refs(brief.sections.sell.sources)}`,
    "",
    "## Who their customers are",
    `${tag(brief.sections.customers)}${brief.sections.customers.text}${refs(brief.sections.customers.sources)}`,
    "",
    "## Online presence",
    `${tag(brief.sections.presence)}${brief.sections.presence.text}${refs(brief.sections.presence.sources)}`,
    "",
    "## Three growth ideas",
    ...brief.ideas.map((g, i) => `${i + 1}. **${g.idea}**${g.flagged ? " (no source)" : ""}${refs(g.sources)}  \n   ${g.why}`),
    "",
    "## What I could not verify",
    ...(brief.unverified.length ? brief.unverified.map((u) => `- ${u}`) : ["- Nothing was flagged."]),
    "",
    "## Sources",
    ...brief.sources.map((s) => `[${s.id}] ${s.title} - ${s.url}`),
    "",
  ];
  return lines.join("\n");
}
