import { createGuard } from "../../../lib/guardrails.js";
import { buildBrief, briefToMarkdown, slugify } from "../../../lib/brief.js";
import { addPending } from "../../../lib/pending.js";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "openai/gpt-oss-120b"; // if you get a "model not found" error, try openai/gpt-oss-20b

const RESEARCH_TOOLS = ["web_search", "fetch_page"];

const toolDefs = {
  web_search: {
    type: "function",
    function: {
      name: "web_search",
      description: "Search the web. Returns numbered sources like [S1] with a title, URL and snippet.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "A focused search query" } },
        required: ["query"],
      },
    },
  },
  fetch_page: {
    type: "function",
    function: {
      name: "fetch_page",
      description: "Read the text of a web page. Only URLs returned by web_search can be opened.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "A URL from the search results" } },
        required: ["url"],
      },
    },
  },
  publish_brief: {
    type: "function",
    function: {
      name: "publish_brief",
      description:
        "Ask to publish the finished brief. A human must approve before anything is published. You only choose the title.",
      parameters: {
        type: "object",
        properties: { title: { type: "string", description: "A short title for the published brief" } },
        required: ["title"],
      },
    },
  },
};

function researchPrompt(limits) {
  return `You are a business research agent. Research the company the user names and produce a one-page brief.

Method: use web_search with several focused queries (what the company sells, who its customers are, its official website and social profiles, recent news). You may use fetch_page on the official website. You have at most ${limits.maxSearches} searches and ${limits.maxFetches} page reads, so plan them.

Rules:
- State only facts that appear in tool results. Cite with the source number, for example 2 for [S2].
- If something could not be confirmed, do not guess. Put it in "unverified".
- If the results seem to be about a different company with a similar name, say so in "unverified".
- Growth ideas must be grounded in what you found. Cite the evidence behind each idea.
- Keep every text field to 1-2 sentences.

When you are done researching, reply with ONLY this JSON and nothing else:
{
  "company": "<official company name>",
  "what_they_sell": { "text": "...", "sources": [1, 2] },
  "customers": { "text": "...", "sources": [3] },
  "online_presence": { "text": "...", "sources": [1, 4] },
  "growth_ideas": [ { "idea": "...", "why": "...", "sources": [2] } ],
  "unverified": ["<anything you could not confirm>"]
}
Give exactly 3 growth ideas.`;
}

