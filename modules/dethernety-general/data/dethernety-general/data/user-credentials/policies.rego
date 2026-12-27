package _dt_built_in.exposures.user_credentials



_stored_data_readable_through_holder_def := {
    "name": "Readable through the holder",
    "description": "This copy reads in clear to anyone who reads it through the holder: it is not encrypted, or only at storage level, which the holder removes when it reads the data, or it is held in memory only, or its key is weak or kept with the data.",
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
                "justification": "Anyone who reads the files or store the credentials are kept in, through the holder's normal access path, collects them in clear, since the copy is not encrypted, is encrypted only at storage level, which the holder removes when it reads, or has a key that is weak or kept with the data (Unsecured Credentials: Credentials In Files, T1552.001)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213.006",
            "attributes": {
                "justification": "An adversary who reaches the database holding the credentials queries them in clear, since nothing protects them below the database's own access (Data from Information Repositories: Databases, T1213.006)."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "dtx_general_encryption_at_rest"
}

stored_data_readable_through_holder[_stored_data_readable_through_holder_def] if {
    input.holding.general.encryption_at_rest in ["none", "storage", "memory_only"]
}

stored_data_readable_through_holder[_stored_data_readable_through_holder_def] if {
    input.holding.general.encryption_at_rest == "application"
    input.holding.general.key_protection == "weak"
}

stored_data_readable_through_holder[_stored_data_readable_through_holder_def] if {
    input.holding.general.encryption_at_rest == "application"
    input.holding.general.key_location == "with_data"
}

held_exposures contains _stored_data_readable_through_holder_def if {
    count(stored_data_readable_through_holder) > 0
}

_stored_data_stolen_media_def := {
    "name": "Readable from stolen media",
    "description": "This copy reads in clear from the holder's disks, snapshots or files once they are taken: it is not encrypted, or its encryption, at any level, has a weak key or a key kept with the data, which the same theft takes.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {
                "justification": "An adversary who takes the holder's disk, a snapshot of it or the files the credentials are kept in reads them, which an unencrypted copy, or one whose key is weak or kept with the data, leaves readable: the file and snapshot case of stolen media (Unsecured Credentials: Credentials In Files, T1552.001)."
            }
        }
    ],
    "attack_vector": "LOCAL",
    "question_key": "dtx_general_encryption_at_rest"
}

stored_data_stolen_media[_stored_data_stolen_media_def] if {
    input.holding.general.encryption_at_rest == "none"
}

stored_data_stolen_media[_stored_data_stolen_media_def] if {
    input.holding.general.encryption_at_rest in ["storage", "application"]
    input.holding.general.key_protection == "weak"
}

stored_data_stolen_media[_stored_data_stolen_media_def] if {
    input.holding.general.encryption_at_rest in ["storage", "application"]
    input.holding.general.key_location == "with_data"
}

held_exposures contains _stored_data_stolen_media_def if {
    count(stored_data_stolen_media) > 0
}

_stored_data_backups_def := {
    "name": "Backups not encrypted",
    "description": "The backups of this copy are not encrypted, and the copy itself is not encrypted or only at storage level: every backup is a readable copy wherever it goes.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {
                "justification": "Credentials in an unencrypted backup are collected from the backup files (Unsecured Credentials: Credentials In Files, T1552.001)."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "dtx_general_backup_encryption"
}

stored_data_backups[_stored_data_backups_def] if {
    input.holding.general.encryption_at_rest in ["none", "storage"]
    input.holding.general.backup_encryption == "none"
}

held_exposures contains _stored_data_backups_def if {
    count(stored_data_backups) > 0
}

_stored_data_answers_not_recorded_def := {
    "name": "Stored copy answers not recorded",
    "description": "Some answers about how this copy is stored are missing or unknown, so its protection is not assessed.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "low",
    "score": 2,
    "exploited_by": []
}

stored_data_answers_not_recorded[_stored_data_answers_not_recorded_def] if {
    input.holder.type in ["STORE", "BOUNDARY"]
    input.holding.general.encryption_at_rest in ["unrecorded", "unknown"]
}

stored_data_answers_not_recorded[_stored_data_answers_not_recorded_def] if {
    input.holder.type in ["STORE", "BOUNDARY"]
    input.holding.general.encryption_at_rest == "application"
    input.holding.general.key_protection in ["unrecorded", "unknown"]
}

stored_data_answers_not_recorded[_stored_data_answers_not_recorded_def] if {
    input.holder.type in ["STORE", "BOUNDARY"]
    input.holding.general.encryption_at_rest == "application"
    input.holding.general.key_location in ["unrecorded", "unknown"]
}

stored_data_answers_not_recorded[_stored_data_answers_not_recorded_def] if {
    input.holder.type in ["STORE", "BOUNDARY"]
    input.holding.general.encryption_at_rest in ["storage", "application"]
    input.holding.general.key_protection in ["unrecorded", "unknown"]
}

