package _dt_built_in.exposures.database_query



_connection_cleartext_def := {
    "name": "Cleartext connection",
    "description": "The connection carries its data without encryption: anyone on the network path can read it and change it.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1040",
            "attributes": {
                "justification": "Network sniffing reads the data, credentials and tokens the connection carries in cleartext."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "An adversary on the path can place themselves between the two sides and read or change what an unencrypted connection carries."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "encryption_in_transit"
}

connection_cleartext[_connection_cleartext_def] if {
    input.encryption_in_transit == "none"
}

exposures contains _connection_cleartext_def if {
    count(connection_cleartext) > 0
}

_connection_optional_encryption_def := {
    "name": "Encryption can be avoided",
    "description": "The connection still accepts plaintext, so an adversary on the path can force or wait for an unencrypted session.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1689",
            "attributes": {
                "justification": "A server that still accepts plaintext can be downgraded from an encrypted session to cleartext."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Stripping the encryption needs an adversary between the two sides."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1040",
            "attributes": {
                "justification": "Once the session runs in plaintext, network sniffing reads what the connection carries."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "encryption_in_transit"
}

connection_optional_encryption[_connection_optional_encryption_def] if {
    input.encryption_in_transit == "optional"
}

exposures contains _connection_optional_encryption_def if {
    count(connection_optional_encryption) > 0
}

_connection_null_or_anonymous_ciphers_def := {
    "name": "Null or anonymous ciphers accepted",
    "description": "The connection still accepts cipher suites without encryption or without authentication, so it can run unencrypted or with a server nobody has checked.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1689",
            "attributes": {
                "justification": "A server that still accepts null or anonymous cipher suites can be downgraded to one of them."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Forcing such a suite needs an adversary between the two sides; with an anonymous suite that adversary can also answer as the server."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1040",
            "attributes": {
                "justification": "Once the session runs with a null cipher, network sniffing reads what the connection carries."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "cipher_policy"
}

connection_null_or_anonymous_ciphers[_connection_null_or_anonymous_ciphers_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.min_version in ["below_tls1_2", "tls1_2", "other_current", "other_legacy", "unknown"]
    input.cipher_policy == "null_or_anonymous_accepted"
}

exposures contains _connection_null_or_anonymous_ciphers_def if {
    count(connection_null_or_anonymous_ciphers) > 0
}

_connection_weak_protocol_or_cipher_def := {
    "name": "Weak protocol or cipher",
    "description": "The connection uses or still accepts a protocol version or cipher suites with known weaknesses, which an adversary on the path can force the two sides to use.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1689",
            "attributes": {
                "justification": "An outdated protocol version or weak suite still accepted lets the connection be downgraded to it."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "The downgrade needs an adversary between the two sides."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "min_version"
}

connection_weak_protocol_or_cipher[_connection_weak_protocol_or_cipher_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.min_version in ["below_tls1_2", "other_legacy"]
}

connection_weak_protocol_or_cipher[_connection_weak_protocol_or_cipher_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.min_version in ["below_tls1_2", "tls1_2", "other_current", "other_legacy", "unknown"]
    input.cipher_policy == "weak_accepted"
}

exposures contains _connection_weak_protocol_or_cipher_def if {
    count(connection_weak_protocol_or_cipher) > 0
}

_connection_server_not_authenticated_def := {
    "name": "Server not authenticated",
    "description": "The caller does not check the server's certificate, so an adversary on the path can pose as the server, with any key exchange, post-quantum included.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Without a check of the server's certificate, an adversary can answer in the server's place and relay the connection."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "server_certificate"
}

connection_server_not_authenticated[_connection_server_not_authenticated_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.server_certificate == "not_validated"
}

exposures contains _connection_server_not_authenticated_def if {
    count(connection_server_not_authenticated) > 0
}

_connection_static_key_exchange_def := {
    "name": "No forward secrecy",
    "description": "The keys are agreed with static RSA, so recorded traffic can be decrypted later by anyone who obtains the server's private key.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "low",
    "score": 3.7,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1040",
            "attributes": {
                "justification": "Traffic captured on the network now opens once the server's private key leaks."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "key_exchange"
}

connection_static_key_exchange[_connection_static_key_exchange_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.key_exchange == "classical_static"
}

exposures contains _connection_static_key_exchange_def if {
    count(connection_static_key_exchange) > 0
}

_connection_answers_not_recorded_def := {
    "name": "Connection answers not recorded",
    "description": "Some connection answers that count are missing or unknown, so the connection's encryption is not assessed.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "low",
    "score": 2,
    "exploited_by": [],
    "question_key": "encryption_in_transit"
}

_connection_answers_not_recorded_order := ["Encryption in transit", "Minimum version", "Key exchange", "Server certificate", "Ciphers"]

connection_answers_not_recorded contains "Encryption in transit" if {
    not object.get(input, "encryption_in_transit", null) in ["none", "optional", "required"]
}

connection_answers_not_recorded contains "Minimum version" if {
    input.encryption_in_transit in ["optional", "required"]
    not object.get(input, "min_version", null) in ["below_tls1_2", "tls1_2", "tls1_3", "other_current", "other_legacy"]
    not object.get(input, "key_exchange", null) in ["post_quantum"]
}

connection_answers_not_recorded contains "Key exchange" if {
    input.encryption_in_transit in ["optional", "required"]
    not object.get(input, "key_exchange", null) in ["classical_static", "classical_ephemeral", "post_quantum", "symmetric_only"]
    not object.get(input, "min_version", null) in ["tls1_3"]
}

connection_answers_not_recorded contains "Server certificate" if {
    input.encryption_in_transit in ["optional", "required"]
    not object.get(input, "server_certificate", null) in ["trusted_ca", "pinned", "not_validated"]
}

connection_answers_not_recorded contains "Ciphers" if {
    input.encryption_in_transit in ["optional", "required"]
    input.min_version in ["below_tls1_2", "tls1_2", "other_current", "other_legacy", "unknown"]
    not object.get(input, "cipher_policy", null) in ["strong_only", "weak_accepted", "null_or_anonymous_accepted"]
    input.min_version in ["below_tls1_2", "tls1_2", "other_current", "other_legacy"]
}

exposures contains connection_answers_not_recorded_finding if {
    count(connection_answers_not_recorded) > 0
    connection_answers_not_recorded_missing := [connection_answers_not_recorded_label | connection_answers_not_recorded_label := _connection_answers_not_recorded_order[_]; connection_answers_not_recorded[connection_answers_not_recorded_label]]
    connection_answers_not_recorded_finding := object.union(_connection_answers_not_recorded_def, {"description": sprintf("%s Missing: %s.", [_connection_answers_not_recorded_def.description, concat(", ", connection_answers_not_recorded_missing)])})
}

_query_injection_enabling_bulk_exfiltration_def := {
    "name": "Query/command injection enabling bulk exfiltration",
    "description": "A code path on this flow concatenates untrusted input into the query, command, or filter sent to the datastore (SQL UNION SELECT / stacked statements, NoSQL operator or JSON injection such as $where, CQL or Cypher injection, Elasticsearch/OpenSearch query-DSL injection, or Redis command/Lua injection), letting an attacker alter the query/command structure and use the flow's own legitimate result channel to dump entire datasets. Canonical OWASP A03 Injection failure on a database-query dataFlow, relational or not.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213.006",
            "attributes": {
                "justification": "An adversary can inject into queries built from untrusted input and pull entire datasets from the database through the flow's own results."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

query_injection_enabling_bulk_exfiltration[_query_injection_enabling_bulk_exfiltration_def] if {
    not input.parameterized_or_safe_query_construction
}

query_injection_enabling_bulk_exfiltration[_query_injection_enabling_bulk_exfiltration_def] if {
    input.untrusted_input_concatenated_into_query_or_command == true
}

exposures contains _query_injection_enabling_bulk_exfiltration_def if {
    count(query_injection_enabling_bulk_exfiltration) > 0
}

_long_lived_shared_db_credentials_reused_indefinitely_def := {
    "name": "Long-lived shared DB credentials reused indefinitely",
    "description": "The flow authenticates with a static, long-lived password (or a shared service account used by every workload) stored in .env, k8s Secret, or git history. Anyone who reads any of those reuses the credential indefinitely, indistinguishable from the legitimate app, and audit cannot attribute actions to a specific workload.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {
                "justification": "Credentials In Files \u2014 long-lived static DB passwords stored in .env, k8s Secrets, or git history are exactly the credential-exposure pattern T1552.001 describes; an adversary who reads any such file reuses the credential on this dataFlow indefinitely."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "Valid Accounts \u2014 a leaked static, shared DB credential is reused as a legitimate account on this flow, indistinguishable from the authorised application; this is the canonical Valid-Accounts pattern on the data tier."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

long_lived_shared_db_credentials_reused_indefinitely[_long_lived_shared_db_credentials_reused_indefinitely_def] if {
    not input.per_workload_db_identity_used
}

long_lived_shared_db_credentials_reused_indefinitely[_long_lived_shared_db_credentials_reused_indefinitely_def] if {
    not input.data_tier_credentials_short_lived
}

exposures contains _long_lived_shared_db_credentials_reused_indefinitely_def if {
    count(long_lived_shared_db_credentials_reused_indefinitely) > 0
}

_over_privileged_db_account_turns_small_bug_into_database_wide_breach_def := {
    "name": "Over-privileged DB account turns small bug into database-wide breach",
    "description": "The app principal on this flow holds SUPERUSER / GRANT ALL / db_owner. Any application-side bug (SSRF, path traversal, leaked token, minor SQLi) that lets an attacker run one DB call now lets them run any DB call \u2014 dump every table, create a backdoor role, disable RLS.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "Valid Accounts \u2014 a legitimately-authenticated but over-privileged application principal (SUPERUSER / GRANT ALL / db_owner) is the canonical Valid Accounts abuse on the data tier: one compromised credential or one app-side bug becomes database-wide read/write because the account's authorisation envelope is unbounded."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

over_privileged_db_account_turns_small_bug_into_database_wide_breach[_over_privileged_db_account_turns_small_bug_into_database_wide_breach_def] if {
    not input.least_privilege_db_account
}

exposures contains _over_privileged_db_account_turns_small_bug_into_database_wide_breach_def if {
    count(over_privileged_db_account_turns_small_bug_into_database_wide_breach) > 0
}

_mass_data_egress_through_legitimate_flow_no_limit_no_quota_def := {
    "name": "Mass-data egress through legitimate flow (no LIMIT / no quota)",
    "description": "No row/byte cap is enforced on result sets and no per-principal volume anomaly detection watches this flow. A compromised app instance, leaked credential, or insider issues SELECT * over the customer table and the entire dataset flows out as a single 'normal' query response.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

mass_data_egress_through_legitimate_flow_no_limit_no_quota[_mass_data_egress_through_legitimate_flow_no_limit_no_quota_def] if {
    not input.bulk_read_volume_anomaly_alerted
}

mass_data_egress_through_legitimate_flow_no_limit_no_quota[_mass_data_egress_through_legitimate_flow_no_limit_no_quota_def] if {
    not input.bulk_export_monitored_and_alerted
}

exposures contains _mass_data_egress_through_legitimate_flow_no_limit_no_quota_def if {
    count(mass_data_egress_through_legitimate_flow_no_limit_no_quota) > 0
}

_pii_leakage_via_query_audit_logs_def := {
    "name": "PII leakage via query / audit logs",
    "description": "Query or audit logging mirrors raw bind values into the log store (pgaudit.log_parameter=on, PostgreSQL's log_statement, log_min_duration_statement or error log, MySQL/MongoDB audit logs, Elasticsearch slow logs, Redis MONITOR/slowlog, or an application driver/ORM logging full bind values at DEBUG), copying raw PII (emails, card numbers, SSNs) and secrets from the datastore into logs. A breach of the log store then exposes the same PII the datastore protects but without its access controls.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1654",
            "attributes": {
                "justification": "Where personal data gets into the query or audit logs, an adversary who can read them finds it there, without the datastore's access controls (Log Enumeration, T1654)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "Where secrets that queries carry get into the logs unmasked, whoever reads the logs can take them (Unsecured Credentials, T1552)."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

pii_leakage_via_query_audit_logs[_pii_leakage_via_query_audit_logs_def] if {
    not input.pii_excluded_from_logs
}

pii_leakage_via_query_audit_logs[_pii_leakage_via_query_audit_logs_def] if {
    not input.secrets_masked_in_logs
}

exposures contains _pii_leakage_via_query_audit_logs_def if {
    count(pii_leakage_via_query_audit_logs) > 0
}

_publicly_reachable_db_listener_scanned_and_brute_forced_def := {
    "name": "Publicly reachable DB listener scanned and brute-forced",
    "description": "The DB security-group / firewall is open to 0.0.0.0/0 on the DB port (5432/3306/1433), or listen_addresses is bound to all interfaces. Mass internet scanners discover it within hours and credential-stuff against any known or leaked role, turning a private flow into an internet-facing one.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110",
            "attributes": {
                "justification": "Brute Force \u2014 once the listener is internet-reachable, mass scanners credential-stuff and password-spray any known or leaked role (Redis requirepass, MongoDB SCRAM, Cassandra/Neo4j roles, SQL logins); the public exposure turns the datastore's own authentication into a directly brute-forceable surface."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

publicly_reachable_db_listener_scanned_and_brute_forced[_publicly_reachable_db_listener_scanned_and_brute_forced_def] if {
    input.data_store_publicly_routable == true
}

publicly_reachable_db_listener_scanned_and_brute_forced[_publicly_reachable_db_listener_scanned_and_brute_forced_def] if {
    not input.data_tier_ingress_scoped_per_workload_identity
}

exposures contains _publicly_reachable_db_listener_scanned_and_brute_forced_def if {
    count(publicly_reachable_db_listener_scanned_and_brute_forced) > 0
}
