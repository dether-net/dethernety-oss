package _dt_built_in.exposures.token_signing_key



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
            "value": "T1552.004",
            "attributes": {
                "justification": "Anyone who reads the holder's copy of the signing key through its normal access path gets the private key in clear, because the copy is not encrypted, is encrypted only at storage level, is held in memory only, or has a key that is weak or kept with it."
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
            "value": "T1552.004",
            "attributes": {
                "justification": "An adversary who takes the holder's disk, a snapshot of it or the key file reads the private key from it, because the copy is not encrypted or its key is weak or kept with it."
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
            "value": "T1552.004",
            "attributes": {
                "justification": "An adversary can take the private signing key from an unencrypted backup."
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

_retired_signing_key_still_trusted_def := {
    "name": "Retired signing key still trusted",
    "description": "The issuer still publishes a signing key that it no longer uses, after the overlap of the rotation or although the key may have leaked. With a shared secret, a service still accepts the old one. Services that trust the issuer accept what this key signs. An attacker who has an old copy, for example from a backup or a former server, can make valid tokens for any user. The rotation didn't end the use of the key.",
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
                "justification": "An adversary with a copy of the retired key can forge tokens that services accept, because the issuer still publishes the key or a service still accepts it."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

retired_signing_key_still_trusted[_retired_signing_key_still_trusted_def] if {
    not input.retired_key_removed_from_published_keys
}

exposures contains _retired_signing_key_still_trusted_def if {
    count(retired_signing_key_still_trusted) > 0
}