stored_data_answers_not_recorded[_stored_data_answers_not_recorded_def] if {
    input.holder.type in ["STORE", "BOUNDARY"]
    input.holding.general.encryption_at_rest in ["storage", "application"]
    input.holding.general.key_location in ["unrecorded", "unknown"]
}

stored_data_answers_not_recorded[_stored_data_answers_not_recorded_def] if {
    input.holder.type in ["STORE", "BOUNDARY"]
    input.holding.general.encryption_at_rest in ["none", "storage"]
    input.holding.general.backup_encryption in ["unrecorded", "unknown"]
}

held_exposures contains _stored_data_answers_not_recorded_def if {
    count(stored_data_answers_not_recorded) > 0
}

_plaintext_or_reversibly_encrypted_password_storage_def := {
    "name": "Plaintext or reversibly-encrypted password storage",
    "description": "Passwords stored in cleartext or under a reversible cipher, or stored in a way nobody has recorded, are directly usable the moment the credential store is disclosed, yielding instant mass account takeover with no cracking required. Passwords must be one-way hashed with an adaptive KDF (OWASP Password Storage).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "Passwords stored in cleartext or with a reversible cipher are insecurely stored credentials, so disclosure of the store gives an adversary usable passwords with no cracking required (Unsecured Credentials, T1552)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "Cleartext or reversibly encrypted passwords recovered from a disclosed store can be used immediately to log in as those users, enabling mass account takeover through legitimate authentication (Valid Accounts, T1078)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

plaintext_or_reversibly_encrypted_password_storage[_plaintext_or_reversibly_encrypted_password_storage_def] if {
    not object.get(input, "credential_hash_scheme", null) in ["slow", "fast_salted", "fast_unsalted", "not_a_password"]
}

exposures contains _plaintext_or_reversibly_encrypted_password_storage_def if {
    count(plaintext_or_reversibly_encrypted_password_storage) > 0
}

_weak_unsalted_fast_password_hashes_def := {
    "name": "Weak / unsalted / fast password hashes",
    "description": "MD5, SHA-1, or raw/unsalted SHA-256 with no work factor (versus Argon2id/scrypt/bcrypt/PBKDF2) let an attacker crack the entire dumped credential corpus offline via GPU/ASIC and rainbow tables; missing per-credential salt and a server-side pepper compound the exposure (OWASP Password Storage; NIST SP 800-63B).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110.002"
        }
    ],
    "attack_vector": "LOCAL"
}

weak_unsalted_fast_password_hashes[_weak_unsalted_fast_password_hashes_def] if {
    input.credential_hash_scheme in ["fast_salted", "fast_unsalted"]
}

weak_unsalted_fast_password_hashes[_weak_unsalted_fast_password_hashes_def] if {
    input.credential_hash_scheme == "slow"
    not input.adequate_work_factor
}

exposures contains _weak_unsalted_fast_password_hashes_def if {
    count(weak_unsalted_fast_password_hashes) > 0
}

_hardcoded_unvaulted_api_ssh_and_private_keys_def := {
    "name": "Hardcoded / unvaulted API, SSH and private keys",
    "description": "Long-lived machine credentials committed to source, baked into container images, or left in plaintext config/.env are harvested from repos and artifacts and replayed for direct impersonation; vaulting in a secret manager is the floor (OWASP Secrets Management / Key Management).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.004"
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001"
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552"
        }
    ],
    "attack_vector": "NETWORK"
}

hardcoded_unvaulted_api_ssh_and_private_keys[_hardcoded_unvaulted_api_ssh_and_private_keys_def] if {
    not input.secrets_stored_in_dedicated_secret_manager
}

hardcoded_unvaulted_api_ssh_and_private_keys[_hardcoded_unvaulted_api_ssh_and_private_keys_def] if {
    input.secrets_hardcoded_in_config_or_iac == true
}

exposures contains _hardcoded_unvaulted_api_ssh_and_private_keys_def if {
    count(hardcoded_unvaulted_api_ssh_and_private_keys) > 0
}

_online_brute_force_and_credential_stuffing_def := {
    "name": "Online brute force and credential stuffing",
    "description": "Without account-bound lockout/throttling (NIST caps at <=100 consecutive failures), without breached-password screening (Pwned Passwords k-anonymity check), and without MFA, attackers guess weak passwords and replay prior-breach credentials at scale until they land (OWASP Credential Stuffing; NIST SP 800-63B).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110"
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110.004"
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110.003"
        }
    ],
    "attack_vector": "NETWORK"
}

online_brute_force_and_credential_stuffing[_online_brute_force_and_credential_stuffing_def] if {
    not input.rate_limiting_or_lockout_enabled
    not input.breached_password_screening_enabled
    not input.mfa_available
}

