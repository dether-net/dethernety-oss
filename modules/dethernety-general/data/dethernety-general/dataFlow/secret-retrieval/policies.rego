package _dt_built_in.exposures.secret_retrieval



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

_secret_zero_leak_static_approle_secret_id_def := {
    "name": "Secret-zero leak (static AppRole secret_id)",
    "description": "The flow bootstraps trust with a static, long-lived AppRole secret_id staged in plaintext config / env var / image layer / CI variable instead of platform identity (Kubernetes ServiceAccount JWT, cloud IAM) or a response-wrapped single-use secret_id. An attacker who reads the staged secret_id logs in as the workload and retrieves every secret the role permits.",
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
                "justification": "A static AppRole secret_id staged in plaintext config/env/image-layer/CI-variable is unsecured credential material in files \u2014 an attacker reading the staged secret_id obtains the workload's bootstrap credential."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "With the leaked static secret_id the attacker authenticates as the legitimate workload (valid account) to the secrets manager and retrieves every secret the role's policy permits."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

secret_zero_leak_static_approle_secret_id[_secret_zero_leak_static_approle_secret_id_def] if {
    not input.client_auth_uses_platform_identity
    input.static_approle_secret_id_in_config == true
}

secret_zero_leak_static_approle_secret_id[_secret_zero_leak_static_approle_secret_id_def] if {
    not input.client_auth_uses_platform_identity
    not input.secret_id_response_wrapped
}

exposures contains _secret_zero_leak_static_approle_secret_id_def if {
    count(secret_zero_leak_static_approle_secret_id) > 0
}

_long_lived_over_broad_token_def := {
    "name": "Long-lived / over-broad token",
    "description": "The login token lives too long (more than 240 minutes, or nobody knows its maximum) and/or carries an over-broad ACL policy (wildcard mounts like secret/*, any sys/ grant, sudo, or the root policy). A single leaked token becomes indefinite, wide-blast-radius access to many secrets rather than time-boxed read on one path.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {
                "justification": "A non-expiring token with wildcard mounts, sys/ or root policy is a bearer credential that an adversary who obtains it replays against the secrets API to read secrets indefinitely (Application Access Token, T1550.001)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

long_lived_over_broad_token[_long_lived_over_broad_token_def] if {
    not input.token_ttl_bounded_short
}

long_lived_over_broad_token[_long_lived_over_broad_token_def] if {
    input.token_max_ttl_minutes > 240
}

long_lived_over_broad_token[_long_lived_over_broad_token_def] if {
    input.token_max_ttl_minutes == 0
}

long_lived_over_broad_token[_long_lived_over_broad_token_def] if {
    input.token_policy_over_broad == true
}

exposures contains _long_lived_over_broad_token_def if {
    count(long_lived_over_broad_token) > 0
}

_no_revocation_on_teardown_def := {
    "name": "No revocation on teardown",
    "description": "Tokens and dynamic-secret leases are never explicitly revoked at logout/teardown, so leaked or decommissioned-workload credentials stay usable until natural TTL expiry \u2014 or forever when TTL is unbounded. For dynamic engines the upstream credential is never deleted.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

no_revocation_on_teardown[_no_revocation_on_teardown_def] if {
    not input.lease_revocation_on_teardown
}

no_revocation_on_teardown[_no_revocation_on_teardown_def] if {
    not input.token_revoked_on_logout
}

no_revocation_on_teardown[_no_revocation_on_teardown_def] if {
    not input.credential_lease_ttl_bounded
}

no_revocation_on_teardown[_no_revocation_on_teardown_def] if {
    not input.dynamic_secret_upstream_deleted_on_teardown
}

exposures contains _no_revocation_on_teardown_def if {
    count(no_revocation_on_teardown) > 0
}

_retrieved_secret_exposed_via_environment_variable_def := {
    "name": "Retrieved secret exposed via environment variable",
    "description": "The retrieved secret is injected as an env var rather than written to a tmpfs file (Vault Agent sidecar / CSI provider). Env-injected secrets are readable via /proc/<pid>/environ, leak into crash dumps and child processes, and are exposed across all replicas.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "A retrieved secret injected as an environment variable is exposed through /proc/<pid>/environ, crash dumps and child processes, where an adversary on the workload harvests it (Unsecured Credentials, T1552)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1003.007",
            "attributes": {
                "justification": "Secrets delivered as environment variables are readable from /proc/<pid>/environ, so an adversary on the host can walk per-process entries in the proc filesystem to collect them (Proc Filesystem, T1003.007)."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

retrieved_secret_exposed_via_environment_variable[_retrieved_secret_exposed_via_environment_variable_def] if {
    input.secret_injected_as_env_var == true
}

exposures contains _retrieved_secret_exposed_via_environment_variable_def if {
    count(retrieved_secret_exposed_via_environment_variable) > 0
}

_retrieved_secret_echoed_into_consumer_logs_def := {
    "name": "Retrieved secret echoed into consumer logs",
    "description": "The consuming application or CI job prints the retrieved secret/token to stdout, debug logs, stack traces, or unmasked build output, exposing a securely-retrieved secret to every downstream log sink and operator.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {}
        }
    ],
    "attack_vector": "LOCAL"
}

retrieved_secret_echoed_into_consumer_logs[_retrieved_secret_echoed_into_consumer_logs_def] if {
    not input.secret_not_logged_by_consumer
}

retrieved_secret_echoed_into_consumer_logs[_retrieved_secret_echoed_into_consumer_logs_def] if {
    not input.sensitive_data_masking_enabled
}

exposures contains _retrieved_secret_echoed_into_consumer_logs_def if {
    count(retrieved_secret_echoed_into_consumer_logs) > 0
}

_no_audit_device_unattributable_access_def := {
    "name": "No audit device \u2014 unattributable access",
    "description": "No Vault audit device (file/syslog) is enabled (the default on a fresh cluster), so secret reads are unlogged: a compromise of this flow cannot be detected, scoped, or attributed. Audit devices HMAC-hash sensitive values so attribution does not store cleartext secrets.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

no_audit_device_unattributable_access[_no_audit_device_unattributable_access_def] if {
    not input.secrets_manager_audit_device_enabled
}

no_audit_device_unattributable_access[_no_audit_device_unattributable_access_def] if {
    not input.audit_logs_forwarded_to_siem
}

exposures contains _no_audit_device_unattributable_access_def if {
    count(no_audit_device_unattributable_access) > 0
}

_static_long_lived_secret_instead_of_dynamic_def := {
    "name": "Static long-lived secret instead of dynamic",
    "description": "The flow reads a long-lived static KV secret shared across workloads with no lease and no rotation, where the secret type (database/PKI/cloud/transit) supports per-request leased dynamic credentials. Static secrets are non-attributable, never auto-expire, and broaden blast radius on any single leak.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

static_long_lived_secret_instead_of_dynamic[_static_long_lived_secret_instead_of_dynamic_def] if {
    input.secret_type_supports_dynamic_credentials == true
    not input.dynamic_secrets_preferred_over_static
}

static_long_lived_secret_instead_of_dynamic[_static_long_lived_secret_instead_of_dynamic_def] if {
    not input.static_secret_rotation_enabled
}

exposures contains _static_long_lived_secret_instead_of_dynamic_def if {
    count(static_long_lived_secret_instead_of_dynamic) > 0
}
