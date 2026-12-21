// dt-core is ESM-only and serves its pure modules by subpath. This package's tsc resolution does not read
// package `exports`, so the subpath a test imports is declared here against the barrel's types.
//
// A .ts file, not a .d.ts: `skipLibCheck` skips every .d.ts, so a name missing from dt-core's build (a build older
// than the name) would become `any` here without a word, and surface only as a misleading error in the test that
// compares types. Checked, it is reported here, as a missing export: rebuild dt-core.
declare module '@dethernety/dt-core/operation-determination' {
  export {
    OPERATION_OPERATOR_KEY,
    OPERATION_PRODUCT_KEY,
    OPERATION_VERSION_KEY,
    RESERVED_ATTRIBUTE_PREFIX,
    OPERATOR_VALUES,
    OPERATION_FIELD_KEYS,
    OPERATION_CATEGORY_LABEL,
  } from '@dethernety/dt-core';
}

declare module '@dethernety/dt-core/link-fields' {
  export {
    LINK_HOLDER_TYPES,
    CONTRIBUTED_KEY_PATTERN,
    RECORDED_AT_PREFIX,
    recordedAtKey,
    FORBIDDEN_DISPLAY_CHARS,
    FORBIDDEN_CONTRIBUTED_TEXT_CHARS,
    codePoints,
    normalizeLinkText,
    aggregateLinkEdges,
    linkValueAbsent,
    linkValueGap,
    linkValueIncomplete,
    hiddenLinkKeys,
    linkHolderTypeOf,
  } from '@dethernety/dt-core';
  export type {
    LinkHolderType,
    LinkAttributeContribution,
    LinkConflict,
    AggregatedLink,
    LinkValue,
  } from '@dethernety/dt-core';
}

declare module '@dethernety/dt-core/protection-facts' {
  export {
    SECRECY_PERIOD_FACT,
    SECRET_UNTIL_FACT,
  } from '@dethernety/dt-core';
  export type {
    SecrecyPeriod,
    ProtectionFactValue,
    EnumFactDescriptor,
    YearFactDescriptor,
  } from '@dethernety/dt-core';
}

declare module '@dethernety/dt-core/risk-register' {
  export {
    RISK_PLATFORM_SOURCE,
    RISK_NATIVE_KINDS,
    RISK_PLATFORM_ORIGINS,
    RISK_RESERVED_WORDS,
    RISK_LIKELIHOODS,
    RISK_IMPACTS,
    RISK_TREATMENTS,
    RISK_STATUSES,
    RISK_ANCHOR_LABELS,
    RISK_CAPS,
    RISK_EVIDENCE_SHARED_KEYS,
    RISK_EVIDENCE_PLATFORM_FIELDS,
    RISK_ERROR_CODES,
    RISK_REFID_COLLISION_MESSAGE,
    RISK_WORD,
    RISK_CONTROL_CHARS,
    evidenceKeyKind,
    isRiskPlainObject,
    isRiskThenable,
    riskKeyList,
    riskFrozenClone,
    checkRiskEvidenceDeclaration,
    checkRiskEvidenceAnswer,
  } from '@dethernety/dt-core';
  export type {
    RiskErrorCode,
    RiskEvidenceValue,
    RiskEvidenceOp,
    RiskEvidenceDeclaration,
    RiskEvidenceInput,
    RiskEvidenceContext,
  } from '@dethernety/dt-core';
}

declare module '@dethernety/dt-core/flat-keys' {
  export {
    FLAT_KEY_MAX_INDEX,
    FLAT_KEY_MAX_LIST_SLOTS,
    FLAT_KEY_MAX_SEGMENTS,
    unflattenFlatKeys,
  } from '@dethernety/dt-core';
}
