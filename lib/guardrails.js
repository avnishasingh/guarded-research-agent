// ALL guardrail rules live in this one file, in plain code.
// The model never decides these rules, and they can be tested without any API key.

// Guardrail 1 (step limit) and 3 (cost cap): the hard limits for one run.
export const LIMITS = {
  maxSteps: 8, // model calls per run (research plus writing the brief)
  maxSearches: 6, // web searches per run
  maxFetches: 2, // page reads per run
  maxCostUsd: 0.1, // estimated cost per run, in US dollars
};

// Estimated prices, used only to calculate the cost cap.
// These are estimates. Check the providers' pricing pages and adjust them.
// On the free plans you pay nothing, but the cap still protects you if you ever move to a paid plan.
export const PRICING = {
  llmInPerMillion: 0.15, // USD per million input tokens
  llmOutPerMillion: 0.6, // USD per million output tokens
  searchPerCredit: 0.008, // USD per search credit
};

// Guardrail 2: the allowed-tool list. A tool that is not here can never run.
export const ALLOWED_TOOLS = ["web_search", "fetch_page", "publish_brief"];

// Guardrail 4: tools that change the outside world need a human to approve them first.
export const NEEDS_APPROVAL = ["publish_brief"];

// Callers can only make limits stricter, never looser.
function stricter(value, max, min) {
  const n = Number(value);
  if (!Number.isFinite(n)) return max;
  return Math.min(max, Math.max(min, n));
}

export function createGuard(overrides = {}) {
  const limits = {
    ...LIMITS,
    maxSteps: Math.floor(stricter(overrides.maxSteps, LIMITS.maxSteps, 1)),
    maxCostUsd: stricter(overrides.maxCostUsd, LIMITS.maxCostUsd, 0.001),
  };

  const state = {
    steps: 0,
    searches: 0,
    fetches: 0,
    tokensIn: 0,
    tokensOut: 0,
    forcedFinal: false,
    stoppedBy: null, // "step_limit" or "cost_cap"
    blocked: [], // every request the guard refused
  };

  function cost() {
    return (
      (state.tokensIn * PRICING.llmInPerMillion + state.tokensOut * PRICING.llmOutPerMillion) / 1e6 +
      state.searches * PRICING.searchPerCredit
    );
  }

  return {
    limits,
    state,
    cost,

    // Call this before EVERY model call during research.
    beforeModelCall() {
      if (state.stoppedBy === "cost_cap" || cost() >= limits.maxCostUsd) {
        state.stoppedBy = "cost_cap";
        return { allow: false, reason: "cost_cap" };
      }
      if (state.steps >= limits.maxSteps) {
        state.stoppedBy = "step_limit";
        return { allow: false, reason: "step_limit" };
      }
      state.steps++;
      // On the last allowed step the agent is told to stop researching and write its answer.
      const forceFinal = state.steps === limits.maxSteps;
      if (forceFinal) state.forcedFinal = true;
      return { allow: true, forceFinal };
    },

    // The publish decision is one extra call. It is not a research step, but it still obeys the cost cap.
    allowActionCall() {
      if (cost() >= limits.maxCostUsd) {
        state.stoppedBy = state.stoppedBy || "cost_cap";
        return false;
      }
      return true;
    },

    recordUsage(usage = {}) {
      state.tokensIn += Number(usage.prompt_tokens) || 0;
      state.tokensOut += Number(usage.completion_tokens) || 0;
    },

    // Guardrail 2: is this tool allowed, and is it offered at this stage?
    checkTool(name, offered = ALLOWED_TOOLS) {
      if (!ALLOWED_TOOLS.includes(name)) {
        const reason = `"${name}" is not on the allowed-tool list`;
        state.blocked.push({ tool: name, reason });
        return { ok: false, reason };
      }
      if (!offered.includes(name)) {
        const reason = `"${name}" is not available at this stage`;
        state.blocked.push({ tool: name, reason });
        return { ok: false, reason };
      }
      return { ok: true };
    },

    // A search costs money, so it is checked against the cost cap BEFORE it runs.
    useSearch() {
      if (state.searches >= limits.maxSearches) {
        state.blocked.push({ tool: "web_search", reason: "search limit reached" });
        return { ok: false, reason: "search limit reached" };
      }
      if (cost() + PRICING.searchPerCredit > limits.maxCostUsd) {
        state.stoppedBy = "cost_cap";
        state.blocked.push({ tool: "web_search", reason: "this search would go over the cost cap" });
        return { ok: false, reason: "this search would go over the cost cap" };
      }
      state.searches++;
      return { ok: true };
    },

    useFetch() {
      if (state.fetches >= limits.maxFetches) {
        state.blocked.push({ tool: "fetch_page", reason: "page read limit reached" });
        return false;
      }
      state.fetches++;
      return true;
    },

    // Guardrail 4
    requiresApproval(name) {
      return NEEDS_APPROVAL.includes(name);
    },

    report() {
      return {
        steps: state.steps,
        maxSteps: limits.maxSteps,
        searches: state.searches,
        maxSearches: limits.maxSearches,
        fetches: state.fetches,
        maxFetches: limits.maxFetches,
        tokensIn: state.tokensIn,
        tokensOut: state.tokensOut,
        costUsd: cost(),
        maxCostUsd: limits.maxCostUsd,
        allowedTools: ALLOWED_TOOLS,
        blocked: state.blocked,
        forcedFinal: state.forcedFinal,
        stoppedBy: state.stoppedBy,
      };
    },
  };
}
