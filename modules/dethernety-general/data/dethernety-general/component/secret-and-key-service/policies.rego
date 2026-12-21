package _dt_built_in.exposures.secret_and_key_service



_key_admin_not_separated_def := {
    "name": "KMS / key-administrator compromise (no separation of duties)",
    "description": "The same identities that run the systems using the keys also administer those keys, so one compromised identity can both reach the data and change, disable or destroy the key that protects it.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "An adversary using the one identity that both operates the systems and administers their keys can decrypt the data or rewrite the key's policy."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1485",
            "attributes": {
                "justification": "A deletion that identity schedules and lets run leaves every copy the key wraps permanently unreadable."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "key_admin_separation"
}

key_admin_not_separated[_key_admin_not_separated_def] if {
    input.key_admin_separation == "same_people"
}

exposures contains _key_admin_not_separated_def if {
    count(key_admin_not_separated) > 0
}

_secrets_or_keys_open_to_too_many_def := {
    "name": "Secrets or keys open to too many identities",
    "description": "Identities are granted the whole vault or all keys, not only their own, so any one compromised application or person can read every secret and use every key the service keeps.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1555.006",
            "attributes": {
                "justification": "An adversary with any identity that holds the broad grant reads the secrets kept in the cloud secrets store."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "The adversary uses a valid identity whose grant reaches far beyond its own secrets and keys."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "use_access"
}

secrets_or_keys_open_to_too_many[_secrets_or_keys_open_to_too_many_def] if {
    input.use_access == "broad"
}

exposures contains _secrets_or_keys_open_to_too_many_def if {
    count(secrets_or_keys_open_to_too_many) > 0
}

_keys_deleted_without_warning_def := {
    "name": "Keys can be deleted without warning",
    "description": "A key or secret can be deleted at once, with no waiting period, so every copy it protects can become unreadable for good before anyone can stop it.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1485",
            "attributes": {
                "justification": "Deleting the key that wraps the data destroys access to every copy it protects, with no window to recover it."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "key_deletion_protection"
}

keys_deleted_without_warning[_keys_deleted_without_warning_def] if {
    input.key_deletion_protection == "immediate"
}

exposures contains _keys_deleted_without_warning_def if {
    count(keys_deleted_without_warning) > 0
}

_key_deletion_no_alarm_def := {
    "name": "Key deletion raises no alarm",
    "description": "Deleting a key or secret waits for a period, but nobody outside the key administrators is told of a scheduled deletion or of a key disabled, so a deletion can run out unnoticed.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "low",
    "score": 3.7,
    "exploited_by": [],
    "attack_vector": "NETWORK",
    "question_key": "key_deletion_protection"
}

key_deletion_no_alarm[_key_deletion_no_alarm_def] if {
    input.key_deletion_protection == "wait_only"
}

exposures contains _key_deletion_no_alarm_def if {
    count(key_deletion_no_alarm) > 0
}

_keys_exportable_def := {
    "name": "Keys can be exported",
    "description": "Key material can leave the service, so a copy taken out decrypts the data offline, beyond the service's access policy and its logs.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.004",
            "attributes": {
                "justification": "Exportable key material can be copied out of the service and used wherever the adversary holds it."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "key_storage"
}

keys_exportable[_keys_exportable_def] if {
    input.key_storage == "software_exportable"
}

exposures contains _keys_exportable_def if {
    count(keys_exportable) > 0
}

_use_not_logged_def := {
    "name": "Use of keys and secrets not logged",
    "description": "Uses of keys and reads of secrets are not logged, or are logged only inside the service where its own administrators can change or delete the records, so misuse cannot be traced.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [],
    "attack_vector": "NETWORK",
    "question_key": "use_logging"
}

use_not_logged[_use_not_logged_def] if {
    input.use_logging in ["service_only", "none"]
}

exposures contains _use_not_logged_def if {
    count(use_not_logged) > 0
}

_keys_not_rotated_def := {
    "name": "Keys not rotated",
    "description": "The keys are never rotated, so a key that leaks keeps protecting new data for as long as the key lives.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "low",
    "score": 3.7,
    "exploited_by": [],
    "attack_vector": "NETWORK",
    "question_key": "key_rotation"
}

keys_not_rotated[_keys_not_rotated_def] if {
    input.key_rotation == "none"
}

exposures contains _keys_not_rotated_def if {
    count(keys_not_rotated) > 0
}

_key_service_answers_not_recorded_def := {
    "name": "Key service answers not recorded",
    "description": "Some of the key service's answers are missing or unknown, so its administrators, access, logging, deletion, storage or rotation are not assessed.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "low",
    "score": 2,
    "exploited_by": [],
    "attack_vector": "NETWORK",
    "question_key": "key_admin_separation"
}

key_service_answers_not_recorded[_key_service_answers_not_recorded_def] if {
    not object.get(input, "key_admin_separation", null) in ["separate", "same_people"]
}

key_service_answers_not_recorded[_key_service_answers_not_recorded_def] if {
    not object.get(input, "use_access", null) in ["per_identity", "broad"]
}

key_service_answers_not_recorded[_key_service_answers_not_recorded_def] if {
    not object.get(input, "use_logging", null) in ["external", "service_only", "none"]
}

key_service_answers_not_recorded[_key_service_answers_not_recorded_def] if {
    not object.get(input, "key_deletion_protection", null) in ["wait_and_alarm", "wait_only", "immediate"]
}

key_service_answers_not_recorded[_key_service_answers_not_recorded_def] if {
    not object.get(input, "key_storage", null) in ["hsm_fips_l3", "hsm_fips_l2", "software_non_exportable", "software_exportable"]
}

key_service_answers_not_recorded[_key_service_answers_not_recorded_def] if {
    not object.get(input, "key_rotation", null) in ["scheduled", "none"]
}

exposures contains _key_service_answers_not_recorded_def if {
    count(key_service_answers_not_recorded) > 0
}
