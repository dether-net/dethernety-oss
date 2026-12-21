package _dt_built_in.exposures.deployment_update_flow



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

_unsigned_unverified_artifact_admitted_slsa_bypass_def := {
    "name": "Unsigned/unverified artifact admitted (SLSA bypass)",
    "description": "The deploying environment pulls an image by tag without verifying a SLSA provenance attestation or cosign signature against a pinned builder identity, allowing a tampered or substituted artifact to land in production. Mitigated by mandatory admission-side cosign verify-attestation with pinned issuer/identity and digest-pinned subject matching.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1195.002",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

unsigned_unverified_artifact_admitted_slsa_bypass[_unsigned_unverified_artifact_admitted_slsa_bypass_def] if {
    not input.artifact_supply_chain_signed_provenance_verified
}

exposures contains _unsigned_unverified_artifact_admitted_slsa_bypass_def if {
    count(unsigned_unverified_artifact_admitted_slsa_bypass) > 0
}

_unsigned_commits_reach_deploy_branch_def := {
    "name": "Unsigned commits reach deploy branch",
    "description": "Commits on the deploy ref are not cryptographically signed and the branch ruleset does not enforce required_signatures, so an attacker with push access (or a stolen PAT) can introduce unattributable changes that ride the channel into production. Mitigated by gitsign/GPG-signed commits plus a required_signatures branch rule on the deploy ref.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1195.002",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

unsigned_commits_reach_deploy_branch[_unsigned_commits_reach_deploy_branch_def] if {
    not input.commits_signed
}

unsigned_commits_reach_deploy_branch[_unsigned_commits_reach_deploy_branch_def] if {
    not input.required_signatures_enforced_on_deploy_ref
}

exposures contains _unsigned_commits_reach_deploy_branch_def if {
    count(unsigned_commits_reach_deploy_branch) > 0
}

_shared_long_lived_ci_key_compromises_all_environments_def := {
    "name": "Shared long-lived CI key compromises all environments",
    "description": "CI authenticates to every target environment with a single static cloud credential rather than per-environment OIDC workload-identity-federation; a leaked or exfiltrated token collapses blast-radius to one key and gives the attacker deploy rights everywhere. Mitigated by federating short-lived OIDC tokens with trust pinned on repo/ref/environment subject claims.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078"
        }
    ],
    "attack_vector": "NETWORK"
}

shared_long_lived_ci_key_compromises_all_environments[_shared_long_lived_ci_key_compromises_all_environments_def] if {
    not input.cicd_pipeline_identity_per_environment_no_long_lived_keys
}

exposures contains _shared_long_lived_ci_key_compromises_all_environments_def if {
    count(shared_long_lived_ci_key_compromises_all_environments) > 0
}

_deploy_triggered_from_unprotected_branch_fork_def := {
    "name": "Deploy triggered from unprotected branch / fork",
    "description": "The deploy workflow fires on push to any branch with no environment protection rule restricting to protected branches and required reviewers, so an attacker who lands a feature branch or PR can ship malicious code straight to prod. Mitigated by GitHub environment deployment_branch_policy.protected_branches=true with required reviewers and a deploy-ref ruleset.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1677",
            "attributes": {
                "justification": "A deploy workflow that fires on a push to any branch, with no environment protection rule, lets an adversary with branch or fork access modify the pipeline definition and run it against production (Poisoned Pipeline Execution, T1677)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

deploy_triggered_from_unprotected_branch_fork[_deploy_triggered_from_unprotected_branch_fork_def] if {
    not input.deploy_ref_protected_branch_only
}

deploy_triggered_from_unprotected_branch_fork[_deploy_triggered_from_unprotected_branch_fork_def] if {
    not input.deploy_required_reviewers_configured
}

exposures contains _deploy_triggered_from_unprotected_branch_fork_def if {
    count(deploy_triggered_from_unprotected_branch_fork) > 0
}

_secrets_baked_into_artifact_instead_of_runtime_injected_def := {
    "name": "Secrets baked into artifact instead of runtime-injected",
    "description": "Credentials embedded in source, Dockerfile, or ConfigMap ride the channel into every environment and are exposed to anyone who pulls the image \u2014 the channel propagates the leak rather than containing it. Mitigated by deploy-time secret scanning (gitleaks/trufflehog/trivy) plus runtime-only injection from Vault/CSI/External-Secrets.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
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

secrets_baked_into_artifact_instead_of_runtime_injected[_secrets_baked_into_artifact_instead_of_runtime_injected_def] if {
    not input.secrets_injected_at_runtime_not_baked_in
}

secrets_baked_into_artifact_instead_of_runtime_injected[_secrets_baked_into_artifact_instead_of_runtime_injected_def] if {
    not input.secret_scanning_enabled
}

exposures contains _secrets_baked_into_artifact_instead_of_runtime_injected_def if {
    count(secrets_baked_into_artifact_instead_of_runtime_injected) > 0
}

_mutable_tag_swap_after_verification_no_digest_pinning_def := {
    "name": "Mutable tag swap after verification (no digest pinning)",
    "description": "Manifests reference artifacts by mutable tag (`:latest`, `:prod`) rather than immutable `@sha256:` digest; policy verifies the tag at admission but the registry can later repoint that tag to a malicious digest that restarting pods will pull. Mitigated by digest-pinning every image reference so what was verified is exactly what runs.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1525",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1195.002",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

mutable_tag_swap_after_verification_no_digest_pinning[_mutable_tag_swap_after_verification_no_digest_pinning_def] if {
    not input.artifact_references_immutable_digest_pinned
}

exposures contains _mutable_tag_swap_after_verification_no_digest_pinning_def if {
    count(mutable_tag_swap_after_verification_no_digest_pinning) > 0
}

_no_central_audit_of_deploy_events_def := {
    "name": "No central audit of deploy events",
    "description": "Deploy events (actor, artifact digest, target env, signature-verification outcome) are not streamed to an out-of-account, tamper-evident SIEM, so post-incident attribution is guesswork and a compromised cluster admin can clear local logs. Mitigated by Kubernetes/cloud audit logs forwarded to immutable retention with the deploying account holding no delete rights.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1685",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1070",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

no_central_audit_of_deploy_events[_no_central_audit_of_deploy_events_def] if {
    not input.centralized_log_aggregation
}

no_central_audit_of_deploy_events[_no_central_audit_of_deploy_events_def] if {
    not input.audit_log_tamper_evident
}

exposures contains _no_central_audit_of_deploy_events_def if {
    count(no_central_audit_of_deploy_events) > 0
}

_out_of_band_drift_in_running_config_undetected_def := {
    "name": "Out-of-band drift in running config undetected",
    "description": "Direct kubectl/console changes in production bypass the audited flow and persist because there is no continuous reconciliation against the declared source-of-truth (GitOps, IaC) \u2014 the channel hides tampering done outside it. Mitigated by Argo CD/Flux self-heal reconciliation with drift alerts wired to SIEM.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.8,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

out_of_band_drift_in_running_config_undetected[_out_of_band_drift_in_running_config_undetected_def] if {
    not input.drift_detection_enabled
}

out_of_band_drift_in_running_config_undetected[_out_of_band_drift_in_running_config_undetected_def] if {
    not input.running_config_matches_baseline
}

exposures contains _out_of_band_drift_in_running_config_undetected_def if {
    count(out_of_band_drift_in_running_config_undetected) > 0
}
