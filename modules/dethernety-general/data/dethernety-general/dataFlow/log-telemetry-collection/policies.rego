package _dt_built_in.exposures.log_telemetry_collection



_connection_cleartext_def := {
    "name": "Cleartext connection",
    "description": "The connection carries its data without encryption: anyone on the network path can read it and change it.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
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
    "attack_vector": "NETWORK",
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
    "criticality": "medium",
    "score": 6.5,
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
    "attack_vector": "NETWORK",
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
    "criticality": "medium",
    "score": 6.5,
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
    "attack_vector": "NETWORK",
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
    "attack_vector": "NETWORK",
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
    "score": 7.4,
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
    "attack_vector": "NETWORK",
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
    "attack_vector": "NETWORK",
    "question_key": "key_exchange"
}

connection_static_key_exchange[_connection_static_key_exchange_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.key_exchange == "classical_static"
}

exposures contains _connection_static_key_exchange_def if {
    count(connection_static_key_exchange) > 0
}

_connection_caller_not_authenticated_def := {
    "name": "Caller not authenticated by the connection",
    "description": "The server does not require a certificate from the caller, so any service that can reach it can connect as a peer.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565",
            "attributes": {
                "justification": "Without a client certificate an adversary can join the connection as a peer and inject or alter the data it carries (Data Manipulation, T1565)."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "mutual_tls"
}

connection_caller_not_authenticated[_connection_caller_not_authenticated_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.mutual_tls in ["no", "optional"]
}

exposures contains _connection_caller_not_authenticated_def if {
    count(connection_caller_not_authenticated) > 0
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

_connection_answers_not_recorded_order := ["Encryption in transit", "Minimum version", "Key exchange", "Server certificate", "Ciphers", "Mutual TLS"]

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

connection_answers_not_recorded contains "Mutual TLS" if {
    input.encryption_in_transit in ["optional", "required"]
    not object.get(input, "mutual_tls", null) in ["required", "optional", "no"]
}

exposures contains connection_answers_not_recorded_finding if {
    count(connection_answers_not_recorded) > 0
    connection_answers_not_recorded_missing := [connection_answers_not_recorded_label | connection_answers_not_recorded_label := _connection_answers_not_recorded_order[_]; connection_answers_not_recorded[connection_answers_not_recorded_label]]
    connection_answers_not_recorded_finding := object.union(_connection_answers_not_recorded_def, {"description": sprintf("%s Missing: %s.", [_connection_answers_not_recorded_def.description, concat(", ", connection_answers_not_recorded_missing)])})
}

_mitm_modification_of_events_in_transit_def := {
    "name": "MITM modification of events in transit",
    "description": "Events carry no per-event or per-batch integrity protection verified at the SIEM, so an attacker who reaches them on the path (at a relay, a queue, or a hop where the transport encryption ends) rewrites, drops, or injects events to hide a campaign undetected \u2014 the RFC 5425 'modification' threat and a direct enabler of ATT&CK T1565.002 transmitted-data manipulation.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565.002",
            "attributes": {
                "justification": "Transmitted Data Manipulation \u2014 the direct ATT&CK mapping for an on-path rewrite of events in transit."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Adversary-in-the-Middle \u2014 the umbrella technique establishing the on-path position required to modify events."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

mitm_modification_of_events_in_transit[_mitm_modification_of_events_in_transit_def] if {
    not input.log_pipeline_integrity_protected
}

exposures contains _mitm_modification_of_events_in_transit_def if {
    count(mitm_modification_of_events_in_transit) > 0
}

_forwarder_masquerade_spoofed_log_source_def := {
    "name": "Forwarder masquerade / spoofed log source",
    "description": "Forwarders share a cluster-wide secret or static token instead of each presenting its own cryptographic identity, so an attacker or a compromised workload pushes fabricated events to poison the SIEM or impersonate another workload's logs, defeating non-repudiation (OWASP ASVS V7).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

forwarder_masquerade_spoofed_log_source[_forwarder_masquerade_spoofed_log_source_def] if {
    not input.identity_propagated_cryptographically
}

exposures contains _forwarder_masquerade_spoofed_log_source_def if {
    count(forwarder_masquerade_spoofed_log_source) > 0
}

_secrets_and_pii_leakage_into_log_bodies_cwe_532_def := {
    "name": "Secrets and PII leakage into log bodies (CWE-532)",
    "description": "Tokens, passwords, PAN, JWTs end up in event payloads because redaction is absent or only enforced at the central SIEM after exposure. Violates OWASP ASVS V7 and PCI DSS Req 3.4/10; enables T1552.001 credential-in-files harvesting from the log store.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

secrets_and_pii_leakage_into_log_bodies_cwe_532[_secrets_and_pii_leakage_into_log_bodies_cwe_532_def] if {
    not input.secrets_masked_in_logs
}

secrets_and_pii_leakage_into_log_bodies_cwe_532[_secrets_and_pii_leakage_into_log_bodies_cwe_532_def] if {
    not input.pii_excluded_from_logs
}

exposures contains _secrets_and_pii_leakage_into_log_bodies_cwe_532_def if {
    count(secrets_and_pii_leakage_into_log_bodies_cwe_532) > 0
}

_indicator_removal_at_destination_mutable_log_archive_def := {
    "name": "Indicator removal at destination \u2014 mutable log archive",
    "description": "Without WORM / S3 Object Lock / append-only indices, a compromised admin or attacker silently deletes or rewrites history (ATT&CK T1070), defeating forensics. NIST AU-9 requires audit information be protected from unauthorized modification.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1070",
            "attributes": {
                "justification": "Indicator Removal \u2014 without WORM / Object Lock / append-only storage at the log archive, an adversary with admin access deletes or rewrites event history to defeat forensics; this attestation directly counters T1070's destination-side variants."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

indicator_removal_at_destination_mutable_log_archive[_indicator_removal_at_destination_mutable_log_archive_def] if {
    not input.audit_log_tamper_evident
}

exposures contains _indicator_removal_at_destination_mutable_log_archive_def if {
    count(indicator_removal_at_destination_mutable_log_archive) > 0
}

_silent_collection_failure_no_dead_man_switch_alarm_def := {
    "name": "Silent collection failure \u2014 no dead-man-switch alarm",
    "description": "Adversary disables the local forwarder or chokes the pipeline; without alerting on source silence / ingest-rate drop, the SIEM goes blind without anyone noticing. NIST AU-5 requires response to audit-processing failures.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1685",
            "attributes": {
                "justification": "An adversary switches off the local forwarder or chokes the pipeline, and nobody is told that the source has gone silent (Disable or Modify Tools, T1685)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

silent_collection_failure_no_dead_man_switch_alarm[_silent_collection_failure_no_dead_man_switch_alarm_def] if {
    not input.logging_failure_alerting_enabled
}

exposures contains _silent_collection_failure_no_dead_man_switch_alarm_def if {
    count(silent_collection_failure_no_dead_man_switch_alarm) > 0
}

_backdated_clock_skewed_events_break_correlation_def := {
    "name": "Backdated / clock-skewed events break correlation",
    "description": "Without UTC timestamps and bounded NTP-synced clock skew, an attacker backdates evasion-window events or shifts timelines so cross-source correlation fails. NIST SP 800-92 \u00a74.4 mandates time sync.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1070",
            "attributes": {
                "justification": "An adversary backdates events or shifts their times, so the records no longer show what happened when (Indicator Removal, T1070)."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

backdated_clock_skewed_events_break_correlation[_backdated_clock_skewed_events_break_correlation_def] if {
    not input.clocks_synced_to_trusted_time_source
}

backdated_clock_skewed_events_break_correlation[_backdated_clock_skewed_events_break_correlation_def] if {
    not input.timestamps_in_utc
}

exposures contains _backdated_clock_skewed_events_break_correlation_def if {
    count(backdated_clock_skewed_events_break_correlation) > 0
}

_telemetry_flood_dos_of_siem_ingest_def := {
    "name": "Telemetry flood \u2014 DoS of SIEM ingest",
    "description": "A compromised or noisy source emits at unbounded rate; absent rate limits, bounded queues, and backpressure (OpenTelemetry memory_limiter / sending_queue), the SIEM drops other tenants' signal or crashes \u2014 an availability attack that doubles as evasion cover.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499.002",
            "attributes": {
                "justification": "A compromised source can send telemetry at an unbounded rate until SIEM ingest drops other signals or crashes, because nothing protects it against overflow."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

telemetry_flood_dos_of_siem_ingest[_telemetry_flood_dos_of_siem_ingest_def] if {
    not input.log_flood_overflow_protection
}

exposures contains _telemetry_flood_dos_of_siem_ingest_def if {
    count(telemetry_flood_dos_of_siem_ingest) > 0
}
