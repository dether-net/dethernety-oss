package _dt_built_in.exposures.message_publish_consume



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

_anonymous_unauthenticated_broker_access_def := {
    "name": "Anonymous / unauthenticated broker access",
    "description": "The flow fails to authenticate its endpoints: a PLAINTEXT/anonymous Kafka listener, Mosquitto allow_anonymous true, or a remotely reachable RabbitMQ guest/guest lets any client connect and produce/consume without proving identity, enabling injection, replay and tampering of the message channel.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565",
            "attributes": {
                "justification": "An anonymous Kafka listener, Mosquitto allow_anonymous or reachable RabbitMQ guest account lets any client publish, so an adversary can inject or alter events that downstream consumers trust and act on (Data Manipulation, T1565)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

anonymous_unauthenticated_broker_access[_anonymous_unauthenticated_broker_access_def] if {
    not input.broker_client_authentication_required
}

anonymous_unauthenticated_broker_access[_anonymous_unauthenticated_broker_access_def] if {
    not input.anonymous_broker_access_disabled
}

exposures contains _anonymous_unauthenticated_broker_access_def if {
    count(anonymous_unauthenticated_broker_access) > 0
}

_wildcard_missing_topic_authorization_def := {
    "name": "Wildcard / missing topic authorization",
    "description": "The crossing enforces authentication without scoped authorization: a default-allow authorizer (Kafka allow.everyone.if.no.acl.found=true, no Mosquitto acl_file) or a universal grant (Kafka User:*/Topic:*, RabbitMQ '.*'/'.*'/'.*', NATS '>') gives any authenticated client full read/write across all topics/queues/subjects, defeating least-privilege.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213",
            "attributes": {
                "justification": "Default-allow authorizers or universal grants let any client subscribe to every topic and read the business data the broker holds and shares between services, collecting it from that repository (Data from Information Repositories, T1213)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1565",
            "attributes": {
                "justification": "Universal topic write grants let any client publish into, or overwrite retained messages on, every topic, manipulating the data other services consume (Data Manipulation, T1565)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

wildcard_missing_topic_authorization[_wildcard_missing_topic_authorization_def] if {
    not input.topic_authorization_enforced
}

wildcard_missing_topic_authorization[_wildcard_missing_topic_authorization_def] if {
    input.default_allow_authorizer == true
}

wildcard_missing_topic_authorization[_wildcard_missing_topic_authorization_def] if {
    input.wildcard_topic_acl_present == true
}

exposures contains _wildcard_missing_topic_authorization_def if {
    count(wildcard_missing_topic_authorization) > 0
}

_shared_static_broker_credential_theft_def := {
    "name": "Shared static broker credential theft",
    "description": "A single shared static broker credential (SASL/nkey/token) reused across all services and embedded in code/images, once leaked, grants any holder the full access of every service, with no per-service scoping or revocation, so one disclosure compromises the entire flow's identity surface.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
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
            "value": "T1078",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

shared_static_broker_credential_theft[_shared_static_broker_credential_theft_def] if {
    input.shared_static_broker_credential_in_use == true
}

shared_static_broker_credential_theft[_shared_static_broker_credential_theft_def] if {
    not input.per_service_broker_credentials_used
}

shared_static_broker_credential_theft[_shared_static_broker_credential_theft_def] if {
    not input.broker_credentials_externalized
}

exposures contains _shared_static_broker_credential_theft_def if {
    count(shared_static_broker_credential_theft) > 0
}

_mass_unauthorized_consumption_def := {
    "name": "Mass unauthorized consumption",
    "description": "Without consumer-group/read authorization (no READ on Topic + Group, NATS subscribe scoped to '>'), an authenticated-but-unscoped client joins a consumer group or subscribes broadly and drains topics it should never read, exfiltrating the entire event stream in motion.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1213",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

mass_unauthorized_consumption[_mass_unauthorized_consumption_def] if {
    not input.consumer_group_read_authorization_enforced
}

mass_unauthorized_consumption[_mass_unauthorized_consumption_def] if {
    not input.subscribe_scope_least_privilege
}

exposures contains _mass_unauthorized_consumption_def if {
    count(mass_unauthorized_consumption) > 0
}

_unsafe_message_deserialization_rce_def := {
    "name": "Unsafe message deserialization -> RCE",
    "description": "A consumer that reflectively/polymorphically deserializes untrusted message bodies (Java ObjectInputStream, jsonpickle, pickle, Jackson default typing) without schema validation executes attacker gadget chains carried as payload, yielding remote code execution on the consumer (CWE-502).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1210",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

unsafe_message_deserialization_rce[_unsafe_message_deserialization_rce_def] if {
    not input.safe_deserialization_enforced
}

unsafe_message_deserialization_rce[_unsafe_message_deserialization_rce_def] if {
    input.unsafe_polymorphic_deserialization_used == true
}

unsafe_message_deserialization_rce[_unsafe_message_deserialization_rce_def] if {
    not input.message_schema_validation_enabled
}

exposures contains _unsafe_message_deserialization_rce_def if {
    count(unsafe_message_deserialization_rce) > 0
}

_pii_secrets_in_messages_and_broker_logs_def := {
    "name": "PII / secrets in messages and broker logs",
    "description": "Sensitive values echoed unmasked into broker and consumer logs, or message data and log lines kept with long or unbounded retention, are readable by anyone with broker or log access: a data-exposure path independent of transport encryption that violates data minimisation at the hop.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1654",
            "attributes": {
                "justification": "Where sensitive values are written unmasked into broker or consumer logs, anyone who can read the logs finds them (Log Enumeration, T1654)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "Where messages or log lines are kept for a long time or without a limit, an adversary with access to the broker or the logs can look for secrets in them (Unsecured Credentials, T1552)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

pii_secrets_in_messages_and_broker_logs[_pii_secrets_in_messages_and_broker_logs_def] if {
    not input.sensitive_data_masking_enabled
}

pii_secrets_in_messages_and_broker_logs[_pii_secrets_in_messages_and_broker_logs_def] if {
    not input.message_log_retention_bounded
}

exposures contains _pii_secrets_in_messages_and_broker_logs_def if {
    count(pii_secrets_in_messages_and_broker_logs) > 0
}

_publicly_reachable_broker_listener_def := {
    "name": "Publicly reachable broker listener",
    "description": "A broker port (9092/9093/5672/1883/4222/6650) bound to 0.0.0.0 and routable from the internet turns every other weakness (anonymous access, default creds, oversized payloads) into a remotely exploitable one and invites resource-exhaustion DoS against the flow's availability.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499.002",
            "attributes": {
                "justification": "An adversary on the internet floods the open listener until the broker can't serve its clients any more (Endpoint Denial of Service: Service Exhaustion Flood, T1499.002)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

publicly_reachable_broker_listener[_publicly_reachable_broker_listener_def] if {
    not input.broker_listener_network_restricted
}

publicly_reachable_broker_listener[_publicly_reachable_broker_listener_def] if {
    input.broker_listener_internet_reachable == true
}

publicly_reachable_broker_listener[_publicly_reachable_broker_listener_def] if {
    not input.broker_listener_network_restricted
    not input.message_size_limit_bounded
}

exposures contains _publicly_reachable_broker_listener_def if {
    count(publicly_reachable_broker_listener) > 0
}