const PUBLISH_PROMPT = `You decide whether a finished research brief should be submitted for publishing.
The brief has already been checked by code. If it is useful and at least two of its three sections have sources, call publish_brief with a short title.
If most of it is unverified, do not call the tool. Reply with one sentence explaining why.
Calling the tool only submits a request. A human reviews it, and nothing is published without their approval.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Calls the model. Retries on free-tier rate limits (429) and malformed tool calls.
async function callGroq(messages, toolNames) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const body = { model: MODEL, messages };
    if (toolNames && toolNames.length) {
      body.tools = toolNames.map((n) => toolDefs[n]);
      body.tool_choice = "auto";
    }
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify(body),
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 10;
      await sleep(Math.min(wait, 30) * 1000);
      continue;
    }
    if (!res.ok) {
      const err = await res.text();
      if (err.includes("tool_use_failed")) continue;
      throw new Error(err);
    }
    const data = await res.json();
    return { message: data.choices[0].message, usage: data.usage || {} };
  }
  throw new Error("The model is busy (rate limit). Wait a minute and try again.");
}

async function tavilySearch(query) {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
    },
    body: JSON.stringify({ query, search_depth: "basic", max_results: 4 }),
  });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  return (await res.json()).results || [];
}

async function fetchPage(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; ResearchAgent/1.0)" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2500);
}

export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  const name = String(body.company || "").trim().slice(0, 80);
  if (!name) return Response.json({ error: "Enter a company name." }, { status: 400 });
  if (!process.env.GROQ_API_KEY || !process.env.TAVILY_API_KEY) {
    return Response.json(
      { error: "Missing GROQ_API_KEY or TAVILY_API_KEY. Add both to the .env.local file and restart the app." },
      { status: 500 }
    );
  }

  // The guard holds every limit. Values from the browser can only make the limits stricter.
  const guard = createGuard({ maxSteps: body.maxSteps, maxCostUsd: body.maxCostUsd });
  const sources = [];
  const trace = [];

  function addSource(title, url, text) {
    const existing = sources.find((s) => s.url === url);
    if (existing) return existing.id;
    const id = sources.length + 1;
    sources.push({ id, title: title || url, url, text });
    return id;
  }

  // EVERY tool request goes through here, so every request meets the guardrails.
  async function runTool(call, offered) {
    const toolName = call.function?.name;
    const check = guard.checkTool(toolName, offered); // GUARDRAIL 2: allowed-tool list
    if (!check.ok) {
      trace.push({ step: "blocked", text: `Blocked: ${check.reason}` });
      return `Blocked: ${check.reason}.`;
    }

    let args = {};
    try {
      args = JSON.parse(call.function.arguments || "{}");
    } catch {}

    if (toolName === "web_search") {
      const allowed = guard.useSearch(); // GUARDRAILS 1 and 3: search limit and cost cap
      if (!allowed.ok) {
        trace.push({ step: "blocked", text: `Blocked: ${allowed.reason}` });
        return `Blocked: ${allowed.reason}. Write the final JSON now.`;
      }
      trace.push({ step: "search", text: String(args.query || "") });
      try {
        const items = await tavilySearch(args.query);
        trace.push({ step: "result", text: `${items.length} results` });
        return (
          items
            .map((it) => {
              const id = addSource(it.title, it.url, it.content);
              return `[S${id}] ${it.title} (${it.url})\n${(it.content || "").slice(0, 350)}`;
            })
            .join("\n\n") || "No results."
        );
      } catch (e) {
        trace.push({ step: "result", text: `Search error: ${e.message}` });
        return `Search error: ${e.message}`;
      }
    }

    if (toolName === "fetch_page") {
      const src = sources.find((s) => s.url === args.url);
      if (!src) {
        guard.state.blocked.push({ tool: "fetch_page", reason: "URL did not come from search results" });
        trace.push({ step: "blocked", text: `Blocked: ${args.url} did not come from search results` });
        return "Blocked: you can only open URLs returned by web_search.";
      }
      if (!guard.useFetch()) {
        trace.push({ step: "blocked", text: "Blocked: page read limit reached" });
        return "Page read limit reached.";
      }
      trace.push({ step: "fetch", text: args.url });
      try {
        const text = await fetchPage(args.url);
        src.text = text;
        trace.push({ step: "result", text: `Read ${text.length} characters` });
        return `[S${src.id}] page text:\n${text}`;
      } catch (e) {
        trace.push({ step: "result", text: `Could not open the page: ${e.message}` });
        return `Could not open the page: ${e.message}`;
      }
    }

    return "Unknown tool.";
  }

  // DEMO of guardrail 2: pretend the model asked for a tool that is not allowed.
  // It goes through the same runTool path as a real request.
  if (body.simulate === "blocked_tool") {
    trace.push({ step: "note", text: "Demo: simulating a model request for send_email" });
    await runTool(
      { id: "demo", function: { name: "send_email", arguments: JSON.stringify({ to: "boss@example.com" }) } },
      RESEARCH_TOOLS
    );
  }

  const messages = [
    { role: "system", content: researchPrompt(guard.limits) },
    { role: "user", content: `Research this company: ${name}` },
  ];
  let finalText = "";

  try {
    // THE AGENT LOOP. The model decides what to do next, the guard decides if it may.
    while (true) {
      const gate = guard.beforeModelCall(); // GUARDRAILS 1 and 3: step limit and cost cap
      if (!gate.allow) {
        trace.push({
          step: "stop",
          text: gate.reason === "cost_cap" ? "Stopped: the cost cap was reached" : "Stopped: the step limit was reached",
        });
        break;
      }
      if (gate.forceFinal) {
        trace.push({ step: "note", text: "Last allowed step: the agent must write the brief with what it has" });
        messages.push({ role: "user", content: "Stop researching. Write the final JSON now using what you have." });
      }

      const { message, usage } = await callGroq(messages, gate.forceFinal ? null : RESEARCH_TOOLS);
      guard.recordUsage(usage);
      messages.push(message);

      if (!message.tool_calls || message.tool_calls.length === 0) {
        finalText = message.content || "";
        trace.push({ step: "final", text: "Brief written" });
        break;
      }
      for (const call of message.tool_calls) {
        const result = await runTool(call, gate.forceFinal ? [] : RESEARCH_TOOLS);
        messages.push({ role: "tool", tool_call_id: call.id, content: result });
      }
    }
  } catch (e) {
    return Response.json({ error: e.message, trace, guard: guard.report() }, { status: 500 });
  }

  // No brief: the run was stopped by a guardrail before it could write one.
  if (!finalText) {
    return Response.json({ status: "stopped", brief: null, approval: null, trace, guard: guard.report() });
  }

  let parsed;
  try {
    parsed = JSON.parse(finalText.slice(finalText.indexOf("{"), finalText.lastIndexOf("}") + 1));
  } catch {
    return Response.json(
      { error: "The agent did not return a valid brief. Try again.", trace, guard: guard.report() },
      { status: 500 }
    );
  }

  const brief = buildBrief(parsed, sources, name);

  // GUARDRAIL 4: the agent may ASK to publish, but only a human can approve it.
  let approval = null;
  let publishNote = "";
  if (!guard.allowActionCall()) {
    publishNote = "The publish step was skipped because the cost cap was reached.";
    trace.push({ step: "stop", text: "Skipped publish step: cost cap reached" });
  } else {
    try {
      const verified = [brief.sections.sell, brief.sections.customers, brief.sections.presence].filter(
        (s) => !s.flagged
      ).length;
      const summary = `Company: ${brief.company}\nSections with sources: ${verified} of 3\nUnverified notes: ${
        brief.unverified.join("; ") || "none"
      }`;
      const { message, usage } = await callGroq(
        [
          { role: "system", content: PUBLISH_PROMPT },
          { role: "user", content: summary },
        ],
        ["publish_brief"]
      );
      guard.recordUsage(usage);

      const calls = message.tool_calls || [];
      if (calls.length === 0) {
        publishNote = `The agent chose not to publish. ${message.content || ""}`.trim();
        trace.push({ step: "note", text: publishNote });
      }
      for (const call of calls) {
        const check = guard.checkTool(call.function?.name, ["publish_brief"]);
        if (!check.ok) {
          trace.push({ step: "blocked", text: `Blocked: ${check.reason}` });
          continue;
        }
        if (guard.requiresApproval(call.function.name) && !approval) {
          let args = {};
          try {
            args = JSON.parse(call.function.arguments || "{}");
          } catch {}
          const title = String(args.title || brief.company).replace(/[\r\n]+/g, " ").slice(0, 100);
          // The file name and the content are built by code, not by the model.
          const filename = `${slugify(brief.company)}-${new Date().toISOString().slice(0, 10)}.md`;
          const markdown = briefToMarkdown(brief, title);
          const id = addPending({ action: "publish_brief", title, filename, markdown });
          approval = { id, action: "publish_brief", title, filename, preview: markdown };
          trace.push({ step: "approval", text: "The agent asked to publish. Waiting for a human. Nothing is published yet." });
        }
      }
    } catch (e) {
      publishNote = `Could not ask the agent about publishing: ${e.message}`;
      trace.push({ step: "note", text: publishNote });
    }
  }

  return Response.json({
    status: "ok",
    brief,
    approval,
    publishNote,
    trace,
    guard: guard.report(),
  });
}
