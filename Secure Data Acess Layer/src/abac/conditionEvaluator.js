/**
 * Pure ABAC Condition Evaluator.
 * Resolves dotted attribute paths across User, Resource, Action, and Environment
 * and evaluates static or cross-attribute conditions uniformly.
 */

export function resolveAttributePath(context, path) {
  if (!path || typeof path !== 'string') {
    return undefined;
  }
  const segments = path.split('.');
  let current = context;
  for (const segment of segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

const OPERATORS = {
  eq: (actual, expected) => actual === expected,
  neq: (actual, expected) => actual !== expected,
  gt: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual > expected,
  gte: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual >= expected,
  lt: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual < expected,
  lte: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual <= expected,
  in: (actual, expected) => Array.isArray(expected) && expected.includes(actual),
  notIn: (actual, expected) => Array.isArray(expected) && !expected.includes(actual),
  contains: (actual, expected) => Array.isArray(actual) && actual.includes(expected),
  notContains: (actual, expected) => Array.isArray(actual) && !actual.includes(expected),
  eqAttr: (actual, expected) => actual !== undefined && actual === expected,
  neqAttr: (actual, expected) => actual !== expected,
  gtAttr: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual > expected,
  gteAttr: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual >= expected,
  ltAttr: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual < expected,
  lteAttr: (actual, expected) => typeof actual === 'number' && typeof expected === 'number' && actual <= expected,
  containsAttr: (actual, expected) => Array.isArray(actual) && expected !== undefined && actual.includes(expected),
  notContainsAttr: (actual, expected) => Array.isArray(actual) && expected !== undefined && !actual.includes(expected)
};

export const SUPPORTED_OPERATORS = Object.keys(OPERATORS);

/**
 * Evaluates a single condition against the normalized 4-category ABAC context.
 * Returns structured evaluation metadata for policy debugging & dashboard inspection.
 */
export function evaluateCondition(condition, context) {
  const { attribute, operator, value, valueRef } = condition;
  const evaluator = OPERATORS[operator];

  if (!evaluator) {
    return {
      attribute,
      operator,
      expected: valueRef ? `ref(${valueRef})` : value,
      actual: undefined,
      passed: false,
      reason: `Unsupported operator: ${operator}`
    };
  }

  const actualValue = resolveAttributePath(context, attribute);
  const usesRef = Boolean(valueRef) || operator.endsWith('Attr');
  const expectedValue = usesRef ? resolveAttributePath(context, valueRef) : value;

  const passed = evaluator(actualValue, expectedValue);

  return {
    attribute,
    operator,
    valueRef: usesRef ? valueRef : null,
    expected: expectedValue,
    actual: actualValue,
    passed
  };
}
