/**
 * Infers the canonical schema type from a raw JavaScript value.
 * @param {unknown} value
 * @returns {string}
 */
export function inferValueType(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') {
    return 'number';
  }
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(value)) {
      return 'timestamp';
    }
    return 'string';
  }
  if (typeof value === 'object') return 'object';
  return 'string';
}

/**
 * Checks whether a value can be safely coerced to an expected schema type.
 * @param {unknown} value
 * @param {string} targetType
 * @returns {{ ok: boolean, coercedValue: unknown, wasCoerced: boolean, reason?: string }}
 */
export function tryCoerceValue(value, targetType) {
  if (value === null || value === undefined) {
    return { ok: true, coercedValue: null, wasCoerced: false };
  }

  switch (targetType) {
    case 'string': {
      if (typeof value === 'string') {
        return { ok: true, coercedValue: value.trim(), wasCoerced: false };
      }
      if (typeof value === 'number' || typeof value === 'boolean') {
        return { ok: true, coercedValue: String(value), wasCoerced: true };
      }
      return { ok: false, coercedValue: value, wasCoerced: false, reason: 'Cannot coerce object/array to string' };
    }

    case 'number': {
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          return { ok: false, coercedValue: value, wasCoerced: false, reason: 'Non-finite number' };
        }
        return { ok: true, coercedValue: value, wasCoerced: false };
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') {
          return { ok: false, coercedValue: value, wasCoerced: false, reason: 'Empty string for number' };
        }
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) {
          return { ok: true, coercedValue: parsed, wasCoerced: true };
        }
      }
      return { ok: false, coercedValue: value, wasCoerced: false, reason: `Invalid numeric value '${value}'` };
    }

    case 'integer': {
      if (typeof value === 'number' && Number.isInteger(value)) {
        return { ok: true, coercedValue: value, wasCoerced: false };
      }
      if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
        return { ok: true, coercedValue: Number.parseInt(value.trim(), 10), wasCoerced: true };
      }
      return { ok: false, coercedValue: value, wasCoerced: false, reason: `Invalid integer '${value}'` };
    }

    case 'boolean': {
      if (typeof value === 'boolean') {
        return { ok: true, coercedValue: value, wasCoerced: false };
      }
      if (typeof value === 'string') {
        const low = value.trim().toLowerCase();
        if (['true', '1', 'yes', 'on'].includes(low)) return { ok: true, coercedValue: true, wasCoerced: true };
        if (['false', '0', 'no', 'off'].includes(low)) return { ok: true, coercedValue: false, wasCoerced: true };
      }
      if (value === 1 || value === 0) {
        return { ok: true, coercedValue: value === 1, wasCoerced: true };
      }
      return { ok: false, coercedValue: value, wasCoerced: false, reason: `Invalid boolean '${value}'` };
    }

    case 'timestamp': {
      if (typeof value === 'number' && Number.isFinite(value)) {
        // Support both epoch seconds (10 digits) and epoch milliseconds (13 digits)
        const ms = value < 1e12 ? value * 1000 : value;
        const d = new Date(ms);
        if (!Number.isNaN(d.getTime())) {
          return { ok: true, coercedValue: d.toISOString(), wasCoerced: true };
        }
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (/^\d+(\.\d+)?$/.test(trimmed)) {
          const num = Number(trimmed);
          const ms = num < 1e12 ? num * 1000 : num;
          const d = new Date(ms);
          if (!Number.isNaN(d.getTime())) {
            return { ok: true, coercedValue: d.toISOString(), wasCoerced: true };
          }
        }
        const d = new Date(trimmed);
        if (!Number.isNaN(d.getTime())) {
          const iso = d.toISOString();
          return { ok: true, coercedValue: iso, wasCoerced: trimmed !== iso };
        }
      }
      return { ok: false, coercedValue: value, wasCoerced: false, reason: `Unparseable timestamp '${value}'` };
    }

    default:
      return { ok: true, coercedValue: value, wasCoerced: false };
  }
}

/**
 * Flattens nested objects up to 2 levels with dot keys (e.g. diagnostics.rssi)
 * so alias mappings and schema discovery inspect nested sensor attributes uniformly.
 * @param {Record<string, unknown>} obj
 * @param {string} [prefix='']
 * @returns {Record<string, unknown>}
 */
