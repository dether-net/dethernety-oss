package _dt_built_in.exposures.authentication_exchange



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

_authorization_code_interception_and_replay_def := {
    "name": "Authorization code interception and replay",
    "description": "An authorization code leaks via referrer, mixed-up clients, or a malicious app on the device, and is then exchanged at /token for full credentials because the flow lacks PKCE binding or the code is accepted more than once. The attacker obtains access and ID tokens for the victim's session.",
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
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1528",
            "attributes": {
                "justification": "An authorization code leaked via Referer, client mix-up or a malicious app can be exchanged at /token when PKCE is absent or codes are reusable, giving the adversary the victim's access token (Steal Application Access Token, T1528)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

authorization_code_interception_and_replay[_authorization_code_interception_and_replay_def] if {
    not input.pkce_required
}

authorization_code_interception_and_replay[_authorization_code_interception_and_replay_def] if {
    not input.code_single_use_enforced
}

authorization_code_interception_and_replay[_authorization_code_interception_and_replay_def] if {
    input.authorization_code_ttl_seconds > 120
}

exposures contains _authorization_code_interception_and_replay_def if {
    count(authorization_code_interception_and_replay) > 0
}

_pkce_downgrade_attack_def := {
    "name": "PKCE downgrade attack",
    "description": "An active MITM forces the client (or IdP) to fall back to code_challenge_method=plain or to omit PKCE entirely, turning the eavesdropped challenge into a usable verifier. Defeats the only binding that ties the code to the legitimate client instance.",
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
                "justification": "Adversary-in-the-Middle on the authorization redirect chain forces a PKCE-method downgrade so the intercepted code_challenge becomes a usable code_verifier at /token."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1689",
            "attributes": {
                "justification": "The downgrade itself is a defense impairment \u2014 the client/IdP is coerced off the S256-only enforcement that would have bound the code to a verifier the attacker cannot derive."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

pkce_downgrade_attack[_pkce_downgrade_attack_def] if {
    not input.pkce_method_s256_required
}

pkce_downgrade_attack[_pkce_downgrade_attack_def] if {
    input.code_challenge_method_plain_accepted == true
}

exposures contains _pkce_downgrade_attack_def if {
    count(pkce_downgrade_attack) > 0
}

_id_token_replay_via_missing_or_unchecked_nonce_def := {
    "name": "ID Token replay via missing or unchecked nonce",
    "description": "The RP generates a nonce but never compares it against the id_token's nonce claim (or omits it entirely), so a captured ID Token can be replayed into a different user-agent session and the RP cannot detect the substitution. A canonical OIDC implementation bug.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

id_token_replay_via_missing_or_unchecked_nonce[_id_token_replay_via_missing_or_unchecked_nonce_def] if {
    not input.oidc_nonce_validated
}

exposures contains _id_token_replay_via_missing_or_unchecked_nonce_def if {
    count(id_token_replay_via_missing_or_unchecked_nonce) > 0
}

_login_csrf_via_missing_or_unbound_state_parameter_def := {
    "name": "Login CSRF via missing or unbound state parameter",
    "description": "Without a high-entropy state value bound to the user-agent session and verified on /callback, an attacker can splice their own /authorize response into the victim's browser, fixing the victim into the attacker's identity (or harvesting the victim's code). The classic CSRF-on-the-authentication-response failure RFC 6749 \u00a710.12 calls out.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.1,
    "exploited_by": [],
    "attack_vector": "NETWORK"
}

login_csrf_via_missing_or_unbound_state_parameter[_login_csrf_via_missing_or_unbound_state_parameter_def] if {
    not input.oauth_state_bound_and_verified
}

exposures contains _login_csrf_via_missing_or_unbound_state_parameter_def if {
    count(login_csrf_via_missing_or_unbound_state_parameter) > 0
}

_redirect_uri_pattern_match_open_redirect_exploit_def := {
    "name": "redirect_uri pattern-match / open-redirect exploit",
    "description": "Wildcard, regex, prefix, or normalised redirect_uri matching at the IdP \u2014 or an open redirect on the RP's post-login returnTo \u2014 lets the attacker steer the authorization response to an attacker origin and capture the code or fragment-mode token. Repeatedly the root cause of real-world OAuth incidents.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1528",
            "attributes": {
                "justification": "Loose redirect_uri matching or an open returnTo redirect sends the authorization response to an attacker origin, delivering the victim's code or token straight to the adversary (Steal Application Access Token, T1528)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

redirect_uri_pattern_match_open_redirect_exploit[_redirect_uri_pattern_match_open_redirect_exploit_def] if {
    not input.redirect_uri_exact_match_enforced
}

redirect_uri_pattern_match_open_redirect_exploit[_redirect_uri_pattern_match_open_redirect_exploit_def] if {
    not input.post_login_returnto_allowlisted
}

exposures contains _redirect_uri_pattern_match_open_redirect_exploit_def if {
    count(redirect_uri_pattern_match_open_redirect_exploit) > 0
}

_saml_signature_wrapping_replay_and_audience_confusion_def := {
    "name": "SAML signature wrapping, replay, and audience confusion",
    "description": "Tampered SAMLResponse wraps the original signed Assertion inside attacker XML, replays a still-valid AssertionID, or presents an assertion intended for another SP whose AudienceRestriction is not strictly checked. Any one missing check (signature, AudienceRestriction == SP EntityID, Recipient/InResponseTo, seen-AssertionID cache) yields full SP impersonation.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1606",
            "attributes": {
                "justification": "XML signature wrapping places attacker-authored assertion content beside a genuine signed element so the service provider accepts forged claims, producing a forged SAML credential (Forge Web Credentials, T1606)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

saml_signature_wrapping_replay_and_audience_confusion[_saml_signature_wrapping_replay_and_audience_confusion_def] if {
    not input.saml_assertion_signature_verified
}

saml_signature_wrapping_replay_and_audience_confusion[_saml_signature_wrapping_replay_and_audience_confusion_def] if {
    not input.saml_audience_restriction_strict
}

saml_signature_wrapping_replay_and_audience_confusion[_saml_signature_wrapping_replay_and_audience_confusion_def] if {
    not input.saml_recipient_inresponseto_matched
}

saml_signature_wrapping_replay_and_audience_confusion[_saml_signature_wrapping_replay_and_audience_confusion_def] if {
    not input.saml_assertion_replay_cache_active
}

exposures contains _saml_signature_wrapping_replay_and_audience_confusion_def if {
    count(saml_signature_wrapping_replay_and_audience_confusion) > 0
}

_phishing_driven_mfa_bypass_via_aitm_reverse_proxy_def := {
    "name": "Phishing-driven MFA bypass via AiTM reverse proxy",
    "description": "An Evilginx-class reverse-proxy phishing kit relays the full handshake in real time, captures session cookies and bearer tokens after the second factor completes, and replays them from attacker infrastructure. Defeated only by phishing-resistant authenticators (WebAuthn) and sender-constrained tokens (mTLS / DPoP).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1539",
            "attributes": {
                "justification": "Phishable MFA on the exchange lets an adversary-in-the-middle proxy relay the sign-in in real time and capture the session cookie issued after the second factor."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

phishing_driven_mfa_bypass_via_aitm_reverse_proxy[_phishing_driven_mfa_bypass_via_aitm_reverse_proxy_def] if {
    not input.phishing_resistant_authenticator_required
}

phishing_driven_mfa_bypass_via_aitm_reverse_proxy[_phishing_driven_mfa_bypass_via_aitm_reverse_proxy_def] if {
    not input.sender_constrained
}

exposures contains _phishing_driven_mfa_bypass_via_aitm_reverse_proxy_def if {
    count(phishing_driven_mfa_bypass_via_aitm_reverse_proxy) > 0
}

_credential_stuffing_and_online_brute_force_def := {
    "name": "Credential stuffing and online brute force",
    "description": "An authentication endpoint without per-account and per-IP throttling, progressive delay, or CAPTCHA escalation allows mass replay of breached credential pairs or password guessing against privileged accounts. Per-IP-only limits are defeated by distributed botnets.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110.004",
            "attributes": {}
        }
    ],
    "attack_vector": "NETWORK"
}

credential_stuffing_and_online_brute_force[_credential_stuffing_and_online_brute_force_def] if {
    not input.rate_limiting_or_lockout_enabled
}

credential_stuffing_and_online_brute_force[_credential_stuffing_and_online_brute_force_def] if {
    not input.breached_password_screening_enabled
}

exposures contains _credential_stuffing_and_online_brute_force_def if {
    count(credential_stuffing_and_online_brute_force) > 0
}

_secrets_in_url_leaking_via_referer_logs_and_browser_history_def := {
    "name": "Secrets in URL leaking via Referer, logs, and browser history",
    "description": "Passwords, authorization codes, ID tokens, access tokens, or SAMLResponse carried in URL query strings end up in proxy/access logs, Referer headers to third-party origins, and shared browser history \u2014 exposing post-hoc what TLS protected in flight. Belongs in POST bodies or Authorization headers only.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1552",
            "attributes": {
                "justification": "Passwords, authorization codes and tokens carried in query strings are written into proxy and access logs and browser history, leaving plaintext credentials an adversary can harvest from those locations (Unsecured Credentials, T1552)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

secrets_in_url_leaking_via_referer_logs_and_browser_history[_secrets_in_url_leaking_via_referer_logs_and_browser_history_def] if {
    input.transmitted_in_url_or_query == true
}

secrets_in_url_leaking_via_referer_logs_and_browser_history[_secrets_in_url_leaking_via_referer_logs_and_browser_history_def] if {
    not input.secrets_masked_in_logs
}

exposures contains _secrets_in_url_leaking_via_referer_logs_and_browser_history_def if {
    count(secrets_in_url_leaking_via_referer_logs_and_browser_history) > 0
}

_bearer_access_token_theft_and_replay_from_a_different_sender_def := {
    "name": "Bearer access token theft and replay from a different sender",
    "description": "An unbound bearer access token, or the application's session cookie where the sign-in gives out no access token, exfiltrated via XSS, log leak, malicious proxy, or browser extension is replayed from attacker infrastructure because the token or cookie carries no proof-of-possession (no mTLS x5t#S256 or DPoP jkt cnf claim). Long lifetime amplifies blast radius.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {}
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.004",
            "attributes": {
                "justification": "Where the sign-in gives out only a session cookie and no access token, an adversary uses the stolen cookie from a machine of their own, because nothing ties it to the user's (Use Alternate Authentication Material: Web Session Cookie, T1550.004)."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1539",
            "attributes": {
                "justification": "Where the sign-in gives out only a session cookie and no access token, an adversary gets the cookie through a script in the page, a log, a malicious proxy or a browser extension (Steal Web Session Cookie, T1539)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

bearer_access_token_theft_and_replay_from_a_different_sender[_bearer_access_token_theft_and_replay_from_a_different_sender_def] if {
    not input.sender_constrained
}

bearer_access_token_theft_and_replay_from_a_different_sender[_bearer_access_token_theft_and_replay_from_a_different_sender_def] if {
    input.access_token_ttl_minutes > 60
}

exposures contains _bearer_access_token_theft_and_replay_from_a_different_sender_def if {
    count(bearer_access_token_theft_and_replay_from_a_different_sender) > 0
}
