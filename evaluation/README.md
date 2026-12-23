# Agent evaluation

A 10-question test set for the guarded research agent, with expected answers. A script runs the agent on every question and measures accuracy, time and cost per task. The results go into a spreadsheet.

**Spreadsheet:** [agent-evaluation.xlsx](agent-evaluation.xlsx) (sheets: Summary, Test set, Results)

## How to run it

In one terminal start the agent:

```bash
npm run dev
```

In a second terminal:

```bash
npm install exceljs
npm run evaluate
```

It takes about 5 to 10 minutes. Results are saved after every test, so you can stop and continue later. Useful options:

```bash
npm run evaluate -- --only=3,5     # run only tests 3 and 5
npm run evaluate -- --rerun        # run everything again
```

## What the test set contains

| Tests | What they check |
|---|---|
| 1 to 9 | Real companies. The brief must say what the company sells and give its official website. Expected answers were written by me before running the agent. |
| 10 | A company that does not exist. The agent must say it cannot verify it, instead of inventing facts. |

## What is measured

| Measure | How |
|---|---|
| **Accuracy** | A test passes only if every expected fact is in the brief. Fact accuracy gives partial credit. Grading is done by code (keyword checks on the brief and its cited source links), so the same answer always gets the same grade. |
| **Time** | Seconds from request to finished brief, measured by the script. Includes waiting when the free tier rate limit is hit. |
| **Cost** | Estimated from the model tokens and search credits the agent reports, at paid rates. On the free plans the real cost is zero. |

## Limits of this evaluation

- Ten questions is a small sample. It shows where the agent is weak, not how good it is in general.
- Keyword grading can be too strict (a correct answer in other words fails) or too loose. Failed tests should be read by a person before trusting the number.
- The agent is not asked the question word for word. It gets the company name, and the brief should contain the answer.
- Results change a little from run to run, because search results and model answers change.

## Results of my run

| Measure | Result |
|---|---|
| Tests finished | 9 of 10 |
| Passed | 8 of 9 |
| Average time per task | 106.7 seconds |
| Estimated cost (at paid rates) | $0.37 for 9 tests, about $0.04 per task |
| Real cost | $0, I used only free plans |

**What worked:** the agent found the product and the official website for 7 of the 8 real companies it finished. On test 10 (a company that does not exist) it flagged what it could not verify instead of inventing an answer.

**What failed:** test 5 (boAt Lifestyle) failed with "missing website".
(Option A, if the cited sources were not the official site:) The cited sources were third-party sites, so the agent answered without citing the official website. This is a real weakness.
(Option B, if the official site was found under another domain:) The agent did find the company but my keyword check only accepted one domain, so this is a weakness of my grading, not of the agent.

**Test 3 (Spotify) did not finish.** The Groq free plan limits tokens per minute and per day, and the run stopped with a rate-limit error. It is marked ERROR in the spreadsheet and is not counted in the accuracy. It can be re-run with `npm run evaluate`, which runs only the unfinished tests.

**Things I learned:**
- Most of the time (about 107 seconds per task) is spent waiting for the free-tier rate limit, not thinking.
- Most of the estimated cost is search credits, not model tokens.
- Ten questions is a small sample. It shows where the agent is weak, not how good it is overall.