package _dt_built_in.exposures.inter_broker_replication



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

_rogue_broker_unauthenticated_cluster_join_def := {
    "name": "Rogue broker / unauthenticated cluster join",
    "description": "The cluster lets a node join, route or replicate without proving who it is or that it may: anonymous peers are accepted (MSK Unauthenticated.Enabled=true, a Kafka listener without a sign-in), cluster routes and gateways take peers without route authorization (NATS cluster/gateway without an authorization block and without a tls block, an inter-broker principal missing from super.users or ACLs), or geo-replication connects to peer clusters without a broker-client authentication plugin (Pulsar). An attacker-controlled node joins the cluster as a peer and reads or forges replicated partitions.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565.002",
            "attributes": {}
        }
    ],
    "attack_vector": "ADJACENT"
}

rogue_broker_unauthenticated_cluster_join[_rogue_broker_unauthenticated_cluster_join_def] if {
    input.unauthenticated_cluster_join_allowed == true
}

rogue_broker_unauthenticated_cluster_join[_rogue_broker_unauthenticated_cluster_join_def] if {
    not input.cluster_route_authorization_enforced
}

rogue_broker_unauthenticated_cluster_join[_rogue_broker_unauthenticated_cluster_join_def] if {
    not input.replication_broker_auth_plugin_enabled
}

exposures contains _rogue_broker_unauthenticated_cluster_join_def if {
    count(rogue_broker_unauthenticated_cluster_join) > 0
}

_weak_default_erlang_cookie_enabling_rogue_rabbitmq_node_def := {
    "name": "Weak/default Erlang cookie enabling rogue RabbitMQ node",
    "description": "RabbitMQ cluster membership is gated by the shared Erlang cookie. A default, predictable, or world-readable .erlang.cookie lets any process presenting the value join the Erlang distribution or run rabbitmqctl, taking full cluster control and access to replicated messages \u2014 the canonical shared-secret cluster-membership weakness.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "A default/predictable or world-readable .erlang.cookie is an unsecured credential left exposed in the cluster's configuration/filesystem; an adversary reads or guesses it to authenticate to the Erlang distribution and join the RabbitMQ cluster."
            }
        }
    ],
    "attack_vector": "ADJACENT"
}

weak_default_erlang_cookie_enabling_rogue_rabbitmq_node[_weak_default_erlang_cookie_enabling_rogue_rabbitmq_node_def] if {
    not input.erlang_cookie_value_non_default
}

weak_default_erlang_cookie_enabling_rogue_rabbitmq_node[_weak_default_erlang_cookie_enabling_rogue_rabbitmq_node_def] if {
    not input.erlang_cookie_file_permissions_restricted
}

exposures contains _weak_default_erlang_cookie_enabling_rogue_rabbitmq_node_def if {
    count(weak_default_erlang_cookie_enabling_rogue_rabbitmq_node) > 0
}

