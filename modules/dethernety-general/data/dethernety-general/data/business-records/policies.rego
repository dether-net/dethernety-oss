package _dt_built_in.exposures.business_records



_stored_data_stolen_media_def := {
    "name": "Readable from stolen media",
    "description": "This copy reads in clear from the holder's disks, snapshots or files once they are taken: it is not encrypted, or its encryption, at any level, has a weak key or a key kept with the data, which the same theft takes.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.5,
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
    "criticality": "medium",
    "score": 5.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1005",
            "attributes": {
                "justification": "An adversary on a system that holds a backup of the records, such as a backup server, reads them from its files in clear, since the backup is not encrypted and the copy it was taken from is not encrypted or is encrypted only at storage level, which is lifted when the copy is read to take the backup (Data from Local System, T1005)."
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

_external_exposure_of_record_stores_def := {
    "name": "External exposure of record stores",
    "description": "Contracts, deal-room material or financial archives are reachable from outside the organisation through a public object-store ACL or bucket policy, unauthenticated 'Anyone' sharing links, or guest access that never expires. Re-enabling external sharing silently restores previous guests' access, so the exposure can return while sharing looks restricted. The result is untracked disclosure to the internet or to former counterparties.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1530",
            "attributes": {
                "justification": "An adversary reads contracts and financial archives directly from an object-store bucket that a public ACL or bucket policy has opened to the internet, with no credentials needed."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213.002",
            "attributes": {
                "justification": "Unauthenticated 'Anyone' links and over-broad guest sharing let outsiders browse SharePoint/OneDrive record libraries and collect contracts and deal-room material."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078.004",
            "attributes": {
                "justification": "Former counterparties or anyone who takes over a stale guest identity sign in with a cloud guest account that never expired, or that came back when sharing was re-enabled, and keep reading the records."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

external_exposure_of_record_stores[_external_exposure_of_record_stores_def] if {
    input.object_store_holds_records == true
    not input.block_public_access_enabled
}

external_exposure_of_record_stores[_external_exposure_of_record_stores_def] if {
    input.external_sharing_level == "anyone"
}

external_exposure_of_record_stores[_external_exposure_of_record_stores_def] if {
    input.external_guests_present == true
    not input.guest_access_expiration_enforced
}

exposures contains _external_exposure_of_record_stores_def if {
    count(external_exposure_of_record_stores) > 0
}

_no_insider_risk_monitoring_of_record_holders_def := {
    "name": "No insider-risk monitoring of record holders",
    "description": "No insider-risk monitoring covers the holders of the records, so bulk download, printing, copying to USB or removable media, and upload to personal cloud storage are never correlated with departure or HR triggers. An insider who takes records out over weeks before leaving goes unnoticed, and the organisation learns of the theft, if at all, only after the material is used elsewhere.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5,
    "exploited_by": [],
    "attack_vector": "LOCAL"
}

no_insider_risk_monitoring_of_record_holders[_no_insider_risk_monitoring_of_record_holders_def] if {
    not input.insider_exfiltration_monitoring
}

exposures contains _no_insider_risk_monitoring_of_record_holders_def if {
    count(no_insider_risk_monitoring_of_record_holders) > 0
}

_dlp_enforcement_bypass_def := {
    "name": "DLP enforcement bypass",
    "description": "A data-loss-prevention policy appears to protect the records, but it is in simulation mode, permits block-with-override (the user types a justification and proceeds), or leaves channels such as USB, print, personal cloud or AI apps outside its locations. Labelled records then leave the organisation without any enforcement. An employee with legitimate access can copy product designs, formulas or strategy papers to personal cloud storage or removable media before leaving, and nothing blocks the copy. Once the copy is outside, the competitive harm and the loss of trade-secret status cannot be undone.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1052.001",
            "attributes": {
                "justification": "A user copies labelled records to a USB drive when removable-media egress is outside the DLP policy's locations, unenforced, or the block can be overridden."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1567.002",
            "attributes": {
                "justification": "A user uploads labelled records to a personal cloud storage account because the DLP policy only simulates, allows override, or does not cover browser uploads to cloud storage."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

dlp_enforcement_bypass[_dlp_enforcement_bypass_def] if {
    input.dlp_enforcement_mode in ["monitor", "off"]
}

dlp_enforcement_bypass[_dlp_enforcement_bypass_def] if {
    input.dlp_user_override_allowed == true
}

dlp_enforcement_bypass[_dlp_enforcement_bypass_def] if {
    not input.dlp_locations_cover_egress_channels
}

exposures contains _dlp_enforcement_bypass_def if {
    count(dlp_enforcement_bypass) > 0
}

_unlabelled_records_invisible_to_label_driven_dlp_def := {
    "name": "Unlabelled records invisible to label-driven DLP",
    "description": "The records carry no sensitivity label, or the label is not published to the stores holding them. Data-loss-prevention rules and sharing controls that key on the label cannot see these records, so they can be shared, uploaded or copied out of the organisation unchecked, and the loss is neither blocked nor recorded as a policy match. In particular, the records can be uploaded unchecked to personal or attacker-controlled cloud storage.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1567.002",
            "attributes": {
                "justification": "With sensitivity_label_applied false, label-driven DLP rules never match the records, so an insider can upload them through the browser to a personal cloud storage account without being blocked."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

unlabelled_records_invisible_to_label_driven_dlp[_unlabelled_records_invisible_to_label_driven_dlp_def] if {
    not input.sensitivity_label_applied
}

exposures contains _unlabelled_records_invisible_to_label_driven_dlp_def if {
    count(unlabelled_records_invisible_to_label_driven_dlp) > 0
}

_records_readable_once_copied_out_def := {
    "name": "Records readable once copied out",
    "description": "No rights-management encryption travels with the records. A file copied out of its store, inside or outside the organisation, is readable in clear by whoever holds it, so a single copy carried out becomes full disclosure.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.5,
    "exploited_by": [],
    "attack_vector": "LOCAL"
}

records_readable_once_copied_out[_records_readable_once_copied_out_def] if {
    input.label_encryption_mode == "no_encryption"
}

exposures contains _records_readable_once_copied_out_def if {
    count(records_readable_once_copied_out) > 0
}

_over_broad_access_and_decryption_authority_def := {
    "name": "Over-broad access and decryption authority",
    "description": "Access to record repositories is granted to broad groups, keeps stale leaver and guest entries, and is never re-certified, or rights-management super-user rights sit outside the records owner's control. One compromised or malicious privileged principal can therefore read or decrypt every protected record, bypassing label encryption that otherwise looks correct.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078.004",
            "attributes": {
                "justification": "An adversary uses a stale leaver or guest cloud account, a member of a broad access group, or a compromised rights-management super-user identity to sign in to the record store and read or decrypt every protected record."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213",
            "attributes": {
                "justification": "Because repository access is granted to broad groups and never re-certified, any account in those groups can browse and bulk-collect contracts, financial records and trade secrets from the record repository."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

over_broad_access_and_decryption_authority[_over_broad_access_and_decryption_authority_def] if {
    not input.least_privilege_access_reviewed
}

over_broad_access_and_decryption_authority[_over_broad_access_and_decryption_authority_def] if {
    input.label_encryption_mode in ["admin_defined_permissions", "user_defined_permissions"]
    not input.rights_management_super_user_restricted
}

exposures contains _over_broad_access_and_decryption_authority_def if {
    count(over_broad_access_and_decryption_authority) > 0
}

_business_email_compromise_altering_financial_records_def := {
    "name": "Business email compromise altering financial records",
    "description": "An attacker takes over or spoofs a finance or legal mailbox, often one without MFA, to change payee or bank details on invoices and vendor records, with no out-of-band verification. The attacker also plants external auto-forwarding rules that silently copy negotiations and privileged correspondence out. The results are fraudulent payments, corrupted financial records and loss of legal privilege.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1114.003",
            "attributes": {
                "justification": "An attacker in a finance or legal mailbox plants an inbox or SMTP rule that forwards external copies of invoices, negotiations and privileged correspondence to an address they control."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1657",
            "attributes": {
                "justification": "Once the payment details in the financial records are changed, the organisation's payments go to an account the attacker controls."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "With record_handler_accounts_mfa_enforced false, a finance or legal account that accepts a password alone, including through a legacy authentication protocol, is taken over with a phished or reused password and used as a valid account to read, forward and change the records."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1684.001",
            "attributes": {
                "justification": "With records_carry_payment_details true and payment_change_out_of_band_verified false, an attacker impersonating a supplier or executive requests a payee or bank-detail change, and it is accepted without a call-back or other second-channel check."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

business_email_compromise_altering_financial_records[_business_email_compromise_altering_financial_records_def] if {
    not input.record_handler_accounts_mfa_enforced
}

business_email_compromise_altering_financial_records[_business_email_compromise_altering_financial_records_def] if {
    input.records_carry_payment_details == true
    not input.payment_change_out_of_band_verified
}

business_email_compromise_altering_financial_records[_business_email_compromise_altering_financial_records_def] if {
    input.records_handled_in_email == true
    not input.external_auto_forward_blocked
}

exposures contains _business_email_compromise_altering_financial_records_def if {
    count(business_email_compromise_altering_financial_records) > 0
}

_record_tampering_through_worm_bypass_def := {
    "name": "Record tampering through WORM bypass",
    "description": "Ledgers, signed contracts or audit evidence are altered or deleted despite apparent immutability. Possible paths: governance-mode Object Lock bypassed by a principal holding s3:BypassGovernanceRetention (the console sends the bypass header by default), an unlocked Azure immutability policy, records declared only as unlocked or retention-label-only, or a plain DELETE that adds a delete marker. With no hash or signature verification against a trusted copy, the silent alteration corrupts financial reporting and destroys the record's evidential value.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.7,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565.001",
            "attributes": {
                "justification": "An adversary holding governance-bypass rights, or facing an unlocked immutability policy or unlocked record, edits stored ledgers, contracts or audit evidence in place, and with no hash or signature check against a trusted copy the change goes unnoticed."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1485",
            "attributes": {
                "justification": "An adversary deletes locked record versions by sending the governance bypass header, or removes records protected only by an unlocked policy or a plain retention label, destroying records the organisation must keep."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

record_tampering_through_worm_bypass[_record_tampering_through_worm_bypass_def] if {
    input.worm_retention_mode == "locked_overridable"
    not input.governance_bypass_restricted
    not input.integrity_verification_enabled
}

record_tampering_through_worm_bypass[_record_tampering_through_worm_bypass_def] if {
    input.worm_retention_mode in ["unlocked_policy", "none"]
    input.record_declaration_level in ["unlocked_record", "retention_only", "none"]
    not input.integrity_verification_enabled
}

exposures contains _record_tampering_through_worm_bypass_def if {
    count(record_tampering_through_worm_bypass) > 0
}

_ransomware_and_backup_destruction_def := {
    "name": "Ransomware and backup destruction",
    "description": "Ransomware operators encrypt the record stores and seek out reachable backups to delete them. Bypass paths include removing governance-mode vault locks, acting within the compliance-lock grace period, and sharing snapshot recovery points to another account, and often no offline, separate backup copy exists. The records become unrecoverable, legal record-keeping duties are breached, and theft-based extortion often follows.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1486",
            "attributes": {
                "justification": "Ransomware operators encrypt the record stores so the business records cannot be read until a ransom is paid."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1490",
            "attributes": {
                "justification": "The operators find reachable backups and recovery points of the records and delete them, or remove removable vault locks first, so the records cannot be restored."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1537",
            "attributes": {
                "justification": "A snapshot recovery point holding the records is shared to an account the adversary controls, taking a copy out of the locked vault for theft-based extortion."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

ransomware_and_backup_destruction[_ransomware_and_backup_destruction_def] if {
    input.backup_immutability_state in ["governance_locked", "compliance_lock_in_grace_period", "unlocked"]
}

ransomware_and_backup_destruction[_ransomware_and_backup_destruction_def] if {
    not input.backup_snapshot_sharing_restricted
}

ransomware_and_backup_destruction[_ransomware_and_backup_destruction_def] if {
    not input.backup_offline_encrypted_separate
}

exposures contains _ransomware_and_backup_destruction_def if {
    count(ransomware_and_backup_destruction) > 0
}

_backup_restores_of_the_records_never_tested_def := {
    "name": "Backup restores of the records never tested",
    "description": "Restoring the records from backup has never been tested, or the latest restore-test evidence is out of date, so nobody knows whether the backups are complete, readable and intact. After ransomware, deletion or a storage failure, recovery may fail or take far longer than planned, turning a recoverable incident into lasting loss of records the organisation must keep.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

backup_restores_of_the_records_never_tested[_backup_restores_of_the_records_never_tested_def] if {
    not input.backup_restore_tested
}

exposures contains _backup_restores_of_the_records_never_tested_def if {
    count(backup_restores_of_the_records_never_tested) > 0
}

_exploited_file_transfer_platform_used_for_mass_theft_def := {
    "name": "Exploited file-transfer platform used for mass theft",
    "description": "An internet-facing managed file transfer platform or data room used to exchange records with counterparties is unpatched or missing from the asset inventory. Attackers exploit a known vulnerability to run code on the platform, take every file staged there and extort the organisation by threatening publication; for example, CL0P exploited a SQL injection in MOVEit Transfer and planted the LEMURLOOT web shell to do this. Every record staged on the platform is disclosed at once.",
    "type": "misconfiguration",
    "category": "rce",
    "criticality": "critical",
    "score": 9.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1190",
            "attributes": {
                "justification": "Attackers send crafted requests to the internet-facing file transfer application, for example the MOVEit Transfer SQL injection, to get code execution on the platform where the records are staged."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1505.003",
            "attributes": {
                "justification": "After exploiting the transfer platform, attackers install a web shell (LEMURLOOT on MOVEit) on its web server and use it to list and download every file and database record staged there."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

exploited_file_transfer_platform_used_for_mass_theft[_exploited_file_transfer_platform_used_for_mass_theft_def] if {
    input.records_exchanged_via_file_transfer_platform == true
    not input.file_transfer_platform_patched
}

exposures contains _exploited_file_transfer_platform_used_for_mass_theft_def if {
    count(exploited_file_transfer_platform_used_for_mass_theft) > 0
}

_standing_archive_of_records_on_the_transfer_platform_def := {
    "name": "Standing archive of records on the transfer platform",
    "description": "Files exchanged through the transfer platform stay there long after delivery instead of being removed automatically, so the platform holds a standing archive of records. A single compromise of the platform, including through a vulnerability with no patch yet, then discloses that whole archive rather than only the files in transit.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

standing_archive_of_records_on_the_transfer_platform[_standing_archive_of_records_on_the_transfer_platform_def] if {
    input.records_exchanged_via_file_transfer_platform == true
    not input.file_transfer_retention_minimized
}

exposures contains _standing_archive_of_records_on_the_transfer_platform_def if {
    count(standing_archive_of_records_on_the_transfer_platform) > 0
}

_audit_trail_not_enabled_on_the_record_stores_def := {
    "name": "Audit trail not enabled on the record stores",
    "description": "Reads, shares, downloads and permission changes on the record stores are not audit-logged, because auditing is turned off (on some tenants it is off by default) or object-level logging is not configured. Theft, oversharing or alteration of the records then leaves no trail, so the organisation cannot detect or investigate it, establish what was taken, or prove chain of custody.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

audit_trail_not_enabled_on_the_record_stores[_audit_trail_not_enabled_on_the_record_stores_def] if {
    not input.access_audit_trail_enabled
}

exposures contains _audit_trail_not_enabled_on_the_record_stores_def if {
    count(audit_trail_not_enabled_on_the_record_stores) > 0
}

_audit_settings_changeable_by_broadly_privileged_administrators_def := {
    "name": "Audit settings changeable by broadly privileged administrators",
    "description": "Auditing on the record stores can be turned off, its retention shortened or its records purged by any global or storage administrator, not only a small, named set of audit administrators, and such changes raise no alert. A compromised or malicious administrator can erase the evidence of their own access to the records, so theft or tampering cannot be reconstructed.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1685.002",
            "attributes": {
                "justification": "With audit_management_restricted_to_privileged_subset false, any broadly privileged administrator can turn off, shorten or purge the audit trail on the record stores, disabling or modifying the cloud log that would record their access to the records."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

audit_settings_changeable_by_broadly_privileged_administrators[_audit_settings_changeable_by_broadly_privileged_administrators_def] if {
    not input.audit_management_restricted_to_privileged_subset
}

exposures contains _audit_settings_changeable_by_broadly_privileged_administrators_def if {
    count(audit_settings_changeable_by_broadly_privileged_administrators) > 0
}

_records_deletable_before_their_retention_or_legal_hold_ends_def := {
    "name": "Records deletable before their retention or legal hold ends",
    "description": "No retention schedule is enforced on every store holding the records, or a required legal hold is missing or can be removed by broadly permitted principals. Records can therefore be destroyed, by mistake or on purpose, before their retention period or hold ends, breaching record-keeping and litigation-hold duties and exposing the organisation to sanctions for destroying evidence.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1485",
            "attributes": {
                "justification": "With retention_schedule_enforced false, or with legal_hold_obligation_present true and legal_hold_applied_when_required false, nothing stops an insider or an attacker holding store permissions from deleting contracts, ledgers and audit evidence before their retention period or hold ends, destroying records the organisation must keep."
            }
        }
    ],
    "attack_vector": "LOCAL"
}

records_deletable_before_their_retention_or_legal_hold_ends[_records_deletable_before_their_retention_or_legal_hold_ends_def] if {
    not input.retention_schedule_enforced
}

records_deletable_before_their_retention_or_legal_hold_ends[_records_deletable_before_their_retention_or_legal_hold_ends_def] if {
    input.legal_hold_obligation_present == true
    not input.legal_hold_applied_when_required
}

exposures contains _records_deletable_before_their_retention_or_legal_hold_ends_def if {
    count(records_deletable_before_their_retention_or_legal_hold_ends) > 0
}

_record_disposal_unreviewed_or_media_unsanitised_def := {
    "name": "Record disposal unreviewed or media unsanitised",
    "description": "End-of-retention deletion runs with no disposition review or proof of disposal, or media that held the records leaves service without verified sanitisation. Records under an unnoticed hold or dispute can be destroyed with no evidence of what was disposed and why, and residual records can be recovered from discarded, returned or resold media.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 4.8,
    "exploited_by": [],
    "attack_vector": "LOCAL"
}

record_disposal_unreviewed_or_media_unsanitised[_record_disposal_unreviewed_or_media_unsanitised_def] if {
    not input.disposition_review_with_proof
}

record_disposal_unreviewed_or_media_unsanitised[_record_disposal_unreviewed_or_media_unsanitised_def] if {
    not input.media_sanitized_before_disposal
}

exposures contains _record_disposal_unreviewed_or_media_unsanitised_def if {
    count(record_disposal_unreviewed_or_media_unsanitised) > 0
}
