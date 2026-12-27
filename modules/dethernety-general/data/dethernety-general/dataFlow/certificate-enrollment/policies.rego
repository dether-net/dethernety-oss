package _dt_built_in.exposures.certificate_enrollment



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

_spoofable_acme_domain_control_validation_def := {
    "name": "Spoofable ACME domain-control validation",
    "description": "The CA validates http-01/dns-01 domain control from a single vantage point, so a localized BGP route hijack or DNS-path interception lets an attacker host the challenge token / forge the TXT record and obtain a valid cert for a domain they do not control. Multi-Perspective Issuance Corroboration (SC-067) plus CAA validationmethods binding are the defenses.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1588.004",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

spoofable_acme_domain_control_validation[_spoofable_acme_domain_control_validation_def] if {
    not input.acme_multi_perspective_validation_enabled
    not input.caa_method_binding_enforced
    not input.dnssec_validated_for_dns_challenge
}

exposures contains _spoofable_acme_domain_control_validation_def if {
    count(spoofable_acme_domain_control_validation) > 0
}

_weak_enrollment_authentication_open_issuance_oracle_def := {
    "name": "Weak enrollment authentication / open issuance oracle",
    "description": "An ACME provisioner without required External Account Binding (EAB), an EST endpoint missing mTLS/Basic-over-TLS client auth, or SCEP with a static shared challenge-password lets any party that reaches the endpoint create accounts and mint certs \u2014 turning the enrollment flow into an unauthenticated issuance oracle.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1649",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

weak_enrollment_authentication_open_issuance_oracle[_weak_enrollment_authentication_open_issuance_oracle_def] if {
    not input.enrollment_client_authentication_required
}

weak_enrollment_authentication_open_issuance_oracle[_weak_enrollment_authentication_open_issuance_oracle_def] if {
    not input.acme_external_account_binding_required
}

weak_enrollment_authentication_open_issuance_oracle[_weak_enrollment_authentication_open_issuance_oracle_def] if {
    not input.est_mutual_tls_client_auth_required
}

weak_enrollment_authentication_open_issuance_oracle[_weak_enrollment_authentication_open_issuance_oracle_def] if {
    input.scep_static_challenge_password_in_use == true
}

exposures contains _weak_enrollment_authentication_open_issuance_oracle_def if {
    count(weak_enrollment_authentication_open_issuance_oracle) > 0
}

_requester_supplied_san_subject_honored_at_issuance_def := {
    "name": "Requester-supplied SAN/Subject honored at issuance",
    "description": "ESC1 analogue: the CA honors the requester's CSR Subject/SAN without constraining it to the authorized identity (step-ca X5C/JWK 'any Subject' default, cloud disableCustomSANs off, no template/name policy), letting a low-privilege enrollee mint a cert impersonating any host or user.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1649",
            "attributes": {
                "justification": "Steal or Forge Authentication Certificates: an unconstrained CA that honors requester-supplied Subject/SAN lets a low-privilege enrollee forge a certificate impersonating an arbitrary host or user (the AD-CS ESC1 pattern generalized to step-ca X5C/JWK and EJBCA Subject-DN override)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

requester_supplied_san_subject_honored_at_issuance[_requester_supplied_san_subject_honored_at_issuance_def] if {
    not input.enrollee_supplies_subject_disabled
}

requester_supplied_san_subject_honored_at_issuance[_requester_supplied_san_subject_honored_at_issuance_def] if {
    input.custom_sans_allowed_unconstrained == true
}

requester_supplied_san_subject_honored_at_issuance[_requester_supplied_san_subject_honored_at_issuance_def] if {
    not input.issuance_template_or_name_policy_enforced
}

exposures contains _requester_supplied_san_subject_honored_at_issuance_def if {
    count(requester_supplied_san_subject_honored_at_issuance) > 0
}

_issued_private_key_exposed_in_transit_def := {
    "name": "Issued private key exposed in transit",
    "description": "Server-side key generation with PKCS#12 delivery puts the issued private key on the wire and in CA memory; combined with weak SCEP encryptionAlgorithmIdentifier (default 0 = DES-CBC), the key is exposed to MITM and CA compromise rather than staying client-side as only the CSR (public key) should traverse the channel.",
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
                "justification": "Server-side key generation with PKCS#12 delivery, combined with weak SCEP DES-CBC protection, puts the newly issued private key on the wire, where passive capture recovers that authentication material (Network Sniffing, T1040)."
            }
        }
    ],
    "attack_vector": "ADJACENT"
}

issued_private_key_exposed_in_transit[_issued_private_key_exposed_in_transit_def] if {
    input.private_key_delivered_in_transit == true
}

issued_private_key_exposed_in_transit[_issued_private_key_exposed_in_transit_def] if {
    not input.client_side_key_generation
}

issued_private_key_exposed_in_transit[_issued_private_key_exposed_in_transit_def] if {
    input.scep_payload_encryption_algorithm in ["des_cbc", "3des_cbc"]
}

exposures contains _issued_private_key_exposed_in_transit_def if {
    count(issued_private_key_exposed_in_transit) > 0
}

_provisioner_enrollment_token_compromise_def := {
    "name": "Provisioner / enrollment-token compromise",
    "description": "Theft of a JWK/OIDC/X5C provisioner signing key or a long-lived, reusable bearer enrollment token lets an attacker mint trusted certificates at will, fully bypassing challenge validation. Tokens must be short-lived, single-use, and bound to SAN/CN + root fingerprint.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1649",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

provisioner_enrollment_token_compromise[_provisioner_enrollment_token_compromise_def] if {
    not input.enrollment_tokens_short_lived_single_use
}

provisioner_enrollment_token_compromise[_provisioner_enrollment_token_compromise_def] if {
    not input.enrollment_token_bound_to_identity
}

provisioner_enrollment_token_compromise[_provisioner_enrollment_token_compromise_def] if {
    not input.provisioner_signing_key_protected
}

provisioner_enrollment_token_compromise[_provisioner_enrollment_token_compromise_def] if {
    not input.oidc_id_token_claims_validated
}

exposures contains _provisioner_enrollment_token_compromise_def if {
    count(provisioner_enrollment_token_compromise) > 0
}

_unbounded_validity_missing_revocation_def := {
    "name": "Unbounded validity + missing revocation",
    "description": "Unbounded or multi-year certificate lifetimes from an automated enrollment flow, combined with no OCSP/CRL path, mean a single mis-issuance or compromised key stays trusted for years with no recall \u2014 short maxTLSCertDuration and a revocation path bound the blast radius.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1649",
            "attributes": {
                "justification": "Steal or Forge Authentication Certificates: an enrollment flow that mints long-lived certs with no revocation path lets a forged/mis-issued or key-compromised certificate remain a trusted, unrecallable authentication credential for years."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

unbounded_validity_missing_revocation[_unbounded_validity_missing_revocation_def] if {
    input.max_leaf_validity_days > 397
    not input.crl_or_ocsp_configured
}

exposures contains _unbounded_validity_missing_revocation_def if {
    count(unbounded_validity_missing_revocation) > 0
}

_unmonitored_unthrottled_issuance_def := {
    "name": "Unmonitored / unthrottled issuance",
    "description": "No per-account/per-IP issuance rate limiting lets a compromised credential or buggy client flood the CA (resource exhaustion) and mass-mint certs, while absent immutable issuance audit logging (provisioner, principal, requested vs issued SAN, serial, validity) leaves mis-issuance and provisioner abuse undetectable and unattributable.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499",
            "attributes": {
                "justification": "Where the issuance of certificates has no limit, somebody with a stolen credential floods the certificate authority with requests until its resources are used up (Endpoint Denial of Service, T1499)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

unmonitored_unthrottled_issuance[_unmonitored_unthrottled_issuance_def] if {
    not input.issuance_rate_limiting_enabled
}

unmonitored_unthrottled_issuance[_unmonitored_unthrottled_issuance_def] if {
    not input.issuance_audit_logging_enabled
}

unmonitored_unthrottled_issuance[_unmonitored_unthrottled_issuance_def] if {
    not input.audit_logs_forwarded_to_siem
}

exposures contains _unmonitored_unthrottled_issuance_def if {
    count(unmonitored_unthrottled_issuance) > 0
}
