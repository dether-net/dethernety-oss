package _dt_built_in.exposures.http_s_request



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

_connection_hsts_missing_def := {
    "name": "Browser can be sent to plain HTTP first",
    "description": "Without a long-lived Strict-Transport-Security header, a browser's first request can go to plain HTTP, where an adversary on the path can strip the redirect to HTTPS.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1689",
            "attributes": {
                "justification": "TLS stripping downgrades the browser's first request to plain HTTP when HSTS is missing or short."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Stripping the redirect needs an adversary between the browser and the server."
            }
        }
    ],
    "attack_vector": "NETWORK",
    "question_key": "hsts"
}

connection_hsts_missing[_connection_hsts_missing_def] if {
    input.encryption_in_transit in ["optional", "required"]
    input.hsts in ["shorter", "none"]
}

exposures contains _connection_hsts_missing_def if {
    count(connection_hsts_missing) > 0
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

_connection_answers_not_recorded_order := ["Encryption in transit", "Minimum version", "Key exchange", "Server certificate", "Ciphers", "HSTS"]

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

connection_answers_not_recorded contains "HSTS" if {
    input.encryption_in_transit in ["optional", "required"]
    not object.get(input, "hsts", null) in ["one_year_or_more", "shorter", "none"]
}

exposures contains connection_answers_not_recorded_finding if {
    count(connection_answers_not_recorded) > 0
    connection_answers_not_recorded_missing := [connection_answers_not_recorded_label | connection_answers_not_recorded_label := _connection_answers_not_recorded_order[_]; connection_answers_not_recorded[connection_answers_not_recorded_label]]
    connection_answers_not_recorded_finding := object.union(_connection_answers_not_recorded_def, {"description": sprintf("%s Missing: %s.", [_connection_answers_not_recorded_def.description, concat(", ", connection_answers_not_recorded_missing)])})
}

_missing_weak_content_security_policy_enabling_xss_def := {
    "name": "Missing/weak Content-Security-Policy enabling XSS",
    "description": "When CSP is absent or weakened by 'unsafe-inline' / 'unsafe-eval' / wildcard script-src (and X-Content-Type-Options: nosniff is missing to permit MIME-confusion script execution), reflected/stored/DOM XSS payloads run in the victim's browser with full session authority.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1059.007",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

missing_weak_content_security_policy_enabling_xss[_missing_weak_content_security_policy_enabling_xss_def] if {
    not input.content_security_policy_enforced
}

missing_weak_content_security_policy_enabling_xss[_missing_weak_content_security_policy_enabling_xss_def] if {
    input.csp_allows_unsafe_inline_or_eval == true
}

missing_weak_content_security_policy_enabling_xss[_missing_weak_content_security_policy_enabling_xss_def] if {
    not input.x_content_type_options_nosniff_set
}

exposures contains _missing_weak_content_security_policy_enabling_xss_def if {
    count(missing_weak_content_security_policy_enabling_xss) > 0
}

_clickjacking_via_missing_frame_ancestors_x_frame_options_def := {
    "name": "Clickjacking via missing frame-ancestors / X-Frame-Options",
    "description": "Without CSP frame-ancestors 'none' or X-Frame-Options: DENY/SAMEORIGIN, an attacker page frames the authenticated UI and hijacks click events to perform state-changing actions as the victim.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.4,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

clickjacking_via_missing_frame_ancestors_x_frame_options[_clickjacking_via_missing_frame_ancestors_x_frame_options_def] if {
    not input.frame_ancestors_or_x_frame_options_restricted
}

exposures contains _clickjacking_via_missing_frame_ancestors_x_frame_options_def if {
    count(clickjacking_via_missing_frame_ancestors_x_frame_options) > 0
}

_permissive_cors_allowing_cross_origin_data_theft_def := {
    "name": "Permissive CORS allowing cross-origin data theft",
    "description": "A reflected Origin without allow-list validation, or accepting 'null', lets any origin read authenticated JSON responses cross-site if credentials are allowed too, defeating same-origin protection. With Access-Control-Allow-Origin set to '*', any origin can read the responses to requests without credentials; browsers refuse it for requests with them.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

permissive_cors_allowing_cross_origin_data_theft[_permissive_cors_allowing_cross_origin_data_theft_def] if {
    not input.cors_origin_allowlist_strict
}

permissive_cors_allowing_cross_origin_data_theft[_permissive_cors_allowing_cross_origin_data_theft_def] if {
    input.cors_credentials_with_wildcard_origin == true
}

exposures contains _permissive_cors_allowing_cross_origin_data_theft_def if {
    count(permissive_cors_allowing_cross_origin_data_theft) > 0
}

_missing_csrf_protection_on_state_changing_requests_def := {
    "name": "Missing CSRF protection on state-changing requests",
    "description": "Absent anti-CSRF tokens, strict Content-Type validation, and SameSite=Strict/Lax cookies, an attacker page triggers POST/PUT/PATCH/DELETE requests with the victim's ambient session cookies, performing actions in their name.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

missing_csrf_protection_on_state_changing_requests[_missing_csrf_protection_on_state_changing_requests_def] if {
    not input.csrf_token_or_double_submit_enforced
}

missing_csrf_protection_on_state_changing_requests[_missing_csrf_protection_on_state_changing_requests_def] if {
    not input.samesite_attribute_set
}

missing_csrf_protection_on_state_changing_requests[_missing_csrf_protection_on_state_changing_requests_def] if {
    not input.content_type_strict_validation
}

exposures contains _missing_csrf_protection_on_state_changing_requests_def if {
    count(missing_csrf_protection_on_state_changing_requests) > 0
}

_session_cookies_missing_httponly_secure_samesite_def := {
    "name": "Session cookies missing HttpOnly / Secure / SameSite",
    "description": "Auth cookies without HttpOnly are readable from JavaScript on any XSS, without Secure they leak over plaintext HTTP, and without SameSite they ride cross-site requests \u2014 each missing attribute opens a documented session-hijack or CSRF path.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1539",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

session_cookies_missing_httponly_secure_samesite[_session_cookies_missing_httponly_secure_samesite_def] if {
    not input.cookie_httponly_flag
}

session_cookies_missing_httponly_secure_samesite[_session_cookies_missing_httponly_secure_samesite_def] if {
    not input.cookie_secure_flag
}

session_cookies_missing_httponly_secure_samesite[_session_cookies_missing_httponly_secure_samesite_def] if {
    not input.samesite_attribute_set
}

exposures contains _session_cookies_missing_httponly_secure_samesite_def if {
    count(session_cookies_missing_httponly_secure_samesite) > 0
}

_http_request_smuggling_cl_te_te_cl_h2_desync_def := {
    "name": "HTTP request smuggling (CL.TE / TE.CL / H2 desync)",
    "description": "Front-end CDN/proxy and back-end origin disagree on Content-Length vs Transfer-Encoding (or on HTTP/2-to-HTTP/1 downgrade framing), letting an attacker smuggle a follow-up request that bypasses edge auth/WAF, poisons the cache, and hijacks other users' sessions.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1190",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

http_request_smuggling_cl_te_te_cl_h2_desync[_http_request_smuggling_cl_te_te_cl_h2_desync_def] if {
    not input.request_framing_normalized_front_back
}

exposures contains _http_request_smuggling_cl_te_te_cl_h2_desync_def if {
    count(http_request_smuggling_cl_te_te_cl_h2_desync) > 0
}

_permissive_http_methods_verb_tampering_trace_track_def := {
    "name": "Permissive HTTP methods / verb tampering (TRACE/TRACK)",
    "description": "Endpoints accepting TRACE/TRACK enable cross-site tracing and cookie reflection; arbitrary unsupported verbs slipping through can bypass auth filters scoped only to GET/POST, granting unintended access.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1190",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

permissive_http_methods_verb_tampering_trace_track[_permissive_http_methods_verb_tampering_trace_track_def] if {
    not input.http_method_allow_list_enforced
}

permissive_http_methods_verb_tampering_trace_track[_permissive_http_methods_verb_tampering_trace_track_def] if {
    not input.trace_track_methods_blocked
}

exposures contains _permissive_http_methods_verb_tampering_trace_track_def if {
    count(permissive_http_methods_verb_tampering_trace_track) > 0
}

_waf_in_detect_only_absent_on_public_web_flow_def := {
    "name": "WAF in detect-only / absent on public web flow",
    "description": "With no WAF or a WAF left in monitor/detect-only mode (or anomaly threshold tuned high enough to never block), injection, XSS, and command payloads in request parameters/headers/body reach the back-end interpreter unimpeded.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1190",
            "attributes": {
                "justification": "A WAF in detect-only / absent on the public web flow leaves injection, XSS, and command payloads in client requests to reach the back-end interpreter \u2014 the textbook Exploit Public-Facing Application path."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

waf_in_detect_only_absent_on_public_web_flow[_waf_in_detect_only_absent_on_public_web_flow_def] if {
    not input.waf_active_blocking_on_public_web
}

exposures contains _waf_in_detect_only_absent_on_public_web_flow_def if {
    count(waf_in_detect_only_absent_on_public_web_flow) > 0
}

_oversized_request_bodies_enabling_resource_exhaustion_def := {
    "name": "Oversized request bodies enabling resource exhaustion",
    "description": "Without an edge-enforced request-body size limit (e.g. nginx client_max_body_size), or without limits on JSON depth and the size after decompression at the edge or in the application, a single client can submit unbounded uploads or JSON/decompression bombs that exhaust memory, disk, or CPU at the edge or origin.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 5.9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499.003",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

oversized_request_bodies_enabling_resource_exhaustion[_oversized_request_bodies_enabling_resource_exhaustion_def] if {
    not input.request_size_and_complexity_limits_enforced
}

exposures contains _oversized_request_bodies_enabling_resource_exhaustion_def if {
    count(oversized_request_bodies_enabling_resource_exhaustion) > 0
}
