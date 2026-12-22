"use client";
import { useState } from "react";

const SECTIONS = [
  ["sell", "What they sell"],
  ["customers", "Who their customers are"],
  ["presence", "Online presence"],
];

const LOG = {
  search: "Search",
  fetch: "Read page",
  result: "Got",
  blocked: "Blocked",
  approval: "Approval",
  stop: "Stopped",
  note: "Note",
  final: "Done",
};

const money = (n) => `$${Number(n).toFixed(4)}`;

function Cites({ ids = [], sources }) {
  return ids.map((id) => {
    const s = sources.find((x) => x.id === id);
    return s ? (
      <sup key={id}>
        <a href={s.url} target="_blank" rel="noreferrer" className="cite" title={s.title}>
          {id}
        </a>
      </sup>
    ) : null;
  });
}

function GuardReport({ g }) {
  let stop = "Nothing. The run finished normally.";
  if (g.stoppedBy === "cost_cap") stop = "The cost cap. The run was stopped before a brief was written.";
  else if (g.stoppedBy === "step_limit") stop = "The step limit.";
  else if (g.forcedFinal) stop = "The step limit was reached, so the agent wrote the brief with what it had.";

  const rows = [
    ["Step limit", `${g.steps} of ${g.maxSteps} steps used`],
    ["Searches", `${g.searches} of ${g.maxSearches}`],
    ["Page reads", `${g.fetches} of ${g.maxFetches}`],
    ["Cost cap", `${money(g.costUsd)} of ${money(g.maxCostUsd)} (estimated at paid rates)`],
    ["Allowed tools", g.allowedTools.join(", ")],
    ["Stopped by", stop],
  ];

  return (
    <section className="guard">
      <h3>Guardrail report</h3>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <div>
          <dt>Blocked requests</dt>
          <dd>
            {g.blocked.length === 0 ? (
              "None"
            ) : (
              <ul>
                {g.blocked.map((b, i) => (
                  <li key={i}>
                    <mark>{b.tool}</mark> {b.reason}
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
      </dl>
      <p className="fine">On the free plans you pay nothing. The estimate shows what the same run would cost on paid plans.</p>
    </section>
  );
}

export default function Home() {
  const [company, setCompany] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState(null);
  const [deciding, setDeciding] = useState(false);

  async function research(options = {}) {
    const name = company.trim() || "boAt Lifestyle";
    if (loading) return;
    setCompany(name);
    setLoading(true);
    setData(null);
    setDecision(null);
    try {
      const r = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: name, ...options }),
      });
      setData(await r.json());
    } catch {
      setData({ error: "Could not reach the app. Check that it is still running." });
    }
    setLoading(false);
  }

  async function decide(choice) {
    setDeciding(true);
    try {
      const r = await fetch("/api/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: data.approval.id, decision: choice }),
      });
      setDecision(await r.json());
    } catch {
      setDecision({ error: "Could not reach the app." });
    }
    setDeciding(false);
  }

  const brief = data?.brief;

  return (
    <div className="page">
      <style>{css}</style>
      <main className="wrap">
        <header>
          <h1>Guarded research agent</h1>
          <p className="intro">
            A business research agent with four guardrails: a step limit, an allowed-tool list, a cost cap, and a human
            who must approve before anything is published.
          </p>
        </header>

        <form
          className="ask"
          onSubmit={(e) => {
            e.preventDefault();
            research();
          }}
        >
          <label htmlFor="company">Company</label>
          <div className="askRow">
            <input
              id="company"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="boAt Lifestyle"
              autoComplete="off"
            />
            <button type="submit" disabled={loading}>
              {loading ? "Researching" : "Research company"}
            </button>
          </div>
        </form>

        <section className="demos">
          <h2>Try each guardrail</h2>
          <ol>
            <li>
              <button type="button" disabled={loading} onClick={() => research({ maxSteps: 2 })}>
                Step limit
              </button>
              <span>Runs the agent with only 2 steps.</span>
            </li>
            <li>
              <button type="button" disabled={loading} onClick={() => research({ simulate: "blocked_tool" })}>
                Allowed tools
              </button>
              <span>Simulates the model asking for send_email, which is not allowed.</span>
            </li>
            <li>
              <button type="button" disabled={loading} onClick={() => research({ maxCostUsd: 0.01 })}>
                Cost cap
              </button>
              <span>Runs the agent with a $0.01 cap, so it stops early.</span>
            </li>
            <li>
              <span className="plain">Human approval</span>
              <span>Appears after every normal run. Use Research company above.</span>
            </li>
          </ol>
        </section>

        {loading && (
          <p className="loading" role="status">
            <span className="spinner" />
            The agent is working. This usually takes 20 to 60 seconds.
          </p>
        )}

        {data?.error && (
          <p className="error" role="alert">
            {data.error}
          </p>
        )}

        {data?.status === "stopped" && (
          <p className="stopped" role="status">
            The run was stopped by a guardrail before the agent could write a brief. See the report below.
          </p>
        )}

        {data?.approval && (
          <section className="approval">
            <h2>The agent wants to publish this brief</h2>
            <p>
              Nothing is published until you approve. If you approve, the brief is saved as{" "}
              <code>published/{data.approval.filename}</code>.
            </p>
            <p className="atitle">
              Title: <strong>{data.approval.title}</strong>
            </p>
            <details>
              <summary>Preview what would be published</summary>
              <pre>{data.approval.preview}</pre>
            </details>
            {!decision ? (
              <div className="buttons">
                <button className="approve" disabled={deciding} onClick={() => decide("approve")}>
                  Approve and publish
                </button>
                <button className="reject" disabled={deciding} onClick={() => decide("reject")}>
                  Reject
                </button>
              </div>
            ) : (
              <p className={decision.error ? "error" : "decided"} role="status">
                {decision.error || decision.message}
              </p>
            )}
          </section>
        )}

        {data?.publishNote && <p className="note">{data.publishNote}</p>}

        {brief && (
          <article className="sheet">
            <div className="sheetTop">
              <h2>{brief.company}</h2>
              <p className="stamp">Researched on {brief.date}.</p>
            </div>

            {SECTIONS.map(([key, label]) => {
              const s = brief.sections[key];
              return (
                <section key={key}>
                  <h3>{label}</h3>
                  <p>
                    {s.flagged ? <mark>{s.text || "Not found."}</mark> : s.text}
                    <Cites ids={s.sources} sources={brief.sources} />
                  </p>
                </section>
              );
            })}

            <section>
              <h3>Three growth ideas</h3>
              <ol className="ideas">
                {brief.ideas.map((g, i) => (
                  <li key={i}>
                    <strong>{g.flagged ? <mark>{g.idea}</mark> : g.idea}</strong>
                    <p>
                      {g.why}
                      <Cites ids={g.sources} sources={brief.sources} />
                    </p>
                  </li>
                ))}
              </ol>
            </section>

            <section>
              <h3>What I could not verify</h3>
              {brief.unverified.length === 0 ? (
                <p>Nothing was flagged for this company.</p>
              ) : (
                <ul className="unv">
                  {brief.unverified.map((u, i) => (
                    <li key={i}>
                      <mark>{u}</mark>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3>Sources</h3>
              <ol className="sources">
                {brief.sources.map((s) => (
                  <li key={s.id} value={s.id}>
                    <a href={s.url} target="_blank" rel="noreferrer">
                      {s.title}
                    </a>
                  </li>
                ))}
              </ol>
            </section>
          </article>
        )}

        {data?.guard && <GuardReport g={data.guard} />}

        {data?.trace?.length > 0 && (
          <details className="log" open={!brief}>
            <summary>Research log, {data.trace.length} steps</summary>
            <ol>
              {data.trace.map((t, i) => (
                <li key={i}>
                  <b>{LOG[t.step] || t.step}</b> {t.text}
                </li>
              ))}
            </ol>
          </details>
        )}
      </main>
    </div>
  );
}

const css = `
:root{--ink:#14213d;--muted:#5b6475;--rule:#d9dee7;--paper:#ffffff;--bg:#f1f3f7;--blue:#1d4ed8;--mark:#ffe96b;--green:#166534;--red:#991b1b}
*{box-sizing:border-box}
body{margin:0}
.page{min-height:100vh;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:56px 20px 80px}
.wrap{max-width:700px;margin:0 auto}
h1{font-family:Georgia,"Times New Roman",serif;font-size:40px;line-height:1.1;margin:0 0 14px;font-weight:700;letter-spacing:-.01em}
h2{font-family:Georgia,"Times New Roman",serif;font-size:24px;line-height:1.2;margin:0 0 8px}
h3{font-family:Georgia,"Times New Roman",serif;font-size:20px;margin:0 0 6px}
.intro{font-size:17px;line-height:1.6;color:var(--muted);margin:0 0 32px;max-width:60ch}
.ask label{display:block;font-size:14px;font-weight:600;margin-bottom:6px}
.askRow{display:flex;gap:12px;align-items:flex-end}
.askRow input{flex:1;min-width:0;font:inherit;font-size:20px;padding:8px 2px;color:var(--ink);background:transparent;border:0;border-bottom:2px solid var(--ink);border-radius:0;outline:none}
.askRow input::placeholder{color:#9aa3b2}
.askRow input:focus{border-bottom-color:var(--blue)}
.askRow button{font:inherit;font-weight:600;font-size:15px;color:#fff;background:var(--ink);border:0;border-radius:6px;padding:11px 18px;cursor:pointer}
.askRow button:hover:not(:disabled){background:#22335c}
button:disabled{opacity:.45;cursor:not-allowed}
button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
.demos{margin:32px 0 0;padding:20px 22px;background:var(--paper);border:1px solid var(--rule)}
.demos ol{list-style:none;margin:12px 0 0;padding:0}
.demos li{display:grid;grid-template-columns:130px 1fr;gap:12px;align-items:center;padding:9px 0;border-top:1px solid var(--rule);font-size:15px;color:var(--muted)}
.demos li button{justify-self:start;font:inherit;font-size:14px;font-weight:600;color:var(--ink);background:#fff;border:1.5px solid var(--ink);border-radius:6px;padding:6px 12px;cursor:pointer}
.demos li button:hover:not(:disabled){background:var(--ink);color:#fff}
.plain{font-size:14px;font-weight:600;color:var(--ink)}
.loading{display:flex;gap:10px;align-items:center;color:var(--muted);margin:28px 0 0}
.spinner{flex:none;width:16px;height:16px;border:2px solid var(--rule);border-top-color:var(--ink);border-radius:50%;animation:spin .8s linear infinite}
.error{margin:28px 0 0;padding:12px 14px;border-left:4px solid #b91c1c;background:#fff;color:#7f1d1d;line-height:1.5;word-break:break-word}
.stopped{margin:28px 0 0;padding:12px 14px;border-left:4px solid #b45309;background:#fff;line-height:1.5}
.note{margin:20px 0 0;color:var(--muted);line-height:1.5}
.approval{margin:32px 0 0;padding:22px;background:var(--paper);border:2px solid var(--ink)}
.approval p{margin:0 0 10px;line-height:1.55}
.approval code{background:var(--bg);padding:1px 6px;font-size:14px}
.approval details{margin:6px 0 14px}
.approval summary{cursor:pointer;font-weight:600;font-size:14px}
.approval pre{white-space:pre-wrap;word-break:break-word;background:var(--bg);padding:14px;font-size:13px;line-height:1.6;max-height:320px;overflow:auto;margin:10px 0 0}
.buttons{display:flex;gap:12px}
.buttons button{font:inherit;font-weight:600;font-size:15px;border-radius:6px;padding:10px 18px;cursor:pointer}
.approve{color:#fff;background:var(--green);border:0}
.reject{color:var(--red);background:#fff;border:1.5px solid var(--red)}
.decided{font-weight:600;color:var(--green)}
.sheet{margin-top:32px;background:var(--paper);border:1px solid var(--rule);padding:32px 36px 16px}
.sheetTop{border-bottom:1px solid var(--rule);padding-bottom:14px;margin-bottom:4px}
.sheetTop h2{font-size:30px}
.stamp{margin:6px 0 0;font-size:14px;color:var(--muted)}
.sheet section{padding:16px 0;border-bottom:1px solid var(--rule)}
.sheet section:last-child{border-bottom:0}
.sheet p{margin:0;font-family:Georgia,"Times New Roman",serif;font-size:17px;line-height:1.65}
.sheet ol,.sheet ul{margin:0;padding-left:22px}
.ideas li,.unv li{margin:0 0 12px;font-family:Georgia,"Times New Roman",serif;font-size:17px;line-height:1.6}
.ideas li p{margin-top:2px;color:#2f3a52}
.cite{font-family:system-ui,sans-serif;font-size:12px;font-weight:700;color:var(--blue);text-decoration:none;padding:0 1px;margin-left:2px}
.cite:hover{text-decoration:underline}
mark{background:var(--mark);color:var(--ink);padding:1px 3px}
.sources{font-size:14px;line-height:1.8;color:var(--muted)}
.sources a{color:var(--blue);word-break:break-word}
.guard{margin-top:24px;padding:20px 22px;background:var(--paper);border:1px solid var(--rule)}
.guard dl{margin:0}
.guard dl>div{display:grid;grid-template-columns:150px 1fr;gap:12px;padding:8px 0;border-top:1px solid var(--rule);font-size:15px}
.guard dt{font-weight:600}
.guard dd{margin:0;color:#2f3a52;line-height:1.5}
.guard dd ul{margin:0;padding-left:18px}
.fine{margin:10px 0 0;font-size:13px;color:var(--muted)}
.log{margin-top:24px;color:var(--muted);font-size:14px}
.log summary{cursor:pointer;font-weight:600}
.log ol{margin:10px 0 0;padding-left:26px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;line-height:1.7}
.log li{word-break:break-word}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spinner{animation:none}}
@media (max-width:560px){.sheet{padding:22px 18px 8px}.askRow{flex-direction:column;align-items:stretch}h1{font-size:32px}.demos li,.guard dl>div{grid-template-columns:1fr;gap:4px}}
`;
