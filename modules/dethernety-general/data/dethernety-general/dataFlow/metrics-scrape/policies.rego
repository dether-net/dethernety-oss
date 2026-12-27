package _dt_built_in.exposures.metrics_scrape



_connection_cleartext_def := {
    "name": "Cleartext connection",
    "description": "The connection carries its data without encryption: anyone on the network path can read it and change it.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.9,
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
    "score": 5.3,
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
    "score": 5.3,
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
    "score": 4.8,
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
    "criticality": "medium",
    "score": 5.9,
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

_unauthenticated_metrics_endpoint_exposure_def := {
    "name": "Unauthenticated /metrics endpoint exposure",
    "description": "node_exporter and most exporters serve /metrics with no auth and no --web.config.file by default; an open, broadly-reachable endpoint lets anyone who can route to it pull internal counters, build/version info (go_info, *_build_info), process and environment detail, internal hostnames/IPs, and any accidentally-labelled secret. The flow's server side fails to authenticate the puller, so reconnaissance and info-leak follow.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "Exporters that accidentally embed secrets in metric labels serve those credentials in plaintext to anyone who can read the unauthenticated /metrics endpoint (Unsecured Credentials, T1552)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

unauthenticated_metrics_endpoint_exposure[_unauthenticated_metrics_endpoint_exposure_def] if {
    not input.exporter_endpoint_authenticated
    not input.exporter_endpoint_network_restricted
}

exposures contains _unauthenticated_metrics_endpoint_exposure_def if {
    count(unauthenticated_metrics_endpoint_exposure) > 0
}

_sensitive_data_leaked_in_metric_labels_def := {
    "name": "Sensitive data leaked in metric labels",
    "description": "The Prometheus security model assumes /metrics readers are untrusted, yet label values often carry secrets, credentials, internal hostnames/IPs, or environment data. On any reachable endpoint this is a direct confidentiality breach of data in motion across the scrape flow, independent of whether the cardinality is bounded.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1592",
            "attributes": {
                "justification": "Sensitive label values (internal hostnames/IPs, build/version, environment data) exposed on a reachable /metrics endpoint provide adversary-usable host/environment information \u2014 Gather Victim Host Information."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

sensitive_data_leaked_in_metric_labels[_sensitive_data_leaked_in_metric_labels_def] if {
    not input.metric_labels_free_of_sensitive_data
}

sensitive_data_leaked_in_metric_labels[_sensitive_data_leaked_in_metric_labels_def] if {
    not input.sensitive_data_masking_enabled
}

exposures contains _sensitive_data_leaked_in_metric_labels_def if {
    count(sensitive_data_leaked_in_metric_labels) > 0
}

_cardinality_bomb_tsdb_resource_exhaustion_def := {
    "name": "Cardinality bomb / TSDB resource exhaustion",
    "description": "All six scrape guards (sample_limit, label_limit, label_name_length_limit, label_value_length_limit, target_limit, body_size_limit) default to 0/unset, so Prometheus trusts whatever volume an untrusted or compromised target returns. A malicious target ships millions of high-cardinality series or oversized labels/body, OOMing or exhausting the TSDB \u2014 a denial of service against the monitoring plane.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

cardinality_bomb_tsdb_resource_exhaustion[_cardinality_bomb_tsdb_resource_exhaustion_def] if {
    not input.scrape_sample_and_label_limits_set
}

cardinality_bomb_tsdb_resource_exhaustion[_cardinality_bomb_tsdb_resource_exhaustion_def] if {
    not input.scrape_body_size_limit_set
}

exposures contains _cardinality_bomb_tsdb_resource_exhaustion_def if {
    count(cardinality_bomb_tsdb_resource_exhaustion) > 0
}

_ssrf_via_editable_scrape_config_service_discovery_def := {
    "name": "SSRF via editable scrape config / service discovery",
    "description": "Scrape targets are determined entirely by scrape_config + service discovery (http_sd/file_sd/Consul) + relabeling. Any party able to edit SD data or relabel rules can point Prometheus \u2014 or a proxying exporter like Blackbox/SNMP \u2014 at arbitrary internal URLs, reaching internal services and leaking client-side basic_auth secrets. The flow fails to constrain who authorizes its destinations.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1187",
            "attributes": {
                "justification": "Whoever can edit the service discovery data or the relabel rules chooses where the scraper connects, and it sends a basic_auth secret there by itself, if one is set (Forced Authentication, T1187)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1210",
            "attributes": {
                "justification": "Whoever can edit the service discovery data or the relabel rules can misuse Prometheus or a proxying exporter to get at internal services that they can't reach themselves (Exploitation of Remote Services, T1210)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

ssrf_via_editable_scrape_config_service_discovery[_ssrf_via_editable_scrape_config_service_discovery_def] if {
    not input.scrape_config_edit_restricted
}

ssrf_via_editable_scrape_config_service_discovery[_ssrf_via_editable_scrape_config_service_discovery_def] if {
    not input.service_discovery_source_trusted
}

ssrf_via_editable_scrape_config_service_discovery[_ssrf_via_editable_scrape_config_service_discovery_def] if {
    not input.proxying_exporter_target_allowlisted
}

exposures contains _ssrf_via_editable_scrape_config_service_discovery_def if {
    count(ssrf_via_editable_scrape_config_service_discovery) > 0
}

_metrics_not_network_restricted_to_the_monitoring_segment_def := {
    "name": "/metrics not network-restricted to the monitoring segment",
    "description": "The Prometheus security model explicitly warns that instrumented-binary /metrics endpoints must not be exposed to public networks. When the exporter binds 0.0.0.0 with no firewall/security-group/network-policy limiting ingress to the Prometheus server, the endpoint's primary mitigation (network restriction) is absent and the open-endpoint exposure becomes internet-reachable.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1592",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1595",
            "attributes": {
                "justification": "An adversary on the internet can probe an exporter that is not network restricted and read details about your environment from its /metrics endpoint."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

metrics_not_network_restricted_to_the_monitoring_segment[_metrics_not_network_restricted_to_the_monitoring_segment_def] if {
    not input.exporter_endpoint_network_restricted
}

exposures contains _metrics_not_network_restricted_to_the_monitoring_segment_def if {
    count(metrics_not_network_restricted_to_the_monitoring_segment) > 0
}
