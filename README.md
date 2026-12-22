# Guarded Research Agent

A business research agent with four guardrails: a **step limit**, an **allowed-tool list**, a **cost cap**, and a **human approval step** before anything is published. Built with Next.js, Groq (free tier) and Tavily Search (free tier).

It is the research agent from my previous quest, now made safe to run. The agent takes a company name, searches public sources, writes a cited one-page brief, and then asks to publish it. A person has to approve before anything is published.

## The four guardrails

| # | Guardrail | What it does | Where it lives |
|---|---|---|---|
| 1 | **Step limit** | The agent can make at most 8 model calls per run (and 6 searches, 2 page reads). On the last allowed step it is told to stop researching and write its answer with what it has. | `createGuard().beforeModelCall()` |
| 2 | **Allowed-tool list** | Only `web_search`, `fetch_page` and `publish_brief` can run. Any other tool name is refused and logged. A tool is also refused if it is not offered at that stage, so `publish_brief` cannot run during research. `fetch_page` can only open URLs that came from search results. | `createGuard().checkTool()` |
| 3 | **Cost cap** | The estimated cost of a run (model tokens plus search credits) is tracked. The run stops before a model call or a paid search that would pass the cap. Default cap: $0.10. | `createGuard().beforeModelCall()` and `useSearch()` |
| 4 | **Human approval** | The agent can only ask to publish. The request waits in a pending list until a person clicks Approve. The publish action runs only in the approval endpoint. Each request can be used once and expires after 15 minutes. Every decision is written to an audit log. | `app/api/approve/route.js` |

All the rules are in one plain file, `lib/guardrails.js`. The model never decides them.

Some details that make them harder to get around:

- The browser can send its own limits (this is how the demo buttons work), but they can **only make the limits stricter**. Asking for 500 steps still gives 8.
- The approved content is built by my code from the verified brief. The model only picks a short title, so it cannot change what gets published after the checks.
- The file name is built by code, not by the model.

## Demos
### Run the tests (no API keys, no cost)

```bash
npm run test:guardrails
```

This runs the real agent code with fake model and search replies and runs 25 checks across the four guardrails. It ends with "All guardrail checks passed."

![Test output](screenshots/tests.png)

### Try them in the app

The page has a button for each guardrail:

| Button | What happens |
|---|---|
| Step limit | Runs the agent with only 2 steps. The report shows "2 of 2 steps used" and the agent has to write the brief with what it found. |
| Allowed tools | Simulates the model asking for `send_email`. The request goes through the same code path as a real one and is blocked. |
| Cost cap | Runs the agent with a $0.01 cap. It stops early and the report says it was stopped by the cost cap. |
| Human approval | Appears after every normal run. Nothing is saved until you click Approve. Reject saves nothing. |

**Approval step**

![Approval](screenshots/approval.png)

**Step limit and cost cap**

![Limits](screenshots/limits.png)

After approving, the brief is saved in `published/` together with `audit-log.jsonl`. Here "publish" saves a file on this computer. To publish somewhere real (a blog or an email), replace the file write in `app/api/approve/route.js`. The approval step stays the same.

## How the agent works

The model decides what to do next, in a loop:

1. Read the task and the list of tools
2. Choose a tool (`web_search` or `fetch_page`)
3. My code checks the guardrails, runs the tool and returns a numbered source, `[S1]`, `[S2]`, ...
4. The model decides to search again, read a page, or write the brief as JSON
5. My code verifies every citation against the real sources. A section without a valid source is flagged as unverified.
6. The agent may ask to publish. A human decides.

## Tech

- Next.js (App Router, JavaScript)
- Groq API (free tier), model `openai/gpt-oss-120b`, with tool calling
- Tavily Search API (free plan, no credit card)

## Setup

```bash
git clone https://github.com/avnishasingh/guarded-research-agent.git
cd guarded-research-agent
npm install
```

Copy `.env.local.example` to `.env.local` and add your keys:

```
GROQ_API_KEY=your_groq_key
TAVILY_API_KEY=your_tavily_key
```

Free keys: https://console.groq.com and https://app.tavily.com

```bash
npm run dev
```

Open http://localhost:3000.

## Limitations

- The cost is an estimate. The prices are constants in `lib/guardrails.js` and should be checked against the providers' pricing pages. On the free plans the real cost is zero.
- Approval requests are kept in memory, so they are lost if the app restarts. That is fine for a local app. A real deployment would store them in a database.
- There is no login. Whoever can open the page can approve. A real deployment needs sign-in and roles.
- The cost cap is checked before each model call and each search. One model call can still go a little over the cap, because its token count is only known afterwards.

## Next improvements

- Store approvals in a database and require sign-in
- Add per-user daily cost caps
- Measure the agent on a test set (the next quest)
