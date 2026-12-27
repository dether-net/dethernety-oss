package _dt_built_in.exposures.secure_remote_access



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
    "criticality": "high",
    "score": 7.4,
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

_single_factor_remote_authentication_at_boundary_def := {
    "name": "Single-factor remote authentication at boundary",
    "description": "The VPN/bastion crossing accepts password-only or otherwise single-factor authentication, letting credential-stuffed or phished credentials terminate a tunnel directly into the trusted zone with no second factor at the trust edge.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "Single-factor remote authentication at the boundary directly enables adversary use of Valid Accounts \u2014 stolen or guessed credentials yield a full remote-access session without a second factor to block reuse."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1133",
            "attributes": {
                "justification": "External Remote Services (VPN, bastion, ZTNA portal) accepting password-only authentication present the canonical external-remote-services exposure abused for initial access and persistence."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110",
            "attributes": {
                "justification": "Password-only boundary authentication is the precondition for Brute Force / credential stuffing succeeding into the trusted zone; MFA is the standard defeater."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

single_factor_remote_authentication_at_boundary[_single_factor_remote_authentication_at_boundary_def] if {
    not input.mfa_enforced_at_boundary_crossing
}

exposures contains _single_factor_remote_authentication_at_boundary_def if {
    count(single_factor_remote_authentication_at_boundary) > 0
}

_phishable_mfa_factor_sms_totp_push_on_vpn_portal_def := {
    "name": "Phishable MFA factor (SMS/TOTP/push) on VPN portal",
    "description": "Second factor is SMS, voice, email OTP, or push-only, allowing adversary-in-the-middle proxies to relay credentials and OTP/push approval in real time and capture a working VPN session token.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1111",
            "attributes": {
                "justification": "A VPN portal whose second factor is SMS, voice or email OTP relies on out-of-band codes that an adversary can intercept or relay through a phishing proxy to complete the login (Multi-Factor Authentication Interception, T1111)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1621",
            "attributes": {
                "justification": "Push, SMS and voice second factors let an adversary holding a valid password bombard the user with MFA prompts until one is approved (Multi-Factor Authentication Request Generation, T1621)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

phishable_mfa_factor_sms_totp_push_on_vpn_portal[_phishable_mfa_factor_sms_totp_push_on_vpn_portal_def] if {
    not input.phishing_resistant_authenticator_required
}

exposures contains _phishable_mfa_factor_sms_totp_push_on_vpn_portal_def if {
    count(phishable_mfa_factor_sms_totp_push_on_vpn_portal) > 0
}

_split_tunnel_dns_traffic_leak_bridging_trust_zones_def := {
    "name": "Split-tunnel DNS / traffic leak bridging trust zones",
    "description": "Client retains a parallel cleartext path to the internet while connected, so a compromised endpoint can be used to pivot untrusted traffic into the trusted zone or exfiltrate around the tunnel.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1090",
            "attributes": {
                "justification": "A split-tunnel client holds the tunnel and a parallel internet path at the same time, so an adversary who controls the endpoint can use it as a proxy that relays traffic from their own infrastructure into the trusted zone, without a direct connection the boundary would see."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

split_tunnel_dns_traffic_leak_bridging_trust_zones[_split_tunnel_dns_traffic_leak_bridging_trust_zones_def] if {
    not input.split_tunnel_disabled
}

exposures contains _split_tunnel_dns_traffic_leak_bridging_trust_zones_def if {
    count(split_tunnel_dns_traffic_leak_bridging_trust_zones) > 0
}

_no_device_posture_endpoint_health_attestation_def := {
    "name": "No device posture / endpoint health attestation",
    "description": "Admission to the tunnel/bastion is granted without a managed device, or without a check of all four signals (patch level, EDR, disk encryption, version of the system) that keeps out a device that fails, so a malware-infected or unmanaged endpoint becomes a trusted-zone foothold.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1133",
            "attributes": {
                "justification": "Remote services such as VPNs, Citrix, and other access mechanisms allow users to connect to internal enterprise network resources from external locations. There are often remote service gateways that manage connections and credential authentication for these services. With admission on credentials alone and no device-posture check, an adversary can connect to the remote-access gateway from their own unmanaged machine using obtained credentials, which is the external remote services access T1133 describes."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

no_device_posture_endpoint_health_attestation[_no_device_posture_endpoint_health_attestation_def] if {
    not input.admin_endpoint_health_attested_at_elevation
}

no_device_posture_endpoint_health_attestation[_no_device_posture_endpoint_health_attestation_def] if {
    not input.managed_device_enrollment_enforced
}

exposures contains _no_device_posture_endpoint_health_attestation_def if {
    count(no_device_posture_endpoint_health_attestation) > 0
}

_bastion_bypass_via_direct_admin_path_to_backend_def := {
    "name": "Bastion bypass via direct admin path to backend",
    "description": "Production hosts accept SSH/RDP from sources other than the bastion, so an administrator (or attacker with admin creds) can reach the trusted zone directly \u2014 defeating mediation, session recording, and JIT.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1021",
            "attributes": {
                "justification": "If an adversary is able to obtain a set of valid domain credentials, they could login to many different machines using remote access protocols such as secure shell (SSH) or remote desktop protocol (RDP)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

bastion_bypass_via_direct_admin_path_to_backend[_bastion_bypass_via_direct_admin_path_to_backend_def] if {
    not input.bastion_mediates_all_admin_access
}

exposures contains _bastion_bypass_via_direct_admin_path_to_backend_def if {
    count(bastion_bypass_via_direct_admin_path_to_backend) > 0
}

_standing_admin_privilege_with_no_jit_and_no_session_recording_def := {
    "name": "Standing admin privilege with no JIT and no session recording",
    "description": "Permanent admin entitlements on production combined with absent bastion/PAM session recording let an attacker who phishes an admin escalate immediately and leave no forensic record of the crossing.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.7,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {
                "justification": "Standing admin entitlements without JIT or session recording let an adversary leverage Valid Accounts (T1078) \u2014 particularly compromised privileged user accounts \u2014 to operate with persistent, unaudited admin authority across the trusted zone."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

standing_admin_privilege_with_no_jit_and_no_session_recording[_standing_admin_privilege_with_no_jit_and_no_session_recording_def] if {
    not input.no_standing_admin_privileges_jit_required
}

standing_admin_privilege_with_no_jit_and_no_session_recording[_standing_admin_privilege_with_no_jit_and_no_session_recording_def] if {
    not input.privileged_access_via_pam_with_session_recording
}

exposures contains _standing_admin_privilege_with_no_jit_and_no_session_recording_def if {
    count(standing_admin_privilege_with_no_jit_and_no_session_recording) > 0
}

_unpatched_management_exposed_vpn_edge_appliance_def := {
    "name": "Unpatched / management-exposed VPN edge appliance",
    "description": "SSL-VPN or IPsec edge runs a version affected by known KEV-listed CVEs, or exposes its admin/management interface to the internet, yielding pre-auth RCE or session-token theft against the boundary itself.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1190",
            "attributes": {
                "justification": "Unpatched VPN edge appliances with KEV-listed CVEs (FortiOS, PAN-OS, Ivanti Connect Secure) and internet-exposed management interfaces are the canonical target of Exploit Public-Facing Application \u2014 pre-auth RCE or session-token theft against the edge."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

unpatched_management_exposed_vpn_edge_appliance[_unpatched_management_exposed_vpn_edge_appliance_def] if {
    not input.edge_appliance_patched_within_sla
}

unpatched_management_exposed_vpn_edge_appliance[_unpatched_management_exposed_vpn_edge_appliance_def] if {
    not input.edge_management_interfaces_not_internet_reachable
}

exposures contains _unpatched_management_exposed_vpn_edge_appliance_def if {
    count(unpatched_management_exposed_vpn_edge_appliance) > 0
}
