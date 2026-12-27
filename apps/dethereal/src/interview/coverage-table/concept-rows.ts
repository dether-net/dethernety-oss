/**
 * The component and flow classes' fields that carry one of four concepts directly — sign-in, encryption in transit,
 * encryption at rest, security logging — by the class's module and name: the value that earns the concept's credit,
 * and, where a person's plain statement of the mechanism literally makes the field true, the fact that answers it.
 *
 * Field semantics only: never a link from a field to a rule, an exposure, a countermeasure or a criticality.
 */
import type { FactKind } from '../record/schema.js'

export const CONCEPTS = ['authentication', 'transit', 'at_rest', 'monitoring'] as const
export type Concept = (typeof CONCEPTS)[number]

/** A field that carries a concept directly. */
export interface ConceptRow {
  field: string
  concept: Concept
  /** The value that means the control is in place */
  yes_value: boolean | string
  /** The value a plain statement of the mechanism's absence writes; `false` when not given */
  no_value?: boolean | string
  /** The fact whose words literally give the field `yes_value` (`factCovers`); only where that is the secure value */
  fact?: { kind: FactKind; phrases: readonly string[] }
}

const TLS_OR_HTTPS_ONLY = ['only over tls', 'only over https']

/**
 * The transit concept on a class that asks `encryption_in_transit` as a choice holding `required` and `none`: one rule
 * from the schema, with no row per class.
 */
export const TRANSIT_CHOICE_ROW: ConceptRow = {
  field: 'encryption_in_transit', concept: 'transit', yes_value: 'required', no_value: 'none',
  fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY },
}

/**
 * The same rule where no plain statement makes `required` true, so the question is asked; a stated absence still
 * writes `none`.
 */
export const TRANSIT_ASKED_ROW: ConceptRow = { ...TRANSIT_CHOICE_ROW, fact: { kind: 'transit', phrases: [] } }

/**
 * The flow classes "only over TLS" does not answer. Mail: the sender decides, and the words are often said of the
 * receiving server. A file share: they are often said of the file server's web page.
 */
export const TRANSIT_ASKED_CLASSES: ReadonlySet<string> = new Set([
  'dethernety-general/File Share Access',
  'dethernety-general/Mail Relay',
  'dethernety-general/Mail Submission',
])

/** A class as its template gives it: the fields it declares and their schemas. */
export interface RowTemplate {
  fields: readonly string[]
  schema: Record<string, unknown>
}

/**
 * The concept rows a class carries: the table's rows for it (`key`, its module and name) whose field the class still
 * declares, and the transit rule where its schema asks the transit question as a choice. A class with no key may be one
 * of `TRANSIT_ASKED_CLASSES`, so its question is asked too. With no template read, the table's rows as they are.
 */
export function conceptRowsFor(key: string | null | undefined, template?: RowTemplate): readonly ConceptRow[] {
  const table = (key && CONCEPT_ROWS[key]) || []
  if (!template) return table
  const rows = table.filter((r) => template.fields.includes(r.field))
  const t = template.schema.encryption_in_transit
  const choices = t && typeof t === 'object' && Array.isArray((t as { enum?: unknown }).enum) ? (t as { enum: unknown[] }).enum : []
  if (choices.includes('required') && choices.includes('none') && !rows.some((r) => r.field === TRANSIT_CHOICE_ROW.field)) {
    rows.push(key && !TRANSIT_ASKED_CLASSES.has(key) ? TRANSIT_CHOICE_ROW : TRANSIT_ASKED_ROW)
  }
  return rows
}
const KMS_ENCRYPTED = ['encrypted with kms']
const SIEM_FORWARDING = ['logs forwarded to siem', 'logs shipped to siem', 'logs sent to siem']

