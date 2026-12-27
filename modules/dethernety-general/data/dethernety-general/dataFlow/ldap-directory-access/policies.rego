package _dt_built_in.exposures.ldap_directory_access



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

_anonymous_unauthenticated_bind_directory_disclosure_def := {
    "name": "Anonymous / unauthenticated bind directory disclosure",
    "description": "The flow asserts that crossing into the directory establishes an authenticated identity, but if anonymous bind is permitted (or anonymous reads are answered because 'require authc' is absent) an unauthenticated network client enumerates the entire DIT \u2014 users, groups, emails, sometimes hashes. RFC 4513 \u00a75.1.2 unauthenticated bind (real DN + zero-length password) silently authenticates as the named DN on lax servers/clients, a direct authentication bypass.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1087",
            "attributes": {
                "justification": "Anonymous/unauthenticated bind lets an attacker enumerate the directory (users, groups, emails) \u2014 Account Discovery."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

anonymous_unauthenticated_bind_directory_disclosure[_anonymous_unauthenticated_bind_directory_disclosure_def] if {
    not input.anonymous_bind_disabled
}

anonymous_unauthenticated_bind_directory_disclosure[_anonymous_unauthenticated_bind_directory_disclosure_def] if {
    not input.directory_access_requires_authentication
}

anonymous_unauthenticated_bind_directory_disclosure[_anonymous_unauthenticated_bind_directory_disclosure_def] if {
    not input.unauthenticated_empty_password_bind_rejected
}

exposures contains _anonymous_unauthenticated_bind_directory_disclosure_def if {
    count(anonymous_unauthenticated_bind_directory_disclosure) > 0
}

_ldap_injection_via_unescaped_search_filters_dns_def := {
    "name": "LDAP injection via unescaped search filters / DNs",
    "description": "User input concatenated into a search filter or DN without RFC 4515/4514 escaping lets an attacker inject filter metachars (uid=*, )(uid=*) to bypass authentication or broaden the filter into full-tree disclosure. This is an application-side property of the flow; mitigated by parameterized filter templates or filter/DN encoders.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1210",
            "attributes": {
                "justification": "An adversary can inject filter characters into unescaped input on the directory lookup to bypass authentication and get unauthorized access."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1087.002",
            "attributes": {
                "justification": "An adversary can inject a wildcard such as uid=* into an unescaped LDAP filter and get the directory to list its users and other entries."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

ldap_injection_via_unescaped_search_filters_dns[_ldap_injection_via_unescaped_search_filters_dns_def] if {
    not input.ldap_search_filter_input_escaped
}

ldap_injection_via_unescaped_search_filters_dns[_ldap_injection_via_unescaped_search_filters_dns_def] if {
    not input.parameterized_filter_templates_used
}

ldap_injection_via_unescaped_search_filters_dns[_ldap_injection_via_unescaped_search_filters_dns_def] if {
    not input.dn_input_escaped
}

exposures contains _ldap_injection_via_unescaped_search_filters_dns_def if {
    count(ldap_injection_via_unescaped_search_filters_dns) > 0
}

_over_permissive_directory_acl_userpassword_hash_disclosure_def := {
    "name": "Over-permissive directory ACL / userPassword hash disclosure",
    "description": "A catch-all 'access to * by * read' or a missing dedicated userPassword rule exposes the whole DIT \u2014 and password hashes \u2014 to anonymous or low-privilege clients for reconnaissance and offline cracking. ACLs must scope read to required principals, terminate in 'by * none', and gate userPassword to 'self =xw / anonymous auth'.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.7,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

over_permissive_directory_acl_userpassword_hash_disclosure[_over_permissive_directory_acl_userpassword_hash_disclosure_def] if {
    not input.directory_acl_least_privilege
}

over_permissive_directory_acl_userpassword_hash_disclosure[_over_permissive_directory_acl_userpassword_hash_disclosure_def] if {
    not input.userpassword_attribute_read_restricted
}

over_permissive_directory_acl_userpassword_hash_disclosure[_over_permissive_directory_acl_userpassword_hash_disclosure_def] if {
    not input.whole_tree_anonymous_read_disabled
}

exposures contains _over_permissive_directory_acl_userpassword_hash_disclosure_def if {
    count(over_permissive_directory_acl_userpassword_hash_disclosure) > 0
}

_privileged_bind_dn_credential_in_app_config_def := {
    "name": "Privileged bind-DN credential in app config",
    "description": "A service bind-DN password stored plaintext in application config/env is a high-value secret; leaking it grants the app's (often broad) directory privileges. An over-privileged bind account widens the blast radius of any theft. Mitigated by a secret store, a least-privileged read-only bind account, rotation, or SASL/cert bind.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {
                "justification": "Plaintext bind-DN password in application config/env is a credential stored in a file, retrievable by an attacker with local/config access."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "A leaked privileged bind-DN credential is used as a valid directory account, granting the app's (often broad) LDAP privileges."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

privileged_bind_dn_credential_in_app_config[_privileged_bind_dn_credential_in_app_config_def] if {
    input.bind_dn_credentials_stored_plaintext_in_config == true
}

privileged_bind_dn_credential_in_app_config[_privileged_bind_dn_credential_in_app_config_def] if {
    not input.bind_dn_credentials_externalized
}

privileged_bind_dn_credential_in_app_config[_privileged_bind_dn_credential_in_app_config_def] if {
    not input.bind_account_least_privilege_readonly
}

exposures contains _privileged_bind_dn_credential_in_app_config_def if {
    count(privileged_bind_dn_credential_in_app_config) > 0
}

_missing_lockout_unbounded_search_brute_force_resource_exhaustion_def := {
    "name": "Missing lockout / unbounded search (brute-force & resource exhaustion)",
    "description": "Without ppolicy lockout (pwdLockout/pwdMaxFailure) the bind endpoint allows unlimited credential brute-force and password spray; without bounded olcSizeLimit/olcTimeLimit/olcLimits a single client can exhaust server resources or mass-exfiltrate the entire DIT in one query. Both are availability attestations of the flow.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

missing_lockout_unbounded_search_brute_force_resource_exhaustion[_missing_lockout_unbounded_search_brute_force_resource_exhaustion_def] if {
    not input.account_lockout_policy_enabled
}

missing_lockout_unbounded_search_brute_force_resource_exhaustion[_missing_lockout_unbounded_search_brute_force_resource_exhaustion_def] if {
    not input.search_size_and_time_limits_bounded
}

exposures contains _missing_lockout_unbounded_search_brute_force_resource_exhaustion_def if {
    count(missing_lockout_unbounded_search_brute_force_resource_exhaustion) > 0
}
