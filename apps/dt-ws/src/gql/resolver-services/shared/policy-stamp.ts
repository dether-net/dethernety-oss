/**
 * Each element records, per class it is bound to, the policy hash its findings were last
 * evaluated under: a list of `<classId><separator><policyHash>` strings in one element property.
 * A binding whose stamp differs from its class's current `policyHash` was evaluated under an
 * older policy, and is re-evaluated (`FindingReevaluationService`).
 *
 * The property is internal: it is not in the GraphQL schema, so no query, dt-core selection or
 * export can read it.
 */
export const POLICY_STAMPS_PROPERTY = 'classPolicyStamps';

/** The unit separator: it never occurs in a class id, so a stamp's class part cannot match another class's. */
export const POLICY_STAMP_SEPARATOR = String.fromCharCode(0x1f);

/** The stamp of an evaluation of class `classId` under the policy with hash `policyHash`. */
export function policyStamp(classId: string, policyHash: string): string {
  return `${classId}${POLICY_STAMP_SEPARATOR}${policyHash}`;
}

/**
 * Whether the element's findings for a class follow the class's current policy: the class has a `policyHash` and the
 * element holds the stamp of that hash for the class. `isStampCurrent` and `stampCurrentCypher` are the one definition
 * of that test, in TypeScript and in Cypher, for the re-evaluation sweep and for a save that may leave the findings
 * alone; the two must agree.
 */
export function isStampCurrent(stamps: unknown, classId: string, policyHash: unknown): boolean {
  return typeof policyHash === 'string' && Array.isArray(stamps) && stamps.includes(policyStamp(classId, policyHash));
}

/** The parameter `stampCurrentCypher` reads the separator from. */
export const STAMP_SEPARATOR_PARAM = 'stampSeparator';

/** The parameters `stampCurrentCypher` needs, to spread into a statement's own. */
export function stampCurrentParams(): Record<typeof STAMP_SEPARATOR_PARAM, string> {
  return { [STAMP_SEPARATOR_PARAM]: POLICY_STAMP_SEPARATOR };
}

/**
 * `isStampCurrent` as a Cypher boolean over the element bound as `element` and the class bound as `cls`; never null.
 * A class with no hash, and an element with no stamps, give false.
 */
export function stampCurrentCypher(element: string, cls: string): string {
  return (
    `coalesce(${cls}.policyHash IS NOT NULL AND ` +
    `(${cls}.id + $${STAMP_SEPARATOR_PARAM} + ${cls}.policyHash) IN coalesce(${element}.${POLICY_STAMPS_PROPERTY}, []), false)`
  );
}

/**
 * Replace the element's stamp for one class. Anchored at the element and gated on the element
 * still being bound to the class, so a binding removed meanwhile is not stamped.
 */
export const STAMP_POLICY_CYPHER = `
  MATCH (c {id: $elementId})
  WITH c
  MATCH (c)-[:IS_INSTANCE_OF]->(t)
  WHERE t.id = $classId
  SET c.${POLICY_STAMPS_PROPERTY} =
    [s IN coalesce(c.${POLICY_STAMPS_PROPERTY}, []) WHERE NOT s STARTS WITH $classPrefix] + [$stamp]
  RETURN count(c) AS stamped
`;

/** Parameters of STAMP_POLICY_CYPHER. */
export function stampPolicyParams(elementId: string, classId: string, policyHash: string) {
  return {
    elementId,
    classId,
    classPrefix: `${classId}${POLICY_STAMP_SEPARATOR}`,
    stamp: policyStamp(classId, policyHash),
  };
}

/**
 * Remove the element's stamp for one class. For a write that derived the class's findings under a policy the platform
 * cannot name (the module evaluated with another policy than the class's stored one, or could not say which): an older
 * stamp must not go on vouching for findings it no longer describes. Anchored at the element alone, and it writes
 * nothing when the element holds no stamp for the class.
 */
export const UNSTAMP_POLICY_CYPHER = `
  MATCH (c {id: $elementId})
  WHERE any(s IN coalesce(c.${POLICY_STAMPS_PROPERTY}, []) WHERE s STARTS WITH $classPrefix)
  SET c.${POLICY_STAMPS_PROPERTY} = [s IN c.${POLICY_STAMPS_PROPERTY} WHERE NOT s STARTS WITH $classPrefix]
  RETURN count(c) AS unstamped
`;

/** Parameters of UNSTAMP_POLICY_CYPHER. */
export function unstampPolicyParams(elementId: string, classId: string) {
  return {
    elementId,
    classPrefix: `${classId}${POLICY_STAMP_SEPARATOR}`,
  };
}
