export const COMPATIBILITY_MODES = Object.freeze([
  'BACKWARD',
  'FORWARD',
  'FULL',
  'NONE',
]);

/**
 * Checks whether a field type change from prevType to nextType is safely compatible.
 * @param {string} prevType
 * @param {string} nextType
 * @returns {'IDENTICAL'|'WIDENING'|'INCOMPATIBLE'}
 */
export function classifyTypeTransition(prevType, nextType) {
  if (prevType === nextType) return 'IDENTICAL';
  if (prevType === 'integer' && nextType === 'number') return 'WIDENING';
  if (prevType === 'null') return 'WIDENING';
  return 'INCOMPATIBLE';
}

/**
 * Validates whether transitioning from prevSchema to nextSchema satisfies the
 * configured Schema Registry compatibility mode.
 *
 * Rules:
 * - BACKWARD: New schema can read old data (new fields must be optional/nullable;
 *   existing fields cannot narrow types incompatibly).
 * - FORWARD: Old schema can read new data (existing required fields cannot be removed;
 *   no unexpected mandatory fields or incompatible type changes).
 * - FULL: Both BACKWARD and FORWARD rules must hold.
 * - NONE: All transitions permitted (still audited).
 *
 * @param {object} prevSchema
 * @param {object} nextSchema
 * @param {string} [mode='BACKWARD']
 */
export function checkSchemaCompatibility(prevSchema, nextSchema, mode = 'BACKWARD') {
  if (!prevSchema || mode === 'NONE') {
    return {
      compatible: true,
      mode,
      breakingReasons: [],
      nonBreakingChanges: [],
    };
  }

  const breakingReasons = [];
  const nonBreakingChanges = [];

  const prevFields = prevSchema.fields ?? {};
  const nextFields = nextSchema.fields ?? {};

  // Inspect fields present in previous schema
  for (const [name, prevDef] of Object.entries(prevFields)) {
    const nextDef = nextFields[name];
    if (!nextDef) {
      const msg = `Removed field '${name}'`;
      if (mode === 'FORWARD' || mode === 'FULL' || prevDef.required) {
        breakingReasons.push(`${msg} (violates ${mode} compatibility)`);
      } else {
        nonBreakingChanges.push(msg);
      }
      continue;
    }

    const transition = classifyTypeTransition(prevDef.type, nextDef.type);
    if (transition === 'INCOMPATIBLE') {
      breakingReasons.push(
        `Incompatible type change on '${name}': ${prevDef.type} -> ${nextDef.type}`
      );
    } else if (transition === 'WIDENING') {
      nonBreakingChanges.push(
        `Type widened on '${name}': ${prevDef.type} -> ${nextDef.type}`
      );
    }

    if (!prevDef.required && nextDef.required) {
      if (mode === 'BACKWARD' || mode === 'FULL') {
        breakingReasons.push(
          `Field '${name}' became required (old records may omit it)`
        );
      }
    }
  }

  // Inspect newly added fields
  for (const [name, nextDef] of Object.entries(nextFields)) {
    if (prevFields[name]) continue;
    if (nextDef.required && (mode === 'BACKWARD' || mode === 'FULL')) {
      breakingReasons.push(
        `Added required field '${name}' without default (breaks ${mode} compatibility)`
      );
    } else if (mode === 'FORWARD' || mode === 'FULL') {
      nonBreakingChanges.push(`Added optional field '${name}' (tolerated by readers)`);
    } else {
      nonBreakingChanges.push(`Added optional field '${name}'`);
    }
  }

  return {
    compatible: breakingReasons.length === 0,
    mode,
    breakingReasons,
    nonBreakingChanges,
  };
}