_over_broad_replication_mirror_credentials_def := {
    "name": "Over-broad replication / mirror credentials",
    "description": "MirrorMaker/federation/shovel principals granted broad ALL/admin or shared with application principals mean a compromised mirror process can read or write arbitrary topics/queues across both source and target clusters, far beyond what replication needs. The replication identity's scope governs the blast radius of any mirror-process compromise.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1078",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

over_broad_replication_mirror_credentials[_over_broad_replication_mirror_credentials_def] if {
    not input.replication_principal_least_privilege
}

over_broad_replication_mirror_credentials[_over_broad_replication_mirror_credentials_def] if {
    not input.replication_credentials_dedicated_not_shared
}

exposures contains _over_broad_replication_mirror_credentials_def if {
    count(over_broad_replication_mirror_credentials) > 0
}

_untrusted_spoofed_federation_or_geo_replication_peer_def := {
    "name": "Untrusted / spoofed federation or geo-replication peer",
    "description": "An over-broad CA trust store, wildcard/unbounded peer acceptance, or remote peers not verified to be the named cluster they are registered as let an untrusted (or attacker-impersonated) cluster participate in federation/geo-replication, injecting or exfiltrating messages across the cross-cluster trust boundary \u2014 a data-residency breach as replicated data crosses into an unintended cluster.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Where the brokers don't verify that a peer is the cluster it is registered as, a system of the adversary poses as that peer and receives the replicated messages (Adversary-in-the-Middle, T1557)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565",
            "attributes": {
                "justification": "An untrusted cluster that was let in puts messages of its own into the replicated data (Data Manipulation, T1565)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

untrusted_spoofed_federation_or_geo_replication_peer[_untrusted_spoofed_federation_or_geo_replication_peer_def] if {
    not input.federation_peers_explicitly_allowlisted
}

untrusted_spoofed_federation_or_geo_replication_peer[_untrusted_spoofed_federation_or_geo_replication_peer_def] if {
    not input.federation_ca_trust_scoped
}

untrusted_spoofed_federation_or_geo_replication_peer[_untrusted_spoofed_federation_or_geo_replication_peer_def] if {
    not input.remote_peer_endpoint_verified
}

exposures contains _untrusted_spoofed_federation_or_geo_replication_peer_def if {
    count(untrusted_spoofed_federation_or_geo_replication_peer) > 0
}

_replication_credential_erlang_cookie_exposure_at_rest_def := {
    "name": "Replication credential / Erlang-cookie exposure at rest",
    "description": "Replication URIs with embedded credentials (RabbitMQ federation/shovel amqps URIs), MirrorMaker keystore passwords in plaintext config, or a loosely-permissioned Erlang cookie on disk give an attacker the standing credentials to impersonate the replication path or join the cluster.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552.001",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {}
        }
    ],
    "attack_vector": "LOCAL"
}

replication_credential_erlang_cookie_exposure_at_rest[_replication_credential_erlang_cookie_exposure_at_rest_def] if {
    input.replication_credentials_embedded_in_uri == true
}

replication_credential_erlang_cookie_exposure_at_rest[_replication_credential_erlang_cookie_exposure_at_rest_def] if {
    not input.replication_credentials_externalized_from_config
}

replication_credential_erlang_cookie_exposure_at_rest[_replication_credential_erlang_cookie_exposure_at_rest_def] if {
    not input.secrets_stored_in_secret_manager
}

replication_credential_erlang_cookie_exposure_at_rest[_replication_credential_erlang_cookie_exposure_at_rest_def] if {
    not input.config_file_permissions_hardened
}

replication_credential_erlang_cookie_exposure_at_rest[_replication_credential_erlang_cookie_exposure_at_rest_def] if {
    not input.erlang_cookie_file_permissions_restricted
}

replication_credential_erlang_cookie_exposure_at_rest[_replication_credential_erlang_cookie_exposure_at_rest_def] if {
    not input.erlang_cookie_value_non_default
}

exposures contains _replication_credential_erlang_cookie_exposure_at_rest_def if {
    count(replication_credential_erlang_cookie_exposure_at_rest) > 0
}

_inter_broker_listener_not_network_isolated_def := {
    "name": "Inter-broker listener not network-isolated",
    "description": "The inter-broker/replication listener is bound to a public or client-facing interface (0.0.0.0, single shared listener) rather than a private interface firewalled to peer nodes only. A broadly reachable replication port \u2014 even when TLS \u2014 invites rogue-join and sniffing attempts from outside the cluster's trust zone.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

inter_broker_listener_not_network_isolated[_inter_broker_listener_not_network_isolated_def] if {
    not input.inter_broker_listener_network_isolated
}

inter_broker_listener_not_network_isolated[_inter_broker_listener_not_network_isolated_def] if {
    input.replication_listener_internet_reachable == true
}

inter_broker_listener_not_network_isolated[_inter_broker_listener_not_network_isolated_def] if {
    not input.inter_broker_listener_separate_from_client
}

exposures contains _inter_broker_listener_not_network_isolated_def if {
    count(inter_broker_listener_not_network_isolated) > 0
}
