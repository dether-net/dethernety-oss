package _dt_built_in.exposures.internal_service_communication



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

_connection_caller_not_authenticated_def := {
    "name": "Caller not authenticated by the connection",
    "description": "The server does not require a certificate from the caller, so any service that can reach it can connect as a peer.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565",
            "attributes": {
                "justification": "Without a client certificate an adversary can join the connection as a peer and inject or alter the data it carries (Data Manipulation, T1565)."
            }
        }
    ],
    "attack_vector": "ADJACENT",
    "question_key": "mutual_tls"
}

connection_caller_not_authenticated[_connection_caller_not_authenticated_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.mutual_tls in ["no", "optional"]
}

exposures contains _connection_caller_not_authenticated_def if {
    count(connection_caller_not_authenticated) > 0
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

_connection_answers_not_recorded_order := ["Encryption in transit", "Minimum version", "Key exchange", "Server certificate", "Ciphers", "Mutual TLS"]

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

connection_answers_not_recorded contains "Mutual TLS" if {
    input.encryption_in_transit in ["optional", "required"]
    not object.get(input, "mutual_tls", null) in ["required", "optional", "no"]
}

exposures contains connection_answers_not_recorded_finding if {
    count(connection_answers_not_recorded) > 0
    connection_answers_not_recorded_missing := [connection_answers_not_recorded_label | connection_answers_not_recorded_label := _connection_answers_not_recorded_order[_]; connection_answers_not_recorded[connection_answers_not_recorded_label]]
    connection_answers_not_recorded_finding := object.union(_connection_answers_not_recorded_def, {"description": sprintf("%s Missing: %s.", [_connection_answers_not_recorded_def.description, concat(", ", connection_answers_not_recorded_missing)])})
}

_no_per_workload_identity_ip_or_shared_token_trust_def := {
    "name": "No per-workload identity (IP- or shared-token trust)",
    "description": "Workloads authenticate to peers by source IP, hostname, or a shared bearer token rather than per-workload SPIFFE/mesh identity. A compromised pod can impersonate any neighbour to backends that only check 'caller is in the cluster'.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {}
        }
    ],
    "attack_vector": "ADJACENT"
}

no_per_workload_identity_ip_or_shared_token_trust[_no_per_workload_identity_ip_or_shared_token_trust_def] if {
    not input.identity_propagated_cryptographically
}

exposures contains _no_per_workload_identity_ip_or_shared_token_trust_def if {
    count(no_per_workload_identity_ip_or_shared_token_trust) > 0
}

_flat_pod_network_no_default_deny_networkpolicy_def := {
    "name": "Flat pod network (no default-deny NetworkPolicy)",
    "description": "No namespace-scoped default-deny NetworkPolicy means any-to-any pod reachability across the cluster. A single RCE in any pod yields lateral movement to every service in every namespace.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1210",
            "attributes": {
                "justification": "Any-to-any pod reachability with no default-deny NetworkPolicy lets an adversary on one compromised pod reach vulnerable peer services and exploit them to move laterally through the cluster (Exploitation of Remote Services, T1210)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1046",
            "attributes": {
                "justification": "Without a default-deny NetworkPolicy, a compromised pod can scan the entire pod and service network and enumerate every listening service in the cluster (Network Service Discovery, T1046)."
            }
        }
    ],
    "attack_vector": "ADJACENT"
}

flat_pod_network_no_default_deny_networkpolicy[_flat_pod_network_no_default_deny_networkpolicy_def] if {
    not input.east_west_microsegmentation_enforced
}

flat_pod_network_no_default_deny_networkpolicy[_flat_pod_network_no_default_deny_networkpolicy_def] if {
    not input.east_west_within_segment_restricted
}

exposures contains _flat_pod_network_no_default_deny_networkpolicy_def if {
    count(flat_pod_network_no_default_deny_networkpolicy) > 0
}

_no_per_call_service_to_service_authorization_def := {
    "name": "No per-call service-to-service authorization",
    "description": "No AuthorizationPolicy gates east-west calls on caller identity \u2014 any mTLS-authenticated peer can reach any endpoint. A compromised low-privilege service can pivot directly to high-privilege APIs (databases, secret stores, admin endpoints).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.8,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

no_per_call_service_to_service_authorization[_no_per_call_service_to_service_authorization_def] if {
    not input.least_privilege_authorization_at_crossing
}

no_per_call_service_to_service_authorization[_no_per_call_service_to_service_authorization_def] if {
    not input.internal_interface_reauthenticates_calls
}

exposures contains _no_per_call_service_to_service_authorization_def if {
    count(no_per_call_service_to_service_authorization) > 0
}

_shared_long_lived_service_credentials_reused_everywhere_def := {
    "name": "Shared long-lived service credentials reused everywhere",
    "description": "The same long-lived API key or bearer token is baked into multiple Deployments / images / ConfigMaps. Theft from any single pod yields credentials usable across the entire service fabric, defeating any per-workload identity.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {}
        }
    ],
    "attack_vector": "LOCAL"
}

shared_long_lived_service_credentials_reused_everywhere[_shared_long_lived_service_credentials_reused_everywhere_def] if {
    input.shared_service_credentials_used == true
}

exposures contains _shared_long_lived_service_credentials_reused_everywhere_def if {
    count(shared_long_lived_service_credentials_reused_everywhere) > 0
}

_unmonitored_east_west_silent_lateral_movement_def := {
    "name": "Unmonitored east-west \u2014 silent lateral movement",
    "description": "No central capture of source/destination principals on east-west calls and no anomaly rules on new caller-callee pairs. Lateral movement leaves no trace until impact is realised; attribution is impossible after the fact.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.8,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

unmonitored_east_west_silent_lateral_movement[_unmonitored_east_west_silent_lateral_movement_def] if {
    not input.centralized_log_aggregation
}

unmonitored_east_west_silent_lateral_movement[_unmonitored_east_west_silent_lateral_movement_def] if {
    not input.access_audit_trail_enabled
}

exposures contains _unmonitored_east_west_silent_lateral_movement_def if {
    count(unmonitored_east_west_silent_lateral_movement) > 0
}

_privileged_control_plane_reachable_from_app_pods_def := {
    "name": "Privileged control-plane reachable from app pods",
    "description": "App-namespace pods can reach kube-apiserver, etcd, kubelet (10250) or cloud metadata (169.254.169.254). A single RCE escalates to cluster-admin or cloud-credential theft via the unrestricted east-west path.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.005",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.007",
            "attributes": {
                "justification": "App-namespace pods that can reach kube-apiserver, etcd or the kubelet let an adversary in a compromised workload query those container APIs to retrieve Secrets and service-account tokens (Container API, T1552.007)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1609",
            "attributes": {
                "justification": "Reachable kube-apiserver and kubelet (10250) endpoints let an adversary in an application pod use exec and run APIs to execute commands inside other containers (Container Administration Command, T1609)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

privileged_control_plane_reachable_from_app_pods[_privileged_control_plane_reachable_from_app_pods_def] if {
    not input.management_plane_isolated_from_data_plane
}

privileged_control_plane_reachable_from_app_pods[_privileged_control_plane_reachable_from_app_pods_def] if {
    not input.cloud_metadata_endpoint_blocked
}

exposures contains _privileged_control_plane_reachable_from_app_pods_def if {
    count(privileged_control_plane_reachable_from_app_pods) > 0
}