export const CONCEPT_ROWS: Readonly<Record<string, readonly ConceptRow[]>> = {
  'dethernety-general/API Call': [
    { field: 'flow_tls_encrypted', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/API Gateway': [
    { field: 'global_auth_plugin_enabled', concept: 'authentication', yes_value: true },
    { field: 'flow_tls_encrypted', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'access_audit_trail_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Administrator': [
    { field: 'mfa_enforced_for_admin', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required', 'mfa for all admins'] } },
    { field: 'audit_log_tamper_evident', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Application Service': [
    { field: 'authn_enforced_on_every_endpoint', concept: 'authentication', yes_value: true },
    { field: 'access_control_failures_logged_and_alerted', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/CI/CD Pipeline': [
    { field: 'pipeline_run_audit_logging_enabled', concept: 'monitoring', yes_value: true },
    { field: 'centralized_log_aggregation', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/Cache / In-Memory Store': [
    { field: 'default_user_unauthenticated', concept: 'authentication', yes_value: false },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'access_audit_trail_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Certificate Authority': [
    { field: 'ca_admin_mfa_enforced', concept: 'authentication', yes_value: true },
    { field: 'web_enrollment_https_enforced', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'issuance_audit_logging_enabled', concept: 'monitoring', yes_value: true },
    { field: 'audit_logs_forwarded_to_siem', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/Certificate Enrollment': [
    { field: 'enrollment_client_authentication_required', concept: 'authentication', yes_value: true },
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'issuance_audit_logging_enabled', concept: 'monitoring', yes_value: true },
    { field: 'audit_logs_forwarded_to_siem', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/DNS Server': [
    { field: 'dns_query_logging_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: ['query logging enabled', 'dns query logging'] } },
  ],
  'dethernety-general/Database Query': [
    { field: 'flow_tls_encrypted', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'data_tier_transit_encrypted', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/Deployment & Update Flow': [
    { field: 'flow_tls_encrypted', concept: 'transit', yes_value: true },
    { field: 'centralized_log_aggregation', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Email Server': [
    { field: 'mail_logging_enabled', concept: 'monitoring', yes_value: true },
    { field: 'centralized_log_aggregation', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/End User': [
    { field: 'mfa_available', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required', 'mfa enabled'] } },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true },
  ],
  'dethernety-general/External Cloud Service': [
    { field: 'flow_tls_encrypted', concept: 'transit', yes_value: true },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'access_audit_trail_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/File Storage / Shared Volume': [
    { field: 'insecure_guest_auth_allowed', concept: 'authentication', yes_value: false },
    { field: 'smb3_encryption_required', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: ['smb encryption required'] } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'access_audit_trail_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Firewall': [
    { field: 'mfa_available', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required', 'mfa for all admins'] } },
    { field: 'http_or_telnet_admin_enabled', concept: 'transit', yes_value: false },
    { field: 'external_siem_forwarding_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/HTTP/S Request': [
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'hsts_enforced', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: ['hsts enabled', 'hsts enforced'] } },
  ],
  'dethernety-general/Identity Provider': [
    { field: 'mfa_available', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required'] } },
    { field: 'admin_mfa_enforced', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa for all admins', 'admin mfa enforced'] } },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/Inter-Broker Replication': [
    { field: 'unauthenticated_cluster_join_allowed', concept: 'authentication', yes_value: false },
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/Internal Service Communication': [
    { field: 'internal_interface_reauthenticates_calls', concept: 'authentication', yes_value: true },
    { field: 'service_to_service_mtls_enforced', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: ['mtls enforced', 'mutual tls enforced', 'strict mtls'] } },
    { field: 'centralized_log_aggregation', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Kerberos Authentication': [
    { field: 'tgs_request_auditing_enabled', concept: 'monitoring', yes_value: true },
    { field: 'audit_logs_forwarded_to_siem', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/LDAP / Directory Access': [
    { field: 'directory_access_requires_authentication', concept: 'authentication', yes_value: true },
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'ldap_tls_required', concept: 'transit', yes_value: true },
  ],
  'dethernety-general/Load Balancer': [
    { field: 'hsts_enforced', concept: 'transit', yes_value: true },
    { field: 'back_end_traffic_reencrypted_after_tls_termination', concept: 'transit', yes_value: true },
    { field: 'access_audit_trail_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: ['access logs enabled', 'access logging enabled'] } },
  ],
  'dethernety-general/Log & Telemetry Collection': [
    { field: 'flow_tls_encrypted', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/Message Publish/Consume': [
    { field: 'broker_client_authentication_required', concept: 'authentication', yes_value: true },
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/Message Queue': [
    { field: 'producer_authentication_required', concept: 'authentication', yes_value: true },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'access_audit_trail_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Metrics Scrape': [
    { field: 'exporter_endpoint_authenticated', concept: 'authentication', yes_value: true },
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'scrape_scheme_https', concept: 'transit', yes_value: true },
  ],
  'dethernety-general/Mobile Device': [
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true },
  ],
  'dethernety-general/Monitoring & SIEM Service': [
    { field: 'mfa_available', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required'] } },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
  ],
  'dethernety-general/Monitoring Agent': [
    { field: 'listening_endpoint_authenticated', concept: 'authentication', yes_value: true },
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
  ],
  'dethernety-general/Network Router': [
    { field: 'centralized_aaa_enabled', concept: 'authentication', yes_value: true },
    { field: 'telnet_disabled_ssh_only', concept: 'transit', yes_value: true },
    { field: 'logs_stored_on_separate_system', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Object Storage': [
    { field: 'anonymous_access_disabled', concept: 'authentication', yes_value: true },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'object_level_data_event_logging_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Payment Service Provider': [
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'transaction_audit_trail_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/Relational Database': [
    { field: 'anonymous_db_accounts_removed', concept: 'authentication', yes_value: true },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'database_audit_logging_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: ['database audit logging', 'pgaudit enabled'] } },
  ],
  'dethernety-general/Reverse Proxy / WAF Appliance': [
    { field: 'hsts_enabled', concept: 'transit', yes_value: true },
    { field: 'access_logging_enabled', concept: 'monitoring', yes_value: true },
    { field: 'waf_audit_logging_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/SNMP Monitoring': [
    { field: 'snmp_version_and_security_level', concept: 'authentication', yes_value: 'v3_authpriv' },
    { field: 'snmp_version_and_security_level', concept: 'transit', yes_value: 'v3_authpriv' },
  ],
  'dethernety-general/Secret Retrieval': [
    { field: 'encryption_in_transit_enabled', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'secrets_manager_audit_device_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: ['audit device enabled', 'vault audit logging'] } },
    { field: 'audit_logs_forwarded_to_siem', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/Secure Remote Access': [
    { field: 'mfa_enforced_at_boundary_crossing', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required'] } },
  ],
  'dethernety-general/Source Code & Artifact Repository': [
    { field: 'mfa_available', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required'] } },
    { field: 'tls_only_transport', concept: 'transit', yes_value: true },
    { field: 'encrypted_at_rest', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'audit_log_streaming_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/Third-Party Service': [
    { field: 'connection_encrypted', concept: 'transit', yes_value: true, fact: { kind: 'transit', phrases: TLS_OR_HTTPS_ONLY } },
    { field: 'third_party_interaction_logging_enabled', concept: 'monitoring', yes_value: true },
  ],
  'dethernety-general/User Workstation / Endpoint': [
    { field: 'phishing_resistant_mfa_enabled', concept: 'authentication', yes_value: true },
    { field: 'endpoint_full_disk_encryption_on', concept: 'at_rest', yes_value: true, fact: { kind: 'at_rest', phrases: ['full disk encryption', 'filevault enabled'] } },
    { field: 'endpoint_audit_logs_centralised', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/VPN Gateway': [
    { field: 'mfa_enforced_for_vpn_login', concept: 'authentication', yes_value: true, fact: { kind: 'sign_in', phrases: ['mfa enforced', 'mfa required', 'mfa for vpn login'] } },
    { field: 'auth_events_logged', concept: 'monitoring', yes_value: true },
    { field: 'external_siem_forwarding_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
  'dethernety-general/Web Browser / Client Application': [
    { field: 'hsts_enabled', concept: 'transit', yes_value: true },
  ],
  'dethernety-general/Web Server': [
    { field: 'hsts_enabled', concept: 'transit', yes_value: true },
    { field: 'access_logging_enabled', concept: 'monitoring', yes_value: true },
    { field: 'external_siem_forwarding_enabled', concept: 'monitoring', yes_value: true, fact: { kind: 'logging', phrases: SIEM_FORWARDING } },
  ],
}
