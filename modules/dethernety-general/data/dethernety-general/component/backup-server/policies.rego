package _dt_built_in.exposures.backup_server



_unauthenticated_code_execution_on_the_backup_service_def := {
    "name": "Unauthenticated code execution on the backup service",
    "description": "The backup service runs a version with a published flaw that lets a caller without valid credentials run code on it. An attacker who reaches the service from inside the network takes over the server, the credentials it stores and the backups it controls. From there the attacker can go on to the hosts it protects.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1210",
            "attributes": {
                "justification": "An adversary inside the network can exploit the unpatched flaw in the backup service to run code on the server without credentials."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

unauthenticated_code_execution_on_the_backup_service[_unauthenticated_code_execution_on_the_backup_service_def] if {
    input.unpatched_known_rce_cve == true
}

exposures contains _unauthenticated_code_execution_on_the_backup_service_def if {
    count(unauthenticated_code_execution_on_the_backup_service) > 0
}

_unauthenticated_disclosure_of_stored_credentials_from_the_backup_service_def := {
    "name": "Unauthenticated disclosure of stored credentials from the backup service",
    "description": "The backup service runs a version with a published flaw that gives the credentials it stores to a caller without valid credentials. An attacker who reaches the service gets the accounts it uses on the protected hosts, often with administrator rights, and can sign in to those hosts.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1212",
            "attributes": {
                "justification": "An adversary can exploit the flaw to obtain the credentials that the backup service stores."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1555",
            "attributes": {
                "justification": "An adversary can take the accounts for the protected hosts from the backup server's own credential store."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

unauthenticated_disclosure_of_stored_credentials_from_the_backup_service[_unauthenticated_disclosure_of_stored_credentials_from_the_backup_service_def] if {
    input.unpatched_credential_disclosure_cve == true
}

exposures contains _unauthenticated_disclosure_of_stored_credentials_from_the_backup_service_def if {
    count(unauthenticated_disclosure_of_stored_credentials_from_the_backup_service) > 0
}