online_brute_force_and_credential_stuffing[_online_brute_force_and_credential_stuffing_def] if {
    input.max_consecutive_failed_attempts > 100
}

online_brute_force_and_credential_stuffing[_online_brute_force_and_credential_stuffing_def] if {
    input.max_consecutive_failed_attempts == 0
}

exposures contains _online_brute_force_and_credential_stuffing_def if {
    count(online_brute_force_and_credential_stuffing) > 0
}

_username_enumeration_via_differential_responses_def := {
    "name": "Username enumeration via differential responses",
    "description": "Distinct failure messages or measurable timing for valid versus invalid usernames let attackers build a targeting list, sharpening downstream brute-force and stuffing campaigns; responses must be a single generic message (OWASP Authentication).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1589"
        }
    ],
    "attack_vector": "NETWORK"
}

username_enumeration_via_differential_responses[_username_enumeration_via_differential_responses_def] if {
    not input.generic_failure_responses
}

username_enumeration_via_differential_responses[_username_enumeration_via_differential_responses_def] if {
    not input.constant_time_login_responses
}

exposures contains _username_enumeration_via_differential_responses_def if {
    count(username_enumeration_via_differential_responses) > 0
}

_weak_credential_strength_policy_def := {
    "name": "Weak credential-strength policy",
    "description": "A short minimum length (below NIST 8 with MFA / 15 without), a max-length cap below 64, stripped characters, mandatory composition rules, forced periodic rotation, or no breach screening all weaken the credential population the store protects (NIST SP 800-63B).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110"
        }
    ],
    "attack_vector": "NETWORK"
}

weak_credential_strength_policy[_weak_credential_strength_policy_def] if {
    input.password_min_length < 8
}

weak_credential_strength_policy[_weak_credential_strength_policy_def] if {
    input.password_max_length_cap_below_64 == true
}

weak_credential_strength_policy[_weak_credential_strength_policy_def] if {
    input.composition_rules_or_forced_rotation_imposed == true
}

weak_credential_strength_policy[_weak_credential_strength_policy_def] if {
    not input.breached_password_screening_enabled
}

exposures contains _weak_credential_strength_policy_def if {
    count(weak_credential_strength_policy) > 0
}

_no_rotation_or_revocation_on_compromise_def := {
    "name": "No rotation or revocation on compromise",
    "description": "Static, never-rotated API/SSH keys and the inability to force a password reset on evidence of compromise extend an attacker's access window indefinitely after a credential is stolen (OWASP Key Management; NIST SP 800-63B).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078"
        }
    ],
    "attack_vector": "NETWORK"
}

no_rotation_or_revocation_on_compromise[_no_rotation_or_revocation_on_compromise_def] if {
    not input.key_rotation_enabled
}

no_rotation_or_revocation_on_compromise[_no_rotation_or_revocation_on_compromise_def] if {
    not input.forced_reset_or_revocation_on_compromise
}

exposures contains _no_rotation_or_revocation_on_compromise_def if {
    count(no_rotation_or_revocation_on_compromise) > 0
}

_credentials_leaked_to_logs_or_urls_def := {
    "name": "Credentials leaked to logs or URLs",
    "description": "Passwords, API keys, private-key blocks, or Basic/Bearer headers written to application logs, error traces, or URL query strings create a secondary harvestable copy of the secret outside the protected store (OWASP Authentication).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001"
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552"
        }
    ],
    "attack_vector": "LOCAL"
}

credentials_leaked_to_logs_or_urls[_credentials_leaked_to_logs_or_urls_def] if {
    not input.secrets_masked_in_logs
}

credentials_leaked_to_logs_or_urls[_credentials_leaked_to_logs_or_urls_def] if {
    input.transmitted_in_url_or_query == true
}

exposures contains _credentials_leaked_to_logs_or_urls_def if {
    count(credentials_leaked_to_logs_or_urls) > 0
}

_over_broad_access_to_the_credential_store_def := {
    "name": "Over-broad access to the credential store",
    "description": "Read access to the password-hash table, pepper, or secret store granted beyond the authentication service identity lets ordinary app roles or shared service accounts dump hashes and keys for offline cracking and impersonation; least privilege is the floor (OWASP Secrets Management; NIST SP 800-63B).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.7,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1555"
        }
    ],
    "attack_vector": "LOCAL"
}

over_broad_access_to_the_credential_store[_over_broad_access_to_the_credential_store_def] if {
    not input.least_privilege_access_enforced
}

over_broad_access_to_the_credential_store[_over_broad_access_to_the_credential_store_def] if {
    not input.pepper_stored_separately
}

exposures contains _over_broad_access_to_the_credential_store_def if {
    count(over_broad_access_to_the_credential_store) > 0
}
