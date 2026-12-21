package _dt_built_in.exposures.customer_personal_data



_stored_data_readable_through_holder_def := {
    "name": "Readable through the holder",
    "description": "This copy reads in clear to anyone who reads it through the holder: it is not encrypted, or only at storage level, which the holder removes when it reads the data, or it is held in memory only, or its key is weak or kept with the data.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1005",
            "attributes": {
                "justification": "Anyone who reads the holder's data through its normal access path, a compromised process or account on it, reads the customer records in clear, since the copy is not encrypted, is encrypted only at storage level, which the holder removes when it reads, or has a key that is weak or kept with the data (Data from Local System, T1005)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213.006",
            "attributes": {
                "justification": "An adversary who reaches the database holding the copy queries the customer records in clear, since nothing protects them below the database's own access (Data from Information Repositories: Databases, T1213.006)."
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
    "exploited_by": [],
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
            "value": "T1005",
            "attributes": {
                "justification": "An adversary on a system that holds a backup of the customer records, such as a backup server, reads them from its files in clear, since the backup is not encrypted and the copy it was taken from is not encrypted or is encrypted only at storage level, which is lifted when the copy is read to take the backup (Data from Local System, T1005)."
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

_over_broad_access_to_pii_stores_def := {
    "name": "Over-broad access to PII stores",
    "description": "No least-privilege on the PII data store: shared admin accounts, blanket SELECT grants, no row-level / column-level controls, no break-glass discipline. One compromised analyst or service account reads every customer record.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213.006",
            "attributes": {
                "justification": "Blanket SELECT grants, shared admin accounts and no row- or column-level controls on the PII store let an adversary holding one compromised account mine every customer record from the database (Data from Information Repositories: Databases, T1213.006)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

over_broad_access_to_pii_stores[_over_broad_access_to_pii_stores_def] if {
    not input.least_privilege_access_enforced
}

over_broad_access_to_pii_stores[_over_broad_access_to_pii_stores_def] if {
    input.shared_admin_accounts == true
}

over_broad_access_to_pii_stores[_over_broad_access_to_pii_stores_def] if {
    not input.row_or_column_level_restriction
}

exposures contains _over_broad_access_to_pii_stores_def if {
    count(over_broad_access_to_pii_stores) > 0
}

_pii_leakage_into_logs_and_telemetry_def := {
    "name": "PII leakage into logs and telemetry",
    "description": "Application logs, error traces, request dumps, and APM telemetry capture raw PII (emails, payment fields, identifiers) with no redaction or scrubbing \u2014 turning observability sinks (often retained longer and more broadly accessible than the primary store) into a secondary breach surface.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [],
    "attack_vector": "LOCAL"
}

pii_leakage_into_logs_and_telemetry[_pii_leakage_into_logs_and_telemetry_def] if {
    not input.pii_excluded_from_logs
}

pii_leakage_into_logs_and_telemetry[_pii_leakage_into_logs_and_telemetry_def] if {
    not input.secrets_masked_in_logs
}

exposures contains _pii_leakage_into_logs_and_telemetry_def if {
    count(pii_leakage_into_logs_and_telemetry) > 0
}

_bulk_exfiltration_without_dlp_or_egress_monitoring_def := {
    "name": "Bulk exfiltration without DLP or egress monitoring",
    "description": "No egress controls, no anomalous-query detection, no DLP on outbound flows \u2014 an attacker (or insider) drains the customer table to an external endpoint (S3, paste site, web service) at full speed without tripping an alert. Maps to T1567 Exfiltration Over Web Service.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1567"
        }
    ],
    "attack_vector": "NETWORK"
}

bulk_exfiltration_without_dlp_or_egress_monitoring[_bulk_exfiltration_without_dlp_or_egress_monitoring_def] if {
    not input.dlp_egress_controls_enabled
}

bulk_exfiltration_without_dlp_or_egress_monitoring[_bulk_exfiltration_without_dlp_or_egress_monitoring_def] if {
    not input.bulk_export_monitored_and_alerted
}

exposures contains _bulk_exfiltration_without_dlp_or_egress_monitoring_def if {
    count(bulk_exfiltration_without_dlp_or_egress_monitoring) > 0
}

_indefinite_retention_and_unsafe_deletion_def := {
    "name": "Indefinite retention and unsafe deletion",
    "description": "Soft-delete only \u2014 records marked inactive remain in the store, in backups, and in replicas indefinitely. No retention schedule, no cryptographic erasure, no purge of derived caches \u2014 expanding the breach blast-radius to every customer who ever existed.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.2,
    "exploited_by": [],
    "attack_vector": "LOCAL"
}

indefinite_retention_and_unsafe_deletion[_indefinite_retention_and_unsafe_deletion_def] if {
    not input.retention_schedule_enforced
}

indefinite_retention_and_unsafe_deletion[_indefinite_retention_and_unsafe_deletion_def] if {
    not input.secure_deletion_or_crypto_shred
}

indefinite_retention_and_unsafe_deletion[_indefinite_retention_and_unsafe_deletion_def] if {
    input.soft_delete_leaves_recoverable_pii == true
}

exposures contains _indefinite_retention_and_unsafe_deletion_def if {
    count(indefinite_retention_and_unsafe_deletion) > 0
}

_data_residency_sovereignty_violation_def := {
    "name": "Data residency / sovereignty violation",
    "description": "PII is replicated, backed up, or processed in regions outside the approved jurisdiction (e.g. EU data landing in US-region S3, cross-border analytics warehouse), breaching GDPR Chapter V / Schrems II and surfacing immediate regulatory exposure.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

data_residency_sovereignty_violation[_data_residency_sovereignty_violation_def] if {
    not input.residency_confined_to_approved_regions
}

data_residency_sovereignty_violation[_data_residency_sovereignty_violation_def] if {
    not input.governed_transfer_safeguards
}

data_residency_sovereignty_violation[_data_residency_sovereignty_violation_def] if {
    not input.storage_destinations_documented
}

exposures contains _data_residency_sovereignty_violation_def if {
    count(data_residency_sovereignty_violation) > 0
}

_audit_log_tampering_def := {
    "name": "Audit-log tampering",
    "description": "Audit logs recording access to PII are mutable \u2014 held on the same host as the application, writable by the same service identity, with no append-only/WORM sink, no off-host shipping, and no integrity proof \u2014 letting an attacker who reaches the data tier also erase the trail of their reads.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1070",
            "attributes": {
                "justification": "PII access audit logs are mutable \u2014 held on the same host, writable by the same service identity, with no append-only/WORM sink, no off-host shipping, and no integrity proof \u2014 so an attacker who reaches the data tier can erase or alter the trail of their reads. That is Indicator Removal (T1070): MITRE names log entries as explicitly alterable artifacts, and its mitigation M1029 Remote Data Storage (forward events off-host so the adversary cannot locate/manipulate them locally) is exactly the off-host-shipping / WORM / integrity control that closes this weak state \u2014 so T1070 is the exposure\u2194countermeasure join key, not techniqueMappable:false. Parent grain (children .001/.002 are platform-specific). An earlier logging-convention pass had stripped a T1562 ref and marked it a non-mapping; this adds the correct technique without re-adding T1562."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

audit_log_tampering[_audit_log_tampering_def] if {
    not input.audit_log_tamper_evident
}

audit_log_tampering[_audit_log_tampering_def] if {
    not input.access_audit_trail_enabled
}

audit_log_tampering[_audit_log_tampering_def] if {
    not input.audit_management_restricted_to_privileged_subset
}

exposures contains _audit_log_tampering_def if {
    count(audit_log_tampering) > 0
}