export function flattenObject(obj, prefix = '') {
  const result = {};
  for (const [rawKey, value] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${rawKey}` : rawKey;
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      !prefix
    ) {
      Object.assign(result, flattenObject(value, key));
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Normalizes a raw key to snake_case for canonical schema comparison.
 * @param {string} key
 * @returns {string}
 */
export function toSnakeCase(key) {
  return key
    .replace(/\./g, '_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
}

/**
 * Inspects an incoming raw JSON payload against the active schema and produces
 * a structured DriftReport classifying additive fields, aliases, unit conversions,
 * coercible type drift, and breaking violations.
 *
 * @param {Record<string, unknown>} rawPayload
 * @param {object} activeSchema
 */
export function detectSchemaDrift(rawPayload, activeSchema) {
  const flat = flattenObject(rawPayload);
  const aliases = activeSchema.aliases ?? {};
  const unitConversions = activeSchema.unitConversions ?? {};
  const schemaFields = activeSchema.fields ?? {};

  const canonicalValues = {};
  const aliasesUsed = [];
  const unitConversionsApplied = [];
  const coercedFields = [];
  const additiveFields = {};
  const breakingIssues = [];

  for (const [rawKey, rawValue] of Object.entries(flat)) {
    let targetKey = rawKey;

    // 1. Check unit conversions (e.g., temp_f -> temperature_c)
    if (unitConversions[rawKey]) {
      const conv = unitConversions[rawKey];
      targetKey = conv.targetField;
      const numeric = tryCoerceValue(rawValue, 'number');
      if (!numeric.ok || numeric.coercedValue === null) {
        breakingIssues.push({
          field: rawKey,
          issue: 'UNIT_CONVERSION_FAILED',
          detail: numeric.reason ?? `Cannot convert ${rawKey} value '${rawValue}'`,
        });
        continue;
      }
      const converted =
        conv.formula === 'fahrenheit_to_celsius'
          ? Number((((numeric.coercedValue - 32) * 5) / 9).toFixed(4))
          : numeric.coercedValue;
      canonicalValues[targetKey] = converted;
      unitConversionsApplied.push({
        fromField: rawKey,
        toField: targetKey,
        formula: conv.formula,
        originalValue: rawValue,
        convertedValue: converted,
      });
      continue;
    }

    // 2. Check explicit aliases, else normalize key to snake_case
    if (aliases[rawKey]) {
      targetKey = aliases[rawKey];
      if (targetKey !== rawKey) {
        aliasesUsed.push({ from: rawKey, to: targetKey });
      }
    } else {
      const snaked = toSnakeCase(rawKey);
      if (aliases[snaked]) {
        targetKey = aliases[snaked];
        if (targetKey !== rawKey) aliasesUsed.push({ from: rawKey, to: targetKey });
      } else {
        targetKey = snaked;
        if (targetKey !== rawKey) aliasesUsed.push({ from: rawKey, to: targetKey });
      }
    }

    const fieldDef = schemaFields[targetKey];
    if (!fieldDef) {
      // Newly observed field not yet in active schema
      const inferredType = inferValueType(rawValue);
      additiveFields[targetKey] = {
        type: inferredType === 'null' ? 'string' : inferredType,
        required: false,
        nullable: true,
        sampleValue: rawValue,
      };
      canonicalValues[targetKey] = rawValue;
      continue;
    }

    // 3. Validate & coerce known schema field
    if (rawValue === null || rawValue === undefined) {
      if (fieldDef.required || fieldDef.nullable === false) {
        breakingIssues.push({
          field: targetKey,
          issue: 'NULL_REQUIRED_FIELD',
          detail: `Field '${targetKey}' cannot be null`,
        });
      } else {
        canonicalValues[targetKey] = null;
      }
      continue;
    }

    const coercion = tryCoerceValue(rawValue, fieldDef.type);
    if (!coercion.ok) {
      breakingIssues.push({
        field: targetKey,
        issue: 'TYPE_INCOMPATIBLE',
        detail: `Expected '${fieldDef.type}' for '${targetKey}', got ${typeof rawValue} (${coercion.reason})`,
      });
      continue;
    }

    if (coercion.wasCoerced) {
      coercedFields.push({
        field: targetKey,
        expectedType: fieldDef.type,
        observedType: inferValueType(rawValue),
        originalValue: rawValue,
        coercedValue: coercion.coercedValue,
      });
    }
    canonicalValues[targetKey] = coercion.coercedValue;
  }

  // 4. Verify all required fields exist
  const requiredFields = activeSchema.requiredFields ?? [];
  for (const reqField of requiredFields) {
    if (
      canonicalValues[reqField] === undefined ||
      canonicalValues[reqField] === null ||
      canonicalValues[reqField] === ''
    ) {
      // Avoid duplicate report if already flagged for null/type failure
      const alreadyFlagged = breakingIssues.some((b) => b.field === reqField);
      if (!alreadyFlagged) {
        breakingIssues.push({
          field: reqField,
          issue: 'MISSING_REQUIRED_FIELD',
          detail: `Required field '${reqField}' is missing`,
        });
      }
    }
  }

  const hasAdditive = Object.keys(additiveFields).length > 0;
  const hasCoercion = coercedFields.length > 0;
  const hasAliasOrUnit = aliasesUsed.length > 0 || unitConversionsApplied.length > 0;
  const isBreaking = breakingIssues.length > 0;

  let driftCategory = 'NONE';
  if (isBreaking) {
    driftCategory = 'BREAKING';
  } else if (hasAdditive) {
    driftCategory = 'ADDITIVE_EVOLUTION';
  } else if (hasCoercion || hasAliasOrUnit) {
    driftCategory = 'NON_BREAKING_NORMALIZED';
  }

  return {
    schemaVersion: activeSchema.version,
    driftCategory,
    isBreaking,
    hasAdditive,
    hasCoercion,
    canonicalValues,
    additiveFields,
    coercedFields,
    aliasesUsed,
    unitConversionsApplied,
    breakingIssues,
  };
}
