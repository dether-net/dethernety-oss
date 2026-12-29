package _dt_built_in.exposures.web_application_validation_key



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
                "justification": "Anyone who reads the holder's configuration through its normal access path gets the validation key in clear, because the copy is not encrypted, is encrypted only at storage level, is held in memory only, or has a key that is weak or kept with it."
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
                "justification": "An adversary who takes the holder's disk, a snapshot of it or the configuration file reads the validation key from it, because the copy is not encrypted or its key is weak or kept with it."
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
                "justification": "An adversary can take the validation key from the configuration files in an unencrypted backup."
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

_validation_key_not_rotated_after_a_suspected_exposure_def := {
    "name": "Validation key not rotated after a suspected exposure",
    "description": "The key was possibly exposed and not replaced afterwards. A server or store that holds it was compromised or had an open flaw that can give the key away, or the key was published. Ending the exposure doesn't make a stolen key useless. Whoever has it can still forge state and session data that every server of the application accepts. In some frameworks this runs code on the server, as with a known ASP.NET machine key.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1606",
            "attributes": {
                "justification": "An adversary who took the key can still forge session and state data that the application accepts, because the key was not replaced."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

validation_key_not_rotated_after_a_suspected_exposure[_validation_key_not_rotated_after_a_suspected_exposure_def] if {
    input.key_exposure_status == "not_rotated_after_exposure"
}

exposures contains _validation_key_not_rotated_after_a_suspected_exposure_def if {
    count(validation_key_not_rotated_after_a_suspected_exposure) > 0
}

_validation_key_copied_from_a_public_source_or_reused_in_another_deployment_def := {
    "name": "Validation key copied from a public source or reused in another deployment",
    "description": "The key comes from documentation, a sample, a public repository, a product's default configuration or another deployment, so people outside this deployment can have it. They can forge state and session data that the application accepts, without breaking into a server first. In some frameworks this runs code on the server, as with a known ASP.NET machine key.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1606",
            "attributes": {
                "justification": "An adversary who has the public or reused key can forge session and state data that the application accepts."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

validation_key_copied_from_a_public_source_or_reused_in_another_deployment[_validation_key_copied_from_a_public_source_or_reused_in_another_deployment_def] if {
    not input.unique_to_this_deployment
}

exposures contains _validation_key_copied_from_a_public_source_or_reused_in_another_deployment_def if {
    count(validation_key_copied_from_a_public_source_or_reused_in_another_deployment) > 0
}
