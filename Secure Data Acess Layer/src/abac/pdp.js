import { evaluateCondition } from './conditionEvaluator.js';

/**
 * Policy Decision Point (PDP)
 *
 * Evaluates normalized ABAC attributes (User, Resource, Action, Environment)
 * against configurable policies using Deny-Overrides with Default-Deny.
 */
export class PolicyDecisionPoint {
  constructor(policyStore) {
    this.policyStore = policyStore;
  }

  /**
   * Evaluate an ABAC context against all active policies.
   * @param {object} context - { user, resource, action, environment }
   * @param {Array} [overridePolicies] - Optional explicit policy list (useful for unit tests)
   */
  evaluate(context, overridePolicies = null) {
    const startTime = performance.now();
    const policies = (overridePolicies || this.policyStore.getEnabledPolicies())
      .slice()
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));

    const evaluatedPolicies = [];
    const matchedDenyPolicies = [];
    const matchedAllowPolicies = [];

    for (const policy of policies) {
      if (policy.enabled === false) {
        continue;
      }

      const conditions = Array.isArray(policy.conditions) ? policy.conditions : [];
      const conditionResults = conditions.map((cond) => evaluateCondition(cond, context));
      const matched = conditionResults.length > 0 && conditionResults.every((res) => res.passed);

      const trace = {
        id: policy.id,
        name: policy.name,
        effect: policy.effect,
        priority: policy.priority,
        matched,
        conditionResults
      };

      evaluatedPolicies.push(trace);

      if (matched) {
        if (policy.effect === 'DENY') {
          matchedDenyPolicies.push({ policy, trace });
        } else if (policy.effect === 'ALLOW') {
          matchedAllowPolicies.push({ policy, trace });
        }
      }
    }

    const evaluationDurationMs = Number((performance.now() - startTime).toFixed(3));

    // 1. Deny-Overrides: any explicit DENY match blocks access immediately
    if (matchedDenyPolicies.length > 0) {
      const primaryDeny = matchedDenyPolicies[0].policy;
      return {
        decision: 'DENY',
        matchedPolicy: {
          id: primaryDeny.id,
          name: primaryDeny.name,
          effect: primaryDeny.effect,
          priority: primaryDeny.priority
        },
        reason: `Explicit DENY policy "${primaryDeny.name}" (${primaryDeny.id}): ${primaryDeny.description}`,
        obligations: {},
        evaluatedPolicies,
        evaluatedAttributes: context,
        evaluationDurationMs
      };
    }

    // 2. Grant if at least one ALLOW policy matched all conditions
    if (matchedAllowPolicies.length > 0) {
      const primaryAllow = matchedAllowPolicies[0].policy;
      return {
        decision: 'ALLOW',
        matchedPolicy: {
          id: primaryAllow.id,
          name: primaryAllow.name,
          effect: primaryAllow.effect,
          priority: primaryAllow.priority
        },
        reason: `Allowed by policy "${primaryAllow.name}" (${primaryAllow.id}): ${primaryAllow.description}`,
        obligations: primaryAllow.obligations ? { ...primaryAllow.obligations } : {},
        evaluatedPolicies,
        evaluatedAttributes: context,
        evaluationDurationMs
      };
    }

    // 3. Default-Deny when no ALLOW policy matches
    const nearMissSummary = buildDefaultDenySummary(evaluatedPolicies);
    return {
      decision: 'DENY',
      matchedPolicy: null,
      reason: `Default DENY: No ALLOW policy matched all required attribute conditions.${nearMissSummary}`,
      obligations: {},
      evaluatedPolicies,
      evaluatedAttributes: context,
      evaluationDurationMs
    };
  }
}

function buildDefaultDenySummary(evaluatedPolicies) {
  const allowTraces = evaluatedPolicies.filter((p) => p.effect === 'ALLOW');
  if (allowTraces.length === 0) {
    return ' No active ALLOW policies are configured.';
  }

  const ranked = allowTraces
    .map((trace) => {
      const failed = trace.conditionResults.filter((c) => !c.passed);
      const passedCount = trace.conditionResults.length - failed.length;
      return { trace, failed, passedCount };
    })
    .filter((item) => item.failed.length > 0)
    .sort((a, b) => a.failed.length - b.failed.length || b.passedCount - a.passedCount);

  if (ranked.length === 0) {
    return '';
  }

  const minFailed = ranked[0].failed.length;
  const closestList = ranked.filter((r) => r.failed.length === minFailed).slice(0, 3);

  const details = closestList
    .map(({ trace, failed }) => {
      const failedAttrs = failed
        .map((f) => `${f.attribute} (${f.operator} ${f.valueRef ? f.valueRef : JSON.stringify(f.expected)}, got ${JSON.stringify(f.actual)})`)
        .join('; ');
      return `"${trace.name}" failed on: ${failedAttrs}`;
    })
    .join(' | ');

  return ` Near-miss ALLOW policies: ${details}.`;
}
